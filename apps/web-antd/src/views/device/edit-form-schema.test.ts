import type { VbenFormSchema } from '#/adapter/form';

import { describe, expect, it } from 'vitest';

import { groupDeviceEditFields } from './edit-form-schema';

const identity = { component: 'Input', componentProps: {disabled:true}, fieldName: 'deviceId' } as const;
const channelId = { component: 'Input', componentProps: {disabled:true}, fieldName: 'channelId' } as const;
const name = { component: 'Input', fieldName: 'name' } as const;
const status = { component: 'Select', fieldName: 'status', rules: 'selectRequired' } as const;
const hiddenId = { component:'Input',fieldName:'id',dependencies:{triggerFields:['id'],show:()=>false} } as const;
const port = { component: 'InputNumber', componentProps:{min:0,max:65_535}, fieldName: 'port' } as const;
const labels={basics:'Basics',identity:'Identity',network:'Network'};
describe('GB28181 edit interaction schema', () => {
  it('keeps the primary channel editing fields, preserves validation and permits identity copying', () => {
    const s=groupDeviceEditFields([identity,channelId,name,status],labels);
    const groups=s.filter(x=>x.type==='group');
    expect(groups.map(x=>x.name)).toEqual(['basics','identity']);
    expect(groups[0]?.children).toEqual([{...name,componentProps:{autofocus:true}},status]);
    expect(groups[1]?.children.map(x=>x.componentProps)).toEqual([{readonly:true},{readonly:true}]);
    expect(groups.every(x=>x.collapsible===false)).toBe(true);
  });
  it('preserves untouched advanced rules, hidden record identity and any future fields', () => {
    const fields = [hiddenId, identity, name, port, status, {component:'Input',fieldName:'future'}] as VbenFormSchema[];
    const [id,basic,ident,advanced,extra]=groupDeviceEditFields(fields,labels);
    expect(id).toBe(fields[0]);
    expect(basic?.type).toBe('group');
    expect(ident?.type).toBe('group');
    expect(advanced).toMatchObject({ defaultCollapsed:true,children:[port],name:'network' });
    expect(extra).toBe(fields[5]);
  });
});
