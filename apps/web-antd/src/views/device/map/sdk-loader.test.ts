import { describe,expect,it,vi } from 'vitest';
import { createSdkLoader } from './sdk-loader';

describe('AMap boot',()=>{
  it('shares a cold start and retries transient failures',async()=>{
    const sdk={Map:class {}};
    const start=vi.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValue(sdk);
    const load=createSdkLoader(start,()=>Promise.resolve());
    const first=load('demo');
    expect(load('demo')).toBe(first);
    expect(await first).toBe(sdk);
    expect(await load('demo')).toBe(sdk);
    expect(start).toHaveBeenCalledTimes(2);
  });
  it('lets a later action retry after the bounded attempt fails',async()=>{
    const start=vi.fn().mockRejectedValueOnce(Error('offline')).mockRejectedValueOnce(Error('offline')).mockResolvedValue({ok:true});
    const load=createSdkLoader(start,()=>Promise.resolve());
    await expect(load('demo')).rejects.toThrow('offline');
    await expect(load('demo')).resolves.toEqual({ok:true});
  });
});
