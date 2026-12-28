import type { CascadePlatformApi } from '#/api/cascade/platform';

type Values = CascadePlatformApi.CascadePlatformVO;

// The same groups drive validation, review, and the payload allowlist.
export const stepFields = [
  [
    'platformId',
    'platformIp',
    'platformPort',
    'platformDomain',
    'username',
    'password',
  ],
  ['localClientId', 'localIp', 'localPort'],
  ['transport', 'registerExpires', 'keepaliveInterval', 'charset'],
] as const satisfies ReadonlyArray<ReadonlyArray<keyof Values>>;

export type PlatformField = (typeof stepFields)[number][number];

export function platformChanges(previous: Values, draft: Values) {
  return stepFields
    .flat()
    .filter((key) =>
      key === 'password'
        ? Boolean(draft.password)
        : (draft[key] ?? '') !== (previous[key] ?? ''),
    );
}

export function platformPayload(
  draft: Values,
): CascadePlatformApi.PlatformCreateReq {
  // Only called after all required fields pass the form schema.
  return Object.fromEntries(
    stepFields
      .flat()
      .filter(
        (k) => draft[k] !== undefined && (k !== 'password' || draft.password),
      )
      .map((k) => [k, draft[k]]),
  ) as unknown as CascadePlatformApi.PlatformCreateReq;
}
