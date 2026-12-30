#!/usr/bin/env bash
# Use a separate browser namespace, while retaining the repository's /api proxy.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$HOME/.voglander/vision-mac"
for tool in node corepack; do
  command -v "$tool" >/dev/null || { echo "请先安装 Node.js 和 Corepack"; exit 1; }
done
session=$(node - "$root" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
try {
  const root = process.argv[2];
  const current = fs.readFileSync(path.join(root, 'current'), 'utf8').trim();
  if (!/^device\.[A-Za-z0-9]{8}$/.test(current)) throw Error();
  const dir = path.join(root, current);
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'ready.json'), 'utf8'));
  const pid = Number(fs.readFileSync(path.join(dir, 'backend.pid'), 'utf8'));
  if (data.demo !== 'vision-mac-v1' || !Number.isSafeInteger(pid) || pid <= 1) throw Error();
  process.kill(pid, 0);
  console.log(current + '-' + pid);
} catch {
  console.error('请先按顺序启动模拟器和后端演示，等后端显示本轮账号后再启动管理端。');
  process.exit(1);
}
JS
)
if /usr/sbin/lsof -nP -iTCP:19666 -sTCP:LISTEN >/dev/null; then
  echo "19666 已被占用，请先确认已有管理端进程" >&2; exit 1
fi
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
(
  # postinstall and prepare use the plain pnpm command, even on a fresh Mac.
  tools=$(mktemp -d "$root/pnpm.XXXXXXXX")
  trap 'rm -f "$tools/pnpm" "$tools/pnpx"; rmdir "$tools"' EXIT
  corepack enable --install-directory "$tools" pnpm
  export PATH="$tools:$PATH"
  # The icon catalog can take over a minute on a cold install. Limit this to the demo.
  export pnpm_config_fetch_timeout="${pnpm_config_fetch_timeout:-300000}"
  corepack pnpm@11.16.0 install --frozen-lockfile
)
export VITE_APP_NAMESPACE="vision-mac-$session" VITE_PORT=19666 VITE_GLOB_API_URL=/api VITE_NITRO_MOCK=false
echo "打开 http://127.0.0.1:19666/vision/pipeline  使用 mps-observer 和本轮临时密码登录"
exec corepack pnpm@11.16.0 --dir apps/web-antd exec vite --mode development --host 127.0.0.1 --port 19666 --strictPort
