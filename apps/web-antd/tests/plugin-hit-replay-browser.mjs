// Exact Vue component + original #160 synthetic H.264 archives. No product endpoint or user data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';

const fixtureRoot=process.env.SYNTHETIC_MEDIA_DIR;
assert.ok(fixtureRoot,'Set SYNTHETIC_MEDIA_DIR to the extracted #160 synthetic acceptance archive.');
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const component=fileURLToPath(new URL('../src/views/vision/plugin-events/PluginHitReplay.vue',import.meta.url));
const fixture=await Promise.all([
  'fixture.face-shape_offline-mp4','fixture.face-shape_online-paced-mpegts',
  'fixture.person-shape_offline-mp4','fixture.person-shape_online-paced-mpegts',
].map(async (dir)=>{
  const raw=await readFile(join(fixtureRoot,dir,'archive.mp4'));
  const png=await readFile(join(fixtureRoot,dir,'hit.png'));
  const {evidence}=JSON.parse(await readFile(join(fixtureRoot,dir,'evidence.json'),'utf8'));
  assert.equal(evidence.origin,'PROGRAM_GENERATED_NON_IDENTITY');
  assert.equal(createHash('sha256').update(raw).digest('hex'),evidence.archiveSha256);
  assert.equal(createHash('sha256').update(png).digest('hex'),evidence.snapshotSha256);
  assert.equal(evidence.frameOffsetMs,2300);
  return {raw,png};
}));
const source=`
import {createApp,h,ref} from 'vue';
import PluginHitReplay from '${component}';
const taskId=ref('fixture-task'),eventId=ref('fixture-hit'),grant=ref(undefined);
window.applyFixture=(kind,index=0)=>{
 if(kind==='switch'){taskId.value='next-task';return;}
 taskId.value='fixture-task';eventId.value='fixture-hit';
 grant.value=kind==='revoke'||kind==='absent'?null:{
  taskId:'fixture-task',eventId:'fixture-hit',
  mediaPath:kind==='denied'?'/denied.mp4':kind==='slow'?'/slow.mp4':'/archive-'+index+'.mp4',
  offsetMs:kind==='outside'?4400:kind==='bad'?-1:2300,
 };
};
const revoke=URL.revokeObjectURL;
window.revocations=0;
URL.revokeObjectURL=(url)=>{window.revocations++;revoke.call(URL,url);};
createApp({setup:()=>()=>[
 h('p',{id:'source-event'},'SYNTHETIC_SOURCE_EVENT'),
 h(PluginHitReplay,{eventId:eventId.value,taskId:taskId.value,grant:grant.value}),
]}).mount('#app');
`;
const result=await build({
 configFile:false,logLevel:'error',root:fileURLToPath(new URL('../',import.meta.url)),
 define:{'process.env.NODE_ENV':JSON.stringify('production')},
 plugins:[vue(),{name:'replay-test-session',enforce:'pre',
   resolveId(id){return id==='@vben/stores'?'\0fixture-stores':null;},
   load(id){return id==='\0fixture-stores'?'export const useAccessStore=()=>({accessToken:"fixture-only-replay"});':null;}},
 {name:'replay-browser-fixture',resolveId(id){return id.endsWith('/fixture-entry')?'\0fixture-entry':null;},load(id){return id==='\0fixture-entry'?source:null;}}],
 build:{write:false,minify:false,lib:{entry:'fixture-entry',formats:['es'],fileName:'fixture'}},
});
const output=(Array.isArray(result)?result[0]:result).output;
const js=output.find(item=>item.type==='chunk');
const css=output.find(item=>item.fileName.endsWith('.css'));
assert.ok(js&&css);
let requests=0;
let cancellations=0;
const server=createServer((req,res)=>{
 const path=req.url;
 if(path==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'}).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel=stylesheet href=/style.css><div id=app></div><script type=module src=/app.js></script>');return;}
 if(path==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(js.code);return;}
 if(path==='/style.css'){res.writeHead(200,{'content-type':'text/css'}).end(css.source);return;}
 if(path?.endsWith('.mp4')){
   assert.equal(req.headers.authorization,'Bearer fixture-only-replay');
   assert.equal(req.headers.range,undefined);
   assert.ok(!path.includes('fixture-only-replay'));
 }
 if(path==='/denied.mp4'){requests++;res.writeHead(403).end();return;}
 if(path==='/slow.mp4'){
   requests++;res.writeHead(200,{'content-type':'video/mp4'});res.write(fixture[0].raw.subarray(0,100));
   const timer=setTimeout(()=>res.end(fixture[0].raw.subarray(100)),2000);
   res.once('close',()=>{if(!res.writableEnded)cancellations++;clearTimeout(timer);});return;
 }
 const match=/^\/(archive|expected)-(\d+)\.(?:mp4|png)$/.exec(path);
 const row=match&&fixture[Number(match[2])];
 if(!row){res.writeHead(404).end();return;}
 const clip=match[1]==='archive';
 if(clip)requests++;
 const body=clip?row.raw:row.png;
 res.writeHead(200,{'content-type':clip?'video/mp4':'image/png','content-length':body.length}).end(body);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.BROWSER_BIN?{executablePath:process.env.BROWSER_BIN}:{});
try {
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 page.setDefaultTimeout(8000);
 await page.route('**/*',r=> new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin);
 const seek=page.getByRole('button',{name:'跳到命中帧'});
 const play=page.getByRole('button',{name:'从命中帧播放'});
 const player=page.locator('video');
 const apply=(kind,index)=>page.evaluate(([kind,index])=>window.applyFixture(kind,index),[kind,index]);
 await page.getByText('无可回看的授权录像。').waitFor();
 assert.equal(requests,0);
 await apply('bad');
 assert.equal(await seek.count(),0);
 assert.equal(requests,0);
 let maxDiff=0;
 for(let i=0;i<fixture.length;i++){
  await apply('valid',i);await seek.click();await play.waitFor();
  const metrics=await page.evaluate(async (index)=>{
   const v=document.querySelector('video');
   const canvas=document.createElement('canvas');
   canvas.width=v.videoWidth;canvas.height=v.videoHeight;
   const ctx=canvas.getContext('2d');
   ctx.drawImage(v,0,0);
   const actual=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   const expectedImg=new Image();expectedImg.src='/expected-'+index+'.png';await expectedImg.decode();
   ctx.drawImage(expectedImg,0,0);
   const expected=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   let sum=0;for(let k=0;k<actual.length;k++)if(k%4!==3)sum+=Math.abs(actual[k]-expected[k]);
   return {time:v.currentTime,paused:v.paused,width:v.videoWidth,height:v.videoHeight,diff:sum/(actual.length*.75)};
  },i);
  assert.ok(Math.abs(metrics.time-2.3)<.035);
  assert.equal(metrics.paused,true);
  assert.equal(metrics.width,224);assert.equal(metrics.height,144);
  assert.ok(metrics.diff<=5,JSON.stringify(metrics));
  maxDiff=Math.max(maxDiff,metrics.diff);
  await play.click();
  await page.waitForFunction(()=>document.querySelector('video').currentTime>2.38);
  const before=await page.evaluate(()=>window.revocations);
  await apply('revoke');
  assert.equal(await player.count(),0);
  assert.equal(await seek.count(),0);
  assert.ok((await page.evaluate(()=>window.revocations))>before);
 }
 await apply('outside');await seek.click();await page.getByText('命中时间超出录像范围，无法回看。').waitFor();
 assert.equal(await player.count(),0);
 await apply('denied');await seek.click();await page.getByText('录像暂时无法读取；事件仍可查看。').waitFor();
 assert.equal(await player.count(),0);
 await apply('slow');const listening=page.waitForResponse(r=>r.url().endsWith('/slow.mp4'));
 await seek.click();await listening;await apply('switch');
 await page.getByText('无可回看的授权录像。').waitFor();
 await new Promise(r=>setTimeout(r,2200));
 assert.equal(await seek.count(),0);
 assert.equal(await player.count(),0);
 assert.ok(cancellations>=1);
 assert.ok(await page.getByText('SYNTHETIC_SOURCE_EVENT').isVisible());
 console.log(`PLUGIN_HIT_REPLAY_BROWSER_PASS: 4/4 verified #160 archives; 2.3s paused RGB max mean diff ${maxDiff.toFixed(2)}; resume, no grant, bad/late offset, 403, revoke and task switch cancellation pass.`);
}finally{await browser.close();server.close();}
