/*
 * 青年美圖 (jrants.com)
 * - WordPress + GeneratePress，列表/搜索走 /wp-json/wp/v2。
 * - 永久链接是 /<年月日><序号>.html，跟文章 id 对不上，接口也不认这个号；所以
 *   作品 ID 就用链接里的那串数字，详情先取一次 HTML，从 <article id="post-..."> 里
 *   拿到真正的文章 id，再用接口取干净数据。链接和列表因此共用同一个 ID。
 * - 图源 m2.jrants.com，是声明域的子域，不需要单独开图片域。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://jrants.com';
  const DOMAINS = ['jrants.com'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const LIST_FIELDS = 'id,date,slug,title,link,featured_media,excerpt,_links,_embedded';
  const EMBED = 'wp:term,wp:featuredmedia';
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { category: 0 },
    sexyBody: { category: 346 },
    aiArt: { category: 369 },
    oumei: { category: 404 },
    pureBeauty: { category: 367 },
    fuliji: { category: 377 },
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
      if (!raw) return '';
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

  function keyFromLink(link) {
    const match = /(\d{8,})\.html/.exec(String(link || ''));
    return match ? match[1] : '';
  }

  async function apiGet(source, url) {
    const res = await source.http.get(url, {
      headers: { Accept: 'application/json', Referer: ORIGIN + '/' },
    });
    if (res.status < 200 || res.status >= 300) {
      throw Park.error('HTTP', '站点返回 HTTP {status}', { status: res.status, params: { status: res.status } });
    }
    try {
      return JSON.parse(res.body || '{}');
    } catch (_) {
      throw Park.error('PARSE', '加载失败');
    }
  }

  function imagesOf(html) {
    const urls = [];
    const seen = new Set();
    const re = /<img[^>]+src="([^"]+\.(?:webp|jpe?g|png|gif))[^"]*"/gi;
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
    const details = media.media_details || {};
    const width = Number(details.width);
    const height = Number(details.height);
    return {
      cover: publicUrl(media.source_url),
      aspect: width > 0 && height > 0 ? width / height : 0.667,
    };
  }

  function termsOf(post) {
    const groups = (post._embedded && post._embedded['wp:term']) || [];
    const categories = [];
    const tags = [];
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const term of Array.isArray(group) ? group : []) {
        if (!term || !term.name) continue;
        if (term.taxonomy === 'category') categories.push({ id: term.id, name: clean(term.name) });
        else if (term.taxonomy === 'post_tag') tags.push({ id: term.id, name: clean(term.name) });
      }
    }
    return { categories, tags };
  }

  function itemFromPost(post) {
    if (!post || !post.id) return null;
    const key = keyFromLink(post.link);
    if (!key) return null;
    const terms = termsOf(post);
    const images = imagesOf((post.content && post.content.rendered) || '');
    const title = clean(post.title && post.title.rendered) ||
      (terms.tags[0] && terms.tags[0].name) ||
      (terms.categories[0] && terms.categories[0].name) ||
      ('#' + post.id);
    let cover = featured(post);
    if (!cover && images.length) cover = { cover: images[0], aspect: 0.667 };
    return {
      id: key,
      title,
      cover: cover ? cover.cover : '',
      coverAspect: cover ? cover.aspect : 0.667,
      uploaded: post.date || '',
      mediaKind: 'comic',
      category: 'gallery',
      pages: images.length || undefined,
    };
  }

  async function listPosts(source, params) {
    const data = await apiGet(source, apiUrl('/posts', { per_page: PER_PAGE, _embed: EMBED, _fields: LIST_FIELDS, ...params }));
    if (!Array.isArray(data)) throw Park.error('PARSE', '加载失败');
    return data;
  }

  async function loadPost(source, id) {
    const raw = String(id == null ? '' : id).trim();
    if (!raw) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(raw);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    let postId = /^\d{1,10}$/.test(raw) ? raw : '';
    if (!postId) {
      // 链接号不是文章 id：先取详情页，从 <article id="post-…"> 里读出来。
      if (!/^\d{8,}$/.test(raw)) throw Park.error('NOT_FOUND', '作品编号无效');
      const target = new URL('/' + raw + '.html', ORIGIN);
      if (!Park.url.parse(target.href, target.href, DOMAINS)) throw Park.error('NOT_FOUND', '作品编号无效');
      const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const match = /id="post-(\d{1,10})"/.exec(html);
      if (!match) throw Park.error('NOT_FOUND', '内容不存在');
      postId = match[1];
    }

    const post = await apiGet(source, apiUrl('/posts/' + postId, { _embed: '1' }));
    if (!post || !post.id) throw Park.error('NOT_FOUND', '内容不存在');

    const value = {
      post,
      item: itemFromPost(post),
      terms: termsOf(post),
      images: imagesOf((post.content && post.content.rendered) || ''),
    };
    cache.set(raw, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'jrants',
    name: '青年美圖',
    version: '0.0.2',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#F2B84B',
    description: '写真与 Coser 图集，含臀乳尤物、AI 藝術、歐美、清純美女等分类，支持搜索',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'sexyBody', label: '臀乳尤物' },
      { key: 'aiArt', label: 'AI藝術' },
      { key: 'oumei', label: '歐美' },
      { key: 'pureBeauty', label: '清純美女' },
      { key: 'fuliji', label: '福利姬' },
    ],
    linkPatterns: ['jrants\\.com/(\\d{8,})\\.html'],
    idPattern: '^(\\d{8,})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '臀乳尤物': 'Curvy babes',
        'AI藝術': 'AI art',
        '歐美': 'Western',
        '清純美女': 'Pure beauty',
        '福利姬': 'Fan-service models',
        '分类': 'Category',
        '标签': 'Tags',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
      },
      'zh-Hant': {
        '最新': '最新',
        '分类': '分類',
        '标签': '標籤',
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
      const posts = await listPosts(this, {
        page: pageNo,
        ...(feed.category ? { categories: feed.category } : {}),
      });
      return { items: posts.map(itemFromPost).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async search(request = {}) {
      const pageNo = pageNumber(request.page);
      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const params = { page: pageNo };
      if (filters.category) params.categories = String(filters.category);
      if (filters.tag) params.tags = String(filters.tag);
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (keyword) params.search = keyword;
      if (!params.categories && !params.tags && !params.search) throw Park.error('CONFIG', '请输入关键词');
      const posts = await listPosts(this, params);
      return { items: posts.map(itemFromPost).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async detail(id) {
      const { post, item, terms, images } = await loadPost(this, id);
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
        tags: [
          ...(terms.categories.length
            ? [{
              namespace: 'category',
              label: '分类',
              tags: terms.categories.map((term) => ({ name: term.name, keyword: term.name, filters: { category: term.id } })),
            }]
            : []),
          ...(terms.tags.length
            ? [{
              namespace: 'tag',
              label: '标签',
              tags: terms.tags.map((term) => ({ name: term.name, keyword: term.name, filters: { tag: term.id } })),
            }]
            : []),
        ],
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
      const match = /jrants\.com\/(\d{8,})\.html/.exec(raw) || /^(\d{8,})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
