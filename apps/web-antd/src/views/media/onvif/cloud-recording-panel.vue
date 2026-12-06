<script setup lang="ts">
import type { OnvifCredentials } from '#/api/media/onvif';
import type { RecordingClip, RecordingTimeline as Timeline, TimelineWindow } from '#/components/recording-timeline';

import { computed, ref, watch } from 'vue';
import { useAppConfig } from '@vben/hooks';
import { Alert, Button } from 'ant-design-vue';
import { requestClient } from '#/api/request';
import RecordingTimeline from '#/components/RecordingTimeline.vue';
import { fallbackTimeline, isTimelineUnavailable, recordingGapAt } from '#/components/recording-timeline';

const props = defineProps<{
  canOperate: boolean;
  credentials?: OnvifCredentials;
  deviceId?: string;
  labFixture?: boolean;
  profile?: string;
}>();
interface RecorderState {
  available: boolean;
  recording: boolean;
  reason: string;
}
const api = computed(() =>
  props.labFixture
    ? '/api/v1/onvif/lab/cloud-recording'
    : `/api/v1/onvif/devices/${encodeURIComponent(props.deviceId || '')}/cloud-recording`,
);
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const state = ref<RecorderState>();
const timeline = ref<Timeline>();
const queried = ref<TimelineWindow>();
const clips = computed(() => timeline.value?.segments);
const busy = ref(false);
const failure = ref('');
const videoUrl = ref('');
const playbackRevision = ref(0);
const playbackKey = ref('');
const seekAt = ref('');
let offsetSeconds = 0;
function localTime(time: number) {
  const d = new Date(time);
  return new Date(time - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const from = ref(localTime(Date.now() - 3_600_000));
const to = ref(localTime(Date.now() + 60_000));
let generation = 0;

async function run<T>(callback: () => Promise<T>, apply: (result: T) => void, error: string) {
  if (busy.value) return;
  const id = generation;
  busy.value = true;
  failure.value = '';
  try {
    const result = await callback();
    if (id === generation) apply(result);
  } catch {
    if (id === generation) failure.value = error;
  } finally {
    if (id === generation) busy.value = false;
  }
}
function refresh() {
  return run(
    () =>
      requestClient.get<RecorderState>(api.value, {
        params: { profile: props.profile },
        suppressGlobalError: true,
      }),
    (result) => {
      state.value = result;
    },
    '无法读取录制状态，请连接媒体节点后重试。',
  );
}
async function change(action: 'start' | 'stop') {
  const id = generation;
  await run(
    () =>
      requestClient.post<RecorderState>(
        `${api.value}/${action}`,
        {
          profile: props.profile,
          ...(action === 'start' && !props.labFixture
            ? { credentials: { ...props.credentials } }
            : {}),
        },
        { suppressGlobalError: true },
      ),
    (result) => {
      state.value = result;
      if (action === 'stop') to.value = localTime(Date.now() + 60_000);
    },
    '录制指令未确认，请刷新状态，检查设备和媒体节点后重试。',
  );
  if (id === generation && action === 'stop' && !failure.value) await list();
}
function list() {
  const a = new Date(from.value).getTime();
  const b = new Date(to.value).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b || b - a > 7 * 86_400_000) {
    failure.value = '请选择不超过 7 天的有效时间段。';
    return;
  }
  const base = api.value;
  const options = {
    params: { from: a, profile: props.profile, to: b },
    suppressGlobalError: true,
  };
  const oldIndex = async () =>
    fallbackTimeline(await requestClient.get<RecordingClip[]>(`${base}/clips`, options));
  return run(
    () => {
      timeline.value = undefined;
      queried.value = undefined;
      if (props.labFixture) return oldIndex();
      return requestClient.get<Timeline>(`${base}/timeline`, options).catch((cause: unknown) => {
        if (!isTimelineUnavailable(cause)) throw cause;
        return oldIndex();
      });
    },
    (result) => {
      timeline.value = result;
      queried.value = { from: a, to: b };
    },
    '录像查询失败，请稍后重试。',
  );
}
function play(clip: RecordingClip, offset = 0) {
  return run(
    () =>
      requestClient.post<{ ticket: string }>(
        `${api.value}/grant`,
        { key: clip.key, profile: props.profile },
        { suppressGlobalError: true },
      ),
    ({ ticket }) => {
      const route = `${(apiURL || '').replace(/\/$/, '')}/api/v1/cloud-recordings/file/${encodeURIComponent(clip.key)}`;
      const url = new URL(route, window.location.origin);
      url.searchParams.set('ticket', ticket);
      offsetSeconds = offset;
      playbackRevision.value++;
      playbackKey.value = clip.key;
      videoUrl.value = url.href;
    },
    '录像已移除或无法取得播放凭证。',
  );
}
function seek() {
  const target = new Date(seekAt.value).getTime();
  if (recordingGapAt(timeline.value, target)) {
    failure.value = '所选时间位于录像缺口，没有可播放的录像。';
    return;
  }
  const clip = clips.value
    ?.slice(0, 200)
    .find(
      ({ closedAt, startedAt }) => Date.parse(startedAt) <= target && target < Date.parse(closedAt),
    );
  if (!clip) {
    failure.value = '所选时间没有已完成的云端录像。';
    return;
  }
  void play(clip, (target - Date.parse(clip.startedAt)) / 1000);
}
function applyOffset(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (offsetSeconds >= video.duration) {
    failure.value = '所选时间超过该片段的实际播放时长。';
  } else if (offsetSeconds > 0) {
    video.currentTime = offsetSeconds;
  }
  offsetSeconds = 0;
}
watch(
  () => [props.deviceId, props.profile, props.labFixture],
  (_, __, onCleanup) => {
    onCleanup(() => {
      generation++;
    });
    state.value = undefined;
    timeline.value = undefined;
    queried.value = undefined;
    videoUrl.value = '';
    playbackKey.value = '';
    seekAt.value = '';
    offsetSeconds = 0;
    busy.value = false;
    void refresh();
  },
  { immediate: true },
);
</script>

<template>
  <section :aria-label="labFixture ? 'Lab 云端录像' : '云端录像'" class="space-y-3">
    <h3 class="font-medium">{{ labFixture ? 'Lab 云端录像' : '云端录像' }}</h3>
    <p v-if="labFixture">
      仅录制本次模拟 Server 的测试码流，单次最长 2 分钟，不进入正式设备录像列表。
    </p>
    <p v-else>平台录制所选码流，与设备自带录像独立。分段完成或停止后可查询对应片段。</p>
    <p v-if="state?.reason">{{ state.reason }}</p>
    <Alert v-if="failure" :message="failure" type="error" show-icon />
    <Button v-if="!state && failure" @click="refresh">刷新状态</Button>
    <template v-if="state?.available && profile">
      <div class="flex flex-wrap items-center gap-2">
        <span role="status">{{ state.recording ? '录制中' : '未录制' }}</span>
        <Button :disabled="busy" @click="refresh">刷新状态</Button>
        <Button
          v-if="canOperate && !state.recording"
          :disabled="busy"
          type="primary"
          @click="change('start')"
          >开始云端录制</Button
        >
        <Button v-if="canOperate && state.recording" :disabled="busy" danger @click="change('stop')"
          >停止云端录制</Button
        >
      </div>
      <form class="flex flex-wrap items-center gap-2" @submit.prevent="list">
        <label
          >开始
          <input v-model="from" class="rounded border bg-background" required type="datetime-local"
        /></label>
        <label
          >结束
          <input v-model="to" class="rounded border bg-background" required type="datetime-local"
        /></label>
        <Button :disabled="busy" html-type="submit">查询云录像</Button>
      </form>
      <RecordingTimeline v-if="timeline && queried && !labFixture" :data="timeline" :window="queried" />
      <template v-if="clips">
        <p v-if="clips.length > 200">仅显示最近 200 个片段，请缩短查询时段。</p>
        <form
          v-if="canOperate && clips.length"
          class="flex flex-wrap items-center gap-2"
          @submit.prevent="seek"
        >
          <label
            >录像时间
            <input
              v-model="seekAt"
              class="rounded border bg-background"
              required
              step="1"
              type="datetime-local"
          /></label>
          <Button :disabled="busy" html-type="submit">跳到录像时间</Button>
        </form>
        <ul v-if="clips.length" class="max-h-48 space-y-2 overflow-auto">
          <li
            v-for="clip in clips.slice(0, 200)"
            :key="clip.key"
            class="flex flex-wrap items-center gap-2"
          >
            <span
              >{{ new Date(clip.startedAt).toLocaleString() }} 至
              {{ new Date(clip.closedAt).toLocaleString() }}</span
            >
            <Button
              v-if="canOperate"
              :disabled="busy"
              :type="clip.key === playbackKey ? 'primary' : 'default'"
              size="small"
              @click="play(clip)"
              >播放</Button
            >
          </li>
        </ul>
        <p v-else>这个时段没有已完成的云录像。</p>
      </template>
      <video
        v-if="videoUrl"
        :key="playbackRevision"
        :src="videoUrl"
        class="aspect-video w-full bg-black"
        aria-label="云端录像视频"
        referrerpolicy="no-referrer"
        controls
        playsinline
        @loadedmetadata="applyOffset"
        @error="failure = '录像播放失败，请重新打开片段或检查浏览器是否支持该编码。'"
      ></video>
    </template>
  </section>
</template>
