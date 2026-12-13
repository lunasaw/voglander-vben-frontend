import type { ApiRequestErrorMeta } from '#/api/request';
import { ApiRequestError, toApiRequestErrorMeta } from '#/api/request';

export function classify(
  error: unknown,
  route: boolean,
  operation: 'read' | 'remove' | 'save',
) {
  const meta: ApiRequestErrorMeta =
    error instanceof ApiRequestError
      ? error.meta
      : toApiRequestErrorMeta(error);
  const { httpStatus: status, businessCode: code, transport } = meta;
  const domain = route ? 'AMAP_ROUTE' : 'AMAP';
  if (transport === 'abort') return '';
  if (status === 403) return 'admin';
  if (status === 400) return 'input';
  if (status === 409) {
    if (code === 'SERVER_SECRET_MISSING') return 'missing';
    if (!route && code === 'AMAP_SECURITY_CODE_UNREADABLE') return 'replace';
    return 'conflict';
  }
  if (status === 404 || status === 405) return 'version';
  if (status === 503) {
    if (route && operation === 'read' && code === 'SERVER_SECRET_MISSING')
      return 'missing';
    if (code === domain + '_SETTINGS_UNREADABLE') return 'read';
    if (
      operation !== 'read' &&
      code ===
        (route ? 'AMAP_ROUTE_WRITE_FAILED' : 'AMAP_SETTINGS_WRITE_FAILED')
    )
      return operation === 'remove' ? 'deleteError' : 'write';
    return 'unavailable';
  }
  if (status && status >= 500) return 'service';
  if (transport === 'network' || transport === 'timeout') return transport;
  return 'failed';
}
