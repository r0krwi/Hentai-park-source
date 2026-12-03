/*
 * MMRGB (mmrgb.com)
 * - Discuz! X3.5 论坛，模板是定制的（UI8 那套），所以不用 Discuz 默认的 xst/normalthread 选择器。
 * - 版块列表：/forum-<fid>-<page>.html，帖子卡片是 .card，链接 .card-permalink[href="thread-…"]。
 * - 帖子页：/thread-<tid>-1-<page>.html，图集在 img 的 zoomfile / file 属性里（Discuz 附件），
 *   图床是 attachment.mmrgb.com。
 * - 论坛搜索要 formhash + POST，做不了，所以不实现 search。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://mmrgb.com';
  const DOMAINS = ['mmrgb.com'];
  const CACHE_TTL = 60000;

  const FEEDS = {
    xiuren: { fid: 2 },
    mygirl: { fid: 5 },
    bololi: { fid: 7 },
    mistar: { fid: 4 },
    mfstar: { fid: 3 },
    uxing: { fid: 9 },
  };

  const cache = new Map();

  // Discuz：未登录访问个人资料页会提示需要先登录。
  async function memberProbe(source) {
    try {
      const res = await source.http.get(ORIGIN + '/home.php?mod=space&do=profile', { headers: { Referer: ORIGIN + '/' } });
      if (res.status !== 200) return null;
      const body = String(res.body || '');
      return { loggedIn: !/需要先登录|请先登录|您需要登录/.test(body) };
    } catch (_) {
      return null;
    }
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

  function text(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function pageNumber(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function threadId(value) {
    const match = /thread-(\d{1,10})-\d+-\d+\.html/.exec(String(value || ''));
    return match ? match[1] : '';
  }

  function itemsOf(doc, base) {
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('.card')) {
      const link = card.querySelector('a.card-permalink[href]') || card.querySelector('a[href*="thread-"]');
      if (!link) continue;
      const id = threadId(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('img');
      // 卡片里帖子标题在 <p> 的 <br> 之后，前面是浏览量/星标数，链接本身是空的。
      let title = '';
      const paragraph = card.querySelector('p');
      if (paragraph) {
        const parts = String(paragraph.innerHTML || '').split(/<br\s*\/?>/i);
        title = Park.html.strip(parts[parts.length - 1] || '').replace(/\s+/g, ' ').trim();
      }
      if (!title && img) title = (img.getAttribute('alt') || '').trim();
      if (!title) continue;
      // 封面是自定义属性 ui8-image，卡片里没有 <img>。
      const figure = card.querySelector('[ui8-image]');
      const rawCover = figure ? figure.getAttribute('ui8-image') : (img ? img.getAttribute('src') : '');
      seen.add(id);
      items.push({
        id,
        title,
        cover: publicUrl(rawCover, base),
        coverAspect: 0.667,
        mediaKind: 'comic',
        category: 'gallery',
      });
    }
    return items;
  }

  function nextPath(doc, fid, pageNo) {
    const next = doc.querySelector('a.nxt[href], .pg a[href*="forum-"]');
    if (next) {
      const target = siteUrl(next.getAttribute('href'));
      if (target && target.pathname !== '/forum-' + fid + '-' + pageNo + '.html') {
        return target.pathname + target.search;
      }
    }
    return '/forum-' + fid + '-' + (pageNo + 1) + '.html';
  }

  async function loadThread(source, id) {
    const key = String(id == null ? '' : id).trim();
    if (!/^\d{1,10}$/.test(key)) throw Park.error('NOT_FOUND', '作品编号无效');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;

    const images = [];
    const seen = new Set();
    let title = '';
    let url = '';

    for (let page = 1; page <= 12; page++) {
      const target = siteUrl('/thread-' + key + '-1-' + page + '.html');
      if (!target) throw Park.error('NOT_FOUND', '作品编号无效');
      if (!url) url = target.href;
      const html = await source.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const doc = Park.html.parse(html);
      if (!title) {
        title = text(doc.querySelector('#thread_subject')) ||
          text(doc.querySelector('h1')) ||
          text(doc.querySelector('title')).replace(/\s*-\s*MMRGB.*$/i, '');
      }
      for (const img of doc.querySelectorAll('img[zoomfile], img[file], img[src*="attachment."]')) {
        const raw = img.getAttribute('zoomfile') || img.getAttribute('file') ||
          img.getAttribute('data-src') || img.getAttribute('src');
        const link = publicUrl(raw, target.href);
        if (!link || seen.has(link)) continue;
        seen.add(link);
        images.push(link);
      }
      const hasNext = doc.querySelector('a.nxt[href]');
      if (!hasNext) break;
    }

    if (!title) title = '#' + key;
    const value = { title, images, url };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  Park.register({
    key: 'mmrgb',
    name: 'MMRGB 魅色',
    version: '0.0.3',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#6C5CE7',
    description: 'Discuz 论坛图集，含秀人网、美媛馆、波萝社、魅妍社等版块（论坛搜索做不了）',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    imageHeaders: { Referer: ORIGIN + '/' },
    browseLayout: 'grid',
    defaultFeed: 'xiuren',
    feeds: [
      { key: 'xiuren', label: '秀人网' },
      { key: 'mygirl', label: '美媛馆' },
      { key: 'bololi', label: '波萝社' },
      { key: 'mistar', label: '魅妍社' },
      { key: 'mfstar', label: '模范学院' },
      { key: 'uxing', label: '优星馆' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: 'MMRGB 账号',
      hint: '在论坛登录页登录，登录后应用自动取得 Cookie',
      loginUrl: 'https://mmrgb.com/member.php?mod=logging&action=login',
      cookieUrl: 'https://mmrgb.com/',
      async login(values) {
        // 应用把网页登录时抓到的 Cookie 传进来，先写进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(ORIGIN, jar);
        const state = await memberProbe(this);
        if (!state || !state.loggedIn) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: state.name || '' };
      },
      async logout() {
        try { await this.cookies.clear(ORIGIN); } catch (_) {}
      },
      async status() {
        const state = await memberProbe(this);
        return { loggedIn: !!(state && state.loggedIn), name: state && state.name ? state.name : '', configured: true };
      },
    },
    linkPatterns: ['mmrgb\\.com/thread-(\\d{1,10})-\\d+-\\d+\\.html'],
    idPattern: '^(\\d{1,10})$',
    i18n: {
      en: {
        '秀人网': 'XiuRen',
        '美媛馆': 'MyGirl',
        '波萝社': 'BoLoLi',
        '魅妍社': 'MiStar',
        '模范学院': 'MFStar',
        '优星馆': 'UXing',
        '作品编号无效': 'Invalid work id',
        '内容不存在': 'Not found',
        '没有找到图片': 'No images found',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '秀人网': '秀人網',
        '美媛馆': '美媛館',
        '波萝社': '波蘿社',
        '魅妍社': '魅妍社',
        '模范学院': '模範學院',
        '优星馆': '優星館',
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
      const target = siteUrl('/forum-' + feed.fid + '-' + pageNo + '.html');
      if (!target) throw Park.error('CONFIG', '内容不存在');
      const html = await this.http.text(target.href, { headers: { Referer: ORIGIN + '/' } });
      const doc = Park.html.parse(html);
      const items = itemsOf(doc, target.href);
      return {
        items,
        page: pageNo,
        hasNext: items.length > 0,
        ...(items.length ? { cursor: nextPath(doc, feed.fid, pageNo) } : {}),
      };
    },

    async detail(id) {
      const thread = await loadThread(this, id);
      return {
        id: String(id).trim(),
        title: thread.title,
        cover: thread.images[0] || '',
        coverAspect: 0.667,
        url: thread.url,
        mediaKind: 'comic',
        category: 'gallery',
        description: '',
        tags: [],
        ...(thread.images.length ? { pages: thread.images.length } : {}),
        chapters: null,
        singleChapterId: 'images',
      };
    },

    async chapter(id) {
      const thread = await loadThread(this, id);
      if (!thread.images.length) throw Park.error('PARSE', '没有找到图片');
      return { pages: thread.images.map((url) => ({ url })) };
    },

    async thumbnails(id) {
      const thread = await loadThread(this, id);
      return { thumbnails: thread.images, hasNext: false };
    },

    resolveContentLink(value) {
      const raw = String(value == null ? '' : value).trim();
      const match = /mmrgb\.com\/thread-(\d{1,10})-\d+-\d+\.html/.exec(raw) || /^(\d{1,10})$/.exec(raw);
      return match ? { type: 'work', id: match[1] } : null;
    },
  });
})();
