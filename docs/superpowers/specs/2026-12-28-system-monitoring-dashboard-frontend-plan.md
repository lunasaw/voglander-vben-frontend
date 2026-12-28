# 系统监控指标页前端实施方案

日期：2026-12-28

状态：指标契约待 Apifox 冻结

适用仓库：`vue-vben-admin/apps/web-antd`

后端设计：[`../../../../voglander/docs/superpowers/specs/2026-12-28-system-monitoring-fault-closure-design.md`](../../../../voglander/docs/superpowers/specs/2026-12-28-system-monitoring-fault-closure-design.md)

契约草案：[`../../../../voglander/docs/contracts/monitoring-fault-closure/v1/README.md`](../../../../voglander/docs/contracts/monitoring-fault-closure/v1/README.md)

> 第一版只实现指标摘要、趋势、来源状态和数据新鲜度展示。故障详情、历史复盘、修复执行和恢复验证延期。

## 1. 交付目标

把当前 `/analytics` 的启动探针包装页升级为系统监控指标页，支持以下能力。

- 查看核心指标当前值、单位、观测时间和来源。
- 查看指标在时间范围内的趋势。
- 查看 `FRESH`、`PARTIAL`、`STALE`、`UNKNOWN` 和 `UNAVAILABLE`。
- 按设备、通道和媒体节点筛选可见指标。
- 处理手动刷新、自动刷新、空数据和来源失败。
- 保留 `/analytics`、路由名 `Analytics` 和 `Analytics` Page-ID。

## 2. 当前页面基线

- 页面组件为 `apps/web-antd/src/views/dashboard/analytics/index.vue`。
- 页面当前复用 `apps/web-antd/src/views/system/startup-samples/index.vue`。
- 旧启动分析接口为 `/api/business-settings/startup-analysis`。
- 页面回放目录为 `apps/web-antd/tests/e2e/pages/public/Analytics/`。
- 现有测试需要继续覆盖旧启动分析回退行为，新的指标场景追加到同一 Page-ID。

## 3. 页面信息架构

### 3.1 顶部控制区

- 时间范围选择 `15m`、`1h`、`6h`、`24h`、`7d`。
- 设备、通道和媒体节点筛选。
- 指标集合筛选。
- 手动刷新。
- 自动刷新开关和最近成功读取时间。
- 总体新鲜度、来源数量和部分失败提示。

### 3.2 指标摘要

首版展示以下指标卡片。

- 设备在线率和在线数。
- 通道在线率。
- 媒体会话数。
- ZLM 节点健康率。
- 未确认告警数。
- 严重告警数。
- 时间范围内设备事件数。

摘要数值必须来自聚合接口。缺失值显示为空值和原因，页面不把空列表推导为零。

### 3.3 趋势面板

- 指标名称、单位、当前值和观测时间。
- 按时间升序的快照点。
- 点级数据状态和缺失原因。
- 过期值和来源部分失败提示。
- 无快照时的空状态和重试入口。

### 3.4 来源状态

- 数据库、Redis、ZLM、设备、通道、告警和事件来源。
- 每个来源的状态、最后观测时间、延迟和脱敏原因。
- 不展示连接串、凭据和内部授权判断。

## 4. 建议文件边界

### 4.1 API 和类型

建议新增以下文件。

- `apps/web-antd/src/api/monitoring.ts`
- `apps/web-antd/src/types/monitoring.ts`
- `apps/web-antd/src/views/dashboard/analytics/composables/useMonitoringDashboard.ts`
- `apps/web-antd/src/views/dashboard/analytics/composables/useMonitoringRefresh.ts`

`monitoring.ts` 只封装正式契约接口，不在 API 层拼接业务推断字段。

### 4.2 页面组件

建议新增以下组件。

- `MonitoringToolbar.vue`
- `MetricSummaryGrid.vue`
- `MetricTrendPanel.vue`
- `MonitoringSourceStatus.vue`
- `MonitoringEmptyState.vue`

`index.vue` 负责页面布局和组合式逻辑装配。组件只处理展示和交互，不负责采样、权限判定和数据状态推断。

### 4.3 组合式逻辑

`useMonitoringDashboard` 负责以下状态。

- 时间范围和资源筛选。
- 指标集合。
- 当前总览数据。
- 当前趋势数据。
- 最近成功数据和读取错误。
- 请求代次和取消控制。

`useMonitoringRefresh` 负责摘要和趋势定时器，组件卸载、路由离开和页面隐藏时必须清理定时器。

## 5. 交互规则

### 5.1 刷新和数据新鲜度

- 摘要默认 15 秒刷新，趋势默认 30 秒刷新。最终值由 Apifox 和页面回归共同冻结。
- 手动刷新不能因为旧请求迟到而覆盖新筛选。
- 请求成功后保存最近成功数据和读取时间。
- 部分失败时保留旧值，同时显示旧值时间、来源状态和重试入口。
- 全量不可用时展示错误状态，不把不可用指标显示为零。
- SSE 仅作为刷新提示时，收到提示后重新读取聚合快照，不直接覆盖页面数据。

### 5.2 筛选和请求并发

- `from/to` 和 `range` 只使用契约支持的组合。
- 切换设备、通道、节点或指标集合时递增请求代次。
- 旧总览和旧趋势响应必须丢弃。
- 组件卸载后迟到响应不能更新状态。
- 失败重试沿用当前筛选条件。

### 5.3 空值和状态

- `value: null` 显示为未知或暂无数据，并展示 `reason`。
- `STALE` 显示旧值和观测时间。
- `PARTIAL` 显示可用指标，并在来源区域标明失败来源。
- `UNAVAILABLE` 显示不可用原因和手动重试。
- 页面不根据 HTTP 200 推断所有来源成功。

### 5.4 窄屏行为

- 390×844 下控制区可以纵向排列。
- 指标卡片使用单列或双列布局，不产生横向滚动。
- 趋势图提供文本摘要，保证键盘和辅助技术可读。
- 来源列表支持折叠，状态和原因仍然可见。

## 6. 权限和敏感信息

页面请求使用 `Monitoring:View`。后端负责筛选资源的授权，前端隐藏控件只改善体验。

旧启动分析入口保留原有站点管理员限制和回退行为。新指标页的无权限状态需要明确展示，不能把 403 当作空数据。

页面不得展示 SIP 口令、凭据、Cookie、JWT、原始日志和内部授权判断。

## 7. 契约消费计划

前端依赖以下两个接口。

| 页面行为 | 接口 |
| --- | --- |
| 指标摘要、趋势和来源状态 | `GET /api/v1/monitoring/dashboard` |
| 单个指标历史快照 | `GET /api/v1/monitoring/metrics/{metricKey}/snapshots` |

新增接口必须先完成 Apifox 评审，并安装后端同版共享快照。本文示例不能替代正式契约或本地 Mock。

## 8. 页面回归登记

建议在 `apps/web-antd/tests/e2e/pages/public/Analytics/` 增加以下场景。

| 场景                   | 关键断言                                   |
| ---------------------- | ------------------------------------------ |
| `metrics-healthy`      | 指标摘要、单位、观测时间和来源状态来自接口 |
| `metrics-partial`      | 部分来源失败，其他指标仍可见               |
| `metrics-stale`        | 旧值、观测时间和过期状态可见               |
| `metrics-trend`        | 趋势按时间升序显示，空点不补零             |
| `metrics-empty`        | 无快照时空状态和重试入口可见               |
| `metrics-refresh-race` | 旧响应不能覆盖新筛选                       |
| `metrics-permission`   | 403 显示无权限，不显示伪造空数据           |
| `metrics-narrow`       | 390×844 无横向溢出，控制区和图表可操作     |
| `startup-fallback`     | 旧启动分析入口仍然可回退                   |

## 9. 实施顺序

1. 冻结指标目录、来源、单位、时间范围、刷新间隔、权限和错误体。
2. 安装前后端同版 Apifox 快照和锁。
3. 添加前端类型和 API 封装。
4. 建立页面 composable、请求代次和刷新生命周期。
5. 实现摘要卡、趋势面板、来源状态和空状态。
6. 保留旧启动分析回退，不修改既有接口语义。
7. 执行目标页离线回放、组件检查、类型检查和构建验证。

## 10. 验证命令

在 `apps/web-antd` 中按实际改动执行。

```bash
pnpm test:offline
pnpm test:pages:check --base origin/dev
pnpm test:pages Analytics
pnpm --filter @vben/web-antd typecheck
pnpm --filter @vben/web-antd build
```

按实际改动补充 `pnpm test:components:unit` 和 `pnpm test:components:changed`。不自动追加无关页面或全站回归。

## 11. 交接记录

交接时记录以下内容。

- 完整候选提交 SHA。
- Apifox 项目、分支、接口和场景 ID。
- `exportSha256`、前端 `contract.json` SHA-256 和锁版本。
- 实际运行命令、应跑数、实跑数、通过数、失败数、错误数、跳过数和未覆盖项。
- 桌面和窄屏结论。
- 旧启动分析回退验证结果。

## 12. 当前工作区说明

当前只写入设计材料，没有修改代码、路由、菜单、契约快照或 Mock。故障闭环相关接口和页面已经从第一版实施范围移除，后续重新纳入时需要单独评审。
