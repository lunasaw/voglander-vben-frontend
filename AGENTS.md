# Voglander 前端项目指引

- 通用架构、工程和测试约定见 [CLAUDE.md](CLAUDE.md)。
- 设计、实现、评审或验收 `apps/web-antd` 管理表单、设置面板与只读概览前，先读当前候选工作树的[项目管理表单规范](docs/skills/voglander-management-forms/SKILL.md)。它优先于通用 Playground 示例。用 Vben、Ant Design Vue 和项目主题落实 `apple-design` 的视觉与交互原则。
- 在[交验模板](.github/pull_request_template.md)记录同页参照和必要差异。首次基线与布局调整需人工对照参照实图。组件和整页分开报告，各列桌面、窄屏的交互与视觉结论。

## 接口 JSON Mock

- 所有接口 JSON Mock 统一在 Apifox 的 Voglander 项目维护，覆盖页面、组件、共享登录、用户信息、权限、菜单、错误响应和脚本内联样例。新增或修订先更新 Apifox，仓库只保留可追溯的脱敏导出或生成物，禁止手写或修改本地接口样例。
- 在私有交接记录中保存项目、分支、接口、示例或用例 ID 与场景 ID 的对应关系及导出版本。两端各持同版脱敏业务 JSON 的独立副本，按原始字节核对相同的 SHA-256。格式转换另记生成方式和产物摘要。
- 前端离线按场景 ID 引用响应，本地维护操作、时序和视觉断言。后端隔离外部依赖，调用真实候选接口，核对请求、响应、权限、错误及状态变化。
- 迁移存量样例前保留原输入和失败证据，逐项复核差异，在 Apifox 补齐并回读后再替换。未对齐项标明缺口，仅供历史复现，不能作为协议通过的依据。

## 前端组件回归

- 新增业务组件时一并登记单测、依赖、独立浏览器场景与已复核的桌面、窄屏基线。修改组件先复用已有脚本。修复 Bug 先补相同输入下能复现问题的回归用例。
- 按[组件验收说明](apps/web-antd/tests/e2e/README.md)在原 PR 保存合成契约、结构化交互与脚本。开发运行 `pnpm test:components:unit` 和 `pnpm test:components:changed`，交代未覆盖项。遇到未登记的受影响组件，补齐场景或记录缺口，不能用其他组件通过代替。
- 独立 QA 从干净候选提交按约定 JSON 复跑交互和视觉，核对提交与输入摘要。报告、Trace、实际截图仅私有保存。出现差异先按同版 JSON 重放并登记，禁止自动覆盖基线、修改预期消除失败或退回现役服务。

## 前端整页回归

- 涉及业务入口、权限、路由或跨组件操作时，按[页面回归说明](apps/web-antd/tests/e2e/PAGES.md)登记页面、依赖、合成 JSON、交互断言和已审图。用 `pnpm test:pages:check --base origin/dev` 核对范围，再跑 `pnpm test:pages:changed --base origin/dev`。范围不明跑 `pnpm test:pages:all`，已知缺陷另用 `pnpm test:pages:bugs <PageId>` 复验。
- 独立 QA 用干净候选复跑，核对两份报告的 `rendering.sha256`。在原 PR 交代候选提交、输入摘要、构建和实际渲染环境。页面和组件分别列双视口交互与视觉结论，区分局部比图与完整视口留证。首次建图或调整布局要记录同页对照和人工复核范围。空选、漏测、未审图和已知问题逐项说明，保留原用例和预期。
