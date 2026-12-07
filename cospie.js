/*
 * Cospie (cospie.xyz)
 * - 站门口有个 18+ 确认页，点「进入」是 GET /age?next=/，服务端给一个 cookie 再跳回首页。
 *   插件的 cookie 罐会保留它，所以每个会话先走一次即可，之后正常取页面。
 * - 列表：/?page=N&q=&sort=；排序 latest / most-viewed / longest。
 *   卡片 a.card[href="/watch/<id>"]，缩略图 /p/<id>.jpg，时长在 .dur。
 * - 详情：/watch/<id>，播放器是原生 <video src="/s/<id>.mp4?q=high">，直接给应用播。
 * - 分类：/cat/<数字>-<slug>。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://cospie.xyz';
  const DOMAINS = ['cospie.xyz'];
  const CACHE_TTL = 60000;

  const SORTS = {
    latest: { sort: '', label: '最新' },
    newest: { sort: 'latest', label: '最新加入' },
    hot: { sort: 'most-viewed', label: '最热' },
    longest: { sort: 'longest', label: '最长' },
  };

  let agePassed = false;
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

  async function ensureAge(source) {
    if (agePassed) return;
    try {
      await source.http.get(ORIGIN + '/age?next=/', {
        headers: { Referer: ORIGIN + '/' },
      });
      agePassed = true;
    } catch (_) {
      // 门禁失败也继续：老会话可能已经带着 cookie。
    }
  }

  async function getPage(source, path) {
    await ensureAge(source);
    const target = siteUrl(path);
    if (!target) throw Park.error('CONFIG', '内容不存在');
    const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
    const doc = Park.html.parse(html);
    // 还停在门禁页说明没拿到授权 cookie。
    if (doc.querySelector('.gate')) {
      agePassed = false;
      throw Park.error('CONFIRM_REQUIRED', '需要先确认年龄');
    }
    return { html, doc, target };
  }

  function listPath(sort, pageNo, keyword) {
    const params = [];
    if (pageNo > 1) params.push('page=' + pageNo);
    if (keyword) params.push('q=' + encodeURIComponent(keyword));
    if (sort) params.push('sort=' + encodeURIComponent(sort));
    return params.length ? '/?' + params.join('&') : '/';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('a.card[href*="/watch/"]')) {
      const m = /\/watch\/(\d{1,10})\/?$/.exec(card.getAttribute('href') || '');
      if (!m || seen.has(m[1])) continue;
      const img = card.querySelector('img');
      const title = text(card.querySelector('h3')) || text(card);
      if (!title) continue;
      seen.add(m[1]);
      items.push({
        id: m[1],
        title,
        cover: img ? publicUrl(img.getAttribute('data-src') || img.getAttribute('src'), base) : '',
        coverAspect: 16 / 9,
        duration: text(card.querySelector('.dur')),
        mediaKind: 'video',
        category: 'nsfw',
      });
    }
    return items;
  }

  async function loadWatch(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const { doc, target } = await getPage(source, '/watch/' + key);
    const video = doc.querySelector('video[src]');
    const src = video ? video.getAttribute('src') : '';
    const mp4 = src ? publicUrl(src, target.href) : '';
    const poster = video ? video.getAttribute('poster') : '';
    const title = text(doc.querySelector('h1')) || text(doc.querySelector('title')) || key;
    const meta = text(doc.querySelector('.kv'));

    const value = { title, mp4, cover: poster ? publicUrl(poster, target.href) : '', meta, url: target.href };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'cospie',
    name: 'Cospie',
    version: '0.0.1',
    minAppVersion: '0.14.0',
    type: 'video',
    category: 'nsfw',
    color: '#FF4D6D',
    description: '亚洲 Coser 与素人视频，原生 MP4 播放',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    media: { mode: 'native', origin: 'https://cospie.xyz', domains: ['cospie.xyz'] },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'newest', label: '最新加入' },
      { key: 'hot', label: '最热' },
      { key: 'longest', label: '最长' },
    ],
    linkPatterns: ['cospie\\.xyz/watch/(\\d{1,10})'],
    idPattern: '^(\\d{1,10})$',
    i18n: {
      en: {
        '最新': 'Newest',
        '最新加入': 'Recently added',
        '最热': 'Most viewed',
        '最长': 'Longest',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有可播放的地址': 'No playable source',
        '需要先确认年龄': 'Age confirmation required',
        '请输入关键词': 'Enter a keyword',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新': '最新',
        '最新加入': '最新加入',
        '最热': '最熱',
        '最长': '最長',
        '作品编号无效': '作品編號無效',
        '内容不存在': '內容不存在',
        '没有可播放的地址': '沒有可播放的位址',
        '需要先确认年龄': '需要先確認年齡',
        '请输入关键词': '請輸入關鍵詞',
        '加载失败': '載入失敗',
      },
    },

    async feed(key, request = {}) {
      const sort = SORTS[key];
      if (!sort) throw Park.error('UNSUPPORTED', '作品编号无效');
      const pageNo = pageNumber(request.page);
      const { doc, target } = await getPage(this, listPath(sort.sort, pageNo, ''));
      const items = itemsOf(doc, target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async search(request = {}) {
      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const pageNo = pageNumber(request.page);
      const { doc, target } = await getPage(this, listPath('', pageNo, keyword));
      const items = itemsOf(doc, target.href);
      return { items, page: pageNo, hasNext: items.length > 0 };
    },

    async detail(id) {
      const w = await loadWatch(this, id);
      return {
        id: String(id).trim(),
        title: w.title,
        cover: w.cover,
        coverAspect: 16 / 9,
        url: w.url,
        mediaKind: 'video',
        category: 'nsfw',
        description: w.meta,
        tags: [],
        chapters: null,
        singleChapterId: 'main',
      };
    },

    async videos(id) {
      const w = await loadWatch(this, id);
      if (!w.mp4) throw Park.error('UNSUPPORTED', '没有可播放的地址');
      return [{ url: w.mp4, quality: 1080, label: '原画', format: 'mp4', preferred: true }];
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /cospie\.xyz\/watch\/(\d{1,10})/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
