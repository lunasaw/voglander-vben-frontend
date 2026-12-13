<script setup lang="ts">
import { nextTick, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { Alert, Button, Input, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { $t } from '#/locales';

interface SipSettings {
  deviceId: string;
  passwordConfigured: boolean;
  revision: string;
  serverHost: string;
  serverId: string;
  serverPort: number;
  state: 'active' | 'pending';
}

const endpoint = '/business-settings/gb28181-sip';
const quiet = { suppressGlobalError: true };
const fields = ['serverHost', 'serverPort', 'serverId', 'deviceId'] as const;
const settings = ref<SipSettings>();
const draft = ref<SipSettings>();
const replacement = ref('');
const visiblePassword = ref<string>();
const reading = ref(false);
const saving = ref(false);
const readError = ref('');
const saveError = ref('');
const errors = ref<Record<string, string>>({});
const form = ref<HTMLFormElement>();
const editButton = ref<{ $el: HTMLButtonElement }>();
let acceptingClose = false;
let revealTicket = 0;

const [Drawer, drawer] = useVbenDrawer({
  onBeforeClose: () => !saving.value || acceptingClose,
  onClosed() {
    draft.value = undefined;
    replacement.value = '';
    editButton.value?.$el.focus();
  },
  onConfirm: save,
  openAutoFocus: false,
});

function errorMessage(reason: unknown, fallback: string) {
  const error = reason as {
    code?: number;
    response?: { status?: number };
    status?: number;
  };
  const status = error?.response?.status ?? error?.status ?? error?.code;
  if (status === 403 || status === 401) return 'system.sip.forbidden';
  return status === 409 ? 'system.sip.conflict' : fallback;
}

function mask() {
  revealTicket++;
  visiblePassword.value = undefined;
}

async function load() {
  if (reading.value || saving.value) return;
  mask();
  reading.value = true;
  readError.value = '';
  settings.value = undefined;
  try {
    settings.value = await requestClient.get<SipSettings>(endpoint, quiet);
  } catch (error) {
    readError.value = errorMessage(error, 'system.sip.readError');
  } finally {
    reading.value = false;
  }
}

async function toggleReveal() {
  if (visiblePassword.value !== undefined) return mask();
  if (reading.value || !settings.value?.passwordConfigured) return;
  const ticket = ++revealTicket;
  reading.value = true;
  readError.value = '';
  try {
    const result = await requestClient.get<{ password: string }>(
      `${endpoint}/password`,
      quiet,
    );
    if (ticket === revealTicket) visiblePassword.value = result.password;
  } catch (error) {
    readError.value = errorMessage(error, 'system.sip.revealError');
  } finally {
    reading.value = false;
  }
}

function edit() {
  if (!settings.value || reading.value || saving.value) return;
  mask();
  draft.value = { ...settings.value };
  replacement.value = '';
  errors.value = {};
  saveError.value = '';
  drawer.open();
}

function validate(value: SipSettings) {
  const invalid: Record<string, string> = {};
  const host = value.serverHost.trim();
  const port = Number(value.serverPort);
  const server = value.serverId.trim();
  const device = value.deviceId.trim();
  const hostLabel = /^[\da-z](?:[\da-z-]{0,61}[\da-z])?$/i;
  if (
    host.length > 253 ||
    !host.split('.').every((label) => hostLabel.test(label))
  )
    invalid.serverHost = 'system.sip.invalidHost';
  if (!/^\d+$/.test(String(value.serverPort)) || port < 1 || port > 65_535)
    invalid.serverPort = 'system.sip.invalidPort';
  if (!/^\d{20}$/.test(server)) invalid.serverId = 'system.sip.invalidServer';
  if (!/^\d{10}132\d{7}$/.test(device) || device === server)
    invalid.deviceId = 'system.sip.invalidDevice';
  if (
    replacement.value !== replacement.value.trimEnd() ||
    replacement.value.length > 128
  )
    invalid.password = 'system.sip.invalidPassword';
  errors.value = invalid;
  return Object.keys(invalid).length === 0;
}

async function save() {
  const value = draft.value;
  if (!value || saving.value) return;
  saveError.value = '';
  if (!validate(value)) {
    await nextTick();
    form.value
      ?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
      ?.focus();
    return;
  }
  saving.value = true;
  drawer.lock();
  try {
    const saved = await requestClient.put<SipSettings>(
      endpoint,
      {
        serverHost: value.serverHost.trim(),
        serverPort: Number(value.serverPort),
        serverId: value.serverId.trim(),
        deviceId: value.deviceId.trim(),
        expectedRevision: value.revision,
        ...(replacement.value ? { password: replacement.value } : {}),
      },
      quiet,
    );
    settings.value = saved;
    acceptingClose = true;
    await drawer.close();
  } catch (error) {
    saveError.value = errorMessage(error, 'system.sip.saveError');
  } finally {
    acceptingClose = false;
    saving.value = false;
    drawer.unlock();
  }
}

onMounted(load);
onDeactivated(mask);
onBeforeUnmount(() => {
  mask();
  replacement.value = '';
});
</script>

<template>
  <section aria-labelledby="sip-overview-title" class="min-w-0 border-t pt-3">
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 id="sip-overview-title" class="text-sm font-semibold">
        {{ $t('system.sip.overview') }}
      </h3>
      <div v-if="settings" role="status">
        <Tag :color="settings.state === 'active' ? 'green' : 'orange'">
          {{ $t(`system.sip.${settings.state}`) }}
        </Tag>
      </div>
    </header>
    <Alert
      v-if="readError"
      class="mb-3"
      :message="$t(readError)"
      type="warning"
      show-icon
    />
    <dl
      v-if="settings"
      class="mb-4 grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2"
    >
      <div v-for="field in fields" :key="field" class="min-w-0">
        <dt class="text-sm text-muted-foreground">
          {{ $t(`system.sip.${field}`) }}
        </dt>
        <dd class="mb-0 break-all tabular-nums">{{ settings[field] }}</dd>
      </div>
      <div class="col-span-full min-w-0">
        <dt class="text-sm text-muted-foreground">
          {{ $t('system.sip.password') }}
        </dt>
        <dd class="mb-0 flex flex-wrap items-center gap-3">
          <output class="break-all" data-testid="current-sip-password">
            {{
              visiblePassword ??
              (settings.passwordConfigured
                ? '••••••••'
                : $t('system.sip.notConfigured'))
            }}
          </output>
          <Button
            v-if="settings.passwordConfigured"
            type="link"
            data-testid="sip-password-reveal"
            :disabled="reading"
            @click="toggleReveal"
          >
            {{
              $t(
                visiblePassword === undefined
                  ? 'system.sip.show'
                  : 'system.sip.hide',
              )
            }}
          </Button>
        </dd>
      </div>
    </dl>
    <div class="flex flex-wrap gap-2">
      <Button
        v-if="settings"
        ref="editButton"
        type="primary"
        data-testid="sip-edit"
        :disabled="reading"
        @click="edit"
      >
        {{ $t('system.sip.edit') }}
      </Button>
      <Button :loading="reading" @click="load">
        {{ $t('system.sip.refresh') }}
      </Button>
    </div>
    <Drawer
      :title="$t('system.sip.edit')"
      :description="$t('system.sip.restart')"
      :confirm-text="$t('system.sip.save')"
      :cancel-text="$t('common.cancel')"
      :close-on-click-modal="!saving"
      :close-on-press-escape="!saving"
      class="w-full max-w-[540px]"
      header-class="sip-settings-header"
    >
      <form
        v-if="draft"
        ref="form"
        class="grid gap-5 px-2 py-4"
        :inert="saving"
        novalidate
        @submit.prevent="save"
      >
        <div v-for="field in fields" :key="field" class="grid gap-1">
          <label :for="`sip-${field}`">{{ $t(`system.sip.${field}`) }}</label>
          <Input
            :id="`sip-${field}`"
            v-model:value="draft[field]"
            :name="field"
            autocomplete="off"
            :inputmode="field === 'serverHost' ? 'text' : 'numeric'"
            :aria-invalid="Boolean(errors[field])"
            :aria-describedby="errors[field] ? `sip-error-${field}` : undefined"
            :status="errors[field] ? 'error' : undefined"
            required
          />
          <p
            v-if="errors[field]"
            :id="`sip-error-${field}`"
            class="text-destructive"
            role="alert"
          >
            {{ $t(errors[field]!) }}
          </p>
        </div>
        <div class="grid gap-1">
          <label for="sip-password">{{ $t('system.sip.replacement') }}</label>
          <Input
            id="sip-password"
            v-model:value="replacement"
            type="password"
            name="replacementPassword"
            autocomplete="new-password"
            :aria-invalid="Boolean(errors.password)"
            aria-describedby="sip-password-hint"
            :status="errors.password ? 'error' : undefined"
          />
          <p
            id="sip-password-hint"
            :class="
              errors.password ? 'text-destructive' : 'text-muted-foreground'
            "
          >
            {{ $t(errors.password || 'system.sip.keepPassword') }}
          </p>
        </div>
        <Alert
          v-if="saveError"
          :message="$t(saveError)"
          type="error"
          show-icon
        />
      </form>
    </Drawer>
  </section>
</template>

<style scoped>
:global(.sip-settings-header > div:first-child) {
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  text-align: left;
}
</style>
