/*
 * PornAvhd (pornavhd.com)
 * - WordPress 视频站，接口 403，所以列表和详情都解析 HTML。
 * - 列表：/page/N/，卡片是 <a href="/YYYY/MM/DD/<slug>/" title="…">，封面 .video-main-thumb，
 *   时长在 .duration。
 * - 详情：正文里是一个指向 video.playerrecord.cfd 的内嵌播放页（JW Player）。
 *   播放页的媒体地址是运行时由它的 JS 换出来的（实测抓到的 m3u8 不需要 Referer、CORS 全开，
 *   但地址按视频签发，无法从帖子页推导），所以这里走 webVideo：把播放页套进仓库的外壳页加载。
 * - 因为要用 webVideo，源类型必须是 video（应用里 usesWebVideo 只看源类型是否可播）。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://pornavhd.com';
  const DOMAINS = ['pornavhd.com'];
  const CACHE_TTL = 60000;
  const SHELL = 'https://r0krwi.github.io/Hentai-park-source/player.html';

  const FEEDS = {
    latest: { path: '/' },
    fc2: { path: '/category/fc2/' },
    onlyfans: { path: '/category/onlyfans/' },
    myfans: { path: '/category/myfans/' },
    twitter: { path: '/category/twitter/' },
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

  function slugOf(value, base) {
    const target = siteUrl(value, base);
    if (!target) return '';
    const match = /^\/(\d{4}\/\d{2}\/\d{2}\/[^/?#]{2,200})\/?$/.exec(target.pathname);
    return match ? match[1] : '';
  }

  function listPath(base, pageNo) {
    const root = base && base !== '/' ? base : '/';
    if (pageNo <= 1) return root;
    return root === '/' ? '/page/' + pageNo + '/' : root + 'page/' + pageNo + '/';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href][title]')) {
      const slug = slugOf(link.getAttribute('href'), base);
      if (!slug || seen.has(slug)) continue;
      const img = link.querySelector('.video-main-thumb') || link.querySelector('img');
      const title = (link.getAttribute('title') || '').trim() ||
        text(link.querySelector('.title')) || (img ? (img.getAttribute('alt') || '') : '');
      if (!title) continue;
      seen.add(slug);
      items.push({
        id: decodeURIComponent(slug),
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 16 / 9,
        duration: text(link.querySelector('.duration')) || undefined,
        mediaKind: 'video',
        category: 'jav',
      });
    }
    return items;
  }

  async function loadPost(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{4}\/\d{2}\/\d{2}\/[^/?#]{2,200}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const target = siteUrl('/' + key + '/');
    if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);

    const episodes = [];
    const seen = new Set();
    for (const frame of doc.querySelectorAll('iframe[src]')) {
      const url = publicUrl(frame.getAttribute('src'), target.href);
      if (!url || seen.has(url)) continue;
      // 只认播放器域名，页面里还有广告 iframe。
      if (!/playerrecord|player|embed|video/i.test(url)) continue;
      seen.add(url);
      episodes.push({ id: String(episodes.length + 1), title: '线路 ' + (episodes.length + 1), url });
    }

    const tags = [];
    const tagSeen = new Set();
    for (const anchor of doc.querySelectorAll('a[href*="/category/"]')) {
      const name = text(anchor);
      const m = /\/category\/([a-z0-9-]+)\/?/.exec(anchor.getAttribute('href') || '');
      if (!name || !m || tagSeen.has(m[1])) continue;
      tagSeen.add(m[1]);
      tags.push({ name, keyword: name, filters: { category: m[1] } });
    }

    const og = doc.querySelector('meta[property="og:image"]');
    const title = text(doc.querySelector('h1')) ||
      text((doc.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content')) ||
      key;

    const value = {
      title,
      cover: og ? publicUrl(og.getAttribute('content'), target.href) : '',
      episodes,
      tags,
      url: target.href,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'pornavhd',
    name: 'PornAvhd',
    version: '0.0.3',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'jav',
    color: '#C0392B',
    description: 'JAV 视频，最新优先；播放经播放器外壳页加载（JW Player，非混淆播放器）',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'browser', origin: 'https://pornavhd.com' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'fc2', label: 'FC2' },
      { key: 'onlyfans', label: 'OnlyFans' },
      { key: 'myfans', label: 'MyFans' },
      { key: 'twitter', label: 'Twitter' },
    ],
    linkPatterns: ['pornavhd\\.com/(\\d{4}/\\d{2}/\\d{2}/[^/?#]{2,200})/'],
    idPattern: '^(\\d{4}/\\d{2}/\\d{2}/[^/?#]{2,200})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '分类': 'Category',
        '该站点不支持关键词搜索': 'This site has no keyword search',
        '线路': 'Server',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有可播放的地址': 'No playable source',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '分类': '分類',
        '该站点不支持关键词搜索': '本站不支援關鍵詞搜尋',
        '线路': '線路',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有可播放的地址': '沒有可播放的位址',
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
      const category = filters.category ? String(filters.category) : '';
      if (!category) throw Park.error('CONFIG', '该站点不支持关键词搜索');
      const pageNo = pageNumber(request.page);
      const target = siteUrl(listPath('/category/' + encodeURIComponent(category) + '/', pageNo));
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
        coverAspect: 16 / 9,
        url: post.url,
        mediaKind: 'video',
        category: 'jav',
        description: '',
        tags: post.tags.length ? [{ namespace: 'category', label: '分类', tags: post.tags }] : [],
        chapters: post.episodes.length > 1
          ? post.episodes.map((episode) => ({ id: episode.id, title: episode.title }))
          : null,
        ...(post.episodes.length === 1 ? { singleChapterId: post.episodes[0].id } : {}),
      };
    },

    async webVideo(id, episodeId) {
      const post = await loadPost(this, id);
      if (!post.episodes.length) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      const wanted = String(episodeId == null ? '' : episodeId);
      const picked = post.episodes.find((episode) => episode.id === wanted) || post.episodes[0];
      const player = new URL(picked.url);
      const wrapper = new URL(SHELL + '?src=' + encodeURIComponent(player.href) + '&name=' + encodeURIComponent('PornAvhd'));
      return {
        url: wrapper.href,
        navigationDomains: [wrapper.hostname],
        frameDomains: [player.hostname],
      };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /pornavhd\.com\/(\d{4}\/\d{2}\/\d{2}\/[^/?#]{2,200})/.exec(raw) ||
        /^(\d{4}\/\d{2}\/\d{2}\/[^/?#]{2,200})$/.exec(raw);
      return match ? { type: 'work', id: decodeURIComponent(match[1]) } : null;
    },
  });
})();
