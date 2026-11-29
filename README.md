# Hentai Cosplay 插件源

给 [HentaiPark](https://github.com/drdon1234/Hentai-Park) 用的第三方站点插件，接的是
`hentai-cosplay-xxx.com`（Coser 写真图集 + 少量视频）。

```
index.json           源仓库索引（应用读这个）
hentaicosplay.js     插件本体
README.md
```

两个文件都放仓库根目录，上传时不用建子目录。

## 怎么装

应用只接受一个**仓库地址**，也就是 `index.json` 的公网 HTTPS 地址。把上面两个文件按原样传上去，别改目录层级：

1. 传到一个公开仓库（GitHub / Gitee）或任意静态托管（Cloudflare Pages、对象存储都行）；
2. 拿到 `index.json` 的直链，例如
   `https://raw.githubusercontent.com/<你>/<仓库>/main/index.json`；
3. 应用里「我的 → 站点 → 添加站点」，填这个地址，列表里会出现 Hentai Cosplay，确认安装。

要求脚本地址也必须是 HTTPS。用 GitHub Pages / raw 都可以；如果只是本机临时用，起一个 HTTPS 静态服务再填地址同样可行。

想让它变成内置源，就得把 `hentaicosplay.js` 放进仓库的 `assets/sources/`，并在 `assets/sources/index.json` 里登记一条，然后自己重新编译。

## 实现了什么

| 能力 | 说明 |
| --- | --- |
| 栏目 | `最新图集`（`/search/images/`）、`最新视频`（`/search-video/`），默认进图集 |
| 搜索 | 站内关键词搜索，走站点的 POST 表单 `/default/images/process-search/` |
| 标签 | 详情页的标签会带上 `filters.tag`，点标签直接用 `/search/tag/<tag>/` 查，不走关键词模糊搜 |
| 详情 | 标题、封面、日期、标签；图集给 `singleChapterId: 'images'` |
| 阅读 | 图集按页取完 `#detail_list` 里的原图，一页最多 100 张，长图集跟着分页器一直走（上限 40 页） |
| 播放 | 视频帖取 `<video><source>`，`videos-uploader.com` 的 m3u8 按 HLS 播 |
| 分享链接 | `resolveContentLink` 能把 `/image/...`、`/video/...` 链接直接解析成作品 |

作品 ID 用 `image/<slug>` 或 `video/<slug>`，粘作品地址或直接粘 slug 都能打开（粘 slug 时先试图集，404 再试视频）。

## 几个跟站点结构绑在一起的实现细节

- **翻页用游标，不拼地址。** 站点的分页位置不统一：图集列表翻页在 `/search/page/N/`，视频列表在 `/search-video/page/N/`，图集详情在 `/image/<slug>/page/N/`。所以插件解析页面分页器里「下一页」的链接，原样作为 `cursor` 回传，应用下次直接请求它。
- **列表只取主列表。** `#main_contents` 里除了主结果，还嵌着「最近下载 / 热门作品 / 最近浏览」三个小列表；整页收集会把推荐混进搜索结果，所以只认第一个 `ul#entry_list`。
- **标签页是另一种版式。** 没有 `#main_contents`，结果拆在多个 `#display_area_image > #image-list` 块里，取条目最多那块。
- **封面走 CDN 子域。** `staticNN.hentai-cosplay-xxx.com` 都属于声明的域名，不需要单独开 `imageNetwork`；但加了 `imageHeaders.Referer`，防止 CDN 挑 referer。
- **slug 最长到 255 字符。** 站点有些标题整句塞进 slug，长度限制写小了会静默丢条目——这条踩过。

`minAppVersion` 写的是 `0.14.0`。如果你的应用版本更低，装的时候会被拒，把它改成你实际的版本号即可（脚本里 `version` 也要跟着改）。

## 验证到哪一步

- 用真实请求确认过：首页、`/search/images/`、`/search-video/`、`/search/tag/cosplay/`、`/search/keyword/hoshilily/`、图集详情（单页 36 张、多页 751 张）、视频详情、封面 CDN（早期一次 200 且是 `image/webp`）。
- 用仓库自带的运行时（`tools/source-runner/host.mjs` + `assets/runtime/park_runtime.js`）跑了一套离线回放测试，29 项全过：manifest 注册、条目字段、游标翻页、POST 搜索、标签筛选、详情、章节取图、多页图集确实会请求 `/page/2/`、视频 HLS、链接解析、非法 id 拒绝。
- **没验证到的**：最后一次想跑真机式在线方法测试时，站点开始对本机 IP 返回 `ECONNRESET`（像 Cloudflare 限流，前面连着抓了几十次页面），所以 `feed`/`search`/`detail` 的在线端到端没有一次跑完。等限流过去可以用 `dev` 目录里的 `test.mjs` 复跑。另外登录、年龄门、付费墙这类需要账号的路径没有涉及——站点目前不登录也能看。

## 自测环境（不在发布产物里）

`.hp-test/` 是本地搭的运行时骨架：`assets/runtime/park_runtime.js`、`assets/sources/`、`tools/source-runner/host.mjs`，外加 `linkedom`、`tough-cookie` 两个依赖。

```bash
cd .hp-test
node replay.mjs     # 离线回放，不打网络，用 /tmp 里存的真实页面
node test.mjs       # 在线冒烟，会直连站点，注意别连着刷
```

改了脚本之后：`node --check sources/hentaicosplay.js`，再 `sha256sum` 一个值备用。`index.json` 里没写 `sha256`——第三方仓库这个字段是可选的，写死了以后改脚本忘记更新反而装不上。想要完整性校验就自己加。

---

# 123AV（`123av.js`）

`123av.com` 的 JAV 视频源，带账号。

## 能力

| 能力 | 说明 |
| --- | --- |
| 栏目 | 最新、热门、今日排行、本周排行、本月排行、无码 |
| 搜索 | 关键词（`/en/search?keyword=`）；点详情里的类型/片商标签会走 `/en/genres/…`、`/en/makers/…` 精确翻页 |
| 详情 | 标题、封面、发行日期、时长、观看数、类型/片商/标签，以及「其他版本」映射成 `variants` |
| 播放 | 只实现 `webVideo`：站点给的是内嵌播放页，没有可验证的直链，交给应用内网页播放 |
| 账号 | Cookie 方式登录，登录后 `interaction` 暴露原站收藏（favorite） |

## 登录为什么是手动的

站点的登录接口是 `POST /api/v1/auth/login`，字段 `{username, password, captcha}`。那个 `captcha` 是
Cloudflare Turnstile，必须在浏览器里由人过一遍，脚本算不出来，所以没有走 `login(values)` 自动提交。

现在的做法是 `type: 'cookies'` + `loginUrl`：应用内打开首页，你点右上角 **Log in** 登录，
应用把登录后的 `session` Cookie 导入插件自己的 Cookie 罐。之后 `account.status()` 用
`GET /api/v1/auth/me` 判断状态，收藏走 `/api/v1/follows/{follow,unfollow}`。

注意两点：

- `session` 的有效期只有 **2 小时**（`Max-Age=7200`），过期后要重新登录一次；
- 收藏状态依赖登录，未登录时点收藏会提示「请先登录 123AV 账号」。

## 播放为什么不做原生

详情页里的播放器是 `<iframe src="https://sadie-shop.site/e/xxxx?poster=…">`。那个页面再请求
`/stream?id=xxxx` 换出真正的 m3u8，地址形如
`https://87nd.layla-store.site/…/video.m3u8`。

实测这个 m3u8 不带 `Referer: https://sadie-shop.site/` 会直接 403，而播放主机名按作品轮换。
走原生播放就得把 `sadie-shop.site` 写进 `media.referrerDomains`，站点一换播放器域名就静默失效；
所以用 `webVideo`，让播放页在应用内自己带 Referer 去取，域名变了也不影响。

## 验证到哪一步

在线实测（不是回放）：列表 12 条/页、翻页、热门、无码、关键词搜索、类型筛选、片商筛选、
详情元数据、播放页地址、未登录状态、未登录收藏被拒、链接解析——`node test-av.mjs` 19 项全过。

**没验证到的**：真正登录进去之后的收藏读写。要验证得有账号，还得在应用内浏览器里过一次 Turnstile，
这一步只能你自己走。接口字段是照着站点自己的前端脚本（`/assets/t4/dist/app-dev-*.js`）抄的，
请求形状和它一致。

---

# ASMROGER（`asmroger.js`）

`asmroger.com` 的 R18 ASMR 源。WordPress 站，数据全走 `/wp-json/wp/v2`，所以列表、搜索、
详情都是 JSON，不用猜主题的 DOM。

## 能力

| 能力 | 说明 |
| --- | --- |
| 栏目 | 最新、NSFW、真人 ASMR、VTuber ASMR、求片（对应站点的 4/5/6/29 分类） |
| 搜索 | 关键词走 `?search=`；点详情里的分类/标签会转成 `?categories=` / `?tags=` 精确查 |
| 详情 | 标题、封面（featuredmedia，缺失退回正文首图）、日期、摘要、分类与标签 |
| 播放 | `webVideo`：正文里的播放器是内嵌页，正文还带一个线路下拉，最多三四个线路，每个映射成一集 |

## 播放

每篇正文里是一个 `<iframe src="player.abyssplayer.com/…">`，外加「Select a server」下拉，
里面还有 firestream、playmate 两个备用线路。这些播放器都要自己再去换流地址，拿不到可直接验证的
m3u8，所以走应用内网页播放；`chapters` 就是那几个线路，切线路等于换播放页。

## 验证到哪一步

在线实测 `node test-roger.mjs` 20 项全过：五个栏目、翻页、关键词搜索、详情元数据、标签分组、
线路列表、切换线路拿到不同地址、链接解析、非法 id 拒绝。

**没验证到的**：播放页真正能不能在应用内播起来（播放器域名会变，且带广告跳转，只能在设备上看）。

---

# Cos波蕾（`cosblay.js`）

`cn.cosblay.com` 的 Coser 图集源。WordPress 站，内容全走 `/wp-json/wp/v2`。

## 能力

| 能力 | 说明 |
| --- | --- |
| 栏目 | 最新、角色扮演、純情寫真、歐美套圖（分类 id 18/19/20），共三万多页 |
| 搜索 | 关键词走 `?search=`；点标签转成 `?categories=` / `?tags=` |
| 详情 | 标题、封面（featuredmedia，缺失退回正文首图）、日期、分类与标签、图片数 |
| 阅读 | `chapter` 按正文顺序取全部图；`thumbnails` 直接给同一批图做预览 |

## 两个站点的坑

**作品链接里没有 id。** 永久链接是 `/<年>/<slug>.html`，slug 就是标题（带中文）。所以作品 ID 统一用
slug：列表接口同时给 slug 和 id，从链接进来走 `?slug=` 查询，纯数字 id 也能打开（走 `/posts/<id>`）。

**图源有两个。** `c1.cosblay.com` 是站点自己的 CDN（属声明域的子域），
`i1.amazon-love.com` 是外部图源，靠「封面/图片只要求公网 HTTPS」这条规则放行。正文里没有广告图，
实测 6 篇里 img 全部是作品页，所以不做域名白名单过滤。

**少数作品没有标题。** 站点自己没填 title，接口返回空串。插件按「第一个标签 → 第一个分类 → 文章 id」
兜底，列表里不会出现空白标题。

## 验证到哪一步

在线实测 `node test-cosblay.mjs` 19 项全过：最新一页 24 条、翻页、三个分类、关键词搜索、
详情元数据、章节图片数与详情一致、图片是原图不是缩略图、数字 id 兜底、链接解析。

**没验证到的**：图片在应用里的实际解码（图源是 webp/jpg 混合，尺寸不一，`coverAspect` 用接口给的宽高比）。

---

# Love Asian Babes（`amazonlove.js`）\# 青年美圖（`jrants.js`）

两个站跟 Cos波蕾 是同一套模板（WordPress + GeneratePress），所以 `cosblay.js` 的结构基本能直接搬。
差别只在「作品 ID 怎么定」：

**amazon-love.com**：永久链接是 `/<slug>.html`，slug 和接口的 `?slug=` 对得上，所以 ID 用 slug，
详情走 `?slug=` 查询。栏目按站点分类：日本、中国、韩国、Cosplay、写真，四万多篇。

**jrants.com**：永久链接是 `/<年月日><序号>.html`，**跟文章 id 对不上**，接口也不认这串号
（`?slug=2026111214172` 返回空）。所以 ID 就用链接里的数字，详情先取一次 HTML，从
`<article id="post-1214172">` 里读出真正的文章 id，再用接口拿干净数据。多一次请求，但链接和列表
共用同一个 ID，历史记录不会分裂。十万多篇。

两个站都验证过：`node test-two.mjs` 28 项全过（列表 24 条、翻页、各分类、搜索、详情、章节图片
与详情数量一致、图片是原图、链接解析回同一 ID）。

---

# ImgCup（`imgcup.js`）\# 4kUp（`kup4k.js`）\# 16K（`sixteenk.js`）

又是三个图集站，两个 WordPress + 一个自建 PHP。

**ImgCup（www.imgcup.com）**：和 Cos波蕾 同款模板，接口全开，一万六千多篇。栏目按站点分类：
韩国、中国、日本、Cosplay、写真、秀人。图源 `cdn.imgcup.com`。

**4kUp（4kup.net）**：四万多篇，栏目是中文、Coser、秀人、亚洲、韩国、Ugirls。这个站的图片有个坑：
正文里 `<img src>` 是 base64 的占位 GIF，真地址在 `data-src`，而且托管在
`blogger.googleusercontent.com`（Google 相册 CDN），路径里带 `h600-e30` 这种尺寸段。
把尺寸段换成 `s0` 就是原图——实测同一张从 32KB 变成 138KB，所以插件取图时统一升到 `s0`。
站点没有 featuredmedia，封面用正文第一张。

**16K（16k.club）**：自建 PHP + Bootstrap，没有接口，纯 HTML 解析。首页分页是 `/?p=N&size=50`，
热榜在 `/top.html`，两页的卡片模板还不一样（首页 `.grid-item`，热榜是 Tailwind 的 `.bg-gray-100`），
所以写了两套解析。详情页图集用 `data-src` 放原图 jpg、`src` 是 webp 缩略图，正文里还混着广告图
（只有 `src` 没有 `data-src`），所以只认带 `data-src` 的。
**这个站没有文字搜索**——搜索框是跳到外站的番号搜索，所以插件不实现 `search`，应用里这个源就只有浏览。

三个站都验证过：`node test-three.mjs` 全过（列表、翻页、各分类、详情、章节、图片是原图、链接解析）。
16K 的热榜第一版写错了解析（热榜用了另一套卡片），测试直接挂了，补了第二套解析才过。

---

# AAG Fans / Nongmo.Zone / HotGirl.asia

三个图集站，情况各不相同。

**AAG Fans（aagfans.net）**：WordPress 接口站，栏目是图集/模特/韩国/工作室/付费。图片走 Jetpack 的
`i0.wp.com` 代理，地址带 `?resize=1020,1530&ssl=1`，去掉查询串就是原图（实测 162KB → 325KB），
所以取图时统一剥掉 resize 参数。

**Nongmo.Zone（ilovexs.com）**：自建站，服务端渲染，直接解析 HTML。列表是
`a.album-card-link[href^="/post_id/"]`，详情页图集是 `a.image-link.glightbox > img.gallery-image`
（实测一篇 75 张），图托管在 `reiobox.top`。搜索实测是 `/search/?q=`，`/?search=` 那个只是首页。

**HotGirl.asia**：这个站第一版写错了两处，都是测试跑出来才发现：
1. 首页的「翻页」其实是 WP admin-ajax，`/page/2/` 返回的还是第 1 页内容（列表完全一样）。
   改成列表走 `/wp-json/wp/v2/posts`（七万多篇、2946 页）；
2. 接口返回的正文里没有图（只有一段介绍文字），所以详情页单独取 HTML，从 `.galeria_img`
   里取图（图片在外部 `files.everiaclub.com`）。不能把页面上所有图都抓——上面的 `mli-thumb`
   全是推荐列表的缩略图。

三个都验证过：`node test-four.mjs` 全过。

---

# 三个没写的

**nudecosplay.biz**：应用**自带**这个源（官方 `nudecosplay`，v0.0.7），在官方源列表里直接启用就行，
不用再写一份。

**galleryepic.com**：Next.js 站，接口 `/api/albums` 存在但返回 `{"success":false,"message":"Forbidden"}`，
要 CSRF 或签名头，需要从真实浏览器的 Network 面板拿到请求头才能接；和 contentnetwork.net 同一个问题。

---

# MMRGB 魅色（`mmrgb.js`）

Discuz! X3.5 论坛，模板是定制过的（UI8 那套），所以不能用 Discuz 默认的 `xst` / `normalthread`
选择器，得按它自己的 `.card` 结构解析：

- 列表：`/forum-<fid>-<page>.html`，卡片是 `.card`，帖子链接在 `.card-permalink`，
  **标题在 `<p>` 的 `<br>` 之后**（前面是浏览量、星标数），**封面是自定义属性 `ui8-image`，卡片里没有 `<img>`**。
  这两点都是我第一版写错、跑测试才发现的。
- 帖子：`/thread-<tid>-1-<page>.html`，图集在 `img` 的 `zoomfile` / `file` 属性里（Discuz 附件），
  图床 `attachment.mmrgb.com`。实测一篇 52 张。
- 论坛搜索要 formhash + POST，做不了，所以这个源没有搜索。

验证：`node test-mmrgb.mjs` 全过（列表、翻页、三个版块、详情、章节、原图、链接解析）。

---

# 同批没写的其他站点

- **xidol.net / all4jp.com**：都是 WordPress，接口也开着，但正文里只有一张封面图加网盘链接
  （all4jp 那篇正文里就一个 filejoker 链接）。这是资源下载站，不是图集站，做成源只能看到一张图。
- **coserslove.com**：Astro 静态站，列表页能拿到 `/album/<uuid>` 链接，但**详情页直接 403**
  （带 Referer 也一样），Cloudflare 挡着，摸不到图集的 DOM。
- **91tutu.cc**：Astro，首页反而不给 `/posts`（404），`/tags/` 页面上没有可解析的标签或详情链接，
  列表入口还没找到。
- **usti.uuss.uk**：返回 3KB 的 `Connecting...` 页，纯中转/JS 加载，拿不到内容。
- **lovecutes.com / yeshex.com / xchina001.online / twihub.link / bunnyxxx.com**：都是自建站或 JS 站，
  没有 WordPress 接口，得逐个逆向，不是顺手能加的。

---

# Everia.club / Buondua / Kiutaku

**Everia.club**：WordPress 接口站，五万多篇，栏目是日本/中国/韩国/Cosplay。图源 `remu.airibox.top`，
一篇最多九十多张。这个是最规矩的一个。

**Buondua / Kiutaku**：两个站是同一套自建 CMS（generator 分别写 Buondua 和 Xiuren），结构几乎一样。

- **分页是假的**：页面上那些 `First / Prev / 2 / 3` 按钮的 href 全是 `javascript:;`，
  真正的翻页走 JS 无限滚动。所以这两个源只有首页那一页（20 条），`hasNext` 直接给 false，
  不然应用会反复请求第 2 页拿到同一批，列表里全是重复项。站点也没有可用的分类或搜索接口
  （buondua 的 `/tag/<slug>` 和 `/search` 都 404）。
- **Buondua 的图集在 `div.article-fulltext` 里**，页面别处的 `.item-image` 是「热门/相关」推荐，
  一起抓会把别人的封面混进来。
- **Kiutaku 的图集没有容器标记**，图就是普通 `<img>`，靠 alt 认：图集图的 alt 形如
  `"<标题> photo 1-3"`，侧栏和推荐位没有。图片实际托管在 `mitaku.net/wp-content/uploads`
  ——同集团的图床，所以 mitaku 和 kiutaku 内容有重叠。

验证：`node test-b2.mjs` 全过。

**mitaku.net 没做**：它和 kiutaku 共用图床，但首页模板是另一套（Colormag 主题），
图集容器还没定位到，我不想靠猜写。

