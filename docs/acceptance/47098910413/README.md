# 云录像跨午夜验收

使用 [官方 Linux 构建](https://github.com/ZLMediaKit/ZLMediaKit/actions/runs/47098910413) 的合并 checkout 二进制 13cbb728。容器内只有回环服务。通过 ZLM 进程时区将真实录像分到午夜前后的日期目录。浏览器截图按浏览器时区 UTC 显示。

- [切换前画面](cloud-before-midnight.jpg) · [切换后画面](cloud-after-midnight.jpg)
- [产品验收测量](cloud-product.json) · [归档文件清单](midnight-archive.json)
- [上游 API 与 Hook 矩阵](https://github.com/lunasaw/zlm-spring-boot-starter/pull/24/files)

在 Vben 同步 PR #27 之后的 dev 基线上，前端生产构建与类型检查通过。真实产品通道页面列出 5 个已完成的片段。前一段结束到两帧新画面的本次观测为 45 ms。精确在下一段开始时跳转落到 0 秒，反向跨边界跳转落到上一段的 1 秒。有效凭证支持 HTTP 206，作废凭证返回 HTTP 404。

## 复现

获取 workflow 的 artifact 15715688778，校验 SHA-256 为 c767f74bf57b1e84eec96e6ff688a96813cd894aa51c0be634a788ce96b311ae。将 `linux/Release/MediaServer` 和 `linux/Release/config.ini` 解压到测试脚本所在目录，给 MediaServer 增加执行权限。

安装 FFmpeg、Python Playwright 和 Chromium，构建 Voglander API 与前端。将 `VOG_JAR_PATH`、`VOG_DIST`、`VOG_REDIS_EXECUTABLE`、`VOG_JAVA_EXECUTABLE`、`CHROMIUM_EXECUTABLE` 指向相应绝对路径。设置 `LAB_MODES=midnight LAB_PRODUCT=1` 后运行 `python3 continuity.py`。两个脚本放在同一目录，测试结果写入其父目录下的 evidence。Java、Redis、ZLM 及浏览器只使用随机回环端口和临时凭据。
