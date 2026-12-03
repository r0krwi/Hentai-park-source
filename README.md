# park-sources

给 [HentaiPark](https://github.com/drdon1234/Hentai-Park) 用的第三方插件源仓库。`apiVersion` 为 2，
每个站点一个 JS 脚本，`index.json` 是应用读的索引。

## 文件

```
index.json      源索引
*.js            各站点的插件脚本，文件名与 key 一致
```

## 使用

应用里「我的 → 站点 → 添加站点」，填索引地址：

```
https://cdn.jsdelivr.net/gh/r0krwi/Hentai-park-source@main/index.json
```

`raw.githubusercontent.com` 同样可用，但缓存刷新更慢。索引里用的是相对路径 `"file"`，
脚本必须和 `index.json` 放在同一层。

## 源

| key | 名称 | 类型 | 内容 |
| --- | --- | --- | --- |
| hentaicosplay | Hentai Cosplay | comic | Coser 图集，兼少量视频帖 |
| av123 | 123AV | video | JAV 视频，可登录同步原站收藏 |
| asmroger | ASMROGER | video | R18 ASMR 音声与真人影像 |
| cosblay | Cos波蕾 | comic | Coser 图集，角色扮演/純情寫真/歐美套圖 |
| amazonlove | Love Asian Babes | comic | 亚洲 Coser 与写真 |
| jrants | 青年美圖 | comic | 写真与 Coser 图集 |
| imgcup | ImgCup | comic | Cosplay 与写真 |
| kup4k | 4kUp | comic | 高清 Coser 与写真 |
| sixteenk | 16K 图片资源库 | comic | 图片资源库 |
| aagfans | AAG Fans | comic | Coser 与写真 |
| ilovexs | Nongmo.Zone | comic | Cosplay 与写真相册 |
| hotgirl | HotGirl.asia | comic | 亚洲写真与 Coser |
| mmrgb | MMRGB 魅色 | comic | Discuz 论坛图集 |
| everia | Everia.club | comic | Coser 与写真 |
| buondua | Buondua | comic | 中日韩 Coser 与写真 |
| kiutaku | Kiutaku | comic | Coser 图集 |
| sixteenknote | 16K 梗图库 | comic | 图片资源站，首页瀑布流 |
| tutu91 | 91图图 | comic | 亚洲模特写真套图，在线看图 |
| fuligirl | 福利姬美图 | comic | 亚洲福利姬写真套图 |
| xxcosplay | XXCosplay | comic | Cosplay 写真图集 |
| ososedki | Ososedki | comic | 亚洲与欧美模特图集 |
| pornavhd | PornAvhd | video | JAV 视频，播放走外壳页 |
| javgg | JAVGG | video | JAV 视频，支持搜索，三条线路走外壳页 |
| fourkhd | 4KHD | comic | 高清 Coser 与写真图集 |
| cosplayrule34 | Cosplay Rule34 | comic | Cosplay 泄露图集，模特/角色标签 |
| jjcos | JJCOS | comic | 日本写真与 Coser 图集 |
| femjoyhunter | Femjoy Hunter | comic | 欧美写真图集 |
| cosplaytele2 | CosplayTele | comic | Cosplay 图集，最新/热门/分类 |

## 实现说明

多数站点是 WordPress，列表与详情走 `/wp-json/wp/v2`，读的是接口字段而不是主题的 DOM。剩下的是
自建站，只能解析 HTML。下面只记不明显的处理，普通的选择器不写。

**接口类**（everia、cosblay、amazonlove、imgcup、aagfans、hotgirl、jrants、123AV、ASMROGER）：
列表统一用 `?page=N` 或游标；作品 ID 优先取链接里的 slug，因为这类站点的永久链接大多不含文章 id。

- `jrants`：永久链接是 `/<年月日><序号>.html`，与文章 id 无关，接口也不接受这串数字。详情先取一次
  HTML，从 `<article id="post-…">` 读出真正的文章 id，再查接口。多一次请求，换来链接与列表共用同一 ID。
- `hotgirl`：接口返回的正文只有介绍文字没有图，图集要单独取详情页 HTML（`.galeria_img`）。
  首页翻页走 WP admin-ajax，`/page/2/` 返回的仍是第一页，所以列表全部走接口。
- `aagfans`：图片走 Jetpack 的 `i0.wp.com` 代理，地址带 `?resize=…`，去掉查询串取原图。
- `kup4k`：`<img src>` 是 base64 占位图，真地址在 `data-src`，托管于 Blogger CDN，
  路径中的尺寸段换成 `s0` 取原图。
- `123AV`：只实现 `webVideo`。详情页的播放器是第三方内嵌页，其 m3u8 需特定 Referer 且主机名按作品轮换。
  登录接口要 Cloudflare Turnstile，所以账号用 cookies 方式，在应用内浏览器手动登录后导入 session。
- `ASMROGER`：正文的线路下拉映射成 `chapters`，切线路等于换播放页。`webVideo` 返回的是仓库里的
  `player.html`（GitHub Pages：`r0krwi.github.io`）——播放页有防嵌入判断，顶层打开会跳到
  `abyss.to`，所以先用一个只放 iframe 的壳子套住它，`top != self` 就不触发跳转，
  用户也只看到播放器。`frameDomains` 列播放器域名。壳子页依赖仓库启用了 Pages。站点给的三条线路只剩一条可用，另外两条一条地址本身残缺、
  一条源站 SSL 报 525。

**HTML 类**（hentaicosplay、sixteenk、ilovexs、mmrgb、buondua、kiutaku）：

- `hentaicosplay`：翻页位置不统一（图集在 `/image/<slug>/page/N/`，列表在 `/search/page/N/`），
  因此不拼地址，解析分页器里的「下一页」链接作为游标回传。
- `16K`：首页与热榜两页的卡片模板不同（`.grid-item` 与 Tailwind 的 `.bg-gray-100`），各写一套解析。
  详情页只认带 `data-src` 的图，正文里的广告图没有该属性。
- `mmrgb`：Discuz 定制模板。列表标题在 `<p>` 的 `<br>` 之后，封面是自定义属性 `ui8-image`，
  卡片内没有 `<img>`。
- `buondua`、`kiutaku`：分页按钮的 href 是 `javascript:;`，真实翻页靠 JS 无限滚动，只取首页一页。
  `buondua` 的图集在 `.article-fulltext`，别处的 `.item-image` 是推荐位；
  `kiutaku` 的图没有容器标记，按 alt 里的 `photo N-M` 识别。

**CosplayTele**（cosplaytele2）：WordPress 接口站，纯图集。栏目是最新、热门、以及站点分类
（游戏角色、Nude、Ero、Anime、Video Cosplay）。

列表请求用 `_fields` 裁掉正文：带正文一页 1MB、约 8 秒；裁掉后 145KB。列表里也不做任何 HTML
扫描——数图片、找 iframe 这类操作只在详情页做。热门页是 Flatsome 主题的静态列表，走 `/hot/` 解析。
站点把视频单独归在「Video Cosplay」分类，这类帖子有内嵌播放页，但媒体地址由页面脚本解出、
没有直链，所以这个源不提供播放，只看图。

**分类与标签**：`ososedki`（12 个分类栏目 + 详情分类标签 + 按分类筛）、`xxcosplay`（详情模特标签 +
按模特筛）、`pornavhd`（FC2/OnlyFans/MyFans/Twitter 四个栏目 + 分类标签）、`tutu91`（R16/R17/R18
三个分级栏目）。这四个站都没有关键词搜索，`?q=`/`?s=` 返回的是首页原样，所以点标签走的是分类页，
直接输关键词会提示「该站点不支持关键词搜索」。

**91图图**（tutu91）：Astro 静态站，列表 `/page/N/`，卡片链接指向 `/posts/<slug>/`，
图集全部在 `image.91tutu.cc`。站点分类只有 R16/R17/R18 分级，没有题材分类；搜索是前端过滤，
`/search/?q=` 不返回结果，所以只有「最新」一个栏目。

**PornAvhd**（pornavhd）：视频站，接口 403，列表与详情都解析 HTML。站点的播放页在
`video.playerrecord.cfd`（JW Player）；实测抓到的 m3u8 不需要 Referer、CORS 全开，但地址按视频
签发（`/file/<id>/<token>/<uuid>/master.m3u8`），无法从帖子页推导，所以走 `webVideo` + 外壳页。
该站的 Cloudflare 只拦 Node 一类 TLS 指纹，应用侧请求会走浏览器回退。

**JAVGG**（javgg）：列表 `/page/N/`，条目是 `article.item.movies`；详情页挂三个播放线路
（f4jav / earnvidjavgg / abjav），映射成 episodes 走外壳页。搜索结果页是另一套模板
（`.result-item`），解析时两种都覆盖。该站对 Node 的 TLS 指纹返回 Cloudflare 挑战，验证用的是
保存下来的真实页面回放。

**4KHD**（fourkhd）：WordPress 接口站，`_fields` 裁掉正文，分类 cosplay/写真/裸露/杂项/热门。
部分帖子没设特色图，封面退回 Yoast 的 `og_image`。

**Cosplay Rule34**（cosplayrule34）：与 Ososedki 同模板，但卡片是 `div.grid-item`——用 `onclick` 跳转、
封面写在 style 的 `background-image` 里，标题在图上的 `<a href="/post/…">`，模特与角色是
`/model/…`、`/cosplay/…` 徽章，因此详情页的标签按模特和角色分组。该站对带查询参数的翻页会返回 403，
可能是 WAF 按请求特征拦，应用侧走浏览器回退。

**JJCOS**（jjcos）：卡片链接是绝对地址，ID 用 `/post/<标题>` 那段（带空格和日文），请求时整体编码；
图集走 Jetpack 代理 `i1.wp.com`，去掉查询串取原图。

**Femjoy Hunter**（femjoyhunter）：图集在 `.list-gallery` 的 `<a data-fancybox href>`，图源
`cdn.femjoyhunter.com`，取 1200 那档。该站 `/page/N/` 返回的仍是第一页，翻页在前端做，所以只有首页。

## 限制

- `av123`、`ASMROGER` 的播放交给应用内网页，不支持应用内下载。
- `sixteenk`、`mmrgb`、`buondua`、`kiutaku` 没有搜索：站点本身不提供可用的文字搜索接口。
- `buondua`、`kiutaku` 只有首页 20 条。
- 站点改版会导致解析失效，需要重新核对选择器。

## 更新

改脚本时同时提高两处版本号：脚本里 `Park.register` 的 `version` 与 `index.json` 对应条目的
`version`。两者不一致时应用会认为没有更新。

提交后 jsDelivr 的 `@main` 有缓存，可改用带提交号的地址（`…@<commit>/index.json`）立即生效。
