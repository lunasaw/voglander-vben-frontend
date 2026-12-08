<script setup lang="ts">
import { useRouter } from 'vue-router';

import StartupAnalysis from '../../system/startup-samples/index.vue';

const router = useRouter();
</script>

<template>
  <StartupAnalysis v-if="router.hasRoute('StartupSamples')" />
  <main v-else class="mx-auto max-w-5xl p-6">
    <h1 class="text-2xl font-semibold">站点概览</h1>
    <p class="mt-2 text-sm text-muted-foreground">请从菜单打开已授权的业务模块。启动分析仅站点管理员可见。</p>
  </main>
</template>
