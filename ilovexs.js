/*
 * Nongmo.Zone (www.ilovexs.com)
 * - 自建站，服务端渲染，直接解析 HTML。
 * - 列表卡片是 a.album-card-link[href^="/post_id/"]，标题在 data-album-title，
 *   封面 img.album-card-image；分页 /page/N/。
 * - 详情页图集是 a.image-link.glightbox > img.gallery-image，图片托管在 reiobox.top。
 * - 搜索实测是 /search/?q=<关键词>（/?search= 那个只是首页）。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://www.ilovexs.com';
  const DOMAINS = ['ilovexs.com'];
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
    cosplay: { path: '/category/cosplay/' },
    chinese: { path: '/category/chinese/' },
    japan: { path: '/category/japan/' },
    korea: { path: '/category/korea/' },
    gravure: { path: '/category/gravure/' },
    premium: { path: '/category/premium/' },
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

  function listPath(base, pageNo) {
    if (pageNo <= 1) return base;
    const root = base.endsWith('/') ? base : base + '/';
    return root + 'page/' + pageNo + '/';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a.album-card-link[href^="/post_id/"]')) {
      const match = /^\/post_id\/(\d{1,20})\/?$/.exec(link.getAttribute('href') || '');
      if (!match || seen.has(match[1])) continue;
      const img = link.querySelector('img');
      const title = (link.getAttribute('data-album-title') || '').trim() ||
        (img ? (img.getAttribute('title') || img.getAttribute('alt') || '') : '').trim() ||
        text(link.querySelector('.album-card-title'));
      if (!title) continue;
      seen.add(match[1]);
      items.push({
        id: match[1],
        title,
        cover: img ? publicUrl(img.getAttribute('src') || img.getAttribute('data-src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  function nextPath(doc) {
    const next = doc.querySelector('.pagination-shell a.pagination-link[href], a[rel="next"][href], .pagination a.next[href]');
    if (!next) return '';
    const target = siteUrl(next.getAttribute('href'));
    return target ? target.pathname + target.search : '';
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,20}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;
    const target = siteUrl('/post_id/' + key + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);
    const title = text(doc.querySelector('h1')) ||
      (doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content').replace(/\s*\|\s*Nongmo\.Zone\s*$/i, '') ||
      ('#' + key);
    const og = doc.querySelector('meta[property="og:image"]');
    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img.gallery-image, a.image-link > img')) {
      const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }
    const value = {
      title,
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'ilovexs',
    name: 'Nongmo.Zone',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#3B82F6',
    description: 'Cosplay 与写真相册，中文/日本/韩国/欧美等分类，支持关键词搜索',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新', path: '/' },
      { key: 'cosplay', label: 'Cosplay', path: '/category/cosplay/' },
      { key: 'chinese', label: '中文', path: '/category/chinese/' },
      { key: 'japan', label: '日本', path: '/category/japan/' },
      { key: 'korea', label: '韩国', path: '/category/korea/' },
      { key: 'gravure', label: '写真', path: '/category/gravure/' },
      { key: 'premium', label: '付费', path: '/category/premium/' },
    ],
    linkPatterns: ['ilovexs\\.com/post_id/(\\d{1,20})/'],
    idPattern: '^(\\d{1,20})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '中文': 'Chinese',
        '日本': 'Japanese',
        '韩国': 'Korean',
        '写真': 'Gravure',
        '付费': 'Premium',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '中文': '中文',
        '日本': '日本',
        '韩国': '韓國',
        '写真': '寫真',
        '付费': '付費',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有找到图片': '找不到圖片',
        '请输入关键词': '請輸入關鍵詞',
        '加载失败': '載入失敗',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);
      const path = listPath(feed.path, pageNo);
      const target = siteUrl(path);
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const doc = Park.html.parse(html);
      const items = itemsOf(doc, target.href);
      const next = nextPath(doc);
      return { items, page: pageNo, hasNext: !!next, ...(next ? { cursor: next } : {}) };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const path = '/search/' + (pageNo > 1 ? 'page/' + pageNo + '/' : '') + '?q=' + encodeURIComponent(keyword);
      const target = siteUrl(path);
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const doc = Park.html.parse(html);
      const items = itemsOf(doc, target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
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
      const match = /ilovexs\.com\/post_id\/(\d{1,20})/.exec(raw) || /^(\d{1,20})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
