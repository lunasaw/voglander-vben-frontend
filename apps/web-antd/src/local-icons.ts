import type { IconifyIcon, IconifyJSON } from '@iconify/vue/offline';

import type { PropType } from 'vue';

import { defineComponent, h, shallowReactive, watchEffect } from 'vue';

import antDesign from '@iconify/json/json/ant-design.json?url';
import bx from '@iconify/json/json/bx.json?url';
import carbon from '@iconify/json/json/carbon.json?url';
import charm from '@iconify/json/json/charm.json?url';
import ep from '@iconify/json/json/ep.json?url';
import fluentMdl2 from '@iconify/json/json/fluent-mdl2.json?url';
import ic from '@iconify/json/json/ic.json?url';
import ion from '@iconify/json/json/ion.json?url';
import logos from '@iconify/json/json/logos.json?url';
import lucide from '@iconify/json/json/lucide.json?url';
import mdi from '@iconify/json/json/mdi.json?url';
import ri from '@iconify/json/json/ri.json?url';
import {
  Icon as OfflineIcon,
  addCollection as registerCollection,
  addIcon as registerIcon,
} from '@iconify/vue/offline';

declare const __VOG_MENU_ICONS__: IconifyJSON[];

// Only build-owned URLs are allowed. A menu value must never become a URL.
const sources = new Map(
  Object.entries({
    'ant-design': antDesign,
    bx,
    carbon,
    charm,
    ep,
    'fluent-mdl2': fluentMdl2,
    ic,
    ion,
    logos,
    lucide,
    mdi,
    ri,
  }),
);
const available = shallowReactive(new Set<string>());
const catalogs = new Map<string, Promise<string[]>>();

export function addIcon(name: string, icon: IconifyIcon) {
  registerIcon(name, icon);
  available.add(name);
  return true;
}

export function addCollection(set: IconifyJSON) {
  registerCollection(set);
  for (const name of [
    ...Object.keys(set.icons),
    ...Object.keys(set.aliases ?? {}),
  ]) {
    available.add(`${set.prefix}:${name}`);
  }
  return true;
}

for (const set of __VOG_MENU_ICONS__) addCollection(set);

export function listIcons(provider = '', prefix = '') {
  if (provider) return [];
  return [...available].filter(
    (name) => !prefix || name.startsWith(`${prefix}:`),
  );
}

// Share one local request between all mounted pickers and icons. Remove a
// failed request from the cache so reopening the picker can retry.
export async function fetchIconsData(prefix: string): Promise<string[]> {
  const url = sources.get(prefix);
  if (!url) return listIcons('', prefix);
  let loading = catalogs.get(prefix);
  if (!loading) {
    loading = fetch(url)
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`Icon collection unavailable: ${prefix}`);
        const set: IconifyJSON = await response.json();
        if (set.prefix !== prefix)
          throw new Error(`Invalid icon collection: ${prefix}`);
        addCollection(set);
        return Object.keys(set.icons)
          .filter((name) => !set.icons[name]?.hidden)
          .map((name) => `${prefix}:${name}`);
      })
      .catch((error: unknown) => {
        catalogs.delete(prefix);
        console.error(error);
        return listIcons('', prefix);
      });
    catalogs.set(prefix, loading);
  }
  return loading;
}

export const Icon = defineComponent({
  name: 'LocalIcon',
  inheritAttrs: false,
  props: {
    icon: {
      type: [String, Object] as PropType<IconifyIcon | string>,
      required: true,
    },
  },
  setup(props, { attrs }) {
    watchEffect(() => {
      const name = props.icon;
      if (typeof name === 'string' && !available.has(name)) {
        const prefix = name.split(':', 1)[0];
        if (prefix && sources.has(prefix)) void fetchIconsData(prefix);
      }
    });
    return () => {
      const name = props.icon;
      const fallback = typeof name === 'string' && !available.has(name);
      return h(OfflineIcon, {
        ...attrs,
        class: ['iconify', attrs.class],
        'data-icon-fallback': fallback || undefined,
        icon: fallback ? 'lucide:circle-help' : name,
      });
    };
  },
});
