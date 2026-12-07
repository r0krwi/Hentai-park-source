/*
 * 16K 梗图库 (16knote.com)
 * - 和 16k.club 同族，自建 PHP + Bootstrap，没有接口，纯 HTML 解析。
 * - 列表：/?p=N&size=50，卡片 .waterfall-item > a.waterfall-card[href="post/<id>/"]。
 * - 详情：/post/<id>/，图集在 .post-media-list 的 figure 里；img 的 src 是 webp 缩略图，
 *   data-src 才是原图（.jpg）。正文外的推广图不带 data-src，所以按容器取图就不会混进来。
 * - 站点没有文字搜索，只有番号搜索（跳外站），所以不实现 search。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://16knote.com';
  const DOMAINS = ['16knote.com', 'wp.com'];
  const PAGE_SIZE = 50;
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

  function postId(value) {
    const match = /(?:^|\/)post\/(\d{1,10})\/?$/.exec(String(value || ''));
    return match ? match[1] : '';
  }

  function withPage(path, pageNo) {
    const u = new URL(path, ORIGIN);
    if (pageNo > 1) {
      u.searchParams.set('p', String(pageNo));
      u.searchParams.set('size', String(PAGE_SIZE));
    }
    return u.pathname + u.search;
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.waterfall-item')) {
      const link = card.querySelector('a.waterfall-card[href]') || card.querySelector('a[href*="post/"]');
      if (!link) continue;
      const id = postId(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      const title = text(card.querySelector('.waterfall-title')) || (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(id);
      items.push({
        id,
        title,
        // 封面用 webp 缩略图（src），原图留给阅读页。
        cover: img ? publicUrl(img.getAttribute('src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/post/' + key + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const title = text(doc.querySelector('h1')) ||
      text(doc.querySelector('title')).replace(/\s*-\s*梗图库\s*$/, '') || ('#' + key);

    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('.post-media img, .post-media-list img')) {
      const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }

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
    key: 'sixteenknote',
    name: '16K 梗图库',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#2AA198',
    description: '图片资源站，首页瀑布流（站点只有番号搜索，无文字搜索）',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    linkPatterns: ['16knote\\.com/post/(\\d{1,10})/?'],
    idPattern: '^(\\d{1,10})$',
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
      const target = siteUrl(withPage(feed.path, pageNo));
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
      const match = /16knote\.com\/post\/(\d{1,10})/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
