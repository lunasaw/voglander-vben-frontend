import type { FlowPlugin } from '#/api/vision/plugin-flows';

import {
  Check,
  Eye,
  ImagePlus,
  Inbox,
  InspectionPanel,
  Settings,
  Sun,
  SunMoon,
} from '@vben/icons';
import { i18n } from '@vben/locales';

const labels = {
  title: ['新建任务', 'New task'],
  library: ['插件库', 'Plugin library'],
  settings: ['任务设置', 'Task settings'],
  configure: ['配置节点', 'Node settings'],
  node: ['节点', 'Nodes'],
  connection: ['连线', 'Connections'],
  canvas: ['任务画布', 'Task canvas'],
  add: ['添加插件', 'Add plugin'],
  first: ['添加第一个插件', 'Add the first plugin'],
  added: ['已添加', 'Added'],
  start: ['从空白画布开始', 'Start with a blank canvas'],
  dragHint: [
    '拖入插件，连接输出和输入端口。',
    'Drag plugins here and connect outputs to inputs.',
  ],
  touchHint: [
    '添加插件，再点输出和输入端口连线。',
    'Add plugins, then tap output and input ports.',
  ],
  starters: ['快速起点', 'Quick starts'],
  capture: ['图像采集', 'Capture'],
  metric: ['画面质量', 'Image quality'],
  person: ['人员检测', 'People detection'],
  replace: ['替换当前画布？', 'Replace this graph?'],
  keepFields: [
    '任务设置将保留，可撤销替换。',
    'Your task settings will be kept. You can undo this change.',
  ],
  replaceNow: ['替换画布', 'Replace graph'],
  sourceGroup: ['输入与存储', 'Input and storage'],
  analysisGroup: ['分析与过滤', 'Analysis and filters'],
  outputGroup: ['输出', 'Output'],
  frame: ['帧', 'Frame'],
  image: ['图像', 'Image'],
  result: ['结果', 'Result'],
  input: ['输入', 'Input'],
  output: ['输出', 'Output'],
  value: ['指标', 'Metric'],
  ready: ['可作为终点', 'Can finish here'],
  builtin: ['内置', 'Built-in'],
  process: ['进程内执行，无独立进程', 'In-process, no separate worker'],
  undo: ['撤销', 'Undo'],
  redo: ['重做', 'Redo'],
  layout: ['自动布局', 'Auto layout'],
  fit: ['适应画布', 'Fit to canvas'],
  zoomIn: ['放大', 'Zoom in'],
  zoomOut: ['缩小', 'Zoom out'],
  up: ['上移', 'Move up'],
  down: ['下移', 'Move down'],
  remove: ['删除节点', 'Delete node'],
  disconnect: ['断开连接', 'Disconnect'],
  cancel: ['取消', 'Cancel'],
  done: ['完成', 'Done'],
  pending: ['选择匹配的输入端口', 'Choose a matching input'],
  needOutput: ['请先选择输出端口', 'Choose an output first'],
  port: [
    '无法连接，请检查端口类型、已有连线和方向。',
    'Check port types, existing links and direction.',
  ],
  unlinked: ['未连接', 'Not connected'],
  complete: ['连线完整', 'Graph connected'],
  hints: [
    '点输出，再点输入。选择连线可断开。',
    'Select output, then input. Select a link to disconnect.',
  ],
  version: ['插件版本', 'Plugin version'],
  instance: ['插件实例', 'Plugin instance'],
  changed: [
    '绑定已更新，请重新检查相邻连线和参数。',
    'Binding updated. Review adjacent connections and parameters.',
  ],
  taskName: ['任务名称', 'Task name'],
  nameHint: ['例如，北门巡检', 'e.g. North gate'],
  choose: ['选择在线通道', 'Select an online channel'],
  channelLabel: ['设备与通道', 'Device and channel'],
  period: ['采样间隔', 'Sampling interval'],
  seconds: ['秒', 's'],
  bounds: ['每隔 5 至 3600 秒采集一帧', 'One frame every 5 to 3,600 seconds'],
  none: ['暂无可用通道', 'No channels available'],
  off: ['暂时无法创建任务', 'Task creation unavailable'],
  noPlugins: ['暂无可执行插件', 'No executable plugins'],
  refresh: ['刷新目录', 'Refresh catalog'],
  loading: ['正在读取插件与通道…', 'Loading plugins and channels…'],
  forbidden: [
    '仅站点管理员可使用任务设计器',
    'Only site administrators can use the task designer',
  ],
  unavailable: [
    '当前服务未提供任务设计器',
    'The task designer is unavailable on this server',
  ],
  network: [
    '读取失败，请刷新目录重试。',
    'Unable to load. Refresh the catalog to try again.',
  ],
  check: ['检查任务', 'Check task'],
  review: ['确认任务', 'Review task'],
  create: ['创建并启动', 'Create and start'],
  retry: ['重试创建', 'Retry creation'],
  viewOriginal: ['查看原请求', 'View original request'],
  original: ['原创建请求', 'Original creation request'],
  retryUnavailable: [
    '暂时无法重试，请先核对目录状态。',
    'Retry is unavailable. Refresh the catalog to check again.',
  ],
  retryChannel: [
    '原通道已不可用，恢复后可重试。',
    'The original channel is unavailable. Refresh the catalog when it returns.',
  ],
  retryBinding: [
    '原插件版本、实例或参数已不可用，恢复后可重试。',
    'The original plugin version, instance or settings are unavailable. Retry when they are available again.',
  ],
  unknown: [
    '创建结果未确认。重试将沿用原请求，避免重复创建。',
    'The result is unknown. Retry with the same request to avoid duplicates.',
  ],
  conflict: [
    '创建冲突，请检查任务后重试。',
    'Creation conflict. Check the task and try again.',
  ],
  rejected: [
    '创建失败，已保留草稿。请检查通道和插件绑定。',
    'Creation failed. Your draft is intact. Check the channel and plugin bindings.',
  ],
  invalid: [
    '检查未通过，请确认通道和插件配置。',
    'Check failed. Review the channel and plugin configuration.',
  ],
  failed: ['检查失败，请稍后重试。', 'Unable to check. Try again later.'],
  name: [
    '请填写 1 至 64 个字符的任务名称，首尾不要留空格。',
    'Enter 1–64 characters without leading or trailing spaces.',
  ],
  channel: ['请选择可用的设备与通道', 'Choose an available device and channel'],
  interval: [
    '采样间隔必须为 5 至 3600 的整数',
    'Use an integer between 5 and 3,600',
  ],
  binding: [
    '插件版本或实例已不可用，请重新选择',
    'This binding is unavailable. Choose another version or instance.',
  ],
  disconnected: [
    '节点未连接到完整的执行路径',
    'Connect this node to the execution path',
  ],
  duplicate: [
    '每种插件只能添加一次，最多 12 个节点',
    'Use each plugin once, up to 12 nodes',
  ],
  empty: ['请先添加插件', 'Add a plugin first'],
  parameter: ['请按标注的范围填写参数', 'Enter a value in the indicated range'],
  source: ['请添加一个输入节点', 'Add one source node'],
  terminal: ['请连接可结束任务的输出节点', 'Connect a valid terminal node'],
  order: ['执行顺序', 'Execution order'],
  retention: [
    '图片按存储策略保留。',
    'Images follow the storage retention policy.',
  ],
  worker: [
    '将使用本机共享的 Python 实例。',
    'This task uses a shared local Python worker.',
  ],
  removeHint: [
    '删除节点会同时断开相邻连线。',
    'Deleting a node also removes its connections.',
  ],
  below: [
    '指标低于此值时标记为低值。',
    'Flag a low value when the metric is below this threshold.',
  ],
} as const;

export function t(key: keyof typeof labels) {
  return labels[key][i18n.global.locale.value === 'en-US' ? 1 : 0];
}
export function portLabel(port?: FlowPlugin['input']) {
  return port ? t(port === 'metric' ? 'value' : port) : '';
}
export function iconFor(kind: string) {
  switch (kind) {
    case 'zlm.getSnap': {
      return ImagePlus;
    }
    case 'image.asset.store': {
      return Inbox;
    }
    case 'image.brightness': {
      return Sun;
    }
    case 'image.contrast': {
      return SunMoon;
    }
    case 'yolo.person': {
      return Eye;
    }
    case 'metric.threshold':
    case 'person.confidence': {
      return Settings;
    }
    case 'metric.reporter': {
      return InspectionPanel;
    }
    default: {
      return Check;
    }
  }
}
