# 同版 Apifox 前端验收

对应 [Voglander #287](https://github.com/lunasaw/voglander/issues/287)。从前端仓库根目录运行。依赖、Chrome、字体和运行环境沿用 [页面验收约定](../PAGES.md)。只使用私有脱敏导出。将 VOG_APIFOX_CONTRACT 指向独立副本，将 VOG_APIFOX_SHA256 设为交接摘要。命令会核验摘要、项目、分支、入口、Mock ID 和操作方法。页面、组件和客户端各自使用隔离浏览器。

## 运行范围

| 命令 | 验证内容 |
| --- | --- |
| pnpm test:paired:unit | 契约缺项、错误绑定、重复消费、越界映射及请求不匹配的负测 |
| pnpm test:pages:paired --workers 2 | 登录、角色、国标验证台、视觉任务、人脸路线、在线检索、离线检索、插件和天眼工作台的真实页面操作 |
| pnpm test:paired:session | 刷新成功、凭据撤销、再次登录后旧请求迟到，核对会话归属、完成次序及最终画面 |
| pnpm test:paired:events | 从已授权执行任务挂载事件组件，按长游标续订、查看证据、请求片段并定位暂停 |
| pnpm test:pages:compatibility | 旧版事件分页回退和历史兼容输入。失败保留原断言和截图 |
| pnpm test:pages:all --workers 2 | 原登记页面及其历史响应和参考图 |
| pnpm test:components:all | 原登记组件及其历史响应和参考图 |
| pnpm test:pages:promoted --workers 2 | 按快照映射重跑原页面操作和参考图。数字权限和父部门字段使用新版严格断言 |
| pnpm test:components:promoted | 原组件脚本按同一映射重新验收 |
| pnpm test:legacy | 逐一复跑四份隔离浏览器脚本，记录每份脚本实际命中的历史规则 |
| pnpm test:legacy:promoted | 仅替换顶层 promotions 指定的旧脚本响应，保留原操作 |
| pnpm test:clients:unit | 验证请求清单、覆盖统计与失败门禁 |
| pnpm test:clients "$REPORT_DIR/client.json" requestCases | 逐条重放客户端请求，详见 [客户端验收](../clients/README.md) |

单场景复跑可用下列命令。保留原来的契约摘要和前端提交，两种视口均运行。

```sh
pnpm test:pages:paired SystemRole --case role-replace
pnpm test:pages:paired ProtocolLabGb28181 --case timeline-cursor
pnpm test:pages:paired VisionTasks --case events-full
pnpm test:pages:paired TianyanWorkbench --case catalog-recovery
pnpm test:pages:compatibility VisionTasks --case events-legacy
pnpm test:pages:promoted SystemRole --case paging
```

## 如何读报告

- 页面报告在 .page-reports 下，组件报告在 .component-reports 下。每次产生独立目录。使用终端给出的目录查找 run.json、桌面和窄屏的实际画面。单页命令记录分步断言、未到达步骤、实际请求和完成的响应。定位器比对同时保留完整视口，比较范围见每张图的 scope。
- 页面结果的 apifox 字段记录已完成响应的 key、mockId、apiDetailId、HTTP 状态及可用的业务码。按请求逐次核对，包含登录启动、重试和轮询。重复读取须有同样次数的响应。heldUntilClose 表示明确挂起至关闭，单独记录该请求，不能当作已收到响应。
- requestCaseIds 仅在方法、路径、整个 query、请求体和声明的请求头匹配时计入。幂等键验证浏览器实际生成的 UUID，失败重试在页面流程核对是否复用。matchingSteps 对照 pairedScenarios 中带 Mock ID 的请求步骤，角色和任务 ID 取同版返回值。等价步骤可能多次出现，一次浏览器请求只算一次。匹配某一步不代表浏览器运行了整套服务端事务。
- promoted 仅解释快照顶层 promotions 中的单跳映射，保存 originalKey、originalMockId 及实际命中。未映射的输入保留历史身份。旧交互或图片在新响应下失败时保留差异，按实际页面表现、历史脚本类型假设和响应契约分别归因。
- 投影中的 SystemRole/readback 和 write 要求角色、菜单与提交权限均为整数。原版继续检查字符串。两者各用自己的断言，保留相同的页面动作和图片。对应的新版独立业务流程见 role-lifecycle、role-replace 和 role-forbidden。
- 投影中的 SystemDept/create 和 append 从选中行读取字符串 ID，并按同版部门请求声明核对 parentId。单独记录 parentId 是否存在、是否等于所选项，以及旧字段 pid 是否携带了该值。缺少正确的父级关联时拦截请求，不回放保存成功。
- paired 按场景指定绑定，不使用批量映射。页面仍可复用历史启动菜单、旧路由准备步骤和与目标无关的已批准图。只将专项中匹配的操作和结果记为对应业务步骤。隔离浏览器没有连接候选后端、真实设备或外部地图。

## 场景边界

- 角色页按数字角色、菜单 ID 和无 total 列表核对写入与抽屉重开。状态切换后显式重查。列表分页独立沿用历史脚本投影，抽屉勾选通过不代表翻页可用。缺少权限字段和菜单读取失败属于防护或容错输入。
- 登录异常检查停留登录页、阻止身份读取及后续恢复。contract-message-visible 单独记录是否出现服务端原文。会话脚本使用合成凭据，报告只保留来源会话及请求次序。
- 国标先拒绝后受理与时间线轮询分开验证。受理回执只证明接收，播放异常场景验证重试和停止。历史挂起请求不能证明时间线已返回或收到设备回复。
- 视觉任务的 events-full 使用页面真实页长和无后续游标的完整页。events-paged 用受控小页驱动前端操作，范围为 ui-only。旧服务 404 回退保留在独立兼容组。
- 视觉任务页验证计划保存后仍处于等待状态，且不订阅执行事件。事件定位独立测量实际组件。授权的执行任务作为组件输入，未证明计划到执行任务的整页入口已通。
- 天眼分别验证目录失败后主动关闭提示、切换城市和重新查询，合成图片加载，跟踪任务创建、停止和只读观测回看。底图不可用与参考路线不可用分别呈现场景反馈。参考线不作为真实轨迹。

## 旧脚本复跑

沿用同版契约环境变量。已安装 Chrome 的机器可把 BROWSER_BIN 或 CHROMIUM_EXECUTABLE 设为可执行文件的绝对路径。未指定时使用本机已安装的 Playwright Chromium。两种命令均构建或核对当前候选的前端静态文件，使用单独的 .page-reports/legacy- 目录，禁用旧脚本的缩减模式。四个脚本只通过 legacy-apifox 拦截请求，不需启动开发服务或提供任何真实账号。

| 脚本 | 保留的检查 |
| --- | --- |
| plugin-events-component-browser | 既有长游标、连接中断、切换任务遭拒及窄屏布局 |
| plugin-vision-integrated-browser | 计划开关、区域选择、创建与回看 |
| region-capture-rule-browser | 无权限或关闭、提交结果不明确后的重试、查询和停用 |
| regional-workbench-contract | 只读、策略冲突、重载后保存和会话审计 |

逐条读取 run.json 中各脚本的 calls。重复轮询与菜单读取按实际完成次数记录。映射后的 originalKey、originalMockId 对应历史输入，key、mockId 对应实际送达的输入。仅计算已交付的响应，脚本退出失败时保留可读的部分回执。旧脚本自行决定视口，不能计作新增专项的双视口验收。需要单独追踪时，将 DIST 设为候选构建出的 dist 目录，VOG_SMOKE_OUTPUT 设为独立私有目录，同时设置两个浏览器路径变量，使用 node apps/web-antd/tests/脚本名.mjs，可附加 --promoted。不运行需要真实站点的冒烟脚本。
