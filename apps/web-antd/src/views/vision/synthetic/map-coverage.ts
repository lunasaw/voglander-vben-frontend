type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export function visibleCoverage(view: Box, tiles: Box[]) {
  if(view.right<=view.left || view.bottom<=view.top) return 0;
  let covered=0;
  for(let ix=1;ix<=6;ix++) for(let iy=1;iy<=4;iy++) {
    const x=view.left+(view.right-view.left)*ix/7;
    const y=view.top+(view.bottom-view.top)*iy/5;
    if(tiles.some(t=>x>=t.left&&x<t.right&&y>=t.top&&y<t.bottom)) covered++;
  }
  return covered/24;
}

/** Availability is based on decoded, laid-out imagery, not request success. */
export function satelliteCoverage(host: HTMLElement) {
  const tiles=[...host.querySelectorAll<HTMLImageElement>('.amap-layer-tile img')].flatMap(image=>{
    let url:URL;
    try { url=new URL(image.src,location.href); } catch { return []; }
    if(!/(^|\.)((amap|autonavi)\.com)$/.test(url.hostname)
      || (!/^webst/i.test(url.hostname) && !/satellite/i.test(url.pathname) && url.searchParams.get('style')!=='6')
      || !image.complete || image.naturalWidth<128) return [];
    const rect=image.getBoundingClientRect();
    return rect.width>=100&&rect.height>=100?[rect]:[];
  });
  return visibleCoverage(host.getBoundingClientRect(),tiles);
}
