import type { Topology } from './policy';

export interface RegionTag {
  name: string;
  active: boolean;
}
export type RegionTags = Record<string, RegionTag>;

export interface RegisteredNode {
  id: string;
  name: string;
}

export function regionReferences(topology: Topology) {
  return new Set([
    ...Object.values(topology.deviceRegions),
    ...Object.values(topology.nodes).map(node => node.region),
    ...Object.keys(topology.fallbacks),
    ...Object.values(topology.fallbacks).flat(),
  ]);
}

const cityName = (id: string) => id === 'beijing' ? '北京' : id === 'shanghai' ? '上海' : id;
export function inferRegionTags(topology: Topology): RegionTags {
  if (!topology.regionTags) {
    return Object.fromEntries([...regionReferences(topology)].map(id => [id, { name: cityName(id), active: true }]));
  }
  return Object.fromEntries(Object.entries(topology.regionTags).map(([id, tag]) => [id, { ...tag }]));
}

export function activeRegionOptions(tags: RegionTags) {
  const names = new Map<string, number>();
  const active = Object.entries(tags).filter(([, tag]) => tag.active);
  for (const [, tag] of active) names.set(tag.name, (names.get(tag.name) ?? 0) + 1);
  return active
    .map(([value, tag]) => ({ label: names.get(tag.name)! > 1 ? `${tag.name}（${value}）` : tag.name, value }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN') || a.value.localeCompare(b.value));
}

export function registeredNodeOptions(nodes: RegisteredNode[], assigned: string[], selected: string) {
  const taken = new Set(assigned);
  return nodes
    .filter(({ id }) => id === selected || !taken.has(id))
    .map(({ id, name }) => ({ label: name && name !== id ? `${name}（${id}）` : id, value: id }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN') || a.value.localeCompare(b.value));
}

export function validateRegionTags(tags: RegionTags, referenced: ReadonlySet<string>) {
  for (const id of referenced) {
    if (!Object.hasOwn(tags, id) || !tags[id]?.active) return `区域标签 ${id} 仍被使用，不能停用。`;
  }
  if (Object.values(tags).some(tag => {
    const name = tag.name.trim();
    return !name || [...name].length > 80;
  })) return '区域标签名称须为 1–80 个字符。';
  return undefined;
}

export function normalizeRegionTags(tags: RegionTags): RegionTags {
  return Object.fromEntries(Object.entries(tags)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, tag]) => [id, { name: tag.name.trim(), active: tag.active }]));
}

export function newRegionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `region-${[...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
