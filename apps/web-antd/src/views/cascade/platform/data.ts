import type { VbenFormSchema } from '#/adapter/form';
import type { VxeTableGridOptions } from '#/adapter/vxe-table';
import type { CascadePlatformApi } from '#/api/cascade/platform';

import { useAccess } from '@vben/access';

import { z } from '#/adapter/form';
import { $t } from '#/locales';

import { stepFields } from './wizard';

/** 注册状态 Tag 选项（在线绿/离线灰/注册中蓝/失败红）。 */
const REGISTER_STATUS_OPTIONS = [
  {
    label: $t('cascade.platform.registerStatus.offline'),
    value: 0,
    color: 'default',
  },
  {
    label: $t('cascade.platform.registerStatus.online'),
    value: 1,
    color: 'success',
  },
  {
    label: $t('cascade.platform.registerStatus.registering'),
    value: 2,
    color: 'processing',
  },
  {
    label: $t('cascade.platform.registerStatus.failed'),
    value: 3,
    color: 'error',
  },
];

const gbIdentifierInput = {
  autocomplete: 'off',
  inputmode: 'numeric',
} as const;

function timeRule(min: number, max: number) {
  const msg = $t('cascade.platform.wizard.range', [min, max]);
  return z
    .number({ error: msg })
    .int(msg)
    .min(min, msg)
    .max(max, msg)
    .nullish();
}

function gbIdentifierRule(field: 'localClientId' | 'platformId') {
  const required = $t(`cascade.platform.msg.${field}Required`);
  return z
    .string({ error: required })
    .min(1, { error: required })
    .regex(/^[0-9]{20}$/, {
      error: $t(`cascade.platform.msg.${field}Format`),
    });
}

/**
 * 平台管理表单 Schema（新增/编辑）
 */
export function usePlatformFormSchema(
  isEditMode = false,
): Array<Exclude<VbenFormSchema, { type: 'group' }>> {
  return [
    // 隐藏字段：主键ID（编辑模式透传）
    {
      component: 'Input',
      dependencies: {
        show: () => false,
        triggerFields: ['id'],
      },
      fieldName: 'id',
      label: 'id',
    },
    // 平台ID（编辑不可改）
    {
      component: 'Input',
      componentProps: {
        ...gbIdentifierInput,
        placeholder: $t('cascade.platform.placeholder.platformId'),
        disabled: isEditMode,
      },
      fieldName: 'platformId',
      label: $t('cascade.platform.field.platformId'),
      rules: gbIdentifierRule('platformId'),
      formItemClass: 'col-span-2',
    },
    // 上级平台 IP 和端口
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.platformIp'),
      },
      fieldName: 'platformIp',
      label: $t('cascade.platform.field.platformIp'),
      rules: 'required',
    },
    {
      component: 'InputNumber',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.platformPort'),
        min: 1,
        max: 65_535,
        precision: 0,
      },
      fieldName: 'platformPort',
      label: $t('cascade.platform.field.platformPort'),
      rules: 'required',
      defaultValue: isEditMode ? undefined : 5060,
    },
    // 上级平台域（占满整行）
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.platformDomain'),
      },
      fieldName: 'platformDomain',
      label: $t('cascade.platform.field.platformDomain'),
      formItemClass: 'col-span-2',
    },
    // 本端客户端ID 和 本端 IP
    {
      component: 'Input',
      componentProps: {
        ...gbIdentifierInput,
        placeholder: $t('cascade.platform.placeholder.localClientId'),
      },
      fieldName: 'localClientId',
      label: $t('cascade.platform.field.localClientId'),
      rules: gbIdentifierRule('localClientId'),
    },
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.localIp'),
      },
      fieldName: 'localIp',
      label: $t('cascade.platform.field.localIp'),
    },
    // 本端端口 和 传输协议
    {
      component: 'InputNumber',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.localPort'),
        min: 1,
        max: 65_535,
        precision: 0,
      },
      fieldName: 'localPort',
      label: $t('cascade.platform.field.localPort'),
    },
    {
      component: 'Select',
      componentProps: {
        options: [
          { label: $t('cascade.platform.transport.udp'), value: 'UDP' },
          { label: $t('cascade.platform.transport.tcp'), value: 'TCP' },
        ],
      },
      fieldName: 'transport',
      label: $t('cascade.platform.field.transport'),
      defaultValue: isEditMode ? undefined : 'UDP',
    },
    // 认证用户名 和 密码
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.username'),
      },
      fieldName: 'username',
      label: $t('cascade.platform.field.username'),
    },
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.password'),
        type: 'password',
        autocomplete: 'new-password',
      },
      fieldName: 'password',
      label: $t('cascade.platform.field.password'),
    },
    // 注册有效期 和 心跳间隔
    {
      component: 'InputNumber',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.registerExpires'),
      },
      fieldName: 'registerExpires',
      rules: timeRule(60, 7200),
      label: $t('cascade.platform.field.registerExpires'),
      defaultValue: isEditMode ? undefined : 3600,
    },
    {
      component: 'InputNumber',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.keepaliveInterval'),
      },
      fieldName: 'keepaliveInterval',
      rules: timeRule(10, 300),
      label: $t('cascade.platform.field.keepaliveInterval'),
      defaultValue: isEditMode ? undefined : 60,
    },
    // 编码（占满整行）
    {
      component: 'Select',
      componentProps: {
        allowClear: true,
        options: [
          { label: 'GB2312', value: 'GB2312' },
          { label: 'utf8', value: 'utf8' },
        ],
      },
      fieldName: 'charset',
      label: $t('cascade.platform.field.charset'),
      formItemClass: 'col-span-2',
    },
  ];
}

export function usePlatformDrawerSchema(
  isEditMode = false,
): [VbenFormSchema[], VbenFormSchema[], VbenFormSchema[]] {
  const fields = usePlatformFormSchema(isEditMode);
  function field(name: string) {
    const spec = fields.find((item) => item.fieldName === name);
    if (!spec) throw new Error(`Unknown platform field ${name}`);
    return spec;
  }
  const auth = {
    type: 'group' as const,
    name: 'platform-authentication',
    title: $t('cascade.platform.form.authentication'),
    collapsible: true,
    defaultCollapsed: true,
    children: [field('username'), field('password')],
  };
  return [
    [
      field('id'),
      ...stepFields[0]
        .filter((name) => name !== 'username' && name !== 'password')
        .map((name) => field(name)),
      auth,
    ],
    stepFields[1].map((name) => field(name)),
    stepFields[2].map((name) => field(name)),
  ];
}

/**
 * 顶部筛选条件 Schema
 */
export function usePlatformGridFormSchema(): VbenFormSchema[] {
  return [
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.platformId'),
      },
      fieldName: 'platformId',
      label: $t('cascade.platform.field.platformId'),
    },
    {
      component: 'Input',
      componentProps: {
        placeholder: $t('cascade.platform.placeholder.platformIp'),
      },
      fieldName: 'platformIp',
      label: $t('cascade.platform.field.platformIp'),
    },
    {
      component: 'Select',
      componentProps: {
        allowClear: true,
        options: [
          { label: $t('cascade.platform.enabled.enabled'), value: 1 },
          { label: $t('cascade.platform.enabled.disabled'), value: 0 },
        ],
      },
      fieldName: 'enabled',
      label: $t('cascade.platform.field.enabled'),
    },
    {
      component: 'Select',
      componentProps: {
        allowClear: true,
        options: REGISTER_STATUS_OPTIONS.map((o) => ({
          label: o.label,
          value: o.value,
        })),
      },
      fieldName: 'registerStatus',
      label: $t('cascade.platform.field.registerStatus'),
    },
  ];
}

/**
 * 表格列定义
 */
export function usePlatformColumns(
  onStatusChange?: (
    newStatus: number,
    row: CascadePlatformApi.CascadePlatformVO,
  ) => PromiseLike<boolean | undefined>,
  share = false,
): VxeTableGridOptions['columns'] {
  const { hasAccessByCodes } = useAccess();

  return [
    {
      field: 'platformId',
      title: $t('cascade.platform.overview.address'),
      minWidth: 218,
      slots: { default: 'address' },
    },
    {
      field: 'enabled',
      title: $t('cascade.platform.field.enabled'),
      width: 100,
      align: 'center',
      cellRender: {
        attrs: {
          beforeChange: onStatusChange,
          disabled: () => !hasAccessByCodes(['Cascade:Platform:Status']),
        },
        name: onStatusChange ? 'CellSwitch' : 'CellTag',
        props: onStatusChange
          ? { checkedValue: 1, unCheckedValue: 0 }
          : undefined,
        options: onStatusChange
          ? undefined
          : [
              {
                label: $t('cascade.platform.enabled.enabled'),
                value: 1,
                type: 'success',
              },
              {
                label: $t('cascade.platform.enabled.disabled'),
                value: 0,
                type: 'error',
              },
            ],
      },
    },
    {
      field: 'registerStatus',
      title: $t('cascade.platform.field.registerStatus'),
      width: 110,
      align: 'center',
      cellRender: {
        name: 'CellTag',
        options: REGISTER_STATUS_OPTIONS,
      },
    },
    {
      field: 'mapped',
      visible: share,
      title: $t('cascade.platform.overview.share'),
      align: 'center',
      width: 128,
      slots: { default: 'mapped' },
    },
    {
      field: 'localClientId',
      title: $t('cascade.platform.field.localClientId'),
      width: 204,
      visible: false,
    },
    {
      field: 'transport',
      title: $t('cascade.platform.field.transport'),
      width: 110,
      visible: false,
    },
    {
      field: 'createTime',
      title: $t('cascade.platform.field.createTime'),
      width: 170,
      formatter: 'formatDateTime',
      visible: false,
    },
    {
      field: 'operation',
      title: $t('cascade.platform.field.operation'),
      align: 'center',
      fixed: 'right',
      width: 170,
      slots: { default: 'actions' },
    },
  ];
}

export function usePlatformActions() {
  const { hasAccessByCodes } = useAccess();
  return [
    { code: 'edit', text: $t('common.edit'), permission: 'Edit' },
    {
      code: 'heartbeat',
      text: $t('cascade.platform.overview.heartbeat'),
      permission: 'Edit',
    },
    {
      code: 'subscribe',
      text: $t('cascade.subscribe.action.view'),
      permission: 'List',
    },
    { code: 'delete', text: $t('common.delete'), permission: 'Delete' },
  ].filter((item) => hasAccessByCodes([`Cascade:Platform:${item.permission}`]));
}
