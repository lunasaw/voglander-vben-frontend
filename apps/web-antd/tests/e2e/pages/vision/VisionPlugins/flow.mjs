import { controls } from '../helper.mjs';
import { design } from '../plugin-design.mjs';
import { operate } from '../plugin-runtime.mjs';

export async function run(ctx) {
  const { page, scenario, expect, calls, step, width } = ctx;
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const select = async (name) => {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
  };
  const waitFor = async (id, count = 1) => {
    await expect
      .poll(() => calls.filter((c) => c.id === id).length)
      .toBe(count);
    return calls.findLast((c) => c.id === id);
  };
  const check = async (index, fn) =>
    step(scenario.steps[index], async () => {
      if (!index) {
        await expect(tab('任务设计器')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await expect(page.getByText('新建任务', { exact: true })).toBeVisible();
        await waitFor(scenario.responses[0]);
        expect(calls.map((c) => c.id)).toEqual([scenario.responses[0]]);
      }
      await fn();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      if (index === scenario.steps.length - 1) {
        expect(calls.map((c) => c.id)).toEqual(scenario.responses);
        for (const call of calls) {
          if (call.method === 'GET') expect(call.body).toBeUndefined();
          if (!/^flow(List|Detail)/.test(call.id))
            expect(call.query).toEqual({});
        }
      }
    });
  const center = async (target) => {
    await target.evaluate((el) =>
      el.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'instant',
      }),
    );
    await expect(target).toBeInViewport({ ratio: 1 });
  };
  const flow = {
    center,
    ...ctx,
    ...controls(ctx),
    check,
    waitFor,
    select,
    tab,
    narrow: width === 390,
    at: (id) => page.getByTestId(`flow-${id}`),
  };
  if (
    /^flow(Capture|Metric|Contrast|Python|Validate|Recover)$/.test(scenario.id)
  )
    return design(flow);
  if (scenario.id.startsWith('flow')) return operate(flow);
  return registryCase(flow);
}

async function registryCase(ctx) {
  const { page, expect, step, capture, select, waitFor } = ctx;
  await waitFor('flowCatalog');
  await select('插件版本');
  const { button, visible, writes, id } = controls(ctx);
  const registry = page.getByTestId('python-plugin-registry');
  const refresh = button('刷新插件');
  const row = registry.getByRole('listitem').filter({ hasText: 'demo-zone' });
  const inspect = () => row.getByText('查看版本').click();
  const revoke = button('撤销发布');
  async function confirm() {
    await revoke.click();
    await visible('撤销此版本的发布？');
    await button(/确\s*认/).click();
  }
  if (id === 'disabled')
    return step('管理关闭，独立停用演练插件', async () => {
      await visible('Python 插件管理未开启');
      await expect(registry.getByRole('list')).toHaveCount(0);
      await select('固定演练');
      await waitFor('off', 2);
      const toggle = page.getByRole('switch', { name: '启用分析插件' });
      await expect(toggle).toBeChecked();
      await toggle.click();
      await visible('未启用');
      await expect(toggle).not.toBeChecked();
      writes('toggle');
      await capture('disabled', page.locator('.ant-descriptions'));
    });
  if (id === 'forbidden')
    return step('403 不展示清单，刷新恢复空态', async () => {
      await visible('仅站点管理员可管理 Python 插件');
      await expect(button('导入 ZIP')).toHaveCount(0);
      await capture('forbidden', registry.locator('.ant-alert-info'));
      await refresh.click();
      await visible('尚无已登记版本。');
      await expect(button('导入 ZIP')).toBeDisabled();
      writes();
      await capture('empty', registry.locator('.ant-card-body'));
    });
  await step('展开已发布版本并核对制品', async () => {
    await expect(row).toContainText('已发布');
    await visible('demo-line');
    await expect(button('导入 ZIP')).toBeDisabled();
    await inspect();
    await visible('区域检测');
    await expect(row.locator('code')).toHaveText([
      'a'.repeat(64),
      'b'.repeat(64),
    ]);
    if (id === 'revoke') {
      await capture('detail', row.locator('.version-detail'));
      await revoke.click();
      await button(/取\s*消/).click();
      await expect(page.getByText('撤销此版本的发布？')).toBeHidden();
      writes();
    }
  });
  if (id === 'reject')
    await step('拒绝后保留已发布状态，刷新解锁', async () => {
      await confirm();
      await visible('当前账号没有此操作权限，操作未完成。');
      await expect(row).toContainText('已发布');
      await expect(revoke).toBeDisabled();
      writes('reject');
      await capture('denied', registry.locator('.ant-alert-warning'));
      await refresh.click();
      await inspect();
      await expect(revoke).toBeEnabled();
    });
  await step('撤销后刷新核对服务端状态', async () => {
    await confirm();
    await visible('服务端状态：已撤销。');
    await refresh.click();
    await expect(row).toContainText('已撤销');
    await expect(row.locator('section')).toHaveCount(0);
    await expect(revoke).toHaveCount(0);
    writes(...(id === 'reject' ? ['reject', 'revoke'] : ['revoke']));
    await capture('revoked', registry.locator('.plugin-list'));
  });
  return undefined;
}
