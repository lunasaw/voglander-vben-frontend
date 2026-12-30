import type { Grant } from '#/api/vision/pipeline';

import { reactive } from 'vue';

import { getDeviceChannelPage, getDevicePage } from '#/api/device';
import { getUserList } from '#/api/system/user';

import { matchingGrant } from './presentation';

export type Field = 'channelId' | 'deviceId' | 'userId';
interface Choice {
  label: string;
  value: string;
}
const size = 50;
function choices() {
  return { rows: [] as Choice[], page: 0, total: 0 };
}
function emptyGrant(): Grant {
  return {
    userId: '',
    deviceId: '',
    channelId: '',
    canReview: false,
    canUse: false,
  };
}

// Keep the admin's existing paged account and device selectors separate from the operator's authorized channels.
export function useGrantPicker() {
  const options = reactive({
    userId: choices(),
    deviceId: choices(),
    channelId: choices(),
  });
  const draft = reactive(emptyGrant());
  function clear() {
    Object.assign(draft, emptyGrant());
    options.userId = choices();
    options.deviceId = choices();
    options.channelId = choices();
  }
  function choose(field: Field, value: string, grants: Grant[]) {
    if (field === 'deviceId') {
      draft.channelId = '';
      options.channelId = choices();
    }
    draft[field] = value;
    const previous = matchingGrant(grants, draft);
    draft.canUse = previous?.canUse ?? false;
    draft.canReview = previous?.canReview ?? false;
  }
  async function load(field: Field, signal: AbortSignal) {
    const current = options[field];
    const page = current.page + 1;
    let rows: Choice[];
    let total: number;
    if (field === 'userId') {
      const accounts = await getUserList({
        pageNum: page,
        pageSize: size,
        status: 1,
      });
      total = accounts.total;
      rows = accounts.items.map((account) => ({
        label: [account.nickname, account.username].filter(Boolean).join(' · '),
        value: String(account.id),
      }));
    } else if (field === 'deviceId') {
      const devices = await getDevicePage({ page, size }, {}, signal);
      total = devices.total;
      rows = devices.items.map((device) => ({
        label: [device.name, device.deviceId].filter(Boolean).join(' · '),
        value: device.deviceId,
      }));
    } else {
      const channels = await getDeviceChannelPage(
        { page, size },
        { deviceId: draft.deviceId },
        signal,
      );
      total = channels.total;
      rows = channels.items
        .filter((channel) => channel.deviceId === draft.deviceId)
        .map((channel) => ({
          label: [channel.name, channel.channelId].filter(Boolean).join(' · '),
          value: channel.channelId,
        }));
    }
    signal.throwIfAborted();
    current.total = total;
    current.rows.push(...rows);
    current.page = page;
  }
  return { options, draft, clear, choose, load };
}
