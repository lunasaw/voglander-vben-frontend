# Apifox 客户端独立验收

在前端仓库根目录执行。使用候选工作树已安装的依赖、Chrome 和本轮独立领取的 Apifox 脱敏导出。将 `VOG_APIFOX_CONTRACT` 指向私有副本，将 `VOG_APIFOX_SHA256` 设为交验提供的摘要，`REPORT_DIR` 指向已存在的私有目录。运行器拒绝覆盖已有报告。

```sh
client=apps/web-antd/tests/e2e/clients
node --test "$client/check.test.mjs"
node "$client/run.mjs" "$REPORT_DIR/cases.json" requestCases
node "$client/run.mjs" "$REPORT_DIR/preview.json" preview
node "$client/run.mjs" "$REPORT_DIR/candidates.json" promotions
```

省略最后一个参数会依次重放各组并在同一报告内分列。单项复验可在组名后加一个或多个空格分隔的 ID。下例分别复验一次请求映射和两次分页。

```sh
node "$client/run.mjs" "$REPORT_DIR/ptz.json" preview 468952940
node "$client/run.mjs" "$REPORT_DIR/paging.json" requestCases 441341385 441341492
```

## 证据范围

- `requestCases` 逐用例 ID 核验请求、端点、binding 和 Mock ID。同一入口的多次翻页、分区和授权读取各有记录。正式、条件待验、离线预览、历史容错、合成媒体分列，均只给出客户端证据。
- `preview` 核对 `registry.mjs` 与每个预览入口，保留默认响应。保留能从同版场景正确解析的动态变量。其余入口优先取已明确登记的同端点请求用例，缺少时从同版场景步骤中选择，必要的上游字段投影列在 `projections`，参数取舍列在 `adaptation`。不同操作独立重放，未证明跨请求的状态变化。
- `promotions` 另跑全量入口，先按 `preview:<endpointId>` 查候选，再查原绑定。无候选时沿用默认值。报告中 `candidates` 是有替换项的子集。原始预览和候选结果不可相加作为入口数。
- 场景变量由同版 `requestVariables` 的来源 Mock 和字段路径复算。只支持声明的时间换算，永不执行导出的脚本。两类测试口令在内存中随机注入，报告只留变量名和注入状态。
- 构建从候选源码导入真实 API、Axios、Vben 请求拦截与解包。隔离认证存储、应用配置、提示和节点选择，关闭自动刷新。Chrome 拦截全部请求，仅对当前方法和路径返回绑定内容，禁用服务工作线程、外部域名解析及 WebSocket。无真实后端、设备或外部媒体服务。
- `export` 调用实际导出，`expression` 使用 Vue 源文件中的请求表达式。历史翻页另用声明的测试页长时归入 `expression-parameterized`，同时记录组件原始页长。调整组件请求顺序后需复核注册表中的表达式索引。
- `url-transport` 检查应用生成的媒体 URL、必要请求头和浏览器传输。`sse` 检查连接与已有事件帧，空注释流只证明传输。媒体摘要按声明解码后校验，插件回放时钟采用同版事件的接收时间。未验页面渲染、播放器首帧、真人操作或全链路联调。

## 具体请求的核对范围

具体请求逐例核对声明的 bearer 或 noauth。检查完整查询参数，允许键排序变化，保留同名参数的次数及顺序。无请求体的用例拒绝额外载荷。具体请求的 calls 另列传输字节数、是否确为两字节空 JSON 对象和接口层请求声明。用例和接口定义分别判读。响应报错时，程序执行异常与预期业务拒绝分开处理。报告的 rejection 标明客户端异常实际提供了哪些可核对的状态及业务码。只有拒绝信号时，不能据此确认错误解析。

## 判读

报告包括候选提交、测试代码 SHA-256、契约项目、分支、版本及 SHA-256。它只保留定位和断言所需元数据，不写请求值、响应内容或令牌。

| 字段 | 含义 |
| --- | --- |
| `issues` | 浏览器实际请求、鉴权、业务码、响应解包或媒体断言差异 |
| `schema` | 本次 Mock 与声明的响应状态、字段类型、枚举、必填或边界不符 |
| `declared.direct` | 经解析的 Apifox 字段类型与 TypeScript 导出返回类型明确冲突 |
| `declared.issues` | 实际解包值与 TypeScript 类型不符。可能来自缺字段的历史样例，须结合上一列定位 |
| `declared.checked=false` | 返回类型为 any、unknown 或 void 等，保留解包断言，不计静态类型通过 |
| `symbolic`、`omitted` | 尚有未解析变量或缺少执行输入 |

请求异常、未填充、缺执行、响应差异与类型冲突都会产生非零退出码。字段类型检查覆盖显式类型、字面量、数组、必填属性等可检查内容，未实现完整 JSON Schema 或 TypeScript 可赋值规则。修订样例应在 Apifox 重新导出后复验。
