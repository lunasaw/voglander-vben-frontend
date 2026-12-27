<script setup lang="ts">
import type { Component } from 'vue';

import { computed, defineAsyncComponent, ref } from 'vue';

import { Page } from '@vben/common-ui';
import { $t } from '@vben/locales';

import AmapPanel from './AmapPanel.vue';
import EmbeddedZlmSettings from './EmbeddedZlmSettings.vue';
import OnvifNetworkSettings from './OnvifNetworkSettings.vue';
import PythonPluginManagementSwitch from './PythonPluginManagementSwitch.vue';
import SipServerSettings from './SipServerSettings.vue';

// Region assignments are delivered by the paired image-collection frontend change.
const loadRegionAssignments = Object.values(
  import.meta.glob<Component>(
    '../../image/collection/components/CollectionRegionAssignments.vue',
    { import: 'default' },
  ),
)[0];
const RegionAssignments = loadRegionAssignments
  ? defineAsyncComponent(loadRegionAssignments)
  : null;

const categories = computed(() => [
  {
    key: 'map',
    label: $t('amap.title'),
    icon: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  },
  {
    key: 'sip',
    get label() {
      return $t('system.sip.tab');
    },
    icon: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h1M7 17h1',
  },
  {
    key: 'onvif',
    label: 'ONVIF 网络',
    icon: 'M4 7h6v5H4zM14 7h6v5h-6zM9 16h6v4H9zM7 12v2h10v-2m-5 2v2',
  },
  {
    key: 'plugins',
    label: '插件管理',
    icon: 'M8 3h8v4h4v8h-4v6H8v-6H4V7h4V3Z',
  },
  {
    key: 'zlm',
    label: $t('system.embeddedZlm.tab'),
    icon: 'M3 5h18v14H3zM10 9l5 3-5 3Z',
  },
  ...(RegionAssignments
    ? [
        {
          key: 'regions',
          label: '采集行政区',
          icon: 'M20 10c0 4.4-8 10-8 10S4 14.4 4 10a8 8 0 1 1 16 0Zm-8 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
        },
      ]
    : []),
]);
const category = ref('map');
const openedOnvif = ref(false);
const openedPlugins = ref(false);

function selectCategory(key: string) {
  if (key === 'onvif') openedOnvif.value = true;
  if (key === 'plugins') openedPlugins.value = true;
  category.value = key;
}
</script>

<template>
  <Page auto-content-height content-class="bg-card">
    <main
      class="settings-layout"
      aria-label="业务设置"
      data-testid="business-settings"
    >
      <nav class="settings-menu" aria-label="业务设置分组">
        <button
          v-for="item in categories"
          :key="item.key"
          type="button"
          :data-testid="`settings-tab-${item.key}`"
          :aria-pressed="category === item.key"
          :aria-controls="`settings-${item.key}`"
          @click="selectCategory(item.key)"
        >
          <span
            class="category-icon"
            :data-category="item.key"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path :d="item.icon" />
            </svg>
          </span>
          {{ item.label }}
        </button>
      </nav>

      <div class="settings-content">
        <section
          v-show="category === 'map'"
          id="settings-map"
          class="settings-group"
          aria-labelledby="settings-map-title"
        >
          <header class="group-head">
            <h2 id="settings-map-title">{{ $t('amap.title') }}</h2>
            <p>{{ $t('amap.intro') }}</p>
          </header>
          <AmapPanel />
          <AmapPanel route />
        </section>

        <section
          v-if="category === 'sip'"
          id="settings-sip"
          class="settings-group"
          aria-labelledby="settings-sip-title"
        >
          <header class="group-head">
            <h2 id="settings-sip-title">{{ $t('system.sip.title') }}</h2>
            <p>{{ $t('system.sip.description') }}</p>
          </header>
          <SipServerSettings />
        </section>

        <section
          v-show="category === 'onvif'"
          id="settings-onvif"
          class="settings-group"
          aria-labelledby="settings-onvif-title"
        >
          <header class="group-head">
            <h2 id="settings-onvif-title">ONVIF 网络</h2>
            <p>设置 ONVIF 设备的接入范围。</p>
          </header>
          <OnvifNetworkSettings v-if="openedOnvif" />
        </section>

        <section
          v-show="category === 'plugins'"
          id="settings-plugins"
          class="settings-group"
          aria-labelledby="settings-plugins-title"
        >
          <header class="group-head">
            <h2 id="settings-plugins-title">插件管理</h2>
          </header>
          <PythonPluginManagementSwitch v-if="openedPlugins" />
        </section>

        <section
          v-if="category === 'zlm'"
          id="settings-zlm"
          class="settings-group"
          aria-labelledby="settings-zlm-title"
        >
          <header class="group-head">
            <h2 id="settings-zlm-title">{{ $t('system.embeddedZlm.tab') }}</h2>
          </header>
          <EmbeddedZlmSettings />
        </section>

        <section
          v-if="RegionAssignments"
          v-show="category === 'regions'"
          id="settings-regions"
          class="settings-group"
          aria-labelledby="settings-regions-title"
        >
          <header class="group-head">
            <h2 id="settings-regions-title">采集行政区</h2>
            <p>维护图像采集通道与行政区的显式绑定。</p>
          </header>
          <component :is="RegionAssignments" />
        </section>
      </div>
    </main>
  </Page>
</template>

<style scoped>
.group-head p {
  margin: 3px 0 0;
  font-size: 13px;
  color: hsl(var(--muted-foreground));
}

.settings-layout {
  display: grid;
  grid-template-columns: clamp(144px, 18%, 200px) minmax(0, 1fr);
  align-items: start;
  width: 100%;
  min-height: 100%;
}

.settings-menu {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-self: stretch;
  padding-inline-end: 12px;
  border-inline-end: 1px solid hsl(var(--border));
}

.settings-menu button {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 7px 9px;
  color: hsl(var(--foreground));
  text-align: start;
  white-space: nowrap;
  background: transparent;
  border-radius: 6px;
}

.settings-menu button:hover {
  background: hsl(var(--accent));
}

.settings-menu button[aria-pressed='true'] {
  font-weight: 650;
  color: hsl(var(--foreground));
  background: hsl(var(--primary) / 13%);
}

.settings-menu button:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}

.category-icon {
  display: grid;
  flex: 0 0 22px;
  place-items: center;
  width: 22px;
  height: 22px;
  color: currentcolor;
}

.category-icon svg {
  width: 15px;
  height: 15px;
}

.settings-content {
  min-width: 0;
  padding-inline-start: 24px;
}

.settings-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  min-width: 0;
}

.settings-group :deep(.ant-card),
.settings-group :deep(.ant-space-item) {
  min-width: 0;
}

.settings-group :deep(.ant-card-head-wrapper) {
  flex-wrap: wrap;
  column-gap: 8px;
}

.settings-group :deep(.ant-space) {
  flex-wrap: wrap;
  max-width: 100%;
}

.group-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .settings-menu {
    flex-flow: row wrap;
    padding: 0 0 10px;
    border-inline-end: 0;
    border-bottom: 1px solid hsl(var(--border));
  }

  .settings-content {
    padding: 16px 0 0;
  }
}
</style>
