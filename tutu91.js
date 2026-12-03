/*
 * 91图图 (91tutu.cc)
 * - Astro 静态站，服务端渲染，直接解析 HTML。
 * - 列表：/page/N/，卡片是 .card-title 所在的那条链接，指向 /posts/<slug>/。
 * - 详情：/posts/<slug>/，图集全部托管在 image.91tutu.cc（声明域的子域）。
 * - 站点的分类只有 R16/R17/R18 这种分级，没有题材分类；搜索是前端过滤，
 *   /search/?q= 不返回结果，所以不实现 search，只保留最新。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://91tutu.cc';
  const DOMAINS = ['91tutu.cc'];
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
    r16: { path: '/category/R16/1/' },
    r17: { path: '/category/R17/1/' },
    r18: { path: '/category/R18/1/' },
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
    if (!base || base === '/') return pageNo > 1 ? '/page/' + pageNo + '/' : '/';
    // 分类路径形如 /category/R16/1/，翻页换最后那段
    return pageNo > 1 ? base.replace(/\d+\/$/, pageNo + '/') : base;
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const title of doc.querySelectorAll('.card-title')) {
      const link = title.closest('a[href]');
      if (!link) continue;
      const target = siteUrl(link.getAttribute('href'), base);
      if (!target) continue;
      const match = /^\/posts\/([^/?#]{2,200})\/?$/.exec(target.pathname);
      if (!match || seen.has(match[1])) continue;
      const img = link.querySelector('img');
      const name = text(title);
      if (!name) continue;
      seen.add(match[1]);
      items.push({
        id: decodeURIComponent(match[1]),
        title: name,
        cover: img ? publicUrl(img.getAttribute('src') || img.getAttribute('data-src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!key || key.length > 200) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/posts/' + encodeURIComponent(key) + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const url = publicUrl(img.getAttribute('src') || img.getAttribute('data-src'), target.href);
      if (!url || seen.has(url)) continue;
      if (!/image\.91tutu\.cc/.test(url)) continue;
      seen.add(url);
      images.push(url);
    }

    const title = text(doc.querySelector('h1')) ||
      text(doc.querySelector('title')).replace(/\s*-\s*91图图\s*$/, '') || key;
    const og = doc.querySelector('meta[property="og:image"]');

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
    key: 'tutu91',
    name: '91图图',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#E25822',
    description: '亚洲模特与写真套图，在线看图，最新优先',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'r18', label: 'R18' },
      { key: 'r17', label: 'R17' },
      { key: 'r16', label: 'R16' },
    ],
    linkPatterns: ['91tutu\\.cc/posts/([^/?#]{2,200})/'],
    idPattern: '^([^/?#]{2,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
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
      const match = /91tutu\.cc\/posts\/([^/?#]{2,200})\//.exec(raw) || /^([^/?#]{2,200})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
