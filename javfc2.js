/*
 * JAVFC2 (javfc2.xyz)
 * - 站点有 Cloudflare 挑战，直连会 403；插件用 network.auto，应用侧会自动回退到内置浏览器取页面。
 * - 列表：/home/vids.html，翻页 /home/vids/N.html；卡片 .latest-movie-img-container，
 *   链接是 a.ico-play 指向 /watch/<slug>.html，缩略图在 img.javfc2vid.top。
 * - 详情：/watch/<slug>.html，播放器是 videojs，媒体地址直接写在源码里：
 *   sources: [ { src: 'https://love.javfc2.xyz/r2/xxx.m3u8', type: 'application/x-mpegURL' } ]
 *   所以这个源可以原生播放（不用套外壳页）。实测该 m3u8 不带 Referer 就能取。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://javfc2.xyz';
  const DOMAINS = ['javfc2.xyz'];
  const CACHE_TTL = 60000;
  const SLUG = '[A-Za-z0-9_.-]{2,120}';

  const FEEDS = {
    latest: { path: '/home/vids.html', paged: true },
    ranking: { path: '/home/ranking.html', paged: false },
  };

  const cache = new Map();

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

  function slugOf(value, base) {
    let path = String(value || '');
    try { path = new URL(path, base).pathname; } catch (_) { /* 保持原样 */ }
    const m = new RegExp('^/watch/(' + SLUG + ')\\.html$').exec(path);
    return m ? m[1] : '';
  }

  function listPath(feed, pageNo) {
    if (pageNo <= 1 || !feed.paged) return feed.path;
    return feed.path.replace(/\.html$/, '/' + pageNo + '.html');
  }

  function searchPath(keyword, pageNo) {
    const q = encodeURIComponent(keyword);
    return pageNo > 1 ? '/search?q=' + q + '&page=' + pageNo : '/search?q=' + q;
  }

  // 列表、排行榜、搜索页共用同一套卡片模板。
  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.latest-movie-img-container')) {
      const link = card.querySelector('a[href*="/watch/"]');
      if (!link) continue;
      const id = slugOf(link.getAttribute('href'), base);
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      const title = (img ? (img.getAttribute('alt') || '') : '').trim() || text(link) || id;
      seen.add(id);
      items.push({
        id,
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.707,
        mediaKind: 'video',
        category: 'jav',
      });
    }
    return items;
  }

  // Cloudflare 有时返回 200 + 挑战页，这种页面没有内容，必须换浏览器重新取。
  function isChallenge(body) {
    const html = String(body || '');
    if (html.length > 4000) return false;
    return /Just a moment|cf-challenge|challenge-platform|__cf_chl|Checking your browser|cf_chl_opt/i.test(html);
  }

  async function fetchPage(source, url) {
    let html = await source.http.text(url, { mode: 'auto', headers: { Referer: ORIGIN + '/' } });
    if (isChallenge(html)) {
      html = await source.http.text(url, { mode: 'browser', headers: { Referer: ORIGIN + '/' } });
    }
    if (isChallenge(html)) throw Park.error('CLOUDFLARE', '站点需要人机验证，请在浏览器里打开一次');
    return html;
  }

  // 这个站的「登录」其实是有没有拿到 Cloudflare 的 cf_clearance：
  // 用一次原生请求探首页，200 且不是挑战页就说明验证已过。
  async function cleared(source) {
    // 没有 cf_clearance 一定没通过，先看罐子，省掉一次几秒的探测。
    try {
      const jar = await source.cookies.get(ORIGIN);
      if (!jar || !jar.cf_clearance) return false;
    } catch (_) {
      return false;
    }
    try {
      const res = await source.http.get(ORIGIN + '/home/vids.html', {
        mode: 'native',
        timeout: 12000,
        headers: { Referer: ORIGIN + '/' },
      });
      if (res.status !== 200) return false;
      return !isChallenge(res.body);
    } catch (_) {
      return false;
    }
  }

  // 从页面里找 m3u8：先还原 JSON 转义，再按任意引号抓。
  function mediaOf(html) {
    const text = String(html || '')
      .replace(/\\\//g, '/')
      .replace(/\\u002[fF]/g, '/')
      .replace(/\\u003[aA]/g, ':');
    const urls = [];
    const seen = new Set();
    const re = /https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/g;
    let match;
    while ((match = re.exec(text))) {
      const url = publicUrl(match[0]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }

  async function loadWatch(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!new RegExp('^' + SLUG + '$').test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/watch/' + key + '.html');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await fetchPage(source, target.href);
    const doc = Park.html.parse(html);

    let media = mediaOf(html);
    // 现在的页面多半是 JS 插入播放器，原生 HTML 里没有 sources；
    // 用浏览器重新渲染一次再找，往往就有了。
    if (!media.length) {
      try {
        const rendered = await source.http.text(target.href, {
          mode: 'browser',
          timeout: 25000,
          headers: { Referer: ORIGIN + '/' },
        });
        if (rendered && !isChallenge(rendered)) {
          const again = mediaOf(rendered);
          if (again.length) media = again;
        }
      } catch (_) { /* 渲染失败就用原生结果 */ }
    }

    const tags = [];
    const tagSeen = new Set();
    for (const anchor of doc.querySelectorAll('a[href*="/genre/"]')) {
      const name = text(anchor);
      const m = /\/genre\/([a-z0-9-]+)\.html/.exec(anchor.getAttribute('href') || '');
      if (!name || !m || tagSeen.has(m[1])) continue;
      tagSeen.add(m[1]);
      tags.push({ name, keyword: name, filters: { genre: m[1] } });
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const poster = doc.querySelector('video[poster]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')) ||
      key;

    const value = {
      title,
      cover: og ? publicUrl(og.getAttribute('content'), target.href)
        : (poster ? publicUrl(poster.getAttribute('poster'), target.href) : ''),
      media,
      tags,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'javfc2',
    name: 'JAVFC2',
    version: '0.0.5',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'jav',
    color: '#E91E63',
    description: 'JAV FC2 视频，最新与排行，原生 HLS 播放',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'ranking', label: '排行' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: '过 Cloudflare 验证',
      hint: '这个站整站被 Cloudflare 挡着，直连拿不到页面。点「打开登录页」，在打开的页面里等验证自动通过（有时要点一下勾选框），看到正常的影片列表后返回并点完成。验证过的 Cookie 存下来后，列表和详情就会直接加载。',
      loginUrl: 'https://javfc2.xyz/home/vids.html',
      cookieUrl: 'https://javfc2.xyz/',
      requiredCookies: ['cf_clearance'],
      async login(values) {
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        if (!(await cleared(this))) throw Park.error('LOGIN_REQUIRED', '验证还没通过');
        return { name: '' };
      },
      async logout() {
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        return { loggedIn: await cleared(this), name: '', configured: true };
      },
    },
    linkPatterns: ['javfc2\\.xyz/watch/(' + SLUG + ')\\.html'],
    idPattern: '^(' + SLUG + ')$',
    i18n: {
      en: {
        '最新': 'Newest',
        '排行': 'Ranking',
        '标签': 'Tags',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有可播放的地址': 'No playable source',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '排行': '排行',
        '标签': '標籤',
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
      const target = siteUrl(listPath(feed, pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await fetchPage(this, target.href);
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: feed.paged && items.length > 0 };
    },

    async search(request = {}) {
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const genre = filters.genre ? String(filters.genre) : '';
      const pageNo = pageNumber(request.page);
      let target;
      if (genre && !request.keyword) {
        target = siteUrl('/genre/' + encodeURIComponent(genre) + '.html');
      } else {
        const keyword = String(request.keyword == null ? '' : request.keyword).trim();
        if (!keyword) throw Park.error('CONFIG', '请输入关键词');
        target = siteUrl(searchPath(keyword, pageNo));
      }
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await fetchPage(this, target.href);
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async detail(id) {
      const watch = await loadWatch(this, id);
      return {
        id: String(id).trim(),
        title: watch.title,
        cover: watch.cover,
        coverAspect: 0.707,
        url: watch.url,
        mediaKind: 'video',
        category: 'jav',
        description: '',
        tags: watch.tags.length ? [{ namespace: 'genre', label: '标签', tags: watch.tags }] : [],
        chapters: null,
        singleChapterId: 'main',
      };
    },

    // 站点的播放器就是 videojs + m3u8，直接给应用播。
    async videos(id) {
      const watch = await loadWatch(this, id);
      if (!watch.media.length) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      return watch.media.map((url, index) => ({
        url,
        quality: index === 0 ? 1080 : 720,
        label: index === 0 ? '1080P' : ('线路 ' + (index + 1)),
        format: 'hls',
        preferred: index === 0,
      }));
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = new RegExp('javfc2\\.xyz/watch/(' + SLUG + ')\\.html').exec(raw) ||
        new RegExp('^(' + SLUG + ')$').exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
