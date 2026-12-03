/*
 * XXCosplay (xxcosplay.com)
 * - 自建站，服务端渲染，直接解析 HTML；列表与相册都用 ?page=N 翻页。
 * - 卡片：a.break-inside-avoid[href="/albums/<slug>"]，图在 media.xxcosplay.com。
 * - 相册页 /albums/<slug>，图集与封面同域。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://xxcosplay.com';
  const DOMAINS = ['xxcosplay.com'];
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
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

  function albumSlug(value) {
    const match = /^\/albums\/([^/?#]{2,200})\/?$/.exec(String(value || ''));
    return match ? match[1] : '';
  }

  function listPath(pageNo) {
    return pageNo > 1 ? '/?page=' + pageNo : '/';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href^="/albums/"]')) {
      const slug = albumSlug(link.getAttribute('href'));
      if (!slug || seen.has(slug)) continue;
      const img = link.querySelector('img');
      const title = (img ? (img.getAttribute('alt') || '') : '').trim() || text(link);
      if (!title) continue;
      seen.add(slug);
      items.push({
        id: decodeURIComponent(slug),
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.8,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadAlbum(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!key || key.length > 200) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/albums/' + encodeURIComponent(key));
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      if (!/\/\/media\.xxcosplay\.com\//.test(url)) continue;
      seen.add(url);
      images.push(url);
    }

    const tags = [];
    const tagSeen = new Set();
    for (const anchor of doc.querySelectorAll('a[href^="/artists/"]')) {
      const name = text(anchor);
      const m = /^\/artists\/([^/?#]{2,120})\/?$/.exec(anchor.getAttribute('href') || '');
      if (!name || !m || tagSeen.has(m[1])) continue;
      tagSeen.add(m[1]);
      tags.push({ name, keyword: name, filters: { artist: m[1] } });
    }

    const title = text(doc.querySelector('h1')) ||
      text(doc.querySelector('title')).replace(/\s*[-|｜].*$/, '') || key;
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
    key: 'xxcosplay',
    name: 'XXCosplay',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#8E44AD',
    description: 'Cosplay 写真图集，最新优先',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    linkPatterns: ['xxcosplay\\.com/albums/([^/?#]{2,200})'],
    idPattern: '^([^/?#]{2,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '模特': 'Model',
        '该站点不支持关键词搜索': 'This site has no keyword search',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '模特': '模特',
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
      const target = siteUrl(listPath(pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async search(request = {}) {
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const artist = filters.artist ? String(filters.artist) : '';
      if (!artist) throw Park.error('CONFIG', '该站点不支持关键词搜索');
      const pageNo = pageNumber(request.page);
      const base = '/artists/' + encodeURIComponent(artist);
      const target = siteUrl(pageNo > 1 ? base + '?page=' + pageNo : base);
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async detail(id) {
      const album = await loadAlbum(this, id);
      return {
        id: String(id).trim(),
        title: album.title,
        cover: album.cover,
        coverAspect: 0.8,
        url: album.url,
        mediaKind: 'comic',
        category: 'gallery',
        description: '',
        tags: album.tags.length ? [{ namespace: 'artist', label: '模特', tags: album.tags }] : [],
        ...(album.images.length ? { pages: album.images.length } : {}),
        chapters: null,
        singleChapterId: 'images',
      };
    },

    async chapter(id) {
      const album = await loadAlbum(this, id);
      if (!album.images.length) throw Park.error('PARSE', '没有找到图片');
      return { pages: album.images.map((url) => ({ url })) };
    },

    async thumbnails(id) {
      const album = await loadAlbum(this, id);
      return { thumbnails: album.images, hasNext: false };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /xxcosplay\.com\/albums\/([^/?#]{2,200})/.exec(raw) || /^([^/?#]{2,200})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
