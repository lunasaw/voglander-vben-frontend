import { requestWithErrorMeta, toApiRequestErrorMeta } from '#/api/request';

export type PluginVersionAction = 'approve' | 'publish' | 'revoke';
export type PluginVersionState =
  | 'APPROVED'
  | 'BUILT'
  | 'PUBLISHED'
  | 'REVOKED'
  | 'SELF_TESTED'
  | 'UPLOADED'
  | 'VERIFIED';

export interface PluginVersion {
  manifestSha256: string;
  pluginId: string;
  profiles: string[];
  revision: number;
  state: PluginVersionState;
  updatedAt: string;
  version: string;
  zipSha256: string;
}

type PluginVersionIdentity = Pick<PluginVersion, 'pluginId' | 'version'>;
type ActionTarget = Pick<
  PluginVersion,
  'pluginId' | 'revision' | 'state' | 'version'
>;
const base = '/api/v1/vision/plugin-versions';

export interface PluginManagementCapability {
  enabled: boolean;
  runtimeAvailable: false;
  syntheticVisionEnabled?: boolean;
}

export async function getPluginManagementCapability(signal?: AbortSignal) {
  const result =
    await requestWithErrorMeta<null | Partial<PluginManagementCapability>>(
      '/api/v1/vision/plugin-management/capabilities',
      { method: 'GET', responseReturn: 'body', ...(signal && { signal }) },
    );
  if (
    typeof result?.enabled !== 'boolean' ||
    result.runtimeAvailable !== false
  ) {
    throw new Error('Invalid plugin-management capability');
  }
  const { syntheticVisionEnabled } = result;
  if (
    syntheticVisionEnabled !== undefined &&
    typeof syntheticVisionEnabled !== 'boolean'
  ) {
    throw new TypeError('Invalid synthetic-vision capability');
  }
  return {
    enabled: result.enabled,
    runtimeAvailable: false,
    syntheticVisionEnabled,
  } as const;
}

function versionPath({ pluginId, version }: PluginVersionIdentity) {
  return `${base}/${encodeURIComponent(pluginId)}/${encodeURIComponent(version)}`;
}

export function listPluginVersions(signal?: AbortSignal) {
  return requestWithErrorMeta<PluginVersion[]>(base, {
    method: 'GET',
    ...(signal && { signal }),
  });
}

export function getPluginVersion(
  pluginId: string,
  version: string,
  signal?: AbortSignal,
) {
  return requestWithErrorMeta<PluginVersion>(
    versionPath({ pluginId, version }),
    {
      method: 'GET',
      ...(signal && { signal }),
    },
  );
}

export function pluginVersionAction(
  state: string,
): PluginVersionAction | undefined {
  switch (state) {
    case 'SELF_TESTED': {
      return 'approve';
    }
    case 'APPROVED': {
      return 'publish';
    }
    case 'PUBLISHED': {
      return 'revoke';
    }
    default: {
      return undefined;
    }
  }
}

export async function transitionPluginVersion(
  target: ActionTarget,
  action: PluginVersionAction,
  signal?: AbortSignal,
) {
  if (pluginVersionAction(target.state) !== action) {
    throw new Error('Plugin version does not allow this transition');
  }
  return requestWithErrorMeta<PluginVersion>(
    `${versionPath(target)}/${action}`,
    {
      method: 'POST',
      data: { expectedRevision: target.revision },
      ...(signal && { signal, replayAfterRefresh: false }),
    },
  );
}

export function pluginVersionErrorStatus(error: unknown) {
  const meta =
    (error as null | { meta?: ReturnType<typeof toApiRequestErrorMeta> })
      ?.meta ?? toApiRequestErrorMeta(error);
  const businessStatus = Number(meta.businessCode);
  return [400, 401, 403, 404, 409, 503].includes(businessStatus)
    ? businessStatus
    : meta.httpStatus;
}
