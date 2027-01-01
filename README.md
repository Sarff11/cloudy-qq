# Cloudy QQ 音乐插件 (`cloudy-qq`)

面向 [Cloudy](https://github.com/nya-owo/cloudy)（`1.5.5+` / `cloudy.api: 1`）的功能完善的 QQ 音乐音源插件。

## 主要功能

- **多方式原生登录与安全凭据**：支持 **QQ 扫码**、**微信扫码**、**网页登录**与 **Cookie 导入**；凭据统一加密存入系统钥匙串（`host.secrets`），支持自动续期（QQ / 微信 refresh token）与一键登录诊断。
- **绿钻与音质体系（`membership` + `download`）**：自动识别绿钻豪华版 / 超级会员状态与有效期，并在 `plugin.json` 中为无损（`vip`/`svip`）与 Hi-Res（`svip`）绑定会员计划；支持标准（128k MP3）、较高（192k OGG / 320k MP3）、极高（320k MP3 / OGG）、无损（FLAC）、Hi-Res 档位；采用 `zzc` 签名 `CgiGetVkey` 与限字节明文头校验（拒绝加密流与试听误判，自动回退最高可播明文档位），同时支持原生下载与 ReplayGain 响度信息。
- **QRC 逐字歌词 + 翻译 + 罗马音**：纯 JS 解密 QQ 音乐 QRC 逐字时间轴歌词，原生驱动 Cloudy 逐字高亮与长音放大动画，自动附带翻译与罗马音并兼容普通 LRC 回退。
- **完整曲库与歌单管理（`library`）**：支持设为主平台，完整同步我创建的/我收藏的歌单、我喜欢红心（分页与全量 ID）、新建/重命名/删除歌单、增删歌曲（超过 100 首自动按每批 100 首顺序分批提交；受 QQ 音乐接口限制，跨批次不具备原子性，若中途某批失败会明确报错提示批次）、收藏/取消收藏歌单与专辑、关注歌手与关注列表、批量补全歌曲详情（暂不支持服务端拖拽重排 `moveTracks`）。
- **发现、榜单与智能搜索（`discover`）**：支持单曲/歌手/专辑/歌单搜索与实时联想（`smartbox`）、每日推荐与本机 14 天历史日推快照、为你推荐歌单、精选歌单、全量排行榜（带前三预览与更新提示）及分类歌单。
- **电台与风格漫游（`radio`）**：支持个性电台、随心听、新歌/热歌漫游、相似歌曲心动漫游与全套 35+ 场景/曲风/语种官方电台映射。
- **评论、歌曲百科与本机听歌统计（`threads` + `songInfo` + `social`）**：支持歌曲/专辑/歌单评论分页、精彩热评、评论数、点赞/发评/删评（统一校验写接口业务返回码），以及歌曲简介、流派/语种/发行时间、相似歌曲、相关歌单、收藏热度、歌手百科与本机听歌排行/天数统计（不提供 `songInfo.choruses` 与 `social.events`，由 Cloudy 自动回退或隐藏）。

## 开发与验证

```bash
pnpm install
pnpm check       # typecheck + lint + prettier + build + unit tests + zip package
pnpm test:live   # 线上公开接口烟雾测试（无需登录）
```

## 安装

在 Cloudy 中打开 **设置 › 插件 › 添加插件…**：

- **在线安装（推荐）**：输入 `Sarff11/cloudy-qq` 即可自动从 GitHub Release 拉取并支持后续一键检查更新。
- **本地安装**：选择构建目录 `dist/plugin` 或打包生成的 `dist/cloudy-qq-v*.zip`。

## 自动发版

更新 `package.json` 与 `plugin.json` 中的 `version` 后，推送对应标签（例如 `git tag v0.1.1 && git push origin v0.1.1`），GitHub Actions `Release` 工作流会自动执行 `pnpm check`、打包 ZIP 与 SHA-256 校验文件并发布 GitHub Release。
