<script lang="ts" setup>
import type { PlatformField } from '../wizard';

import type { CascadePlatformApi } from '#/api/cascade/platform';

import { computed, nextTick, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { useVbenDrawer } from '@vben/common-ui';
import { IconifyIcon } from '@vben/icons';

import { Button, message } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createCascadePlatform,
  updateCascadePlatform,
} from '#/api/cascade/platform';
import { $t } from '#/locales';

import { usePlatformDrawerSchema } from '../data';
import { platformChanges, platformPayload, stepFields } from '../wizard';

type Platform = CascadePlatformApi.CascadePlatformVO;
const emit = defineEmits<{ success: [shareId?: string] }>();
const { hasAccessByCodes } = useAccess();
const router = useRouter();
const original = ref<Platform>({});
const preview = ref<Platform>({});
const step = ref(0);
const reached = ref(0);
const submitting = ref(false);
const switching = ref(false);
const reviewing = ref(false);
const editing = computed(() => original.value.id !== undefined);
const canShare = computed(
  () =>
    router.currentRoute.value.name !== 'CascadeChannel' &&
    router.hasRoute('CascadeChannel') &&
    hasAccessByCodes(['Cascade:Channel:List', 'Cascade:Channel:Create']),
);
const busy = computed(() => submitting.value || switching.value);
const tr = (key: string) => $t(`cascade.platform.wizard.${key}`);
const titles = computed(() =>
  ['upstream', 'identity', 'registration', 'review'].map((key) => tr(key)),
);
const changed = computed(() =>
  editing.value ? platformChanges(original.value, preview.value) : [],
);
const formTop = ref<HTMLElement>();
const schemas = usePlatformDrawerSchema();
function section(index: 0 | 1 | 2) {
  return useVbenForm({
    commonConfig: {
      colon: false,
      formItemClass: 'col-span-2 md:col-span-1',
      // The wizard validates on navigation. A concurrent number-input blur
      // can otherwise cancel the pending submit validation in TanStack Form.
      formFieldProps: { validateOn: [] },
    },
    layout: 'vertical',
    schema: schemas[index],
    showDefaultActions: false,
    wrapperClass: 'grid-cols-2 gap-x-5 gap-y-4',
    handleValuesChange(values) {
      // Preview is always safe to render, including when credentials change.
      const fresh = { ...preview.value };
      for (const key of stepFields[index]) {
        if (!(key in values)) continue;
        if (key === 'password')
          fresh.password = values.password ? '••••••' : undefined;
        else Object.assign(fresh, { [key]: values[key] });
      }
      preview.value = fresh;
    },
  });
}
const [Upstream, upstream] = section(0);
const [Identity, identity] = section(1);
const [Registration, registration] = section(2);
const sections = [upstream, identity, registration];
const [Drawer, drawerApi] = useVbenDrawer<{
  row?: Platform;
  heartbeat?: boolean;
}>({
  closeIconPlacement: 'right',
  closeOnPressEscape: true,
  openAutoFocus: false,
  onConfirm: () =>
    step.value === 3 ? save(false) : go(reviewing.value ? 3 : step.value + 1),
  onOpenChange(open) {
    if (!open) {
      original.value = {};
      preview.value = {};
      return;
    }
    const { row, heartbeat } = drawerApi.getData() ?? {};
    original.value = { ...row, password: undefined };
    step.value = row && heartbeat ? 2 : 0;
    reached.value = row ? 3 : 0;
    reviewing.value = false;
    preview.value = row
      ? { ...original.value }
      : {
          transport: 'UDP',
          platformPort: 5060,
          registerExpires: 3600,
          keepaliveInterval: 60,
        };
    const groups = usePlatformDrawerSchema(Boolean(row));
    sections.forEach((api, i) => {
      api.setState({ schema: groups[i] ?? [] });
      if (row) void api.setValues(original.value);
      else void api.resetForm();
    });
  },
  onOpened() {
    if (step.value === 2) focusField(2, 'keepaliveInterval');
  },
});
function focusField(index: number, key: string) {
  const element = formTop.value?.querySelector<HTMLInputElement>(
    `input[name="${key}"]:not(:disabled)`,
  );
  if (element) {
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  } else
    sections[index]
      ?.getFieldComponentRef<{ focus?: () => void }>(key)
      ?.focus?.();
}
async function validate(until: number) {
  for (const [i, api] of sections.slice(0, until).entries()) {
    const { errors, valid } = await api.validate();
    if (!valid) {
      step.value = i;
      await nextTick();
      const key = Object.keys(errors)[0];
      if (key) focusField(i, key);
      return false;
    }
  }
  return true;
}
async function values() {
  const parts = await Promise.all(sections.map((api) => api.getValues()));
  return platformPayload(Object.assign({}, ...parts));
}
async function go(destination: number) {
  if (busy.value || step.value === destination) return;
  switching.value = true;
  try {
    if (destination > step.value && !(await validate(destination))) return;
    if (step.value === 3) reviewing.value = true;
    if (destination === 3) {
      const data = await values();
      preview.value = {
        ...data,
        password: data.password ? '••••••' : undefined,
      };
      reviewing.value = false;
    }
    step.value = destination;
    reached.value = Math.max(reached.value, destination);
    await nextTick();
    formTop.value?.scrollIntoView({ block: 'nearest' });
  } finally {
    switching.value = false;
  }
}
async function save(share: boolean) {
  if (busy.value || step.value !== 3) return;
  if (
    !hasAccessByCodes([
      editing.value ? 'Cascade:Platform:Edit' : 'Cascade:Platform:Create',
    ]) ||
    (share && !canShare.value)
  ) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  submitting.value = true;
  drawerApi.lock();
  try {
    if (!(await validate(3))) return;
    const payload = await values();
    const id = original.value.id;
    if (id === undefined) {
      await createCascadePlatform(payload);
      message.success($t('cascade.platform.form.createSuccess'));
    } else {
      const ok = await updateCascadePlatform(id, {
        ...payload,
        id,
        platformId: original.value.platformId,
      });
      if (ok === false) {
        message.error(tr('failed'));
        return;
      }
      message.success($t('cascade.platform.form.saveSuccess'));
    }
    await drawerApi.close();
    emit('success', share ? payload.platformId : undefined);
  } catch {
    // The request client displays the failure. Keep the draft available to retry.
  } finally {
    drawerApi.unlock();
    submitting.value = false;
  }
}
function display(item: Platform, key: PlatformField) {
  if (key === 'password') {
    if (item.password) return tr('newPassword');
    return editing.value ? tr('keepPassword') : tr('notSet');
  }
  const value = item[key];
  return value === undefined || value === null || value === ''
    ? '—'
    : String(value);
}
function address(ip?: string, port?: number) {
  if (!ip) return tr('automatic');
  return port ? `${ip}:${port}` : ip;
}
const primary = computed(() => {
  if (step.value === 3)
    return $t(
      editing.value
        ? 'cascade.platform.form.save'
        : 'cascade.platform.form.create',
    );
  if (reviewing.value) return tr('backToReview');
  return step.value === 2 ? tr('review') : tr('next');
});
</script>

<template>
  <Drawer
    class="w-full max-w-[800px]"
    :close-on-click-modal="!submitting"
    :cancel-text="$t('common.cancel')"
    :confirm-text="primary"
    :description="$t('cascade.platform.form.description')"
    header-class="cascade-platform-drawer-header"
    footer-class="flex-wrap gap-y-2"
    :title="$t(editing ? 'cascade.platform.edit' : 'cascade.platform.add')"
  >
    <div ref="formTop" class="wizard">
      <nav :aria-label="tr('progress')" class="stages">
        <button
          v-for="(title, i) in titles"
          :key="i"
          type="button"
          :disabled="busy || i > reached"
          :class="{ done: i < step }"
          :aria-current="step === i ? 'step' : undefined"
          @click="go(i)"
        >
          <span><IconifyIcon
              v-if="i < step"
              icon="lucide:check"
              aria-hidden="true"
            /><template v-else>{{ i + 1 }}</template></span>
          {{ title }}
        </button>
      </nav>
      <section class="relation">
        <div class="node">
          <IconifyIcon icon="lucide:server" aria-hidden="true" />
          <div>
            <small>{{ tr('local') }}</small><b>{{ address(preview.localIp, preview.localPort) }}</b><code>{{ preview.localClientId || '—' }}</code>
          </div>
        </div>
        <div class="direction">
          <span>{{ tr('sip') }}</span><i></i><small>{{ preview.transport || '—' }}</small>
        </div>
        <div class="node">
          <IconifyIcon icon="lucide:building-2" aria-hidden="true" />
          <div>
            <small>{{ titles[0] }}</small><b>{{
              preview.platformIp
                ? address(preview.platformIp, preview.platformPort)
                : tr('pending')
            }}</b><code>{{ preview.platformId || '—' }}</code>
          </div>
        </div>
      </section>
      <h3 class="text-base font-semibold">{{ titles[step] }}</h3>
      <p class="text-muted-foreground mb-5 mt-1 text-sm">
        {{ tr(`help${step}`) }}
      </p>
      <div v-show="step === 0"><Upstream autocomplete="off" /></div>
      <div v-show="step === 1"><Identity autocomplete="off" /></div>
      <div v-show="step === 2">
        <Registration autocomplete="off" />
        <div class="timing text-muted-foreground">
          <span>{{ tr('timing') }}</span>
          <Button
            type="link"
            size="small"
            :disabled="busy"
            @click="
              registration.setValues({
                registerExpires: 3600,
                keepaliveInterval: 60,
              })
            "
          >
            {{ tr('defaults') }}
          </Button>
        </div>
      </div>
      <div v-if="step === 3">
        <section v-for="(fields, i) in stepFields" :key="i" class="review">
          <div class="flex items-center justify-between gap-3">
            <h4 class="font-semibold">{{ titles[i] }}</h4>
            <Button
              type="link"
              size="small"
              :disabled="busy"
              :aria-label="tr('change') + titles[i]"
              @click="go(i)"
            >
              {{ tr('change') }}
            </Button>
          </div>
          <dl>
            <div
              v-for="key in fields"
              :key="key"
              :class="{ changed: changed.includes(key) }"
            >
              <dt>{{ $t(`cascade.platform.field.${key}`) }}</dt>
              <dd>
                <template v-if="changed.includes(key) && key !== 'password'">
                  <s>{{ display(original, key) }}</s> →
</template>{{ display(preview, key) }}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
    <template #prepend-footer>
      <div v-if="editing && changed.length" class="delta" aria-live="polite">
        <template v-if="changed.length === 1 && changed[0] !== 'password'">
          {{ $t(`cascade.platform.field.${changed[0]}`) }}
          {{ display(original, changed[0]!) }} →
          {{ display(preview, changed[0]!) }}
        </template>
        <template v-else>
          {{ $t('cascade.platform.wizard.changed', [changed.length]) }}
        </template>
      </div>
    </template>
    <template #center-footer>
      <Button v-if="step > 0" :disabled="busy" @click="go(step - 1)">
        {{ tr('previous') }}
      </Button>
      <Button
        v-if="step === 3 && canShare"
        :disabled="busy"
        @click="save(true)"
      >
        {{ tr('saveShare') }}
      </Button>
    </template>
  </Drawer>
</template>

<style scoped>
:global(.cascade-platform-drawer-header > div:first-child) {
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.375rem;
  align-items: flex-start;
  min-width: 0;
}

:global(.cascade-platform-drawer-header [data-slot='sheet-description']) {
  margin: 0;
  line-height: 1.5;
}

.wizard {
  padding: 4px 16px 18px;
  overflow-wrap: anywhere;
}

.stages,
.stages button,
.stages button span,
.node,
.timing {
  display: flex;
  align-items: center;
}

.stages {
  gap: 10px;
  justify-content: space-between;
  margin-bottom: 20px;
}

.stages button {
  position: relative;
  gap: 8px;
  min-height: 42px;
  font-size: 14px;
  font-weight: 500;
}

.stages button:disabled,
small,
dt,
s {
  color: hsl(var(--muted-foreground));
}

.stages button span {
  flex: none;
  justify-content: center;
  width: 27px;
  height: 27px;
  background: hsl(var(--muted));
  border: 1px solid hsl(var(--border));
  border-radius: 50%;
}

.stages .done span,
.relation,
.delta {
  color: hsl(var(--primary));
  background: hsl(var(--primary) / 8%);
}

.stages button[aria-current],
.changed dd {
  font-weight: 600;
  color: hsl(var(--primary));
}

.stages button[aria-current] span {
  color: hsl(var(--primary-foreground));
  background: hsl(var(--primary));
  border-color: transparent;
  box-shadow: 0 0 0 4px hsl(var(--primary) / 10%);
}

.stages button:focus-visible {
  outline: 2px solid hsl(var(--primary));
  outline-offset: 3px;
}

.relation {
  display: grid;
  grid-template-columns: 1fr 18% 1fr;
  gap: 15px;
  align-items: center;
  padding: 18px;
  margin-bottom: 22px;
  border-radius: var(--radius);
}

.node {
  gap: 12px;
  min-width: 0;
}

.node:last-child {
  justify-self: end;
}

.node svg {
  flex: none;
  width: 28px;
  height: 28px;
}

.node div {
  display: grid;
  color: hsl(var(--foreground));
}

.node b {
  font-weight: 600;
}

.node code,
.direction,
.node small,
.timing,
.delta {
  font-size: 12px;
}

.node code {
  color: hsl(var(--muted-foreground));
}

.direction {
  text-align: center;
}

.direction i {
  position: relative;
  display: block;
  margin: 6px 0;
  border-top: 1px dashed currentcolor;
}

.direction i::after {
  position: absolute;
  top: -4px;
  right: 0;
  content: '';
  border-block: 4px solid transparent;
  border-left: 7px solid currentcolor;
}

.review {
  padding: 12px 0;
  border-top: 1px solid hsl(var(--border));
}

dl {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 20px;
  margin: 8px 0 0;
  font-size: 13px;
}

dd {
  margin: 2px 0 0;
  font-variant-numeric: tabular-nums;
}

.delta {
  max-width: 38%;
  padding: 4px 8px;
  margin-right: auto;
  overflow-wrap: anywhere;
  border-radius: 6px;
}

.timing {
  flex-wrap: wrap;
  gap: 6px;
  justify-content: space-between;
}

.wizard :deep(.form-group) {
  padding: 12px;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}

@media (max-width: 680px) {
  .wizard {
    padding-inline: 2px;
  }

  .stages {
    gap: 4px;
    align-items: flex-start;
  }

  .stages button {
    flex: 1;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
  }

  .relation {
    grid-template-columns: minmax(0, 1fr) 18% minmax(0, 1fr);
    gap: 5px;
    padding: 12px 6px;
  }

  .node {
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    text-align: center;
  }

  .node:last-child {
    justify-self: stretch;
  }

  .node code {
    display: none;
  }

  .node svg {
    width: 21px;
    height: 21px;
  }

  .delta {
    flex-basis: 100%;
    max-width: 100%;
  }

  dl {
    grid-template-columns: 1fr;
  }
}
</style>
