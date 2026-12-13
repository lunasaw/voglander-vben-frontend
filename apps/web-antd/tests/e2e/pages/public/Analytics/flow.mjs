import { run as diagnostics } from '../diagnostics.mjs';
import { overview } from '../helper.mjs';

export async function run(ctx) {
  const { page, scenario, step, capture, expect, calls } = ctx;
  await expect(page).toHaveURL(/\/analytics$/);
  if (scenario.id === 'overview') {
    await step(scenario.steps[0], async () => {
      await capture('overview', await overview(ctx));
      await expect(page.getByText('启动分析', { exact: true })).toHaveCount(0);
      expect(calls).toHaveLength(0);
    });
    return;
  }
  await diagnostics(ctx);
}
