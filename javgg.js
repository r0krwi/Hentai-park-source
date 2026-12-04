/*
 * JAVGG (javgg.net)
 * - WordPress 站（接口被关），列表与详情都解析 HTML。
 * - 列表：/page/N/，条目是 article.item.movies；链接形如 /jav/<番号>/，封面在 javcode.net。
 * - 详情：正文里挂三个播放线路（f4jav.xyz / earnvidjavgg.xyz / abjav.xyz），映射成 chapters。
 *   媒体地址在这些播放页里由 JS 换出，HTML 没有直链，所以走 webVideo + 仓库外壳页。
 * - 搜索：/?s=<关键词> 有效（WordPress 原生搜索）。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://javgg.net';
  const DOMAINS = ['javgg.net'];
  const CACHE_TTL = 60000;
  const SHELL = 'https://r0krwi.github.io/Hentai-park-source/player.html';

  const FEEDS = {
    latest: { path: '/' },
  };

  const cache = new Map();

  // 账号页未登录时是登录表单（含 password 输入框），据此判断。
  // 没有 WordPress 登录 Cookie 就直接报未登录，省掉一次可能很慢的探测。
  async function hasLoginCookie(source) {
    try {
      const jar = await source.cookies.get(ORIGIN);
      return Object.keys(jar || {}).some((k) => k.indexOf('wordpress_logged_in') === 0);
    } catch (_) {
      return false;
    }
  }

  async function accountProbe(source) {
    try {
      const res = await source.http.get(ORIGIN + '/account/', { headers: { Referer: ORIGIN + '/' }, mode: 'native', timeout: 12000 });
      if (res.status !== 200) return null;
      const body = String(res.body || '');
      return { loggedIn: !/type="password"/i.test(body) };
    } catch (_) {
      return null;
    }
  }


  // 账号：cookies 方式。WordPress 的 users/me 未登录时返回 401，登录后返回当前用户。
  async function wpUser(source) {
    try {
      const res = await source.http.get(ORIGIN + '/wp-json/wp/v2/users/me', {
        headers: { Accept: 'application/json', Referer: ORIGIN + '/' },
      });
      if (res.status === 200) {
        const data = JSON.parse(res.body || '{}');
        if (data && (data.slug || data.name)) return { name: String(data.name || data.slug || '') };
      }
    } catch (_) { /* 未登录或接口关闭都按未登录处理 */ }
    return null;
  }


  function siteUrl(value, base = ORIGIN + '/') {
    return Park.url.parse(value, base, DOMAINS);
  }

  function publicUrl(value, base = ORIGIN + '/') {
    try {
      const raw = String(value == null ? '' : value).trim();
      if (!raw || raw.startsWith('data:')) return '';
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

  // 番号里可能有连字符和数字，统一当作 ID 存。
  function codeOf(value, base) {
    const target = siteUrl(value, base);
    if (!target) return '';
    const match = /^\/jav\/([A-Za-z0-9_-]{2,80})\/?$/.exec(target.pathname);
    return match ? match[1] : '';
  }

  function listPath(pageNo) {
    return pageNo > 1 ? '/page/' + pageNo + '/' : '/';
  }

  function searchPath(keyword, pageNo) {
    const q = encodeURIComponent(keyword);
    return pageNo > 1 ? '/page/' + pageNo + '/?s=' + q : '/?s=' + q;
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    // 首页是 article.item.movies，搜索结果页是 .result-item > article，标题字段也不同。
    for (const card of doc.querySelectorAll('article')) {
      const link = card.querySelector('a[href*="/jav/"]');
      if (!link) continue;
      const id = codeOf(link.getAttribute('href'), base);
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      const title = text(card.querySelector('.titlecontent')) || text(card.querySelector('.title')) ||
        text(card.querySelector('h3')) ||
        (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(id);
      items.push({
        id,
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.707,
        mediaKind: 'video',
        category: 'jav',
        badge: id.toUpperCase(),
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/jav/' + encodeURIComponent(key) + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    // 三个播放线路都是 iframe，页面里还有广告 iframe，只认带 allowfullscreen 的。
    const episodes = [];
    const seen = new Set();
    for (const frame of doc.querySelectorAll('iframe[src]')) {
      if (!frame.hasAttribute('allowfullscreen')) continue;
      const url = publicUrl(frame.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      episodes.push({ id: String(episodes.length + 1), title: '线路 ' + (episodes.length + 1), url });
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')) ||
      key;

    const value = {
      title: title.replace(/\s*[-|｜]\s*JAVGG.*$/i, '').trim(),
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : '',
      episodes,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'javgg',
    name: 'JAVGG',
    version: '0.0.5',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'jav',
    color: '#3D5AFE',
    description: 'JAV 视频，最新优先，支持关键词搜索；三条播放线路经外壳页加载',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: 'JAVGG 账号',
      hint: '在打开的页面里登录，登录后应用自动取得 Cookie',
      loginUrl: 'https://javgg.net/account/?action=sign-in',
      cookieUrl: 'https://javgg.net/',
      async login(values) {
        // 应用把网页登录时抓到的 Cookie 传进来，先写进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        const state = await accountProbe(this);
        if (!state || !state.loggedIn) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: state.name || '' };
      },
      async logout() {
        try { await this.http.get(ORIGIN + '/logout/', { headers: { Referer: ORIGIN + '/' } }); } catch (_) {}
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        if (!(await hasLoginCookie(this))) return { loggedIn: false, name: '', configured: true };
        const state = await accountProbe(this);
        return { loggedIn: !!(state && state.loggedIn), name: state && state.name ? state.name : '', configured: true };
      },
    },
    linkPatterns: ['javgg\\.net/jav/([A-Za-z0-9_-]{2,80})/'],
    idPattern: '^([A-Za-z0-9_-]{2,80})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '线路': 'Server',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有可播放的地址': 'No playable source',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '线路': '線路',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有可播放的地址': '沒有可播放的位址',
        '请输入关键词': '請輸入關鍵詞',
        '加载失败': '載入失敗',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);
      const target = siteUrl(listPath(pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const target = siteUrl(searchPath(keyword, pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async detail(id) {
      const post = await loadPost(this, id);
      return {
        id: String(id).trim(),
        title: post.title,
        cover: post.cover,
        coverAspect: 0.707,
        url: post.url,
        mediaKind: 'video',
        category: 'jav',
        description: '',
        tags: [],
        chapters: post.episodes.length > 1
          ? post.episodes.map((episode) => ({ id: episode.id, title: episode.title }))
          : null,
        ...(post.episodes.length === 1 ? { singleChapterId: post.episodes[0].id } : {}),
      };
    },

    async webVideo(id, episodeId) {
      const post = await loadPost(this, id);
      if (!post.episodes.length) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      const wanted = String(episodeId == null ? '' : episodeId);
      const picked = post.episodes.find((episode) => episode.id === wanted) || post.episodes[0];
      const player = new URL(picked.url);
      const wrapper = new URL(SHELL + '?src=' + encodeURIComponent(player.href) + '&name=' + encodeURIComponent('JAVGG'));
      return {
        url: wrapper.href,
        navigationDomains: [wrapper.hostname],
        frameDomains: [player.hostname],
      };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /javgg\.net\/jav\/([A-Za-z0-9_-]{2,80})\//.exec(raw) ||
        /^([A-Za-z0-9_-]{2,80})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
