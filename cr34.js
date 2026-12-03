/*
 * Cosplay Rule34 (cosplayrule34.com)
 * - 自建站，服务端渲染。和 Ososedki 同一套模板，但有两点不同：
 *   卡片是 div.grid-item（用 onclick 跳转，封面写在 style 的 background-image 里，没有 <a> 包图片），
 *   标题在图上的 <a href="/post/<id>">，模特和角色是 /model/<名>、/cosplay/<名> 的徽章。
 * - 列表 /?page=N，分类 /category/<slug>；详情 /post/<id>，图集在 .photo-item 里。
 * - 没有关键词搜索，标签点下去走模特/角色/分类页。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://cosplayrule34.com';
  const DOMAINS = ['cosplayrule34.com'];
  const PER_PAGE = 10;
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { path: '/' },
    asian: { path: '/category/asian' },
    cosplay: { path: '/category/cosplay' },
    amateur: { path: '/category/amateur' },
    art: { path: '/category/art' },
    celebs: { path: '/category/celebs' },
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
    const root = base && base !== '/' ? base : '/';
    if (pageNo <= 1) return root;
    return root + (root.includes('?') ? '&' : '?') + 'page=' + pageNo;
  }

  // 封面写在 style="background-image: url(...)"。
  function bgUrl(node, base) {
    const style = node.getAttribute('style') || '';
    const m = /background-image:\s*url\(['"]?([^'")]+)['"]?\)/.exec(style);
    return m ? publicUrl(m[1], base) : '';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.grid-item')) {
      const link = card.querySelector('a[href^="/post/"]');
      if (!link) continue;
      const m = /^\/post\/(\d{1,10})\/?$/.exec(link.getAttribute('href') || '');
      if (!m || seen.has(m[1])) continue;
      const title = text(link);
      if (!title) continue;
      seen.add(m[1]);
      items.push({
        id: m[1],
        title,
        cover: bgUrl(card, base),
        coverAspect: 0.625,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  function tagsOf(doc, base) {
    const tags = { model: [], character: [] };
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('a[href^="/model/"], a[href^="/cosplay/"]')) {
      const href = anchor.getAttribute('href') || '';
      const name = text(anchor);
      if (!name || seen.has(href)) continue;
      const isModel = href.startsWith('/model/');
      const m = /^\/(?:model|cosplay)\/([^/?#]{1,120})\/?$/.exec(href);
      if (!m) continue;
      seen.add(href);
      tags[isModel ? 'model' : 'character'].push({
        name, keyword: name,
        filters: isModel ? { model: decodeURIComponent(m[1]) } : { character: decodeURIComponent(m[1]) },
      });
    }
    return tags;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/post/' + key);
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('figure.photo-item a[href], .photo-item a[href]')) {
      const href = anchor.getAttribute('href') || '';
      if (!/\.(?:webp|jpe?g|png)$/i.test(href)) continue;
      const url = publicUrl(href, target.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }
    if (!images.length) {
      const og = doc.querySelector('meta[property="og:image"]');
      const first = og ? publicUrl(og.getAttribute('content'), target.href) : '';
      if (first) images.push(first);
    }

    const title = text(doc.querySelector('h1')) ||
      text(doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }) || key;
    const og = doc.querySelector('meta[property="og:image"]');

    const value = {
      title,
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      tags: tagsOf(doc, target.href),
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'cosplayrule34',
    name: 'Cosplay Rule34',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#D63384',
    description: 'Cosplay 与 OnlyFans 泄露图集，含模特与角色标签',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'cosplay', label: 'Cosplay' },
      { key: 'asian', label: '亚洲' },
      { key: 'amateur', label: '业余' },
      { key: 'celebs', label: '名人' },
      { key: 'art', label: '艺术' },
    ],
    linkPatterns: ['cosplayrule34\\.com/post/(\\d{1,10})'],
    idPattern: '^(\\d{1,10})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '亚洲': 'Asian',
        '业余': 'Amateur',
        '名人': 'Celebs',
        '艺术': 'Art',
        '模特': 'Model',
        '角色': 'Character',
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
        '艺术': '藝術',
        '模特': '模特',
        '角色': '角色',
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
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async search(request = {}) {
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const pageNo = pageNumber(request.page);
      let base = '';
      if (filters.category) base = '/category/' + encodeURIComponent(String(filters.category));
      else if (filters.model) base = '/model/' + encodeURIComponent(String(filters.model));
      else if (filters.character) base = '/cosplay/' + encodeURIComponent(String(filters.character));
      if (!base) throw Park.error('CONFIG', '该站点不支持关键词搜索');
      const target = siteUrl(listPath(base, pageNo));
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const items = itemsOf(Park.html.parse(html), target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async detail(id) {
      const post = await loadPost(this, id);
      const groups = [];
      if (post.tags.model.length) groups.push({ namespace: 'model', label: '模特', tags: post.tags.model });
      if (post.tags.character.length) groups.push({ namespace: 'character', label: '角色', tags: post.tags.character });
      return {
        id: String(id).trim(),
        title: post.title,
        cover: post.cover,
        coverAspect: 0.625,
        url: post.url,
        mediaKind: 'comic',
        category: 'gallery',
        description: '',
        tags: groups,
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
      const match = /cosplayrule34\.com\/post\/(\d{1,10})/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
