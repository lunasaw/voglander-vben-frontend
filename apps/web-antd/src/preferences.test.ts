import { preferences, updatePreferences } from '@vben/preferences';

import { describe, expect, it } from 'vitest';

import {
  displayAvatar,
  migrateImagePreferences,
  overridesPreferences,
} from './preferences';

const oldImages = 'https://unpkg.com/@vbenjs/static-source@0.1.7/source/';
const oldLogo = `${oldImages}logo-v1.webp`;
const oldAvatar = `${oldImages}avatar-v1.webp`;

describe('web-antd local images', () => {
  it('uses site assets on first load and after resetting preferences', () => {
    expect(overridesPreferences.logo?.source).toBe('/favicon.ico');
    expect(overridesPreferences.app?.defaultAvatar).toBe('/avatar.svg');
  });

  it('migrates only historical image defaults before the app mounts', () => {
    updatePreferences({
      app: { defaultAvatar: oldAvatar },
      logo: { source: oldLogo, sourceDark: oldLogo },
    });
    migrateImagePreferences();
    expect(preferences.logo.source).toBe('/favicon.ico');
    expect(preferences.logo.sourceDark).toBe('/favicon.ico');
    expect(preferences.app.defaultAvatar).toBe('/avatar.svg');
    for (const value of [undefined, null, '', ' ', oldAvatar]) {
      expect(displayAvatar(value)).toBe('/avatar.svg');
    }
  });

  it('keeps custom brand and avatar URLs, including a custom default', () => {
    const avatar = '/my-team/default.png';
    const custom = 'https://images.example.org/avatar-v1.webp';
    updatePreferences({
      app: { defaultAvatar: avatar },
      logo: { source: '/brand.svg', sourceDark: '/brand-dark.svg' },
    });
    migrateImagePreferences();
    expect(preferences.logo.source).toBe('/brand.svg');
    expect(preferences.logo.sourceDark).toBe('/brand-dark.svg');
    expect(displayAvatar('')).toBe(avatar);
    expect(displayAvatar(oldAvatar)).toBe(avatar);
    expect(displayAvatar(custom)).toBe(custom);
  });
});
