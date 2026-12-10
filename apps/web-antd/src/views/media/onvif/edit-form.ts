export interface OnvifEditForm {
  address: string;
  name: string;
  node: string;
}

export function onvifFieldIsMissing(
  form: OnvifEditForm,
  field: keyof OnvifEditForm,
) {
  return field === 'node' ? !form.node : !form[field].trim();
}

export function missingOnvifEditField(form: OnvifEditForm) {
  return (['name', 'address', 'node'] as const).find((field) =>
    onvifFieldIsMissing(form, field),
  );
}
