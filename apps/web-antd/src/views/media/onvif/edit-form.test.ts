import { describe, expect, it } from 'vitest';

import { missingOnvifEditField, onvifFieldIsMissing } from './edit-form';

describe('ONVIF manual editor', () => {
  it('focuses missing name before connection information', () => {
    expect(missingOnvifEditField({ name: ' ', address: '', node: '' })).toBe(
      'name',
    );
  });

  it('reports whitespace-only fields and uses the visual order', () => {
    expect(
      missingOnvifEditField({ name: 'Camera', address: ' ', node: '' }),
    ).toBe('address');
    expect(
      missingOnvifEditField({ name: 'Camera', address: 'http://host', node: '' }),
    ).toBe('node');
    expect(onvifFieldIsMissing({ name: ' ', address: ' ', node: '' }, 'node')).toBe(
      true,
    );
  });

  it('retains the existing API validation boundary', () => {
    expect(
      missingOnvifEditField({
        name: ' Camera ',
        address: ' http://host/onvif/device_service ',
        node: 'zlm-node',
      }),
    ).toBeUndefined();
  });
});
