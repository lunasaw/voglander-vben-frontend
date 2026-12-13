// Component acceptance with locally intercepted HTTP and SSE responses.
import assert from 'node:assert/strict';
import { log } from 'node:console';
import { createRequire } from 'node:module';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';

import { legacyReplay, origin } from './e2e/legacy-apifox.mjs';

const fromConfig = createRequire(
  new URL('../../../internal/vite-config/package.json', import.meta.url),
);
const { default: vue } = await import(fromConfig.resolve('@vitejs/plugin-vue'));
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE ?? 'playwright'
);
const source = fileURLToPath(new URL('../src/', import.meta.url));
const component = `${source}views/vision/plugin-events/PluginTaskEvents.vue`;
const prefix = '/api/api/v1/vision/plugins/tasks/';
const code = `
import { createApp, h, ref } from 'vue';
import TaskEvents from '${component}';
const task = ref('fixture-a');
createApp({ setup: () => () => [h('button',{id:'switch-task',onClick:()=>task.value='fixture-b'},'切换任务'),h(TaskEvents,{taskId:task.value})] }).mount('#app');
`;
const bundle = await build({
  configFile: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  logLevel: 'error',
  root: fileURLToPath(new URL('../', import.meta.url)),
  plugins: [
    vue(),
    {
      name: 'fixture-entry',
      resolveId: (id) =>
        id.endsWith('/fixture-entry') ? '\0fixture-entry' : null,
      load: (id) => (id === '\0fixture-entry' ? code : null),
    },
    {
      name: 'fixture-context',
      enforce: 'pre',
      resolveId: (id) =>
        ['@vben/hooks', '@vben/stores'].includes(id) ? `\0${id}` : null,
      load: (id) => {
        if (id === '\0@vben/hooks')
          return 'export const useAppConfig = () => ({apiURL:"/api"});';
        return id === '\0@vben/stores'
          ? 'export const useAccessStore = () => ({accessToken:"only-loopback-test"});'
          : null;
      },
    },
  ],
  resolve: { alias: { '#': source.replace(/\/$/, '') } },
  build: {
    write: false,
    minify: false,
    lib: { entry: 'fixture-entry', formats: ['es'], fileName: 'fixture' },
  },
});
const output = (Array.isArray(bundle) ? bundle[0] : bundle).output;
const js = output.find((item) => item.type === 'chunk');
const css = output.find((item) => item.fileName.endsWith('.css'));
assert.ok(js && css);
let stage = 'first';
const cursors = [];
const assets = new Map([
  [
    '/',
    {
      contentType: 'text/html',
      body: '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=app></div><script type=module src=/fixture.js></script>',
    },
  ],
  ['/fixture.css', { contentType: 'text/css', body: css.source }],
  ['/fixture.js', { contentType: 'text/javascript', body: js.code }],
]);
const replay = legacyReplay(import.meta.url);
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : {},
);
try {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 900 },
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => console.error(error.message));
  await replay.install(
    page,
    (path, req) => {
      assert.ok(`/api${path}`.startsWith(prefix));
      assert.equal(req.headers().authorization, 'Bearer only-loopback-test');
      assert.ok(!req.url().includes('only-loopback-test'));
      const task = `/api${path}`.slice(prefix.length).split('/')[0];
      assert.ok(['fixture-a', 'fixture-b'].includes(task));
      if (!path.endsWith('/stream')) return task;
      cursors.push([task, req.headers()['last-event-id']]);
      if (task === 'fixture-b') return 'fixture-b-stream';
      if (stage === 'first') {
        stage = 'retry';
        return 'fixture-a-stream';
      }
      return 'retry';
    },
    assets,
  );
  await page.goto(origin);
  await page
    .getByText('SYNTHETIC_NEW', { exact: true })
    .waitFor()
    .catch(async (error) => {
      console.error(await page.locator('body').innerText(), cursors);
      throw error;
    });
  assert.equal(
    await page.getByText('SYNTHETIC_FIRST', { exact: true }).count(),
    1,
  );
  assert.deepEqual(cursors[0], ['fixture-a', '9007199254740993']);
  const map = page.getByRole('region', { name: '命中事件地图' });
  const list = page.getByRole('region', { name: '命中事件列表' });
  const mapBox = await map.boundingBox();
  const listBox = await list.boundingBox();
  assert.ok(mapBox.x < listBox.x);
  assert.match(await map.innerText(), /不包含可信的机位坐标/);
  assert.equal(await map.locator('canvas,img').count(), 0);
  await page.getByText(/连接中断/).waitFor();
  assert.ok(await page.getByText('SYNTHETIC_NEW', { exact: true }).isVisible());
  assert.deepEqual(cursors[1], ['fixture-a', '9007199254740994']);
  await page.setViewportSize({ width: 390, height: 780 });
  const mobileList = await list.boundingBox();
  const mobileMap = await map.boundingBox();
  assert.ok(mobileList.y > mobileMap.y);
  await page.locator('#switch-task').click();
  await page.getByText(/没有查看此任务事件的权限/).waitFor();
  assert.equal(await page.getByText(/SYNTHETIC_/).count(), 0);
  replay.verify();
  log(
    'PLUGIN_EVENT_COMPONENT_BROWSER_PASS: Chromium layout, authenticated exact-cursor replay, trusted rows retained on 503, task-switch and 403 clear, no artificial map markers.',
  );
} finally {
  await browser.close();
}
