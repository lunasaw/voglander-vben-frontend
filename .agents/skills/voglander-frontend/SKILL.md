---
name: voglander-frontend
description: 用于 Voglander 前端需求、页面和组件开发、Apifox 快照发布、离线功能回放、独立 QA 与主分支验收。
---

# 前端开发和验收

按[公共协作流程](../contract-collaboration/SKILL.md)确认本次依赖，再从仓库根执行以下步骤。设计或评审用户操作路径时先用[项目交互设计](../voglander-interaction-design/SKILL.md)。管理表单、抽屉和概览另读[设计规范](../../../docs/skills/voglander-management-forms/SKILL.md)。

## 新环境依赖与基线

配合 `$voglander-workflow` 的公共预检，在本仓全新环境中按需补齐以下本仓专属依赖：

- **构建与运行时**：Node.js（优先对齐 `.node-version` 的 `24.16.0`，`engines` 要求 `^22.18.0 || ^24.12.0`）与 `pnpm`（`packageManager` 为 `pnpm@11.16.0`，`>=11.0.0`），首次进入执行 `pnpm install --frozen-lockfile`。
- **按需工具**：需要同步或导出 Apifox 快照时按 `$voglander-workflow` 准备 `apifox-cli@2.2.12` 与鉴权；运行整页或组件功能回放时确认 Playwright Chromium 已安装。
- **离线基线命令**：`pnpm test:offline`、`pnpm test:components:unit` 或按变更选 `pnpm test:pages <PageId>`（不启动后端，默认 `replay=true`、`visual=false`）。

## 契约与开发

1. 将页面、动作、权限、成功及拒绝场景映射到接口和规则 ID。缺少定义或样例时先在 Apifox 修订。沿用已有契约的交互改动直接复用锁定输入。
2. 按[契约发布流程](../../../docs/apifox-contract.md)用 `pnpm apifox:freeze`、`pnpm apifox:import` 从核准导出生成共享快照、锁与在线选择值索引。只在私有目录处理原件。共享契约 PR 与后端使用同名版本分支，两个仓库各自合入同版后再实现。模拟器控制接口独立维护，不混入平台快照。
3. 用 `pnpm dev:offline` 开发，不启动后端。按页面或组件场景绑定固定响应，保留发起方法、路径、查询、请求体、权限、重复调用、错误恢复和写后回读的断言。登录初始化与业务请求分别计数。

## 功能自动化门禁与交付

契约只是输入，**前端交付必须以约定范围内的功能自动化测试（Vitest 单测 + Playwright 隔离浏览器回放）全部通过为准出条件**；`typecheck`、`build`、单测或组件回归通过，均不能替代受影响页面的 Playwright 浏览器功能回放。

### 1. 按变更必补资产与必跑命令

- **新增页面/路由**：按[整页说明](../../../apps/web-antd/tests/e2e/PAGES.md)同步登记 `apps/web-antd/tests/e2e/pages/registry.json`（含 `groups`）、`contract.json`、`scenarios.json`、`flow.mjs`（至少含 `main` 及适用的 `empty`/`error`/`permission`/`validation`/`interaction`/`recovery`）与已审双视口基线；必跑 `pnpm test:offline`、`pnpm test:pages:check --base origin/dev`、`pnpm test:pages <PageId>`。
- **修改已有页面**：复用或补齐对应场景断言；日常迭代和指向 `dev` 的单页 PR 必跑 `pnpm test:offline`、`pnpm test:pages:check --base origin/dev`、`pnpm test:pages <PageId>`（不自动追加无关菜单、目录、依赖页、组件或全站回归）。
- **新增/修改业务组件**：按[组件说明](../../../apps/web-antd/tests/e2e/README.md)同步登记 `apps/web-antd/tests/e2e/component-registry.json`、单测、隔离浏览器场景及已审双视口基线；必跑 `pnpm test:components:unit`、`node apps/web-antd/tests/e2e/components.mjs check --base origin/dev`、`pnpm test:components:changed`，记录未登记项。
- **修复 Bug**：先按相同输入补齐可复现的自动化回归用例（单测、组件或页面场景），修复后保留原断言转常规，禁止删除断言或改标 `defect` 规避失败；已知未修缺陷另用 `pnpm test:pages:bugs <PageId>` / `pnpm test:components:bugs <组件名>` 复验。
- **通用底线**：代码变更必过 `pnpm --filter @vben/web-antd typecheck` 与 `pnpm --filter @vben/web-antd build`；修改导出工具时补跑 `node --test scripts/freeze-apifox.test.mjs`。

### 2. 有效断言底线

- 必须通过真实页面/组件控件交互，并在具名 `step` 内包含业务 UI 断言（数据渲染、状态变化、表单校验、权限显隐/撤权拦截、异常提示与恢复），禁止仅断言 URL 或“页面无报错”。
- 必须校验请求方法、路径、关键参数、调用顺序/次数与写后回读；未消费、多余或未匹配请求直接判定失败。
- 默认覆盖桌面（`1440×900`）与窄屏（`390×844`）双视口的可操作性、焦点、可见性、滚动和点击边界。

### 3. 阻断条件、留证与边界

- **阻断交付**：空选（退出码 2）、漏跑、必验项跳过、存在未登记的新增业务 Vue/路由文件、输入摘要漂移、关键断言缺失、或缺少独立 QA 复跑，一律不得宣告可交付。
- 开发与独立 QA 各自在干净候选（`dirty=false`、同一完整提交 SHA、同版锁定契约）上运行相同范围，核对 `run.json` 中的 `rendering.sha256`、`apifox.sha256`、`inputSha256`（组件为 `contractSha256`/`scenarioSha256`）及应跑/实跑/通过/失败/跳过/未覆盖计数；分别报告桌面与窄屏结论，公开回执只含脱敏摘要。
- **功能回放不做视觉验收。** 默认页面报告 `replay=true`（`visual=evidence`），组件 `visual=false`，截图只供定位。仅用户明确要求时单独运行页面 `--visual` 或组件 `pnpm test:visual`，不得改写基线消除失败。
- **发布分支门禁**：页面 PR 指向 `dev` 时按模板在正文单独写一行 `Page-ID: <PageId>`。获准合入 `main`（兼容 `master`）时运行 `pnpm test:pages:all --workers 2`，核对发布候选的 `Apifox browser regression`、`verify` 与跨仓契约检查全绿，排除已登记的 `deferredPages` 暂缓场景，合入后核对实际提交。
