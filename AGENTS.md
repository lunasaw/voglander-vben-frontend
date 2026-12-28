# Voglander 前端项目指引

## 协作入口

从需求推进到交付或接续已有任务时，用 [`$voglander-workflow`](.agents/skills/voglander-workflow/SKILL.md) 判断当前阶段、待确认项和下一步。单项任务直接按下方入口执行。

接需求、改契约、开发、评审、验收或交接时，先读本仓的[公共协作 Skill](.agents/skills/contract-collaboration/SKILL.md)，再读[本仓专业 Skill](.agents/skills/voglander-frontend/SKILL.md)。即使工具未自动发现 Skill，也按相对路径读取。以当前候选为准，保留本仓兼容约束和必需检查。

- **契约先行。** HTTP 接口与 JSON Mock 先在 Apifox 评审，协议与 SDK 先锁定版本化契约。受影响的提供方和消费方确认版本、场景及 SHA-256 后再独立开发。
- **独立验收。** 使用本仓候选和隔离依赖，开发自验与独立 QA 分别留证。功能回放不做视觉验收，截图只供定位。仅用户明确要求时另做视觉复验。
- **跨仓交接。** 按公共模板逐仓记录完整提交 SHA、输入摘要、兼容范围、实跑与未测项、关联 PR 和回退版本。合并前确认检查通过和自动发布影响。合入、联调、发包、部署分别核对授权。

## 国标 SIP 口令

各环境的业务设置页直接通过 JSON 字段 `password` 提交新 SIP 口令，留空时省略此字段。前后端无需额外的应用层加解密，页面不要求部署密钥。保留 HTTPS、管理员权限和默认遮罩，仅在管理员主动查看时读取口令，不写入日志或浏览器持久化存储。

## 项目约定

- 通用架构、工程和测试约定见 [CLAUDE.md](CLAUDE.md)。
- 设计或评审 `apps/web-antd` 的用户流程、信息架构、复杂配置或多视图联动时，先用 [`$voglander-interaction-design`](.agents/skills/voglander-interaction-design/SKILL.md) 梳理用户任务和操作结果。仅按已定交互实现时沿用原方案。
- 设计、实现、评审或验收 `apps/web-antd` 管理表单、设置面板与只读概览前，先读当前候选工作树的[项目管理表单规范](docs/skills/voglander-management-forms/SKILL.md)。它优先于通用 Playground 示例。用 Vben、Ant Design Vue 和项目主题落实 `apple-design` 的视觉与交互原则。
- 在[交验模板](.github/pull_request_template.md)记录同页参照和必要差异。组件和整页分开报告，各列桌面、窄屏的功能结论。设计评审与新基线审阅单列，均不作为功能回放的通过条件。

## 接口 JSON Mock

- 所有接口 JSON Mock 统一在 Apifox 的 Voglander 项目维护，覆盖页面、组件、共享登录、用户信息、权限、菜单、错误响应和脚本内联样例。新增或修订先更新 Apifox，仓库只保留可追溯的脱敏导出或生成物，禁止手写或修改本地接口样例。
- 在私有交接记录中保存项目、分支、接口、示例或用例 ID 与场景 ID 的对应关系及导出版本。两端各持同版脱敏业务 JSON 的独立副本，按原始字节核对相同的 SHA-256。格式转换另记生成方式和产物摘要。
- 新需求按[契约发布流程](docs/apifox-contract.md)先评审 Apifox 定义和样例。用 `pnpm apifox:freeze`、`pnpm apifox:import` 生成共享快照、锁和云端选择值索引，一并审查提交。两仓各自合入同版契约后再独立实现，业务代码与共享契约分开提 PR。仅改界面交互时复用已有快照。完整导出留在仓库外。
- 前端离线按场景 ID 引用响应，本地维护操作、时序和功能断言。后端隔离外部依赖，调用真实候选接口，核对请求、响应、权限、错误及状态变化。
- 迁移存量样例前保留原输入和失败证据，逐项复核差异，在 Apifox 补齐并回读后再替换。未对齐项标明缺口，仅供历史复现，不能作为协议通过的依据。

## 前端组件回归

- 新增业务组件时一并登记单测、依赖、独立浏览器场景与已复核的桌面、窄屏基线。修改组件先复用已有脚本。修复 Bug 先补相同输入下能复现问题的回归用例。
- 按[组件验收说明](apps/web-antd/tests/e2e/README.md)在原 PR 保存合成契约、结构化交互与脚本。开发运行 `pnpm test:components:unit` 和 `pnpm test:components:changed`，交代未覆盖项。遇到未登记的受影响组件，补齐场景或记录缺口，不能用其他组件通过代替。
- 独立 QA 从干净候选提交按约定 JSON 复跑交互和请求断言，核对提交与输入摘要。报告、Trace、实际截图仅私有保存。出现差异先按同版 JSON 重放并登记，禁止自动覆盖基线、修改预期消除失败或退回现役服务。

## 前端整页回归

- 新增业务页先确定菜单位置，按[页面回归说明](apps/web-antd/tests/e2e/PAGES.md)登记从一级菜单开始的 `groups`、页面、依赖、合成 JSON、交互断言和已审图。每页自动归入一个菜单集合，独立顶级页面显式填写空数组。
- 日常小改动和单页迭代只验目标页。在目标为 `dev` 的页面 PR 正文单独写一行 `Page-ID: SystemDept`，将示例替换为对应页面 ID。开发与独立 QA 各运行一次 `pnpm test:pages <PageId>`，覆盖桌面和窄屏。提交、提 PR 和合入 `dev` 都不自动追加菜单、目录、依赖页、增量、组件或全站回归，也不要求用 `--workers 2` 再跑一轮。
- 仅在获准合入主分支时，合并前对候选版本运行 `pnpm test:pages:all`。前端发布分支为 `main`，兼容 `master`。发布 PR 和每次推送均由 GitHub Actions 在线取数、隔离构建并全量回归。合并前核对当前候选的 `Apifox browser regression` 和 `verify`，合并后核对实际提交。保留 GitHub 必需检查。
- 登记完整性用 `pnpm test:pages:check --base origin/dev` 核对。常规回归按登记表的 `deferredPages` 跳过暂缓页及进入暂缓页的跨页场景。已知缺陷另用 `pnpm test:pages:bugs <PageId>` 复验。
- 独立 QA 用干净候选复跑，核对两份报告的 `rendering.sha256`。在原 PR 交代候选提交、输入摘要、构建和实际渲染环境。页面和组件分别列双视口功能结论和请求消费情况。空选、漏测和已知问题逐项说明，保留原用例和预期。
