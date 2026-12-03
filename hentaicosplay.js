/*
 * Hentai Cosplay (hentai-cosplay-xxx.com)
 * - 列表页有两种版式：#main_contents 里的第一个 ul#entry_list（最新图集、最新视频、关键词搜索），
 *   以及标签搜索页里多个 #display_area_image > #image-list 分块。两种都在这里按条目解析。
 * - 翻页不做地址拼接：解析页面分页器里「下一页」的地址，原样当游标回传。
 *   /search/images/ 翻页在 /search/page/N/，图集在 /image/<slug>/page/N/，视频列表在 /search-video/page/N/，
 *   位置各不相同，只有跟着页面上的链接走才可靠。
 * - 图集图片在 #detail_list，一页最多 100 张，长图集要跟着分页器取完。
 * - 视频帖用 <video><source src=...m3u8>，媒体在 videos-uploader.com，靠 media.domains 放行。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://hentai-cosplay-xxx.com';
  const MEMBER = 'https://member.hentai-cosplay-xxx.com';
  const DOMAINS = ['hentai-cosplay-xxx.com'];
  const REFERER = ORIGIN + '/';
  const SEARCH_URL = ORIGIN + '/default/images/process-search/';
  const MEDIA_DOMAINS = ['videos-uploader.com'];
  const MAX_WALK = 12;          // 没有游标时最多顺延翻几页
  const MAX_CHAPTER_PAGES = 40; // 单本图集最多取几页
  const SLUG = '[A-Za-z0-9_-]{1,255}';

  const FEEDS = {
    newImages: { path: '/search/images/' },
    newVideos: { path: '/search-video/' },
  };

  // ── 通用工具 ──────────────────────────────────────────────

  function siteUrl(value, base = REFERER) {
    return Park.url.parse(value, base, DOMAINS);
  }

  // 封面、图片、媒体只要求公网 HTTPS，不锁 CDN 主机名。
  function publicUrl(value, base = REFERER) {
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

  function text(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function pageNumber(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function formatDate(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    const iso = raw.replace(/\//g, '-');
    const ts = Date.parse(iso);
    return Number.isFinite(ts) ? Park.utils.formatDate(ts) : iso.slice(0, 10);
  }

  function titleFromDocument(doc) {
    return text(doc.querySelector('title')).replace(/\s*-\s*Hentai Cosplay\s*$/i, '').trim();
  }

  function jsonLd(doc) {
    for (const node of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const raw = (node.textContent || '').trim();
      if (!raw || raw.length > 200000) continue;
      try {
        const parsed = JSON.parse(raw);
        for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
          if (entry && typeof entry === 'object' &&
            (entry['@type'] === 'BlogPosting' || typeof entry.datePublished === 'string')) return entry;
        }
      } catch (_) { /* 结构不对就跳过，不当作解析失败 */ }
    }
    return null;
  }

  // 只认 /image/<slug>/ 与 /video/<slug>/ 两种作品地址。
  function linkInfo(value, base = REFERER) {
    const target = siteUrl(value, base);
    if (!target) return null;
    const match = new RegExp('^/(image|video)/(' + SLUG + ')/?$').exec(target.pathname);
    if (!match) return null;
    return { kind: match[1], slug: match[2], href: target.href };
  }

  function workId(kind, slug) {
    return kind + '/' + slug;
  }

  function parseWorkId(value) {
    const raw = String(value == null ? '' : value).trim();
    const match = new RegExp('^(image|video)/(' + SLUG + ')$').exec(raw);
    return match ? { kind: match[1], slug: match[2] } : null;
  }

  // ── 列表 ─────────────────────────────────────────────────

  function liOf(container) {
    const list = [];
    if (!container) return list;
    for (const node of container.children || []) {
      if (node.tagName && String(node.tagName).toLowerCase() === 'li') list.push(node);
    }
    return list;
  }

  function itemFrom(node, base) {
    const anchor = node.querySelector('a[href]');
    if (!anchor) return null;
    const info = linkInfo(anchor.getAttribute('href'), base);
    if (!info) return null;

    const img = node.querySelector('img');
    const alt = img ? (img.getAttribute('alt') || '') : '';
    let title = text(node.querySelector('.image-list-item-title')) || alt;
    if (!title) {
      // entry_list 版式：<a><div.content_img/><span.posted>日期</span><br/><span>标题</span></a>
      for (const span of node.querySelectorAll('span')) {
        if (span.classList && span.classList.contains('posted')) continue;
        const value = text(span);
        if (value) title = value;
      }
    }
    if (!title) title = text(anchor);
    if (!title) return null;

    return {
      id: workId(info.kind, info.slug),
      title,
      cover: img ? publicUrl(img.getAttribute('src'), base) : '',
      coverAspect: 0.8,
      uploaded: formatDate(text(node.querySelector('.posted, .image-list-item-regist-date'))),
      mediaKind: info.kind === 'video' ? 'video' : 'comic',
      category: 'gallery',
      url: info.href,
    };
  }

  function parseNodes(nodes, base) {
    const seen = new Set();
    const items = [];
    for (const node of nodes) {
      const item = itemFrom(node, base);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    return items;
  }

  function collectItems(doc, base) {
    // #main_contents 里除了主列表还挂着「最近下载 / 热门 / 最近浏览」三个小列表，
    // 主列表永远是第一个，按整页条目收集会把侧栏推荐混进结果。
    const main = doc.querySelector('#main_contents');
    if (main) {
      return parseNodes(liOf(main.querySelector('ul#entry_list') || main.querySelector('#image-list')), base);
    }
    // 标签搜索页没有 #main_contents，结果按 #display_area_image 分块，取条目最多的那块。
    let best = null;
    let bestCount = 0;
    for (const block of doc.querySelectorAll('#display_area_image')) {
      const list = block.querySelector('#image-list');
      const count = list ? liOf(list).length : 0;
      if (count > bestCount) {
        best = list;
        bestCount = count;
      }
    }
    if (!best) best = doc.querySelector('ul#entry_list') || doc.querySelector('#image-list');
    return parseNodes(liOf(best), base);
  }

  function pageOf(pager) {
    return pageNumber(text(pager.querySelector('.current, .paginator_page_active')));
  }

  function pagerElements(doc) {
    const list = [];
    for (const selector of ['.wp-pagenavi', '.paginator_area', '#page_nation']) {
      for (const node of doc.querySelectorAll(selector)) {
        if (!list.includes(node)) list.push(node);
      }
    }
    return list;
  }

  function pagerPath(anchor) {
    const target = siteUrl(anchor.getAttribute('href'));
    return target ? target.pathname + target.search : '';
  }

  function currentPage(doc) {
    const active = doc.querySelector(
      '.wp-pagenavi .current, #page_nation .paginator_page_active, .paginator_area .paginator_page_active');
    return pageNumber(text(active));
  }

  // 回传分页器上「下一页」的路径；页面里有多个分页器时逐个试，取第一个能用的。
  function nextPath(doc) {
    const direct = doc.querySelector('a.nextpostslink[href]');
    if (direct) {
      const path = pagerPath(direct);
      if (path) return path;
    }
    for (const pager of pagerElements(doc)) {
      const active = pager.querySelector('.current, .paginator_page_active');
      const want = (active ? pageOf(pager) : currentPage(doc)) + 1;
      for (const anchor of pager.querySelectorAll('a[href]')) {
        if (pageNumber(text(anchor)) !== want) continue;
        const path = pagerPath(anchor);
        if (path) return path;
      }
    }
    return '';
  }

  async function fetchPage(source, path) {
    const target = siteUrl(path);
    if (!target) throw Park.error('CONFIG', '地址无效');
    const html = await source.http.text(target.href, { headers: { Referer: REFERER } });
    return { doc: Park.html.parse(html), target };
  }

  function workPage(pageNo, doc, target, currentPath) {
    const next = nextPath(doc);
    return {
      items: collectItems(doc, target.href),
      page: pageNo || currentPage(doc),
      hasNext: !!next && next !== currentPath,
      cursor: next && next !== currentPath ? next : undefined,
    };
  }

  // ── 详情 ─────────────────────────────────────────────────

  function tagsOf(doc, base) {
    const tags = [];
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('#detail_tag a[href]')) {
      const name = text(anchor);
      const target = siteUrl(anchor.getAttribute('href'), base);
      if (!name || !target || seen.has(name)) continue;
      const match = /^\/search\/tag\/([^/]+)\/?$/.exec(target.pathname);
      if (!match) continue;
      seen.add(name);
      tags.push({ name, keyword: name, filters: { tag: decodeURIComponent(match[1]) } });
    }
    return tags.length ? [{ namespace: 'tag', label: '标签', tags }] : [];
  }

  function photoCount(title) {
    const match = /\((\d{1,5})\s*(?:photos?|images?|pics?|枚)\b/i.exec(title);
    return match ? Number(match[1]) : 0;
  }

  async function imageDetail(source, slug) {
    const data = await fetchPage(source, '/image/' + slug + '/');
    const doc = data.doc;
    const ld = jsonLd(doc);
    const title = text(doc.querySelector('#page h3')) || titleFromDocument(doc);
    const coverNode = doc.querySelector('#detail_list img');
    const photos = photoCount(title);
    return {
      id: workId('image', slug),
      title,
      cover: coverNode ? publicUrl(coverNode.getAttribute('src'), data.target.href) : '',
      coverAspect: 0.8,
      url: data.target.href,
      mediaKind: 'comic',
      category: 'gallery',
      description: '',
      uploaded: formatDate(ld && ld.datePublished),
      tags: tagsOf(doc, data.target.href),
      chapters: null,
      singleChapterId: 'images',
      ...(photos > 0 ? { pages: photos } : {}),
    };
  }

  async function videoDetail(source, slug) {
    const data = await fetchPage(source, '/video/' + slug + '/');
    const doc = data.doc;
    const ld = jsonLd(doc);
    const poster = doc.querySelector('video[poster]');
    return {
      id: workId('video', slug),
      title: text(doc.querySelector('#post_title')) || titleFromDocument(doc),
      cover: poster ? publicUrl(poster.getAttribute('poster'), data.target.href) : '',
      coverAspect: 0.8,
      url: data.target.href,
      mediaKind: 'video',
      category: 'gallery',
      description: '',
      uploaded: formatDate(ld && ld.datePublished),
      tags: [],
      chapters: null,
    };
  }


  // 会员站在未登录时会把 /user-manager/ 重定向到 /user-manager/login/，用最终地址判断。
  async function memberProbe(source) {
    try {
      const res = await source.http.get(MEMBER + '/user-manager/', { headers: { Referer: ORIGIN + '/' } });
      const url = String(res.url || '');
      if (res.status !== 200) return null;
      return { loggedIn: !/\/user-manager\/login/.test(url) };
    } catch (_) {
      return null;
    }
  }

  // ── 注册 ─────────────────────────────────────────────────

  Park.register({
    key: 'hentaicosplay',
    name: 'Hentai Cosplay',
    version: '0.0.3',
    minAppVersion: '0.14.0',
    type: 'comic',
    category: 'gallery',
    color: '#FF5C8A',
    description: 'Coser 写真图集与视频，支持最新图集、最新视频、关键词与标签筛选',
    homepage: ORIGIN,
    domains: DOMAINS,
    network: { mode: 'auto' },
    media: { mode: 'browser', origin: ORIGIN, domains: MEDIA_DOMAINS },
    imageHeaders: { Referer: REFERER },
    browseLayout: 'grid',
    defaultFeed: 'newImages',
    feeds: [
      { key: 'newImages', label: '最新图集' },
      { key: 'newVideos', label: '最新视频' },
    ],
    account: {
      type: 'cookies',
      fields: [],
      title: '站点账号',
      hint: '在会员站登录页登录，登录后应用自动取得 Cookie',
      loginUrl: 'https://member.hentai-cosplay-xxx.com/user-manager/login/',
      cookieUrl: 'https://member.hentai-cosplay-xxx.com/',
      async login(values) {
        // 应用把网页登录时抓到的 Cookie 传进来，先写进本插件的罐子再验证。
        const jar = values && typeof values === 'object' ? values : {};
        if (Object.keys(jar).length) await this.cookies.set(MEMBER, jar);
        const state = await memberProbe(this);
        if (!state || !state.loggedIn) throw Park.error('LOGIN_REQUIRED', '登录没有完成');
        return { name: state.name || '' };
      },
      async logout() {
        try { await this.cookies.clear(MEMBER); } catch (_) {}
      },
      async status() {
        const state = await memberProbe(this);
        return { loggedIn: !!(state && state.loggedIn), name: state && state.name ? state.name : '', configured: true };
      },
    },
    linkPatterns: ['hentai-cosplay-xxx\\.com/((?:image|video)/' + SLUG + ')/?'],
    idPattern: '^((?:image|video)/' + SLUG + ')$',
    i18n: {
      en: {
        '最新图集': 'Latest galleries',
        '最新视频': 'Latest videos',
        '原画': 'Original',
        '标签': 'Tags',
        '作品编号无效': 'Invalid work id',
        '没有找到图片': 'No images found',
        '没有可播放的视频': 'No playable video',
        '未知的栏目': 'Unknown section',
        '请输入关键词': 'Enter a keyword',
        '栏目没有这一页': 'That page does not exist',
        '地址无效': 'Invalid address',
        '加载失败': 'Failed to load',
      },
      'zh-Hant': {
        '最新图集': '最新圖集',
        '最新视频': '最新影片',
        '原画': '原畫',
        '标签': '標籤',
        '作品编号无效': '作品編號無效',
        '没有找到图片': '找不到圖片',
        '没有可播放的视频': '沒有可播放的影片',
        '未知的栏目': '未知的欄目',
        '请输入关键词': '請輸入關鍵詞',
        '栏目没有这一页': '欄目沒有這一頁',
        '地址无效': '位址無效',
        '加载失败': '載入失敗',
      },
    },

    async feed(key, request = {}) {
      const feed = FEEDS[key];
      if (!feed) throw Park.error('UNSUPPORTED', '未知的栏目');
      const cursor = typeof request.cursor === 'string' ? request.cursor : '';
      const path = cursor || feed.path;
      let data = await fetchPage(this, path);
      let pageNo = currentPage(data.doc);
      if (!cursor) {
        const wanted = pageNumber(request.page);
        if (wanted - 1 > MAX_WALK) throw Park.error('CONFIG', '栏目没有这一页');
        for (let step = 1; step < wanted; step++) {
          const next = nextPath(data.doc);
          if (!next) throw Park.error('CONFIG', '栏目没有这一页');
          data = await fetchPage(this, next);
          pageNo = currentPage(data.doc);
        }
      }
      return workPage(pageNo, data.doc, data.target, path);
    },

    async search(request = {}) {
      const cursor = typeof request.cursor === 'string' ? request.cursor : '';
      if (cursor) {
        const data = await fetchPage(this, cursor);
        return workPage(currentPage(data.doc), data.doc, data.target, cursor);
      }

      const filters = request.filters && typeof request.filters === 'object' ? request.filters : {};
      const tag = filters.tag == null ? '' : String(filters.tag).trim();
      if (tag) {
        const path = '/search/tag/' + encodeURIComponent(tag) + '/';
        const data = await fetchPage(this, path);
        return workPage(1, data.doc, data.target, path);
      }

      const keyword = String(request.keyword == null ? '' : request.keyword).trim();
      if (!keyword) throw Park.error('CONFIG', '请输入关键词');
      const res = await this.http.post(SEARCH_URL, {
        form: { keyword },
        headers: { Referer: REFERER },
      });
      const doc = Park.html.parse(res.body || '');
      const finalUrl = siteUrl(res.url || '') || siteUrl('/search/keyword/' + encodeURIComponent(keyword) + '/');
      return workPage(1, doc, finalUrl, finalUrl ? finalUrl.pathname : '');
    },

    async detail(id) {
      const parsed = parseWorkId(id);
      if (parsed) {
        return parsed.kind === 'video' ? videoDetail(this, parsed.slug) : imageDetail(this, parsed.slug);
      }
      const slug = String(id == null ? '' : id).trim();
      if (!new RegExp('^' + SLUG + '$').test(slug)) throw Park.error('NOT_FOUND', '作品编号无效');
      // 直接粘 slug 时先当图集试，404 再当视频。
      try {
        return await imageDetail(this, slug);
      } catch (error) {
        if (!error || error.code !== 'NOT_FOUND') throw error;
        return videoDetail(this, slug);
      }
    },

    async chapter(id, chapterId) {
      const parsed = parseWorkId(id);
      if (!parsed || parsed.kind !== 'image') throw Park.error('UNSUPPORTED', '加载失败');
      const pages = [];
      const seen = new Set();
      let path = '/image/' + parsed.slug + '/';
      for (let step = 0; step < MAX_CHAPTER_PAGES; step++) {
        const data = await fetchPage(this, path);
        for (const anchor of data.doc.querySelectorAll('#detail_list a[href]')) {
          const target = publicUrl(anchor.getAttribute('href'), data.target.href);
          if (!target || seen.has(target)) continue;
          seen.add(target);
          pages.push({ url: target });
        }
        const next = nextPath(data.doc);
        if (!next || next === path) break;
        path = next;
      }
      if (!pages.length) throw Park.error('PARSE', '没有找到图片');
      return { pages };
    },

    async videos(id, episodeId) {
      const parsed = parseWorkId(id);
      if (!parsed) throw Park.error('UNSUPPORTED', '没有可播放的视频');
      const data = await fetchPage(this, '/video/' + parsed.slug + '/');
      const node = data.doc.querySelector('video source[src], video[src]');
      const src = node ? (node.getAttribute('src') || '') : '';
      const target = publicUrl(src, data.target.href);
      if (!target) throw Park.error('UNSUPPORTED', '没有可播放的视频');
      const hls = /\.m3u8(?:$|\?)/i.test(src) || /mpegurl/i.test(node.getAttribute('type') || '');
      return [{ label: '原画', url: target, ...(hls ? { format: 'hls' } : {}) }];
    },

    resolveContentLink(value) {
      const info = linkInfo(value, REFERER);
      return info ? { type: 'work', id: workId(info.kind, info.slug) } : null;
    },
  });
})();
