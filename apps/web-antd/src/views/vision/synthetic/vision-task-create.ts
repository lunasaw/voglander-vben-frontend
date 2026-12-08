export type VisionTaskTemplate = 'ARCHIVE' | 'CONTINUOUS_LIVE' | 'SINGLE_LIVE';
export type VisionTaskDetector = 'PERSON' | 'SYNTHETIC_FACE';

interface VisionTaskDraft {
  begin: string;
  channelIds: string[];
  detector: VisionTaskDetector;
  duration: null | number;
  end: string;
  seconds: null | number;
  subject: string;
  template: VisionTaskTemplate;
}

export interface VisionTaskCreatePayload {
  begin?: string;
  channelIds?: string[];
  detector: VisionTaskDetector;
  durationSeconds?: null | number;
  end?: string;
  periodSeconds?: null | number;
  scheduledStart?: string;
  subject?: string;
  template: VisionTaskTemplate;
}

export function createDefaultVisionTaskDraft(): VisionTaskDraft {
  return {
    begin: '',
    channelIds: [],
    detector: 'SYNTHETIC_FACE',
    duration: 90,
    end: '',
    seconds: 5,
    subject: 'amber',
    template: 'SINGLE_LIVE',
  };
}

export function createVisionTaskRequest(
  draft: VisionTaskDraft,
  now = Date.now(),
): { data: VisionTaskCreatePayload } | { invalid: 'begin' | 'end' } {
  const data: VisionTaskCreatePayload = {
    detector: draft.detector,
    template: draft.template,
  };
  if (draft.detector === 'SYNTHETIC_FACE') data.subject = draft.subject;
  if (draft.channelIds.length) data.channelIds = [...draft.channelIds].sort();
  if (draft.template === 'ARCHIVE') {
    const begin = Date.parse(draft.begin);
    const end = Date.parse(draft.end);
    if (!Number.isFinite(begin) || begin >= now) return { invalid: 'begin' };
    if (!Number.isFinite(end) || end <= begin || end > now)
      return { invalid: 'end' };
    data.begin = new Date(begin).toISOString();
    data.end = new Date(end).toISOString();
  }
  if (draft.template === 'CONTINUOUS_LIVE') {
    data.periodSeconds = draft.seconds;
    data.durationSeconds = draft.duration;
  }
  return { data };
}
