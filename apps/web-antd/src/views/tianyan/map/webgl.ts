import type { WorkbenchBasemap } from './base-layers';

type GLKind = 'webgl' | 'webgl2';
type RequestContext = (
  kind: GLKind,
  attributes: WebGLContextAttributes,
) => boolean;

function browserContext(kind: GLKind, attrs: WebGLContextAttributes) {
  if (typeof document === 'undefined') return false;
  // The probe canvas is detached and never used to render the map.
  const canvas = document.createElement('canvas');
  const context =
    kind === 'webgl2'
      ? canvas.getContext('webgl2', attrs)
      : canvas.getContext('webgl', attrs);
  if (!context) return false;
  try {
    context.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Some browsers do not expose the optional context reclamation extension.
  }
  return true;
}

/** Match AMap's default performance policy. Never retry with software caveats allowed. */
export function supportsNormalWebGL(request: RequestContext = browserContext) {
  const kinds: GLKind[] = ['webgl2', 'webgl'];
  return kinds.some((kind) => {
    try {
      return request(kind, { failIfMajorPerformanceCaveat: true });
    } catch {
      return false;
    }
  });
}

export function canApplyDarkBasemap(
  browserWebGL: boolean,
  providerWebGL?: boolean,
) {
  return browserWebGL && providerWebGL !== false;
}

export function resolveBasemap(
  requested: WorkbenchBasemap,
  darkAvailable: boolean,
): WorkbenchBasemap {
  return requested === 'dark' && !darkAvailable ? 'standard' : requested;
}
