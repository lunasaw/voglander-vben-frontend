// Component + exact #163 HTTP fixture, not a deployed product or real archive provider.
// The fixture driver supplies PAIRED_REPLAY_READY_FILE JSON with {backend, scope:
// {taskId,eventId,eventCursor}, owner, peer, foreignCursor}; principals are fixture-only.
// PAIRED_REPLAY_CONTROL_MODULE exports async control('revoke-on-open') and resolves after
// the test provider has enabled its revoke hook. The Node driver owns server teardown.
// PAIRED_REPLAY_EXPECTED_PNG is the expected still from the same geometry-only archive.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const settings=JSON.parse(await readFile(process.env.PAIRED_REPLAY_READY_FILE,'utf8'));
const controlPath=process.env.PAIRED_REPLAY_CONTROL_MODULE;
assert.ok(controlPath);
const {control}=await import(pathToFileURL(controlPath).href);
const backend=new URL(settings.backend);
assert.match(backend.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(!['18080','18949'].includes(backend.port));
const component=fileURLToPath(new URL('../src/views/vision/plugin-events/PluginHitReplay.vue',import.meta.url));
const adapter=fileURLToPath(new URL('../src/views/vision/plugin-events/hit-replay-api.ts',import.meta.url));
const picture=await readFile(process.env.PAIRED_REPLAY_EXPECTED_PNG);
const source=`
import { createApp,h,ref,reactive } from 'vue';
import Replay from '${component}';
import {getReplayCapability,getReplayLocator} from '${adapter}';
import {session} from '@vben/stores';
const current=ref(${JSON.stringify(settings.scope)}),grant=ref(null),status=ref('');
window.fixture=async (cmd)=>{
 if(cmd==='tokenSwap'){session.accessToken=${JSON.stringify(settings.peer)};return;}
 if(cmd==='switch'){current.value={...current.value,taskId:'foreign-task'};return;}
 session.accessToken=cmd==='peer'?${JSON.stringify(settings.peer)}:${JSON.stringify(settings.owner)};
 current.value=${JSON.stringify(settings.scope)};
 grant.value=null;
 try {
  const wanted=cmd==='foreignCursor'?{...current.value,eventCursor:${JSON.stringify(settings.foreignCursor)}}:current.value;
  const capability=await getReplayCapability(wanted.taskId,new AbortController().signal);
  status.value=capability?.reason??'DISABLED';
  if(capability?.available){
   grant.value=await getReplayLocator(wanted,new AbortController().signal);
   if(!grant.value) status.value='NO_CLIP';
  }
 }catch(error){status.value='HTTP_'+error.status;}
};
createApp({setup:()=>()=>[
 h('p',{id:'source-event'},'SYNTHETIC_SOURCE_EVENT'),
 h('p',{id:'status'},status.value),
 h(Replay,{...current.value,grant:grant.value}),
]}).mount('#app');
`;
const result=await build({
 configFile:false,logLevel:'error',root:fileURLToPath(new URL('../',import.meta.url)),
 define:{'process.env.NODE_ENV':JSON.stringify('production')},
 plugins:[vue(),{name:'paired-replay-test-session',enforce:'pre',
  resolveId(id){return id==='@vben/stores'?'\0paired-stores':id==='@vben/hooks'?'\0paired-hooks':null;},
  load(id){return id==='\0paired-stores'?'import {reactive} from "vue";export const session=reactive({accessToken:null});export const useAccessStore=()=>session;'
    :id==='\0paired-hooks'?'export const useAppConfig=()=>({apiURL:"/api"});':null;}},
 {name:'paired-replay-browser',resolveId(id){return id.endsWith('/fixture-entry')?'\0fixture-entry':null;},
  load(id){return id==='\0fixture-entry'?source:null;}}],
 build:{write:false,minify:false,lib:{entry:'fixture-entry',formats:['es'],fileName:'fixture'}},
});
const output=(Array.isArray(result)?result[0]:result).output;
const js=output.find(item=>item.type==='chunk');
const css=output.find(item=>item.fileName.endsWith('.css'));
assert.ok(js&&css);
const trace=[];
const server=createServer(async (req,res)=>{
 try {
  if(req.url==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'}).end('<!doctype html><meta name="viewport" content="width=device-width"><link rel=stylesheet href=/style.css><div id=app></div><script type=module src=/app.js></script>');return;}
  if(req.url==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(js.code);return;}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'}).end(css.source);return;}
  if(req.url==='/expected.png'){res.writeHead(200,{'content-type':'image/png'}).end(picture);return;}
  if(!req.url.startsWith('/api/api/v1/vision/plugins/tasks/')){res.writeHead(404).end();return;}
  assert.equal(req.method,'GET');
  assert.equal(req.headers.range,undefined);
  const path=new URL(req.url,backend).pathname;
  assert.equal(new URL(req.url,backend).search,'');
  assert.match(req.headers.authorization,/^Bearer /);
  const upstream=await fetch(new URL(path.slice(4),backend),{redirect:'error',headers:{Authorization:req.headers.authorization,Accept:req.headers.accept}});
  const bytes=Buffer.from(await upstream.arrayBuffer());
  trace.push({status:upstream.status,clip:path.includes('/clip/'),length:bytes.length});
  res.writeHead(upstream.status,{
    'content-type':upstream.headers.get('content-type')??'text/plain',
    'content-length':bytes.length,
  }).end(bytes);
 }catch(error){console.error(error.message);res.writeHead(502).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.BROWSER_BIN?{executablePath:process.env.BROWSER_BIN}:{});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(8_000);
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin);
 const apply=(cmd)=>page.evaluate((action)=>window.fixture(action),cmd);
 const seek=page.getByRole('button',{name:'跳到命中帧'});
 const play=page.getByRole('button',{name:'从命中帧播放'});
 const player=page.locator('video');
 await apply('peer');
 assert.equal(await page.locator('#status').textContent(),'HTTP_403');
 assert.equal(await player.count(),0);
 await apply('foreignCursor');
 assert.equal(await page.locator('#status').textContent(),'NO_CLIP');
 assert.equal(await seek.count(),0);
 await apply('owner');
 await seek.click();await play.waitFor();
 const metrics=await page.evaluate(async ()=>{
   const v=document.querySelector('video');
   const canvas=document.createElement('canvas');
   canvas.width=v.videoWidth;canvas.height=v.videoHeight;
   const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0);
   const actual=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   const expectedImg=new Image();expectedImg.src='/expected.png';await expectedImg.decode();
   ctx.drawImage(expectedImg,0,0);const expected=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   let sum=0;for(let i=0;i<actual.length;i++)if(i%4!==3)sum+=Math.abs(actual[i]-expected[i]);
   return {time:v.currentTime,paused:v.paused,diff:sum/(actual.length*.75)};
 });
 assert.equal(metrics.paused,true);
 assert.ok(Math.abs(metrics.time-2.3)<.035&&metrics.diff<=5,JSON.stringify(metrics));
 await play.click();
 await page.waitForFunction(()=>document.querySelector('video').currentTime>2.38);
 await apply('tokenSwap');
 assert.equal(await player.count(),0);
 await apply('owner');await seek.click();await play.waitFor();
 await apply('switch');
 assert.equal(await player.count(),0);
 assert.equal(await seek.count(),0);
 await control('revoke-on-open');
 await apply('owner');await seek.click();
 await page.getByText('录像暂时无法读取；事件仍可查看。').waitFor();
 assert.equal(await player.count(),0);
 assert.ok(trace.some(x=>x.clip&&x.status===403&&x.length===0));
 assert.ok(trace.some(x=>x.clip&&x.status===200&&x.length>0));
 assert.ok(await page.getByText('SYNTHETIC_SOURCE_EVENT').isVisible());
 console.log(`PLUGIN_HIT_REPLAY_TOMCAT_PASS 2.3s diff=${metrics.diff.toFixed(2)} active decoding; peer 403; foreign cursor 404; session/task clear; reauthorized revoked clip 403/0 bytes.`);
}finally{await browser.close();server.close();}
