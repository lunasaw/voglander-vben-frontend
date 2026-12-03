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
  proxy:process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY,bypass:'localhost,127.0.0.1'}:undefined,
  args:['--enable-unsafe-swiftshader','--disable-features=HttpsUpgrades','--allow-loopback-in-peer-connection','--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
const page=await browser.newPage({viewport:{width:1440,height:1250},reducedMotion:'reduce',ignoreHTTPSErrors:true});
try {
  // Visual acceptance needs local application and AMap traffic, not third-party analytics.
  const own=new URL(host).origin;
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const permitted=url.origin===own||/(^|\.)(amap|autonavi)\.com$/.test(url.hostname);
    return permitted?route.continue():route.abort();
  });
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
  const withMap=process.env.VOG_EXPECT_MAP==='1';
  if(withMap){
    await page.waitForFunction(()=>[...document.querySelectorAll('[aria-label="演练区域地图"] img')].some(
      img=>/amap\.com|autonavi\.com/.test(img.src)&&img.naturalWidth>=180),null,{timeout:50000});
    const satellite=page.getByRole('button',{name:'卫星底图',exact:true});
    await satellite.isEnabled() || await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==='卫星底图'&&!b.disabled),null,{timeout:7000}).catch(()=>{});
    if(await satellite.isEnabled()){
      await satellite.click();
      const received=await page.waitForFunction(()=>[...document.querySelectorAll('[aria-label="演练区域地图"] img')].some(
        img=>/webst|satellite|style=6/i.test(img.src)&&img.naturalWidth>=180),null,{timeout:10000}).then(()=>true).catch(()=>false);
      if(!received)await page.getByRole('button',{name:'矢量底图',exact:true}).click();
      console.log('Basemap:',received?'AMap satellite':'AMap vector fallback');
    }
  }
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
  for(let i=0;i<130;i++){
    final=await read();
    if(final.status!=='running')break;
    await new Promise(done=>setTimeout(done,750));
  }
  assert.equal(final.status,'complete');
  const observations=final.events.filter(e=>['match','empty','different','failed'].includes(e.kind));
  const ticks=(key)=>observations.filter(e=>e.camera===key).map(e=>e.elapsed);
  const studioTicks=ticks('studio');
  assert.equal(studioTicks[0],3);
  const firstStudioHit=observations.find(e=>e.camera==='studio'&&e.kind==='match');
  assert(firstStudioHit);
  const baseStudio=studioTicks.filter(t=>t<=firstStudioHit.elapsed);
  assert(baseStudio.length>=2&&baseStudio.slice(1).every((tick,i)=>tick-baseStudio[i]>=5));
  const firstNorthHit=observations.find(e=>e.camera==='north'&&e.kind==='match');
  assert(firstNorthHit&&ticks('north').some(t=>t>firstNorthHit.elapsed&&t-firstNorthHit.elapsed<5));
  const stops=final.events.filter(e=>e.kind==='locked'||e.kind==='reacquired');
  assert.deepEqual(stops.map(e=>e.camera),['north','studio','west','plaza','east']);
  assert(final.events.filter(e=>e.kind==='lost').length>=4);
  assert.equal(Object.keys(final.recordings).length,5);
  assert(stops.every(e=>Number.isFinite(e.mediaOffset)&&e.mediaOffset>=0));
  if(withMap){
    await page.waitForFunction(()=>document.querySelectorAll('[data-route-order]').length===5);
    await page.getByRole('button',{name:'查看已见路线'}).click();
    const end=page.locator('[data-route-order="5"]');
    assert.match(await end.innerText(),/东门/);
    assert.equal(await page.locator('.fixture-route-heading').count(),4);
    await page.locator('[data-route-order="5"]').click();
    const ending=stops.at(-1);
    await page.waitForFunction((offset)=>[...document.querySelectorAll('video')].some(v=>
      v.src.startsWith('blob:')&&v.currentTime>=offset-0.4&&v.videoWidth===640),ending.mediaOffset);
    await page.getByRole('button',{name:'查看已见路线'}).click();
    await page.getByLabel('演练区域地图').scrollIntoViewIfNeeded();
    await page.waitForTimeout(1000);
    await page.screenshot({path:join(out,'04-five-stops.png'),animations:'disabled'});
  }
  const asset=final.recordings.studio;
  assert.equal((await page.request.get(api+'/evidence/'+asset)).status(),401);
  const mp4=await page.request.get(api+'/evidence/'+asset,{headers});
  assert.equal(mp4.headers()['content-type'],'video/mp4');
  assert.equal((await mp4.body()).subarray(4,8).toString(),'ftyp');
  assert.equal((await(await post('/live/north')).json()).code,404);
  console.log('PASS: five in-order camera observations and gap handling; authenticated live and replay; normal vs accelerated sampling');
} finally{await browser.close();}
