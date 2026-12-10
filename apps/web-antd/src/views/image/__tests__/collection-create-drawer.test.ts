import { describe, expect, it } from 'vitest';

import drawer from '../collection/components/CollectionCreateDrawer.vue?raw';

describe('collection create drawer interaction contract', () => {
  it('uses the grouped vertical drawer pattern without replacing the region or schedule controls', () => {
    expect(drawer).toContain("layout: 'vertical'");
    expect(drawer).toContain("type: 'group'");
    expect(drawer).toContain('collection-create-drawer-header');
    expect(drawer).toContain('<CollectionRegionPicker');
    expect(drawer).toContain('data-testid="image-collection-region-camera"');
    expect(drawer).toContain('<ScheduleFields');
  });

  it('allows consistent idle dismissal but protects request and unknown-result closure', () => {
    expect(drawer).toContain(':close-on-click-modal="!submitting"');
    expect(drawer).toContain(':close-on-press-escape="!submitting"');
    expect(drawer).toContain(
      'if (submitting.value && !completed) return false',
    );
    expect(drawer).toContain(
      'submit.isUnknownResult.value ? confirmUnknownClose() : true',
    );
    expect(drawer).toMatch(
      /if \(submitting\.value\) return;[\s\S]*submitting\.value = true;[\s\S]*drawerApi\.lock\(\)/,
    );
    expect(drawer).toContain(
      'await createImageCollection(request, idempotencyKey)',
    );
    expect(drawer).toContain("$t('image.collections.action.retryCreate')");
  });
});
