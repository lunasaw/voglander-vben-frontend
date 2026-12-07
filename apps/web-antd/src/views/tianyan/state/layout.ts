const workbenchPath = '/tianyan';

export function isTianyanMapFocus(route: {
  name?: null | string | symbol;
  path: string;
  query: Record<string, unknown>;
}) {
  return (
    route.name === 'TianyanWorkbench' &&
    route.path.replace(/\/$/, '') === workbenchPath &&
    route.query.layout !== 'console'
  );
}

export function choosePlatformReturn(
  candidates: unknown[],
  isAuthorized: (path: string) => boolean,
) {
  return candidates.find((candidate): candidate is string => {
    if (
      typeof candidate !== 'string' ||
      !candidate.startsWith('/') ||
      candidate.startsWith('//') ||
      candidate.includes('\\')
    )
      return false;
    const path = candidate.split(/[?#]/, 1)[0]?.replace(/\/$/, '');
    return (
      !!path &&
      path !== workbenchPath &&
      !path.startsWith('/auth') &&
      isAuthorized(path)
    );
  });
}
