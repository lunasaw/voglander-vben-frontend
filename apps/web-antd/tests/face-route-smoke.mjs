/** Real native GB28181, FFmpeg/ZLM, YuNet/SFace, evidence storage, AMap & browser acceptance. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const host=process.env.VOG_BASE_URL || 'http://localhost:8080';
const out=process.env.VOG_SMOKE_OUTPUT || 'test-results/face-route';
const api=host+'/api/api/v1/synthetic-vision';
const provider=process.env.HTTPS_PROXY;
await mkdir(out,{recursive:true});
assert(process.env.VOG_ADMIN_PASSWORD,'Use a seeded isolated deployment');
const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,
  proxy: provider?{server:provider,bypass:'localhost,127.0.0.1'}:undefined,
  args:['--enable-unsafe-swiftshader','--disable-features=HttpsUpgrades'],
});
const page=await browser.newPage({viewport:{width:1440,height:1160},ignoreHTTPSErrors:true,reducedMotion:'reduce'});
try {
  assert.equal((await page.request.get(api+'/face')).status(),401);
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
  const actor=page.getByRole('button',{name:/橙衣角色 A/});
  await actor.waitFor({timeout:30000});
  await page.getByLabel('搜索人脸').fill('amber');
  await actor.click();
  const deck=page.getByLabel('演练区域地图');
  await page.waitForFunction((el)=>[...el.querySelectorAll('img')].filter(img=>
    /amap\.com|autonavi\.com/.test(img.src)&&img.naturalWidth>=180).length>2,
    await deck.elementHandle(),{timeout:55000});
  const sat=page.getByRole('button',{name:'卫星底图',exact:true});
  if(await sat.isEnabled()){
    await sat.click();
    const full=await page.waitForFunction((el)=>[...el.querySelectorAll('img')].filter(img=>
      /webst|satellite|style=6/i.test(img.src)&&img.naturalWidth>=180).length>=4,
      await deck.elementHandle(),{timeout:9500}).then(()=>true).catch(()=>false);
    if(!full)await page.getByRole('button',{name:'矢量底图',exact:true}).click();
    console.log('Basemap for recording:',full?'AMap satellite':'AMap vector (fallback during tile delivery)');
  }
  const top=()=>page.getByLabel('搜索人脸').evaluate((node)=>{
    for(let el=node;el;el=el.parentElement) if(el.scrollTop) el.scrollTop=0;
    window.scrollTo(0,0);
  });
  await top();
  await page.screenshot({path:join(out,'01-search.png'),animations:'disabled'});

  const requested=page.waitForResponse(r=>r.url()===api+'/face/search'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'开始人脸检索'}).click();
  const started=await(await requested).json();
  assert.equal(started.code,0,JSON.stringify(started));
  const id=started.data.id;
  const phase=page.getByTestId('face-phase');
  const proof=page.getByAltText('高德命中点对应原始机位截图');
  const hasNativeProof=()=>page.waitForFunction(()=>[...document.images].some(i=>
    i.alt==='高德命中点对应原始机位截图'&&i.naturalWidth===640&&i.naturalHeight===360));
  await phase.getByText('目标已锁定',{exact:true}).waitFor({timeout:50000});
  await proof.waitFor();
  await hasNativeProof();
  await page.locator('.face-map-hit').waitFor();
  await page.waitForTimeout(900);
  await top();
  await page.screenshot({path:join(out,'02-locked.png'),animations:'disabled'});

  await phase.getByText('目标丢失',{exact:true}).waitFor({timeout:24000});
  await page.getByText('盲区没有观测证据',{exact:true}).waitFor();
  await top();
  await page.screenshot({path:join(out,'03-lost.png'),animations:'disabled'});

  await phase.getByText('另一机位重新命中',{exact:true}).waitFor({timeout:18000});
  await hasNativeProof();
  await page.locator('.face-map-hit').filter({hasText:'A 区'}).waitFor();
  await page.locator('.face-map-hit').filter({hasText:'B 区'}).waitFor({timeout:24000});
  await page.getByRole('button',{name:'查看已见路线'}).click();
  await page.waitForTimeout(1500);
  await top();
  await page.screenshot({path:join(out,'04-reacquired.png'),animations:'disabled'});

  await page.getByRole('button',{name:'打开原始截图'}).click();
  const native=page.getByAltText('未叠加检测框的原始抓拍');
  await native.waitFor();
  assert.equal(await native.evaluate(el=>el.naturalWidth),640);
  await page.screenshot({path:join(out,'05-evidence.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Close',exact:true}).click();

  let report;
  for(let i=0;i<112;i++){
    report=(await(await page.request.get(api+'/face/'+id,{headers})).json()).data;
    if(report.status!=='running') break;
    await new Promise(r=>setTimeout(r,1000));
  }
  assert.equal(report.status,'complete',JSON.stringify(report));
  const milestones=report.events.filter(e=>['locked','lost','reacquired'].includes(e.kind));
  assert.deepEqual(milestones.slice(0,9).map(e=>[e.kind,e.camera??null]),[['locked','north'],['lost',null],['reacquired','studio'],['lost',null],['reacquired','west'],['lost',null],['reacquired','plaza'],['lost',null],['reacquired','east']]);
  assert(milestones[0].at<milestones[1].at&&milestones[1].at<milestones[2].at);
  assert(!milestones[1].evidence);
  assert(report.events.some(e=>e.camera==='studio'&&e.kind==='different'&&e.elapsed<milestones[2].elapsed));
  for(const m of [milestones[0],milestones[2]]){
    const unauthorized=await page.request.get(api+'/evidence/'+m.evidence);
    assert.equal(unauthorized.status(),401);
    const jpg=await page.request.get(api+'/evidence/'+m.evidence,{headers});
    assert.equal(jpg.headers()['content-type'],'image/jpeg');
    assert.deepEqual((await jpg.body()).subarray(0,2),Buffer.from([255,216]));
  }
  const roster=(await(await page.request.get(api+'/face',{headers})).json()).data;
  assert(roster.actors.every(a=>!('feature' in a)));
  const refused=(await(await page.request.post(api+'/face/search',{headers,data:{subject:'external',url:'https://external.test/'}})).json()).code;
  assert.equal(refused,400);
  console.log('PASS real face route: '+JSON.stringify(milestones.map(e=>[e.kind,e.elapsed,e.camera,e.score])));
} catch(e) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-6500));
  await page.screenshot({path:join(out,'failed.png')}).catch(()=>{});
  throw e;
} finally {await browser.close();}
