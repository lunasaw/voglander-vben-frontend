import { run as runExtra } from '../region-and-lab.mjs';
// Measure actual painted text covered by the preferences button, not just panel bounds.
function obscured(container) {
  const button = document
    .elementFromPoint(innerWidth - 8, innerHeight / 2)
    ?.closest('button[title="偏好设置"]');
  if (!button) return [];
  const box = button.getBoundingClientRect();
  const hits = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const range = document.createRange();
    for (let i = 0; i < node.length; i++) {
      if (!node.data[i].trim()) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      const x = Math.max(box.left, r.left);
      const y = Math.max(box.top, r.top);
      const w = Math.min(box.right, r.right) - x;
      const h = Math.min(box.bottom, r.bottom) - y;
      if (
        w >= 1 &&
        h >= 1 &&
        button.contains(document.elementFromPoint(x + w / 2, y + h / 2))
      ) {
        hits.push({
          tag: node.parentElement.tagName,
          letter: node.data[i],
          w,
          h,
        });
      }
    }
  }
  return hits;
}

// Keep the synthetic value inside this browser closure. Return only booleans,
// including for short-lived DOM changes between remount and the late response.
function watchSipPassword(secret) {
  const contains = (text) => Boolean(text?.includes(secret));
  const present = () =>
    contains(document.body.textContent) ||
    contains(document.body.innerHTML) ||
    [...document.querySelectorAll('input, textarea')].some((el) =>
      contains(el.value),
    );
  let leaked = false;
  const observer = new MutationObserver((changes) => {
    leaked ||=
      changes.some(
        (change) =>
          contains(change.oldValue) ||
          [...change.addedNodes, ...change.removedNodes].some((node) =>
            contains(node.textContent),
          ),
      ) || present();
  });
  return {
    shown() {
      const field = document.querySelector(
        '[data-testid="current-sip-password"]',
      );
      return Boolean(
        secret && field?.checkVisibility() && field.innerText.trim() === secret,
      );
    },
    watch() {
      observer.observe(document.body, {
        attributes: true,
        attributeOldValue: true,
        characterData: true,
        characterDataOldValue: true,
        childList: true,
        subtree: true,
      });
    },
    stop() {
      observer.disconnect();
    },
    safe() {
      return Boolean(secret) && !leaked && !present();
    },
  };
}

async function runPage({
  page,
  expect,
  step,
  scenario,
  capture,
  calls,
  width,
  measure: record,
  release,
  readFixture,
}) {
  const id = scenario.id;
  const byId = (name) => page.getByTestId(name);
  const button = (scope, name) => scope.getByRole('button', { name });
  const dialog = page.getByRole('dialog');
  const edit = byId('sip-edit');
  const output = byId('current-sip-password');
  const writes = () => calls.filter((c) => c.method === 'PUT').map((c) => c.id);
  const select = async (key) => {
    const tab = byId(`settings-tab-${key}`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.settings-group:visible')).toHaveCount(1);
    const group = page.locator(`#settings-${key}`);
    await expect(group).toBeVisible();
    return group;
  };
  await step('从业务设置进入地图与路线，两个面板待配置', async () => {
    await expect(page.locator('#settings-map .ant-tag')).toHaveText([
      '待配置',
      '待配置',
    ]);
    await expect(page.locator('#amap-route-edit')).toBeEnabled();
    await expect(page.locator('.ant-message-notice').first()).toBeHidden();
  });

  if (scenario.resolvedDefect) {
    await step(scenario.resolvedDefect.subject, async () => {
      if (id === 'sip-toolbar') {
        const sip = await select('sip');
        const logout = page
          .locator('header button:has(svg.lucide-log-out):visible')
          .last();
        async function measure(name) {
          await expect(logout).toBeVisible();
          await capture(name);
          const icon = await logout.locator('svg').boundingBox();
          expect(icon.width).toBeGreaterThan(0);
          expect(icon.x).toBeLessThan(width);
          expect(icon.y).toBeLessThan(50);
          record?.(`${name}-icon-right`, icon.x + icon.width);
          return icon.x + icon.width;
        }
        await expect(sip).toContainText(
          '无法读取 SIP 配置，请检查服务状态后重试。',
        );
        await expect(edit).toHaveCount(0);
        const missing = await measure('missing');
        await button(sip, '重新读取').click();
        await expect(output).toHaveText('未配置');
        await expect(edit).toBeEnabled();
        await expect(sip.locator('.ant-tag')).toHaveText('已生效');
        const restored = await measure('default');
        expect(restored > width).toBe(missing > width);
        expect(restored <= width).toBe(true);
      } else if (id === 'sip-header') {
        for (const [key, name] of [
          ['onvif', 'network'],
          ['plugins', 'plugins'],
        ]) {
          const ref = await select(key);
          await expect(ref.locator('header:has(h3) .ant-tag')).toBeVisible();
          await capture(name, ref);
        }
        const sip = await select('sip');
        await expect(output).toHaveText('••••••••');
        await expect(edit).toBeEnabled();
        await expect(sip.locator('dt')).toHaveCount(5);
        const tag = sip.locator('.ant-tag');
        await expect(tag).toHaveText('已保存，重启服务后生效');
        const rect = await tag.boundingBox();
        expect(rect.width).toBeGreaterThan(0);
        const titles = await sip.locator('h3').count();
        record?.('sip-title-count', titles);
        record?.('status-top', rect.y);
        const tagSelector = titles
          ? 'header:has(h3) .ant-tag'
          : 'div[role=status] > .ant-tag';
        await expect(sip.locator(tagSelector)).toBeVisible();
        await capture('sip', sip);
        expect(titles > 0).toBe(true);
      } else {
        const map = id === 'map-overlay';
        const group = await select(map ? 'map' : 'onvif');
        await expect(group.locator('.ant-tag').first()).toHaveText(
          map ? '待配置' : '部署默认值',
        );
        await page.evaluate(() => document.fonts.ready);
        await capture(map ? 'map' : 'network');
        const hits = await group.evaluate(obscured);
        record?.('obscured-characters', hits.length);
        for (const [index, hit] of hits.entries()) {
          record?.(`overlap-width-${index}`, hit.w);
          record?.(`overlap-height-${index}`, hit.h);
        }
        if (hits.length > 0)
          expect(hits.map((h) => h.tag + h.letter)).toEqual(
            map ? ['SPAN置'] : ['SPAN值', 'P取'],
          );
        if (!map) {
          await group.getByRole('switch').check();
          await group
            .locator('textarea')
            .fill('192.168.10.0/24，192.168.11.0/24');
          await group.locator('button[type=submit]').click();
          await expect(group.locator('.ant-tag')).toHaveText('业务设置已保存');
          await expect(group.getByRole('status')).toHaveText(
            'ONVIF 网络配置已保存。',
          );
          await capture('saved-overview');
          if (record) {
            const overlays = await group.evaluate(obscured);
            record('saved-overlay-count', overlays.length);
          }
        }
        expect(hits.length === 0).toBe(true);
      }
    });
    return;
  }

  if (id.startsWith('sip-')) {
    const sip = await select('sip');
    const refresh = button(sip, '重新读取');
    const reveal = byId('sip-password-reveal');
    if (id === 'sip-mask-switch' || id === 'sip-mask-late') {
      const late = id === 'sip-mask-late';
      const read = late ? 'sipRevealHeld' : 'reveal';
      const reads = () =>
        calls
          .filter((call) => call.path.endsWith('/password'))
          .map((call) => call.id);
      const masked = async () => {
        await expect(reveal).toBeEnabled();
        await expect(reveal).toHaveText('显示口令');
        await expect(edit).toBeEnabled();
        // Never give the matcher an output value, even on failure.
        await expect
          .poll(() =>
            output.evaluate((field) => field.innerText.trim() === '••••••••'),
          )
          .toBe(true);
      };
      let guard;
      const safe = async () => {
        expect(await guard.evaluate((state) => state.safe())).toBe(true);
        expect(reads()).toEqual([read]);
        expect(calls.every((call) => call.method === 'GET')).toBe(true);
      };
      await step(scenario.steps[1], async () => {
        await masked();
        expect(reads()).toEqual([]);
        await reveal.click();
        await expect.poll(reads).toEqual([read]);
        guard = await page.evaluateHandle(
          watchSipPassword,
          readFixture(read).password,
        );
        if (late) {
          await expect(reveal).toBeDisabled();
          await expect(edit).toBeDisabled();
          await safe();
        } else {
          await expect(reveal).toHaveText('隐藏口令');
          await expect
            .poll(() => guard.evaluate((state) => state.shown()))
            .toBe(true);
        }
      });
      await step(scenario.steps[2], async () => {
        const other = await select('onvif');
        expect(await output.count()).toBe(0);
        expect(await reveal.count()).toBe(0);
        await guard.evaluate((state) => state.watch());
        await safe();
        await expect(other.locator('header:has(h3) .ant-tag')).toBeVisible();
        expect(calls.filter((call) => call.id === 'configured')).toHaveLength(
          1,
        );
      });
      await step(scenario.steps[3], async () => {
        await select('sip');
        await masked();
        await safe();
        expect(calls.filter((call) => call.id === 'configured')).toHaveLength(
          2,
        );
        if (late) {
          const response = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname ===
                '/api/business-settings/gb28181-sip/password' &&
              res.request().method() === 'GET',
          );
          await release(read);
          const old = await response;
          expect(old.ok()).toBe(true);
          expect(Boolean(await old.finished())).toBe(false);
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => done()),
                ),
              ),
          );
        }
        await masked();
        const row = sip.locator('dl > div').filter({ has: output });
        await row.scrollIntoViewIfNeeded();
        await expect(output).toBeInViewport({ ratio: 1 });
        await expect(reveal).toBeInViewport({ ratio: 1 });
        await safe();
        await capture('masked', row);
        await safe();
        record('sip-password-reads', reads().length);
        record(
          'sip-password-absent',
          await guard.evaluate((state) => state.safe()),
        );
        await guard.evaluate((state) => state.stop());
        await guard.dispose();
      });
      return;
    }
    if (id === 'sip-permission') {
      await step('拒绝访问时隐藏敏感操作，授权恢复后按需显隐', async () => {
        await expect(sip).toContainText('仅站点管理员可管理 SIP 配置。');
        await expect(edit).toHaveCount(0);
        await expect(reveal).toHaveCount(0);
        await capture('denied', sip);
        await refresh.click();
        await expect(output).toHaveText('••••••••');
        await reveal.click();
        await expect(sip).toContainText('无法读取已保存的 SIP 口令，请重试。');
        await expect(output).toHaveText('••••••••');
        await reveal.click();
        await expect
          .poll(async () => {
            const text = await output.innerText();
            return text.trim() === 'fixture-reveal-only';
          })
          .toBe(true);
        await reveal.click();
        await expect(output).toHaveText('••••••••');
        expect(
          calls.filter((c) => c.path.endsWith('/password')).map((c) => c.id),
        ).toEqual(['unreadable', 'reveal']);
      });
      return;
    }
    const host = page.locator('#sip-serverHost');
    const device = page.locator('#sip-deviceId');
    const save = button(dialog, '保存 SIP 配置');
    async function open() {
      await edit.click();
      await expect(host).toHaveValue('sip-one.example.invalid');
      await expect(page.locator('#sip-password')).toHaveValue('');
      await expect(device).toHaveValue('34020000001320000888');
    }
    await step('口令默认遮挡，编辑回填非敏感值', async () => {
      await expect(output).toHaveText('••••••••');
      await open();
    });
    if (id === 'sip-dismiss') {
      await step('关闭后焦点回到编辑入口，重开丢弃草稿', async () => {
        for (const method of width > 540
          ? ['escape', 'mask', 'cancel']
          : ['escape', 'cancel']) {
          await host.fill('discard.example.invalid');
          if (method === 'escape') await page.keyboard.press('Escape');
          else if (method === 'mask') await page.mouse.click(20, 350);
          else await button(dialog, /取\s*消/).click();
          await expect(host).toBeHidden();
          await expect(edit).toBeFocused();
          await open();
        }
        expect(writes()).toEqual([]);
        await capture('restored', dialog);
      });
      return;
    }
    await step('首错展开并聚焦，非法编号禁止写入', async () => {
      await capture('editor', dialog);
      await device.focus();
      await page.keyboard.press('Tab');
      const password = page.locator('#sip-password');
      await expect(password).toBeFocused();
      await expect(password).toBeInViewport({ ratio: 1 });
      await expect(save).toBeInViewport({ ratio: 1 });
      await device.fill('123');
      await save.click();
      await expect(device).toBeFocused();
      await expect(device).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#sip-error-deviceId')).toBeVisible();
      expect(writes()).toEqual([]);
      await capture('invalid', dialog);
      await device.fill('34020000001320000888');
      await host.fill('sip-two.example.invalid');
    });
    await step('提交锁定，503 后解锁并保留输入', async () => {
      await save.click();
      await expect.poll(writes).toEqual(['failure']);
      const form = dialog.locator('form');
      await expect(form).toHaveJSProperty('inert', true);
      await page.keyboard.press('Escape');
      const box = await save.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      if (width > 540) await page.mouse.click(20, 350);
      await expect(host).toBeVisible();
      expect(writes()).toEqual(['failure']);
      await release('failure');
      await expect(dialog).toContainText('保存失败，请核对配置并重试。');
      await expect(form).toHaveJSProperty('inert', false);
      await expect(host).toHaveValue('sip-two.example.invalid');
      await expect(save).toBeEnabled();
      await expect(host).toBeEditable();
      await host.click();
      await expect(host).toBeFocused();
      await expect(host).toHaveValue('sip-two.example.invalid');
      await expect(dialog).toContainText('保存失败，请核对配置并重试。');
      expect(writes()).toEqual(['failure']);
      await capture('rejected', dialog);
    });
    await step('重试后读回新主机及待生效状态', async () => {
      await save.click();
      await expect(edit).toBeFocused();
      await refresh.click();
      await expect.poll(() => calls.at(-1)?.id).toBe('pending');
      await expect(refresh).toBeEnabled();
      await expect(sip).toContainText('sip-two.example.invalid');
      await expect(sip).toContainText('已保存，重启服务后生效');
      expect(writes()).toEqual(['failure', 'retry']);
      await expect(output).toHaveText('••••••••');
      // Full pending overview is retained with the header defect. The readback
      // fields remain independently comparable while that issue is open.
      await capture('pending-status', sip.locator('.ant-tag'));
      await capture('pending-host', sip.locator('dl > div').first());
    });
  } else if (id === 'map-edit') {
    await select('map');
    for (const route of [false, true]) {
      await step(
        route ? '路线独立保存，重开不回显' : '底图校验与保存，保留安全密钥',
        async () => {
          const prefix = route ? 'amap-route' : 'amap';
          const trigger = page.locator(`#${prefix}-edit`);
          const secret = page.locator(
            route ? '#amap-route-key' : '#amap-security-code',
          );
          const web = page.locator('#amap-web-key');
          const save = button(dialog, '保存更改');
          await trigger.click();
          await expect(secret).toHaveAttribute('type', 'password');
          await expect(secret).toHaveValue('');
          if (!route) await expect(web).toHaveValue('');
          await capture(route ? 'route-default' : 'map-default', dialog);
          await save.click();
          await expect(route ? secret : web).toBeFocused();
          await expect(dialog.getByRole('alert')).toBeVisible();
          await capture(route ? 'route-editor' : 'map-editor', dialog);
          if (!route) await web.fill('fixture_map');
          await secret.fill((route ? 'b' : 'a').repeat(32));
          await save.click();
          await expect(trigger).toBeFocused();
          await expect(dialog).toBeHidden();
          await expect(
            page.locator(`[aria-labelledby="${prefix}-title"] .ant-tag`),
          ).toHaveText(route ? '已保存' : '配置已齐全');
          await trigger.click();
          await expect(secret).toHaveValue('');
          if (!route) await expect(web).toHaveValue('fixture_map');
          await capture(route ? 'route-reopen' : 'map-reopen', dialog);
          await page.keyboard.press('Escape');
          await expect(trigger).toBeFocused();
          await expect(dialog).toBeHidden();
        },
      );
    }
    expect(writes()).toEqual(['mapWrite', 'routeWrite']);
  } else if (id === 'network') {
    const group = await select('onvif');
    const input = group.locator('textarea');
    const toggle = group.getByRole('switch');
    const save = group.locator('button[type=submit]');
    await step('开启发现前校验空值及重复值', async () => {
      await expect(save).toBeDisabled();
      await toggle.check();
      await save.click();
      await expect(group).toContainText('请至少填写一个允许网段');
      await input.fill('192.168.10.0/24，192.168.10.0/24');
      await save.click();
      await expect(group).toContainText('不能重复');
      expect(writes()).toEqual([]);
    });
    await step('写入去空格的网段数组并重读', async () => {
      await input.fill('192.168.10.0/24， 192.168.11.0/24');
      await save.click();
      await expect(group.getByRole('status')).toHaveText(
        'ONVIF 网络配置已保存。',
      );
      await expect(save).toBeDisabled();
      await expect(group.locator('.ant-tag')).toHaveText('业务设置已保存');
      await capture('saved', group.locator('form'));
      await byId('onvif-reload').click();
      await expect.poll(() => calls.at(-1)?.id).toBe('networkSaved');
      await expect(input).toHaveValue('192.168.10.0/24\n192.168.11.0/24');
      await expect(toggle).toBeChecked();
      expect(writes()).toEqual(['networkWrite']);
    });
  } else if (id === 'plugins') {
    const group = await select('plugins');
    const toggle = byId('python-plugin-management-toggle');
    await step('冲突后无法继续切换，重读后仍为关闭', async () => {
      await expect(toggle).toHaveText('开启插件管理');
      await capture('off', group);
      await toggle.click();
      await expect(group).toContainText('状态已变化');
      await expect(toggle).toHaveCount(0);
      await capture('conflict', group);
      await button(group, '重新读取').click();
      await expect(toggle).toHaveText('开启插件管理');
    });
    await step('重新开启并读回确认', async () => {
      await toggle.click();
      await expect(group.getByRole('status')).toHaveText(
        'Python 插件管理已开启',
      );
      await expect(toggle).toHaveText('关闭插件管理');
      expect(writes()).toEqual(['refused', 'enable']);
      await capture('enabled', group);
    });
    const zlm = page.locator('#settings-zlm');
    const control = zlm.getByRole('switch', { name: '启用内置 ZLM' });
    const state = zlm.getByRole('status');
    await step(scenario.steps[3], async () => {
      await expect(byId('settings-tab-zlm')).toHaveText('流媒体服务');
      await select('zlm');
      await expect(zlm).toContainText('macos-arm64');
      await expect(zlm).toContainText('仅本机可用');
      await expect(control).not.toBeChecked();
      await expect(state).toHaveText('已停止');
      await control.press('ArrowLeft');
      await expect(control).not.toBeChecked();
      expect(writes()).toEqual(['refused', 'enable']);
      await control.click();
      await expect(state).toHaveText('启动中');
      await expect(control).toBeChecked();
      await expect(state).toHaveText('运行中');
      await control.press('ArrowRight');
      await expect(dialog).toBeHidden();
      await expect(control).toBeChecked();
      await capture('zlm-running', zlm);
    });
    await step(scenario.steps[4], async () => {
      await control.click();
      await expect(dialog).toContainText(
        '关闭内置 ZLM 将中断使用该节点的播放和录像。确认关闭？',
      );
      await expect(button(dialog, /取\s*消/)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(control).toBeChecked();
      expect(writes()).toEqual(['refused', 'enable', 'zlmEnable']);
      await control.click();
      await button(dialog, '确认关闭').click();
      await expect(state).toHaveText('停止中');
      await expect(state).toHaveText('已停止');
      await expect(control).not.toBeChecked();
    });
    await step(scenario.steps[5], async () => {
      await select('plugins');
      await expect(toggle).toHaveText('关闭插件管理');
      await select('zlm');
      await expect(control).toBeDisabled();
      await expect(zlm).toContainText('当前平台暂不支持内置 ZLM');
      await button(zlm, '重新读取').click();
      await expect(control).toBeChecked();
      await expect(state).toHaveText('运行失败');
      await expect(zlm).toContainText('端口已被占用');
      await button(zlm, '重试启动').click();
      await expect(state).toHaveText('运行中');
      expect(
        calls.filter((c) => c.id.startsWith('zlm')).map((c) => c.id),
      ).toEqual(scenario.responses.filter((name) => name.startsWith('zlm')));
    });
  }
}

export async function run(ctx) {
  if (ctx.scenario.id.startsWith('region-')) return runExtra(ctx);
  return runPage(ctx);
}
