# 奶蛙宇宙贡献度看板

[![看板宣传视频预览](docs/assets/promo-preview.webp)](#视频介绍)

https://nwverse.github.io/contribution/

页面展示上传脚本生成的数据快照：nwverse 贡献者的人维度贡献度。页面和数据公开可见，数据范围约束见 [AGENTS.md](AGENTS.md)。

## 视频介绍

https://github.com/user-attachments/assets/dc2b66ae-a611-4795-876f-30dbd8007c09

[下载高清视频与字幕](https://github.com/nwverse/contribution/releases/tag/promo-v1)

## 更新数据

```bash
node scripts/upload.mjs
# 发布每周日 23:59:59（UTC+8）截止的周快照
node scripts/upload.mjs --weekly
```

脚本拉取组织数据，在本机计算贡献度，再把 `scripts/upload.mjs` 中 `SITE_FILES` 列出的站点文件（六个页面、`engine.js`、`assets/` 下的脚本与 `tokens.css`、`.nojekyll`、图标和宣传动图）与 `data/board.json` 一次提交到 `gh-pages`。只上传与 `gh-pages` 不同的文件；内容没变时不提交，失败时退出码非 0。

普通运行使用当前时间；`--weekly` 把截止点固定在当前北京周的周日 `23:59:59`。脚本会先裁剪晚于截止点的 PR、issue、评论、review、直接 commit、关闭状态和计数，再让引擎按同一时刻计分，因此展示字段与分数共用一个严格口径。GitHub 定时任务延迟到周一凌晨时，仍归属刚结束的周日。需要重算指定历史时刻时设置 `SNAPSHOT_CUTOFF`（ISO 时间；兼容旧变量 `AS_OF`）。

拉取结果缓存在 `CACHE_DIR/<ORG>.json`，下次只拉上次之后的变动：有缓存的普通增量运行约半分钟、约 55 点 GraphQL 额度、约 40 次 REST 请求。没有可用缓存时全量拉取，约六分钟、约 770 点、约 420 次 REST 请求；GitHub 限流和退避会显著拉长实际耗时，2026-12-12 冷缓存实测约 142 分钟。每次普通运行另外重新拉取约 1/24 的已缓存数据与缓存比对；每周任务会完整校验一次缓存，因此请求量更接近全量，但不重建未变化的缓存结构。缓存损坏或版本不符时自动全量拉取。

| 参数 | 作用 |
|---|---|
| `--dry-run` | 只拉取和计算，结果写到 `dist/board.json`，不发布；仍读取 `gh-pages`，报告内容有没有变化 |
| `--no-cache` | 不读缓存，全量拉取后重建缓存 |
| `--weekly` | 按北京周日 `23:59:59` 固定截止，并在本轮完整校验缓存 |
| `--verbose` | 另外输出各仓库的同步方式、重试，以及各阶段的耗时和请求数 |

默认只输出开始、拉取完成与结论三行；遇到限流暂停或校验发现缓存不符时各多一行。结论行在成功和失败时格式相同：

```
[时间] <已发布到 …（sha）| 内容没有变化，未提交 | --dry-run：… | 失败：原因>｜耗时 N 秒｜GraphQL N 次 N 点｜REST N 次｜重试 N 次｜缓存 <增量 | 全量（原因）>
```

| 环境变量 | 用途 | 默认值 |
|---|---|---|
| `GITHUB_TOKEN` | 读取组织数据 | `gh auth token` 的输出 |
| `PUBLISH_TOKEN` | 写入 `gh-pages`，必须属于仓库管理员 | 同 `GITHUB_TOKEN` |
| `ORG` | 统计的组织 | `nwverse` |
| `PAGES_REPO` | 发布仓库 | `nwverse/contribution` |
| `PAGES_BRANCH` | 发布分支 | `gh-pages` |
| `CACHE_DIR` | 缓存目录 | `$XDG_CACHE_HOME/contribution`，未设置 `XDG_CACHE_HOME` 时为 `~/.cache/contribution` |
| `WEEKLY_SNAPSHOT` | 设为 `1`/`true` 时等同 `--weekly` | 未设置 |
| `SNAPSHOT_CUTOFF` | ISO 截止时间；设置后按该时刻严格裁剪和计分 | 未设置；`--weekly` 自动计算周日 23:59:59（UTC+8） |
| `AS_OF` | `SNAPSHOT_CUTOFF` 的兼容旧名 | 未设置 |

token 权限：

- `GITHUB_TOKEN`：classic token 需要 `repo`、`read:org`；fine-grained token 需要 nwverse 全部仓库的 Contents、Issues、Pull requests 只读，以及组织 Members 只读。
- `PUBLISH_TOKEN`：fine-grained token 只授权本仓库的 Contents 读写即可。

### 定时上传

`.github/workflows/upload.yml` 每周日 15:59 UTC（北京时间 23:59）运行一次 `scripts/upload.mjs --weekly`，固定发布刚结束的北京周日 23:59:59 周快照。GitHub 的定时任务可能推迟几分钟到几十分钟；脚本按北京日历计算截止点，周一凌晨启动仍归属刚结束的周日。在 Actions 页面手动运行时默认使用周截止，也可取消勾选只按当前时间运行、勾选 `--dry-run`，或填写 ISO `snapshot_cutoff` 重算指定时刻。有缓存时普通增量一轮约一两分钟；周任务会完整校验缓存，冷缓存全量拉取在 2026-12-12 实测约 142 分钟（含限流和 502 退避）。被取消的一轮不会留下缓存，下一轮仍是全量，所以 job 超时按 GitHub 托管 runner 上限设为 360 分钟。

仓库管理员在 Settings → Environments 新建 `board-upload`，「Deployment branches and tags」只允许 `main`，再在这个 environment 里配置 secret：

| Secret | 用途 |
|---|---|
| `BOARD_TOKEN` | 必填。读取组织数据，要能看到组织全部仓库，看不到的仓库不计分。建议用只读的 fine-grained token，权限同上面的 `GITHUB_TOKEN` |
| `BOARD_PUBLISH_TOKEN` | 发布到 `gh-pages`。`gh-pages` 只允许仓库管理员更新，所以用管理员的 fine-grained token，只授权本仓库 Contents 读写。不配时用 `BOARD_TOKEN` 发布 |

secret 放在 environment 而不是仓库级：仓库级 secret 对任何分支上的 workflow 都可用，有写权限的人推一个分支就能读到。`main` 上的 workflow 仍取决于合入 `main` 的 PR，需要时可用 CODEOWNERS 要求 `.github/workflows/` 的改动经管理员批准。

本仓库公开，Actions 日志和 Step Summary 任何人可看，fork 的 PR 也能读取默认分支的 Actions 缓存，所以：

- 日志只显示结论行的结果、耗时和增量还是全量，不显示请求次数，因为请求次数能推算仓库数量。失败时只显示不含仓库信息的类别：token 失效、额度用尽、找不到组织、读写 `gh-pages` 的 HTTP 状态码、其他请求的 HTTP 状态码、网络失败；详情由管理员用同一 token 在本机运行 `node scripts/upload.mjs --dry-run --verbose` 查看。
- 拉取缓存用 `BOARD_TOKEN` 加密后存进 Actions 缓存，不上传产物。换 token 后旧缓存解不开，下一轮自动全量拉取一次。

定时运行失败时，GitHub 把通知发给最后修改 `cron` 那一行的人。启用后停掉本机的定时上传，免得重复发布。

上传脚本依赖 Node.js 18 及以上，无第三方依赖；`package.json` 只声明端到端测试用的 Playwright。

## 修改规则或页面

计分规则在 `engine.js` 的 `RULES`。页面有六个：`index.html`（本周）、`ranking.html`、`profile.html`、`hatchery.html`、`pond.html`、`rules.html`，共用 `assets/` 下的设计系统。改动通过 PR 合入 `main` 后，下次运行上传脚本时随数据一起发布。

每周 PR 原始分（含模型系数）与协作原始分分别递减计分，上限取 `RULES.weeklyScoreCaps`，两项互不稀释。上传脚本会按当前规则重算历史各周，因此规则调整也可能改变累计魔力、排名和形态。

## 本地预览与测试

```bash
node scripts/upload.mjs --dry-run   # 生成 dist/board.json
node scripts/serve.mjs              # http://127.0.0.1:8080/
```

`serve.mjs` 依次取 `BOARD_FILE`、`data/board.json`、`dist/board.json` 作为页面数据。

`npm test` 运行 `test:engine` 和 `test:upload`，与 CI 运行的用例相同，无需安装依赖：前者用合成数据验证计分行为，后者让上传脚本对着模拟的 GitHub 运行，比对增量与全量拉取的结果，不访问网络（需要 `git` 生成 commit 历史）。端到端测试用脱敏的 `tests/fixtures/board.json`，不读取组织数据：

```bash
npm ci
npm test
npx playwright install chromium
npm run test:e2e
```

测试数据需要更新时：`node tests/fixtures/anonymize.mjs dist/board.json > tests/fixtures/board.json`。

## CI

CI checks the scoring engine, upload script and page script syntax, runs scoring and upload behavior tests, and runs
the Playwright end-to-end tests against the anonymized fixture, without reading
or publishing organization data. `CI_LINUX_RUNNER` selects the HomeLab executor
only for trusted default-branch runs. Pull requests use hosted runners.
