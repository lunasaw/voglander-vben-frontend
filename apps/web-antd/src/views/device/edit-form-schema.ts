import type { VbenFormSchema } from '#/adapter/form';

type Group = Extract<VbenFormSchema, { type: 'group' }>;
type Field = Group['children'][number];
type Sections = 'basics' | 'identity' | 'network';

const groups = {
  basics: ['name', 'status'],
  identity: ['deviceId', 'channelId'],
  network: ['type', 'ip', 'port', 'serverIp'],
} as const;

export function isDeviceEditFieldGroup(item: VbenFormSchema): item is Group {
  return 'type' in item && item.type === 'group';
}

/** Reuses the existing controls, constraints and raw API field names. */
export function groupDeviceEditFields(
  schema: VbenFormSchema[],
  titles: Record<Sections, string>,
): VbenFormSchema[] {
  const remaining = new Set(schema);
  const fields = new Map(
    schema.flatMap((field) =>
      isDeviceEditFieldGroup(field) ? [] : [[field.fieldName, field] as const],
    ),
  );
  const identityKey = fields.get('id');
  if (identityKey) remaining.delete(identityKey);
  const grouped = (Object.keys(groups) as Sections[]).flatMap((name) => {
    const children: Field[] = groups[name].flatMap((key) => {
      const field = fields.get(key);
      if (!field) return [];
      remaining.delete(field);
      if (field.component !== 'Input' || typeof field.componentProps === 'function') {
        return [field];
      }
      if (name === 'identity') {
        const props = Object.fromEntries(
          Object.entries(field.componentProps ?? {}).filter(([key]) => key !== 'disabled'),
        );
        return [{ ...field, componentProps: { ...props, readonly: true } }];
      }
      return key === 'name'
        ? [{ ...field, componentProps: { ...field.componentProps, autofocus: true } }]
        : [field];
    });
    if (!children.length) return [];
    const group: Group = {
      children,
      collapsible: name === 'network',
      defaultCollapsed: name === 'network',
      name,
      title: titles[name],
      type: 'group',
    };
    return [group];
  });
  return [...(identityKey ? [identityKey] : []), ...grouped, ...remaining];
}
