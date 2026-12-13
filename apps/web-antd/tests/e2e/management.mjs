// Targeted browser checks for the management and login API contracts.
// All HTTP responses come from the same frozen Apifox snapshot.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { bindPage, loadApifox } from './apifox.mjs';
import { renderingInfo } from './page-browser.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { digest, inspectPages, schedule, viewports } from './page-suite.mjs';
import { accessCases } from './pages/access.mjs';
import { button, credentials, loginPage } from './pages/public/helper.mjs';
import { launchOptions, runCase } from './pages/runtime.mjs';
import { controls } from './pages/settings/helper.mjs';
import { run as createDepartment } from './pages/settings/SystemDept/flow.mjs';

process.umask(0o077);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const reports = join(root, '.page-reports');
const source = currentSource(root);
const snapshot = loadApifox();
const suite = inspectPages(join(root, 'apps/web-antd'), accessCases, {
  readImages: false,
});
const jobs = [];

function scene(pageId, original) {
  const p = suite.pages.find(({ route }) => route.id === pageId);
  const scenario = p.cases.find(({ id }) => id === original);
  const { contract, globalResponses } = bindPage(
    snapshot,
    pageId,
    scenario,
    p.contract,
  );
  function use(key, base, overrides = {}) {
    const { method, path } = base;
    return {
      ...base,
      ...snapshot.response(key, method, path.slice(4)),
      ...overrides,
    };
  }
  function add(
    id,
    responses,
    snapshots,
    check,
    sequence = Object.keys(responses),
  ) {
    const base = {
      ...scenario,
      id,
      responses: sequence,
      snapshots,
      steps: [id],
    };
    const run = async (ctx) => {
      await ctx.step(id, async () => {
        await check(ctx);
        ctx.expect(ctx.calls.map((c) => c.id)).toEqual(sequence);
      });
    };
    jobs.push({
      label: `${pageId}-${id}`,
      route: p.route,
      scenario: base,
      contract: { responses },
      globalResponses,
      run,
    });
  }
  return {
    route: p.route,
    scenario,
    contract,
    globalResponses,
    use,
    add,
    items: contract.responses,
  };
}

function loginChecks() {
  const { use, add, items } = scene('Login', 'retry');
  for (const [id, code, notice] of [
    ['unknown', 600_101, '用户名或密码错误，请重新输入。'],
    ['invalid', 600_102, '用户名或密码错误，请重新输入。'],
    ['disabled', 600_103, '此账号已停用，请联系管理员。'],
    ['unavailable', 503, '内部服务器错误，请稍后再试。'],
  ]) {
    const key =
      id === 'unavailable' ? 'fix302:Login:unavailable' : `pair:login:${id}`;
    const reject = use(key, items.rejected);
    assert.equal(reject.body.code, code);
    assert.equal(reject.status, code === 503 ? 503 : 200);
    if (code !== 503) {
      const mock = snapshot.mocks.find((m) => m.id === snapshot.bindings[key]);
      reject.exactRequest = Object.fromEntries(
        mock.conditions
          .filter((c) => c.location === 'body' && c.enable)
          .map((c) => [c.name, c.value]),
      );
      assert.deepEqual(
        Object.keys(reject.exactRequest).toSorted((a, b) => a.localeCompare(b)),
        ['password', 'username'],
      );
    }
    add(
      id,
      { reject, accepted: items.accepted },
      ['rejected', 'welcome'],
      async (ctx) => {
        const { page, expect, capture } = ctx;
        await loginPage(ctx);
        const reads = [];
        page.on('request', (r) => {
          const { pathname } = new URL(r.url());
          if (pathname.startsWith('/api/') && pathname !== '/api/auth/login')
            reads.push(pathname);
        });
        const account = page.getByPlaceholder('请输入用户名');
        const password = page.getByPlaceholder('密码', { exact: true });
        await account.fill(reject.exactRequest.username);
        await password.fill(reject.exactRequest.password);
        await expect(password).toHaveAttribute('type', 'password');
        await button(page, 'login').click();
        const message = page.locator('.ant-message-error');
        await expect(message).toHaveCount(1);
        await expect(message).toHaveText(notice);
        const text = await message.innerText();
        ctx.measure('contract-message-visible', text.includes(reject.body.msg));
        await expect(account).toHaveValue(reject.exactRequest.username);
        await expect(button(page, 'login')).toBeEnabled();
        await loginPage(ctx);
        await capture('rejected', message);
        expect(reads).toEqual([]);
        await credentials(ctx);
        expect(reads.toSorted((a, b) => a.localeCompare(b))).toEqual([
          '/api/auth/codes',
          '/api/system/menu/permissions',
          '/api/user/info',
        ]);
      },
    );
  }
}

function roles() {
  const { add, use, items } = scene('SystemRole', 'rename');
  const list = use('pair:role:list', items.unassigned);
  const fail = use('pair:role:menuError', items.menus, { hold: true });
  const menus = use('pair:role:menus', items.menus);
  const renamed = use('pair:role:renamed', items.renamed);
  const changed = use('pair:role:updated', {
    path: items.rename.path,
    method: items.rename.method,
  });
  const selected = (dialog) =>
    dialog
      .getByRole('treeitem')
      .filter({ hasText: '设备查询' })
      .getByRole('checkbox');
  for (const id of ['create', 'edit']) {
    const edit = id === 'edit';
    add(
      id,
      edit ? { list, fail, menus, changed, renamed } : { list, fail, menus },
      ['error', 'recovered'],
      async (ctx) => {
        const { page, expect, capture } = ctx;
        const { button, action, dialog, writes, confirm, rows, ready } =
          controls(ctx);
        await ready();
        await (edit ? action(/修\s*改/) : button(page, /新增角色/)).click();
        const save = button(dialog, /确\s*(认|定)/);
        await expect.poll(() => ctx.calls.length).toBe(2);
        await expect(save).toBeDisabled();
        await ctx.release('fail');
        const alert = dialog
          .getByRole('alert')
          .filter({ hasText: '菜单暂不可用' });
        await expect(alert).toHaveCount(1);
        await expect(page.locator('.ant-message-error')).toHaveCount(0);
        await expect(save).toBeDisabled();
        const name = dialog.getByRole('textbox', { name: '角色名称' });
        const target = renamed.body.data.items[0];
        await name.fill(target.name);
        await name.press('Enter');
        await capture('error', dialog);
        expect(writes()).toEqual([]);
        await button(dialog, '重新加载').click();
        await expect(save).toBeEnabled();
        await expect(alert).toHaveCount(0);
        await expect(name).toHaveValue(target.name);
        await expect(selected(dialog)).toBeChecked({ checked: edit });
        await capture('recovered', dialog);
        if (edit) {
          await confirm();
          await expect(dialog).toBeHidden();
          await expect(rows.first()).toContainText(target.name);
          expect(
            ctx.calls.find((c) => c.id === 'changed').body.permissions,
          ).toEqual(target.permissions);
        }
      },
    );
  }
  add('switch', { list, fail, menus }, ['reopened'], async (ctx) => {
    const { page, expect, capture } = ctx;
    const { button, action, dialog, ready } = controls(ctx);
    await ready();
    await action(/修\s*改/).click();
    await expect.poll(() => ctx.calls.length).toBe(2);
    await button(dialog, /取\s*消/).click();
    await expect(dialog).toBeHidden();
    await button(page, /新增角色/).click();
    await expect(selected(dialog)).not.toBeChecked();
    const late = page.waitForResponse((r) => r.status() === 503);
    await ctx.release('fail');
    const response = await late;
    await response.finished();
    await capture('reopened', dialog);
    await expect(page.locator('.ant-message-error')).toHaveCount(0);
    await expect(dialog.getByText(/菜单暂不可用/)).toHaveCount(0);
    await expect(button(dialog, /确\s*(认|定)/)).toBeEnabled();
    await expect(selected(dialog)).not.toBeChecked();
  });
  add(
    'empty-menu',
    { list, menus: use('pair:align:17900163', items.menus) },
    ['empty'],
    async (ctx) => {
      const { action, dialog, button, ready } = controls(ctx);
      await ready();
      await action(/修\s*改/).click();
      await ctx.expect(button(dialog, /确\s*(认|定)/)).toBeEnabled();
      await ctx.expect(dialog.getByRole('treeitem')).toHaveCount(0);
      await ctx.capture('empty', dialog);
    },
  );
}

function department() {
  for (const id of ['create', 'append']) {
    const { route, scenario, contract, globalResponses, items, use } = scene(
      'SystemDept',
      id,
    );
    for (const [field, key] of [
      ['list', 17_900_157],
      ['save', 17_900_161],
      ['updated', 17_900_160],
    ])
      items[field] = use(`pair:align:${key}`, items[field]);
    jobs.push({
      label: `SystemDept-${id}`,
      route,
      scenario,
      contract,
      globalResponses,
      run: createDepartment,
    });
  }
  const { add, use, items } = scene('SystemDept', 'create');
  const list = use('pair:align:17900157', items.list);
  add(
    'scroll',
    { list },
    ['start', 'middle', 'end', 'confirm-delete'],
    async (ctx) => {
      const { expect, capture, measure, width } = ctx;
      const { grid, rows, ready, expand } = controls(ctx);
      await ready();
      await expand('平台组');
      const body = grid
        .locator('.vxe-table--main-wrapper .vxe-table--body-inner-wrapper')
        .first();
      const visible = new Set();
      for (const [name, fraction] of [
        ['start', 0],
        ['middle', 0.5],
        ['end', 1],
      ]) {
        await body.evaluate((el, f) => {
          el.scrollLeft = Math.floor((el.scrollWidth - el.clientWidth) * f);
        }, fraction);
        await capture(name, grid);
        const state = await rows.first().evaluate((row) => {
          const wrapper = row.closest('.vxe-table--body-inner-wrapper');
          const hit = [...row.cells].map((cell) => {
            const r = cell.getBoundingClientRect();
            return cell.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          });
          const table = row.closest('.vxe-table');
          const left = table
            .querySelector('.vxe-table--fixed-left-wrapper')
            ?.getBoundingClientRect();
          const right = table
            .querySelector('.vxe-table--fixed-right-wrapper')
            ?.getBoundingClientRect();
          return {
            hit,
            width: wrapper.clientWidth,
            scroll: wrapper.scrollLeft,
            overlap: left && right ? left.right - right.left : 0,
          };
        });
        measure(`${name}-scroll`, state.scroll);
        measure(`${name}-width`, state.width);
        measure(`${name}-overlap`, state.overlap);
        expect(state.overlap).toBeLessThanOrEqual(0);
        state.hit.forEach((hit, i) => {
          measure(`${name}-hit-${i}`, hit);
          if (hit) visible.add(i);
        });
        if (width === 390 && fraction > 0)
          expect(state.scroll).toBeGreaterThan(0);
      }
      for (const i of [0, 1, 2, 3, 4]) expect(visible.has(i)).toBe(true);
      const child = rows.nth(1);
      await expect(
        rows.first().getByRole('button', { name: /删\s*除/ }),
      ).toBeDisabled();
      await child.getByRole('button', { name: /删\s*除/ }).click();
      const popup = ctx.page.locator('.ant-popconfirm:visible');
      await expect(popup).toContainText('平台组');
      await capture('confirm-delete', popup);
      await popup.getByRole('button', { name: /取\s*消/ }).click();
      await expect(popup).toBeHidden();
      await expect(rows).toHaveCount(3);
    },
  );
  for (const [id, parentId] of [
    ['unchanged', '10'],
    ['moved', '20'],
    ['root', '0'],
  ]) {
    const write = use(`fix296:SystemDept:${id}`, {
      method: 'PUT',
      path: '/api/system/dept/11',
    });
    const updated =
      id === 'unchanged'
        ? list
        : use(`fix296:SystemDept:${id}List`, items.list);
    add(
      id,
      { list, write, updated },
      ['edit', 'updated'],
      async (ctx) => {
        const { page, expect, capture } = ctx;
        const { grid, rows, ready, dialog, expand, confirm } = controls(ctx);
        await ready();
        await expand('平台组');
        await grid
          .getByRole('button', { name: /修\s*改/ })
          .nth(1)
          .click();
        await expect(
          dialog.getByRole('textbox', { name: '部门名称' }),
        ).toHaveValue('平台组');
        const selection = dialog.locator('.ant-select-selection-item');
        await expect(selection).toHaveText('研发中心');
        if (id === 'moved') {
          await dialog.locator('.ant-select-selector').click();
          await page
            .locator('.ant-select-dropdown:visible')
            .getByText('运营中心', { exact: true })
            .click();
          await expect(selection).toHaveText('运营中心');
        }
        if (id === 'root') {
          await dialog.locator('.ant-select').hover();
          await dialog.locator('.ant-select-clear').click();
          await expect(selection).toHaveCount(0);
        }
        await capture('edit', dialog);
        await confirm();
        await expect(dialog).toBeHidden();
        await expect.poll(() => ctx.calls.at(-1)?.id).toBe('updated');
        const { body } = ctx.calls.find((c) => c.id === 'write');
        expect(body.name).toBe('平台组');
        expect(body.status).toBe(1);
        expect(body.parentId).toBe(parentId);
        expect(Object.hasOwn(body, 'pid')).toBe(false);
        if (id !== 'root') await expand('平台组');
        const child = rows.filter({ hasText: '平台组' });
        await expect(child).toHaveCount(1);
        await expect(child).toHaveClass(
          id === 'root' ? /row--level-0/ : /row--level-1/,
        );
        if (id !== 'root') {
          const index = id === 'unchanged' ? 0 : 1;
          await expect(rows.nth(index)).toContainText(
            id === 'unchanged' ? '研发中心' : '运营中心',
          );
          await expect(rows.nth(index + 1)).toContainText('平台组');
        }
        await capture('updated', grid);
      },
      ['list', 'list', 'write', 'updated'],
    );
  }
}

function paging(pageId, key, search, legacy) {
  const media = pageId === 'MediaNode';
  const { use, items, add } = scene(pageId, media ? 'page' : 'paging');
  const source = media ? items.first : items.many;
  const page = (id, base = source, filter = '') => {
    const r = use(`fix297:${pageId}:${id}`, base);
    r.query = { ...base.query };
    if (filter) r.query[key] = filter;
    if (!media) r.query.pageNum = id === 'last' ? '2' : '1';
    return r;
  };
  const first = page('first');
  const last = page('last', items.second);
  const single = page('single', source, search);
  const empty = page('empty', source, 'missing297');
  const existing = use(`pair:align:${legacy}`, source);
  add('unknown-total', { existing }, ['unknown'], async (ctx) => {
    const { ready, rows } = controls(ctx);
    await ready();
    ctx.expect(Object.hasOwn(existing.body.data, 'total')).toBe(false);
    await ctx.expect(rows).toHaveCount(existing.body.data.items.length);
    await ctx.expect(ctx.page.locator('.vxe-pager--total')).toBeHidden();
    await ctx
      .expect(
        ctx.page.locator('.vxe-pager--next-btn:visible:not(.is--disabled)'),
      )
      .toHaveCount(0);
    await ctx.capture('unknown');
  });
  const sequence = ['first', 'last', 'first', 'single', 'empty', 'first'];
  add(
    'paging',
    { first, last, single, empty },
    ['first', 'last', 'single', 'empty', 'restored'],
    async (ctx) => {
      const { page, expect, width, capture } = ctx;
      const { rows, button, ready } = controls(ctx);
      const next = page.locator('.vxe-pager--next-btn');
      const previous = page.locator('.vxe-pager--prev-btn');
      const keyInput = media
        ? page.getByPlaceholder('请输入节点ID', { exact: true })
        : page
            .getByRole('textbox', {
              name: pageId === 'SystemRole' ? '角色名称' : '用户名',
            })
            .first();
      const verify = async (id, count, total) => {
        await expect.poll(() => ctx.calls.at(-1)?.id).toBe(id);
        const data = ctx.readFixture(id);
        expect(data.total).toBe(total);
        expect(data.items.length).toBe(count);
        await expect(rows).toHaveCount(count);
        if (count) {
          await expect(rows.first()).toContainText(data.items[0][key]);
          await expect(rows.last()).toContainText(data.items.at(-1)[key]);
        } else
          await expect(
            page.locator('.vxe-table--empty-content:visible').first(),
          ).toHaveText('暂无数据');
        if (width === 1440)
          await expect(page.locator('.vxe-pager--total')).toHaveText(
            `共 ${total} 条记录`,
          );
        const nextState = id === 'first' ? expect(next).not : expect(next);
        await nextState.toHaveClass(/is--disabled/);
        const request = ctx.calls.at(-1);
        const filters = { empty: 'missing297', single: search };
        expect(request.query[key] ?? '').toBe(filters[id] ?? '');
        const pageNum = id === 'last' ? '2' : '1';
        if (media) expect(request.path.endsWith(`/${pageNum}/20`)).toBe(true);
        else {
          expect(request.query.pageNum).toBe(pageNum);
          expect(request.query.pageSize).toBe('20');
        }
        if (pageId === 'SystemRole')
          expect(request.query.page).toBe(request.query.pageNum);
      };
      await ready();
      await verify('first', 20, 21);
      await capture('first');
      await next.click();
      await verify('last', 1, 21);
      await capture('last');
      await previous.click();
      await verify('first', 20, 21);
      await keyInput.fill(search);
      await verify('single', 1, 1);
      await capture('single');
      await keyInput.fill('missing297');
      await verify('empty', 0, 0);
      await capture('empty');
      await button(page, /重\s*置/).click();
      await verify('first', 20, 21);
      await expect(keyInput).toHaveValue('');
      await capture('restored');
    },
    sequence,
  );
}

loginChecks();
roles();
department();
paging('SystemRole', 'name', '夜班专员', 17_900_169);
paging('SystemUser', 'username', 'gamma', 17_900_179);
paging('MediaNode', 'serverId', 'node-B', 17_899_989);

const { dist, ...build } = prepareBuild(root, reports, source);
const dir = mkdtempSync(join(reports, 'management-'));
process.stdout.write(`Report: ${dir}\n`);
const browser = await chromium.launch(launchOptions);
try {
  const report = {
    ...source,
    build,
    apifox: snapshot.source,
    rendering: renderingInfo(browser, launchOptions, suite.shared),
    results: [],
  };
  const tests = jobs.flatMap((job) =>
    viewports.map((view) => ({ ...job, ...view })),
  );
  assert.equal(tests.length, 40);
  await schedule(
    tests,
    2,
    () => browser.isConnected(),
    async (job, i) => {
      const {
        label,
        width,
        height,
        run,
        route,
        scenario,
        contract,
        globalResponses,
      } = job;
      const images = [];
      const row = { label, width, height, images };
      try {
        const result = await runCase({
          browser,
          expect,
          shared: suite.shared,
          dist,
          run,
          width,
          height,
          route,
          scenario,
          contract,
          globalResponses,
          onViewport({ name, buffer }) {
            const file = `${label}-${name}-${width}.png`;
            writeFileSync(join(dir, file), buffer, { flag: 'wx' });
            images.push({ name, file, sha256: digest(buffer) });
          },
          onCapture() {},
        });
        Object.assign(row, result);
      } catch (error) {
        process.exitCode = 1;
        Object.assign(row, error.result, { status: 'failed' });
        console.error(label, width, error.result?.errors ?? error.name);
      }
      report.results[i] = row;
      process.stdout.write(`${label} ${width} ${row.status}\n`);
      writeFileSync(join(dir, 'run.json'), JSON.stringify(report, null, 2));
    },
  );
  assert.deepEqual(currentSource(root), source);
  assert.equal(distHash(dist), build.distSha256);
  assert.equal(
    report.results.filter((r) => r?.status === 'passed').length,
    tests.length,
  );
} finally {
  await browser.close();
}
