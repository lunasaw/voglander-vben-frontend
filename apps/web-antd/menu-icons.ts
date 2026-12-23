import type { IconifyJSON } from '@iconify/vue/offline';

import { createRequire } from 'node:module';

const fromApp = createRequire(import.meta.url);

// Keep the shell and stock server menu synchronous. Custom menu names and
// picker results can still use the rest of each local collection on demand.
const startup: Record<string, string> = {
  'ant-design': 'upload-outlined',
  bx: 'bxl-react',
  carbon:
    'analytics book circle-dash dashboard data-center hexagon-vertical-solid logo-github power security settings workspace',
  charm: 'organisation',
  ep: 'expand fold',
  'fluent-mdl2': 'world-clock',
  ic: 'baseline-view-in-ar',
  ion: 'bar-chart-outline grid-outline home-outline key-outline layers-outline logo-angular logo-html5 logo-javascript logo-vue settings-outline',
  logos: 'element naiveui',
  lucide:
    'activity area-chart book-open-text camera circle-help cloud-upload copyright file-input file-output flask-conical folder-git-2 git-branch image images layout-dashboard list-checks map share-2 sparkles user',
  mdi: 'account account-group cctv clipboard-play-outline cog-outline crosshairs-gps database-eye-outline folder-search-outline github google home-outline keyboard-esc lan-connect map-marker-radius-outline map-outline map-search-outline menu puzzle-outline qqchat server-network server-network-outline swap-horizontal video-input-component video-outline video-switch video-switch-outline wechat',
  ri: 'dingding-fill',
};

export function menuIcons(): IconifyJSON[] {
  return Object.entries(startup).map(([prefix, names]) => {
    const collection: IconifyJSON = fromApp(
      `@iconify/json/json/${prefix}.json`,
    );
    const icons: IconifyJSON['icons'] = {};
    const aliases: NonNullable<IconifyJSON['aliases']> = {};
    // Keep the alias chain and the collection dimensions for Iconify to render.
    function include(name: string) {
      const icon = collection.icons[name];
      if (icon) {
        icons[name] = icon;
        return;
      }
      const alias = collection.aliases?.[name];
      if (!alias) throw new Error(`Unknown menu icon ${prefix}:${name}`);
      aliases[name] = alias;
      include(alias.parent);
    }
    for (const name of names.split(' ')) include(name);
    return {
      aliases,
      height: collection.height ?? 16,
      icons,
      prefix,
      width: collection.width ?? 16,
    };
  });
}
