/*
 * 16K 图片资源库 (16k.club)
 * - 自建 PHP + Bootstrap，没有接口，直接解析 HTML。
 * - 列表分页是普通链接：/?p=2&size=50，热榜在 /top.html。
 * - 卡片是 Bootstrap 网格 .grid-item，图片在 img.16k.club，标题在 img 的 alt 上。
 * - 详情页 /post/<id>/：图集用 data-src 放原图（.jpg），src 是 webp 缩略图；
 *   正文里还混着广告图（只有 src、没有 data-src），所以只认带 data-src 的。
 * - 站点没有文字搜索（搜索框是跳到外站的番号搜索），因此不实现 search。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://16k.club';
  const DOMAINS = ['16k.club'];
  const PAGE_SIZE = 50;
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
    top: { path: '/top.html' },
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
    const match = /^\/post\/(\d{1,10})\/?$/.exec(String(value || ''));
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

  function nextPath(doc) {
    const next = doc.querySelector('.m-pagination-next a[href]');
    if (!next) return '';
    const target = siteUrl(next.getAttribute('href'));
    return target ? target.pathname + target.search : '';
  }

  // 热榜页是另一套 Tailwind 卡片（.bg-gray-100），字段位置不一样，单独解析。
  function topItemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.bg-gray-100')) {
      const link = card.querySelector('a[href^="/post/"]');
      if (!link) continue;
      const id = postId(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      const title = text(card.querySelector('h2')) || (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(id);
      const clicks = text(card.querySelector('h3'));
      const views = /(\d{1,9})/.exec(clicks.replace(/,/g, ''));
      items.push({
        id,
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
        ...(views ? { views: Number(views[1]) } : {}),
      });
    }
    return items;
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.grid-item')) {
      const link = card.querySelector('a[href^="/post/"]');
      if (!link) continue;
      const id = postId(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      const title = (img ? (img.getAttribute('alt') || '') : '') || text(card);
      if (!title) continue;
      seen.add(id);
      const badge = text(card.querySelector('.badge'));
      items.push({
        id,
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
        pages: /^\d{1,4}$/.test(badge) ? Number(badge) : undefined,
      });
    }
    return items.length ? items : topItemsOf(doc, base);
  }

  function galleryImages(doc, base) {
    const originals = [];
    const fallback = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const raw = img.getAttribute('data-src') || '';
      const src = raw ? publicUrl(raw, base) : '';
      const other = publicUrl(img.getAttribute('src') || '', base);
      if (src && !seen.has(src)) {
        seen.add(src);
        originals.push(src);
      }
      if (!raw && other && !seen.has(other)) {
        seen.add(other);
        fallback.push(other);
      }
    }
    return originals.length ? originals : fallback;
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
      (doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content') ||
      ('#' + key);
    const og = doc.querySelector('meta[property="og:image"]');
    const cover = og ? publicUrl(og.getAttribute('content'), target.href) : '';
    const images = galleryImages(doc, target.href);
    const value = { title: clean(title), cover: cover || images[0] || '', images, url: target.href };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  function clean(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  Park.register({
    key: 'sixteenk',
    name: '16K 图片资源库',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#20B2AA',
    description: '图片资源库，首页最新与热榜两个入口；站点只有番号搜索，没有文字搜索',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'top', label: '热榜' },
    ],
    linkPatterns: ['16k\\.club/post/(\\d{1,10})/?'],
    idPattern: '^(\\d{1,10})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '热榜': 'Top',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '热榜': '熱榜',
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
      const path = withPage(feed.path, pageNo);
      const target = siteUrl(path);
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const doc = Park.html.parse(html);
      const items = itemsOf(doc, target.href);
      const next = nextPath(doc);
      return {
        items,
        page: pageNo,
        hasNext: !!next,
        ...(next ? { cursor: next } : {}),
      };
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
      const match = /16k\.club\/post\/(\d{1,10})/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
