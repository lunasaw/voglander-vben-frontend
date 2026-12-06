# GB 级联录像跳转浏览器验收

隔离环境中使用两套真实 Voglander/ZLMediaKit，模拟 ONVIF 录像源。默认管理员进入正式设备通道页录像回放，原始 08:01:00–08:01:05 UTC 窗口解码红色合成画面；滑块向后移动 2 秒并点击「从此处播放」，旧 STOP 成功、原 RTSP 会话收到 TEARDOWN，浏览器创建新 SIP 对话，从 08:01:02–08:01:05 UTC 窗口实际解码绿色合成画面。结束后 STOP 成功。

- 浏览器原始/跳转像素：[255,24,0] / [0,216,2]
- ONVIF 设备收到两个对应的 UTC RTSP PLAY Range，由独立级联验收复核。
- 这是以新对话定位录像，不是原地 SIP INFO 跳转；不宣称倍速、跨网 NAT 或实体摄像头通过。
- 复跑与结构化协议数据见 [后端 PR #118](https://github.com/lunasaw/voglander/pull/118)。
