import { createApp, h } from 'vue';

import { i18n } from '@vben/locales';
import '@vben/styles';
import '@vben/styles/antd';

import { App, Button, ConfigProvider } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';

import DeviceCommandPanel from '#/components/DeviceCommandPanel.vue';
import PtzControl from '#/components/PtzControl.vue';
import amap from '#/locales/langs/zh-CN/amap.json';
import device from '#/locales/langs/zh-CN/device.json';
import deviceEvent from '#/locales/langs/zh-CN/deviceEvent.json';
import image from '#/locales/langs/zh-CN/image.json';
import system from '#/locales/langs/zh-CN/system.json';
import CollectionRegionAssignments from '#/views/image/collection/components/CollectionRegionAssignments.vue';
import AmapPanel from '#/views/system/business-settings/AmapPanel.vue';
import EmbeddedZlmSettings from '#/views/system/business-settings/EmbeddedZlmSettings.vue';
import OnvifNetworkSettings from '#/views/system/business-settings/OnvifNetworkSettings.vue';
import PythonPluginManagementSwitch from '#/views/system/business-settings/PythonPluginManagementSwitch.vue';
import SipServerSettings from '#/views/system/business-settings/SipServerSettings.vue';

import { globalShareState } from '../../../../../packages/@core/base/shared/src/global-state';
import { useAntdDesignTokens } from '../../../../../packages/effects/hooks/src/use-design-tokens';
import common from '../../../../../packages/locales/src/langs/zh-CN/common.json';
import EventDetailDrawer from './EventDetailDrawer/fixture.mjs';

const components = {
  AmapPanel,
  CollectionRegionAssignments,
  DeviceCommandPanel,
  EmbeddedZlmSettings,
  EventDetailDrawer,
  PtzControl,
  OnvifNetworkSettings,
  PythonPluginManagementSwitch,
  SipServerSettings,
};
const { component, props } = window.scenario;
window.commands = [];
i18n.global.setLocaleMessage('zh-CN', {
  amap,
  device,
  image,
  ...(component === 'EventDetailDrawer' ? { deviceEvent } : {}),
  ...(['EmbeddedZlmSettings', 'SipServerSettings'].includes(component)
    ? { common, system }
    : {}),
});
i18n.global.locale.value = 'zh-CN';

// Register the App button types without bootstrapping routes or user stores.
globalShareState.setComponents({
  DefaultButton: Button,
  PrimaryButton: (props, { slots }) =>
    h(Button, { ...props, type: 'primary' }, slots),
});
createApp({
  setup() {
    const { tokens } = useAntdDesignTokens();
    return { theme: { token: tokens } };
  },
  render() {
    return h(
      ConfigProvider,
      { locale: zhCN, wave: { disabled: true }, theme: this.theme },
      () =>
        h(App, null, () =>
          h(components[component], {
            ...props,
            onCommand: (payload) => window.commands.push(payload),
          }),
        ),
    );
  },
})
  .use(i18n)
  .mount('#app');
