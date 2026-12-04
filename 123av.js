/*
 * 123AV (123av.com)
 * - 列表、搜索、详情都是服务端渲染，直接解析 HTML；翻页统一是 ?page=N。
 * - 播放不是直链：详情页给一个内嵌播放页（sadie-shop.site/e/xxx），那个页面再向自己的
 *   /stream 换签名清单。媒体要 Referer 才给，主机名还按作品轮换，所以用 webVideo 交给
 *   应用内网页播放，不假装有原生媒体地址。
 * - 登录走 /api/v1/auth/login，要 Cloudflare Turnstile 的 captcha token，脚本算不出来，
 *   因此账号用 cookies 方式：在应用内浏览器里手动登录一次，应用导入 session Cookie。
 * - 原站收藏（follows）用 interaction 暴露成 favorite。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://123av.com';
  const BASE = ORIGIN + '/en';
  const DOMAINS = ['123av.com'];
  const REFERER = BASE;
  const SHELL = 'https://r0krwi.github.io/Hentai-park-source/player.html';
  const API_HEADERS = { Accept: 'application/json', 'X-Locale': 'en' };
  const SLUG = '[A-Za-z0-9_-]{1,200}';
  const DETAIL_TTL = 60000;

  const FEEDS = {
    new: { path: '/en/new' },
    hot: { path: '/en/hot' },
    today: { path: '/en/all?sort=today' },
    week: { path: '/en/all?sort=week' },
    month: { path: '/en/all?sort=month' },
    uncensored: { path: '/en/censored' },
  };

  // 详情页同一份 HTML 会被 detail / webVideo / interaction 反复用到，短时间内记一下。
  const detailCache = new Map();

  // ── 通用工具 ──────────────────────────────────────────────

  function siteUrl(value, base = BASE) {
    return Park.url.parse(value, base, DOMAINS);
  }

  function publicUrl(value, base = BASE) {
    try {
      const raw = String(value == null ? '' : value).trim();
      if (!raw) return '';
      const u = new URL(raw, base);
      const parsed = Park.url.parse(u.href, u.href, [u.hostname]);
      return parsed ? parsed.href : '';
    } catch (_) {
      return '';
    }
  }

  function text(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function pageNumber(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function withPage(path, pageNo) {
    const u = new URL(path, ORIGIN);
    if (pageNo > 1) u.searchParams.set('page', String(pageNo));
    else u.searchParams.delete('page');
    return u.pathname + u.search;
  }

  function countOf(value) {
    const raw = String(value == null ? '' : value).replace(/,/g, '');
    const match = /(\d+(?:\.\d+)?)\s*([KkMm万]|B|亿)?/.exec(raw);
    if (!match) return 0;
    const n = Number(match[1]);
    if (!Number.isFinite(n)) return 0;
    const unit = match[2] || '';
    const scale = { K: 1e3, k: 1e3, M: 1e6, m: 1e6, B: 1e9, 万: 1e4, 亿: 1e8 }[unit] || 1;
    return Math.round(n * scale);
  }

  function slugOf(value, base = BASE) {
    const target = siteUrl(value, base);
    if (!target) return null;
    const match = new RegExp('^/en/v/(' + SLUG + ')/?$').exec(target.pathname);
    return match ? { slug: match[1], href: target.href } : null;
  }

  async function loadTitle(source, slug) {
    const hit = detailCache.get(slug);
    if (hit && Date.now() - hit.at < DETAIL_TTL) return hit.value;
    const target = siteUrl('/en/v/' + slug + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: REFERER } });
    const value = { html, doc: Park.html.parse(html), target };
    detailCache.set(slug, { at: Date.now(), value });
    return value;
  }

  // ── 列表 ─────────────────────────────────────────────────

  function cardsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.card')) {
      const link = card.querySelector('.card__title a[href]') || card.querySelector('a.card__cover[href]');
      if (!link) continue;
      const info = slugOf(link.getAttribute('href'), base);
      if (!info || seen.has(info.slug)) continue;
      const img = card.querySelector('.card__img') || card.querySelector('img');
      const title = text(card.querySelector('.card__title')) || (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(info.slug);
      items.push({
        id: info.slug,
        title,
        cover: img ? publicUrl(img.getAttribute('src'), base) : '',
        coverAspect: 16 / 9,
        duration: text(card.querySelector('.card__dur')),
        views: countOf(text(card.querySelector('.card__views'))),
        mediaKind: 'video',
        category: 'jav',
      });
    }
    return items;
  }

  function pageInfo(doc) {
    const on = doc.querySelector('.pager__pages a.is-on');
    const current = pageNumber(text(on));
    for (const anchor of doc.querySelectorAll('.pager a.pager__nav[href]')) {
      const target = siteUrl(anchor.getAttribute('href'));
      if (!target) continue;
      if (Number(target.searchParams.get('page')) === current + 1) {
        return { current, next: target.pathname + target.search };
      }
    }
    return { current, next: '' };
  }

  function workPage(pageNo, doc, base) {
    const items = cardsOf(doc, base);
    const info = pageInfo(doc);
    return {
      items,
      page: info.current || pageNo,
      hasNext: !!info.next,
      ...(info.next ? { cursor: info.next } : {}),
    };
  }

  async function listPage(source, path, pageNo) {
    const target = siteUrl(withPage(path, pageNo));
    if (!target) throw Park.error('CONFIG', '地址无效');
    const html = await source.http.text(target.href, { headers: { Referer: REFERER } });
    return Park.html.parse(html);
  }

  // ── 详情 ─────────────────────────────────────────────────

  function infoRows(doc) {
    const rows = new Map();
    for (const node of doc.querySelectorAll('.watch__info-row')) {
      const key = text(node.querySelector('dt')).toLowerCase();
      const dd = node.querySelector('dd');
      if (key && dd) rows.set(key, dd);
    }
    return rows;
  }

  function chipTags(dd, kind, base) {
    const out = [];
    if (!dd) return out;
    for (const anchor of dd.querySelectorAll('a.chip[href]')) {
      const name = text(anchor);
      const target = siteUrl(anchor.getAttribute('href'), base);
      if (!name || !target) continue;
      const match = new RegExp('^/en/(genres|tags|makers)/(' + SLUG + ')/?$').exec(target.pathname);
      if (!match) continue;
      const group = kind || match[1];
      const tag = { name, keyword: name };
      if (group === 'genres') tag.filters = { genre: match[2] };
      if (group === 'makers') tag.filters = { maker: match[2] };
      out.push({ group, tag });
    }
    return out;
  }

  function groupTags(entries) {
    const labels = { genres: ['类型', 'genre'], tags: ['标签', 'tag'], makers: ['片商', 'maker'] };
    const groups = new Map();
    for (const { group, tag } of entries) {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(tag);
    }
    return [...groups.entries()].map(([group, tags]) => ({
      namespace: labels[group] ? labels[group][1] : group,
      label: labels[group] ? labels[group][0] : group,
      tags,
    }));
  }

  // 播放源写在 x-data="player(JSON.parse('…'), 1170797, 'slug', …)" 里。
  function playerSources(html) {
    // x-data 里的 JSON 可能被单引号、双引号或 HTML 实体包着，几种都试。
    const text = String(html || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const match = /player\(JSON\.parse\((['"])([\s\S]*?)\1\),\s*(\d+)/.exec(text);
    if (!match) return { titleId: 0, episodes: [] };
    let list = [];
    try {
      const raw = match[2]
        .replace(/\\u0022/g, '"')
        .replace(/\\u0027/g, "'")
        .replace(/\\u002[fF]/g, '/')
        .replace(/\\u003[aA]/g, ':')
        .replace(/\\\//g, '/');
      list = JSON.parse(raw);
    } catch (_) {
      list = [];
    }
    const episodes = [];
    for (const entry of Array.isArray(list) ? list : []) {
      const url = publicUrl(entry && entry.url, BASE);
      if (!url) continue;
      episodes.push({ number: Number(entry.number) || episodes.length + 1, name: String(entry.name || ''), url });
    }
    return { titleId: Number(match[2]) || 0, episodes };
  }

  function parseTitle(html, doc, base) {
    const sources = playerSources(html);
    const heading = text(doc.querySelector('h1')) || text(doc.querySelector('.watch__title'));
    const rows = infoRows(doc);
    const maker = rows.has('maker') ? chipTags(rows.get('maker'), 'makers', base) : [];
    const genres = chipTags(rows.get('genres'), 'genres', base);
    const tags = chipTags(rows.has('tags') ? rows.get('tags') : null, 'tags', base);

    let cover = '';
    const player = doc.querySelector('.player[style]') || doc.querySelector('[style*="background-image"]');
    if (player) {
      const match = /background-image:\s*url\(['"]?([^'")]+)['"]?\)/.exec(player.getAttribute('style') || '');
      if (match) cover = publicUrl(match[1], base);
    }
    if (!cover) {
      const img = doc.querySelector('.card__img');
      if (img) cover = publicUrl(img.getAttribute('src'), base);
    }

    let views = 0;
    let posted = '';
    for (const item of doc.querySelectorAll('.watch__meta--stats .watch__metaitem')) {
      const value = text(item);
      if (/view/i.test(value)) views = countOf(value);
      else if (!posted && /ago/i.test(value)) posted = value;
    }

    const variants = [];
    for (const anchor of doc.querySelectorAll('.watch__version[href]')) {
      const info = slugOf(anchor.getAttribute('href'), base);
      const label = text(anchor);
      if (info && label && info.slug !== '') variants.push({ id: info.slug, title: label, cover: '' });
    }

    const release = rows.has('release date') ? text(rows.get('release date')) : '';
    const duration = rows.has('duration') ? text(rows.get('duration')) : '';

    return {
      title: heading,
      cover,
      coverAspect: 16 / 9,
      views,
      posted,
      release,
      duration,
      description: text(doc.querySelector('.watch__desc-text')),
      tags: groupTags([...maker, ...genres, ...tags]),
      authors: maker.map((entry) => entry.tag.name),
      variants,
      titleId: sources.titleId,
      episodes: sources.episodes,
    };
  }

  // ── 账号 ─────────────────────────────────────────────────

  // 罐里有 session 才算可能登录；没有就直接说未登录，别让账号栏一直转。
  async function hasSession(source) {
    try {
      const jar = await source.cookies.get(ORIGIN);
      return !!(jar && jar.session);
    } catch (_) {
      return false;
    }
  }

  async function authMe(source) {
    try {
      const res = await source.http.get(ORIGIN + '/api/v1/auth/me', {
        headers: API_HEADERS,
        mode: 'native',
        timeout: 10000,
      });
      const data = JSON.parse(res.body || '{}');
      const user = data && data.user;
      return user && typeof user === 'object' ? user : null;
    } catch (_) {
      return null;
    }
  }

  async function followState(source, titleId) {
    const target = ORIGIN + '/api/v1/me/follows/status?object_type=title&object_id=' + encodeURIComponent(String(titleId));
    try {
      const res = await source.http.get(target, { headers: API_HEADERS, allowStatus: [401] });
      if (res.status === 401) throw Park.error('LOGIN_REQUIRED', '请先登录 123AV 账号');
      const data = JSON.parse(res.body || '{}');
      return !!data.following;
    } catch (error) {
      if (error && error.code === 'LOGIN_REQUIRED') throw error;
      if (error && error.status === 401) throw Park.error('LOGIN_REQUIRED', '请先登录 123AV 账号');
      throw error;
    }
  }

  // ── 注册 ─────────────────────────────────────────────────

  Park.register({
    key: 'av123',
    name: '123AV',
    version: '0.0.4',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'jav',
    color: '#2F6BFF',
    description: 'JAV 视频库，支持最新、热门、排行、无码与关键词搜索，可登录同步原站收藏',
    homepage: BASE,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: REFERER },
    browseLayout: 'grid',
    defaultFeed: 'new',
    feeds: [
      { key: 'new', label: '最新' },
      { key: 'hot', label: '热门' },
      { key: 'today', label: '今日排行' },
      { key: 'week', label: '本周排行' },
      { key: 'month', label: '本月排行' },
      { key: 'uncensored', label: '无码' },
    ],
    linkPatterns: ['123av\\.com/(?:[a-z]{2,3}/)?v/(' + SLUG + ')/?'],
    idPattern: '^(' + SLUG + ')$',
    account: {
      type: 'cookies',
      fields: [],
      title: '123AV 账号',
      hint: '在打开的页面右上角点 Log in 登录（登录要过验证码，得手动完成），登录后会自动取到 session',
      loginUrl: BASE,
      cookieUrl: ORIGIN + '/',
      requiredCookies: ['session'],
      async login(values) {
        // 应用会把网页里抓到的 Cookie 传进来，先落进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        const user = await authMe(this);
        if (!user) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: String(user.username || user.name || '') };
      },
      async logout() {
        try {
          await this.http.post(ORIGIN + '/api/v1/auth/logout', {
            headers: { ...API_HEADERS, 'Content-Type': 'application/json' },
            body: '{}',
          });
        } catch (_) { /* 退出失败也按已退出处理，避免卡在旧状态 */ }
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        if (!(await hasSession(this))) return { loggedIn: false, name: '', configured: true };
        const user = await authMe(this);
        return {
          loggedIn: !!user,
          name: user ? String(user.username || user.name || '') : '',
          configured: true,
        };
      },
    },
    i18n: {
      en: {
        '最新': 'Newest',
        '热门': 'Popular',
        '今日排行': 'Top today',
        '本周排行': 'Top this week',
        '本月排行': 'Top this month',
        '无码': 'Uncensored',
        '类型': 'Genres',
        '标签': 'Tags',
        '片商': 'Maker',
        '作品编号无效': 'Invalid work id',
        '地址无效': 'Invalid address',
        '请先登录 123AV 账号': 'Log in to your 123AV account first',
        '登录没有完成': 'Login was not completed',
        '没有可播放的地址': 'No playable source',
        '未知栏目': 'Unknown section',
        '请输入关键词': 'Enter a keyword',
        '收藏失败': 'Could not update favourite',
      },
      'zh-Hant': {
        '最新': '最新',
        '热门': '熱門',
        '今日排行': '今日排行',
        '本周排行': '本週排行',
        '本月排行': '本月排行',
        '无码': '無碼',
        '类型': '類型',
        '标签': '標籤',
        '片商': '片商',
        '作品编号无效': '作品編號無效',
        '地址无效': '位址無效',
        '请先登录 123AV 账号': '請先登入 123AV 帳號',
        '登录没有完成': '登入沒有完成',
        '没有可播放的地址': '沒有可播放的位址',
        '未知栏目': '未知欄目',
        '请输入关键词': '請輸入關鍵詞',
        '收藏失败': '收藏失敗',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '未知栏目');
      const pageNo = pageNumber(request.page);
      const doc = await listPage(this, feed.path, pageNo);
      return workPage(pageNo, doc, siteUrl(withPage(feed.path, pageNo)).href);
    },

    async search(request = {}) {
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const pageNo = pageNumber(request.page);

      let path = '';
      if (filters.genre) path = '/en/genres/' + encodeURIComponent(String(filters.genre)) + '/';
      else if (filters.maker) path = '/en/makers/' + encodeURIComponent(String(filters.maker)) + '/';
      else {
        const keyword = String(request.keyword == null ? '' : request.keyword).trim();
        if (!keyword) throw Park.error('CONFIG', '请输入关键词');
        path = '/en/search?keyword=' + encodeURIComponent(keyword);
      }

      const doc = await listPage(this, path, pageNo);
      const base = siteUrl(withPage(path, pageNo));
      return workPage(pageNo, doc, base ? base.href : BASE);
    },

    async detail(id) {
      const slug = String(id == null ? '' : id).trim();
      if (!new RegExp('^' + SLUG + '$').test(slug)) throw Park.error('NOT_FOUND', '作品编号无效');
      const { html, doc, target } = await loadTitle(this, slug);
      const parsed = parseTitle(html, doc, target.href);
      if (!parsed.title) throw Park.error('NOT_FOUND', '作品编号无效');
      const episodes = parsed.episodes;
      return {
        id: slug,
        title: parsed.title,
        cover: parsed.cover,
        coverAspect: parsed.coverAspect,
        url: target.href,
        mediaKind: 'video',
        category: 'jav',
        description: parsed.description,
        views: parsed.views,
        duration: parsed.duration,
        uploaded: parsed.release,
        tags: parsed.tags,
        authors: parsed.authors,
        ...(parsed.variants.length ? { variants: parsed.variants } : {}),
        chapters: episodes.length > 1
          ? episodes.map((episode) => ({ id: String(episode.number), title: episode.name || ('线路 ' + episode.number) }))
          : null,
        ...(episodes.length === 1 ? { singleChapterId: String(episodes[0].number) } : {}),
      };
    },

    // 站点只给内嵌播放页，没有可验证的直链媒体，交给应用内网页播放。
    async webVideo(id, episodeId) {
      const slug = String(id == null ? '' : id).trim();
      if (!new RegExp('^' + SLUG + '$').test(slug)) throw Park.error('NOT_FOUND', '作品编号无效');
      const { html, target: page } = await loadTitle(this, slug);
      let episodes = playerSources(html).episodes;
      if (!episodes.length) {
        // 播放器可能由页面 JS 注入，用浏览器渲染一次再找。
        try {
          const rendered = await this.http.text(page.href, {
            mode: 'browser',
            timeout: 25000,
            headers: { Referer: REFERER },
          });
          episodes = playerSources(rendered).episodes;
        } catch (_) { /* 渲染失败保持空 */ }
      }
      if (!episodes.length) {
        // 还是没有线路，就把作品页本身交给外壳页，让站点自己的播放器跑。
        const wrapper = new URL(SHELL + '?src=' + encodeURIComponent(page.href) + '&name=' + encodeURIComponent('123AV'));
        return {
          url: wrapper.href,
          navigationDomains: [wrapper.hostname],
          frameDomains: ['123av.com'],
        };
      }
      const wanted = String(episodeId == null ? '' : episodeId);
      const picked = episodes.find((episode) => String(episode.number) === wanted) || episodes[0];
      const target = new URL(picked.url);
      return {
        url: target.href,
        navigationDomains: [target.hostname],
        frameDomains: [],
      };
    },

    async interaction(id, request = {}) {
      const slug = String(id == null ? '' : id).trim();
      if (!new RegExp('^' + SLUG + '$').test(slug)) throw Park.error('NOT_FOUND', '作品编号无效');
      const { html, target: page } = await loadTitle(this, slug);
      const titleId = playerSources(html).titleId;
      if (!titleId) throw Park.error('UNSUPPORTED', '作品编号无效');

      const user = await authMe(this);
      if (!user) throw Park.error('LOGIN_REQUIRED', '请先登录 123AV 账号');

      if (request && request.type === 'favorite') {
        const endpoint = request.value ? '/api/v1/follows/follow' : '/api/v1/follows/unfollow';
        const res = await this.http.post(ORIGIN + endpoint, {
          headers: { ...API_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ object_type: 'title', object_id: titleId }),
          allowStatus: [401],
        });
        if (res.status === 401) throw Park.error('LOGIN_REQUIRED', '请先登录 123AV 账号');
        if (res.status < 200 || res.status >= 300) throw Park.error('HTTP', '收藏失败');
      }

      const following = await followState(this, titleId);
      return [{ type: 'favorite', value: following }];
    },

    resolveContentLink(value) {
      const info = slugOf(value, BASE);
      return info ? { type: 'work', id: info.slug } : null;
    },
  });
})();
