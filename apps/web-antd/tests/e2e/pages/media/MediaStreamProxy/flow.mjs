import { proxy } from '../proxy.mjs';
export async function run(ctx) {
  await proxy(ctx, false);
}
