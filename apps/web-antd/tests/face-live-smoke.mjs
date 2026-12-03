/** Native FFmpeg/ZLMediaKit/face-worker preview and recorded-evidence acceptance. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const host=process.env.VOG_BASE_URL || 'http://localhost:8080';
const out=process.env.VOG_SMOKE_OUTPUT || 'test-results/face-live';
const api=host+'/api/api/v1/synthetic-vision';
await mkdir(out,{recursive:true});
assert(process.env.VOG_ADMIN_PASSWORD,'Use a seeded isolated deployment');
const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,
  args:['--disable-features=HttpsUpgrades','--allow-loopback-in-peer-connection','--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
const page=await browser.newPage({viewport:{width:1440,height:1250},reducedMotion:'reduce'});
try {
  await page.goto(host);
  await page.getByRole('textbox',{name:'请输入用户名'}).fill('admin');
  await page.locator('input[type=password]').fill(process.env.VOG_ADMIN_PASSWORD);
  const login=page.waitForResponse(r=>r.url().endsWith('/api/auth/login')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'login',exact:true}).click();
  const authenticated=await(await login).json();
  assert.equal(authenticated.code,0);
  const headers={Authorization:'Bearer '+authenticated.data.accessToken};
  await page.getByText('天眼演练',{exact:true}).first().click();
  await page.getByRole('button',{name:'登记合成样本'}).click();
  await page.getByRole('button',{name:/橙衣角色 A/}).click();
  const requested=page.waitForResponse(r=>r.url()===api+'/face/search'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'开始人脸检索'}).click();
  const started=await(await requested).json();
  assert.equal(started.code,0);
  const run=api+'/face/'+started.data.id;
  const read=async(local=run)=> (await(await page.request.get(local,{headers})).json()).data;
  const post=(path,data={sdp:'v=0\r\n'})=>page.request.post(run+path,{headers,data});
  const rtc=page.getByLabel('对应机位直播').locator('video');
  const decoded=()=>page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>
    v.srcObject&&v.videoWidth===640&&v.currentTime>0));
  await page.getByTestId('face-phase').getByText('目标已锁定',{exact:true}).waitFor({timeout:40000});
  assert.equal((await(await post('/live/studio')).json()).code,404);
  assert.equal((await page.request.post(run+'/live/north',{data:{sdp:'v=0'}})).status(),401);
  await decoded();
  await rtc.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(out,'01-north-live.png'),animations:'disabled'});
  await page.getByTestId('face-phase').getByText('目标丢失',{exact:true}).waitFor();
  await rtc.waitFor({state:'detached'});
  await page.getByTestId('face-phase').getByText('另一机位重新命中',{exact:true}).waitFor();
  await decoded();
  await rtc.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(out,'02-studio-live.png'),animations:'disabled'});
  await page.getByLabel('事件时间轴').getByRole('button',{name:/重新命中/}).click();
  const replay=page.locator('video[src^="blob:"]');
  await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.src.startsWith('blob:')&&v.currentTime>=18&&v.videoWidth===640));
  await replay.evaluate(el=>el.play());
  await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.src.startsWith('blob:')&&!v.paused&&v.currentTime>=20));
  await replay.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(out,'03-event-replay.png'),animations:'disabled'});
  let final;
  for(let i=0;i<22;i++){
    final=await read();
    if(final.status!=='running')break;
    await new Promise(done=>setTimeout(done,750));
  }
  assert.equal(final.status,'complete');
  const observations=final.events.filter(e=>['match','empty','different','failed'].includes(e.kind));
  const early=(key)=>observations.filter(e=>e.camera===key&&e.elapsed<10).map(e=>e.elapsed);
  assert.deepEqual(early('studio'),[3,8]);
  assert.deepEqual(early('north'),[3,4,5,6,7,8,9]);
  const asset=final.recordings.studio;
  assert.equal((await page.request.get(api+'/evidence/'+asset)).status(),401);
  const mp4=await page.request.get(api+'/evidence/'+asset,{headers});
  assert.equal(mp4.headers()['content-type'],'video/mp4');
  assert.equal((await mp4.body()).subarray(4,8).toString(),'ftyp');
  assert.equal((await(await post('/live/north')).json()).code,404);
  console.log('PASS: decoded both native WebRTC cameras; timeline seeks into the authenticated source MP4; 5s/1s only on the hit camera');
} finally{await browser.close();}
