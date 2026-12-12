<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';
import { $t } from '@vben/locales';

import { Alert, Button, Popconfirm, Skeleton, Tag } from 'ant-design-vue';

import { requestWithErrorMeta } from '#/api/request';

import { classify } from './amap-errors';

interface MapStatus {
  webKey: string;
  mapEnabled: boolean;
  ready: boolean;
  securityCodeConfigured: boolean;
  securityCodeUnreadable?: boolean;
  businessCode?: string;
}
const props = defineProps<{ route?: boolean }>();
const prefix = props.route ? 'amap-route' : 'amap';
const url = `/business-settings/amap${props.route ? '/route' : ''}`;
const title = computed(() => $t(props.route ? 'amap.route' : 'amap.map'));
const help = computed(() =>
  $t(props.route ? 'amap.routeHelp' : 'amap.mapHelp'),
);
const map = ref<MapStatus>();
const configured = ref(false);
const loaded = ref(false);
const loading = ref(false);
const saving = ref(false);
const notice = ref('');
const feedback = ref('');
const draftError = ref('');
const invalid = ref('');
const uncertain = ref(false);
const web = ref('');
const secret = ref('');
const webInput = ref<HTMLInputElement>();
const secretInput = ref<HTMLInputElement>();
const panel = ref<HTMLElement>();
let trigger: HTMLElement | null = null;
const warning = computed(() => {
  if (!map.value?.securityCodeUnreadable) return '';
  return map.value.businessCode === 'SERVER_SECRET_MISSING'
    ? 'missing'
    : 'replace';
});
const status = computed(() => {
  if (props.route) return configured.value ? 'configured' : 'empty';
  return map.value?.ready ? 'ready' : 'empty';
});

async function load() {
  if (loading.value) return;
  loading.value = true;
  notice.value = '';
  try {
    if (props.route) {
      const route = await requestWithErrorMeta<{ configured: boolean }>(url, {
        method: 'GET',
      });
      configured.value = route.configured;
    } else {
      map.value = await requestWithErrorMeta<MapStatus>(url, { method: 'GET' });
    }
    loaded.value = true;
    uncertain.value = false;
  } catch (error) {
    loaded.value = false;
    map.value = undefined;
    notice.value = classify(error, !!props.route, 'read');
    feedback.value = '';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

function clear() {
  secret.value = '';
  web.value = '';
  draftError.value = '';
  invalid.value = '';
}
function restore() {
  const target = trigger?.isConnected
    ? trigger
    : panel.value?.querySelector('button');
  target?.focus();
}
const [Drawer, drawer] = useVbenDrawer({
  openAutoFocus: false,
  onBeforeClose: () => !saving.value,
  onConfirm: () => submit(false),
  onOpenChange(open) {
    if (!open) clear();
  },
  onClosed() {
    void nextTick(restore);
  },
});
function edit(event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement;
  clear();
  feedback.value = '';
  notice.value = '';
  web.value = map.value?.webKey ?? '';
  drawer.open();
}
function validate() {
  invalid.value = '';
  if (!props.route && !/^[A-Za-z0-9_]{8,128}$/.test(web.value.trim())) {
    invalid.value = 'webFormat';
    webInput.value?.focus();
    return false;
  }
  if (
    (props.route || warning.value === 'replace' || secret.value.trim()) &&
    !/^[a-fA-F0-9]{32}$/.test(secret.value.trim())
  ) {
    invalid.value = 'format';
    secretInput.value?.focus();
    return false;
  }
  return true;
}
async function confirmState() {
  await load();
  draftError.value = notice.value;
  notice.value = '';
}
async function submit(remove: boolean) {
  if (
    saving.value ||
    loading.value ||
    !loaded.value ||
    uncertain.value ||
    warning.value === 'missing'
  )
    return;
  if (!remove && !validate()) return;
  saving.value = true;
  notice.value = '';
  draftError.value = '';
  feedback.value = '';
  if (!remove) drawer.lock();
  try {
    const code = secret.value.trim();
    const data = props.route
      ? { webServiceKey: code }
      : { webKey: web.value.trim(), ...(code ? { securityCode: code } : {}) };
    await requestWithErrorMeta(
      url,
      remove ? { method: 'DELETE' } : { method: 'PUT', data },
    );
    feedback.value = remove ? 'removed' : 'saved';
  } catch (error) {
    const reason = classify(error, !!props.route, remove ? 'remove' : 'save');
    uncertain.value = [
      '',
      'failed',
      'network',
      'service',
      'timeout',
      'unavailable',
    ].includes(reason);
    if (remove) notice.value = reason;
    else draftError.value = reason;
    return;
  } finally {
    saving.value = false;
    if (!remove) drawer.unlock();
  }
  if (!remove) {
    clear();
    await drawer.close();
  }
  await load();
  await nextTick();
  if (!remove) restore();
}
</script>

<template>
  <section ref="panel" class="panel" :aria-labelledby="`${prefix}-title`">
    <header>
      <div>
        <h3 :id="`${prefix}-title`">{{ title }}</h3>
        <p>{{ help }}</p>
      </div>
      <Tag v-if="loaded" :color="status === 'empty' ? 'default' : 'green'">
        {{ $t(`amap.${status}`) }}
      </Tag>
    </header>
    <Skeleton v-if="loading && !loaded" active :paragraph="{ rows: 1 }" />
    <Alert
      v-if="notice"
      type="error"
      show-icon
      :message="$t(`amap.${notice}`)"
    />
    <template v-else-if="map">
      <p v-if="!map.mapEnabled">{{ $t('amap.disabled') }}</p>
      <Alert
        v-if="warning"
        type="warning"
        show-icon
        :message="$t(`amap.${warning}`)"
      />
      <p v-else>
        {{
          $t(map.securityCodeConfigured ? 'amap.secretSet' : 'amap.secretEmpty')
        }}
      </p>
    </template>
    <footer>
      <span role="status">{{ feedback ? $t(`amap.${feedback}`) : '' }}</span>
      <template v-if="loaded && !uncertain && warning !== 'missing'">
        <Popconfirm
          v-if="route && configured"
          :title="$t('amap.confirmRemove')"
          @confirm="submit(true)"
        >
          <Button :disabled="saving || loading" danger>
            {{ $t('amap.remove') }}
          </Button>
        </Popconfirm>
        <Button
          :id="`${prefix}-edit`"
          :disabled="saving || loading"
          :aria-label="`${$t('amap.edit')} ${title}`"
          @click="edit"
        >
          {{ $t('amap.edit') }}
        </Button>
      </template>
      <Button v-else :id="`${prefix}-retry`" :loading="loading" @click="load">
        {{ $t('amap.retry') }}
      </Button>
    </footer>
    <Drawer
      class="w-full max-w-[32rem]"
      header-class="amap-settings-header"
      :title="title"
      :description="help"
      :confirm-text="$t('amap.save')"
      :cancel-text="$t('amap.cancel')"
      :close-on-press-escape="!saving"
      :close-on-click-modal="!saving"
      :show-confirm-button="
        !uncertain && !loading && loaded && warning !== 'missing'
      "
    >
      <form novalidate :inert="saving" @submit.prevent="submit(false)">
        <Alert
          v-if="draftError || warning"
          :type="draftError ? 'error' : 'warning'"
          :message="$t(`amap.${draftError || warning}`)"
          show-icon
        />
        <template v-if="uncertain || !loaded">
          <p>{{ $t('amap.unknown') }}</p>
          <Button :loading="loading" @click="confirmState">
            {{ $t('amap.retry') }}
          </Button>
        </template>
        <template v-if="!route">
          <label for="amap-web-key">{{ $t('amap.web') }}</label>
          <input
            id="amap-web-key"
            ref="webInput"
            v-model="web"
            required
            autocomplete="off"
            :aria-invalid="invalid === 'webFormat'"
            @input="invalid = ''"
          />
          <p v-if="invalid === 'webFormat'" role="alert">
            {{ $t('amap.webFormat') }}
          </p>
          <p v-if="map?.securityCodeConfigured">{{ $t('amap.secretSet') }}</p>
        </template>
        <label :for="route ? 'amap-route-key' : 'amap-security-code'">{{
          $t(route ? 'amap.routeKey' : 'amap.secret')
        }}</label>
        <input
          :id="route ? 'amap-route-key' : 'amap-security-code'"
          ref="secretInput"
          v-model="secret"
          :required="route || warning === 'replace'"
          type="password"
          autocomplete="new-password"
          spellcheck="false"
          :aria-invalid="invalid === 'format'"
          @input="invalid = ''"
        />
        <p v-if="invalid === 'format'" role="alert">{{ $t('amap.format') }}</p>
        <button type="submit" hidden></button>
      </form>
    </Drawer>
  </section>
</template>
<style scoped>
:global(.amap-settings-header[data-slot='sheet-header']) {
  column-gap: 0.75rem;
  align-items: flex-start;
}

:global(.amap-settings-header > div:first-child) {
  flex: 1 1 0;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  text-align: left;
}

.panel,
form {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
  padding-block: 1rem;
}

.panel {
  border-top: 1px solid hsl(var(--border));
}

header,
footer {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: start;
  justify-content: space-between;
}

header div {
  flex: 1 1 15rem;
}

h3,
label {
  font-weight: 600;
}

p {
  margin: 0;
  line-height: 1.55;
  color: hsl(var(--muted-foreground));
}

footer {
  align-items: center;
}

footer span {
  margin-inline-end: auto;
}

input {
  width: 100%;
  min-width: 0;
  padding: 0.5rem;
  color: hsl(var(--foreground));
  background: hsl(var(--background));
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
}

input:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}

[role='alert'] {
  color: hsl(var(--destructive));
}

@media (prefers-reduced-motion: reduce) {
  form *,
  footer * {
    transition: none !important;
    animation: none !important;
  }
}
</style>
