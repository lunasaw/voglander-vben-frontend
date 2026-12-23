import {
  appCopyrightPreferences,
  defineOverridesPreferences,
  definePreferencesExtension,
  preferences,
  updatePreferences,
} from '@vben/preferences';

const localAvatar = `${import.meta.env.BASE_URL}avatar.svg`;
const localLogo = `${import.meta.env.BASE_URL}favicon.ico`;
const oldImages = 'https://unpkg.com/@vbenjs/static-source@0.1.7/source/';
const oldAvatar = `${oldImages}avatar-v1.webp`;
const oldLogo = `${oldImages}logo-v1.webp`;

// 仅替换旧版本写入缓存的默认值。自定义图片、布局及其他偏好保持原值。
export function migrateImagePreferences() {
  const { app, logo } = preferences;
  if (
    app.defaultAvatar === oldAvatar ||
    logo.source === oldLogo ||
    logo.sourceDark === oldLogo
  ) {
    updatePreferences({
      ...(app.defaultAvatar === oldAvatar && {
        app: { defaultAvatar: localAvatar },
      }),
      logo: {
        ...(logo.source === oldLogo && { source: localLogo }),
        ...(logo.sourceDark === oldLogo && { sourceDark: localLogo }),
      },
    });
  }
}

// 只在渲染时回退，不更改账号资料。
export function displayAvatar(avatar?: null | string) {
  if (avatar?.trim() && avatar !== oldAvatar) return avatar;
  return preferences.app.defaultAvatar || localAvatar;
}

interface WebAntdPreferencesExtension {
  defaultTableSize: number;
  enableFormFullscreen: boolean;
  reportTitle: string;
  tenantMode: 'multi' | 'single';
}

/**
 * @description 项目配置文件
 * 只需要覆盖项目中的一部分配置，不需要的配置不用覆盖，会自动使用默认配置
 * !!! 更改配置后请清空缓存，否则可能不生效
 */
export const overridesPreferences = defineOverridesPreferences({
  // overrides
  app: {
    name: import.meta.env.VITE_APP_TITLE,
    accessMode: 'backend',
    defaultAvatar: localAvatar,
    locale: 'zh-CN', // 设置默认语言为中文
  },
  logo: { source: localLogo },
  theme: {
    mode: 'light', // 设置默认主题为浅色（白色）模式
  },
  copyright: appCopyrightPreferences,
});

export const preferencesExtension =
  definePreferencesExtension<WebAntdPreferencesExtension>({
    tabLabel: 'preferences.antd.tabLabel',
    title: 'preferences.antd.title',
    fields: [
      {
        component: 'switch',
        defaultValue: true,
        key: 'enableFormFullscreen',
        label: 'preferences.antd.fields.enableFormFullscreen.label',
        tip: 'preferences.antd.fields.enableFormFullscreen.tip',
      },
      {
        component: 'select',
        defaultValue: 'single',
        key: 'tenantMode',
        label: 'preferences.antd.fields.tenantMode.label',
        options: [
          {
            label: 'preferences.antd.fields.tenantMode.options.single.label',
            value: 'single',
          },
          {
            label: 'preferences.antd.fields.tenantMode.options.multi.label',
            value: 'multi',
          },
        ],
      },
      {
        component: 'number',
        componentProps: {
          max: 200,
          min: 10,
          step: 10,
        },
        defaultValue: 20,
        key: 'defaultTableSize',
        label: 'preferences.antd.fields.defaultTableSize.label',
      },
      {
        component: 'input',
        defaultValue: '',
        key: 'reportTitle',
        label: 'preferences.antd.fields.reportTitle.label',
        placeholder: 'preferences.antd.fields.reportTitle.placeholder',
      },
    ],
  });
