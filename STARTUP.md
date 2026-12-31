# Voglander 管理端独立启动

在 `voglander-vben-frontend` 仓库根目录执行。工作区中目录名可以是 `vue-vben-admin`。实际启动目标为 `apps/web-antd`。业务仓库为 `lunasaw/voglander-vben-frontend`，开发版用 `dev`，主干版用 `main`。保留 Vben 上游远端的工作区对应 `github/dev` 和 `github/main`。

## Apple 芯片 Mac 互动演示

**本仓是第三个终端。** 先按[模拟器演示](https://github.com/lunasaw/device-simulator/blob/dev/STARTUP.md#apple-芯片-mac-互动演示)和[后端演示](https://github.com/lunasaw/voglander/blob/dev/STARTUP.md#apple-芯片-mac-互动演示)启动前两个终端。等后端确认内置 ZLM 已运行并给出本轮账号和临时密码。无需在业务设置里再开启。三仓互动演示使用同一台 Apple 芯片 Mac、同一普通用户。请使用 macOS 26 或更新版本，模拟器内置的媒体程序以 macOS 26.0 为最低部署版本。

安装 Node.js 22.22 或 24.16（含 npm、npx）和 Corepack。首次需能访问 npm 和本仓 `.npmrc` 配置的 `registry.npmmirror.com`。安装脚本会用 npx 检查包管理器，无需复制旧机的 `node_modules`、`.npmrc` 或安装全局 pnpm。演示脚本将单个依赖的下载超时默认设为 5 分钟。若仍超时，请检查访问镜像的网络或代理后重跑同一命令，已下载的依赖可复用。

在本仓根目录执行以下命令，跳过后面的普通启动步骤。

```bash
./scripts/vision-mac.sh
```

脚本检查演示标记，安装依赖时临时启用仓库指定的 pnpm，不修改全局命令。管理端为本轮浏览器偏好使用单独的命名空间，只监听 `127.0.0.1:19666`。`/api` 沿用 `19818`，不用编辑 `.env` 或导入素材。端口被占用会退出。等待 Vite 就绪后打开[人员检测](http://127.0.0.1:19666/vision/pipeline)。

1. 用 `admin` 或 `mps-observer` 登录，选择「人员出现检测」及 `MPS Camera / MPS stream`，预览后启动检测。初始只有一个已授权通道，首帧建立有人基线。
2. 在模拟器终端输入 `0` 回车，等管理端显示无人后再输入 `1` 回车。在管理端等待出现第二条变化记录。
3. 用 `admin` 或 `mps-reviewer` 登录，打开「变化事件 → 查看原图」。`admin` 无需给自己授权，可管理模板、授权、预览、启停所有账号的检测任务并复核事件与原图。`mps-outside` 用来确认未授权用户看不到该入口。

四个账号共用后端终端显示的本轮密码。停止时先在本终端按 Ctrl+C，再停后端与模拟器。下次启动需用新密码。

要编辑插件画布、按模板选择多路通道，或给任务分组和添加标签，请看[人员检测任务与 LiteFlow 插件编排](docs/vision-pipeline.md)。

## 普通站点换机

同机使用默认的 `19666 → 19818` 时不必编辑 `.env` 或 Vite 配置，也不用把素材复制到前端。浏览器只展示当前登录站点中有权限的通道。新站点首次需要按[后端启动说明](https://github.com/lunasaw/voglander/blob/dev/STARTUP.md)准备账号、媒体节点和授权。模拟器素材索引不会变成前端设备列表。

后端 `--product` 是自动验收命令，会随用例退出。要在网页上持续操作，需要启动监听 `19818` 的常驻后端。已有机器的登录态和菜单缓存不可替代另一台机器的账号授权。

## 1. 准备前端

建议 Node.js 24.16.0，兼容版本见 [package.json](package.json)。使用 pnpm 11.16.0。前端工作区包含 `catalog:` 依赖，使用 pnpm 安装。已安装对应版本 pnpm 可跳过 Corepack 两行。

```bash
node --version
corepack enable pnpm
corepack pnpm --version
pnpm --version
pnpm install --frozen-lockfile
```

## 2. 启动 web-antd

只看前端可单独启动。登录、加载菜单和访问设备需要另一个终端运行 [Voglander 后端](https://github.com/lunasaw/voglander/blob/dev/STARTUP.md)。两者同机时先检查后端，再从本仓库根目录启动前端。

```bash
curl -fsS http://127.0.0.1:19818/api/v1/health
pnpm dev:antd
```

打开 [管理端](http://127.0.0.1:19666/)。[开发环境](apps/web-antd/.env.development)指定 `VITE_PORT=19666`、`VITE_GLOB_API_URL=/api`、`VITE_NITRO_MOCK=false`。[Vite 配置](apps/web-antd/vite.config.ts)启用严格端口，默认监听所有网卡。仅供本机访问时可改用 `pnpm -F @vben/web-antd exec vite --mode development --host 127.0.0.1`，两条启动命令选一条。停止按 Ctrl+C。

## 3. 验证代理和登录

另开终端执行 `curl -fsS http://127.0.0.1:19666/api/api/v1/health`，确认与后端直连的 `data.status` 一致。预期为 `UP`。代理只去掉最外层 `/api`，保留登录鉴权和 WebSocket 升级。

| 浏览器路径 | 转发到 `127.0.0.1:19818` 的路径 |
| --- | --- |
| `/api/api/v1/health` | `/api/v1/health` |
| `/api/api/v1/vision/pipeline-templates` | `/api/v1/vision/pipeline-templates` |

- 账号、角色、通道和授权来自后端站点库。新站点使用 `admin` 和后端初始化时设置的口令。切换站点后重新登录。前端不会自动生成验收账号和机位。
- 登录后进入「视觉与地图 → [人员检测](http://127.0.0.1:19666/vision/pipeline)」。管理员发布后可直接使用所有通道、查看和控制其他账号的检测任务、复核事件与原图，并为其他账号按通道授权。操作员选在线通道，预览后启动检测。复核员查变化事件与原图。缺少设备时按[模拟器启动说明](https://github.com/lunasaw/device-simulator/blob/dev/STARTUP.md)注册设备。
- 网页能打开但请求返回 502 时，先排查后端是否仍用默认 `8181`。分机时把 Vite 中的 `target` 改为后端实际可达地址并重启。开发代理的 `127.0.0.1` 指向运行 Vite 的机器。
- `19666` 已占用时先确认监听进程属于哪个工作目录，避免打开另一份代码。Compose 站点入口 `8080` 和模拟器控制台 `19090` 是独立服务。

需要离线回放页面时，按[页面回归说明](apps/web-antd/tests/e2e/PAGES.md)使用固定契约数据。离线回放不连接真实摄像机或推理进程。
