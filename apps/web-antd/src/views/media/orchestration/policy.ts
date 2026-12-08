import type { RegionTags } from './region-tags';

export const operations = {
  GB_RECEIVE: '接收国标 RTP',
  GB_SEND: '上行国标 RTP',
  ONVIF_PULL: 'ONVIF 拉流',
} as const;

export type Operation = keyof typeof operations;

export interface NodePolicy {
  region: string;
  capacity: number;
  draining: boolean;
  operations: Operation[];
}

export interface Topology {
  revision: number;
  dispatchEnabled: boolean;
  deviceRegions: Record<string, string>;
  fallbacks: Record<string, string[]>;
  nodes: Record<string, NodePolicy>;
  regionTags?: RegionTags;
}

export interface TopologyDraft {
  revision: number;
  dispatchEnabled: boolean;
  devices: Array<{ device: string; region: string }>;
  fallbacks: Array<{ backups: string; region: string }>;
  nodes: Array<Omit<NodePolicy, 'capacity'> & { capacity: null | number; node: string }>;
}

const keyPattern = /^[\w-]{1,80}$/;
const validKey = (key: string) => keyPattern.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key);
const sortedEntries = <T>(input: Record<string, T>) => Object.entries(input).sort(([a], [b]) => a.localeCompare(b));

export function toDraft(value: Topology): TopologyDraft {
  return {
    revision: value.revision,
    dispatchEnabled: value.dispatchEnabled,
    devices: sortedEntries(value.deviceRegions).map(([device, region]) => ({ device, region })),
    fallbacks: sortedEntries(value.fallbacks).map(([region, backups]) => ({ region, backups: backups.join(', ') })),
    nodes: sortedEntries(value.nodes).map(([node, rule]) => ({ ...rule, node, operations: [...rule.operations] })),
  };
}

export function serializeDraft(draft: TopologyDraft): { value: Topology } | { error: string } {
  if (draft.nodes.length > 128 || draft.devices.length > 10_000) return { error: '最多配置 128 个节点和 10,000 条设备归属。' };
  const nodes = new Map<string, NodePolicy>();
  const devices = new Map<string, string>();
  const fallbacks = new Map<string, string[]>();
  for (const rule of draft.nodes) {
    const node = rule.node.trim();
    const region = rule.region.trim();
    if (!validKey(node) || !validKey(region)) return { error: '节点 ID 和区域必须是 1–80 位字母、数字、下划线或短横线。' };
    if (nodes.has(node)) return { error: `节点 ${node} 重复。` };
    if (rule.capacity === null || !Number.isSafeInteger(rule.capacity) || rule.capacity < 1 || rule.capacity > 10_000) {
      return { error: `节点 ${node} 的容量必须是 1–10,000 的整数。` };
    }
    if (!rule.operations.length || rule.operations.some(op => !Object.hasOwn(operations, op))) {
      return { error: `节点 ${node} 至少需要一项有效媒体能力。` };
    }
    nodes.set(node, { region, capacity: rule.capacity, draining: rule.draining, operations: [...new Set(rule.operations)].sort() });
  }
  for (const item of draft.devices) {
    const device = item.device.trim();
    const region = item.region.trim();
    if (!validKey(device) || !validKey(region)) return { error: '设备 ID 和归属区域必须是 1–80 位字母、数字、下划线或短横线。' };
    if (devices.has(device)) return { error: `设备 ${device} 的归属重复。` };
    devices.set(device, region);
  }
  for (const item of draft.fallbacks) {
    const region = item.region.trim();
    const backups = item.backups.split(/[,，]/).map(region => region.trim()).filter(Boolean);
    if (!validKey(region) || backups.some(entry => !validKey(entry))) return { error: '归属区域和备用区域格式无效。' };
    if (fallbacks.has(region)) return { error: `区域 ${region} 的备用策略重复。` };
    if (backups.length > 16 || new Set(backups).size !== backups.length || backups.includes(region)) {
      return { error: `区域 ${region} 的备用区域最多 16 个，不得重复或包含自身。` };
    }
    if (!backups.length) return { error: `请为区域 ${region} 添加至少一个备用区域，或删除此行。` };
    fallbacks.set(region, backups);
  }
  return { value: {
    revision: draft.revision,
    dispatchEnabled: draft.dispatchEnabled,
    deviceRegions: Object.fromEntries(sortedEntries(Object.fromEntries(devices))),
    fallbacks: Object.fromEntries(sortedEntries(Object.fromEntries(fallbacks))),
    nodes: Object.fromEntries(sortedEntries(Object.fromEntries(nodes))),
  } };
}

export function errorCode(error: unknown) {
  if (!error || typeof error !== 'object') return undefined;
  const raw = error as { code?: number; response?: { status?: number }; status?: number };
  return Number(raw.response?.status ?? raw.status ?? raw.code) || undefined;
}

export function policyEqual(a: Topology, b: Topology) {
  const first = serializeDraft(toDraft(a));
  const second = serializeDraft(toDraft(b));
  return 'value' in first && 'value' in second && JSON.stringify(first.value) === JSON.stringify(second.value);
}
