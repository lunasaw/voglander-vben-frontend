import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    component: () => import('#/views/tianyan/index.vue'),
    meta: { icon: 'lucide:map', keepAlive: false, title: '天眼演练工作台' },
    name: 'TianyanWorkbench',
    path: '/tianyan',
  },
];

export default routes;
