import { requestWithErrorMeta, toApiRequestErrorMeta } from '#/api/request';

export interface OnvifNetworkSettings {
  allowedSubnets: string[];
  discoveryEnabled: boolean;
  limitToDeploymentSubnets: boolean;
  updatedAt?: null | string;
  usingDeploymentDefaults: boolean;
  version: number;
}

export interface UpdateOnvifNetworkSettings {
  allowedSubnets: string[];
  discoveryEnabled: boolean;
  expectedVersion: number;
}

const endpoint = '/business-settings/onvif-network';

export function getOnvifNetworkSettings() {
  return requestWithErrorMeta<OnvifNetworkSettings>(endpoint, { method: 'GET' });
}

export function saveOnvifNetworkSettings(data: UpdateOnvifNetworkSettings) {
  return requestWithErrorMeta<OnvifNetworkSettings>(endpoint, {
    data,
    method: 'PUT',
  });
}

export function onvifSettingsErrorStatus(error: unknown): number | undefined {
  const meta =
    (error as { meta?: ReturnType<typeof toApiRequestErrorMeta> } | null)
      ?.meta ?? toApiRequestErrorMeta(error);
  const businessStatus = Number(meta.businessCode);
  return [400, 401, 403, 404, 409, 503].includes(businessStatus)
    ? businessStatus
    : meta.httpStatus;
}
