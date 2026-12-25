# Voglander 设备感知事件 V1.0 前端实施方案

> 方案范围：仅调研与实施设计，不修改业务代码、类型、Mock、配置、路由契约或菜单 SQL，不启动服务，不调用真实设备。
>
> 调研候选：前端工作树 `/Users/weidian/project/voglander/.worktrees/device-event-v1-frontend-plan`
>
> 分支与基线：`codex/device-event-v1-frontend-plan`，HEAD 与 `origin/main` 均为 `637cc6f8608eafe5d21b4c64a629554df7bf996d`，工作树干净。当前对话生成目录仅用于保存本方案。

## 0. Check 关键点

### 已核实

- 前端使用 `accessMode: 'backend'`。运行时菜单和权限路由来自 `/system/menu/permissions`，静态路由模块只提供开发期占位和组件映射。依据 `apps/web-antd/src/preferences.ts:19-25`、`apps/web-antd/src/router/access.ts:17-45`、`apps/web-antd/src/router/guard.ts:59-112`。
- 当前没有 `motion.detected`、`device-event`、`event.created` 或 `event.updated` 的 V1 业务 API、页面、类型或测试。仓内已有另一套设备/会话/告警 SSE 时间线元数据，不能与 V1 事件混用。
- 当前设备管理页为 `/device/list`，已有 `Device:Device:Query` 权限和设备级 SSE 刷新。依据 `apps/web-antd/src/router/routes/modules/device.ts:8-49`、`apps/web-antd/sql/device-menu-insert.sql:8-47`、`apps/web-antd/src/views/device/list.vue:169-207`、`apps/web-antd/src/views/device/data.ts:328-343`。
- 当前通用 SSE composable 服务于现有设备/会话/告警时间线，使用 URL `?token=`，将完整主题压缩成前缀订阅参数，按 `data.ts` 和领域字段自定义去重，固定 3 秒重连。依据 `apps/web-antd/src/composables/useSseEvents.ts:43-58`、`:64-82`、`:138-180`、`:184-214`。这与 V1 精确主题和 `<eventId>:<revision>` 线协议不兼容，不能直接复用为事件流实现。
- 当前临时 ONVIF PullPoint 面板可手动订阅、拉取、续订、退订并每 5 秒轮询，但这是会话级实验/诊断，不是 V1 系统级采集。依据 `apps/web-antd/src/api/media/OnvifEvent.ts:5-38`、`apps/web-antd/src/views/media/onvif/OnvifEventPanel.vue:20-120`、`:123-178`。
- 前端现有 Apifox 快照 `apps/web-antd/tests/e2e/apifox/contract.json` 的版本为 `vog-shared-2bb23d7e933bc2a1`，`lock.json` 的 `exportSha256` 为 `f033d2ba9f56102f1b240d746b806f2f180c06e8e3c1ae4df74a34102c3bff62`，没有 V1 三个新端点。它不能被标记为 V1 共享契约。
- 后端契约目录 `docs/contracts/device-event/v1` 的 `MANIFEST.json` 标记 `awaiting_frontend_export_and_lock_install`，场景 `E01-E30`、`D01-D13` 为 `designed_not_executed`。`apifox-openapi.json` 的 SHA-256 为 `eab47b084ecfc97b0a931e702b437814a40fc38c0293fd2fcded3b1ea8f186c2`。`SHA256SUMS` 当前列出三份 SQL，OpenAPI 摘要由 README 与 MANIFEST 记录。

### 需要用户确认的事项

1. **菜单位置**：默认放在“设备管理”下，路径拟为 `/device/events`，名称拟为 `DeviceEventList`，复用 `Device:Device:Query`。是否采用这一入口和权限码，还是需要单独的 `Device:Event:Query`？
2. **详情形态**：默认使用列表行点击打开详情抽屉，保持列表与详情同一字段集合。是否要求可复制的深链接详情路由？若要求，需要额外登记隐藏页面和菜单路由。
3. **诊断可见范围**：默认仅展示契约允许的 `sourceKey`、`originalType`、`timeSource`、`revision`、状态和时间，不展示登记身份、去重键、订阅代次、原始 XML、凭据、URL userinfo 或内部授权结果。是否需要把 `sourceKey`/`originalType` 默认折叠？
4. **资源筛选**：V1 没有“授权资源列表”接口，且请求不得携带 `siteId`、`registrationId`、`channelRegistrationId`。默认只提供服务端过滤的 `deviceId`、`channelId` 输入，不做客户端资源树或权限管理页。若需要资源选择器，需先增加并冻结独立接口。
5. **SSE 鉴权传输**：V1 规定事件主题精确匹配和动态授权，但连接鉴权沿用现有 SSE 契约。当前前端 `EventSource` 使用 URL token。后端需确认 V1 继续使用 URL token，还是提供可带 Bearer header 的流式方案。确认前不得写死新实现。
6. **后端菜单交付**：后端是否在业务仓新增菜单、`Device:Device:Query` 绑定和动态路由快照？前端不会在本轮修改后端权威菜单或 SQL。

## 1. 契约事实基线

### 1.1 HTTP

后端契约 `docs/contracts/device-event/v1/README.md:236-260` 与 `apifox-openapi.json` 冻结了三条只读端点。

| operationId | 方法 | 路径 | 前端封装计划 | 正式场景键 |
| --- | --- | --- | --- | --- |
| `device-event.v1.page` | POST | `/api/v1/events/page` | `listDeviceEvents` | `device-event.v1.page.success`、`.empty`、`.invalid`、`.unauthorized`、`.forbidden`、异常 |
| `device-event.v1.get` | GET | `/api/v1/events/{eventId}` | `getDeviceEvent` | `device-event.v1.get.success`、`.notFound`、`.unauthorized`、`.forbidden`、异常 |
| `device-event.v1.types` | GET | `/api/v1/events/types` | `getDeviceEventTypes` | `device-event.v1.types.success`、`.unauthorized`、`.forbidden`、异常 |

三个接口均使用 `Authorization: Bearer <token>`，功能权限是 `Device:Device:Query`，资源范围由服务端按事件保存的历史登记身份计算。请求不得携带资源授权字段。HTTP 失败映射为 400/600001、401/600106、403/403、404/404、500/500，失败体只有 `code` 与 `msg`。依据 README `:256-260`、`:320-372`。

分页请求允许 `page`、`size`、`deviceId`、`channelId`、`protocol`、`eventType`、`eventMode`、`status`、`from`、`to`。默认 `page=1`、`size=20`，`size` 限制 1–100，`channelId` 必须带 `deviceId`，时间范围是 `[from,to)` 的有符号 64 位 Unix 毫秒。空串、显式 `null`、未知枚举、非法范围必须按 400/600001 处理。依据 README `:248-250` 与 OpenAPI request schema。

### 1.2 事件线字段

列表项和详情 `data` 字段集合必须完全相同。以下字段在前端类型中保持契约名称，不改成数据库列名，不把 `revision` 转为 number 传输。

- 身份与来源：`eventId`、`eventType` 固定为 `motion.detected`、`eventName`、`eventMode`、`status`、`revision`、`sourceType=DEVICE`、`protocol`、`deviceId`、`channelId`。
- 快照与诊断：`deviceName`、`channelName`、`sourceKey`、`originalType`、`description`、`sourceLevel`。可空字段保留 `null`，不使用空串、0 或设备号填补。
- 时间：`occurredTime`、`receivedTime`、`updatedTime`、`lastObservedTime`、`endedTime` 使用 Unix 毫秒整数或 `null`。`timeSource` 是 `DEVICE` 或 `RECEIVED`。`durationMs` 是非负整数或 `null`。
- `revision` 以十进制字符串接收，比较时使用安全的十进制整数比较函数，禁止字典序比较。

契约要求服务器计算 `durationMs`。客户端不得以当前时间减去 `occurredTime` 推导活动时长。`occurredTime` 为空时，检索和列表排序回退到 `receivedTime`。按检索时刻降序，同一时刻按 `eventId` 字典序降序。一次请求没有跨请求快照保证，客户端必须按 `eventId` 去重。依据 README `:150-172`、`:250-254`。

### 1.3 SSE

V1 复用 `GET /api/v1/stream/events` 的既有长连接，事件主题只允许精确的 `event.created`、`event.updated`。`topics=event`、`event.*`、`event.created.*` 都必须按 403/403 处理。响应为 `text/event-stream`、`Cache-Control: no-store`、`X-Accel-Buffering: no`、UTF-8。依据 README `:262-270`。

帧格式只信任以下原生 SSE 字段：

```text
event: event.created
id: <eventId>:<revision>
data: {"eventId":"...","eventType":"motion.detected","revision":"1"}
```

`event.updated` 使用相同 data 形状，`ping` 仅为 `event: ping`，不带业务数据。SSE data 不是详情对象，前端收到创建/更新后必须回读列表和详情。`Last-Event-ID` 仅用于诊断记录，不触发服务端补发。提交前不得显示帧，投递失败不回滚服务端事件。依据 README `:264-278`、`:370-387`。

## 2. 现有前端基线与新增边界

### 2.1 已存在且可复用

| 领域 | 真实文件/符号 | 事实与限制 |
| --- | --- | --- |
| Bearer HTTP | `src/api/request.ts:37-76` `createRequestClient` | request interceptor 从 `useAccessStore().accessToken` 写 `Authorization`，并保存 `sessionId`。新 HTTP API 应直接用 `requestClient`，不要手写 token。 |
| 401 会话保护 | `src/api/request.ts:96-138` | 刷新与重试按 `currentSession()` 隔离，旧会话不能重放到新登录用户。事件页请求必须沿用这一边界。 |
| API 导出 | `src/api/index.ts:1-6` | 需要新增 domain export，但本轮只记录计划。 |
| 动态菜单 | `src/api/core/menu.ts:9-19`、`src/router/access.ts:17-45` | 后端菜单决定运行时入口。前端静态路由不是权限来源。 |
| 设备权限码 | `src/views/device/data.ts:328-343`、`src/views/device/list.vue:214-305` | `Device:Device:Query` 已用于列表、详情、通道钻取。新页应复用这一只读码，服务端仍负责最终授权。 |
| 设备列表表格 | `src/views/device/list.vue:120-207` | `useVbenVxeGrid`、筛选 schema、分页和 `query()` 可作为表格工程参照，但设备事件字段与排序语义另行实现。 |
| 时间显示先例 | `src/views/device/data.ts:12-14`、`:293-319` | 现有 `formatMs` 使用本地 `Date`，空值为 `-`。事件页要保留毫秒输入和 null 语义，建议增加明确的 `formatEventTime`，不要把 `0` 当成空值。 |
| 通用 SSE | `src/composables/useSseEvents.ts:58-214` | 有生命周期、重连、关闭、卸载释放和测试替身，但主题压缩、旧去重和 payload 假设不能用于 V1。 |
| 现有设备事件元数据 | `src/components/device-event-topics.ts:1-50`、`src/views/device/modules/device-detail.vue:11-55`、`src/components/SipTimeline.vue:1-98` | 已有 `device.*`、`session.*`、`alarm.*` 主题标题、颜色和设备详情时间线。它消费的是通用 `LabEvent`，不含 V1 `motion.detected` 事件状态和 revision。 |
| 协议实验室基线 | `apps/web-antd/tests/e2e/page-routes.json:64-70` | 当前快照明确 `/protocol-lab/gb28181` 与 `/protocol-lab/onvif` 已下线，由独立 `device-simulator` 承接。对应源码和回归资产已从本 HEAD 删除，不能把旧页面当作 V1 复用入口。 |
| SSE 测试替身 | `src/composables/__tests__/useSseEvents.test.ts:30-293` | 可复用 FakeEventSource 测试思路，需新增 V1 精确主题与帧语义测试。 |
| ONVIF 临时诊断 | `src/api/media/OnvifEvent.ts:5-38`、`src/views/media/onvif/OnvifEventPanel.vue:69-120` | 仅作为“当前会话 PullPoint”参照，不能改造成系统级 V1 事件入口。 |
| 页面回归框架 | `tests/e2e/PAGES.md:129-155`、`tests/e2e/pages/registry.json:183-236` | 页面需登记 Page-ID、菜单归属、双视口、契约响应、请求断言与交互步骤。当前 DeviceList/DeviceChannelList 已登记，协议实验室已列入 excluded。 |

### 2.2 明确待新增

以下是实现阶段的建议文件，当前均不存在，列为新增边界而非既存事实。

- `apps/web-antd/src/api/device-event.ts`：`DeviceEventApi` 类型、三个 HTTP 函数、请求/响应字段断言辅助。
- `apps/web-antd/src/composables/useDeviceEventStream.ts`：V1 专用 SSE 适配器。精确订阅主题，解析原生 SSE，维护连接代次、重连和释放。
- `apps/web-antd/src/views/device-event/list.vue`：列表页，筛选、分页、实时更新和空/错误状态。
- `apps/web-antd/src/views/device-event/data.ts` 或 `state/event-model.ts`：纯函数，状态/时间格式化、revision 比较、列表去重与排序辅助。
- `apps/web-antd/src/views/device-event/components/EventStatusTag.vue`、`EventTimeCell.vue`、`EventDiagnostics.vue`：可单测的显示组件。若实现为列表页内部模板，则不登记为独立组件，但仍需页面断言。
- `apps/web-antd/src/views/device-event/modules/EventDetailDrawer.vue`：详情抽屉。字段集合与列表行一致，诊断区折叠。
- `apps/web-antd/src/views/device-event/__tests__/`：API、纯函数、composable、页面状态测试。
- `apps/web-antd/tests/e2e/pages/device-event/`：`flow.mjs`、场景和页面专属契约引用。`tests/e2e/pages/registry.json` 增加 `DeviceEventList`，`page-routes.json` 增加真实路由快照。
- 后端菜单由后端仓负责新增。若前端参考 SQL 需要同步，必须单独提交菜单/契约变更，不与业务页面实现混合。

## 3. 页面和交互边界

### 3.1 默认页面结构

默认采用一个“设备感知事件”列表页和一个详情抽屉，不增加 V1 未定义的写操作。

1. **筛选区**
   - `deviceId`、`channelId`、`protocol`、`eventType`、`eventMode`、`status`、`from`、`to` 对应契约字段。
   - `channelId` 没有 `deviceId` 时前端提示并不发请求。其余参数不把空字符串或显式 `null` 发给服务器。
   - `eventType` 从 `GET /api/v1/events/types` 初始化，只显示服务端返回的 `motion.detected`。若类型请求失败，保留可读错误状态，不伪造额外类型。
   - 时间控件只产出 Unix 毫秒整数，范围按含起点、不含终点发送。显示控件可以是本地时区，但请求值不能是 ISO 字符串。

2. **列表区**
   - 表格字段建议为发生/接收时间、设备、通道、协议、模式、状态、版本、持续时长、操作。
   - 发生时间为空时显示“未知（按接收时间排序）”或等价清晰文案，同时展示接收时间。不能把接收时间写回 `occurredTime`。
   - `ACTIVE` 不显示正在增长的本地时长，`UNKNOWN` 和未闭合事件的 `durationMs` 显示空值；只有契约给出的 `durationMs` 才显示时长。
   - 同一时间的顺序采用服务器返回顺序。客户端刷新、SSE 回读或翻页合并时按 `eventId` 去重，再按 `searchTime = occurredTime ?? receivedTime` 降序、`eventId` 字典序降序稳定展示。
   - 列表只显示有权事件。空列表代表当前筛选下无匹配，不能提示“无权限”或猜测存在被隐藏记录。

3. **详情抽屉**
   - 点击列表行后用 `GET /api/v1/events/{eventId}` 回读当前版本，不直接把 SSE data 当详情。
   - 详情字段集合必须与列表项完全一致，不能追加 `registrationId`、`siteId`、`dedupKey`、`subscriptionEpoch`、原始 XML、诊断日志或授权判定。
   - 诊断区可折叠展示 `sourceKey`、`originalType`、`timeSource`、`description`、`sourceLevel`，长字符串换行，不解析 XML，不暴露凭据。
   - 404 统一显示“事件不存在”，不区分不存在和越权。401/403 显示会话/权限状态，关闭详情并清理实时缓存中的该事件。

4. **实时状态带**
   - 连接状态只显示“连接中、已连接、重连中、连接失败”以及最近一次回读结果。不能把“未收到帧”解释成设备离线或无权限。
   - 收到 `event.created` 先回读详情或列表，再合并完整事件。收到 `event.updated` 只接受更高 revision，详情回读失败保留旧版本并显示“更新待确认”，不猜测终态。
   - 断线、重连成功、revision 跳跃或检测到列表缺口时回读列表和受影响详情。服务器不补发历史，客户端不伪造补发成功。

### 3.2 授权资源边界

- 页面入口和按钮可用性可用 `hasAccessByCodes(['Device:Device:Query'])` 做早期体验判断，但这不是安全边界。
- 三个 HTTP 接口和 SSE 帧均由服务端按历史登记身份授权。客户端不能把当前设备名称、设备编号复用、站点或通道选择器当作授权判断。
- V1 没有资源树或授权资源查询接口。页面不新增 `siteId`、`registrationId`、`channelRegistrationId` 请求字段，不缓存或展示这些字段。
- 设备/通道删除后的历史事件是否可见由历史授权决定。前端只显示服务端返回结果。
- 用户撤权或会话换代后，旧缓存不继续展示实时变化。关闭连接、清理事件状态，再按新会话重新走菜单与列表请求。

### 3.3 非目标

- 不在事件页发起 ONVIF `subscribe/pull/renew/unsubscribe`。
- 不新增告警确认、抓拍、录像、算法、跨协议融合或旧 `alarm.new` 行为。
- 不提供设备登记、凭据管理、资源授权管理、原始 XML 查看或诊断日志下载。
- 不把页面回放、截图或前端单测描述成后端 E01–E30、D01–D13 已执行。

## 4. SSE 建连、消费和释放方案

### 4.1 适配器原则

新建 `useDeviceEventStream`，不要修改 `useSseEvents` 的既有主题压缩和去重语义。适配器在后端确认鉴权传输后选择连接实现：

- 若沿用当前 `EventSource` URL token，严格发送 `topics=event.created,event.updated`，不调用前缀压缩函数。
- 若 V1 要求 Bearer header，使用可发送 header 的 fetch 流实现或后端提供的现有客户端能力。不能为了复用 `EventSource` 把 Bearer 放入未约定的 query 参数。
- 两种实现都必须按原生 SSE 解析 `event`、`id`、`data`、空行分帧，支持 `ping` 无 data。未知事件名、缺少 id、data 非单行 JSON 或 JSON 不是规定三字段时记录脱敏错误并丢弃业务合并。

### 4.2 连接状态和鉴权

- 建连前检查当前登录会话和 `Device:Device:Query`。权限码缺失时页面显示无权限，不建立事件主题连接。
- 连接 URL/headers 只带当前会话凭据和精确主题，绝不带设备、通道、登记身份或资源范围参数。
- 连接上下文保存 `sessionGeneration`。`currentSession()` 改变、token 改变、用户登出或组件卸载时立即关闭旧连接，取消重连定时器和待处理回读。
- 401/403 连接失败时不无限重试。401 交给既有登录过期流程，403 显示无权限并停止事件主题连接。网络错误可重试。

### 4.3 断连、重连和重连代次

- 每次 `connect()` 递增 `connectionGeneration`，所有 `open`、`message`、`error` 回调捕获自己的代次。代次不匹配的回调一律忽略。
- 网络断连采用有上限的退避，例如 1s、2s、4s、8s、16s、30s，成功打开后退避重置。该数值属于前端实现选择，不改变契约，不把退避时间当作设备状态。
- 关闭连接前清理 EventSource/fetch reader、AbortController、回读请求、定时器和待合并事件。组件卸载后不得再更新 Vue 状态。
- 重连成功先回读当前筛选列表，再恢复帧消费。`Last-Event-ID` 仅记录到脱敏诊断上下文，不传给服务端要求补发。
- 多节点 Redis 丢帧由列表/详情回读恢复。前端不宣称 SSE 必达，也不把本地重连次数写入事件状态。

### 4.4 顺序、去重和缺口

- 解析 `id` 必须严格匹配 `<eventId>:<revision>`。revision 用十进制安全整数比较，禁止 `"10" < "2"` 的字符串比较。
- 去重键为 `eventId + revision`。同一键重复帧不触发回读、不刷新列表、不重复提醒。
- 低于或等于缓存 revision 的帧丢弃。高于缓存 revision 一步以上视为 revision gap，先回读列表和详情，再以详情当前 revision 合并。
- 不同 eventId 的帧可以乱序到达。每个 eventId 独立维护最高 revision，列表总体顺序仍按契约检索时刻和 eventId 排序。
- `event.created` 只作为“可能新建”的提示，最终以列表/详情 HTTP 为准。`event.updated` 只作为“可能更新”的提示，不能从三字段 data 推导状态、结束时间或时长。
- 回读请求有自己的 `readGeneration`。筛选变化、详情切换或会话变化后，旧响应不得覆盖新状态。

### 4.5 异步终态和错误展示

- `ACTIVE`、`ENDED`、`UNKNOWN` 是服务端终态/中间态语义。客户端不得把 `UNKNOWN` 自动改成 `ENDED`，不得以断线时刻补结束时间。
- 详情回读失败时保留最后一个已确认版本，标注“更新待确认”，并提供重新读取。不能以 SSE data 填充缺少的字段。
- 非法帧、过期代次、动态授权拒绝、来源不可见、ONVIF 诊断异常只展示脱敏提示或连接状态，不展示原始 XML、地址、认证信息和内部登记值。

## 5. ONVIF、GB28181、状态和诊断的前端处理

### 5.1 ONVIF 无损输入限制

契约要求服务端从原始 XML 或等价的有序无损对象取得命名空间 URI、`PropertyOperation`、重复的 `Source`、`Key` 和属性值。只保留单值 Map、去前缀短名、拉取次数或已解析布尔值都必须拒绝正式入口。允许的主题为规范 URI 下的 `RuleEngine/CellMotionDetector/Motion` + `IsMotion` 与 `VideoSource/MotionAlarm` + `State`。`PropertyOperation` 只接受大小写精确的 `Initialized`、`Changed`、`Deleted`。布尔值先按 XML Schema `whiteSpace=collapse`，再接受小写 `true`、`false`、`1`、`0`。超过 Source 64、Key 64、诊断属性 128、名称/值 256 Unicode 字符、主题 8 段/512 字符预算时整条拒收并记录 `OVERSIZE`。依据 README `:69-91`、`:128`、`:622-633`。

前端只消费服务器已经归一化的 `protocol=ONVIF`、`sourceKey`、`originalType`、状态和安全诊断字符串。前端不解析 XML、不猜命名空间、不把 `tns1` 短名转 URI、不拼接 source fingerprint，也不提供绕过 SDK 的输入框。现有 `OnvifEventPanel` 仍是临时 PullPoint 诊断，必须与 V1 页面文案分开。

### 5.2 GB28181 映射

只有嵌套 `Notify.Alarm` 同时满足 `AlarmMethod=5` 和 `Info.AlarmType=2` 才是 V1 `motion.detected`。前端不读取顶层数字、描述或历史查询回复来猜测事件类型。`originalType` 应按契约固定文本显示，例如 `GB28181/Notify.Alarm;AlarmMethod=5;Info.AlarmType=2`。设备时间缺失或不可信时，事件仍可有 `occurredTime=null`、`timeSource=RECEIVED`，前端显式显示时间来源。

### 5.3 状态机呈现

| 契约值 | 推荐文案 | 交互 |
| --- | --- | --- |
| `INSTANT/OCCURRED` | 已发生 | 结束时间、持续时长为空 |
| `DURATION/ACTIVE` | 进行中 | 显示可信开始/最后观测时间，持续时长不本地增长 |
| `DURATION/ENDED` | 已结束 | 显示服务器给出的 `endedTime` 和 `durationMs` |
| `DURATION/UNKNOWN` | 状态未知 | 结束时间和时长为空，保留最后确认观测时间 |

`SNAPSHOT`、`Initialized`、空拉取、订阅重连和快照同步不会创建事件或结束活动记录。前端只能展示 HTTP 回读后的当前状态，不能把收到一帧快照当作事件变更。

### 5.4 迟到、并发和重连

前端面对迟到帧只按 eventId/revision 丢弃旧版本，不能以到达顺序覆盖新版本。A 事件的恢复不能依据“当前唯一 ACTIVE 槽”结束 B，详情回读由服务端按关联键决定。跨观测中断后，旧 `UNKNOWN` 只有服务端有同次标识和可靠跨中断顺序时才会变为 `ACTIVE`/`ENDED`。新订阅第一份快照只建立新基线，不续接旧事件。前端不暴露 `captureEpoch`、`subscriptionEpoch` 或 `correlationKey`，只显示服务端返回的公开状态和 revision。

## 6. Apifox V1、共享快照和离线 Mock

### 6.1 前置契约工作

后端契约 PR #527 已冻结文档、三库 DDL、OpenAPI 导出和清单，但共享 `contract.json`/`lock.json` 尚未按 V1 交接。实现前由契约维护者在 Apifox Voglander 项目 `6629203`、分支 `6336767`：

1. 回读三个 operationId 的方法、路径、Bearer、权限、请求 JSON schema、可空字段、排序和正式示例。
2. 为三个端点保留成功、空结果、未登录、无权限、非法参数和 500 场景。`get` 还要有 404，`types` 要拒绝未知查询参数。
3. 保留 SSE 样例键 `device-event.v1.sse.created`、`.updated`、`.ping`。这些是流帧样例和前端回放键，不把 SSE 当成 HTTP endpoint 响应。
4. 所有正式响应固定、脱敏、禁用 Mock.js 和模板。历史回放/故障注入必须带 `replayOnly`，不得作为契约通过依据。
5. 在仓库外私有目录运行 `apifox export`、`pnpm apifox:freeze`，确认审核导出 SHA 后运行 `pnpm apifox:import`。完整导出、Mock 清单、真实响应和凭据不得进 Git。
6. 前后端各自安装同一版本的 `contract.json`、`lock.json` 和云端选择索引，逐字节核对 `contract.json` SHA-256 与 `lock.json.sha256`、导出 SHA 与交接记录。跨仓一致性检查通过前不进入业务实现 PR。

执行命令按 `docs/apifox-contract.md:16-75` 的模板，必须在仓库外目录运行。当前前端快照版本和 V1 OpenAPI 摘要不同，不能把旧 `lock.json` 复用成 V1。

### 6.2 页面离线场景

页面场景使用正式场景键和同版共享快照，不手写本地业务 JSON。建议最小场景映射：

| 页面场景 | HTTP/流输入 | 必要断言 |
| --- | --- | --- |
| `main` | page.success、types.success、SSE created/updated/ping、get.success | 列表排序、详情字段一致、created/update 回读、ping 无业务行 |
| `empty` | page.empty | 空数组、total=0、无权限提示、不建立错误状态 |
| `unauthorized` | page/get/types 401 | 401/600106、停止事件连接、清理缓存并进入会话过期边界 |
| `forbidden` | 403 + 无效主题 403 | 菜单/页面只读或无权限、无事件帧展示、不泄漏资源存在性 |
| `invalid` | page.invalid | 400/600001、非法时间/枚举/分页不产生副作用 |
| `detail-not-found` | get.notFound | 404/404 统一文案，不区分越权/不存在 |
| `reconnect-gap` | SSE error、重连、revision 1→3、详情回读 | 代次隔离、列表/详情回读、低版本丢弃、无服务端补发假象 |
| `async-terminal` | ACTIVE→UNKNOWN→ENDED 或 ACTIVE→ENDED 的 get/page 回读 | 不本地计算时长、不补结束时间、终态按服务器字段展示 |
| `diagnostic` | `occurredTime=null`、`timeSource=RECEIVED`、sourceKey/originalType 长值 | 脱敏展示、换行、无原始 XML/凭据 |

SSE 离线夹具必须用原生帧顺序和单行 data，不能把详情对象塞进帧来让页面“方便通过”。操作、时序、重复调用、回读次数和功能断言写在页面 flow/scenarios 中。

### 6.3 共享文件交接记录

交接记录至少保存：项目/分支、三个 endpoint ID、HTTP 场景 ID、SSE 样例键、导出 SHA-256、`contract.json` SHA-256、`lock.json` 版本、前端候选完整 SHA、后端候选完整 SHA、适用范围、实跑/未测项和回退版本。当前 V1 场景和三库 DDL 尚未执行，交接中必须写 `designed_not_executed`，不能写“通过”。

## 7. 测试与独立 QA 选测清单

### 7.1 单元与纯函数

- `device-event` API 调用方法、精确路径、Bearer 由 `requestClient` 注入，`page` body 不含空字符串、显式 null 或资源身份字段。
- 时间格式化保留 `0` 毫秒为合法时间，`null` 仍为空值。`occurredTime=null` 时显示接收时间来源但不改变对象。
- `revision` 十进制字符串比较，覆盖 2/10、前导非法值、重复 revision、跨 eventId。
- 列表合并按 eventId 去重，更新只接受更高 revision，排序按 `occurredTime ?? receivedTime` 和 eventId。
- 状态/模式组合校验，`INSTANT` 只允许 `OCCURRED`，`DURATION` 支持 `ACTIVE`、`ENDED`、`UNKNOWN`。
- `durationMs=null`、`UNKNOWN`、缺少可信时间时不生成本地时长。

### 7.2 SSE composable

用 FakeEventSource 或 fetch reader 替身覆盖：

- 精确发送 `event.created,event.updated`，不发送 `topics=event`。
- 原生 created/updated/ping 解析、无 data ping、未知 event、非法 id、坏 JSON。
- 相同 eventId/revision 重复帧只消费一次，低 revision 不回退，高 revision 触发回读。
- eventId A/B 乱序独立维护 revision，revision 2→10 数值顺序正确。
- 断连重连、退避、连接代次、旧 EventSource 回调、手动 close、组件卸载释放。
- 重连后列表/详情回读，`Last-Event-ID` 仅诊断，不能触发本地补发。
- token/session 变化、401、403、网络错误的停止/恢复策略。

### 7.3 页面和组件回放

在 `tests/e2e/pages/registry.json` 登记 `DeviceEventList`，`groups` 为 `Device`，入口为真实菜单路径，页面目录拟为 `tests/e2e/pages/device-event/`。若详情抽屉独立成业务组件，则在 `component-registry.json` 登记源文件、单测、契约依赖和双视口场景。页面场景必须包含：

- 首屏成功、筛选、分页、空结果、末页之后仍保留 total。
- 未登录、无功能权限、资源越权、详情不存在统一 404。
- 非法参数、显式 null、空字符串、未知枚举和 from/to 无效范围。
- 事件 created/updated、重复事件、断线重连、revision 跳跃、顺序乱序。
- ACTIVE、ENDED、UNKNOWN、不可用设备时间、服务器 durationMs。
- 诊断异常提示和权限拒绝，不显示敏感字段。
- 设备、通道、协议和时间字段在桌面 1440×900 与窄屏 390×844 的可操作性、焦点、可见性和滚动边界。

功能回放不做视觉验收。截图仅供定位，除非用户另行要求，不运行视觉比较或更新基线。

### 7.4 必须如实记录的命令

开发自验计划：

```sh
pnpm test:offline
pnpm test:components:unit
pnpm test:components:changed
pnpm test:pages DeviceEventList
```

如修改冻结工具，另跑：

```sh
node --test scripts/freeze-apifox.test.mjs
```

独立 QA 在干净的同一完整 SHA、同版 `contract.json`/`lock.json`、相同 Node/pnpm/Chrome 环境重跑同一范围，核对 `inputSha256`、`contractSha256`、`rendering.sha256` 和请求消费。报告分列应跑、实跑、通过、失败、错误、跳过、未覆盖，不把当前未执行的 E01–E30/D01–D13 记为前端通过。

## 8. 分阶段实施与依赖顺序

### 阶段 0：Check 与拍板

- 确认菜单路径/权限、详情深链、诊断默认折叠、资源筛选边界和 SSE 鉴权传输。
- 后端确认菜单交付责任、SSE exact-topic 认证、事件动态授权、提交后投递和 Redis 多节点门禁。
- 交付物是本方案确认记录，不修改代码。

### 阶段 1：契约快照独立 PR

- Apifox 维护者完成三个 HTTP endpoint、正式样例、SSE 样例键和脱敏固定响应。
- 前后端分别生成同版 `contract.json`/`lock.json`，记录 SHA-256，运行离线锁校验和跨仓一致性检查。
- 契约 PR 不混入页面、API client 或路由实现。前端当前 `vog-shared-2bb23d7e933bc2a1` 快照仍不含 V1 三个端点，需由 Apifox 重新冻结和安装，不能原地手改。

### 阶段 2：前端 API 与纯模型

- 新增 `src/api/device-event.ts` 与 export，定义线字段和分页请求类型。
- 新增纯函数测试，先覆盖时间、状态、revision、去重、排序和错误映射。
- 用同版 Apifox 离线输入验证请求路径、body 和响应消费，不启动后端。

### 阶段 3：SSE 适配器与页面状态

- 在 SSE 鉴权传输确认后实现 `useDeviceEventStream`，不改通用 `useSseEvents`。
- 实现连接代次、回读、低版本丢弃、缺口恢复、会话失效释放和脱敏错误状态。
- 以固定帧替身覆盖所有连接生命周期测试。

### 阶段 4：列表、详情和诊断 UX

- 实现列表、筛选、分页、状态/时间单元格、详情抽屉和诊断折叠。
- 只显示服务端授权结果，禁止增加资源身份字段和 ONVIF 原始输入入口。
- 接入 `DeviceEventList` 页面登记、菜单回放、双视口功能场景和必要组件登记。

### 阶段 5：开发自验、独立 QA 与交接

- 开发自验完成后冻结候选完整 SHA 和输入摘要。
- 独立 QA 从干净候选按同版输入重跑 API、SSE、页面和组件选测，分别留证。
- 按公共模板回执，列出后端依赖、SSE 鉴权确认、未测真实设备/联调/部署项和回退 SHA。

### 依赖关系

1. Apifox 三端点和正式样例冻结后，前端才能提交业务 API 与页面实现。
2. 后端菜单和 SSE 鉴权/精确主题行为确认后，页面入口和 stream adapter 才能签收。
3. 后端 ONVIF 正式入口必须满足无损 XML/SDK 输入门禁。客户端 0.1.2 不满足时，后端应保持 V1 事件入口关闭或拒收，前端不能通过临时 PullPoint、短名或本地解析绕过。
4. 前端可先用固定 Apifox/流夹具独立开发，不需要等待后端完整实现，也不需要启动真实服务。
5. 真机、媒体、现场联调、压测、部署和发包不属于本方案默认验收范围，需单独授权和交接。

## 9. 提交、PR、回退和风险

### PR 拆分

1. **契约 PR**：只含 Apifox 生成的脱敏 `contract.json`、`lock.json`、云端选择索引和必要校验，不含业务代码。
2. **前端 API/状态 PR**：类型、API client、纯函数、SSE adapter 和单测，使用已合入的共享契约。
3. **前端页面 PR**：路由占位、菜单对接、列表/详情/诊断组件、页面场景与登记。若后端菜单仍未合入，保留离线入口测试并标记待联调。
4. **后端业务 PR**：HTTP、事件状态机、授权、SSE 动态投递和 ONVIF/GB28181 适配由后端仓独立提交。后端契约 PR 与业务实现 PR 分离。

### 回退

- 契约未一致：回退到当前前端 `lock.json` 的旧共享版本，不把 V1 API 代码合入 `dev`。
- 页面实现出现偏差：保留旧设备页和通用 SSE，不修改旧主题；通过移除 `DeviceEventList` 菜单或回退页面 PR 关闭入口。
- SSE 不可用：停止事件主题连接，列表/详情仍可按 HTTP 回读；不能把旧 `device.*` 流伪装成 V1 事件。
- 后端 ONVIF SDK 不满足无损输入：维持 V1 采集关闭/拒收，前端展示不可用或未启用状态，不增加绕过开关。

### 风险与未决项

- **SSE 鉴权未完全落到新契约**：当前前端是 URL token，V1 文档要求沿用当前行为但未在新 OpenAPI 中描述。必须由后端确认，避免前端采用错误传输。
- **精确主题与现有前缀 helper 冲突**：直接复用 `useSseEvents` 会发送被契约拒绝的 `topics=event`，必须新建适配器。
- **当前共享快照为旧版**：旧 `contract.json` 有 635 个端点和既有 `/api/v1/stream/events`，但没有 V1 三个事件端点。必须重新冻结和安装，不能手改本地 JSON。
- **资源树缺失**：V1 只定义服务端资源过滤，不定义授权资源列表。若产品要求资源选择器，需要另发契约。
- **异步终态仅由后端确认**：SSE data 只有三字段，所有公开状态、时间和时长必须回读 HTTP，网络失败时只能保留旧版本和待确认提示。
- **ONVIF 0.1.2 限制**：契约明确当前客户端普通拉取缺少 `PropertyOperation`、Source、Key 和重复项。前端不得通过 UI 或本地转换掩盖这一提供方缺口。
- **场景证据尚未执行**：E01–E30、D01–D13、三库执行、后端 MockMvc、真实设备和跨仓联调都不能在本方案中写成通过。

## 10. 跨仓交接回执模板

```text
候选 SHA: <前端完整提交 SHA>
JSON SHA256: <contract.json 原始字节 SHA-256>
需求与范围 | 设备感知事件 V1.0 前端只读列表、详情、诊断与事件流消费；不含写操作、资源授权管理和真实设备联调
仓库与角色 | Voglander 后端提供 HTTP/SSE/授权/事件状态；voglander-vben-frontend 消费 HTTP/SSE 并提供页面；前端基线 637cc6f8608eafe5d21b4c64a629554df7bf996d
契约与兼容 | device-event-v1.0；operationId 见第 1.1 节；SSE 样例键见第 6.2 节；HTTP 时间为 Unix 毫秒；旧 device/live/alarm 主题保持原行为
开发自验 | 命令、输入版本、应跑/实跑/通过/失败/错误/跳过、证据路径
独立 QA | 干净候选 SHA、contract/lock SHA、命令、双视口结果、未覆盖项、结论
交接与回退 | Apifox 快照版本、后端 PR、前端 PR、菜单依赖、SSE 鉴权确认、回退 SHA、CI 链接
```

### 当前结论

本候选可以进入“确认边界和冻结共享契约”阶段，不能进入业务实现签收。实现前至少需要确认菜单/详情/资源筛选/SSE 鉴权四项，并完成同版 `contract.json`/`lock.json` 安装。当前没有执行任何业务测试、E01–E30、D01–D13、真实设备调用或后端服务验证。
