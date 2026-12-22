# 先定接口契约，再分别开发

## 新需求

1. 在 Apifox 的 Voglander 项目 `6629203`、分支 `6336767` 先约定方法、模板路径、参数、默认值、鉴权、响应类型、HTTP 状态和业务码。补齐成功、空值、拒绝、异常及适用的写后回读、异步终态。为页面确定可重复回放的固定 Mock，禁用 Mock.js 和模板。将接口、场景、Mock ID 与脱敏审核记录留在私有交接中。
2. 契约维护者导出一次。两个仓库各自提交同版锁和快照，先过跨仓检查再合入 dev。只改交互且契约未变时直接使用已有版本。
3. 两端独立实现。前端用 `pnpm dev:offline` 和对应页面、组件用例，后端用 MockMvc 调用真实控制器。无需同时启动服务，也无需把对方仓库放在本机。真实设备、媒体与联调按需另验。

## 冻结和交接

维护者从前端仓库根运行。需要已授权的 Apifox CLI、Node 24、pnpm 和已安装的锁定依赖。将 `PRIVATE` 指向仓库外的新私有目录，凭据只交给 CLI。完整导出、Mock 清单、冻结输入和原始响应不得进 Git 或公开日志。

```sh
set -eu
umask 077
mkdir -m 700 "${PRIVATE:?use a fresh private directory}"
apifox export --project 6629203 --branch 6336767 --format apifox --no-include-api-cases --output "$PRIVATE/project.json"
apifox mock list --project 6629203 --branch 6336767 > "$PRIVATE/mocks.json"
pnpm apifox:freeze "$PRIVATE/project.json" "$PRIVATE/mocks.json" "$PRIVATE/review.json"
```

生成器选取 Voglander 和原有 ZLM 模块，排除独立设备模拟器。按接口 ID 和名称关联原生导出中的 Mock 与列表 ID。旧绑定和明确选定的预览场景保持不变。新增未绑定规则可以用 `mock:<Mock ID>` 引用。

新增预览或页面时，在冻结命令最后追加一个私有 JSON 文件路径。文件是场景键到数字 Mock ID 的映射，只保存选择关系。例如 `preview:550016270` 对应 `17919733`。页面、组件和启动规则见[场景键约定](../apps/web-antd/tests/e2e/PAGES.md#绑定与报告)。新增前端业务接口要明确指定成功预览和适用的错误用例。仅有接口定义不会生成响应。先在 Apifox 修订再重新导出，不能在仓库手改接口 JSON。

复核模块、参数、模型引用、固定响应、脱敏和新旧差异。确认 `review.json` 的 SHA-256 后执行下面的命令，`EXPORT_SHA256` 取自独立审核记录。输出包目录必须尚不存在。

```sh
pnpm apifox:import "$PRIVATE/review.json" "$EXPORT_SHA256" "$PRIVATE/bundle"
pnpm test:offline
node --test scripts/freeze-apifox.test.mjs
git diff -- apps/web-antd/tests/e2e/apifox apps/web-antd/tests/e2e/apifox-cloud-index.json
```

`lock.json` 的 `exportSha256` 对应冻结输入，`sha256` 对应脱敏后的 `contract.json` 原始字节。把 `bundle` 和核准的快照摘要交给[后端导入器](https://github.com/lunasaw/voglander/blob/dev/docs/development/apifox-contract.md)。前端额外提交云端选择值索引。按接口 ID 查 `spec.operations` 中的请求、响应和参数，通过 `spec.definitions` 解析模型。已下线的接口与历史复现响应保留用于审计。

## 区分正式响应和界面回放

正式样例的 HTTP 状态必须在同一接口的响应定义中声明。历史差异、故障注入、旧脚本和不可用的预览占位响应带有 `replayOnly` 标记，只用于复现界面行为。后端读取器拒绝把这些响应作为契约断言。前端在回放报告中单列这类规则。覆盖路由和核对状态码不能代替实际请求、权限、业务字段和写后状态的验收。

页面切换到同一接口的正式样例时，冻结工具保留 `history:<旧 Mock ID>:<原场景键>`。例如，国标目录下发失败用 `page:ProtocolLabGb28181:reject` 核对 HTTP 409，重试用 `page:ProtocolLabGb28181:retry` 核对 HTTP 202。图像采集用 `pair:image:invalidSchedule` 核对单次采集携带计划时间的拒绝响应。原有的任务重名提示只作界面回放。

正式 JSON 按声明校验必填字段、类型、枚举和可空性，原始文件与流仍单独检查。旧脚本只选取部分行时，样例标记为 `projection`，仅供原场景结合数据库状态断言。单独验收分页接口要选择含 `items` 和 `total` 的完整样例。例如，`pair:role:list` 是旧场景中的角色片段，`filtered:role:list` 才是独立的单条筛选页。

## 跨仓 CI

[Apifox cross-repository consistency](../.github/workflows/apifox-contract.yml) 只读检出对端契约文件，比较两个锁和两个快照的实际字节。检查在 PR、推送及手动触发时运行。无需 Apifox 密钥。页面发布回归另行验证云端选择值和响应。

| 事件                           | 对照的后端分支                      |
| ------------------------------ | ----------------------------------- |
| 目标为 dev 且修改共享文件的 PR | `contract/<lock.json 中的 version>` |
| 普通 dev PR、dev 推送          | dev                                 |
| 带新契约的发布 PR              | dev                                 |
| 其余发布 PR、发布分支推送      | master                              |

首次安装和以后升级时，在两仓各推送同名版本分支，分别向 dev 提交契约 PR。两端都合入之前保留两个版本分支。契约 PR 可带生成器和测试，不能混入应用实现。这样双方可在合并前互验，无需等待对方的功能代码。若先合入的一端遇到另一端尚未更新，等第二端合入后重跑该推送检查。分支保护需在仓库设置中将此检查列为必需项。

前端还检查静态可识别的 `requestClient` 和 `baseRequestClient` 调用。动态 URL、参数语义和交互仍需[页面回放](../apps/web-antd/tests/e2e/PAGES.md)。[离线预览](offline.md)按已选定的场景返回，无法匹配的请求会失败。
