/*
 * HotGirl.asia
 * - WordPress。列表和搜索走 /wp-json/wp/v2（七万多篇、每页 24 条），
 *   但正文里没有图（接口的 content 只有一段介绍），所以详情页要单独取 HTML 解析图集。
 * - 详情页图集在 .galeria_img，图片托管在 files.everiaclub.com（外部图源）；
 *   页面其它位置的 mli-thumb 是推荐列表的缩略图，不能一起抓。
 * - 站点首页的翻页是 WP admin-ajax，没有普通分页地址，所以列表统一走接口。
 * - 作品 ID 用 slug：链接是 /<slug>/，slug 里带中文和韩文。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://hotgirl.asia';
  const DOMAINS = ['hotgirl.asia', 'everiaclub.com'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const LIST_FIELDS = 'id,date,slug,title,link,featured_media,excerpt,_links,_embedded';
  const EMBED = 'wp:term,wp:featuredmedia';
  const CACHE_TTL = 60000;

  const FEEDS = {
    latest: { category: 0 },
    japan: { category: 13 },
    chinese: { category: 12 },
    korea: { category: 11 },
    cosplay: { category: 501 },
    xiuren: { category: 18 },
  };

  const cache = new Map();

  // 未登录访问 wp-admin 会跳到 wp-login，用最终地址判断登录态；被 WAF 挡时返回 null（未知）。
  // 没有 WordPress 登录 Cookie 就直接报未登录，省掉一次可能很慢的探测。
  async function hasLoginCookie(source) {
    try {
      const jar = await source.cookies.get(ORIGIN);
      return Object.keys(jar || {}).some((k) => k.indexOf('wordpress_logged_in') === 0);
    } catch (_) {
      return false;
    }
  }

  async function wpProbe(source) {
    try {
      const res = await source.http.get(ORIGIN + '/wp-admin/profile.php', { headers: { Referer: ORIGIN + '/' }, mode: 'native', timeout: 12000 });
      const url = String(res.url || '');
      if (res.status !== 200) return null;
      return /wp-login\.php/.test(url) ? { loggedIn: false } : { loggedIn: true, name: '' };
    } catch (_) {
      return null;
    }
  }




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

  function slugOf(post) {
    const match = /\/([^/]+)\/?$/.exec(String((post && post.link) || ''));
    return match ? decodeURIComponent(match[1]) : '';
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

  function coverOf(post) {
    const list = (post._embedded && post._embedded['wp:featuredmedia']) || [];
    const media = Array.isArray(list) ? list[0] : list;
    const details = (media && media.media_details) || {};
    const width = Number(details.width);
    const height = Number(details.height);
    return {
      cover: media && media.source_url ? publicUrl(media.source_url) : '',
      aspect: width > 0 && height > 0 ? width / height : 0.667,
    };
  }

  function itemFromPost(post) {
    if (!post || !post.id) return null;
    const id = slugOf(post);
    if (!id) return null;
    const terms = termsOf(post);
    const title = clean(post.title && post.title.rendered) ||
      (terms.tags[0] && terms.tags[0].name) ||
      (terms.categories[0] && terms.categories[0].name) ||
      ('#' + post.id);
    const cover = coverOf(post);
    return {
      id,
      title,
      cover: cover.cover,
      coverAspect: cover.aspect,
      uploaded: post.date || '',
      mediaKind: 'comic',
      category: 'gallery',
    };
  }

  async function listPosts(source, params) {
    const data = await apiGet(source, apiUrl('/posts', { per_page: PER_PAGE, _embed: EMBED, _fields: LIST_FIELDS, ...params }));
    if (!Array.isArray(data)) throw Park.error('PARSE', '加载失败');
    return data;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!key || key.length > 220) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = Park.url.parse('/' + encodeURIComponent(key) + '/', ORIGIN, DOMAINS);
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const images = [];
    const seen = new Set();
    const gallery = doc.querySelector('.galeria_img');
    if (gallery) {
      for (const img of gallery.querySelectorAll('img')) {
        const url = publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), target.href);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        images.push(url);
      }
    }

    const ogImage = doc.querySelector('meta[property="og:image"]');
    const title = clean(doc.querySelector('h1')) ||
      clean((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content'))
        .replace(/\s*-\s*HotGirl.*$/i, '') || key;

    const value = {
      title,
      cover: ogImage ? publicUrl(ogImage.getAttribute('content'), target.href) : (images[0] || ''),
      images,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'hotgirl',
    name: 'HotGirl.asia',
    version: '0.0.6',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#E4405F',
    description: '亚洲写真与 Coser 图集，日本/中国/韩国/Cosplay/秀人分类，七万多篇',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'japan', label: '日本' },
      { key: 'chinese', label: '中国' },
      { key: 'korea', label: '韩国' },
      { key: 'cosplay', label: 'Cosplay' },
      { key: 'xiuren', label: '秀人' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: '站点账号',
      hint: '在打开的页面里登录，登录后应用会自动取得 Cookie',
      loginUrl: 'https://hotgirl.asia/wp-login.php',
      cookieUrl: 'https://hotgirl.asia/',
      async login(values) {
        // 应用把网页登录时抓到的 Cookie 传进来，先写进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        const state = await wpProbe(this);
        if (!state || !state.loggedIn) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: state.name || '' };
      },
      async logout() {
        try { await this.http.get(ORIGIN + '/wp-login.php?action=logout', { headers: { Referer: ORIGIN + '/' } }); } catch (_) {}
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        if (!(await hasLoginCookie(this))) return { loggedIn: false, name: '', configured: true };
        const state = await wpProbe(this);
        return { loggedIn: !!(state && state.loggedIn), name: state && state.name ? state.name : '', configured: true };
      },
    },
    linkPatterns: ['hotgirl\\.asia/([^/?#]{2,220})/'],
    idPattern: '^([^/?#]{2,220})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '日本': 'Japanese',
        '中国': 'Chinese',
        '韩国': 'Korean',
        '秀人': 'Xiuren',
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
        '日本': '日本',
        '中国': '中國',
        '韩国': '韓國',
        '秀人': '秀人',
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
      const match = /hotgirl\.asia\/([^/?#]{2,220})\/?/.exec(raw) || /^([^/?#]{2,220})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
