import { run as diagnostics } from '../diagnostics.mjs';

export async function run(ctx) {
  await ctx.expect(ctx.page).toHaveURL(/\/startup-samples$/);
  await diagnostics(ctx);
}
