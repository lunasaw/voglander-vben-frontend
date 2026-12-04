/** E2E through the new vision task page, not the legacy demo page. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const host=process.env.VOG_BASE_URL||'http://localhost:8080';
const directory=process.env.VOG_SMOKE_OUTPUT||'test-results/vision-tasks-live';
const job=process.env.VOG_LIVE_JOB;
assert(process.env.VOG_ADMIN_PASSWORD && job);
await mkdir(directory,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,
  proxy:process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY,bypass:'localhost,127.0.0.1'}:undefined,
  args:['--enable-unsafe-swiftshader','--disable-features=HttpsUpgrades','--allow-loopback-in-peer-connection',
    '--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
const page=await browser.newPage({viewport:{width:1460,height:1300},ignoreHTTPSErrors:true,reducedMotion:'reduce'});
try {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return url.origin===new URL(host).origin || /(^|\.)(amap|autonavi)\.com$/.test(url.hostname)
      ? route.continue():route.abort();
  });
  await page.goto(host);
  await page.getByRole('textbox',{name:'请输入用户名'}).fill('admin');
  await page.locator('input[type=password]').fill(process.env.VOG_ADMIN_PASSWORD);
  await page.getByRole('button',{name:'login',exact:true}).click();
  await page.getByText('视觉任务',{exact:true}).first().click();
  await page.locator('.mission-context .ant-select').click();
  await page.getByText(new RegExp(job.slice(-8))).last().click();
  const satellite=page.getByRole('button',{name:'卫星视图',exact:true});
  if(await satellite.getAttribute('aria-pressed')!=='true') await satellite.click();
  await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>
    v.srcObject instanceof MediaStream&&v.videoWidth===640&&v.videoHeight===360&&v.currentTime>0),null,{timeout:55000});
  await page.screenshot({path:join(directory,'01-live-webrtc.png'),animations:'disabled'});
  await page.locator('.task-timeline').getByText('离开视野',{exact:true}).first().waitFor({timeout:55000});
  await page.screenshot({path:join(directory,'02-lost.png'),animations:'disabled'});
  await page.locator('.task-timeline').getByRole('button',{name:/重新命中/}).first().waitFor({timeout:55000});
  await page.screenshot({path:join(directory,'03-reacquired.png'),animations:'disabled'});
  console.log('PASS: persisted timeline loss and reacquisition with an actual 640×360 WebRTC frame');
} finally {
  await browser.close();
}
