export interface StartupAnalysis {
  observedAt: null | string;
  items: Array<{
    configuredCount?: number;
    healthyCount?: number;
    id: string;
    status: string;
    reason: string;
    observedAt: null | string;
  }>;
}

export const statusLabel = {
  UP: '就绪',
  CONFIGURED: '已配置',
  STARTING: '启动中',
  DOWN: '不可用',
  NOT_CONFIGURED: '待配置',
  DISABLED: '未启用',
  UNKNOWN: '未获取',
} as const;
type Status = keyof typeof statusLabel;

const catalog = [
  {
    id: 'database',
    name: '数据库',
    group: '核心服务',
    description: '存取站点业务与配置。',
  },
  {
    id: 'redis',
    name: 'Redis',
    group: '核心服务',
    description: '缓存与运行态支撑。',
  },
  {
    id: 'zlm',
    name: 'ZLMediaKit',
    group: '核心服务',
    description: '承载点播、录像和流媒体。',
  },
  {
    id: 'protocolLab',
    name: 'GB28181 协议验证台',
    group: '业务能力',
    description: '使用独立的模拟设备和媒体。',
  },
  {
    id: 'amapBasemap',
    name: '高德地图底图',
    group: '业务能力',
    description: '设备地图与天眼使用的底图配置。',
  },
  {
    id: 'amapRouting',
    name: '高德路线规划',
    group: '业务能力',
    description: '天眼驾车与步行参考路线配置。',
  },
] as const;

const reasonLabels: Record<string, string> = {
  CHECK_PENDING: '检查尚未完成。',
  DEADLINE_EXCEEDED: '连接检查超时，请刷新后重试。',
  PROBE_OK: '连接检查通过。',
  PROBE_FAILED: '连接检查未通过。',
  NOT_CONFIGURED: '部署未提供所需配置。',
  HEARTBEAT_FRESH: '已收到新鲜心跳。',
  HEARTBEAT_PENDING: '尚未收到首个心跳。',
  HEARTBEAT_STALE: '最近一次心跳已超时。',
  HEARTBEAT_PARTIAL: '部分已配置节点未收到新鲜心跳。',
  OPERATOR_DISABLED: '业务开关处于关闭状态。',
  FEATURE_DISABLED: '部署未启用此能力。',
  CREDENTIALS_PRESENT: '凭据已设置，未调用外部接口验证。',
  CREDENTIALS_MISSING: '尚未完成所需凭据配置。',
  RUNTIME_ENABLED: '站点运行开关已开启。',
};

function validDate(value?: null | string) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}

export function diagnosticsView(report: StartupAnalysis) {
  if (!report || !Array.isArray(report.items))
    throw new Error('Invalid diagnostics');
  const entries = new Map(
    report.items
      .filter((row) => row && typeof row.id === 'string')
      .map((row) => [row.id, row]),
  );
  const counts = {
    UP: 0,
    CONFIGURED: 0,
    STARTING: 0,
    DOWN: 0,
    NOT_CONFIGURED: 0,
    DISABLED: 0,
    UNKNOWN: 0,
  };
  const rows = catalog.map((definition) => {
    const reading = entries.get(definition.id);
    const status =
      reading && Object.hasOwn(statusLabel, reading.status)
        ? (reading.status as Status)
        : 'UNKNOWN';
    counts[status]++;
    const configured = reading?.configuredCount ?? -1;
    const healthy = reading?.healthyCount ?? -1;
    const media =
      definition.id === 'zlm' &&
      Number.isSafeInteger(configured) &&
      Number.isSafeInteger(healthy) &&
      healthy >= 0 &&
      configured >= healthy
        ? { configured, healthy }
        : undefined;
    return {
      ...definition,
      status,
      media,
      partialHeartbeat:
        reading?.reason === 'HEARTBEAT_PARTIAL' &&
        !!media &&
        media.healthy > 0 &&
        media.healthy < media.configured,
      reason:
        reading && Object.hasOwn(reasonLabels, reading.reason)
          ? reasonLabels[reading.reason]
          : undefined,
      observedAt: validDate(reading?.observedAt),
    };
  });
  return { counts, observedAt: validDate(report.observedAt), rows };
}
