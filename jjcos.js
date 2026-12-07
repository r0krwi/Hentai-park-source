/*
 * JJCOS (jjcos.com)
 * - 自建站，服务端渲染。列表 /page/N（注意没有结尾斜杠）。
 * - 卡片 .img-box，链接形如 /post/<标题>/，标题里带空格和日文，所以 ID 用解码后的路径段，
 *   请求时再整体编码。
 * - 图集是 Jetpack 代理的图：i1.wp.com/reiobox.top/...，去掉查询串就是原图。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://jjcos.com';
  const DOMAINS = ['jjcos.com', 'wp.com'];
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
      // Jetpack 代理图去掉 resize 参数取原图
      if (/(^|\.)wp\.com$/.test(u.hostname)) u.search = '';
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

  function listPath(pageNo) {
    return pageNo > 1 ? '/page/' + pageNo : '/';
  }

  // 链接有的是绝对地址，有的是相对地址，统一解析成路径再取 ID。
  function postKey(href, base) {
    let path = String(href || '');
    try { path = new URL(path, base).pathname; } catch (_) { /* 保持原样 */ }
    const m = /^\/post\/([^/?#]{2,300})\/?$/.exec(path);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href*="/post/"]')) {
      const key = postKey(link.getAttribute('href'), base);
      if (!key || seen.has(key)) continue;
      const img = link.querySelector('img') || (link.parentElement && link.parentElement.querySelector('img'));
      const title = (img ? (img.getAttribute('alt') || '') : '').trim() || text(link);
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

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!key || key.length > 300) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/post/' + encodeURIComponent(key) + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      // 站内只留图片资源站的图，头像和图标不要
      if (!/(^|\.)wp\.com$/.test(new URL(url).hostname)) continue;
      seen.add(url);
      images.push(url);
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')) ||
      key;

    const value = {
      title: title.replace(/\s*[-|｜]\s*JJCOS.*$/i, '').trim(),
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'jjcos',
    name: 'JJCOS',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#F5A623',
    description: '日本写真与 Coser 图集，最新优先',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    linkPatterns: ['jjcos\\.com/post/([^/?#]{2,300})/'],
    idPattern: '^([^/?#]{2,300})$',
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
      const target = siteUrl(listPath(pageNo));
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
      const match = /jjcos\.com\/post\/([^/?#]{2,300})\//.exec(raw) || /^([^/?#]{2,300})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
