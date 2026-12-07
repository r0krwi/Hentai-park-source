/*
 * Asianude4u (www.asianude4u.net)
 * - WordPress 接口站。列表用 `_fields` 裁掉正文（带正文一页很大），列表只看字段，
 *   详情才取正文解析图片（一篇通常几十张）。
 * - 分类是厂牌/系列：Graphis、ASIAN4YOU、Met-Art、Cosplay、Femjoy 等。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://www.asianude4u.net';
  const DOMAINS = ['asianude4u.net'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const CACHE_TTL = 60000;
  const SLUG_RE = '[^/?#]{1,200}';
  const LIST_FIELDS = 'id,date,slug,title,link,featured_media,excerpt,_links,_embedded';
  const EMBED = 'wp:term,wp:featuredmedia';

  const FEEDS = {
    latest: { category: 0 },
    cosplay: { slug: 'cosplay' },
    graphis: { slug: 'graphis-collection-2002-2022' },
    asian4you: { slug: 'asian4you' },
    metart: { slug: 'met-art' },
    femjoy: { slug: 'femjoy-nude-art' },
    photodromm: { slug: 'photodromm' },
  };

  const cache = new Map();

  function apiUrl(path, params) {
    const u = new URL(API + path);
    for (const [key, value] of Object.entries(params || {})) {
      if (value === undefined || value === null || value === '') continue;
      u.searchParams.set(key, String(value));
    }
    return u.href;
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

  function clean(value) {
    return Park.html.strip(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim();
  }

  function pageNumber(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  async function apiGet(source, url) {
    // 同站分类要用 slug 查 id，所以先缓存分类表。
    const res = await source.http.get(url, {
      headers: { Accept: 'application/json', Referer: ORIGIN + '/' },
    });
    if (res.status === 400) return [];
    if (res.status < 200 || res.status >= 300) {
      throw Park.error('HTTP', '站点返回 HTTP {status}', { status: res.status, params: { status: res.status } });
    }
    try {
      return JSON.parse(res.body || '[]');
    } catch (_) {
      throw Park.error('PARSE', '加载失败');
    }
  }

  let categoryIds = null;
  async function categoryId(source, slug) {
    if (!slug) return 0;
    if (!categoryIds) {
      const list = await apiGet(source, apiUrl('/categories', { per_page: '100', parent: '0' }));
      categoryIds = new Map();
      for (const c of Array.isArray(list) ? list : []) {
        if (c && c.slug) categoryIds.set(String(c.slug), Number(c.id) || 0);
      }
    }
    return categoryIds.get(slug) || 0;
  }

  function imagesOf(html) {
    const urls = [];
    const seen = new Set();
    const re = /<img[^>]+(?:data-src|src)="([^"]+\.(?:webp|jpe?g|png|gif))[^"]*"/gi;
    let match;
    while ((match = re.exec(html))) {
      const url = publicUrl(match[1]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }

  function featured(post) {
    const list = (post._embedded && post._embedded['wp:featuredmedia']) || [];
    const media = Array.isArray(list) ? list[0] : list;
    if (!media || typeof media !== 'object' || !media.source_url) return null;
    const d = media.media_details || {};
    const w = Number(d.width), h = Number(d.height);
    return { cover: publicUrl(media.source_url), aspect: w > 0 && h > 0 ? w / h : 0.667 };
  }

  function termsOf(post) {
    const groups = (post._embedded && post._embedded['wp:term']) || [];
    const categories = [], tags = [];
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const term of Array.isArray(group) ? group : []) {
        if (!term || !term.name) continue;
        if (term.taxonomy === 'category') categories.push({ slug: term.slug, name: clean(term.name) });
        else if (term.taxonomy === 'post_tag') tags.push({ name: clean(term.name) });
      }
    }
    return { categories, tags };
  }

  function itemOf(post) {
    if (!post || !post.id) return null;
    const terms = termsOf(post);
    const title = clean(post.title && post.title.rendered) || (terms.tags[0] && terms.tags[0].name) || ('#' + post.id);
    const cover = featured(post);
    return {
      id: decodeURIComponent(String(post.slug || post.id)),
      title,
      cover: cover ? cover.cover : '',
      coverAspect: cover ? cover.aspect : 0.667,
      uploaded: post.date || '',
      mediaKind: 'comic',
      category: 'gallery',
    };
  }

  async function listPosts(source, params) {
    const data = await apiGet(source, apiUrl('/posts', {
      per_page: PER_PAGE, _embed: EMBED, _fields: LIST_FIELDS, orderby: 'date', order: 'desc', ...params,
    }));
    return Array.isArray(data) ? data : [];
  }

  async function loadPost(source, id) {
    const raw = String(id == null ? '' : id).trim();
    if (!raw) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(raw);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;
    let post = null;
    if (/^\d{1,10}$/.test(raw)) {
      post = await apiGet(source, apiUrl('/posts/' + raw, { _embed: EMBED }));
    } else {
      const list = await apiGet(source, apiUrl('/posts', { slug: decodeURIComponent(raw), _embed: EMBED, per_page: '1' }));
      post = Array.isArray(list) && list.length ? list[0] : null;
    }
    if (!post || !post.id) throw Park.error('NOT_FOUND', '内容不存在');
    const images = imagesOf((post.content && post.content.rendered) || '');
    const value = { post, item: itemOf(post), terms: termsOf(post), images };
    cache.set(raw, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'asianude4u',
    name: 'Asianude4u',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#9B59B6',
    description: '亚洲写真图集，Graphis/Met-Art/ASIAN4YOU 等厂牌分类',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'cosplay', label: 'Cosplay' },
      { key: 'graphis', label: 'Graphis' },
      { key: 'asian4you', label: 'ASIAN4YOU' },
      { key: 'metart', label: 'Met-Art' },
      { key: 'femjoy', label: 'Femjoy' },
      { key: 'photodromm', label: 'Photodromm' },
    ],
    linkPatterns: ['asianude4u\\.net/(?:[a-z0-9-]+/)*(' + SLUG_RE + ')/'],
    idPattern: '^([^/?#]{1,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
      },
      'zh-Hant': {
        '最新': '最新',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有找到图片': '找不到圖片',
        '请输入关键词': '請輸入關鍵詞',
        '加载失败': '載入失敗',
        '站点返回 HTTP {status}': '站點回傳 HTTP {status}',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);
      const category = feed.slug ? await categoryId(this, feed.slug) : (feed.category || 0);
      const posts = await listPosts(this, {
        page: pageNo,
        ...(category ? { categories: String(category) } : {}),
      });
      return { items: posts.map(itemOf).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const posts = await listPosts(this, { search: keyword, page: pageNo });
      return { items: posts.map(itemOf).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async detail(id) {
      const { post, item, terms, images } = await loadPost(this, id);
      const groups = [];
      if (terms.categories.length) {
        groups.push({
          namespace: 'category', label: '分类',
          tags: terms.categories.map((t) => ({ name: t.name, keyword: t.name })),
        });
      }
      if (terms.tags.length) {
        groups.push({
          namespace: 'tag', label: '标签',
          tags: terms.tags.map((t) => ({ name: t.name, keyword: t.name })),
        });
      }
      return {
        id: item.id,
        title: item.title,
        cover: item.cover,
        coverAspect: item.coverAspect,
        url: post.link || ORIGIN,
        mediaKind: 'comic',
        category: 'gallery',
        description: clean(post.excerpt && post.excerpt.rendered),
        uploaded: post.date || '',
        tags: groups,
        ...(images.length ? { pages: images.length } : {}),
        chapters: null,
        singleChapterId: 'images',
      };
    },

    async chapter(id) {
      const { images } = await loadPost(this, id);
      if (!images.length) throw Park.error('PARSE', '没有找到图片');
      return { pages: images.map((url) => ({ url })) };
    },

    async thumbnails(id) {
      const { images } = await loadPost(this, id);
      return { thumbnails: images, hasNext: false };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /asianude4u\.net\/(?:[a-z0-9-]+\/)*([^/?#]{1,200})\/?/.exec(raw) || /^([^/?#]{1,200})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
