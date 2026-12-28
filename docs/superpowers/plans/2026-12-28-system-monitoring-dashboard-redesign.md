# System Monitoring Dashboard Redesign Implementation Plan

**Goal:** 将 `/analytics` 改造成可拖拽、可保存布局的系统监控仪表盘，并保持现有监控接口和失败回退行为。

**Architecture:** 继续使用 `MonitoringDashboard` API 数据。页面组件在本地维护一份经过校验的布局草稿，使用 CSS Grid 和原生 Drag and Drop 做排序，使用 localStorage 保存用户布局。指标卡、趋势快照、数据新鲜度和来源状态作为统一 widget 渲染。

**Tech Stack:** Vue 3 `<script setup>`, TypeScript, Vben icons, Ant Design Vue, Tailwind/CSS, Playwright page replay.

**Spec:** `docs/superpowers/specs/2026-12-28-system-monitoring-dashboard-redesign-design.md`

**状态：** 已完成实现、交互回归和视觉复核。

## Global Constraints

- 不新增后端接口或第三方网格依赖。
- 不展示后端契约没有提供的指标数据。
- 拖拽必须有键盘上移/下移替代操作。
- 布局只保存到浏览器 localStorage。
- 继续保留监控接口失败后的启动分析回退。

## Review Focus

- 无效或旧版本 localStorage 布局不会让页面空白，测试布局归一化回默认项。
- 拖拽排序不会丢失组件或重复组件，测试拖动首卡到另一张卡片前。
- 键盘上移/下移与拖拽结果一致，测试顺序和焦点反馈。
- 组件开关和布局草稿保持合法，至少保留一张可见卡片。
- 390×844 下工具栏和组件选择条不产生页面横向滚动，测试目标页窄屏。

### Task 1: Layout model and dashboard interaction

**Files:**

- Modify: `apps/web-antd/src/views/dashboard/analytics/MonitoringDashboard.vue`
- Modify: `apps/web-antd/src/router/routes/modules/dashboard.ts`

**Interfaces:**

- `WidgetLayout` stores `id`, `visible`, `span`.
- `normalizeLayout(input)` returns a complete layout containing only known widget IDs.
- `moveWidget(id, direction)` and `moveDraggedWidget(sourceId, targetId)` reorder the local draft.
- `saveLayout`, `cancelLayout`, and `resetLayout` update local state and localStorage.

- [x] Add the page assertions for component chooser, save/cancel/reset controls, drag handle, and keyboard move buttons to `flow.mjs`.
- [x] Run the Analytics page scenario once to establish the expected failing assertions.
- [x] Add the `lucide:monitor-dot` route icon. Existing `@vben/icons` Iconify loading supplies the Lucide glyphs, so no icon registry change was needed.
- [x] Replace the static dashboard with the 12-column widget layout and implement the layout state helpers.
- [x] Add metric cards, trend chart, freshness widget, source-health widget, component chooser, toolbar, and fallback state.
- [x] Add native drag/drop handlers and keyboard move buttons with visible focus.
- [x] Add localStorage versioning, normalization, save/cancel/reset behavior, and loading/error states.

### Task 2: Visual and responsive verification

**Files:**

- Modify: `apps/web-antd/tests/e2e/pages/public/Analytics/flow.mjs`
- Modify: `apps/web-antd/tests/e2e/pages/public/Analytics/scenarios.json`

- [x] Add page assertions for native reorder, keyboard reorder, save feedback, and narrow layout.
- [x] Run `pnpm test:offline`.
- [x] Run `pnpm test:pages:check --base github/dev`.
- [x] Run `pnpm test:pages Analytics`.
- [x] Run `apps/web-antd` typecheck and the page-replay production build.
- [x] Run Impeccable changed-file detection and a desktop/narrow visual review against the supplied dashboard reference. All 10 Analytics viewport cases passed visual comparison.
- [x] Run `git diff --check`.

### Task 3: Commit

- [x] Review the final diff for unrelated changes.
- [x] Commit the dashboard redesign on `feat/system-monitoring-fault-closure`.
