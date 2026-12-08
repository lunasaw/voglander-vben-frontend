import { describe, expect, it, vi } from 'vitest';
import { loadReplayClip, resolveHitReplay, validSeekTarget } from './hit-replay';

const origin = 'https://platform.example';
const grant = { taskId:'t1',eventId:'e1',mediaPath:'/fixtures/local.mp4',offsetMs:2300 };
describe('scoped hit replay',() => {
  it('accepts only a current platform-issued same-origin path and precise offset',() => {
    expect(resolveHitReplay(grant,'t1','e1',origin)).toEqual({ url:origin+'/fixtures/local.mp4',offsetSeconds:2.3 });
    expect(resolveHitReplay(grant,'t2','e1',origin)).toBeUndefined();
    expect(resolveHitReplay(grant,'t1','e2',origin)).toBeUndefined();
    for (const mediaPath of ['//elsewhere.test/a.mp4','/\\elsewhere.test/a.mp4','https://elsewhere.test/','blob:x','/video.mp4?token=123','/video.mp4#crc','/%2f/e','/a/../b']) {
      expect(resolveHitReplay({...grant,mediaPath},'t1','e1',origin)).toBeUndefined();
    }
    for (const offsetMs of [-1,1.25,Infinity,NaN]) {
      expect(resolveHitReplay({...grant,offsetMs},'t1','e1',origin)).toBeUndefined();
    }
  });
  it('never clamps an invalid offset to a different frame',() => {
    expect(validSeekTarget(2.3,4.4)).toBe(true);
    expect(validSeekTarget(4.4,4.4)).toBe(false);
    expect(validSeekTarget(0,Infinity)).toBe(false);
  });
  it('does not follow a redirect; rejects denied, oversized, nonvideo or empty media',async() => {
    const signal=new AbortController().signal;
    const url=window.location.origin+'/fixtures/local.mp4';
    const request=vi.fn()
      .mockResolvedValueOnce(new Response('',{status:403}))
      .mockResolvedValueOnce(new Response('fake HTML',{headers:{'content-type':'text/html'}}))
      .mockResolvedValueOnce(new Response(new Uint8Array(1),{headers:{'content-type':'video/mp4','content-length':'1000000000'}}))
      .mockResolvedValueOnce(new Response(null,{headers:{'content-type':'video/mp4'}}))
      .mockResolvedValueOnce(new Response(new Uint8Array([1,2]),{headers:{'content-type':'video/mp4'}}));
    for(let i=0;i<4;i++) await expect(loadReplayClip(url,signal,'synthetic-only',request)).rejects.toThrow();
    expect(await loadReplayClip(url,signal,'synthetic-only',request)).toMatchObject({size:2,type:'video/mp4'});
    expect(request).toHaveBeenLastCalledWith(url,{
      cache:'no-store',credentials:'same-origin',headers:{Authorization:'Bearer synthetic-only'},mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal,
    });
  });
});
