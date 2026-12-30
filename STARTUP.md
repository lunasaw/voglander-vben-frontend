# Voglander 管理端独立启动

在 `voglander-vben-frontend` 仓库根目录执行。工作区中目录名可以是 `vue-vben-admin`。实际启动目标为 `apps/web-antd`。业务代码用 `lunasaw/voglander-vben-frontend` 的 `dev`，保留 Vben 上游远端的工作区使用 `github/dev`。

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
- 登录后进入「视觉与地图 → [人员检测](http://127.0.0.1:19666/vision/pipeline)」。管理员发布模板并按通道授权。操作员选在线通道，预览后启动检测。复核员查变化事件与原图。缺少设备时按[模拟器启动说明](https://github.com/lunasaw/device-simulator/blob/dev/STARTUP.md)注册设备。
- 网页能打开但请求返回 502 时，先排查后端是否仍用默认 `8181`。分机时把 Vite 中的 `target` 改为后端实际可达地址并重启。开发代理的 `127.0.0.1` 指向运行 Vite 的机器。
- `19666` 已占用时先确认监听进程属于哪个工作目录，避免打开另一份代码。Compose 站点入口 `8080` 和模拟器控制台 `19090` 是独立服务。

需要离线回放页面时，按[页面回归说明](apps/web-antd/tests/e2e/PAGES.md)使用固定契约数据。离线回放不连接真实摄像机或推理进程。
