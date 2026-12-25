---
name: voglander-frontend
description: 用于 Voglander 前端需求、页面和组件开发、Apifox 快照发布、离线功能回放、独立 QA 与主分支验收。
---

# 前端开发和验收

按[公共协作流程](../contract-collaboration/SKILL.md)确认本次依赖，再从仓库根执行以下步骤。管理表单、抽屉和概览另读[设计规范](../../../docs/skills/voglander-management-forms/SKILL.md)。

## 新环境依赖与基线

配合 `$voglander-workflow` 的公共预检，在本仓全新环境中按需补齐以下本仓专属依赖：

- **构建与运行时**：Node.js（优先对齐 `.node-version` 的 `24.16.0`，`engines` 要求 `^22.18.0 || ^24.12.0`）与 `pnpm`（`packageManager` 为 `pnpm@11.16.0`，`>=11.0.0`），首次进入执行 `pnpm install --frozen-lockfile`。
- **按需工具**：需要同步或导出 Apifox 快照时按 `$voglander-workflow` 准备 `apifox-cli@2.2.12` 与鉴权；运行整页或组件功能回放时确认 Playwright Chromium 已安装。
- **离线基线命令**：`pnpm test:offline`、`pnpm test:components:unit` 或按变更选 `pnpm test:pages <PageId>`（不启动后端，默认 `replay=true`、`visual=false`）。

## 契约与开发

1. 将页面、动作、权限、成功及拒绝场景映射到接口和规则 ID。缺少定义或样例时先在 Apifox 修订。沿用已有契约的交互改动直接复用锁定输入。
2. 按[契约发布流程](../../../docs/apifox-contract.md)用 `pnpm apifox:freeze`、`pnpm apifox:import` 从核准导出生成共享快照、锁与在线选择值索引。只在私有目录处理原件。共享契约 PR 与后端使用同名版本分支，两个仓库各自合入同版后再实现。模拟器控制接口独立维护，不混入平台快照。
3. 用 `pnpm dev:offline` 开发，不启动后端。按页面或组件场景绑定固定响应，保留发起方法、路径、查询、请求体、权限、重复调用、错误恢复和写后回读的断言。登录初始化与业务请求分别计数。

## 选测与交付

- 先运行 `pnpm test:offline`。变更导出工具时补跑 `node --test scripts/freeze-apifox.test.mjs`。按[组件说明](../../../apps/web-antd/tests/e2e/README.md)执行 `pnpm test:components:unit` 与 `pnpm test:components:changed`，记录未登记项。组件通过不能代替整页通过。
- 按[整页说明](../../../apps/web-antd/tests/e2e/PAGES.md)选择受影响页面。例如 `pnpm test:pages SystemMenu`。开发与独立 QA 各自在干净候选上执行，核对提交、构建、输入和运行环境，分别报告桌面、窄屏的交互、权限、断言、请求消费和漏跑项。
- **功能回放不做视觉验收。** 默认页面报告为 `replay=true`，组件为 `visual=false`。截图只供定位。保留可操作性、焦点、可见性、滚动和点击边界等功能断言。仅用户明确要求时单独使用页面 `--visual` 或组件 `pnpm test:visual`，不得改写基线消除失败。
- 页面 PR 指向 `dev` 时按模板填写单独的 `Page-ID` 行。获准合入 `main` 时运行 `pnpm test:pages:all --workers 2`，核对发布候选的在线 Apifox 回放、质量与跨仓检查。排除已登记的暂缓场景，公开报告只含脱敏摘要，合入后核对实际提交。
