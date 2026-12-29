# Voglander 系统级监控仪表盘前端实施方案

日期：2026-12-28
状态：设计方案已写入，等待共享 Apifox 契约冻结后实施
适用仓库：`vue-vben-admin/apps/web-antd`
后端设计：`voglander/docs/superpowers/specs/2026-12-28-system-monitoring-fault-closure-design.md`
契约草案：`voglander/docs/contracts/monitoring-fault-closure/v1/README.md`

> 本文描述前端信息架构、组件边界、交互、状态处理、回归登记和契约消费方式。新增接口必须先经过 Apifox 评审并安装同版共享快照，本文示例不能替代正式契约或本地 Mock。

## 1. 交付目标

把当前 `/analytics` 的启动探针包装页重构为系统级监控与故障处理仪表盘，支持：

```text
监控发现问题
→ 查看异常上下文
→ 匹配历史复盘
→ 查看修复建议
→ 人工确认执行
→ 验证恢复
→ 保存处理结果
```

保留：

- 动态菜单和权限路由。
- 路径 `/analytics`。
- 路由名 `Analytics`。
- 现有 Vben、Ant Design Vue、ECharts 和主题变量。
- 设备、事件、告警、媒体节点和任务中心的既有入口。

## 2. 当前页面基线

- `src/views/dashboard/analytics/index.vue` 当前只渲染 `StartupAnalysis`。
- `src/views/system/startup-samples/index.vue` 负责基础服务探针和启动样例历史。
- Page-ID 为 `Analytics`。
- 页面契约和场景位于 `tests/e2e/pages/public/Analytics/`。
- 旧的分析图表文件含演示数据，不得直接用于生产监控。

运行时菜单由后端控制，静态路由模块提供组件映射。页面标题可以从“分析页”调整为“系统监控”，但菜单代码和 URL 先保持不变。

## 3. 页面信息架构

### 3.1 顶部控制区

- 页面标题和当前监控范围。
- 统一时间范围。
- 设备、通道、节点和服务筛选。
- 异常严重级别筛选。
- 手动刷新。
- 自动刷新开关。
- 最近一次数据更新时间。
- 数据延迟和完整性状态。

### 3.2 系统健康摘要

展示：

- 系统整体健康状态。
- 当前异常数量。
- 严重告警数量。
- 受影响资源数量。
- 数据源健康数量。
- 数据是否 `FRESH`、`PARTIAL`、`STALE`、`UNKNOWN` 或 `UNAVAILABLE`。

摘要数值必须来自聚合接口。页面不根据空列表自行推导为零。

### 3.3 核心运行状态

采用高密度状态卡和紧凑表格，包含：

- 设备在线率。
- 通道在线率。
- SIP/GB28181 注册状态。
- 当前媒体会话和活跃流。
- ZLM 节点健康。
- 服务心跳。
- 可用的资源使用情况。

卡片点击后继承当前时间范围、资源筛选和状态筛选进入明细。

### 3.4 趋势和异常

使用已有 ECharts 插件，优先复用折线、堆叠柱状和时间线组件模式。

展示：

- 在线率趋势。
- 媒体会话趋势。
- 告警趋势。
- 异常类型分布。
- 节点状态变化。
- 指标异常时间线。

实时图表必须提供当前值、暂停更新、键盘可访问的表格或摘要和异常文字标注。

### 3.5 告警和故障列表

列表字段包括：

- 标题。
- 类型。
- 严重级别。
- 发生时间。
- 持续时间。
- 影响资源。
- 当前处理状态。
- 数据新鲜度。

点击一条记录后打开故障详情抽屉或详情视图。筛选隐藏当前对象时明确提示，不静默更换选择。

### 3.6 故障详情

详情分组：

1. 异常摘要。
2. 影响范围。
3. 指标和阈值。
4. 关联告警、事件和状态变化。
5. 日志和 trace 引用。
6. 当前处理状态。
7. 最近处理记录。
8. 历史复盘匹配。
9. 修复建议。
10. 修复执行。
11. 恢复验证。

## 4. 建议文件边界

### 4.1 API 和类型

```text
apps/web-antd/src/api/monitoring.ts
apps/web-antd/src/types/monitoring.ts
```

`monitoring.ts` 只封装正式契约接口，禁止在 API 层拼接业务推断字段。

### 4.2 页面组件

```text
apps/web-antd/src/views/dashboard/analytics/index.vue
apps/web-antd/src/views/dashboard/analytics/modules/MonitoringToolbar.vue
apps/web-antd/src/views/dashboard/analytics/modules/HealthSummary.vue
apps/web-antd/src/views/dashboard/analytics/modules/RuntimeOverview.vue
apps/web-antd/src/views/dashboard/analytics/modules/TrendPanels.vue
apps/web-antd/src/views/dashboard/analytics/modules/AlertFeed.vue
apps/web-antd/src/views/dashboard/analytics/modules/FaultDetailDrawer.vue
apps/web-antd/src/views/dashboard/analytics/modules/ReviewMatchList.vue
apps/web-antd/src/views/dashboard/analytics/modules/RemediationPanel.vue
apps/web-antd/src/views/dashboard/analytics/modules/VerificationPanel.vue
```

组件职责以展示、筛选和用户操作为主。状态转换、权限、幂等和审计事实由后端负责。

### 4.3 组合式逻辑

```text
apps/web-antd/src/views/dashboard/analytics/composables/useMonitoringDashboard.ts
apps/web-antd/src/views/dashboard/analytics/composables/useFaultEvent.ts
apps/web-antd/src/views/dashboard/analytics/composables/useMonitoringRefresh.ts
```

组合式逻辑负责：

- 统一时间范围。
- 自动刷新和手动刷新。
- 请求代次。
- 当前故障选择。
- 异常状态归一。
- 取消过期请求。
- 失败后的重试。

## 5. 交互规则

### 5.1 刷新和数据新鲜度

- 摘要建议每 15 秒刷新。
- 趋势建议每 30 秒刷新。
- SSE 只作为刷新提示，不能替代聚合快照。
- 手动刷新显示请求状态和最后成功时间。
- 数据源延迟时保留旧值并显示旧值时间，不伪装为当前值。
- 数据源不可用时显示 `UNKNOWN` 或 `UNAVAILABLE`，不显示零。

### 5.2 当前选择和旧请求

- 当前故障由 `faultEventId` 唯一标识。
- 切换故障后，旧详情响应不得覆盖当前抽屉。
- 改变筛选后，旧趋势响应不得覆盖新筛选。
- 关闭详情后，迟到响应不能重新打开抽屉。
- 详情失败时保留故障 ID、筛选条件和重试入口。

### 5.3 历史复盘

历史复盘卡片必须同时展示：

- 命中的字段。
- 匹配强度。
- 版本风险。
- 环境风险。
- 现象差异。
- 数据来源差异。

文案区分“当前环境检测到的事实”和“历史复盘提供的参考”。

### 5.4 修复流程

建议采用详情抽屉内的分段操作：

```text
查看证据 → 选择方案 → 核对风险 → 人工确认 → 执行 → 查看结果 → 验证恢复
```

高风险操作：

- 没有权限时不显示执行按钮，服务端仍必须拒绝越权请求。
- 执行前展示目标资源、影响、重启或切换要求和回滚方式。
- 二次确认后提交幂等键和故障版本号。
- 受理、执行完成、执行失败和验证恢复分开显示。
- 失败后保留上下文，并允许重新选择方案或创建待复盘事件。

### 5.5 窄屏行为

390×844 下采用列表到详情的往返：

- 摘要区纵向排列。
- 趋势图按单列排列。
- 告警列表先展示关键信息。
- 详情使用全屏抽屉或独立视图。
- 返回后恢复时间范围、筛选和焦点。
- 禁止横向滚动和超出视口的固定操作栏。

## 6. 权限和敏感信息

前端消费以下权限状态：

```text
Monitoring:View
Monitoring:Sensitive:View
Monitoring:Fault:View
Monitoring:Fault:Create
Monitoring:Remediation:Execute
Monitoring:Verification:Submit
Monitoring:Review:Manage
```

页面不得保存或展示：

- SIP 口令。
- Authorization、Cookie、JWT。
- 原始日志正文。
- 内部资源授权判断。
- 未经契约公开的设备登记身份。

## 7. 契约消费计划

前端依赖后端契约草案中的以下接口：

| 页面行为 | 接口 |
| --- | --- |
| 总览和趋势 | `GET /api/v1/monitoring/dashboard` |
| 故障详情 | `GET /api/v1/monitoring/fault-events/{faultEventId}` |
| 历史复盘 | `GET /api/v1/monitoring/fault-reviews` |
| 创建待复盘事件 | `POST /api/v1/monitoring/fault-events` |
| 执行修复 | `POST /api/v1/monitoring/fault-events/{faultEventId}/remediation-executions` |
| 查询执行 | `GET /api/v1/monitoring/fault-events/{faultEventId}/remediation-executions/{executionId}` |
| 提交验证 | `POST /api/v1/monitoring/fault-events/{faultEventId}/verifications` |

在 Apifox 冻结前，前端不新增 `requestClient` 调用，不新增本地 JSON Mock，不把设计示例作为回放响应。

## 8. 页面回归登记

继续使用 Page-ID `Analytics`，扩展现有页面契约和场景目录。

建议新增场景：

| 场景                     | 覆盖内容                                   |
| ------------------------ | ------------------------------------------ |
| `overview-healthy`       | 健康总览、FRESH 数据、核心运行状态         |
| `overview-partial`       | 数据源部分失败、PARTIAL 提示、保留可用数据 |
| `overview-stale`         | 数据延迟、旧值时间、刷新入口               |
| `fault-detail`           | 告警进入故障详情、完整上下文和时间线       |
| `fault-review-match`     | 复盘匹配依据和适用性风险                   |
| `fault-review-empty`     | 无匹配、创建待复盘事件                     |
| `remediation-review`     | 建议、风险、确认和权限拦截                 |
| `remediation-failed`     | 执行失败、上下文保留和再次处理             |
| `verification-recovered` | 验证成功后状态更新                         |
| `refresh-race`           | 旧请求不能覆盖当前故障和时间范围           |
| `narrow-layout`          | 390×844 下列表、详情、滚动和点击边界       |

正式场景必须引用 Apifox 场景键和 Mock ID。手写响应只允许作为实现开发期间的临时类型资料，不能进入正式回放。

## 9. 实施顺序

1. 确认页面入口、权限、时间范围、刷新、严重级别和修复边界。
2. 在 Apifox 创建接口、模型、错误响应和正式场景。
3. 生成并安装双仓共享契约快照。
4. 添加前端类型和 API 封装。
5. 实现监控总览和刷新状态。
6. 实现异常列表和故障详情。
7. 实现历史复盘和无匹配待复盘事件。
8. 实现修复建议、人工确认、执行状态和恢复验证。
9. 登记页面和组件回归场景。
10. 执行目标页、组件、类型检查和构建验证。

## 10. 验证命令

按实际改动范围执行：

```bash
pnpm test:offline
pnpm test:pages:check --base origin/dev
pnpm test:pages Analytics
pnpm --filter @vben/web-antd typecheck
pnpm --filter @vben/web-antd build
```

页面回放覆盖：

- 1440×900。
- 390×844。
- 健康、部分失败、延迟和未知状态。
- 故障详情、复盘匹配和无匹配创建。
- 修复建议、执行失败和恢复验证。
- 权限阻止高风险动作。
- 请求调用次数、路径、参数和失败恢复。

未得到契约和页面实现前，不运行这些命令并把方案标记为通过。

## 11. 交接记录

实现和 QA 交接需要记录：

- 前端候选完整 SHA。
- 后端候选完整 SHA。
- Apifox 项目、分支、接口和场景 ID。
- `exportSha256`。
- `contract.json` 的 `sha256`。
- 页面和组件场景键。
- 实际运行命令和结果。
- 桌面和窄屏结论。
- 未覆盖项、已知问题和回退版本。

## 12. 当前工作区说明

当前只写入设计文档，没有修改代码、路由、菜单、契约快照或 Mock。工作区现状仍需在实现前处理：

- 前端当前检出 `main`，日常开发规范要求 `dev`。
- 后端当前检出 `master`，存在未跟踪 `.apifox/` 和 `.worktrees/`。

实现时应先选定目标分支，再按契约先行流程推进。
