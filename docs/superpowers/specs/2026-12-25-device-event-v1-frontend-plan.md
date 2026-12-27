# Voglander 设备感知事件 V1.0 前端实施方案

> 方案范围：仅调研与实施设计，不修改业务代码、类型、Mock、配置、路由契约或菜单 SQL，不启动服务，不调用真实设备。
>
> 前端基线：分支 `codex/device-event-v1-frontend-plan`，基于 `origin/dev@e0764bd5a39632b388e48fb7c873c8989c4ccfdf`（与 `origin/main@262a155331457c496e626cac1809470b523b47bf` 代码树一致），目标 PR 分支为 `dev`。
>
> 后端契约基线：`lunasaw/voglander` PR #527 最新修订提交 `f4b2e5f57c15900feeb60da13dbcdfe1236b10bc`（基线 `origin/dev@293b530d93dfece15f9f1fad73ce35febed31f7e`）。

## 0. Check 关键点

### 已核实

- 前端使用 `accessMode: 'backend'`。运行时菜单和权限路由来自 `/system/menu/permissions`，静态路由模块只提供开发期占位和组件映射。依据 `apps/web-antd/src/preferences.ts:53-60`、`apps/web-antd/src/router/access.ts:18-52`、`apps/web-antd/src/router/guard.ts`、`apps/web-antd/src/api/core/menu.ts:15-19`。
- 当前没有 `motion.detected`、`device-event`、`event.created` 或 `event.updated` 的 V1 业务 API、页面、类型或测试。仓内已有另一套设备/会话/告警 SSE 时间线元数据，不能与 V1 事件混用。
- 当前设备管理页为 `/device/list`，已有 `Device:Device:Query` 权限和设备级 SSE 刷新。依据 `apps/web-antd/src/router/routes/modules/device.ts:11-52`、`apps/web-antd/sql/device-menu-insert.sql`、`apps/web-antd/src/views/device/list.vue:168-219`、`apps/web-antd/src/views/device/data.ts:328-343`。
- 当前通用 SSE composable 服务于现有设备/会话/告警时间线，使用 URL `?token=`，将完整主题压缩成前缀订阅参数（如 `topics=event`），按 `data.ts` 和领域字段自定义去重，固定 3 秒重连。依据 `apps/web-antd/src/composables/useSseEvents.ts:43-58`、`:82-96`、`:138-182`、`:184-214`。这与 V1 精确主题和 `<eventId>:<revision>` 线协议不兼容，不能直接复用为事件流实现。
- 当前通用请求封装 `apps/web-antd/src/api/request.ts` 存在两项需在事件 API 层显式适配的行为：`errorMessageResponseInterceptor`（第 166 行）只读取 `responseData.error ?? responseData.message` 而不读契约字段 `msg`；`toApiRequestErrorMeta`（第 201–227 行）仅按字符串提取 `data.code`，会丢失数值型业务码（`600001`、`401`、`403`、`404`、`500`）。
- 当前临时 ONVIF PullPoint 面板可手动订阅、拉取、续订、退订并每 5 秒轮询，但这是会话级实验/诊断，不是 V1 系统级采集。依据 `apps/web-antd/src/api/media/OnvifEvent.ts`、`apps/web-antd/src/views/media/onvif/OnvifEventPanel.vue:20-178`。
- 当前页面 E2E 回归框架在 `apps/web-antd/tests/e2e/page-suite.mjs:470-477` 对 `shared.json` 的 `eventTopics` 使用 `/^[\w-]+(?:,[\w-]+)*$/` 校验（暂不允许点号 `.`），且目录路径强制为 `apps/web-antd/tests/e2e/pages/<domain>/<PageId>/`（`page-suite.mjs:517`、`PAGES.md:139`）；`runtime.mjs:168-180` 对 `/api/api/v1/stream/events` 强校验 query 全等于 `{ topics, token: shared.auth.accessToken }`。
- 前端现有 Apifox 快照 `apps/web-antd/tests/e2e/apifox/contract.json` 的版本为 `vog-shared-2bb23d7e933bc2a1`，`lock.json` 的 `exportSha256` 为 `f033d2ba9f56102f1b240d746b806f2f180c06e8e3c1ae4df74a34102c3bff62`、`sha256` 为 `9443184f6ea3a5b84764061862e0158fdf3673fe4754f766f180941786bc906d`，不含 V1 三个新端点，不能复用为 V1 共享契约。
- 后端契约 PR #527（`f4b2e5f57c15900feeb60da13dbcdfe1236b10bc`）已完成首轮审核修订并锁定正文、三库 68 列 DDL（含不可变 `dedup_strategy`）、Apifox 3 个 endpoint（状态 `developing`）及 17 条正式高级 Mock，`MANIFEST.json` 的 `sharedContract.status` 为 `awaiting_dual_repo_shared_snapshot_install`，场景 `E01-E30`、`D01-D13` 为 `designed_not_executed`。各契约文件当前 SHA-256：
  - `docs/contracts/device-event/v1/README.md`：`d4ed4704b617112bbdd487d96bfe916793f212a3776c695ca4c4c26562757216`
  - `docs/contracts/device-event/v1/apifox-openapi.json`：`ba9eb50b5b70d2ec9230f0fa4c2992f2178534f24a894cf30ffec1b7eeaf51ed`
  - `docs/contracts/device-event/v1/sqlite.sql`：`8e225bdc2a58c8ec37cca7a03f750b968aefed1dbdbd3fdb440eac8e19ddd9db`
  - `docs/contracts/device-event/v1/mysql.sql`：`6e904b4432c56f94d89639c09b142ff5edc69a6e493f7ff2e6370533d2690419`
  - `docs/contracts/device-event/v1/postgresql.sql`：`753788c4131edaa0f84ae780d2885926cd7484e5530741be97585aa0bbfe83fe`

### 需要用户确认的事项

1. **菜单位置**：默认放在“设备管理”下，路径拟为 `/device/events`，页面 ID 为 `DeviceEventList`，功能权限复用契约锁定的 `Device:Device:Query`。是否采用这一入口？（若改为独立权限码，需先修订 PR #527 契约与 Apifox 定义。）
2. **详情形态**：默认使用列表行点击打开只读详情抽屉（`useVbenDrawer`），保持列表与详情同一字段集合。是否要求可复制的深链接详情路由？若要求，需额外登记隐藏页面和菜单路由。
3. **诊断可见范围**：默认仅展示契约允许的 `sourceKey`、`originalType`、`timeSource`、`description`、`sourceLevel`、`revision`、状态和时间，不展示登记身份、去重键、订阅代次、原始 XML、凭据、URL userinfo 或内部授权结果。是否默认将 `sourceKey`、`originalType` 所在诊断区折叠？
4. **资源筛选**：V1 没有“授权资源列表”接口，且请求不得携带 `siteId`、`registrationId`、`channelRegistrationId`。默认只提供服务端过滤的 `deviceId`、`channelId` 输入，不做客户端资源树或权限管理页。若需要资源选择器，需先增加并冻结独立接口。
5. **后端菜单交付**：后端是否在业务仓新增菜单、`Device:Device:Query` 绑定和动态路由快照？前端不会在本轮修改后端权威菜单或 SQL。

> 注：SSE 鉴权传输方式已由最新 PR #527 第 06 节锁定为“保留既有查询参数 `?token=`（兼容 Bearer）”，且与前端 E2E 运行器 `runtime.mjs` 一致，不再作为悬而未决项，V1 前端直接采用原生 `EventSource` + `?topics=event.created,event.updated&token=<accessToken>`（详见第 4 节）。

## 1. 契约事实基线

### 1.1 HTTP

后端契约 PR #527 `docs/contracts/device-event/v1/README.md`（第 06 节）与 `apifox-openapi.json` 冻结了三条只读端点及 17 条正式高级 Mock（Apifox 项目 `6629203` / 分支 `6336767` / 模块 `5669278` / 目录 `102494920`，请求头 `X-Voglander-Scenario` 精确匹配，禁用 Mock.js 与模板）。

| operationId | 方法与路径 | Endpoint ID | 前端封装计划 | 正式场景键与 Apifox Mock ID（共 17 条） |
| --- | --- | ---: | --- | --- |
| `device-event.v1.page` | `POST /api/v1/events/page` | `552102476` | `listDeviceEvents` | `.success` (`17931968`)、`.empty` (`17931970`)、`.invalid` (`17931975`)、`.unauthorized` (`17931981`)、`.forbidden` (`17931986`)、`.error` (`17931991`) |
| `device-event.v1.get` | `GET /api/v1/events/{eventId}` | `552102619` | `getDeviceEvent` | `.success` (`17931994`)、`.invalid` (`17931999`)、`.unauthorized` (`17932000`)、`.forbidden` (`17932005`)、`.notFound` (`17932006`)、`.error` (`17932007`) |
| `device-event.v1.types` | `GET /api/v1/events/types` | `552102655` | `getDeviceEventTypes` | `.success` (`17932008`)、`.invalid` (`17932009`)、`.unauthorized` (`17932010`)、`.forbidden` (`17932011`)、`.error` (`17932012`) |

三个 HTTP 接口均接入 `JwtAuthInterceptor` 的 Bearer-only 分支，固定使用 `Authorization: Bearer <token>`（查询参数 `token` 与请求体 `token` 均无效），功能权限复用 `Device:Device:Query`，资源范围由服务端经 `source_id` 回读不可变的历史登记身份计算。请求不得携带 `siteId`、`registrationId`、`channelRegistrationId` 等资源授权字段。

**HTTP 失败映射**（仅适用于三条新增事件 HTTP 接口，失败体固定只含 `code` 与 `msg`，不含 `data`）：

- 参数绑定、空正文、显式 `null`、未知字段、未知查询参数（含 `get` 与 `types`）、非法枚举、非法分页、无效或越界时间范围：**HTTP `400` / 业务码 `600001`**（`请求参数无效`）
- 未登录、缺少 Bearer、Bearer 格式错误或令牌无效（含仅在 query/body 传 token）：**HTTP `401` / 业务码 `401`**（`未登录或 token 已过期`）
- 缺少 `Device:Device:Query` 或资源范围不足：**HTTP `403` / 业务码 `403`**（`无权限执行此操作`）
- 详情不存在或超出数据权限：**HTTP `404` / 业务码 `404`**（`事件不存在`）
- 未预期异常：**HTTP `500` / 业务码 `500`**（`操作失败`）

**分页与查询请求硬约束**（依据第 06 节及 `apifox-openapi.json`）：

- `POST /api/v1/events/page` 必须提交 JSON 对象（空对象 `{}` 合法，空正文返回 `400 / 600001`），允许字段仅限 `page`、`size`、`deviceId`、`channelId`、`protocol`、`eventType`、`eventMode`、`status`、`from`、`to`（`additionalProperties: false`）。
- `page` 为 `1–100000` 的 32 位整数（默认 `1`）；`size` 为 `1–100` 的 32 位整数（默认 `20`）。
- `deviceId` 与 `channelId` 长度 `1–64` 且禁止纯空白（`^.*\S.*$`）；`channelId` 出现时必须同时携带 `deviceId`。
- `from` 与 `to` 为不带小数的有符号 64 位 Unix 毫秒整数（`int64`），合法范围固定为 `[-62135596800000, 253402300799999]`（对应 `0001-01-01T00:00:00.000Z` 至 `9999-12-31T23:59:59.999Z`），过滤语义为 `[from, to)`，单侧缺省表示该侧不限；`from >= to`（含相等）必须拒绝。
- 省略字段表示不限；空串、纯空白、显式 `null`、未知字段、未知枚举、非法范围均返回 `400 / 600001`。
- `GET /api/v1/events/{eventId}` 的路径参数 `eventId` 长度为 `1–64` 字符；`get` 与 `types` 均不接受任何查询参数（前端不得附加 `_t` 等防缓存 query 参数），携带任意未知查询参数返回 `400 / 600001`。

### 1.2 事件线字段与排序语义

列表项与详情 `data` 的 23 个字段集合必须完全一致。前端类型保持契约字段名，不改成数据库列名，不把 `revision` 转为 `number` 传输或比较。

- 身份与来源：`eventId`、`eventType`（固定 `motion.detected`）、`eventName`（固定“移动侦测”）、`eventMode`、`status`、`revision`（正则 `^[1-9][0-9]*$`）、`sourceType`（固定 `DEVICE`）、`protocol`（`GB28181` | `ONVIF`）、`deviceId`、`channelId`。
- 快照与诊断：`deviceName`、`channelName`、`sourceKey`（ONVIF 为第 14 节 `skey1` 规范化字节序列的 64 位小写十六进制 SHA-256，国标固定为 `null`）、`originalType`、`description`、`sourceLevel`。可空字段保留 `null`，禁止用空串、`0` 或设备号填补。
- 时间：`occurredTime`、`receivedTime`、`updatedTime`、`lastObservedTime`、`endedTime` 使用有符号 64 位 Unix 毫秒整数（`int64`）或 `null`；`timeSource` 为 `DEVICE` 或 `RECEIVED`；`durationMs` 为非负 `int64` 或 `null`。
- `revision` 以十进制正整数字符串接收，校验通过 `/^[1-9][0-9]*$/` 后使用 `BigInt` 比较，禁止字典序或 `Number`（超过 `Number.MAX_SAFE_INTEGER` 失真）比较。

**时长与排序规则**（依据第 03 节、第 06 节）：

- 服务端固定按向下截断后的线毫秒差值计算 `durationMs = endedTime - occurredTime`（保证 `occurredTime + durationMs == endedTime`）；`ACTIVE`、`UNKNOWN`、瞬时事件、缺少任一端点或时间不可信时返回 `null`。客户端不得以当前时间减去 `occurredTime` 推导活动时长。
- 服务端按存储层**全精度纳秒** `search_at = COALESCE(occurred_at, received_at)` 降序、再按 `event_id` 字典序降序排序，HTTP 仅返回向下截断后的毫秒整数。**当两条事件落在同一毫秒但内部纳秒不同时，列表顺序以内部纳秒为准（同毫秒项的 `eventId` 不一定严格降序）**。
- 因此，前端对 `POST /api/v1/events/page` 返回的 `items` **必须保持服务端原始顺序，按 `eventId` 去重保序，禁止客户端按毫秒 + `eventId` 二次重排**。一次请求不提供跨请求快照保证，翻页或刷新时仍需按 `eventId` 去重。

### 1.3 SSE

V1 复用 `GET /api/v1/stream/events` 的既有长连接（依据第 02 节、第 06 节）：

- **鉴权与拒绝映射**：
  - 保留既有查询参数 `token` 鉴权（亦兼容 `Authorization: Bearer`），未登录返回 **HTTP `401` / 业务码 `600106`**（`{"code":600106,"msg":"请先登录"}`，强制 `Content-Type: application/json`），与三个事件 HTTP 接口的 `401 / 401` 明确区分。
  - 事件主题只允许精确订阅 `event.created`、`event.updated`。请求包含 `event`、`event.*`、`event.created.*` 或与既有主题混写（如 `topics=device,event`）时，建连阶段整体拒绝并返回 **HTTP `403` / 业务码 `403`**（强制 `Content-Type: application/json`）。
  - 用户缺少 `Device:Device:Query` 但精确订阅 `event.created`/`event.updated` 时，服务端沿用既有开放建连边界（不阻断同连接上的 `device`/`live`/`alarm` 主题，不返回 403），而是在每帧投递前经动态授权全部丢弃。
- **服务端增量能力**：响应显式输出 `Content-Type: text/event-stream;charset=UTF-8`、`Cache-Control: no-store`、`X-Accel-Buffering: no`；事件帧输出 `id: <eventId>:<revision>`；服务端基于 `SseSubscriptionContext.sid` 与过期时间在会话注销或过期时主动关闭并回收 `SseEmitter`；多节点部署须启用 `sse.type=redis`。
- **原生帧格式**（仅信任以下三类帧）：

```text
event: event.created
id: <eventId>:<revision>
data: {"eventId":"...","eventType":"motion.detected","revision":"1"}

event: event.updated
id: <eventId>:<revision>
data: {"eventId":"...","eventType":"motion.detected","revision":"3"}

event: ping
data:
```

- `ping` 心跳帧固定携带**空 `data:` 行**（与 W3C EventSource 规范及现网 `SseEmitter.event().name("ping").data("")` 一致，否则浏览器 `EventSource` 不会派发事件），不携带业务数据。
- SSE `data` 仅为三字段变更提示，不是详情对象；收到 `event.created` / `event.updated` 后必须经 HTTP 回读列表或详情。`Last-Event-ID` 仅用于客户端诊断记录，不触发服务端补发。事务提交前不发送帧，投递失败不回滚服务端事件。

## 2. 现有前端基线与新增边界

### 2.1 已存在且可复用（含已知限制）

| 领域 | 真实文件/符号 | 事实与限制 |
| --- | --- | --- |
| Bearer HTTP | `apps/web-antd/src/api/request.ts:26-85` `createRequestClient` | request interceptor 从 `useAccessStore().accessToken` 写入 `Authorization: Bearer <token>` 并记录 `sessionId`。新 HTTP API 直接使用 `requestClient`，不手写 token。 |
| 401 会话保护 | `apps/web-antd/src/api/request.ts:96-138` | 刷新与重试按 `currentSession()` 隔离，旧会话不能重放到新登录用户。事件页请求沿用该边界。 |
| 失败体解析限制 | `apps/web-antd/src/api/request.ts:141-170`、`:201-274` | `errorMessageResponseInterceptor` 未读取 `responseData.msg`；`toApiRequestErrorMeta` 仅接受字符串 `code`，会丢失数值型 `600001`/`401`/`403`/`404`/`500`。事件 API 必须传 `suppressGlobalError: true` 并显式解析数值 `code` 与 `msg`。 |
| API 导出 | `apps/web-antd/src/api/index.ts:1-5` | 实现阶段需新增 domain export，本轮只记录计划。 |
| 动态菜单 | `apps/web-antd/src/api/core/menu.ts:15-19`、`apps/web-antd/src/router/access.ts:18-52` | 后端 `/system/menu/permissions` 决定运行时入口，静态路由不是权限来源。 |
| 设备权限码 | `apps/web-antd/src/views/device/data.ts:328-343`、`apps/web-antd/src/views/device/list.vue:213-305` | `Device:Device:Query` 已用于设备列表、详情与通道钻取。新页复用该只读权限码，最终授权由服务端决定。 |
| 设备列表表格 | `apps/web-antd/src/views/device/list.vue:120-210` | `useVbenVxeGrid`、筛选 schema、分页与 `query()` 可作为工程参照，但事件排序保持服务端原始顺序，不复用客户端重排逻辑。 |
| 表单与抽屉规范 | `docs/skills/voglander-management-forms/SKILL.md`、`apps/web-antd/src/views/system/business-settings/AmapPanel.vue` | 管理筛选表单、只读概览与 `useVbenDrawer` 详情抽屉须遵循本项目 `apple-design` 视觉与交互约束（参照 `DeviceList` 与 `AmapPanel`）。 |
| 时间显示先例 | `apps/web-antd/src/views/device/data.ts:18-20`、`:293-319` | 现有 `formatMs` 把 `0` 当作 falsy 回退为 `'-'`。事件页必须单独实现 `formatEventTime`，保留 `0` 毫秒及负 Unix 毫秒（1970 年前合法时间）为合法值，仅 `null`/`undefined` 显示 `'-'`。 |
| 通用 SSE | `apps/web-antd/src/composables/useSseEvents.ts:58-214` | 含连接生命周期与 `FakeEventSource` 测试模式，但前缀压缩、旧去重和 payload 假设均不适用于 V1，禁止直接复用或修改其既有行为。 |
| 现有设备时间线 | `apps/web-antd/src/components/device-event-topics.ts:1-50`、`apps/web-antd/src/views/device/modules/device-detail.vue`、`apps/web-antd/src/components/SipTimeline.vue` | 消费 `device.*`/`session.*`/`alarm.*` 通用 `LabEvent`，与 V1 `motion.detected` 状态和 `revision` 无关。 |
| 协议实验室基线 | `apps/web-antd/tests/e2e/page-routes.json:64-70` | `/protocol-lab/gb28181` 与 `/protocol-lab/onvif` 已下线，由独立 `device-simulator` 承接，不作为 V1 复用入口。 |
| SSE 测试替身 | `apps/web-antd/src/composables/__tests__/useSseEvents.test.ts` | 可参照 `FakeEventSource` 构造 V1 精确主题、原生分帧和代次隔离单测。 |
| ONVIF 临时诊断 | `apps/web-antd/src/api/media/OnvifEvent.ts`、`apps/web-antd/src/views/media/onvif/OnvifEventPanel.vue` | 仅为会话级临时 PullPoint 诊断面板，不得改造成 V1 系统级事件入口。 |
| 页面回归框架 | `apps/web-antd/tests/e2e/PAGES.md:129-156`、`tests/e2e/pages/registry.json:183-237`、`tests/e2e/page-suite.mjs:449-550`、`tests/e2e/pages/runtime.mjs:168-180` | 强制目录 `pages/<domain>/<PageId>/`；`shared.json` 的 `eventTopics` 需放开点号合法校验后才能登记 `event.created,event.updated`；`runtime.mjs` 固定校验 query `{ topics, token }`。 |

### 2.2 明确待新增与配套改造

以下为实现阶段的规划文件（当前均不存在或未修改，列为新增/配套边界）：

- **API 与错误适配**：
  - `apps/web-antd/src/api/device-event.ts`：`DeviceEventApi` 线字段类型、分页请求校验/序列化辅助、三个 HTTP 封装函数（透传 `suppressGlobalError: true`），以及安全解析 `{ httpStatus, businessCode: number | undefined, msg }` 的错误处理辅助（或在 `apps/web-antd/src/api/request.ts` 的 `toApiRequestErrorMeta` 兼容有限数字型 `data.code` 并补充单测）。
  - `apps/web-antd/src/api/index.ts`：补齐 `device-event` 导出。
- **V1 专用 SSE 适配器**：
  - `apps/web-antd/src/composables/useDeviceEventStream.ts`：精确订阅 `topics=event.created,event.updated`，严格校验原生事件帧、维护连接代次与重连退避、释放清理。
- **页面、纯模型与组件**：
  - `apps/web-antd/src/views/device-event/list.vue`：列表页，筛选、分页、实时状态带、空态与错误态。
  - `apps/web-antd/src/views/device-event/data.ts`：纯函数（请求参数规范化、时间格式化、`BigInt` revision 比较、状态/模式校验、服务端顺序保序去重合并）。
  - `apps/web-antd/src/views/device-event/modules/EventDetailDrawer.vue`：基于 `useVbenDrawer` 的只读详情抽屉（与列表同字段集合、诊断区默认折叠）。
  - `apps/web-antd/src/views/device-event/components/EventStatusTag.vue`、`EventTimeCell.vue`、`EventDiagnostics.vue`：可选可单测展示子组件（若拆为独立业务组件则同步在 `component-registry.json` 登记；若内联于页面则由页面场景断言）。
  - `apps/web-antd/src/views/device-event/__tests__/`：API、纯函数、composable、页面状态单测。
- **E2E 基础设施与页面登记（必填配套）**：
  - `apps/web-antd/tests/e2e/page-suite.mjs` 与 `apps/web-antd/tests/e2e/page-suite.test.mjs`：将 `checkEvents()` 的 topic 正则升级为允许点号分段的精确主题（例如 `/^[\w-]+(?:\.[\w-]+)*(?:,[\w-]+(?:\.[\w-]+)*)*$/`），继续禁止通配符 `*`、空段、首尾点及重复主题，并补充正反例单测。
  - `apps/web-antd/tests/e2e/pages/shared.json`：在 `eventTopics` 中增加 `"DeviceEventList": ["event.created,event.updated"]`。
  - `apps/web-antd/tests/e2e/pages/registry.json` 与 `apps/web-antd/tests/e2e/page-routes.json`：登记 `id: "DeviceEventList"`、`domain: "device"`、`groups: ["Device"]`、`path: "/device/events"`。
  - `apps/web-antd/tests/e2e/pages/device/DeviceEventList/`（注意严格遵循 `pages/<domain>/<PageId>/`）：`contract.json`、`scenarios.json`、`flow.mjs` 及审阅后基线图。
- **后端菜单**：由后端仓负责新增；若前端参考 SQL 需同步，单独提交，不与业务页面混合。

## 3. 页面、交互与设计规范边界

### 3.1 默认页面结构与交互

默认采用一个只读“设备感知事件”列表页和一个只读详情抽屉，不新增 V1 未定义的写操作。

1. **筛选区**
   - 字段一一对应契约：`deviceId`、`channelId`、`protocol`、`eventType`、`eventMode`、`status`、`from`、`to`。
   - 前端提交前规范化：对 `deviceId`、`channelId` 先 `.trim()`，为空则省略字段；超过 64 字符时表单校验拦截。`channelId` 存在而 `deviceId` 为空时表单提示并阻止发请求。不向服务端发送空串、纯空白、显式 `null` 或未知字段。
   - `page` 约束在 `1–100000`，`size` 约束在 `1–100`。
   - `eventType` 从 `GET /api/v1/events/types` 初始化（不带任何 query 参数），仅展示服务端返回的 `motion.detected`。若类型接口失败，保留清晰可读错误态与重试入口，不伪造类型选项。
   - 时间范围控件产出有符号 64 位 Unix 毫秒整数（限制在 `[-62135596800000, 253402300799999]` 内），满足 `from < to`（单侧缺省允许），语义为含起点、不含终点；界面展示使用本地时区，请求绝不发送 ISO 字符串。

2. **列表区**
   - 表格字段建议：发生/接收时间、设备、通道、协议、模式、状态、版本、持续时长、操作（查看详情）。
   - `occurredTime === null` 时明确展示“未知（按接收时间排序）”或等价文案，并同时展示 `receivedTime` 与 `timeSource=RECEIVED`，绝不把 `receivedTime` 写回 `occurredTime`。
   - `ACTIVE` 不显示本地增长时长；`UNKNOWN`、`INSTANT`、未闭合事件或时间回拨导致 `durationMs === null` 的 `ENDED` 事件统一显示空值占位 `'-'`；仅契约给出非空 `durationMs` 时格式化展示时长。
   - **排序与合并**：列表直接保持 `POST /api/v1/events/page` 返回的原始顺序（服务端按全精度纳秒排序），客户端按 `eventId` 去重保序，**不做毫秒级客户端二次重排**。收到 `event.created` 或疑似跨页顺序变动时触发当前筛选列表回读；收到 `event.updated` 且当前页已包含该 `eventId` 时，在详情回读确认更高 `revision` 后原地更新该行字段（不改变服务端顺序）。
   - 列表只呈现服务端返回的授权事件。空列表仅表示当前筛选下无匹配，不得提示“无权限”或猜测存在被隐藏记录。

3. **详情抽屉（`EventDetailDrawer.vue`）**
   - 点击列表行或操作按钮后调用 `GET /api/v1/events/{eventId}`（无 query 参数）回读当前版本，不直接把 SSE 三字段 data 当详情。
   - 展示字段严格限定在契约 23 个公开字段内，不追加 `registrationId`、`siteId`、`dedupKey`、`subscriptionEpoch`、原始 XML、诊断日志或授权判定。
   - 诊断区默认折叠展示 `sourceKey`、`originalType`、`timeSource`、`description`、`sourceLevel`，长字符串（64 位十六进制 `sourceKey`、ONVIF URI `originalType`）强制 `break-all` 自动换行，不解析 XML，不暴露凭据。
   - **错误态分级处理**：
     - **`404 / 404`**：统一显示“事件不存在”（不区分不存在与资源越权），关闭或保留错误态，并仅从前端列表缓存中移除/标记该 `eventId`（若正在展示）。
     - **`403 / 403`**：表示缺少功能权限 `Device:Device:Query`（或整体无权限），关闭详情抽屉、停止事件 SSE 连接并**清理整页事件缓存与状态**，页面切换为无权限提示。
     - **`401 / 401`**：交由 `requestClient` 会话过期保护处理，同时立即关闭详情抽屉、断开 SSE 连接并清理整页实时缓存。
     - **`500 / 500` 或网络错误**：若抽屉已展示上一确认版本，保留旧版本并提示“更新待确认，可重试”，禁止用 SSE 三字段填充缺失字段。

4. **实时状态带**
   - 仅显示连接状态（“连接中 / 已连接 / 重连中 / 未连接”）及最近一次列表/详情回读结果；禁止把“未收到帧”解释为设备离线或无权限。
   - 收到 `event.created` 触发受节流/防抖保护的列表回读；收到 `event.updated` 仅接受严格更高的 `revision`（`BigInt` 比较），通过详情回读确认后再更新；详情回读失败保留旧版本并标注“更新待确认”。
   - 断线重连成功、出现 `revision` 跳跃（如 `1 → 3`）或检测到缺口时，回读当前列表及已打开的详情抽屉。

### 3.2 管理表单与只读抽屉设计规范对齐（`voglander-management-forms`）

按 `docs/skills/voglander-management-forms/SKILL.md` 落地 `apple-design` 视觉与交互原则，在实施 PR 的交验模板中如实记录参照与差异：

- **同页/近邻参照**：列表筛选与表格参照 `apps/web-antd/src/views/device/list.vue`（沿用 `useVbenVxeGrid` 起点、组间留白与分页边界）；只读详情抽屉参照 `apps/web-antd/src/views/system/business-settings/AmapPanel.vue` 的抽屉排版规范。
- **抽屉布局与层级**：复用 `useVbenDrawer`，标题与副说明分行左对齐并留出关闭按钮空间；概览信息按任务分组（核心摘要 / 时间轴 / 可折叠诊断），标签与值一一对应，不固定高度截断多行或长值。
- **双视口与无障碍**：桌面 `1440×900` 保持标题、实时状态带与操作对齐；窄屏 `390×844` 允许状态带与操作换行、筛选单列收拢、无横向溢出或遮挡；所有操作支持键盘完成且焦点可见，支持点击遮罩空白或 `Escape` 关闭抽屉并将焦点归还触发控件；尊重 `prefers-reduced-motion`，避免非必要动效。

### 3.3 授权资源边界

- 页面入口和控件显隐可用 `hasAccessByCodes(['Device:Device:Query'])` 做前端体验门控，但安全边界完全在服务端。
- 三条 HTTP 接口与 SSE 每帧投递均由服务端按 `source_id` 关联的不可变历史登记身份判定；前端不把设备名称、设备编号复用或筛选输入当作授权依据，也不新增 `siteId`/`registrationId`/`channelRegistrationId` 请求或缓存字段。
- 设备/通道删除后的历史事件可见性完全以服务端返回为准。
- 用户撤权或会话换代后，立即关闭 SSE、清理全部事件状态，按新会话重新拉取菜单与列表。

### 3.4 非目标

- 不在事件页发起 ONVIF `subscribe/pull/renew/unsubscribe`。
- 不新增告警确认、抓拍、录像、算法、跨协议融合或修改旧 `alarm.new` 行为。
- 不提供设备登记、凭据管理、资源授权管理、原始 XML 查看或诊断日志下载。
- 不把前端单测、离线回放或截图宣称为后端 `E01–E30`、`D01–D13` 已执行。

## 4. SSE 建连、消费和释放方案

### 4.1 适配器与鉴权传输决定

新建 `apps/web-antd/src/composables/useDeviceEventStream.ts`，不改动既有 `useSseEvents` 的主题压缩与去重语义。

- **V1 传输方案锁定**：遵循最新 PR #527 第 06 节（保留 `?token=` 查询参数鉴权）并兼容前端现有离线回归器 `runtime.mjs:168-180`，V1 直接采用浏览器原生 `EventSource`：
  - URL 固定为 `${apiURL}/api/v1/stream/events?topics=event.created%2Cevent.updated&token=${encodeURIComponent(token)}`（不调用前缀压缩，绝不发送 `topics=event` 或通配符，不携带设备/通道/登记身份等任何额外 query 参数）。
  - 注册监听器：`open`、`event.created`、`event.updated`、`ping`、`error`。
  - 若未来后端将 `/api/v1/stream/events` 全面切换为禁止 query token 的 Bearer-only 模式，再另立契约升级为 `fetch` 流式 SSE 并同步扩展 `runtime.mjs` 拦截器，本轮不做无契约前提的过度抽象。
- **严格帧校验**：
  - `ping` 帧接收空 `data:` 行（`event.data === ''`），仅更新最近心跳时间，不写入业务列表、不触发回读；若 `ping` 意外携带非空业务体则忽略并记脱敏诊断。
  - `event.created` / `event.updated` 必须同时满足：
    1. `lastEventId` 严格匹配 `<eventId>:<revision>`（按唯一冒号切分，`eventId` 1–64 非空字符，`revision` 匹配 `/^[1-9][0-9]*$/`）；
    2. `data` 为合法单行 JSON 对象，仅提取规定三字段 `eventId`、`eventType`、`revision`；
    3. **交叉一致性校验**：`data.eventId === id.eventId`、`data.revision === id.revision`、`data.eventType === 'motion.detected'`。
    4. 任一条件不满足则记录脱敏错误并丢弃，不触发回读或合并。

### 4.2 连接状态、权限与 401/403 熔断策略

> 关键技术边界：浏览器原生 `EventSource` 的 `error` 事件**不暴露 HTTP 状态码**，无法直接从 `onerror` 区分 `401 / 600106`、`403 / 403` 与网络中断。

因此 V1 采用 **HTTP + 会话状态驱动的确定性熔断**：

1. **前置门控**：建连前校验 `accessStore.accessToken` 非空且 `hasAccessByCodes(['Device:Device:Query'])` 为真；且等待首屏 `GET /api/v1/events/types` 或 `POST /api/v1/events/page` 成功后再建立事件流连接（避免在无登录或无权限页面白建连接）。
2. **HTTP 401/403 联动熔断**：任意事件 HTTP 请求（首屏、筛选、翻页、详情回读）返回 `401 / 401` 或 `403 / 403`，或 `currentSession()` / `accessToken` 变化、用户登出、组件卸载时，**立即调用 `close()` 断开 SSE、取消重连定时器与在途回读请求，并清空整页事件缓存**（401 交由 `requestClient` 登录过期流，403 展示无权限提示）。
3. **连续断线健康探测**：`EventSource` 触发 `error` 时，先检查当前会话与权限码；若有效则按退避重连，重连打开前或连续失败达到阈值（如 3 次）时通过轻量只读 HTTP 回读（如列表回读）确认会话是否仍有效——一旦 HTTP 返回 `401`/`403` 立即熔断停止重连，避免对失效会话无限重连。

### 4.3 断连、重连与代次隔离

- 每次 `connect()` 递增 `connectionGeneration`，所有 `open`、`event.created`、`event.updated`、`ping`、`error` 回调捕获自身代次，代次不匹配一律忽略。
- 网络断连采用有上限指数退避（例如 1s、2s、4s、8s、16s、30s），`open` 成功后重置退避。退避时间仅属前端传输选择，不写入事件状态。
- `close()` 与 `onUnmounted` 必须关闭 `EventSource`、清除重连与回读定时器、中止在途回读 `AbortController`；卸载后禁止更新任何响应式状态。
- 首次断线后重连成功时，自动回读当前筛选列表与已打开的详情抽屉，再继续消费后续帧；`lastEventId` 仅记录在脱敏诊断态中，不依赖服务端补发。
- 多节点 Redis Pub/Sub 丢帧由列表/详情回读恢复，前端不宣称 SSE 必达。

### 4.4 顺序、去重与缺口处理

- 去重键为 `${eventId}:${revision}`；同键重复帧不触发回读、不刷新列表、不重复提示。
- 每个 `eventId` 独立维护已确认最高 `revision`（以 `BigInt` 比较）：
  - 帧 `revision <= confirmedRevision`：直接丢弃，不回退版本。
  - 帧 `revision > confirmedRevision + 1n`：记为 revision gap，同时回读列表和对应详情（若已打开），以 HTTP 回读结果为准。
  - 帧 `revision === confirmedRevision + 1n`（或新 `eventId`）：`event.created` 触发合并防抖的列表回读；`event.updated` 若命中当前页或已打开详情则回读详情并按更高版本原地更新，未命中当前页时按需提示有新变更或轻量刷新。
- 不同 `eventId` 的帧可乱序到达，互不阻塞；列表总体排序始终以服务端返回顺序为准。
- 每次 HTTP 回读维护独立 `readGeneration`（结合 `AbortController`），筛选变化、翻页、详情切换或会话变化后，过期响应一律丢弃。

### 4.5 异步终态与错误展示

- `ACTIVE`、`ENDED`、`UNKNOWN` 是服务端语义。客户端不得把 `UNKNOWN` 自动转为 `ENDED`，不得用断线时间补填 `endedTime`，也不得假定 `ENDED` 必然有非空 `endedTime`/`durationMs`。
- 详情回读失败时保留最后一次已确认版本并标注“更新待确认”，提供手动重试，不用 SSE 三字段补全。
- 所有非法帧、过期代次、权限拒绝与诊断提示均须脱敏，禁止输出原始 XML、凭据、URL userinfo 或内部登记字段。

## 5. ONVIF、GB28181、状态和诊断的前端处理

### 5.1 ONVIF 无损输入门禁与提供方现状

契约第 02 节、第 08 节与第 14 节要求后端从原始 XML 或等价有序无损对象提取命名空间 URI、`PropertyOperation`（大小写精确 `Initialized`/`Changed`/`Deleted`）、重复 `Source`/`Key`/属性值，并对布尔值执行 XML Schema `whiteSpace=collapse` 后仅接受小写 `true`/`false`/`1`/`0`；超出 Source 64、Key 64、诊断属性 128、名称/值 256 字符、主题 8 段/512 字符预算时整条拒收（`OVERSIZE`）。

最新 PR #527 明确：`Onvif-Proxy` **现网 `0.1.2` 与上游 `0.1.4` 均未满足无损输入门禁**（`0.1.4` 仍使用 `Map` 覆盖重复项、`Xml.elements(..., 64)` 静默截断、`topic` 丢失命名空间 URI 且无 `GetEventProperties`）。在新版本就绪前，后端正式 ONVIF 事件入口保持关闭并记录 `LOSSLESS_INPUT_UNAVAILABLE`。

前端只消费服务端归一化后的 `protocol=ONVIF`、`sourceKey`（`skey1` 64 位小写十六进制 SHA-256）、`originalType`（`ONVIF/<namespace-uri>/<local-path>`）、状态和安全诊断字段；不解析 XML、不拼接指纹、不绕过 SDK。现有 `OnvifEventPanel.vue` 继续作为临时 PullPoint 诊断面板，文案与 V1 页面清晰区分。

### 5.2 GB28181 映射与 `Sip-Proxy 1.8.10` 约束

只有嵌套 `Notify.Alarm` 同时满足 `AlarmMethod=5` 与 `Info.AlarmType=2` 才进入 V1 `motion.detected`，`originalType` 固定为 `GB28181/Notify.Alarm;AlarmMethod=5;Info.AlarmType=2`，`sourceKey` 固定为 `null`。最新 PR #527 明确：`Sip-Proxy` / `gb28181-common` `1.8.10` 升级前未绑定 `<AlarmDescription>`，国标事件 `description` 固定为 `null`；同时 `gb1` 策略下缺少可信 `AlarmTime` 将被服务端拒收，仅 `id1` 策略来源可能出现 `occurredTime=null` 且 `timeSource=RECEIVED`。前端如实展示可空字段与 `timeSource`，不自行猜测或填充默认值。

### 5.3 状态机呈现

| 契约值 | 推荐文案 | 前端展示与交互约束 |
| --- | --- | --- |
| `INSTANT / OCCURRED` | 已发生 | `lastObservedTime`、`endedTime`、`durationMs` 均为 `null`，统一显示 `'-'` |
| `DURATION / ACTIVE` | 进行中 | 显示可信开始/最后观测时间；`endedTime`、`durationMs` 为空，持续时长不本地增长 |
| `DURATION / ENDED` | 已结束 | 优先显示服务端返回的 `endedTime` 与 `durationMs`；**若可靠序号证明恢复但设备时间回拨或不可信，服务端允许 `endedTime=null`、`durationMs=null`**，前端须兼容显示 `'-'` |
| `DURATION / UNKNOWN` | 状态未知 | 结束时间和时长为空，保留最后确认观测时间，不自动转 `ENDED` |

`SNAPSHOT`、`Initialized`、空拉取、订阅重连和快照同步不会创建事件或结束活动记录；前端只以 HTTP 回读后的公开状态为准。

### 5.4 迟到、并发与并存事件（含 E26）

前端按 `eventId` 独立维护最高 `revision`，迟到旧版本直接丢弃。最新 PR #527 明确同来源下可并存历史 `UNKNOWN` 事件 A 与新 `ACTIVE` 事件 B（A 的恢复按 A 自身顺序水位将其转为 `ENDED`，同时 B 仍为 `ACTIVE`）；前端列表与缓存不得假设“同一设备通道/来源最多只存在一条非终态事件”或把 A 的结束联带修改 B，所有状态变化严格按 `eventId` 隔离并经 HTTP 回读确认。前端不暴露 `captureEpoch`、`subscriptionEpoch`、`dedupStrategy` 或 `correlationKey`。

## 6. Apifox V1、共享快照和离线 Mock

### 6.1 阶段 1 契约交接剩余工作

后端 PR #527 已在 Apifox 项目 `6629203` / 分支 `6336767` / 模块 `5669278` / 目录 `102494920` 完成 3 个 HTTP endpoint（`552102476`、`552102619`、`552102655`，状态 `developing`）及 17 条正式高级 Mock（`17931968`–`17932012`，禁用 Mock.js 与模板，`X-Voglander-Scenario` 精确匹配）并导出 `apifox-openapi.json`（SHA-256 `ba9eb50b5b70d2ec9230f0fa4c2992f2178534f24a894cf30ffec1b7eeaf51ed`）。

在进入前端业务实现前，阶段 1（独立共享契约 PR）需完成以下闭环：

1. **补齐 SSE 流 Mock 规则**：现有冻结工具 `scripts/freeze-apifox.mjs` 与在线回归 `apps/web-antd/tests/e2e/apifox-cloud.mjs` 仅能绑定 Apifox endpoint 下已存在的正式 Mock ID（`bodyType: "raw"` 用于 `text/event-stream`）。因此需在 Apifox 的既有 `GET /api/v1/stream/events`（endpoint `468952922`）下补充 V1 正式 Mock 规则：
   - `event.created` + `event.updated` + `ping`（带空 `data:` 行）的 `text/event-stream` 原始帧样例；
   - 重连跳版样例（如 `revision 1 → 3`）；
   - 非法前缀拒绝样例（HTTP `403 / 403` JSON，如需在契约层留证）。
2. **编写私有场景映射文件并冻结**：在仓库外 `umask 077` 私有目录执行 `docs/apifox-contract.md` 模板：
   - `apifox export --project 6629203 --branch 6336767 --format apifox --no-include-api-cases --output "$PRIVATE/project.json"`
   - `apifox mock list --project 6629203 --branch 6336767 > "$PRIVATE/mocks.json"`
   - 提供私有映射 JSON，将 17 条 HTTP Mock 与上述 SSE Mock 按 `preview:<endpointId>` 和 `page:DeviceEventList:<respId>` 绑定（禁止手改本地 `contract.json`），执行 `pnpm apifox:freeze`。
3. **双仓成对安装与跨仓校验**：核准 `review.json` 的 `EXPORT_SHA256` 后执行 `pnpm apifox:import`，生成前端 `contract.json`、`lock.json`、`apifox-cloud-index.json` 和后端发布包；后端仓经 `shared_contract.py --install` 安装同版副本。两仓各自推送同名 `contract/<version>` 分支向 `dev` 提交独立契约 PR，核对逐字节一致的 `contract.json` SHA-256 与 `Apifox cross-repository consistency` 通过后，再开始业务实现 PR。

### 6.2 页面离线场景与覆盖归属

页面场景使用正式共享快照绑定键，不手写本地业务 JSON。最小场景矩阵如下：

| 页面场景 | 对应契约场景键 / 流输入 | 必要断言 |
| --- | --- | --- |
| `main` | `types.success`、`page.success`、SSE `created`/`updated`/`ping`、`get.success` | 保留服务端列表顺序、详情 23 字段与列表一致、`created`/`updated` 触发回读、`ping` 空 `data:` 不产生业务行 |
| `empty` | `types.success`、`page.empty` | `items=[]`、`total=0`、空态提示不误报“无权限” |
| `unauthorized` | `page.unauthorized` / `get.unauthorized` / `types.unauthorized` | HTTP **`401 / 401`**（非 `600106`）、停止 SSE 连接、清理整页缓存并进入既有会话过期边界 |
| `forbidden` | `types.forbidden` / `page.forbidden` | HTTP `403 / 403`、不建立事件 SSE、清理整页缓存、不泄露资源存在性 |
| `invalid` | `page.invalid` | HTTP `400 / 600001`、非法时间/枚举/分页不产生副作用并正确展示 `msg` |
| `detail-not-found` | `get.notFound` | HTTP `404 / 404` 统一提示“事件不存在”，不区分不存在与越权 |
| `server-error` | `page.error` / `get.error` / `types.error` | HTTP `500 / 500`、列表错误可重试、详情回读失败保留旧版本并提示“更新待确认” |
| `reconnect-gap` | SSE 断线重连、`revision 1 → 3`、列表/详情回读 | 连接代次隔离、高版本回读更新、低/同版本丢弃、不伪造服务端补发 |
| `async-terminal` | `ACTIVE`、`UNKNOWN`、`ENDED`（含 `endedTime=null`/`durationMs=null` 回拨用例） | 不本地计算时长、不自动补结束时间、按服务端终态展示 |
| `diagnostic` | `occurredTime=null`、`timeSource=RECEIVED`、长 `sourceKey`/`originalType` | 默认折叠/展开、长值换行、无原始 XML 或凭据泄露 |

> 注：`device-event.v1.get.invalid`（`17931999`）、`device-event.v1.types.invalid`（`17932009`）及 SSE 未登录 `401 / 600106` / 非法前缀 `403 / 403` 在前端正常交互下受参数防呆与精确主题保护不会主动触发，由单元测试与后端 MockMvc 契约测试共同覆盖，并在交接单中明确标注覆盖归属。

### 6.3 共享文件交接记录

交接记录至少保存：Apifox 项目/分支/模块/目录、3 个 HTTP endpoint ID、17 条 HTTP Mock ID 与 SSE Mock ID、后端 PR #527 完整提交 SHA 与契约文件 SHA-256、`exportSha256`、`contract.json` SHA-256、`lock.json` 版本、前端候选完整 SHA、适用范围、实跑/未测项与回退版本。未执行的 `E01–E30`、`D01–D13` 及 MySQL/PostgreSQL 空库验证须如实标为 `designed_not_executed`。

## 7. 测试与独立 QA 选测清单

### 7.1 单元与纯函数

- `device-event` API：方法、精确路径、Bearer 由 `requestClient` 注入、透传 `suppressGlobalError: true`；`page` 请求体不含空串、纯空白、显式 `null` 或资源身份字段，`page`（1–100000）、`size`（1–100）、`deviceId`/`channelId`（1–64 且联动）、`from`/`to`（范围及 `from < to`）校验；`get`/`types` 不附带任何 query 参数；数值型业务码（`600001`/`401`/`403`/`404`/`500`）与 `msg` 正确提取。
- 时间格式化：保留 `0` 毫秒与合法负毫秒，仅 `null`/`undefined` 显示 `'-'`；`occurredTime=null` 显示 `timeSource=RECEIVED` 而不改写原字段。
- `revision` 比较：正则 `/^[1-9][0-9]*$/` 校验，用 `BigInt` 覆盖 `"2" < "10"`、超过 `Number.MAX_SAFE_INTEGER` 的大整数、非法值（`"0"`、`"01"`、`"-1"`、`"1.5"`）拒绝。
- 列表去重与保序：按 `eventId` 去重且**保留服务端返回的原始顺序**（同毫秒不同纳秒时不被客户端重排破坏）；原地更新仅接受更高 `revision`。
- 状态/模式与终态校验：`INSTANT/OCCURRED`、`DURATION/(ACTIVE|ENDED|UNKNOWN)`；`ACTIVE`/`UNKNOWN` 及 `endedTime=null` 的 `ENDED` 均不生成本地时长。

### 7.2 SSE composable（`useDeviceEventStream`）

使用 `FakeEventSource` 替身覆盖：

- 精确构造 `?topics=event.created%2Cevent.updated&token=...`，绝不发送 `topics=event` 或额外参数。
- 原生 `event.created`/`event.updated` 与带空 `data:` 行的 `ping` 解析；未知 event、缺少/非法 `id`、坏 JSON、**`id` 与 `data` 中 `eventId`/`revision` 不一致**、`eventType !== 'motion.detected'`、非法 `revision` 均丢弃并记录脱敏诊断。
- 相同 `${eventId}:${revision}` 重复帧只消费一次；低版本丢弃；跳版触发回读；不同 `eventId` 乱序互不干扰（含 E26 同源 A/B 并存）。
- 断连指数退避、连接代次隔离（旧 `EventSource` 回调全部忽略）、手动 `close()`、组件卸载释放及 `AbortController` 取消在途回读。
- 重连成功后触发列表/详情回读，`Last-Event-ID` 仅留诊断。
- 会话/token 变化、无 `Device:Device:Query` 权限码、以及 HTTP `401/403` 联动熔断立即关闭连接并清空状态。

### 7.3 页面与组件回放

- 按 `PAGES.md` 在 `apps/web-antd/tests/e2e/pages/registry.json` 登记 `DeviceEventList`（`domain: "device"`、`groups: ["Device"]`、`path: "/device/events"`），在 `apps/web-antd/tests/e2e/pages/device/DeviceEventList/` 放置 `contract.json`、`scenarios.json`、`flow.mjs`；同步更新 `page-routes.json`、`shared.json`（`eventTopics`）与 `page-suite.mjs`（含 `page-suite.test.mjs`）。
- 若抽屉或展示组件独立为可复用业务组件，同步登记 `component-registry.json` 的源文件、单测、契约与双视口场景。
- 覆盖第 6.2 节全部页面场景，以及桌面 `1440×900` 与窄屏 `390×844` 的可操作性、键盘导航、焦点归还、长值换行、抽屉 `Escape`/遮罩关闭与滚动边界。
- 功能回放不做视觉验收（默认 `replay=true`、`visual=false`）；截图仅用于定位，不自动改写基线；仅在用户明确要求时另做 `--visual` / `pnpm test:visual`。

### 7.4 必须如实记录的命令

开发自验（日常目标为 `dev` 的页面 PR，在 PR 正文单独填写 `Page-ID: DeviceEventList`）：

```sh
pnpm test:offline
pnpm test:pages:unit
pnpm test:pages:check --base origin/dev
pnpm test:components:unit
pnpm test:components:changed --base origin/dev
pnpm test:pages DeviceEventList
```

如变更冻结工具，另跑：

```sh
node --test scripts/freeze-apifox.test.mjs
```

独立 QA 在干净的同一完整 SHA、同版 `contract.json`/`lock.json` 与一致的 Node/pnpm/Chrome 环境下重跑同一范围，核对 `inputSha256`、`apifox.sha256`、`rendering.sha256` 与请求消费；报告分列应跑、实跑、通过、失败、错误、跳过与未覆盖项，不将 `E01–E30`/`D01–D13` 记为前端通过。

## 8. 分阶段实施与依赖顺序

### 阶段 0：Check 与拍板

- 确认菜单路径/权限、详情深链、诊断默认折叠、资源筛选边界与后端菜单交付责任（SSE 鉴权传输已由 PR #527 锁定）。
- 交付物为本方案确认记录，不修改业务代码。

### 阶段 1：共享契约快照独立 PR

- 在 Apifox `/api/v1/stream/events`（`468952922`）补齐 V1 SSE 正式 Mock 规则（与 PR #527 已落库的 17 条 HTTP Mock 配套）。
- 按 `docs/apifox-contract.md` 执行 `apifox:freeze` 与 `apifox:import`，前后端通过同名 `contract/<version>` 分支分别向 `dev` 提交同版 `contract.json`/`lock.json`（前端含 `apifox-cloud-index.json`）并过跨仓一致性检查。
- 契约 PR 不混入业务代码。

### 阶段 2：前端 API、错误适配与纯模型

- 新增 `src/api/device-event.ts`、更新 `src/api/index.ts`，解决 `request.ts` 数值 `code` 与 `msg` 透传，实现参数校验、时间格式化、`BigInt` revision 比较与服务端顺序保序去重纯函数及单测。
- 用同版离线快照核对请求路径、请求体与响应消费。

### 阶段 3：SSE 适配器与 E2E 流基础设施

- 实现 `useDeviceEventStream`（`EventSource` + query `token` + 精确主题 + 帧交叉校验 + HTTP 401/403 联动熔断 + 代次隔离）及全生命周期单测。
- 同步升级 `tests/e2e/page-suite.mjs` 点号主题校验与 `page-suite.test.mjs`。

### 阶段 4：列表、只读详情抽屉与页面回归

- 按 `voglander-management-forms` 规范实现列表页、筛选区、实时状态带、`EventDetailDrawer.vue` 与折叠诊断区。
- 在 `tests/e2e/pages/device/DeviceEventList/`、`registry.json`、`shared.json`、`page-routes.json` 完成页面登记与双视口功能场景。

### 阶段 5：开发自验、独立 QA 与交接

- 开发自验通过后冻结候选完整 SHA 与输入摘要。
- 独立 QA 在干净副本按同版输入复跑第 7.4 节范围并分别留证。
- 按第 10 节公共模板出具回执，如实标注后端前置依赖与未测项。

### 依赖关系

1. **契约先行**：阶段 1 双仓共享 `contract.json`/`lock.json` 合入 `dev` 后，前端才能提交业务 API 与页面 PR。
2. **后端平台前置依赖（不影响前端离线开发，但阻塞生产联调）**：
   - 后端 PR #527 第 09 节四项前置基础设施（换代登记身份、设备冻结时区、设备/通道与历史登记 ACL、跨节点 ONVIF 订阅租约）须另立契约并落地；
   - 后端 `SseController` / `SseEventBus` 须补齐非法 `event` 前缀 `403/403` JSON、`Cache-Control: no-store`、`X-Accel-Buffering: no`、`SseEvent.id` 及 `SseSubscriptionContext.sid` 撤销主动断连；
   - `Onvif-Proxy` 现网 `0.1.2` 与上游 `0.1.4` 均不满足无损输入门禁，新版本就绪前后端 ONVIF 正式事件入口保持关闭，前端不得绕过；
   - `Sip-Proxy 1.8.10` 升级前国标事件 `description` 固定为 `null`，且 NVR 子通道存在归属消歧约束；
   - 后端菜单需下发 `/device/events` 及 `Device:Device:Query` 绑定。
3. **前端可独立交付**：共享快照冻结后，前端基于离线 Apifox 快照与流夹具完成独立开发与独立 QA，不依赖后端服务启动。
4. **范围外授权**：真机、媒体、现场联调、压测、部署与发包均须另有明确授权。

## 9. 提交、PR、回退与风险

### PR 拆分（均先指向 `dev`）

1. **契约 PR（`contract/<version>` → `dev`）**：仅含 Apifox 生成的 `contract.json`、`lock.json`、`apifox-cloud-index.json` 及必要生成器测试。
2. **前端 API/SSE/E2E 基础设施 PR（`feat/...` → `dev`）**：类型、API client、错误解析适配、纯函数、`useDeviceEventStream`、`page-suite.mjs` 点号主题支持及单测。
3. **前端页面 PR（`feat/...` → `dev`，正文写 `Page-ID: DeviceEventList`）**：静态路由占位、列表页、详情抽屉、诊断组件、登记表及 `pages/device/DeviceEventList/` 离线回归。
4. **后端契约与业务 PR**：由后端仓独立推进（含 PR #527 契约基线、第 09 节前置契约、业务实现与菜单）。

### 回退

- 契约未一致：回退至旧 `lock.json`（`vog-shared-2bb23d7e933bc2a1`），不将 V1 业务代码合入 `dev`。
- 页面实现偏差：保留旧设备页与 `useSseEvents`，通过移除 `DeviceEventList` 菜单或回退页面 PR 关闭入口。
- SSE 不可用：断开事件主题连接，列表与详情仍可通过 HTTP 回读使用，绝不把旧 `device.*` 流伪装为 V1 事件。
- ONVIF SDK 不满足无损输入：保持后端 V1 ONVIF 采集关闭，前端如实展示空结果或已有国标事件，不加绕过开关。

### 风险与未决项

- **`EventSource` 无法读取 HTTP 状态码**：须严格执行“HTTP 401/403 联动熔断 + 连续断线健康探测”，防止失效会话后台空转重连。
- **`request.ts` 失败体解析差异**：未做 `suppressGlobalError: true` 与数值 `code`/`msg` 适配会导致错误文案回退及业务码丢失。
- **E2E 框架点号主题限制**：未同步更新 `page-suite.mjs` 会导致 `DeviceEventList` 无法通过 `test:pages:check`。
- **共享快照与 SSE Mock 尚未冻结**：旧快照 `vog-shared-2bb23d7e933bc2a1` 不含 V1 端点，且 `/api/v1/stream/events` 尚待补充 V1 SSE 正式 Mock 规则。
- **后端前置与 SDK 缺口**：第 09 节四项平台前置依赖、`Onvif-Proxy`（0.1.2 与 0.1.4 均不满足）无损输入门禁及 `Sip-Proxy 1.8.10` 限制尚未在后端完成，联调时间受此制约。
- **场景证据尚未执行**：`E01–E30`、`D01–D13`、MySQL/PostgreSQL 空库实跑、后端 MockMvc 与真实设备均未执行，不可写成已通过。

## 10. 跨仓交接回执模板

```text
候选 SHA: <前端完整提交 SHA>
JSON SHA256: <contract.json 原始字节 SHA-256>
需求与范围 | 设备感知事件 V1.0 前端只读列表、详情抽屉、诊断与事件流消费；不含写操作、资源授权管理与真实设备联调
仓库与角色 | Voglander 后端（PR #527 f4b2e5f57c15900feeb60da13dbcdfe1236b10bc）提供 HTTP/SSE/授权/事件状态；voglander-vben-frontend（基线 dev@e0764bd5a39632b388e48fb7c873c8989c4ccfdf）消费 HTTP/SSE 并提供页面
契约与兼容 | device-event-v1.0；3 个 HTTP endpoint（552102476/552102619/552102655）与 17 条 Mock（17931968-17932012）；HTTP 未登录 401/401，SSE 未登录 401/600106；HTTP 时间为 Unix 毫秒 int64；旧 device/live/alarm 主题保持原行为
开发自验 | 执行者、命令、输入版本、应跑/实跑/通过/失败/错误/跳过、证据路径
独立 QA | 干净候选 SHA、contract/lock SHA、rendering.sha256、命令、双视口结果、未覆盖项、结论
交接与回退 | Apifox 快照版本、后端 PR #527、前端 PR、菜单与平台前置依赖、回退 SHA、CI 链接
```

### 当前结论

本方案已对齐最新后端契约 PR #527（`f4b2e5f57c15900feeb60da13dbcdfe1236b10bc`）与前端当前 `dev` 基线（`e0764bd5a39632b388e48fb7c873c8989c4ccfdf`），可作为阶段 0 拍板与阶段 1 共享契约冻结的执行依据。进入业务实现前须确认菜单/详情/诊断/资源筛选四项产品边界，并完成含 SSE Mock 在内的双仓同版 `contract.json`/`lock.json` 安装。当前未执行任何业务测试、`E01–E30`、`D01–D13`、真实设备调用或后端服务验证。
