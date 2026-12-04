export type MissionTone = 'attention' | 'idle' | 'live' | 'lost';

export const missionModes = [
  { label: '在线快照', value: 'SINGLE_LIVE', note: '逐个扫描授权机位的当前画面，一轮即结束。', code: '01' },
  { label: '持续观察', value: 'CONTINUOUS_LIVE', note: '按设定间隔扫描，记录命中和经过验证的视野丢失。', code: '02' },
  { label: '录像检索', value: 'ARCHIVE', note: '按指定时段检索录像，依据事发时间回看证据。', code: '03' },
] as const;

export function missionSignal(input: {
  archive: boolean;
  batch?: readonly string[];
  failed?: boolean;
  lost: boolean;
  noInput: boolean;
  phase?: string;
  running: boolean;
  synthetic: boolean;
}): { text: string; tone: MissionTone } {
  if (input.noInput) return { text: '没有可扫描的机位或录像', tone: 'attention' };
  if (input.failed) return { text: '任务失败', tone: 'attention' };
  if (!input.running && !input.batch) return { text: '等待任务', tone: 'idle' };
  if (input.running && input.lost) return { text: '已离开视野 · 等待新命中', tone: 'lost' };
  if (input.batch?.includes('HIT')) {
    return {
      text: input.running && input.synthetic && !input.archive
        ? input.phase === 'REACQUIRED' ? '重新命中' : '目标已锁定'
        : '本轮已有命中',
      tone: input.running ? 'live' : 'idle',
    };
  }
  if (input.batch?.some(v => v === 'ERROR' || v === 'OFFLINE')) return { text: '本轮证据不完整', tone: 'attention' };
  if (input.batch) return { text: '本轮无命中', tone: 'idle' };
  return { text: '扫描中', tone: 'live' };
}

export function progressPercent(done: number, total: number) {
  return total > 0 ? Math.max(0, Math.min(100, Math.round(done / total * 100))) : 0;
}
