// The signed startup catalog is a separate, read-only provenance summary.
const entries = [
  ['startup-historical-vision-face-offline', '虚构面部类别', '离线录像样例'],
  ['startup-historical-vision-face-online', '虚构面部类别', '模拟流历史样例'],
  ['startup-historical-vision-person-offline', '虚构人形类别', '离线录像样例'],
  ['startup-historical-vision-person-online', '虚构人形类别', '模拟流历史样例'],
] as const;
export const visionHistoryNote =
  '历史合成示例，只展示摘要；未启用运行，也不代表插件已发布。';
type ExampleValue = '已核验历史素材' | '缺少历史素材';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readVisionHistory(response: unknown) {
  if (
    !isRecord(response) ||
    response.schemaVersion !== 1 ||
    response.source !== 'STARTUP_SAMPLE' ||
    !Array.isArray(response.items)
  )
    return [];

  const items: unknown[] = response.items;
  return entries.flatMap(([id, title, type]) => {
    const states = new Set<ExampleValue>();
    for (const row of items) {
      if (
        !isRecord(row) ||
        row.id !== id ||
        row.category !== 'VISION' ||
        row.title !== title ||
        row.type !== type ||
        row.note !== visionHistoryNote
      )
        continue;
      if (
        row.exampleValue === '已核验历史素材' ||
        row.exampleValue === '缺少历史素材'
      ) {
        states.add(row.exampleValue);
      }
    }
    const exampleValue =
      states.size === 1 ? states.values().next().value : undefined;
    return exampleValue ? [{ id, title, type, exampleValue }] : [];
  });
}
