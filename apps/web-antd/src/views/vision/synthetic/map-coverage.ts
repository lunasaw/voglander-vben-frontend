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

export type BaseLayer = 'road' | 'satellite';
export const MIN_TILE_COVERAGE = 21 / 24;

export function tileKind(url: URL, ownOrigin: string): BaseLayer | undefined {
  if (!/(^|\.)(amap|autonavi)\.com$/.test(url.hostname)
    && !(url.origin === ownOrigin && url.pathname.startsWith('/_AMapService/'))) return;
  const style = url.searchParams.get('style');
  if (style === '6' || /satellite/i.test(url.pathname) || /^webst\d*\./i.test(url.hostname)) return 'satellite';
  if (/\/(?:appmaptile|tile)(?:[./]|$)/i.test(url.pathname) && (!style || ['7','8'].includes(style))) return 'road';
}

/** Check decoded provider images, not SDK readiness or overlays. */
export function baseLayerCoverage(host: HTMLElement, layer: BaseLayer, warming = false) {
  const ownOrigin = host.ownerDocument.location.origin;
  const tiles = [...host.querySelectorAll<HTMLImageElement>('.amap-layer-tile img')].flatMap(image => {
    let url: URL;
    try { url = new URL(image.currentSrc || image.src, ownOrigin); } catch { return []; }
    if (tileKind(url, ownOrigin) !== layer || !image.complete || image.naturalWidth < 128) return [];
    for (let element: HTMLElement | null = image; element && element !== host; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.visibility !== 'visible' || style.display === 'none'
        || Number(style.opacity) < (warming ? .001 : .9)) return [];
    }
    const rect = image.getBoundingClientRect();
    return rect.width >= 100 && rect.height >= 100 ? [rect] : [];
  });
  return visibleCoverage(host.getBoundingClientRect(), tiles);
}
