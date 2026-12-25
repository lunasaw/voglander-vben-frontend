import { fileURLToPath } from 'node:url';

import { defineConfig } from '@vben/vite-config';

import { menuIcons } from './menu-icons.ts';

const localIcons = fileURLToPath(
  new URL('src/local-icons.ts', import.meta.url),
);

export default defineConfig(async () => {
  return {
    // ant-design-vue 的组件样式是运行时 CSS-in-JS 注入（非静态 css 文件），
    // 共享的 loadApplicationPlugins 已为所有应用注册 viteCssLayerPlugin
    // （包 vxe / tippy 等静态第三方样式），但包不住这些运行时样式；
    // 详见 theme.css 层序注释与 adapter/component 中 InputNumber 的说明。
    application: {},
    vite: {
      define: { __VOG_MENU_ICONS__: JSON.stringify(menuIcons()) },
      resolve: {
        // Switch both consumers only in web-antd. The exact match leaves
        // @iconify/vue/offline itself intact.
        alias: [
          { find: /^@iconify\/vue$/, replacement: localIcons },
          { find: '#vben-icon-picker-source', replacement: localIcons },
        ],
        dedupe: ['vue-router'],
      },
      server: {
        host: '0.0.0.0',
        port: 5666,
        allowedHosts: ['coder.vdian.net'],
        proxy: {
          '/api': {
            changeOrigin: true,
            rewrite: (path) => path.replace(/^\/api/, ''),
            // mock代理目标地址
            target: 'http://0.0.0.0:8181',
            ws: true,
          },
        },
      },
    },
  };
});
