import { describe, expect, it } from 'vitest';

import drawer from './VisionTaskCreateDrawer.vue?raw';
import workbench from './LegacyVisionTasks.vue?raw';
import {
  createDefaultVisionTaskDraft,
  createVisionTaskRequest,
} from './vision-task-create';

describe('vision task create interaction and existing API payload', () => {
  it('keeps the default synthetic snapshot and independent fresh drafts', () => {
    const draft = createDefaultVisionTaskDraft();
    expect(createVisionTaskRequest(draft)).toEqual({
      data: {
        template: 'SINGLE_LIVE',
        detector: 'SYNTHETIC_FACE',
        subject: 'amber',
      },
    });
    draft.channelIds.push('camera-1');
    expect(createDefaultVisionTaskDraft().channelIds).toEqual([]);
  });

  it('preserves detector-specific fields, sorted channels and continuous scheduling parameters', () => {
    const draft = createDefaultVisionTaskDraft();
    Object.assign(draft, {
      template: 'CONTINUOUS_LIVE',
      detector: 'PERSON',
      channelIds: ['b', 'a'],
    });
    expect(createVisionTaskRequest(draft)).toEqual({
      data: {
        template: 'CONTINUOUS_LIVE',
        detector: 'PERSON',
        channelIds: ['a', 'b'],
        periodSeconds: 5,
        durationSeconds: 90,
      },
    });
    expect(draft.channelIds).toEqual(['b', 'a']);
  });

  it('validates archival times and retains ISO conversion before calling the existing endpoint', () => {
    const draft = createDefaultVisionTaskDraft();
    draft.template = 'ARCHIVE';
    expect(createVisionTaskRequest(draft)).toEqual({ invalid: 'begin' });
    draft.begin = '2026-12-08T01:00:00Z';
    expect(createVisionTaskRequest(draft)).toEqual({ invalid: 'end' });
    draft.end = '2026-12-08T00:00:00Z';
    expect(createVisionTaskRequest(draft)).toEqual({ invalid: 'end' });
    draft.end = '2026-12-08T02:00:00Z';
    expect(
      createVisionTaskRequest(draft, Date.parse('2026-12-08T03:00:00Z')),
    ).toEqual({
      data: {
        template: 'ARCHIVE',
        detector: 'SYNTHETIC_FACE',
        subject: 'amber',
        begin: '2026-12-08T01:00:00.000Z',
        end: '2026-12-08T02:00:00.000Z',
      },
    });
    expect(
      createVisionTaskRequest(draft, Date.parse('2026-12-08T01:30:00Z')),
    ).toEqual({ invalid: 'end' });
  });

  it('uses the same route, checks dismissal while locked, and never auto-provisions fixtures', () => {
    expect(workbench).toContain("const api = '/api/v1/synthetic-vision/tasks'");
    expect(workbench).toContain("'Idempotency-Key':requestKey");
    expect(workbench).toContain('<VisionTaskCreateDrawer');
    expect(drawer).toContain(':close-on-click-modal="!submitting"');
    expect(drawer).toContain(':close-on-press-escape="!submitting"');
    expect(drawer).toContain('drawerApi.lock()');
    expect(drawer).toContain('@click="emit(\'fixture\')"');
  });
});
