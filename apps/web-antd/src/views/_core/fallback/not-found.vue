<script lang="ts" setup>
import { Fallback } from '@vben/common-ui';
import { useUserStore } from '@vben/stores';

defineOptions({ name: 'Fallback404Demo' });

const userStore = useUserStore();

</script>

<template>
  <Fallback :home-path="userStore.userInfo?.homePath || '/'" status="404" />
</template>
