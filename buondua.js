/*
 * Buondua
 * - 自建 CMS（generator: Buondua），服务端渲染，直接解析 HTML。
 * - 列表：.items-row 里的 a.item-link[href]，图片 i2.buondua.com；翻页 ?page=N。
 * - 详情：图集全在 div.article-fulltext 里，页面其它位置的 .item-image 是「热门/相关」推荐，
 *   不能一起抓，否则图集会被别人的封面塞满。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://buondua.com';
  const DOMAINS = ['buondua.com'];
  const CACHE_TTL = 60000;

  // 站点的 /tag/<slug> 和 /search 都 404，只有首页可用，所以不提供分类和搜索。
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

  function keyOf(target) {
    return target.pathname.replace(/^\/|\/$/g, '');
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const row of doc.querySelectorAll('.items-row')) {
      const link = row.querySelector('a.item-link[href]') || row.querySelector('a[href]');
      if (!link) continue;
      const target = siteUrl(link.getAttribute('href'), base);
      if (!target) continue;
      const key = keyOf(target);
      if (!key || seen.has(key)) continue;
      const img = row.querySelector('img');
      const title = ((link.getAttribute('title') || '') + '').trim() ||
        (img ? (img.getAttribute('alt') || '') : '').trim() ||
        text(row.querySelector('.item-title'));
      if (!title) continue;
      seen.add(key);
      items.push({
        id: key,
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
    if (!key || key.length > 220) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/' + key);
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    const body = doc.querySelector('.article-fulltext') || doc.querySelector('article') || doc;
    for (const img of body.querySelectorAll('img')) {
      const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')).replace(/\s*-\s*Buondua.*$/i, '') ||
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
    key: 'buondua',
    name: 'Buondua',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#2D98DA',
    description: '中日韩 Coser 与写真图集，支持标签与关键词搜索',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    linkPatterns: ['buondua\\.com/([^/?#]{2,220})'],
    idPattern: '^([^/?#]{2,220})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '秀人': 'Xiuren',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '秀人': '秀人',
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
      // 站点的分页是 JS 无限滚动（pagination 里的链接全是 javascript:;），只有第一页能取。
      if (pageNo > 1) return { items: [], page: pageNo, hasNext: false };
      const { doc, target } = await loadPage(this, feed.path || '/');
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
      const match = /buondua\.com\/([^/?#]{2,220})/.exec(raw) || /^([^/?#]{2,220})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
