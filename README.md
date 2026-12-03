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
| cosplaytele2 | CosplayTele | comic | 图集兼视频，最新/视频/热门/分类 |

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

**图集兼视频**（cosplaytele2）：站点的视频单独归在「Video Cosplay」分类（id 850），这类帖子
正文里挂第三方内嵌播放页，同时也有图集，所以按帖子分别给 `mediaKind`。播放只实现 `webVideo`：
播放页的媒体地址由页面里的 crypto-js 解出，HTML 中没有直链。

视频条目的播放页放在 `player.html` 外壳里加载。直接顶层打开时播放器一直转圈，而同一页面在
系统浏览器里能播；差别在于应用的网页播放页会往顶层文档注入一段 Cloudflare 校验脚本
（`AT_DOCUMENT_START`），而这个播放器是混淆过、带反调试检测的，注入容易把它打断。
套进 iframe 后注入只落在外壳页，播放器在自己的文档里运行。

这个源的 `type` 是 `video` 而不是 `comic`，原因是应用的判定：
`usesWebVideo = 源类型可播 && !can('videos') && can('webVideo')`，其中「可播」只看源类型。
写成 `comic` 会让网页播放分支永远不成立，视频条目落到原生播放器上报不支持。
图集条目不受影响，它们带 `mediaKind: 'comic'`，仍按阅读器打开。栏目顺序按能否持续更新排，
最新在第一位，热门在第三位；热门页是 Flatsome 主题的静态列表，走 `/hot/` 解析而不是接口。

## 限制

- `av123`、`ASMROGER` 的播放交给应用内网页，不支持应用内下载。
- `sixteenk`、`mmrgb`、`buondua`、`kiutaku` 没有搜索：站点本身不提供可用的文字搜索接口。
- `buondua`、`kiutaku` 只有首页 20 条。
- `cosplaytele2` 的视频依赖 `player.html`，即仓库需要启用 Pages；原站自有源 `cosplaytele` 只做图集，两者 key 不同，可并存。
- 站点改版会导致解析失效，需要重新核对选择器。

## 更新

改脚本时同时提高两处版本号：脚本里 `Park.register` 的 `version` 与 `index.json` 对应条目的
`version`。两者不一致时应用会认为没有更新。

提交后 jsDelivr 的 `@main` 有缓存，可改用带提交号的地址（`…@<commit>/index.json`）立即生效。
