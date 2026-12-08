// Component acceptance only. The loopback HTTP/SSE fixture is not a deployed backend.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { build } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const source = fileURLToPath(new URL('../src/', import.meta.url));
const component = source + 'views/vision/plugin-events/PluginTaskEvents.vue';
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
    { name:'fixture-entry', resolveId: (id) => id.endsWith('/fixture-entry') ? '\0fixture-entry' : null,
      load: (id) => id === '\0fixture-entry' ? code : null },
    { name:'fixture-context', enforce:'pre',
      resolveId: (id) => ['@vben/hooks','@vben/stores'].includes(id) ? '\0'+id : null,
      load: (id) => id === '\0@vben/hooks' ? 'export const useAppConfig = () => ({apiURL:"/api"});'
        : id === '\0@vben/stores' ? 'export const useAccessStore = () => ({accessToken:"only-loopback-test"});' : null },
  ],
  resolve: { alias: { '#':source.replace(/\/$/,'') } },
  build: {
    write: false,
    minify: false,
    lib: { entry: 'fixture-entry', formats: ['es'], fileName:'fixture' },
  },
});
const output = (Array.isArray(bundle) ? bundle[0] : bundle).output;
const js = output.find((item)=>item.type==='chunk');
const css = output.find((item)=>item.fileName.endsWith('.css'));
assert.ok(js && css);
let stage = 'first';
const cursors = [];
const row = (task,detectionType,cursor) => ({ cursor, eventId:task+'_'+cursor, executionId:'fixture_run', detectionType, acceptedAtMs:1_700_000_000_000 });
const server = createServer((req,res) => {
  const url = new URL(req.url,'http://localhost');
  const p = url.pathname;
  if(p==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/fixture.css><div id=app></div><script type=module src=/fixture.js></script>');return;}
  if(p==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(js.code);return;}
  if(p==='/fixture.css'){res.setHeader('content-type','text/css');res.end(css.source);return;}
  if(!p.startsWith(prefix)){res.writeHead(404).end();return;}
  assert.equal(req.headers.authorization,'Bearer only-loopback-test');
  assert.ok(!url.href.includes('only-loopback-test'));
  const task = p.slice(prefix.length).split('/')[0];
  if(!p.endsWith('/stream')){
    const item=row(task,task==='fixture-a'?'SYNTHETIC_FIRST':'SYNTHETIC_OTHER','9007199254740993');
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({events:[item],nextCursor:item.cursor,hasMore:false}));return;
  }
  cursors.push([task,req.headers['last-event-id']]);
  if(task==='fixture-b'){res.writeHead(403).end();return;}
  if(stage==='first'){
    stage='retry';
    const item=row(task,'SYNTHETIC_NEW','9007199254740994');
    res.writeHead(200,{'content-type':'text/event-stream'}).end(`retry: 2000\n\nid: ${item.cursor}\nevent: vision-detected\ndata: ${JSON.stringify(item)}\n\n`);return;
  }
  res.writeHead(503).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.BROWSER_BIN ? {executablePath:process.env.BROWSER_BIN} : {});
try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  page.setDefaultTimeout(5_000);
  page.on('pageerror', (error) => console.error(error.message));
  await page.route('**/*', (route)=> new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
  await page.goto(origin);
  await page.getByText('SYNTHETIC_NEW',{exact:true}).waitFor().catch(async (error) => { console.error(await page.locator('body').innerText(), cursors); throw error; });
  assert.equal(await page.getByText('SYNTHETIC_FIRST',{exact:true}).count(),1);
  assert.deepEqual(cursors[0],['fixture-a','9007199254740993']);
  const map=page.getByRole('region',{name:'命中事件地图'});
  const list=page.getByRole('region',{name:'命中事件列表'});
  assert.ok((await map.boundingBox()).x < (await list.boundingBox()).x);
  assert.match(await map.innerText(),/不包含可信的机位坐标/);
  assert.equal(await map.locator('canvas,img').count(),0);
  await page.getByText(/连接中断/).waitFor();
  assert.ok(await page.getByText('SYNTHETIC_NEW',{exact:true}).isVisible());
  assert.deepEqual(cursors[1],['fixture-a','9007199254740994']);
  await page.setViewportSize({width:390,height:780});
  assert.ok((await list.boundingBox()).y > (await map.boundingBox()).y);
  await page.locator('#switch-task').click();
  await page.getByText(/没有查看此任务事件的权限/).waitFor();
  assert.equal(await page.getByText(/SYNTHETIC_/).count(),0);
  console.log('PLUGIN_EVENT_COMPONENT_BROWSER_PASS: Chromium layout, authenticated exact-cursor replay, trusted rows retained on 503, task-switch and 403 clear, no artificial map markers.');
} finally {
  await browser.close();
  server.close();
}
