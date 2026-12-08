import { describe, expect, it, vi } from 'vitest';

import {
  isPublishedChannelId,
  mappingPayload,
  useChannelFormSchema,
} from './data';

vi.mock('#/locales', () => ({
  $t: (key: string) => key,
}));

vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));

describe('channel mapping drawer interaction', () => {
  it('groups destination, source and displayed mapping in keyboard order', () => {
    const schema = useChannelFormSchema();
    expect(schema.map(({ fieldName }) => fieldName)).toEqual([
      '_destination',
      'platformId',
      '_source',
      'localDeviceId',
      'localChannelId',
      '_mapping',
      'cascadeChannelId',
      'cascadeName',
    ]);
  });

  it('makes only the source and destination read-only in edit', () => {
    const schema = useChannelFormSchema(true, [
      { label: 'Platform', value: '01' },
    ]);
    const props = (name: string) => {
      const field = schema.find((f) => f.fieldName === name);
      return field && 'componentProps' in field ? field.componentProps : undefined;
    };
    expect(props('platformId')).toMatchObject({
      disabled: true,
      options: [{ label: 'Platform', value: '01' }],
    });
    expect(props('localDeviceId')).toMatchObject({ disabled: true });
    expect(props('localChannelId')).toMatchObject({ disabled: true });
    expect(props('cascadeChannelId')).not.toHaveProperty('disabled', true);
  });

  it('validates an exact 20-digit national code without coercion', () => {
    expect(isPublishedChannelId('00000000000000000003')).toBe(true);
    for (const bad of [
      '',
      ' 00000000000000000003',
      '0000000000000000003',
      '0000000000000000000b',
    ]) {
      expect(isPublishedChannelId(bad)).toBe(false);
    }
  });

  it('keeps mandatory mapping codes as digit strings and out-of-band fields out of mutations', () => {
    const values = {
      _mapping: 'label',
      platformId: '00',
      localDeviceId: '01',
      localChannelId: '02',
      cascadeChannelId: '00000000000000000003',
      cascadeName: '门厅',
      enabled: 0,
    };
    expect(mappingPayload(values)).toEqual({
      platformId: '00',
      localDeviceId: '01',
      localChannelId: '02',
      cascadeChannelId: '00000000000000000003',
      cascadeName: '门厅',
    });
    expect(mappingPayload(values, 7)).toEqual({
      id: 7,
      cascadeChannelId: '00000000000000000003',
      cascadeName: '门厅',
    });
  });
});
