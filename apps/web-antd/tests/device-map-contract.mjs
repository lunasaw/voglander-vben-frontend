/** Browser contract test. Network tiles are not involved: only the AMap SDK is stubbed. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080';
const password = process.env.VOG_ADMIN_PASSWORD;
const north = '34020000001320000081';
const south = '34020000001320000082';
assert(password);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.route('https://webapi.amap.com/maps?*', (route) => route.fulfill({ contentType:'application/javascript', body:`
  const cd = { positions: [], center: null, zoom: 10, conversions: 0 };
  class TileLayer {}
  TileLayer.RoadNet = TileLayer;
  TileLayer.Satellite = TileLayer;
  class Map {
    constructor(host) { this.host = host; this.observe(); }
    observe() { this.host.dataset.mapContract = JSON.stringify(cd); }
    on(name, fn) { if(name==='complete') queueMicrotask(fn); }
    add(m) { this.host.append(m.content); cd.positions.push(m.point); this.observe(); }
    remove(m) { m.content.remove(); }
    addControl() {}
    getZoom() { return cd.zoom; }
    setZoom(z) { cd.zoom=z;this.observe(); }
    setZoomAndCenter(z,p) { cd.zoom=z;cd.center=p;this.observe(); }
    setFitView() {}
    setLayers() {}
    destroy() {}
  }
  class Marker {
    constructor(o) { this.point=o.position; this.content=o.content; }
    on() {}
    setPosition(p) { this.point=p; }
    setContent(el) { this.content.replaceWith(el); this.content=el; }
  }
  window.AMap = { Map, Marker, TileLayer, convertFrom(raw,datum,done){
    if(datum!=='gps') throw Error('wrong datum');
    cd.conversions++;
    const p=[raw[0]+.006, raw[1]+.002];
    done('complete',{ locations:[{getLng:()=>p[0],getLat:()=>p[1]}] });
  } };
  ` }));
  await page.goto(base);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: 'login', exact: true }).click();
  await page.getByText('设备地图', { exact: true }).first().click();
  await page.getByText('已定位 2 / 2', { exact: true }).waitFor({timeout:20_000});
  await page.locator(`[data-device="${north}"]`).click();
  const geo = page.getByLabel('高德设备地图');
  const observed = async () => JSON.parse(await geo.getAttribute('data-map-contract'));
  const before = await observed();
  assert(before.positions.some((p) => p[0] === before.center[0] && p[1] === before.center[1]));
  assert.equal(before.conversions, 2);
  await page.getByRole('button',{name:'放大地图'}).click();
  await page.getByRole('button',{name:'缩小地图'}).click();
  await page.locator(`[data-device="${north}"]`).click();
  const after = await observed();
  assert.deepEqual(after.center,before.center);
  assert.equal(after.conversions,before.conversions);
  await page.locator(`[data-device="${south}"]`).click();
  const other = (await observed()).center;
  assert.notDeepEqual(other,before.center);
  assert(before.positions.some((p) => p[0] === other[0] && p[1] === other[1]));
  console.log('PASS: real GB28181 device inputs, consistent marker and center across zoom; stubbed SDK, no live tiles');
} finally {
  await browser.close();
}
