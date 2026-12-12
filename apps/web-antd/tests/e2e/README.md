# Voglander 组件独立回归

从前端仓库根运行。使用项目指定的 Node、pnpm 和 `pnpm install --frozen-lockfile`。浏览器使用本机 Google Chrome，也可通过 `COMPONENT_CHROME_PATH` 指定绝对路径。基线在 macOS 上生成，复验时保持 Chrome、系统字体和渲染环境一致。无需真实账号、设备或后端。

## 一次迭代怎么跑

```sh
pnpm test:components:list
pnpm test:components:list --json
pnpm test:components:changed --dry-run --base origin/dev
pnpm test:components:unit
pnpm test:components:changed
pnpm test:report
```

先更新本地目标分支引用。增量模式将候选和工作区与 `origin/dev` 的共同祖先比较，包含已暂存、未暂存、未跟踪、删除及改名前后的路径。可用 `--base <ref>` 固定其他基准。源码、单测、依赖和组件专属测试目录按清单取并集。未知路径或框架变更会选中全部已登记组件，并列出未映射文件。清单之外的 Vue 文件仍缺少独立验收。退出码 2 表示没有变化可测，或已选用例通过但改动含未登记的 Vue 文件。错误基准、参数、输入、漏跑和测试失败均非零。`--dry-run` 只预览选择。

| 目的 | 命令 |
| --- | --- |
| 单组件回归 | `pnpm test:components AmapPanel` |
| 业务设置模块 | `pnpm test:components --module business-settings` |
| 设备控件模块 | `pnpm test:frontend-ui --module device` |
| 所有已登记组件 | `pnpm test:components:all` 或 `pnpm test:frontend-ui` |
| 视觉复验，沿真实交互进入截图状态 | `pnpm test:visual PtzControl`，省略名称时全选 |
| 仅跑开发单测 | `pnpm test:components:unit DeviceCommandPanel`，可换模块或省略过滤条件 |
| 打开指定报告 | `pnpm test:report .component-reports/<运行目录>`，默认最近一次 |

独立 QA 按 Issue 约定的范围在干净副本验证。检查 `.component-reports/<运行目录>/run.json` 的完整提交、`dirty=false`、组件、场景、视口、未覆盖文件和状态。每个组件的 `scenarioSha256` 为 UI 输入摘要，`contractSha256` 为公共契约原始字节的 SHA-256，纯事件组件为 null。保留同一目录的 `results.json`、`html/`、`artifacts/` 中的断言、截图、失败差异与 Trace。公开回执仅写脱敏摘要。运行间互不覆盖。

## 从历史资产补齐场景

`list --json` 动态列出 Vue 文件、单测、未登记文件、直接相对导入对应的 `unitHints` 和历史脚本 `legacy`。直接引用仅用于定位旧测试，可能遗漏中间 helper、别名和动态导入。历史脚本按文件名与环境变量标出可能依赖服务的风险，其他未核实脚本也禁止自动执行。旧的 `plugin-events-component-browser.mjs` 使用本机回环服务，单独保留。清单和历史脚本计数不代表验收通过率。

| 模块 | 已接入 | 复用示例 |
| --- | --- | --- |
| business-settings | AmapPanel | [高德路线](components/AmapPanel/scenarios.json)的顺序回放、校验、授权和异常恢复 |
| business-settings | OnvifNetworkSettings、PythonPluginManagementSwitch | [网络配置](components/OnvifNetworkSettings/scenarios.json)和[插件开关](components/PythonPluginManagementSwitch/scenarios.json) |
| device | PtzControl、DeviceCommandPanel | [云台](components/PtzControl/scenarios.json)和[设备命令](components/DeviceCommandPanel/scenarios.json)的事件、禁用及选择操作 |

## 新增组件或修复缺陷

1. 在 [component-registry.json](component-registry.json) 登记唯一 `id`、`module`、`source`、`unit`、`dependencies` 和布尔 `contract`。源码路径相对 `apps/web-antd`。共享文件列到每一个使用方。保留原单测，新增业务组件补单测，Bug 修复先用相同输入重现。
2. 在 [components](components/) 的隔离入口挂载真实组件及控件，使用合成输入。按组件名建目录，涉及 API 时保存同版 `contract.json`，在 `scenarios.json` 声明 `"contract": "contract.json"` 并以有序 `responses` 引用契约场景 ID。禁用对外网络，未匹配、重复和未消费请求均须失败。仅发事件的控件不填写契约或响应队列。
3. 为每个场景登记稳定 `id`、`props`、`steps`，至少一条业务断言和一项独立命名的 `snapshot`。用 `viewports` 声明桌面和窄屏。ID 和截图名仅用英文字母、数字、下划线和连字符。按适用性补充加载、空态、权限、失败、重试、键盘、焦点、取消、防重复和成功刷新。扩展动作时同步维护输入校验和浏览器执行器。
4. 运行单组件。首次缺少基线时先检查实际截图与设计及布局要求，确认后按 `snapshots/<name>-<width>x<height>.png` 提交。普通执行禁止写基线。设计调整需复核前后差异再替换。错误按同一场景登记 Bug，保留复现输入和复验条件。
5. 将脚本、场景及已确认的基线随原 PR 提交。CI 运行清单、场景、快照存在性和执行器检查，核对新增业务 Vue 文件的登记。独立验收仍需实际浏览器报告。可在仓库根复跑静态检查。

```sh
node --test apps/web-antd/tests/e2e/component-suite.test.mjs apps/web-antd/tests/e2e/components/replay.test.mjs
node apps/web-antd/tests/e2e/components.mjs check --base origin/dev
```

## 缺陷复验与长期回归

已修复的场景随常规命令执行。

- [路线配置抽屉标题排版](https://github.com/lunasaw/voglander/issues/216)通过 `pnpm test:components AmapPanel` 复验。`drawer-description` 使用 `below` 断言说明位于标题下方，`validation` 与 `save` 同时覆盖校验失败和保存失败时的布局。
- [插件管理权限与冲突提示](https://github.com/lunasaw/voglander/issues/217)通过 `pnpm test:components PythonPluginManagementSwitch` 复验。`denied` 与 `conflict` 检查 403、409 提示、写入入口和重新读取后的状态。

后续登记未修复问题时，在组件目录保存 `known-defects.json`。沿用场景文件的契约、视口和用例结构，在顶层增加 `issue` 字段，填写后端 Issue 完整链接。常规命令在控制台和 `run.json` 的 `knownDefects` 列出未执行项，标记为 `not-run`。

使用 `pnpm test:components:bugs <组件名>` 单独执行已登记的缺陷。该命令保留截图与失败 Trace，不将异常画面写入基线。若组件未登记缺陷，命令将提示无可执行场景。若某项属于本轮必验范围，复验仍失败时不能签收。修复后按原期望复验，复核截图后把用例移入常规场景并移除对应缺陷记录。

测试使用一份 Vite 构建、逐用例隔离的浏览器上下文与合成域名。真实 Vue 组件、Ant 控件、Vben 抽屉及请求拦截器在浏览器内执行，登录状态与远端服务被隔离。每项结果的 `rendering` 注释记录浏览器与系统信息。用 `hold` 指定暂不返回的响应 ID，待加载态或保存锁定断言完成后用 `release` 显式释放。初次缺失基线时，从该次 `artifacts` 中逐一复核同名 PNG，禁止批量接受未核实的差异。
