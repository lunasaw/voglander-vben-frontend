import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const host=process.env.VOG_BASE_URL??'http://127.0.0.1:8080';
const password=process.env.VOG_ADMIN_PASSWORD;
const out=process.env.VOG_SMOKE_OUTPUT??'test-results/gb28181-cloud';
assert(password,'Use isolated simulated equipment');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_EXECUTABLE,
  args:['--allow-loopback-in-peer-connection','--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
try{
  await page.goto(host,{waitUntil:'domcontentloaded'});
  await page.getByRole('textbox',{name:'请输入用户名'}).fill('admin');
  await page.locator('input[type=password]').fill(password);
  const login=page.waitForResponse(r=>r.url().endsWith('/api/auth/login'));
  await page.getByRole('button',{name:'login',exact:true}).click();
  assert.equal((await (await login).json()).code,0);
  await page.waitForURL(url=>!url.hash.startsWith('#/auth/'));
  await page.goto(host+'/#/device/channel/34020000001320000011',{waitUntil:'domcontentloaded'});
  await page.getByRole('row').filter({hasText:/FFmpeg-1/}).getByRole('button',{name:'实时点播'}).click();
  await page.waitForFunction(()=>{const v=document.querySelector('video[aria-label="通道视频"]');return v?.videoWidth===640&&v.currentTime>1.2;});
  const stopped=page.waitForResponse(r=>r.url().endsWith('/api/v1/live/stop')&&r.request().method()==='POST');
  await page.getByRole('button',{name:/^停\s*止$/}).click();
  assert.equal((await (await stopped).json()).code,0);

  await page.getByRole('button',{name:'云端录像',exact:true}).click();
  const q=page.waitForResponse(r=>r.url().includes('/api/v1/cloud-recordings/timeline'));
  await page.getByRole('button',{name:'查询云录像'}).click();
  const response=await (await q).json();
  assert(response.code===0&&response.data.segments.length>0,JSON.stringify(response));
  const unauth=await page.request.get(host+'/api/api/v1/cloud-recordings/list?deviceId=34020000001320000011&channelId=34020000001320000001&from=1&to=2');
  assert.equal(unauth.status(),401);
  await page.getByRole('region',{name:'云端录像时间轴'}).waitFor();
  await page.getByRole('button',{name:'播放云录像'}).first().click();
  const video=page.getByLabel('云端录像视频');
  await page.waitForFunction(()=>{const v=document.querySelector('video[aria-label="云端录像视频"]');return v?.videoWidth===640&&v.currentTime>0.2;});
  const url=await video.getAttribute('src');
  const range=await page.request.get(url,{headers:{Range:'bytes=0-511'}});
  assert.equal(range.status(),206);
  assert.match(range.headers()['content-range'],/^bytes 0-511\//);
  assert.equal((await range.body()).toString('ascii',4,8),'ftyp');
  const wrong=new URL(url);
  wrong.searchParams.set('ticket','invalid');
  assert.equal((await page.request.get(wrong.href)).status(),404);
  await page.screenshot({path:join(out,'cloud-recording-ui.png')});
  console.log('PASS: real GB28181 live automatically recorded, listed, played and verified with a scoped HTTP 206 MP4 grant');
}catch(error){
  const state=await page.evaluate(()=>Array.from(document.querySelectorAll('video'),v=>({
    kind:v.getAttribute('aria-label')==='云端录像视频'?'archive':'other',
    errorCode:v.error?.code??null,networkState:v.networkState,readyState:v.readyState,
    width:v.videoWidth,height:v.videoHeight,time:v.currentTime,duration:Number.isFinite(v.duration)?v.duration:null,paused:v.paused,
  }))).catch(()=>[]);
  console.error('Cloud recording browser video state',JSON.stringify(state));
  throw error;
}finally{await browser.close();}
