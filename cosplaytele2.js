/*
 * CosplayTele (cosplaytele.com)
 * - WordPress 接口站，列表/搜索/详情走 /wp-json/wp/v2。
 * - 站点把视频单独放在「Video Cosplay」分类（id 850），这类帖子正文里挂一个
 *   cossora.stream 的内嵌播放页，同时还有图集；所以一个源里既有图也有视频，
 *   按帖子分别给 mediaKind。
 * - 视频条目不实现播放：播放页的媒体地址由 crypto-js 在客户端解出，没有直链；
 *   应用内 WebView 又播不动（同一页面在系统浏览器里能播），所以交给系统浏览器打开。
 * - 栏目顺序按「能持续更新」排：最新在最前，热门在第三位。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://cosplaytele.com';
  const DOMAINS = ['cosplaytele.com'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const CACHE_TTL = 60000;
  const VIDEO_CATEGORY = 850;
  // GitHub Pages 上的外壳页，只放一个 iframe。
  const SHELL = 'https://r0krwi.github.io/Hentai-park-source/player.html';

  const FEEDS = {
    latest: { source: 'api' },
    video: { source: 'api', category: VIDEO_CATEGORY },
    hot: { source: 'html', path: '/hot/' },
    game: { source: 'api', category: 398 },
    nude: { source: 'api', category: 193 },
    ero: { source: 'api', category: 194 },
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

  // 视频帖的播放页地址写在 iframe 里，一个帖子可能有多条线路。
  function episodesOf(html) {
    const episodes = [];
    const seen = new Set();
    const re = /<iframe[^>]+src="([^"]+)"/gi;
    let match;
    while ((match = re.exec(html))) {
      const url = publicUrl(match[1]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      episodes.push({ id: String(episodes.length + 1), title: '线路 ' + (episodes.length + 1), url });
    }
    return episodes;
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

  function itemFromPost(post) {
    if (!post || !post.id) return null;
    const content = (post.content && post.content.rendered) || '';
    const terms = termsOf(post);
    const isVideo = episodesOf(content).length > 0 ||
      terms.categories.some((term) => term.id === VIDEO_CATEGORY);
    const images = imagesOf(content);
    const title = clean(post.title && post.title.rendered) ||
      (terms.tags[0] && terms.tags[0].name) ||
      (terms.categories[0] && terms.categories[0].name) ||
      ('#' + post.id);
    let cover = featured(post);
    if (!cover && images.length) cover = { cover: images[0], aspect: 0.667 };
    return {
      id: decodeURIComponent(String(post.slug || post.id)),
      title,
      cover: cover ? cover.cover : '',
      coverAspect: cover ? cover.aspect : 0.667,
      uploaded: post.date || '',
      mediaKind: isVideo ? 'video' : 'comic',
      category: 'gallery',
      pages: images.length || undefined,
      badge: isVideo ? '视频' : '',
    };
  }

  // 热门页是 Flatsome 主题的静态列表，卡片 .col.post-item。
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
      const isVideo = !!card.querySelector('.icon-play');
      items.push({
        id: decodeURIComponent(match[1]),
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 0.56,
        mediaKind: isVideo ? 'video' : 'comic',
        category: 'gallery',
        badge: isVideo ? '视频' : '',
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const raw = String(id == null ? '' : id).trim();
    if (!raw) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(raw);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    let post = null;
    if (/^\d{1,10}$/.test(raw)) {
      post = await apiGet(source, apiUrl('/posts/' + raw, { _embed: '1' }));
    } else {
      const list = await apiGet(source, apiUrl('/posts', { slug: decodeURIComponent(raw), _embed: '1', per_page: '1' }));
      post = Array.isArray(list) && list.length ? list[0] : null;
    }
    if (!post || !post.id) throw Park.error('NOT_FOUND', '内容不存在');

    const content = (post.content && post.content.rendered) || '';
    const value = {
      post,
      item: itemFromPost(post),
      terms: termsOf(post),
      images: imagesOf(content),
      episodes: episodesOf(content),
    };
    cache.set(raw, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'cosplaytele2',
    name: 'CosplayTele',
    version: '0.0.5',
    minAppVersion: '0.14.0',
    // 视频条目交给系统浏览器打开：应用内 WebView 拿不到 cossora 的流（浏览器里能播，
    // 应用里一直转圈），而播放页的媒体地址是 CryptoJS 混淆解出来的，插件里解不了。
    // 应用判定 opensExternally = 源类型可播 && 无 videos() && 无 webVideo()，
    // 所以这里保留 video 类型、不实现任何播放方法。图集条目照旧走阅读器。
    type: 'video',
    category: 'gallery',
    color: '#E94F93',
    description: 'Cosplay 写真图集与视频，最新在最前，含视频、热门与分类',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'video', label: '视频' },
      { key: 'hot', label: '热门' },
      { key: 'game', label: '游戏角色' },
      { key: 'nude', label: 'Cosplay Nude' },
      { key: 'ero', label: 'Cosplay Ero' },
    ],
    linkPatterns: ['cosplaytele\\.com/([^/?#]{1,200})/'],
    idPattern: '^([^/?#]{1,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '视频': 'Videos',
        '热门': 'Popular',
        '游戏角色': 'Game characters',
        '线路': 'Server',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '没有可播放的地址': 'No playable source',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
      },
      'zh-Hant': {
        '最新': '最新',
        '视频': '影片',
        '热门': '熱門',
        '游戏角色': '遊戲角色',
        '线路': '線路',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有找到图片': '找不到圖片',
        '没有可播放的地址': '沒有可播放的位址',
        '请输入关键词': '請輸入關鍵詞',
        '加载失败': '載入失敗',
        '站点返回 HTTP {status}': '站點回傳 HTTP {status}',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);

      if (feed.source === 'html') {
        const path = pageNo > 1 ? feed.path + 'page/' + pageNo + '/' : feed.path;
        const target = siteUrl(path);
        if (!target) throw Park.error('CONFIG', '内容不存在');
        const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
        const items = hotItems(Park.html.parse(html), target.href);
        return { items, page: pageNo, hasNext: items.length > 0 };
      }

      const params = { per_page: PER_PAGE, page: pageNo, _embed: '1', orderby: 'date', order: 'desc' };
      if (feed.category) params.categories = String(feed.category);
      const posts = await apiGet(this, apiUrl('/posts', params));
      if (!Array.isArray(posts)) throw Park.error('PARSE', '加载失败');
      return { items: posts.map(itemFromPost).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const posts = await apiGet(this, apiUrl('/posts', {
        search: keyword, per_page: PER_PAGE, page: pageNo, _embed: '1',
      }));
      if (!Array.isArray(posts)) throw Park.error('PARSE', '加载失败');
      return { items: posts.map(itemFromPost).filter(Boolean), page: pageNo, hasNext: posts.length >= PER_PAGE };
    },

    async detail(id) {
      const { post, item, terms, images, episodes } = await loadPost(this, id);
      return {
        id: item.id,
        title: item.title,
        cover: item.cover,
        coverAspect: item.coverAspect,
        url: post.link || ORIGIN,
        mediaKind: item.mediaKind,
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
        chapters: episodes.length > 1
          ? episodes.map((episode) => ({ id: episode.id, title: episode.title }))
          : null,
        ...(episodes.length === 1 ? { singleChapterId: episodes[0].id } : {}),
      };
    },

    // 播放页放进仓库的 player.html 外壳里：应用会往顶层文档注入 Cloudflare 校验脚本，
    // 而这个播放器是混淆过的、带反调试检测，注入很容易把它搞崩（表现是一直转圈）。
    // 套进 iframe 后注入只落在外壳页，播放器在自己的文档里跑。
    async webVideo(id, episodeId) {
      const { episodes } = await loadPost(this, id);
      if (!episodes.length) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      const wanted = String(episodeId == null ? '' : episodeId);
      const picked = episodes.find((episode) => episode.id === wanted) || episodes[0];
      const player = new URL(picked.url);
      const wrapper = new URL(SHELL + '?src=' + encodeURIComponent(player.href) + '&name=' + encodeURIComponent('CosplayTele'));
      return {
        url: wrapper.href,
        navigationDomains: [wrapper.hostname],
        frameDomains: [player.hostname],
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
