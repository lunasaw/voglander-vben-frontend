# Voglander 页面回归

从前端仓库根运行。使用项目的 Node 和 pnpm、已安装的锁文件依赖、本机 Google Chrome。无需安装新包、下载浏览器或启动服务。保留[组件回归入口](README.md)，组件和页面分别出结论。

## 功能回放

`pnpm test:pages SystemDept` 和 `pnpm test:pages:all --workers 2` 默认按交互和接口契约验收。桌面与窄屏各跑一遍。检查场景步骤、业务断言、权限、请求、响应和实际使用的 Apifox 规则。失败、漏跑、顺序错误或意外请求均不能通过。截图只留作定位证据，报告中 `replay` 为 `true`，`visual` 为 `evidence`，不会读取基线作像素比对。

需要单独复核画面时使用 `pnpm test:pages SystemDept --visual` 或 `pnpm test:pages:all --visual --workers 2`。此模式按原基线严格比图。独立的登记检查仍检查文件是否齐全。

## 先确定菜单归属

新增页面时，先确认它在管理员菜单中的位置。在[页面登记表](pages/registry.json)填写从一级菜单到直接父菜单的 `groups`，引用[菜单定义](pages/shared.json)中的 ID。每个业务页面必填，隐藏详情沿用所属菜单。同一子菜单只能有一个父级。页面自动归入一级菜单集合，保留中间层级。例如“媒体管理 / 节点与编排 / 服务节点管理”填写 `["Media", "MediaNodeOperations"]`，归入 `Media`。

独立顶级入口填写 `[]`，以自身页面 ID 为集合 ID。认证入口和兜底页分别归入保留集合 `Auth`、`Fallback`。集合由登记的菜单层级决定，不随当次登录权限变化。`pnpm test:pages:list` 按集合列出完整清单。

## 冻结输入

安装本机 Google Chrome，在前端仓库根目录使用 `package.json` 指定的 Node 和 pnpm。需要启用 pnpm 时可先运行 `corepack enable pnpm`。项目使用 pnpm 工作区的 `catalog:`，请用 pnpm 安装依赖。日常运行无需自行导出数据或配置本机 Mock 路径。

```sh
pnpm install --frozen-lockfile
pnpm test:pages SystemDept
```

页面、组件和离线预览默认使用 [Apifox 前端快照](apifox/contract.json)。[锁文件](apifox/lock.json)记录 Voglander 项目 6629203、分支 6336767、版本、原件和快照各自的 SHA-256。启动时校验锁与快照。校验失败、缺失绑定或方法路径不符时停止回放。`pnpm test:offline` 在本地和 CI 核对快照、已登记绑定及离线路由，无需浏览器。清单、预览选例和构建均可独立运行。

临时验证另一份冻结原件时可显式设置 `VOG_APIFOX_CONTRACT`，建议同时设置其小写 SHA-256 `VOG_APIFOX_SHA256`。路径或摘要错误时直接失败。只设摘要时额外校验仓库快照，仍须通过锁校验。恢复默认输入前清除这两个环境变量。

### 什么时候更新

共享接口定义、字段结构、固定响应、场景绑定或预览路由变更时，按[契约发布流程](../../../../docs/apifox-contract.md)从 Apifox 原生导出和 Mock 清单生成冻结输入。新增业务先发布契约，再分别开发。纯交互和界面改动可复用已发布版本。

审核后用 `pnpm apifox:import` 一次生成 [前端快照](apifox/contract.json)、[锁](apifox/lock.json)、[云端选择值索引](apifox-cloud-index.json)和后端可独立安装的发布包。每次检查 `pnpm test:offline` 和受影响的页面。完整原件留在仓库外，禁止手改样例、索引和锁。

### 绑定与报告

页面用 `page:<页面 ID>:<响应 ID>` 选择规则，共享启动用 `bootstrap:<页面 ID>:<场景 ID>:<方法> <浏览器路径>`，组件用 `component:<组件 ID>:<响应 ID>`。显式登录或菜单场景优先。页面路径只剥离一层代理前缀，组件路径直接匹配。旧 `contract.json` 保留请求匹配、时序、二进制和静态资源及历史复现输入。当前运行器从冻结规则取 HTTP 状态、JSON 及携带业务消息的 SSE，禁止直接修改仓库响应。历史响应在 Apifox 有单独分类，回放成功仍须区分历史复现和正式契约。

页面和组件的 `run.json` 记录 `apifox.origin`（`bundled` 或 `external`）、来源版本、原件摘要 `apifox.exportSha256` 和实际读取文件的摘要 `apifox.sha256`。页面 `results[].apifox` 和组件附件 `replay.json` 记录命中的绑定键及 Mock ID。页面的 `inputSha256` 继续用于本地操作和输入变动核对，不能代替导出摘要。

## 管理端契约回归

用含 `fix296`、`fix297`、`fix302` 和对应 `pair` 绑定的冻结导出运行 `pnpm test:pages:management`。沿用页面入口、隔离请求、生产构建与浏览器设置，按桌面和窄屏检查登录拒绝与恢复、角色授权加载、部门父级与横向操作、角色及用户和媒体节点的列表翻页。每项检查精确请求次数与顺序。操作、断言及整屏截图摘要保存在 `.page-reports/management-*/run.json`，同目录的截图仅用于定位问题。仅当用户明确要求独立视觉复验时，才运行 `pnpm test:pages <页面 ID> --visual`。

## GitHub Actions 在线回归

[页面工作流](../../../../.github/workflows/apifox-cloud-page.yml)与原有 [质量检查](../../../../.github/workflows/voglander-quality.yml)分开运行。日常单页 PR 在正文单独写一行，例如 `Page-ID: SystemDept`。只接受一个已登记且未暂缓的页面 ID。说明文字不作为命令执行。

| 入口 | 浏览器范围 |
| --- | --- |
| 同仓库 PR 指向 `dev` | 按正文指定的页面执行。没有标记时跳过浏览器任务，错误或重复标记会报错 |
| 推送到 `dev` | 保留质量检查，不重复回放 |
| PR 指向 `main` 或 `master` | 每个发布候选运行全量，忽略单页标记 |
| 推送到 `main` 或 `master` | 每次推送按该提交运行全量，包含合并结果和直接推送 |
| 手动运行 | 主分支固定全量，其他分支必须填 `page` |

测试从 Apifox 默认服务按所选场景获取固定响应，检查错误选择值、状态码、内容类型、规范化 JSON 或原始事件流。快照与同版脱敏输入不一致时失败。浏览器仅消费本次验证后的临时文件，不调用业务服务。索引绑定原件摘要，仓库快照有独立的锁，运行快照使用单独的 SHA-256。临时文件在任务结束时清理，公开摘要只列范围、结果和计数。

回放按登记表和授权场景自动选取双视口。匿名入口、挂起的连接和重复读取会导致加载的绑定数和实际命中数不同。工作流逐场检查请求、预期响应、交互和绑定消费。漏跑或断言失败时拒绝通过。图片、完整报告和响应不上传。

需要在本地核对在线输入时，从干净的前端仓库根运行以下单页示例。报告核验要求工作树中只有这一次页面运行记录。

```sh
(
  set -eu
  umask 077
  work=$(mktemp -d)
  trap 'rm -f "$work/pages.json" && rmdir "$work"' EXIT
  export VOG_APIFOX_CONTRACT="$work/pages.json"
  VOG_APIFOX_SHA256=$(node apps/web-antd/tests/e2e/apifox-cloud.mjs fetch "$VOG_APIFOX_CONTRACT" SystemDept)
  export VOG_APIFOX_SHA256
  pnpm test:pages SystemDept
  node apps/web-antd/tests/e2e/apifox-cloud-report.mjs SystemDept
)
```

## 一次迭代

日常小改动、单页功能迭代和缺陷修复，开发与独立 QA 在同一候选上各运行一次 `pnpm test:pages <PageId>`，覆盖目标页的桌面和窄屏常规场景。提交、提 PR 和合入 `dev` 都不自动追加菜单、目录、依赖页、增量、组件或全站回归，也不要求用 `--workers 2` 再跑一轮。保留 GitHub 必需检查。

例如修改部门管理时，只运行以下命令。

```sh
pnpm test:pages SystemDept
```

### 主分支合并前

仅在获准合入主分支时，合并前对候选版本运行全量页面回归，覆盖所有未暂缓的常规场景。前端主分支为 `main`，同时兼容前端仓的 `master` 分支。后端仓库的 `master` 独立管理。合并前核对当前候选的 `Apifox browser regression` 与 `verify` 均通过。合并后检查实际提交的运行结果。

```sh
pnpm test:pages:all --workers 2
```

发布回归的在线复跑需要在上面的单页示例中同时去掉取数和报告命令的页面 ID，并将中间的页面命令换为上述全量命令。

### 手动命令速查

以下命令供单独排查或专项验证使用。增量选页可能覆盖整站，使用前先加 `--dry-run` 核对范围。

| 范围 | 命令 |
| --- | --- |
| 页面清单 | `pnpm test:pages:list` |
| 单例双视口 | `pnpm test:pages BusinessSettings --case access-menu` |
| 单页 | `pnpm test:pages BusinessSettings` |
| 一级菜单集合 | `pnpm test:pages --menu System` |
| 原业务域目录 | `pnpm test:pages --module settings` |
| 按变更和依赖选页 | `pnpm test:pages:changed --base origin/dev` |
| 已知缺陷（有登记时） | `pnpm test:pages:bugs`，也可用 `--module settings` 或省略过滤条件 |
| 页面、操作、场景、缺图和摘要 | `pnpm test:pages:list --json` |
| 强制独立构建 | `pnpm test:pages:build` |
| 查看已保存的报告位置 | `pnpm test:pages:report .page-reports/<运行目录>`，默认最近一次 |

### 人员检测与模板版本

从「视觉与地图 → 人员检测」进入 `VisionPipeline`。本页编排和版本迭代分别运行以下两组双视口回放。两组共用冻结的 Apifox 输入，各自生成报告，均可加 `--dry-run` 预览范围。

- `pnpm test:pages VisionPipeline` 覆盖原有任务、授权和原图复核等 6 个业务场景、2 个自动访问检查和下表 5 个编排场景，共 26 项。
- `node apps/web-antd/tests/e2e/vision-template-versions.mjs` 独立检查原表单的草稿、隔离试运行、发布冲突和历史版授权等 10 个场景，共 20 项。可用 `--case version-upgrade` 单独检查升级。

| 场景 | 入口和关键结果 |
| --- | --- |
| `canvas` | 管理员从「LiteFlow 插件编排」查看原版只读图，收起后继续编辑草稿。拖动、重连、保存并重开，校验试跑后发布，对照两版只读图和复制结果，原任务仍指向原版 |
| `canvasRecovery` | 从「模板版本」进入编辑，断链可暂存，读取中断只重读，冲突保留本地修改直至主动恢复，撤权后清屏 |
| `orchestrate` | 在「多通道编排」切换模板，双路预览后分别恢复启动和标签写入，已受理任务不重复创建，已有标签不覆盖 |
| `organize` | 在「分组与标签」校验输入、精确筛选、修改和清空，逐次检查请求及回读，区分未分组与不限制分组 |
| `organizeReview` | 复核人员只读筛选同一终态任务，查看事件原图后返回，不能编辑或启动任务 |

审图时在相同主题和视口（1440×900、390×844）下，从同页分别打开添加授权、单路预览、普通任务、原图复核和原模板表单，对照标签编辑、多路预览、整理列表、复核证据和画布。检查焦点、底栏、长标识换行和横向溢出，画布可在内部滚动。默认回放只留截图证据。首次收录或更新基线前先逐张审阅，保留未变化的旧基线。

### 暂缓与恢复

管理员顶级「插件管理」已恢复单页回放，入口为 `/synthetic-vision/plugins`，使用 `pnpm test:pages VisionPlugins`。从[空白创建任务](../../../../docs/vision-plugin-flows.md)开始，覆盖任务与插件反查、执行与调用、共享实例控制、版本和固定演练。

[登记表](pages/registry.json)顶层 `deferredPages` 以页面 ID 为键，值为非空原因。常规回归统一跳过暂缓页，包括自动生成的菜单和权限场景。跨页场景在 `extraPages` 声明目标页，其中任一页暂缓时只跳过该场景。当前暂缓 `SyntheticFaceRoute`、`TianyanWorkbench`、`VisionOffline`、`VisionOnline` 和 `VisionTasks`，具体范围及原因以登记表为准。业务规则确认后，移除相应键并用 `--dry-run` 核对恢复范围。原用例、基线和完整性校验始终保留。缺陷复现命令单独处理。

清单与报告按 `menuId` 和 `menuPath` 给出页面归属。`menuSuites` 在清单中统计已登记页面和场景，在报告中只统计本次计划执行的页面和场景。预览、报告中的 `deferredCases` 和 HTML 单列暂缓原因，暂缓场景不计入计划或通过数。过滤后无任务时退出码为 2。

常规与缺陷单页都可追加 `--case <caseId>` 复跑指定案例，保留两个视口。浏览器回放默认串行。资源充足时可追加 `--workers 2`，在同一浏览器中并行使用两个隔离上下文，报告仍按登记顺序记录。Chrome 启动和首个离线比图页预热各限时 30 秒。启动阶段失败时记录原因，关闭实例后最多重启一次。业务回放从不自动重试。浏览器断开后停止分配新例并保留未执行清单。关闭实例最多等待 60 秒，超时标为未完成。

先更新前端仓库目标引用。`--base` 使用与当前前端候选有共同历史的本地引用或 SHA。增量默认使用 `origin/dev`。无法解析引用、跨仓无共同祖先或浅克隆缺少历史时直接失败。先在前端仓获取目标分支，浅克隆可用 `git fetch --unshallow origin` 补齐历史。

增量模式按共同祖先核对已提交及工作区差异，包含暂存、未跟踪、删除、改名前后路径。登记的视图及依赖、页面夹具、域内共享辅助和使用该页的关联场景按并集选页。脚本从 Vue 和 TypeScript 入口追踪相对路径、`#/` 别名、静态懒加载和重导出，合并所有直接和间接调用页。无法静态确定导入目标的页面在视图变更时一并复跑。清单 `test:pages:list --json` 和报告 `run.json` 中，页面的 `dependencies` 按原顺序列出入口文件和场景登记的依赖。顶层 `trackedDependencies` 按页面 ID 列出自动追踪的额外依赖。增量选择使用两者的并集。共享登录、路由、主题、影响未知的变更全跑。所有浏览器命令都可加 `--dry-run` 先看范围。无变化或无对应场景时退出码 2，空选、漏跑、应验项跳过和失败均不能签收。基线文件缺失由独立的登记检查报告，不做功能回放的像素判定。单页或模块通过仅覆盖所选范围。

首次运行使用 web-antd 的生产构建生成独立产物，保留日常部署的 dist。只复用本工作树中有记录且内容一致的构建。核对提交、实际源码改动、Node 与构建环境摘要和产物文件树 SHA-256，运行结束复查。使用干净、无本地环境覆盖的副本。独立 QA 先用 `test:pages:build` 重新构建。构建损坏、来源变化或回放时工作树改变，重新核对后再跑。请勿挂载未核实的预编译产物或现役站点。

## 逐页登记与防漏

[来源快照](page-routes.json)记录内置管理员菜单和后端动态路由。初始范围有 21 个菜单业务入口、9 个动态业务入口，其中 2 个隐藏详情。核心路由取自 [core.ts](../../src/router/routes/core.ts)，另含 5 个认证入口和 404。403 归入权限场景。禁用项、外链、重定向、别名、开发占位和由 NotFound/about-menu 覆盖的 `/about` 别名 单列。后端新增菜单或动态路由时同步核实并更新快照。离线清单无法发现未同步的远端配置。

`test:pages:check --base` 和增量回放核对相对基准新增的 `src/views/**/*.vue` 与 `src/router/routes/modules/**/*.ts`。已登记依赖、可从登记页追溯的 Vue 子组件和组件清单中的源文件可明确归属。路由模块显式导入的视图优先按页面核对。新增页面需同步来源和登记表。开发占位、重定向等例外在来源快照的 `excluded` 用精确的应用相对文件路径和具体理由记录。代码分析限于静态可识别的导入，拼接路由和后端配置仍需人工核对。

路由增量按路径和视图成对核对。新入口复用旧视图时也要登记实际入口。后端权限别名可在 `page-routes.json` 的 `excluded` 写明实际归属，如 `"/image/collections": "兼容权限别名，从 /image/collection 验证"`。无法静态解析时，按提示复核整个模块，在同一位置用 `src/router/routes/modules/<文件名>.ts` 和具体原因说明。保持后端菜单快照、页面登记和预期路径一致。

保留原常规用例和截图，不得改成 `defect` 规避失败。新缺陷另起 ID。确有退役或改名时，在 `excluded` 明确旧路由、`cases/<PageId>/<caseId>` 或 `cases/<PageId>/<caseId>/<截图名>` 及原因，交由审查人核对。自动生成的菜单访问和撤权检查同样受保护。例如菜单转隐藏详情时，需在 `excluded` 中用 `cases/NationalDeviceMap/access-menu` 记录实际变更原因，并保留直达权限校验。CI 获取完整历史，PR 对照前端目标提交，推送对照前一次提交。新分支首次推送及本地未传基准的 `test:pages:check` 仅核对当前清单。

1. 先[确定菜单归属](#先确定菜单归属)，在[页面登记表](pages/registry.json)登记业务页的 `groups`、唯一的 `id`、`domain`、`path`、`title`、相对应用根的 `view`、`hidden` 和 `kind`。页面目录为 `pages/<domain>/<PageId>/`。
2. 按[接口 JSON Mock 规则](../../../../AGENTS.md#接口-json-mock)从 Apifox 的脱敏导出生成 `contract.json`，保存 `version: 1` 和按响应 ID 索引的 `responses`。每条声明大写方法、精确路径、状态与真实响应封套。查询用 `query`，请求体用 `request` 验证递归子集或用 `exactRequest` 全等验证。要点包括参数、调用次数和写入顺序，必要时在脚本核对 `calls`。以 `after` 指定必须已返回的前序响应。挂起写入期间禁止读取尚未确认的新值，轮询可继续使用已明确声明可重复的旧值。轮询读取才可声明 `repeat: true`。持有响应时用 `hold: true` 配合 `await release(id)`，持续连接用 `hold: "stream"`。未消费、多余或未匹配请求都失败。
3. 用 `scenarios.json` 声明同页 `id`、可选 `dependencies` 和 `notes`、非空 `cases`。每例写 `id`、`title`、`kind`、按消耗顺序排列的响应 ID 数组 `responses`、`steps` 和有序 `snapshots`。无业务请求时用空数组。静态替身沿用[共享合成输入](pages/shared.json)。登录、角色、授权码和菜单按 Apifox 场景 ID 选择，禁止在共享配置或脚本中自行改写接口返回值。按需指定入口和合成参数。隐藏详情必须填具体 `entry`，另从父页验证跳转。每页至少有一个 `main`，按适用性增加 `empty`、`error`、`permission`、`validation`、`interaction`、`recovery`、`detail`。已知问题独立登记 `defect`。普通业务页自动增加菜单入口检查，业务页都增加撤销菜单后直达检查。
4. 在 `flow.mjs` 导出异步 `run({page, expect, scenario, step, capture, calls, release, defect})`。用真实页面控件操作。`steps` 中每个名称非空且唯一，调用 `await step(name, fn)` 的名称与顺序必须逐项相同。每例至少在具名步骤内成功执行一条业务断言。所有异步断言都要等待完成。步骤外断言、主动捕获错误的断言同样核对状态，任何拒绝或未完成断言都会失败。核对独有元素、数据、权限、提交结果及异常恢复，避免只看 URL。用 `await capture(name)` 留视口图，或用 `await capture(name, locator)` 留业务区和关联视口图。所有例都执行 1440×900 与 390×844。请求和页面异常在结束时核对。登录、静态文件和外部资源由[隔离运行器](pages/runtime.mjs)统一处理，禁止添加真实凭证、访问远端或修改 DOM 掩盖异常。
5. 运行单页并按下节复核基线。提交审阅后的正常截图、流程、输入和登记变更。CI 检查路由集合、来源文件、重复键、输入引用、双视口基线、孤图与执行器测试。签收须有独立浏览器实测结果。

## 请求与离线边界

- 固定轮询在 GET 响应声明 `"repeat": true, "pollIntervalMs": 10000`，间隔为正安全整数，响应不可挂起。每个选择器在场景中登记一次必需请求，同地址的列表与抽屉分别用 `nodes`、`drawerNodes`。首次请求完成后，额外轮询须沿用首次查询和请求体，第 n 次相对首次请求至少经过 n 个间隔。报告按 ID 分别核对非递减的 `pollElapsedMs`，仅额外轮询记录耗时。专门验证自动刷新的场景在 `scenarios.json` 增加 `"requirePoll": "nodes"`，例如 `MediaList/node-refresh`。此时至少需要一次该 ID 的合规额外轮询，首次查询和其他选择器的轮询都不能替代。手工刷新页面保持单次请求约束。
- 验证筛选重置时，在场景中写 `"responses": ["list", "filtered", "list"]` 和 `"resetTo": "list"`。指定 ID 必须出现两次。重置后的查询、请求体和节点标识都需恢复到首个请求的值。
- 事件流使用 `shared.json` 的 `events` 路径和 `eventTopics` 页面白名单，如 `"DeviceList": ["device", "device,session,alarm"]`。组合按完整字符串匹配。请求只允许主题和合成令牌，令牌用 `fixture.` 或 `synthetic.` 前缀。撤权场景禁用订阅。显式响应结束后的重连必须沿用原主题与令牌。报告的 `subscriptions` 仅存获准的路径、主题、重连标识。
- 默认禁用原生 WebRTC。仅需暂存接收端提议时声明 `"webrtc": "offer-only"`，配合挂起的合成响应。此模式不协商对端连接，不验证真实媒体传输。
- 默认以共享 JSON 的 `now` 为起点推进浏览器时钟。复验异步校验或布局时序时，已登记的缺陷和带 `resolvedDefect` 的复验场景可声明 `"timers": "native"`。此时只让 `Date` 从合成时间起点随浏览器实际经过的时间递增。保留 Chrome 的原生定时器、动画帧和高精度时钟。
- 跟踪权限页面的布局时序时，`kind: permission` 常规场景可同时登记 `"timers": "native"` 和 `timingIssue`。后者必须是完整的 Voglander Issue 链接，不能与已知缺陷或 `resolvedDefect` 同用。`pnpm test:pages SystemUser --case no-edit` 和 `pnpm test:pages MediaNode --case no-edit` 通过[公共表格检查](page-grid.mjs)核对首屏未滚动时的表格、分页及撤权状态，收起并重新展开筛选后再次核对。两项通过后仍需独立跟踪 [#268](https://github.com/lunasaw/voglander/issues/268) 和 [#269](https://github.com/lunasaw/voglander/issues/269)。
- 两个级联页的 `read-only` 场景在拒绝操作前核对首屏未滚动，页码完整可见。权限提示截图后立即复查分页位置。外框以浏览器像素高度和底界核对，分页控件按原始矩形判断，任何整像素滚动都报错。继续跟踪级联通道 [#270](https://github.com/lunasaw/voglander/issues/270) 和上级平台 [#272](https://github.com/lunasaw/voglander/issues/272)。
- `ImageCollection/paging` 在筛选字段、字体和页面入场动画就绪后点击下一页，保留浏览器自动横滚、页码在屏及宽度断言，追踪 [#244](https://github.com/lunasaw/voglander/issues/244)。
- `DeviceList` 与 `DeviceChannelList` 的 `pager-edge` 复验 [#271](https://github.com/lunasaw/voglander/issues/271)。沿用只读账户与初始请求，在滚动前保存完整首屏，以初始页码下沿是否超出白卡父容器作为缺陷判断。截图后收起和恢复筛选，分别记录位置并核对只读权限及请求次数。
- 用 `pnpm test:pages MediaStreamProxy --case save` 复验常规纠错，等待必填提示完成入场，再次确认前保持零写入。用 `pnpm test:pages MediaStreamProxy --case quick-correct` 在提交校验重新报错时立即粘贴。核对首次确认次数、再次确认前的写入次数、实际地址及列表读回。两者共用合成数据，分别报告。

## 视觉与缺陷

报告逐图写明 `scope` 和 `viewportCompared`。完整视口截图标为 `viewport`，指定控件标为 `locator`。常规局部截图在浏览器自动滚动后立即检查控件的可见性和边界。控件须有正面积，全部位于当前视口内，右缘和下缘向上取整后也不能越界。缺陷场景保留越界证据。局部截图只对照控件区域，同时保存的完整视口供人工查阅。`access-menu` 的入口图记录点击前的菜单链接，点击后的地址和正文断言验证导航。用户另行要求视觉复验时，才对照该页主流程与操作态实图。

仅在指定 `--visual` 时比较画面。浏览器比较只读 `snapshots/<caseId>-<name>-<width>x<height>.png`。按像素比较，差异图用红色标记变化。缺图先留实图，命令返回失败。首次建基线或布局改变时，按[管理表单规范](../../../../docs/skills/voglander-management-forms/SKILL.md)从真实入口在相同视口和主题下并排看图。记录参照面板、状态、差异理由和复核人。业务设置由分类入口比较 SIP、ONVIF 与 Python 插件管理，抽屉参照高德路线。检查标题、状态、说明、长值换行、焦点、底部操作和遮挡。仅在交互、网络与人工对照均确认后逐张收录正常态或设计内可控错误态。禁止批量更新、修改预期或把异常画面存为基线。

缺陷场景在 JSON 保留正确 `expected` 和历史异常 `observed`，列出完整 `issue` 链接、具名 `step`、`checkpoint`、断言对象和条件 `subject`、故障视口宽度数组 `widths`、复验条件 `recheck`。先确认目标元素、采集截图，在最后一个具名步骤调用 `await defect(id, actual, expected)`。只传脱敏标量。在同一步中可用 `measure(name, value)` 记录几何值或布尔条件，用于复核越界等问题。两种视口都运行，不采纳任何通过图。仅在所有其他检查通过并精确命中登记差异时记 `reproduced`，正常对照屏记 `control`。无法量化的差异用 `manual: true` 标记人工复核。超时、提前失败、漏消费或其他异常不算复现。意外恢复与待复核均返回非零。原缺陷复现只表示复现成功。修复后先保留原输入与断言复验，经人工复核再转回常规并在独立工作树重跑。

### 保留缺陷与复核变更

`test:pages:check --base origin/dev` 和增量回放会保留缺陷页与场景 ID、步骤、截图名、原检查点及预期。使用同名响应修改数据、改角色、授权、页面参数或相关菜单时，检查会列出该例变更前后的摘要。只核对引用的响应。无关响应可独立迭代。

确需迁移时先用原输入复现并核对差异。经复核后在场景的 `inputReviews` 数组末尾追加一项。将 `before` 和 `after` 分别填为命令输出的两个完整 SHA-256，`reason` 写清变更及仍能复现的依据，`review` 填同项目 Issue 评论或 PR 审查的永久链接，保留锚点 `#issuecomment-…` 或 `#pullrequestreview-…`。保留既有记录。审查人核实链接对应本次输入。

修复后保持原 ID 和检查步骤，更新为常规类型，在脚本中断言原预期。移除仅用于缺陷模式的字段，添加 `resolvedDefect` 并补齐双视口正常基线。以下为格式示例，实际需沿用原 Issue、检查点、对象、预期和复验证据。

```json
{
  "resolvedDefect": {
    "issue": "https://github.com/lunasaw/voglander/issues/222",
    "checkpoint": "inside",
    "subject": "图标在视口内",
    "expected": true,
    "evidence": "两种视口以原筛选条件复验，工具栏图标完整可见"
  }
}
```

## 独立验收

开发与 QA 使用同一候选和 JSON，分别运行相同范围。先核对两份 `run.json` 的 `rendering.sha256`。摘要不同，先对齐实际 Chrome、Playwright、Node 版本、系统架构和渲染参数再复验。CI 核对页面配置、基线文件登记和运行器。功能回放不做视觉验收。

`rendering.version` 来自运行中的 Chrome，`playwrightVersion` 取自 `@playwright/test` 使用的包。参数仅记录 11 个固定渲染选项，保留启动顺序。复算时去掉 `rendering.sha256`，将其余属性按键排序，按紧凑 JSON 序列化 `[键, 值]` 数组后计算 SHA-256。

私有目录 `.page-reports/<运行目录>/` 保存 `run.json`、可直接打开的 `index.html`、候选图、全视口证据、差异及缺陷实图。展开「步骤与断言」可复制该场景的双视口复跑命令，缺陷自动使用 `test:pages:bugs`。已知缺陷和未选页面单列。失败时核对当前步骤、匹配器状态、未到达步骤与截图、脱敏原因和请求路径模板。保留此前已命名且确认安全的图。任意失败瞬间可能存在敏感输入，不额外拍摄未审查的失败画面。核对完整提交、`dirty=false`、构建、浏览器环境、`inputSha256`、应跑清单、每个视口的步骤、请求消费和交互结论。输入摘要覆盖 `pages/` 下的登记表、共享输入及所有页面的契约和场景。每个文件对原始字节计算 SHA-256，再对按相对路径排序的 `[路径, 摘要]` 数组执行紧凑 `JSON.stringify` 和 SHA-256。开发和 QA 需独立核对同一摘要。缺失必验项暂停对应签收，公开回执只写脱敏摘要。

### 会话交叠

设置与页面回归相同的 Apifox 快照后，在仓库根目录运行 `node apps/web-antd/tests/e2e/auth-session.mjs`。使用两个不同的登录规则，分别验证正常刷新、刷新被撤销，以及刷新与退出挂起时的重新登录。核对各请求凭据归属、菜单重新加载次数及旧响应返回后的工作台。两个视口都执行，日志仅记录路径和结果。
