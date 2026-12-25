# 用 Apifox 导出离线浏览 Voglander

从前端仓库根目录运行。默认使用[仓库内的 Apifox 快照](../apps/web-antd/tests/e2e/PAGES.md#冻结输入)。临时改用外部导出启动预览时，同时设置 `VOG_APIFOX_CONTRACT` 和 `VOG_APIFOX_SHA256`。导出必须带有 `bindings`、`preview.routes`、`preview.login` 和 `preview.transitions`。只含接口定义的 OpenAPI 文件无法提供场景响应。

```sh
pnpm install --frozen-lockfile
pnpm test:offline
pnpm dev:offline
```

打开 [本机离线预览](http://127.0.0.1:15666/)。端口可用 `VOG_OFFLINE_PORT` 修改。按 Ctrl+C 停止。初次运行会离线构建 web-antd，后续从 `.page-reports` 复用经过摘要检查的构建。更改代码后重新运行命令。登录只用本次交接的合成账号。无需启动后端、Nitro、Apifox 客户端或实际设备。原开发代理和部署配置保持不变。

- 预览仅监听本机。接口按 HTTP 方法和去掉一层代理前缀后的路径选择，具体路径优先。浏览器的响应头 `X-Voglander-Mock` 指出命中的规则。无法匹配会返回 404，没有代理转发。
- 单进程模拟一个用户。登录重置内存状态。刷新、退出检查会话凭据，未带当前凭据的请求会进入拒绝场景。凭据均为合成值。
- 每个操作选一个固定结果，已登记的写入会切换后续查询的规则。预览不保存自由编辑的数据，也不根据任意请求体、查询条件生成新结果。测试权限、筛选、分页、顺序和失败重试请用[页面套件](../apps/web-antd/tests/e2e/PAGES.md)与[组件套件](../apps/web-antd/tests/e2e/README.md)。
- 事件流保持本地连接，图像、短录像、FLV 和静音音频可使用合成资源。导出规则中标记为 Base64 的原始媒体会在本机还原为字节。依赖实时媒体和设备的部分操作返回已登记的离线或拒绝响应。在线地图、用户自定义的外部头像和真实音视频仍依赖相应服务。实网专项独立执行。
- 内置图标、图标选择器、Logo、默认头像和通知图片来自本地生产包。页面套件会拒绝公共图标服务、外部图片和统计脚本等未登记的外部请求，并将对应场景标记为失败。
- 新增请求先在 Apifox 约定接口和场景，按[契约发布流程](apifox-contract.md)冻结同一版输入，然后独立实现。不要在仓库提交私有导出或新增内联响应。
