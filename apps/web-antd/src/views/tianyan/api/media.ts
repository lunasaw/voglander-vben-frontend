/** Canonical backend-local media paths are routed through the same configured API prefix. */
export function projectMediaUrl(
  value: null | string | undefined,
  origin: string,
  apiPrefix: string,
) {
  if (
    !value ||
    !value.startsWith('/api/tianyan/v1/media/') ||
    value.includes('\\')
  )
    return '';
  const path = new URL(value, origin);
  if (
    path.origin !== origin ||
    !/^\/api\/tianyan\/v1\/media\/[A-Za-z0-9._~-]+$/.test(path.pathname) ||
    path.hash
  )
    return '';
  const direct = new URL(
    (apiPrefix || '').replace(/\/$/, '') + path.pathname.slice(4) + path.search,
    origin,
  );
  return direct.origin === origin &&
    /^https?:$/.test(direct.protocol) &&
    !direct.username &&
    !direct.password
    ? direct.href
    : '';
}
