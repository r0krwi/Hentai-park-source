/*
 * ASMROGER (asmroger.com)
 * - WordPress 站，内容走 /wp-json/wp/v2：列表、搜索、详情都用接口，不解析主题 HTML。
 * - 每篇正文里塞一个播放器，外加一个「服务器」下拉，最多三四个线路；播放交给应用内网页，
 *   因为播放器（abyssplayer / firestream / playmate）自己再去换流地址，没有可直接验证的直链。
 * - 封面取 featuredmedia，拿不到再退回正文第一张图。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://asmroger.com';
  const DOMAINS = ['asmroger.com'];
  const API = ORIGIN + '/wp-json/wp/v2';
  const PER_PAGE = 24;
  const LIST_FIELDS = 'id,date,slug,title,link,featured_media,excerpt,_links,_embedded';
  const EMBED = 'wp:term,wp:featuredmedia';
  const CACHE_TTL = 60000;
  // GitHub Pages 上的播放器外壳页（只放一个 iframe，绕开播放页的顶层跳转）。
  const SHELL = 'https://r0krwi.github.io/Hentai-park-source/player.html';

  // 站点自己的分类 id：类别 + 少量固定用途分类。
  const FEEDS = {
    latest: { category: 0 },
    nsfw: { category: 4 },
    live: { category: 5 },
    vtuber: { category: 6 },
    requested: { category: 29 },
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
    const raw = String(value == null ? '' : value);
    return Park.html.strip(raw).replace(/\s+/g, ' ').trim();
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

  function featured(post) {
    const list = (post._embedded && post._embedded['wp:featuredmedia']) || [];
    const media = Array.isArray(list) ? list[0] : list;
    if (!media || typeof media !== 'object') return null;
    const details = media.media_details || {};
    const cover = publicUrl(media.source_url);
    if (!cover) return null;
    const width = Number(details.width);
    const height = Number(details.height);
    return { cover, aspect: width > 0 && height > 0 ? width / height : 16 / 9 };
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
    const title = clean(post.title && post.title.rendered);
    if (!title) return null;
    let cover = featured(post);
    if (!cover) {
      const html = (post.content && post.content.rendered) || '';
      const match = /<img[^>]+src="([^"]+)"/i.exec(html);
      if (match) {
        const url = publicUrl(match[1]);
        if (url) cover = { cover: url, aspect: 16 / 9 };
      }
    }
    const terms = termsOf(post);
    return {
      id: String(post.id),
      title,
      cover: cover ? cover.cover : '',
      coverAspect: cover ? cover.aspect : 16 / 9,
      uploaded: post.date || '',
      mediaKind: 'video',
      category: 'asmr',
      badge: terms.categories.length ? terms.categories[0].name : '',
    };
  }

  async function listPosts(source, params) {
    const url = apiUrl('/posts', { per_page: PER_PAGE, _embed: EMBED, _fields: LIST_FIELDS, ...params });
    const data = await apiGet(source, url);
    if (!Array.isArray(data)) throw Park.error('PARSE', '加载失败');
    return data;
  }

  function workPage(items, pageNo) {
    return {
      items,
      page: pageNo,
      hasNext: items.length >= PER_PAGE,
    };
  }

  // 正文里的线路下拉：<option value="https://player...">Server 1</option>
  function episodesOf(html) {
    const episodes = [];
    const seen = new Set();
    const optionRe = /<option[^>]+value="([^"]+)"[^>]*>([^<]*)<\/option>/gi;
    let match;
    while ((match = optionRe.exec(html))) {
      const url = publicUrl(match[1]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const label = clean(match[2]);
      episodes.push({ id: String(episodes.length + 1), title: label || ('线路 ' + (episodes.length + 1)), url });
    }
    if (episodes.length) return episodes;
    const iframeRe = /<iframe[^>]+src="([^"]+)"/gi;
    while ((match = iframeRe.exec(html))) {
      const url = publicUrl(match[1]);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      episodes.push({ id: String(episodes.length + 1), title: '线路 ' + (episodes.length + 1), url });
    }
    return episodes;
  }

  async function loadPost(source, id) {
    const key = String(id);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const post = await apiGet(source, apiUrl('/posts/' + key, { _embed: '1' }));
    if (!post || !post.id) throw Park.error('NOT_FOUND', '内容不存在');
    const value = { post, episodes: episodesOf((post.content && post.content.rendered) || '') };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'asmroger',
    name: 'ASMROGER',
    version: '0.0.5',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'asmr',
    color: '#7C4DFF',
    description: 'R18 ASMR 音声与真人类影像，支持分类浏览、关键词搜索与多线路播放',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'nsfw', label: 'NSFW' },
      { key: 'live', label: '真人 ASMR' },
      { key: 'vtuber', label: 'VTuber ASMR' },
      { key: 'requested', label: '求片' },
    ],
    linkPatterns: ['asmroger\\.com/index\\.php/(\\d{1,10})/'],
    idPattern: '^(\\d{1,10})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '真人 ASMR': 'Live-action ASMR',
        '求片': 'Requested',
        '线路': 'Server',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有可播放的地址': 'No playable source',
        '加载失败': 'Failed to load',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
        '分类': 'Category',
        '标签': 'Tags',
        '未知栏目': 'Unknown section',
        '请输入关键词': 'Enter a keyword',
      },
      'zh-Hant': {
        '最新': '最新',
        '真人 ASMR': '真人 ASMR',
        '求片': '求片',
        '线路': '線路',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有可播放的地址': '沒有可播放的位址',
        '加载失败': '載入失敗',
        '站点返回 HTTP {status}': '站點回傳 HTTP {status}',
        '分类': '分類',
        '标签': '標籤',
        '未知栏目': '未知欄目',
        '请输入关键词': '請輸入關鍵詞',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '未知栏目');
      const pageNo = pageNumber(request.page);
      const posts = await listPosts(this, {
        page: pageNo,
        ...(feed.category ? { categories: feed.category } : {}),
      });
      const items = posts.map(itemFromPost).filter(Boolean);
      return workPage(items, pageNo);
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
      return workPage(posts.map(itemFromPost).filter(Boolean), pageNo);
    },

    async detail(id) {
      const { post, episodes } = await loadPost(this, id);
      const item = itemFromPost(post) || {};
      const terms = termsOf(post);
      const description = clean(post.excerpt && post.excerpt.rendered);
      return {
        id: String(post.id),
        title: item.title,
        cover: item.cover,
        coverAspect: item.coverAspect,
        url: post.link || (ORIGIN + '/index.php/' + post.id + '/'),
        mediaKind: 'video',
        category: 'asmr',
        description,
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
        chapters: episodes.length > 1
          ? episodes.map((episode) => ({ id: episode.id, title: episode.title }))
          : null,
        ...(episodes.length === 1 ? { singleChapterId: episodes[0].id } : {}),
      };
    },

    // 播放页有防嵌入：顶层打开会跳到 abyss.to。仓库里的 player.html 把它套进 iframe，
    // 于是 top != self，跳转判断不成立；用户也只看到播放器，不会看到整页 WP。
    async webVideo(id, episodeId) {
      const { episodes } = await loadPost(this, id);
      if (!episodes.length) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      const wanted = String(episodeId == null ? '' : episodeId);
      const picked = episodes.find((episode) => episode.id === wanted) || episodes[0];
      const player = new URL(picked.url);
      const wrapper = new URL(SHELL + '?src=' + encodeURIComponent(player.href) + '&name=' + encodeURIComponent('ASMROGER'));
      const frames = [];
      for (const episode of episodes) {
        try {
          const host = new URL(episode.url).hostname;
          if (!frames.includes(host)) frames.push(host);
        } catch (_) { /* 地址无效的线路忽略 */ }
      }
      return {
        url: wrapper.href,
        navigationDomains: [wrapper.hostname],
        frameDomains: frames,
      };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /asmroger\.com\/index\.php\/(\d{1,10})\/?/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
