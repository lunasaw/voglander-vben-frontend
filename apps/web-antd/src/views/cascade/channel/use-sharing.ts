import type { Source } from './sharing';

import type { CascadeChannelApi } from '#/api/cascade/channel';
import type { CascadePlatformApi } from '#/api/cascade/platform';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  shallowRef,
} from 'vue';

import { useAccess } from '@vben/access';

import {
  batchBindCascadeChannels,
  getCascadeChannelPage,
} from '#/api/cascade/channel';
import { getCascadePlatformPage } from '#/api/cascade/platform';
import { getDeviceChannelPage, getDevicePage } from '#/api/device';
import { $t } from '#/locales';

import { createShareDrafts, indexMappings, readAllMappings } from './sharing';
import { isPublishedChannelId } from './source-picker';
import { useMappingPicker } from './use-mapping-picker';

type Target = CascadePlatformApi.CascadePlatformVO;
type Mapping = CascadeChannelApi.CascadeChannelVO;
export const shareText = (key: string, ...args: Array<number | string>) =>
  $t(`cascade.channel.share.${key}`, args);

function searchQuery(term: string, key: 'channelId' | 'deviceId') {
  if (!term) return {};
  return isPublishedChannelId(term) ? { [key]: term } : { name: term };
}
export function useSharing() {
  const { hasAccessByCodes } = useAccess();
  const canAdd = computed(() => hasAccessByCodes(['Cascade:Channel:Create']));
  const canBrowse = computed(() => hasAccessByCodes(['Device:Device:Query']));
  const open = ref(false);
  const target = shallowRef<Target>();
  const targetId = computed(() => target.value?.platformId || '');
  const requested = ref('');
  const targetFailed = ref(false);
  const finding = ref(false);
  const side = ref<'list' | 'source'>('source');
  const focusId = ref('');
  const selectedDevice = ref<string>();
  const keyword = ref('');
  const onlyNew = ref(false);
  const pageSize = 10;
  const sourcePage = ref(1);
  const total = ref(0);
  const mappedPage = ref(1);
  const rows = shallowRef<Source[]>([]);
  const mappings = shallowRef<Mapping[]>([]);
  const lookup = computed(() => indexMappings(targetId.value, mappings.value));
  const drafts = createShareDrafts();
  const pending = computed(() => drafts.forPlatform(targetId.value));
  const picks = computed(() => [...pending.value.values()]);
  const mappedSlice = computed(() =>
    mappings.value.slice(
      (mappedPage.value - 1) * pageSize,
      mappedPage.value * pageSize,
    ),
  );
  const busy = ref(false);
  const mapFailed = ref(false);
  const saving = ref(false);
  const sourceBusy = ref(false);
  const sourceFailed = ref(false);
  const notice = ref('');
  const resultError = ref('');
  const ready = computed(
    () =>
      !!targetId.value &&
      !finding.value &&
      !busy.value &&
      !mapFailed.value &&
      !saving.value,
  );
  const visible = computed(() =>
    rows.value.filter(
      (row) => !onlyNew.value || !lookup.value.local.has(row.channelId),
    ),
  );
  const conflict = (id: string) =>
    lookup.value.published.has(id) || lookup.value.local.has(id);
  const canSubmit = computed(
    () =>
      ready.value &&
      canAdd.value &&
      canBrowse.value &&
      picks.value.length > 0 &&
      !picks.value.some((row) => conflict(row.channelId)),
  );
  let mapRevision = 0;
  let targetRevision = 0;
  let localRequest: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const targets = useMappingPicker(
    async (page, term) => {
      const result = await getCascadePlatformPage({
        page,
        size: 50,
        ...(term ? { platformId: term } : {}),
      });
      return {
        items: result.items.filter((item) => item.platformId),
        hasMore: result.total > page * 50,
      };
    },
    (item) => item.platformId ?? '',
  );
  const devices = useMappingPicker(
    async (page, term, signal) => {
      const filter = searchQuery(term, 'deviceId');
      const results = await Promise.all(
        [1, 2].map((type) =>
          getDevicePage({ page, size: 40 }, { ...filter, type }, signal),
        ),
      );
      return {
        items: results.flatMap((r) => r.items),
        hasMore: results.some((r) => r.total > page * 40),
      };
    },
    (item) => item.deviceId,
  );
  const options = computed(() => {
    const list = [...targets.items.value];
    if (
      target.value &&
      !list.some((item) => item.platformId === targetId.value)
    )
      list.unshift(target.value);
    return list.map((item) => ({
      value: item.platformId,
      label: [item.platformIp, item.platformId].filter(Boolean).join(' · '),
    }));
  });

  function clearSource() {
    clearTimeout(timer);
    localRequest?.abort();
    sourceBusy.value = false;
    sourceFailed.value = false;
    rows.value = [];
    total.value = 0;
  }
  async function loadSource(page = 1) {
    clearSource();
    if (!targetId.value || !canBrowse.value) return;
    const request = new AbortController();
    localRequest = request;
    sourcePage.value = page;
    const term = keyword.value.trim();
    const deviceId = selectedDevice.value;
    sourceBusy.value = true;
    try {
      const result = await getDeviceChannelPage(
        { page, size: pageSize },
        {
          ...(deviceId ? { deviceId } : {}),
          ...searchQuery(term, 'channelId'),
        },
        request.signal,
      );
      if (request.signal.aborted) return;
      rows.value = result.items.filter(
        (row) => !deviceId || row.deviceId === deviceId,
      );
      total.value = result.total;
    } catch {
      if (!request.signal.aborted) sourceFailed.value = true;
    } finally {
      if (!request.signal.aborted) sourceBusy.value = false;
    }
  }
  function search(value: string) {
    clearSource();
    keyword.value = value;
    sourceBusy.value = true;
    focusId.value = '';
    timer = setTimeout(() => void loadSource(), 250);
  }
  function device(id: unknown) {
    selectedDevice.value = typeof id === 'string' ? id : undefined;
    focusId.value = '';
    void loadSource();
  }

  async function refresh() {
    const id = targetId.value;
    if (!id) return;
    const token = ++mapRevision;
    busy.value = true;
    mapFailed.value = false;
    try {
      const result = await readAllMappings(
        (page) => getCascadeChannelPage({ platformId: id, page, size: 500 }),
        () => token === mapRevision,
      );
      if (!result) return;
      if (result.some((item) => item.platformId !== id))
        throw new Error('Unexpected upstream');
      mappings.value = result;
      resultError.value = '';
      drafts.reconcile(id, lookup.value);
      mappedPage.value = 1;
    } catch {
      if (token === mapRevision) mapFailed.value = true;
    } finally {
      if (token === mapRevision) busy.value = false;
    }
  }
  async function select(id: unknown) {
    if (saving.value || typeof id !== 'string') return;
    const token = ++targetRevision;
    ++mapRevision;
    requested.value = id;
    target.value = undefined;
    targetFailed.value = false;
    focusId.value = '';
    mappings.value = [];
    mapFailed.value = false;
    busy.value = false;
    notice.value = '';
    resultError.value = '';
    side.value = canBrowse.value ? 'source' : 'list';
    clearSource();
    finding.value = true;
    try {
      let item = targets.items.value.find((p) => p.platformId === id);
      if (!item) {
        const result = await getCascadePlatformPage({
          page: 1,
          size: 1,
          platformId: id,
        });
        if (token !== targetRevision) return;
        item = result.items.find((p) => p.platformId === id);
      }
      if (!item) {
        targetFailed.value = true;
        return;
      }
      target.value = item;
      void refresh();
      void loadSource();
    } catch {
      if (token === targetRevision) targetFailed.value = true;
    } finally {
      if (token === targetRevision) finding.value = false;
    }
  }
  function start(id?: string) {
    open.value = true;
    targets.restart();
    if (canBrowse.value) devices.restart();
    if (id) void select(id);
    else if (targetId.value) {
      void refresh();
      void loadSource(sourcePage.value);
    }
  }
  function leave() {
    if (saving.value) return;
    open.value = false;
    ++targetRevision;
    ++mapRevision;
    finding.value = false;
    clearSource();
    targets.clear();
    devices.clear();
  }
  onBeforeUnmount(() => {
    ++targetRevision;
    ++mapRevision;
    clearSource();
  });

  function eligible(row: Source) {
    return (
      canAdd.value &&
      canBrowse.value &&
      ready.value &&
      !!row.deviceId &&
      isPublishedChannelId(row.channelId) &&
      !conflict(row.channelId) &&
      (!pending.value.has(row.channelId) ||
        pending.value.get(row.channelId)?.deviceId === row.deviceId)
    );
  }
  function mark(row: Source, checked: boolean) {
    if (!eligible(row)) return;
    if (checked) pending.value.set(row.channelId, row);
    else pending.value.delete(row.channelId);
    resultError.value = '';
    notice.value = '';
  }
  function selectPage() {
    for (const row of visible.value) mark(row, true);
  }
  async function locate(id?: string, deviceId?: string) {
    if (!id || !canBrowse.value) return;
    side.value = 'source';
    focusId.value = id;
    if (
      !visible.value.some(
        (row) =>
          row.channelId === id && (!deviceId || row.deviceId === deviceId),
      )
    ) {
      onlyNew.value = false;
      keyword.value = id;
      selectedDevice.value = deviceId;
      await loadSource();
    }
    if (focusId.value === id) await focusRow('source', id);
  }
  async function showMapping(id: string) {
    const item = lookup.value.local.get(id) ?? lookup.value.published.get(id);
    if (!item && !pending.value.has(id)) return;
    side.value = 'list';
    focusId.value = id;
    if (item)
      mappedPage.value =
        Math.floor(mappings.value.indexOf(item) / pageSize) + 1;
    await focusRow('list', item?.localChannelId || id);
  }
  const panel = ref<HTMLElement>();
  async function focusRow(pane: string, id: string) {
    await nextTick();
    const row = [
      ...(panel.value?.querySelectorAll<HTMLElement>(
        `[data-pane="${pane}"] [data-code]`,
      ) ?? []),
    ].find((el) => el.dataset.code === id);
    row?.querySelector('button')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
  async function submit() {
    if (!canSubmit.value) return;
    const platformId = targetId.value;
    const channels = picks.value.map((row) => ({
      localChannelId: row.channelId,
      localDeviceId: row.deviceId,
      cascadeName: row.name?.trim() || undefined,
    }));
    saving.value = true;
    notice.value = '';
    resultError.value = '';
    try {
      const added = await batchBindCascadeChannels({ platformId, channels });
      notice.value = shareText('result', added, channels.length);
      await refresh();
      if (!mapFailed.value && pending.value.size > 0)
        resultError.value = shareText('unverified', pending.value.size);
    } catch {
      // A lost response can hide a successful write. Require a fresh read
      // before allowing another submission for this upstream.
      mapFailed.value = true;
      resultError.value = shareText('failed');
    } finally {
      saving.value = false;
    }
  }
  function resetSearch() {
    keyword.value = '';
    selectedDevice.value = undefined;
    onlyNew.value = false;
    focusId.value = '';
    devices.restart();
    void loadSource();
  }
  return reactive({
    open,
    target,
    targetId,
    targets,
    options,
    devices,
    canAdd,
    canBrowse,
    canSubmit,
    targetFailed,
    requested,
    finding,
    sourceBusy,
    sourceFailed,
    busy,
    mapFailed,
    saving,
    side,
    focusId,
    selectedDevice,
    keyword,
    onlyNew,
    pageSize,
    sourcePage,
    total,
    mappedPage,
    mappings,
    mappedSlice,
    lookup,
    pending,
    picks,
    visible,
    ready,
    notice,
    resultError,
    start,
    leave,
    select,
    refresh,
    search,
    loadSource,
    device,
    mark,
    eligible,
    selectPage,
    conflict,
    locate,
    showMapping,
    submit,
    resetSearch,
    panel,
  });
}
