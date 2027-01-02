# GhostAgent

本地 AI 热点编辑工作台。用 RSS / Atom 采集新闻，用 SQLite 保存日报、编辑任务和文章，在同一个站点完成选题、图文审核和定稿。

## 启动

在此目录打开终端。后端使用 TypeScript，需要 Node.js 22.11 或更新版本。

```sh
npm ci
npm start
```

Node.js 直接运行 TypeScript 源文件。在本地开发时，可运行 `npm run typecheck` 检查类型，运行 `npm test` 执行测试。

打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)。服务会立即抓取 `sources.json` 里的 12 个公开信源，之后默认每 30 分钟采集一次。保持进程运行即可自动更新。SQLite 数据库默认在 `data/ai-pulse.sqlite`。启动后网页暂时空白时可查看底部的信源状态。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| `src/server.ts` | HTTP 服务入口、采集调度和路由 |
| `src/news/` | RSS / Atom 采集、热点排序和日报存储 |
| `src/editorial/` | 选题和图文制作流程、查源、封面渲染和稿件存储 |
| `src/agents/` | Codex 与 Antigravity 的 CLI 调用、模型设置和额度查询 |
| `src/qq/` | QQ 机器人接入、私聊命令、任务和收件箱 |
| `src/web/` | 工作台页面、编辑台路由和共用界面组件 |
| `public/` | 浏览器加载的样式、脚本和图片 |
| `scripts/` | 本地 CLI 连通性检查 |
| `test/` | 自动化测试和测试数据 |
| `sources.json` | 默认 RSS 信源配置 |
| `data/` | 本地数据库、运行日志和私有配置，已由 Git 忽略 |

## 编辑台

1. 安装 [Antigravity CLI](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli) 和 [Codex CLI](https://learn.chatgpt.com/docs/non-interactive-mode)。Antigravity CLI 可以复用已登录的桌面版账号。各自在终端运行 `agy login --status` 和 `codex login status` 可查看登录状态。
2. 运行 `npm run check:agents`。它通过项目使用的命令适配器向两个工具各发一条实际测试请求。也可以用 `npm run check:agents -- codex` 或 `npm run check:agents -- agy` 单独检查。
3. 在站内打开「编辑台」。北京时间 08:00 的日报出刊后，Antigravity 会整理候选。若当时没有开着项目，当天首次成功采集后会补跑这期。
4. 点击某条候选的「制作图文」。Antigravity 负责查源、核实和撰写中文稿。原文无法读取或证据不足时，自动搜索官网、论文和公开报道，并读取替代来源正文。仍没有足够证据时，稿件显示为「待核实」，也可以补充链接后重试。核实后，Codex 负责排版和绘制封面插画，GhostAgent 将插画和标题渲染为 1200 × 630 的 PNG。
5. 在审核页修改标题、导语和正文，按需重做封面。点击「定稿入库」后，在「文章库」查看定稿。工具调用失败会显示出错的阶段，可在站内重试。成功写出的稿件会在排版失败时保留。

两款工具使用各自现有的本机登录。采集和原有日报可独立运行。编辑任务、稿件和封面与日报保存在同一个 SQLite 文件里。

## 额度监控

工作台首页的「额度概览」和左侧「额度监控」共用一张额度表。表格显示 Codex 和 Antigravity 的 5 小时与一周剩余额度、北京时间重置时刻和倒计时，Antigravity 按模型组展示。剩余额度不超过 15% 时显示琥珀色提醒，不超过 5% 时显示红色提醒。任一页面打开时每分钟同步，监控页也可以手动刷新。刷新只查询本机工具的额度接口，不发起模型任务。服务未返回重置时刻时，页面显示「尚未提供」。

从「额度监控」进入「模型设置」，可分别选择 Antigravity 和 Codex 的模型与推理强度。选项来自本机工具。设置保存在 SQLite，在下一阶段开始或手动重试时生效。若未指定模型或强度，沿用对应工具或模型的默认设置。

查源时，GhostAgent 会识别本机 Clash 等 TUN 代理为 HTTPS 域名返回的虚拟地址，并校验原站的 TLS 证书。每次跳转都会重新检查目的地址。

## QQ 机器人

在 [QQ 开放平台](https://q.qq.com/) 创建官方机器人并启用单聊。GhostAgent 通过腾讯官方 SDK 连接 WebSocket，继续使用本机的 Codex、Antigravity、日报和额度监控。

1. 在 GhostAgent 侧栏打开「QQ 机器人」。已有本机配置时会显示网关和绑定状态。也可以输入现有机器人的 AppID 和 AppSecret，点击「保存并连接」。
2. 网关连通后点击「生成绑定命令」，在 QQ 私聊发给机器人。命令有效期为 10 分钟。
3. 机器人回传 6 位核对码。在网页核对后点击「同意绑定」。绑定完成后，在 QQ 发送「帮助」或「热点」。

网页将凭证保存到未纳入 Git 的 `data/qq-config.json`。可在本机文件中额外配置订阅主动推送和项目授权，然后点击「重新读取本机配置」或重启服务。

```json
{
  "appId": "这里填写 AppID",
  "appSecret": "这里填写 AppSecret",
  "allowProactive": false,
  "projects": {},
  "codingProjects": {
    "shop": {
      "path": "D:/work/shop",
      "files": ["src/cart.ts", "test/cart.test.ts"]
    }
  }
}
```

只有绑定的主人可以使用私聊命令。绑定、任务状态和收件箱保存在 `data/qq-<AppID>.sqlite`，用同一个 AppID 连接时会继续读取对应的本机记录。手工配置中的 `ownerOpenId` 可指定已知的机器人用户 OpenID。`QQ_CONFIG_FILE` 可指定其他本机配置，`QQ_APP_ID` 和 `QQ_APP_SECRET` 可覆盖对应字段。

| 私聊消息 | 行为 |
| --- | --- |
| `热点` / `额度` | 查本期热点或两款工具余量及重置时间 |
| `Codex 1` / `Antigravity 1` | 用指定工具整理第 1 条热点，完成后回传 |
| `制作 1` | 把已入选的热点送入查源、写稿和排版流程，完成后返回站内稿件号 |
| `项目` / `模型 Codex` / `模型 Antigravity` | 查看已授权的编程项目，以及账号可选的模型 ID 与推理档位 |
| `编程 Codex gpt-6.2-sol@medium shop 修复购物车数量计算并补充测试用例` | 调用指定模型，更新授权源码，私聊回传修改摘要 |
| `任务 1` / `收件箱` | 查询任务状态或领取一条尚未送达的消息 |
| `订阅` / `退订` | 开启或关闭日报与低额通知 |
| `提交 代号 更新说明` | 预览授权仓库的已暂存文件，收到任务号后可发送 `确认 任务号` |

订阅通知首先进入收件箱。QQ 开放平台授予主动消息权限后，可设 `allowProactive` 为 `true` 尝试主动发送。平台拒绝发送或任务原消息已过期时，保留收件箱记录供主人查收。

编程命令格式为 `编程 工具 模型[@强度] 项目代号 任务说明`。工具可填 `Codex`、`Antigravity` 或 `agy`，模型填「模型」命令返回的 ID 或 `默认`。任务先收到编号，完成后回传到同一个 QQ 私聊。原消息无法回复时，会按 `allowProactive` 尝试主动发送，结果也可以用「任务 编号」或「收件箱」查收。

在 `codingProjects` 给每个项目设置本机 Git 仓库根目录和授权文件列表。两款 CLI 根据这些 UTF-8 源码生成文本修改，GhostAgent 校验授权路径和原文后在工作区应用修改。已列出的新文件可在现有目录中创建。请在本机运行测试，需要提交并推送时可使用「提交」命令。不要把凭证或私人配置加入授权列表。

GitHub 仓库须在本机 `projects` 中配置。每项包括绝对仓库根路径 `path`、GitHub 的 `origin` 推送地址 `remote`、允许的 `branch` 和明确授权的相对文件路径数组 `files`。只有已在本机暂存的授权文件会进入预览。确认十分钟内有效。分支、远端或暂存内容变化后需重新预览。推送使用当前 Git 的凭证和非强制推送。

## 数据规则

- **采集**读取标题、原文链接、摘要和发布时间，支持 RSS 和 Atom。没有可信日期的条目不收，单次最多读取每个源最新的 60 条有效内容，入库范围是近 3 天。遇到支持条件请求的信源时会复用 ETag 和 Last-Modified。一个信源失败时，其他信源照常更新。
- **去重**先移除常见的 URL 跟踪参数，再按标准化地址去重。不同网址的报道按近 3 天的标题相似度归组。标题变化较大的转载、跨语言报道可能仍分开显示。
- **热点榜**用最近 48 小时的独立发布方数从高到低排序，同分时优先显示最近有报道的事件。每个事件优先展示官方来源的代表稿，其他来源可以展开查看。
- **日报**每天北京时间 08:00 出刊，覆盖前一天 08:00 至当天 08:00，按同一排名规则取前 10 个事件并保存。一期生成后固定。服务错过时间时会在恢复采集后尝试补当天最近一期。窗口内没有条目时暂不生成，等采集补齐后再试。
- **RSS 摘要**沿用 RSS 提供的内容，英文条目保留原文。编辑台的中文摘要由 Antigravity 生成。

## 修改信源

编辑 `sources.json` 后重启。`id` 需要唯一。同一家机构有多个 RSS 时，为它们设相同的 `publisher`，热榜只计一次。`official: true` 让该源优先成为代表稿。

| 环境变量 | 默认值 |
| --- | --- |
| `PORT` | `3000` |
| `POLL_MINUTES` | `30` |
| `SOURCES_FILE` | 项目目录里的 `sources.json` |
| `DB_PATH` | `data/ai-pulse.sqlite` |
| `AGY_BIN` | Windows 依次查找 `data/tools/agy.exe`、官方安装目录和 `PATH`。可设为本机可执行文件的绝对路径 |
| `CODEX_BIN` | 从 `PATH` 查找 `codex`。可设为本机可执行文件的绝对路径 |

默认信源选自 [AIHOT 的公开示范信源](https://github.com/KKKKhazix/AIHOT/blob/main/industry/sources.json)。
