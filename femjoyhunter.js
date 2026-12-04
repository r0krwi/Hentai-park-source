/*
 * Femjoy Hunter (www.femjoyhunter.com)
 * - 自建站，服务端渲染。列表 /page/N/，卡片是 figure > a[href="/<slug>/"]，封面 img。
 * - 详情：图集在 .list-gallery 的 <li><a data-fancybox href=原图>，图源 cdn.femjoyhunter.com，
 *   每张给 1200/800 两档，取 href 那档（1200）。页面里的 .box 是推荐位，别抓。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://www.femjoyhunter.com';
  const DOMAINS = ['femjoyhunter.com'];
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
    popular: { path: '/collections/sort/popular/' },
  };

  const cache = new Map();

  // 未登录访问 wp-admin 会跳到 wp-login，用最终地址判断登录态；被 WAF 挡时返回 null（未知）。
  // 没有 WordPress 登录 Cookie 就直接报未登录，省掉一次可能很慢的探测。
  async function hasLoginCookie(source) {
    try {
      const jar = await source.cookies.get(ORIGIN);
      return Object.keys(jar || {}).some((k) => k.indexOf('wordpress_logged_in') === 0);
    } catch (_) {
      return false;
    }
  }

  async function wpProbe(source) {
    try {
      const res = await source.http.get(ORIGIN + '/wp-admin/profile.php', { headers: { Referer: ORIGIN + '/' }, mode: 'native', timeout: 12000 });
      const url = String(res.url || '');
      if (res.status !== 200) return null;
      return /wp-login\.php/.test(url) ? { loggedIn: false } : { loggedIn: true, name: '' };
    } catch (_) {
      return null;
    }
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

  // 卡片链接是绝对地址，先归一到路径再取 slug。
  function slugOf(href, base) {
    let path = String(href || '');
    try { path = new URL(path, base).pathname; } catch (_) { /* 保持原样 */ }
    const m = /^\/([a-z0-9-]{3,120})\/?$/.exec(path);
    return m ? m[1] : '';
  }

  function listPath(base, pageNo) {
    if (pageNo <= 1) return base;
    const root = base.endsWith('/') ? base : base + '/';
    return root + 'page/' + pageNo + '/';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href]')) {
      const slug = slugOf(link.getAttribute('href'), base);
      if (!slug || seen.has(slug)) continue;
      const img = link.querySelector('img');
      if (!img) continue; // 只认带封面的卡片
      const title = (link.getAttribute('title') || img.getAttribute('alt') || '').trim();
      if (!title) continue;
      seen.add(slug);
      items.push({
        id: slug,
        title,
        cover: publicUrl(img.getAttribute('data-src') || img.getAttribute('data-preview-sfw') || img.getAttribute('src'), base),
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^[a-z0-9-]{3,120}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/' + key + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    const gallery = doc.querySelector('.list-gallery') || doc;
    for (const anchor of gallery.querySelectorAll('a[href*="cdn."]')) {
      const url = publicUrl(anchor.getAttribute('href'), target.href);
      if (!url || seen.has(url)) continue;
      if (!/\.(?:jpe?g|webp|png)$/i.test(url)) continue;
      seen.add(url);
      images.push(url);
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')) ||
      key;

    const value = {
      title: title.replace(/\s*[-|｜]\s*Femjoy.*$/i, '').trim(),
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'femjoyhunter',
    name: 'Femjoy Hunter',
    version: '0.0.4',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#FF6FA5',
    description: '欧美写真图集，最新与热门',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'popular', label: '热门' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: '站点账号',
      hint: '在打开的页面里登录，登录后应用会自动取得 Cookie',
      loginUrl: 'https://www.femjoyhunter.com/wp-login.php',
      cookieUrl: 'https://www.femjoyhunter.com/',
      async login(values) {
        // 应用把网页登录时抓到的 Cookie 传进来，先写进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        const state = await wpProbe(this);
        if (!state || !state.loggedIn) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: state.name || '' };
      },
      async logout() {
        try { await this.http.get(ORIGIN + '/wp-login.php?action=logout', { headers: { Referer: ORIGIN + '/' } }); } catch (_) {}
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        if (!(await hasLoginCookie(this))) return { loggedIn: false, name: '', configured: true };
        const state = await wpProbe(this);
        return { loggedIn: !!(state && state.loggedIn), name: state && state.name ? state.name : '', configured: true };
      },
    },
    linkPatterns: ['femjoyhunter\\.com/([a-z0-9-]{3,120})/'],
    idPattern: '^([a-z0-9-]{3,120})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '热门': 'Popular',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '热门': '熱門',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有找到图片': '找不到圖片',
        '加载失败': '載入失敗',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);
      // /page/N/ 返回的仍是第一页内容，站点的翻页在前端处理，所以只给首页。
      if (pageNo > 1) return { items: [], page: pageNo, hasNext: false };
      const target = siteUrl(feed.path);
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: 1, hasNext: false };
    },

    async detail(id) {
      const post = await loadPost(this, id);
      return {
        id: String(id).trim(),
        title: post.title,
        cover: post.cover,
        coverAspect: 0.667,
        url: post.url,
        mediaKind: 'comic',
        category: 'gallery',
        description: '',
        tags: [],
        ...(post.images.length ? { pages: post.images.length } : {}),
        chapters: null,
        singleChapterId: 'images',
      };
    },

    async chapter(id) {
      const post = await loadPost(this, id);
      if (!post.images.length) throw Park.error('PARSE', '没有找到图片');
      return { pages: post.images.map((url) => ({ url })) };
    },

    async thumbnails(id) {
      const post = await loadPost(this, id);
      return { thumbnails: post.images, hasNext: false };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /femjoyhunter\.com\/([a-z0-9-]{3,120})\//.exec(raw) || /^([a-z0-9-]{3,120})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
