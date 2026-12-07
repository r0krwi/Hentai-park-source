/*
 * Kiutaku
 * - 自建 CMS（generator: Xiuren），服务端渲染。
 * - 列表：.items-row 里 a.item-link[href="/<id>"]，翻页 ?page=N。
 * - 详情：/ <id>（纯数字），图集是普通 <img>，没有 data-src；标签里的图 alt 形如
 *   "<标题> photo 1-3"，靠这个 alt 规则认图集，避免把侧栏和推荐位的图抓进来。
 *   图片实际托管在 mitaku.net/wp-content/uploads（同集团的图床）。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://kiutaku.com';
  const DOMAINS = ['kiutaku.com', 'mitaku.net'];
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

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const row of doc.querySelectorAll('.items-row')) {
      const link = row.querySelector('a.item-link[href]') || row.querySelector('a[href]');
      if (!link) continue;
      const match = /^\/(\d{1,10})\/?$/.exec(link.getAttribute('href') || '');
      if (!match || seen.has(match[1])) continue;
      const img = row.querySelector('img');
      const title = text(row.querySelector('.item-content')) ||
        (img ? (img.getAttribute('alt') || '').replace(/\s*photo\s+\d+-\d+\s*$/i, '') : '') ||
        text(row);
      if (!title) continue;
      seen.add(match[1]);
      items.push({
        id: match[1],
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  async function loadPage(source, path) {
    const target = siteUrl(path);
    if (!target) throw Park.error('CONFIG', '内容不存在');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    return { doc: Park.html.parse(html), target };
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/' + key);
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const alt = img.getAttribute('alt') || '';
      const src = img.getAttribute('data-src') || img.getAttribute('src');
      const url = publicUrl(src, target.href);
      if (!url || seen.has(url)) continue;
      // 只认图集图：alt 是 "<标题> photo 1-N"，侧栏和推荐位的图没有这个标记。
      if (!/photo\s+\d+-\d+/i.test(alt)) continue;
      seen.add(url);
      images.push(url);
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content'))
        .replace(/\s*-\s*Kiutaku.*$/i, '') ||
      key;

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
    key: 'kiutaku',
    name: 'Kiutaku',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#F39C12',
    description: 'Coser 图集，最新一览（站点只有首页列表，没有分类和搜索）',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    linkPatterns: ['kiutaku\\.com/(\\d{1,10})/?'],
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
      // 分页是 JS 无限滚动，只有第一页能取。
      if (pageNo > 1) return { items: [], page: pageNo, hasNext: false };
      const { doc, target } = await loadPage(this, feed.path);
      return { items: itemsOf(doc, target.href), page: 1, hasNext: false };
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
      const match = /kiutaku\.com\/(\d{1,10})/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
