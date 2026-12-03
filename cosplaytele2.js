/*
 * CosplayTele (cosplaytele.com)
 * - WordPress 接口站，列表/搜索/详情走 /wp-json/wp/v2。
 * - 列表请求用 `_fields` 裁掉正文：带正文一页要 1MB，裁掉后 145KB。列表里也不做任何
 *   HTML 扫描，只在详情页解析图片。
 * - 栏目：最新（默认，按发布时间倒序）、热门（站点自己的 /hot/ 静态列表）、以及站点分类。
 * - 纯图集源：视频帖（「Video Cosplay」分类）的图片照常可读，但播放器在内嵌页里、
 *   媒体地址由页面脚本解出，没有直链，所以这个源不提供播放。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://cosplaytele.com';
  const DOMAINS = ['cosplaytele.com'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const CACHE_TTL = 60000;
  const LIST_FIELDS = 'id,date,slug,title,link,featured_media,excerpt,_links,_embedded';
  const EMBED = 'wp:term,wp:featuredmedia';

  const FEEDS = {
    latest: { type: 'api' },
    hot: { type: 'html', path: '/hot/' },
    game: { type: 'api', category: 398 },
    nude: { type: 'api', category: 193 },
    ero: { type: 'api', category: 194 },
    anime: { type: 'api', category: 399 },
    video: { type: 'api', category: 850 },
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

  function clean(value) {
    return Park.html.strip(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim();
  }

  function text(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function pageNumber(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  async function apiGet(source, url) {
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

  function featured(post) {
    const list = (post._embedded && post._embedded['wp:featuredmedia']) || [];
    const media = Array.isArray(list) ? list[0] : list;
    if (!media || typeof media !== 'object' || !media.source_url) return null;
    const details = media.media_details || {};
    const width = Number(details.width);
    const height = Number(details.height);
    return { cover: publicUrl(media.source_url), aspect: width > 0 && height > 0 ? width / height : 0.667 };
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

  // 列表里只用接口字段，不碰正文。
  function itemFromPost(post) {
    if (!post || !post.id) return null;
    const terms = termsOf(post);
    const title = clean(post.title && post.title.rendered) ||
      (terms.tags[0] && terms.tags[0].name) ||
      (terms.categories[0] && terms.categories[0].name) ||
      ('#' + post.id);
    const cover = featured(post);
    return {
      id: decodeURIComponent(String(post.slug || post.id)),
      title,
      cover: cover ? cover.cover : '',
      coverAspect: cover ? cover.aspect : 0.667,
      uploaded: post.date || '',
      mediaKind: 'comic',
      category: 'gallery',
      badge: terms.categories.find((term) => /anime|game|erotic|nude/i.test(term.name))?.name || '',
    };
  }

  // 热门页是 Flatsome 主题的静态列表，卡片 .col.post-item，带 .icon-play 的表示原站挂了视频。
  function hotItems(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.col.post-item')) {
      const link = card.querySelector('.post-title a[href]') || card.querySelector('a.plain[href]');
      if (!link) continue;
      const target = siteUrl(link.getAttribute('href'), base);
      if (!target) continue;
      const match = /^\/([^/?#]+)\/?$/.exec(target.pathname);
      if (!match || seen.has(match[1])) continue;
      const img = card.querySelector('img');
      const title = text(card.querySelector('.post-title')) || (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(match[1]);
      items.push({
        id: decodeURIComponent(match[1]),
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.56,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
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
      const list = await apiGet(source, apiUrl('/posts', {
        slug: decodeURIComponent(raw), _embed: EMBED, per_page: '1',
      }));
      post = Array.isArray(list) && list.length ? list[0] : null;
    }
    if (!post || !post.id) throw Park.error('NOT_FOUND', '内容不存在');

    const content = (post.content && post.content.rendered) || '';
    const value = { post, item: itemFromPost(post), terms: termsOf(post), images: imagesOf(content) };
    cache.set(raw, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'cosplaytele2',
    name: 'CosplayTele',
    version: '0.1.0',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#E94F93',
    description: 'Cosplay 写真图集，最新在最前，含热门与分类',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'hot', label: '热门' },
      { key: 'game', label: '游戏角色' },
      { key: 'nude', label: 'Cosplay Nude' },
      { key: 'ero', label: 'Cosplay Ero' },
      { key: 'anime', label: 'Cosplay Anime' },
      { key: 'video', label: 'Video Cosplay' },
    ],
    linkPatterns: ['cosplaytele\\.com/([^/?#]{1,200})/'],
    idPattern: '^([^/?#]{1,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '热门': 'Popular',
        '游戏角色': 'Game characters',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
      },
      'zh-Hant': {
        '最新': '最新',
        '热门': '熱門',
        '游戏角色': '遊戲角色',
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

      if (feed.type === 'html') {
        const path = pageNo > 1 ? feed.path + 'page/' + pageNo + '/' : feed.path;
        const target = siteUrl(path);
        if (!target) throw Park.error('CONFIG', '内容不存在');
        const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
        const items = hotItems(Park.html.parse(html), target.href);
        return { items, page: pageNo, hasNext: items.length > 0 };
      }

      const posts = await listPosts(this, {
        page: pageNo,
        ...(feed.category ? { categories: String(feed.category) } : {}),
      });
      return { items: posts.map(itemFromPost).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const posts = await listPosts(this, { search: keyword, page: pageNo });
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
              tags: terms.categories.map((term) => ({ name: term.name, keyword: term.name })),
            }]
            : []),
          ...(terms.tags.length
            ? [{
              namespace: 'tag',
              label: '标签',
              tags: terms.tags.map((term) => ({ name: term.name, keyword: term.name })),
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
      const match = /cosplaytele\.com\/([^/?#]{1,200})\//.exec(raw) || /^([^/?#]{1,200})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
