/*
 * Ososedki (ososedki.com)
 * - 自建站，服务端渲染。列表 /?page=N，每页 24 条，卡片是 .gallery-item。
 * - 相册页 /photos/<slug>，图集是 figure.photo-item 里的链接，href 直接指向图片文件
 *   （/images/a/1280/... 是 1280 宽的成品图），按页面顺序取即可。
 * - 作品 ID 用 slug，注意有些 slug 以「-」开头，校验时不能把它当非法字符。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://ososedki.com';
  const DOMAINS = ['ososedki.com'];
  const PER_PAGE = 24;
  const CACHE_TTL = 60000;
  const SLUG = '[A-Za-z0-9_-]{2,120}';

  const FEEDS = {
    latest: { path: '/' },
    asian: { path: '/category/asian' },
    amateur: { path: '/category/amateur' },
    cosplay: { path: '/category/cosplay' },
    celebs: { path: '/category/celebs' },
    erotic: { path: '/category/erotic' },
    art: { path: '/category/art' },
    fitness: { path: '/category/fitness' },
    tattoo: { path: '/category/tattoo' },
    thots: { path: '/category/thots' },
    tiktok: { path: '/category/tiktok' },
    dark: { path: '/category/dark' },
    porno: { path: '/category/porno' },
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

  function photoSlug(value) {
    const match = new RegExp('^/photos/(' + SLUG + ')/?$').exec(String(value || ''));
    return match ? match[1] : '';
  }

  function listPath(base, pageNo) {
    const path = base && base !== '/' ? base : '/';
    if (pageNo <= 1) return path;
    return path + (path.includes('?') ? '&' : '?') + 'page=' + pageNo;
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.gallery-item, figure.photo-item')) {
      const link = card.querySelector('a.gallery-link[href], a[href^="/photos/"]');
      if (!link) continue;
      const slug = photoSlug(link.getAttribute('href'));
      if (!slug || seen.has(slug)) continue;
      const img = card.querySelector('img');
      const title = (img ? (img.getAttribute('alt') || '') : '').trim() ||
        text(card.querySelector('.gallery-title, figcaption')) || slug;
      seen.add(slug);
      items.push({
        id: slug,
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.75,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadPhoto(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!new RegExp('^' + SLUG + '$').test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/photos/' + encodeURIComponent(key));
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('figure.photo-item a[href]')) {
      const href = anchor.getAttribute('href') || '';
      if (!/\.(?:webp|jpe?g|png)$/i.test(href)) continue;
      const url = publicUrl(href, target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }

    const tags = [];
    const tagSeen = new Set();
    for (const anchor of doc.querySelectorAll('a[href^="/category/"]')) {
      const name = text(anchor);
      const m = /^\/category\/([a-z0-9-]+)\/?$/.exec(anchor.getAttribute('href') || '');
      if (!name || !m || tagSeen.has(m[1])) continue;
      tagSeen.add(m[1]);
      tags.push({ name, keyword: name, filters: { category: m[1] } });
    }

    const title = text(doc.querySelector('h1')) ||
      text(doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }) ||
      key;
    const og = doc.querySelector('meta[property="og:image"]');

    const value = {
      title,
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      tags,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'ososedki',
    name: 'Ososedki',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#E74C3C',
    description: '亚洲与欧美模特图集，最新优先',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'asian', label: '亚洲' },
      { key: 'amateur', label: '业余' },
      { key: 'cosplay', label: 'Cosplay' },
      { key: 'celebs', label: '名人' },
      { key: 'erotic', label: '色气' },
      { key: 'art', label: '艺术' },
      { key: 'fitness', label: '健身' },
      { key: 'tattoo', label: '纹身' },
      { key: 'thots', label: '网红' },
      { key: 'tiktok', label: 'TikTok' },
      { key: 'dark', label: '暗黑' },
      { key: 'porno', label: '成人' },
    ],
    linkPatterns: ['ososedki\\.com/photos/(' + SLUG + ')'],
    idPattern: '^(' + SLUG + ')$',
    i18n: {
      en: {
        '最新': 'Newest',
        '亚洲': 'Asian',
        '业余': 'Amateur',
        '名人': 'Celebs',
        '色气': 'Erotic',
        '艺术': 'Art',
        '健身': 'Fitness',
        '纹身': 'Tattoo',
        '网红': 'Thots',
        '暗黑': 'Dark',
        '成人': 'Porno',
        '分类': 'Category',
        '该站点不支持关键词搜索': 'This site has no keyword search',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '亚洲': '亞洲',
        '业余': '業餘',
        '名人': '名人',
        '色气': '色氣',
        '艺术': '藝術',
        '健身': '健身',
        '纹身': '紋身',
        '网红': '網紅',
        '暗黑': '暗黑',
        '成人': '成人',
        '分类': '分類',
        '该站点不支持关键词搜索': '本站不支援關鍵詞搜尋',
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
      const target = siteUrl(listPath(feed.path, pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length >= PER_PAGE };
    },

    async search(request = {}) {
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const category = filters.category ? String(filters.category) : '';
      if (!category) throw Park.error('CONFIG', '该站点不支持关键词搜索');
      const pageNo = pageNumber(request.page);
      const target = siteUrl(listPath('/category/' + encodeURIComponent(category), pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length >= PER_PAGE };
    },

    async detail(id) {
      const photo = await loadPhoto(this, id);
      return {
        id: String(id).trim(),
        title: photo.title,
        cover: photo.cover,
        coverAspect: 0.75,
        url: photo.url,
        mediaKind: 'comic',
        category: 'gallery',
        description: '',
        tags: photo.tags.length ? [{ namespace: 'category', label: '分类', tags: photo.tags }] : [],
        ...(photo.images.length ? { pages: photo.images.length } : {}),
        chapters: null,
        singleChapterId: 'images',
      };
    },

    async chapter(id) {
      const photo = await loadPhoto(this, id);
      if (!photo.images.length) throw Park.error('PARSE', '没有找到图片');
      return { pages: photo.images.map((url) => ({ url })) };
    },

    async thumbnails(id) {
      const photo = await loadPhoto(this, id);
      return { thumbnails: photo.images, hasNext: false };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = new RegExp('ososedki\\.com/photos/(' + SLUG + ')').exec(raw) ||
        new RegExp('^(' + SLUG + ')$').exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
