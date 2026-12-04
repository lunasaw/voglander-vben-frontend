"""Exercise the actual Voglander login and node detail route."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from datetime import datetime, timezone
from urllib.parse import urlsplit
import subprocess
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

def product(work, root, zlm_port, key, stack, stop, port, wait_for, evidence):
    data = work/'vog-data'
    data.mkdir()
    redis_port, backend_port, edge_port = [port() for _ in range(3)]
    proc = subprocess.Popen([os.environ.get('VOG_REDIS_EXECUTABLE',root.parent/'maptools/redis/src/redis-server'),'--bind','127.0.0.1',
        '--port',str(redis_port),'--save','','--appendonly','no'],stdout=subprocess.DEVNULL)
    stack.callback(stop, proc)
    jar = os.environ.get('VOG_JAR_PATH',root/'trees/voglander/voglander-web/target/voglander.jar')
    password = secrets.token_urlsafe(24)
    env = {**os.environ,'VOG_ADMIN_PASSWORD':password,'VOG_ZLM_SECRET':key,'VOG_JWT_SECRET':secrets.token_hex(32)}
    logfile = stack.enter_context((root/'lab/product.log').open('w'))
    archive = os.environ.get('LAB_ARCHIVE_WEB')
    offset = int(os.environ.get('LAB_ARCHIVE_OFFSET','0'))
    hours, minutes = divmod(abs(offset),60)
    jvm_zone = f'GMT{"+" if offset>=0 else "-"}{hours:02}:{minutes:02}'
    archive_args = [f'-Duser.timezone={jvm_zone}'] if archive else []
    spring = subprocess.Popen([os.environ.get('VOG_JAVA_EXECUTABLE',root.parent/'maptools/jdk/bin/java'),'-XX:ActiveProcessorCount=2','-Xmx570m',*archive_args,
        f'-Duser.home={data}','-jar',jar,'--spring.profiles.active=prod,repo,inte',
        f'--server.port={backend_port}','--server.address=127.0.0.1',
        '--spring.data.redis.host=127.0.0.1',f'--spring.data.redis.port={redis_port}',
        f'--spring.datasource.dynamic.datasource.master.url=jdbc:sqlite:{data}/app.db?journal_mode=WAL&busy_timeout=5000',
        '--local.sip.enable=false','--local.sip.server.enabled=false','--local.sip.client.enabled=false',
        '--voglander.bootstrap.local-media=true','--local.zlm.host=127.0.0.1',f'--local.zlm.port={zlm_port}',
        '--local.zlm.server-id=zlm-lab','--local.zlm.secret=${VOG_ZLM_SECRET}',
        '--voglander.bootstrap.admin-password=${VOG_ADMIN_PASSWORD}',
        '--springdoc.api-docs.enabled=false','--springdoc.swagger-ui.enabled=false',
        *(['--voglander.cloud-recordings.enabled=true',f'--voglander.cloud-recordings.path={archive}'] if archive else [])],
        env=env,cwd=work,stdout=logfile,stderr=logfile)
    stack.callback(stop, spring)
    backend = f'http://127.0.0.1:{backend_port}'
    wait_for(lambda:urlopen(backend+'/api/v1/health',timeout=2).status==200,40)
    if archive:
        from continuity import DEVICE,CHANNEL
        with sqlite3.connect(data/'app.db') as db:
            db.execute("insert into tb_device (device_id,status,name,ip,port,server_ip) values (?,1,?, '127.0.0.1',15060,'127.0.0.1')",
                       (DEVICE,'Synthetic recording device'))
            db.execute("insert into tb_device_channel (device_id,channel_id,status,name) values (?,?,1,?)",
                       (DEVICE,CHANNEL,'Synthetic archive channel'))
    capability = '/api/v1/media-node-capabilities/zlm-lab'
    try:
        urlopen(backend+capability,timeout=3)
        raise AssertionError('Anonymous request unexpectedly accepted')
    except HTTPError as error:
        assert error.code==401,error.code
    class Edge(SimpleHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_GET(self):
            if self.path.startswith('/api/'):
                return self.forward()
            if not Path(self.translate_path(self.path)).is_file():
                self.path='/index.html'
            return super().do_GET()
        def do_POST(self): self.forward()
        def forward(self):
            uri = backend+self.path.removeprefix('/api')
            headers = {k:v for k,v in self.headers.items() if k.lower() in ('authorization','content-type','x-node-key','range')}
            body = self.rfile.read(int(self.headers.get('Content-Length',0))) if self.command=='POST' else None
            try:
                result = urlopen(Request(uri,headers=headers,data=body,method=self.command),timeout=8)
            except HTTPError as error:
                result = error
            with result:
                data = result.read()
                self.send_response(result.code)
                self.send_header('Content-Type',result.headers.get('Content-Type','application/json'))
                for name in ('Content-Range','Accept-Ranges'):
                    if result.headers.get(name): self.send_header(name,result.headers[name])
                self.send_header('Content-Length',str(len(data)))
                self.end_headers()
                self.wfile.write(data)
    dist = root/('trees/voglander-vben-frontend-continuity-review' if archive else 'trees/voglander-vben-frontend')/'apps/web-antd/dist'
    dist = Path(os.environ.get('VOG_DIST',dist))
    edge = ThreadingHTTPServer(('127.0.0.1',edge_port),partial(Edge,directory=dist))
    threading.Thread(target=edge.serve_forever,daemon=True).start()
    stack.callback(edge.shutdown)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ['CHROMIUM_EXECUTABLE'])
        page = browser.new_page(viewport={'width':1440,'height':1000},timezone_id='UTC')
        page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(f'http://127.0.0.1:{edge_port}/') else route.abort())
        site = f'http://127.0.0.1:{edge_port}/'
        trace = []
        page.on('response', lambda r: trace.append((r.request.method,re.sub(r'/file/[^?]+','/file/{clip}',r.url.split('?')[0]),r.status)) if '/api/' in r.url else None)
        page.goto(site)
        page.get_by_role('textbox',name=re.compile('请输入用户名|username',re.I)).fill('admin')
        page.locator('input[type=password]').fill(password)
        try:
            with page.expect_response(lambda r:r.url.endswith('/api/auth/login') and r.request.method=='POST') as login:
                page.get_by_role('button', name='login', exact=True).click()
            login_result = login.value.json()
            assert login_result['code']==0
            page.wait_for_function("!location.hash.includes('/auth/login')")
            if archive:
                return cloud_timeline(page,site,evidence,DEVICE,CHANNEL)
            endpoint = site+'api'+capability
            with page.expect_response(lambda r:r.url==endpoint) as response:
                page.goto(site+'#/media/node/detail/zlm-lab')
            body = response.value.json()
            assert '/index/api/pauseStream' in body['data'],body
        finally:
            (evidence/'product-http.json').write_text(json.dumps({'url':page.url.split('?')[0],'requests':trace},indent=2))
        search = page.get_by_role('textbox',name=re.compile('按 API 路径筛选|Filter by API path'))
        search.fill('pauseStream')
        cell = page.get_by_role('cell',name='/index/api/pauseStream',exact=True)
        cell.wait_for()
        assert page.get_by_role('cell',name='/index/api/whep',exact=True).count()==0
        search.scroll_into_view_if_needed()
        page.screenshot(path=evidence/'voglander-node-capabilities.png')
        browser.close()
    return {'anonymous_http':401,'authenticated_capabilities':len(body['data']),'search':'pauseStream'}


def cloud_timeline(page,site,evidence,device,channel):
    page.goto(site+'#/device/channel/'+device)
    row=page.get_by_role('row').filter(has_text='Synthetic archive channel')
    row.get_by_role('button',name='实时点播').click()
    page.get_by_role('button',name='云端录像',exact=True).click()
    panel=page.get_by_role('region',name='云端录像')
    boundary=int(os.environ['LAB_ARCHIVE_BOUNDARY'])
    def wall(ms, minutes=False):
        return datetime.fromtimestamp(ms/1000,timezone.utc).strftime('%Y-%m-%dT%H:%M' if minutes else '%Y-%m-%dT%H:%M:%S')
    panel.get_by_label('开始').fill(wall(boundary-60000,True))
    panel.get_by_label('结束').fill(wall(boundary+60000,True))
    with page.expect_response(lambda r:'/api/v1/cloud-recordings/list' in r.url) as queried:
        panel.get_by_role('button',name='查询云录像').click()
    clips=queried.value.json()['data']
    assert len(clips)>=4,clips
    chronological=list(reversed(clips))
    video=panel.get_by_label('云端录像视频')
    measure="""() => {
      const v=document.querySelector('video[aria-label="云端录像视频"]');
      if (!v) return null;
      return { path:new URL(v.src).pathname, sec:v.currentTime, width:v.videoWidth,
        frames:v.getVideoPlaybackQuality().totalVideoFrames };
    }"""
    def key(clip):
        return '/file/'+clip['key']
    def decoded(clip):
        return page.wait_for_function(
            """(suffix)=>{const v=document.querySelector('video[aria-label="云端录像视频"]');
return v&&new URL(v.src).pathname.endsWith(suffix)&&v.videoWidth===320&&v.getVideoPlaybackQuality().totalVideoFrames>=2}""",
            arg=key(clip),timeout=12000)
    # Start on the last file whose archive filename began before local midnight.
    start_index=max(i for i,clip in enumerate(chronological)
                    if datetime.fromisoformat(clip['startedAt']).timestamp()*1000<boundary)
    before,after=chronological[start_index:start_index+2]
    panel.get_by_role('button',name='播放云录像').nth(len(clips)-1-start_index).click()
    decoded(before)
    video.scroll_into_view_if_needed()
    panel.screenshot(path=evidence/'cloud-before-midnight.png')
    transition=page.evaluate("""() => new Promise((resolve,reject)=>{
      const old=document.querySelector('video[aria-label="云端录像视频"]');
      const timer=setTimeout(()=>reject(Error('No decoded next segment')),9000);
      old.addEventListener('ended',()=>{
        const ended=performance.now();
        const track=()=>{
          const next=document.querySelector('video[aria-label="云端录像视频"]');
          if(next && next!==old && next.getVideoPlaybackQuality().totalVideoFrames>=2){
            clearTimeout(timer);resolve(Math.round(performance.now()-ended));
          } else requestAnimationFrame(track);
        };
        requestAnimationFrame(track);
      },{once:true});
    })""")
    decoded(after)
    automatic=page.evaluate(measure)
    assert automatic['path'].endswith(key(after))
    panel.screenshot(path=evidence/'cloud-after-midnight.png')
    # Exact start of the next clip must select that clip even if close metadata overlap.
    panel.get_by_label('录像时间').fill(wall(int(datetime.fromisoformat(after['startedAt']).timestamp()*1000)))
    panel.get_by_role('button',name='跳转到录像时间').click()
    decoded(after)
    boundary_seek=page.evaluate(measure)
    assert boundary_seek['sec']<1.1,boundary_seek
    # Seeking inside the prior file crosses the boundary in reverse.
    panel.get_by_label('录像时间').fill(wall(int(datetime.fromisoformat(before['startedAt']).timestamp()*1000)+1000))
    panel.get_by_role('button',name='跳转到录像时间').click()
    decoded(before)
    reverse=page.evaluate(measure)
    assert .9<=reverse['sec']<2.2,reverse
    # Archive player URL must serve ranges with a valid scoped ticket only.
    url=video.get_attribute('src')
    ranged=page.request.get(url,headers={'Range':'bytes=0-511'})
    assert ranged.status==206 and ranged.body()[4:8]==b'ftyp'
    invalid=page.request.get(url.split('?')[0]+'?ticket=invalid')
    assert invalid.status==404
    for item in (automatic,boundary_seek,reverse): item.pop('path')
    return {'clips':len(clips),'transition_milliseconds':transition,'after_frames':automatic,
            'exact_boundary_seek':boundary_seek,'reverse_seek':reverse,'range_http':206,'invalid_ticket_http':404}
