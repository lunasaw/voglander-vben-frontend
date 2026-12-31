// Extra VisionPipeline recovery cases. Keep the registered page and its visual
// baselines independent of the isolated template-version evidence.
import assert from 'node:assert/strict';

import { bindPage } from './apifox.mjs';
import { pipelineControls } from './pages/vision/VisionPipeline/flow.mjs';

const admin = ['templatesAdminInitial', 'grantsInitial', 'tasksEmpty'];
const batch = ['templatesArrange', 'grantsArrange', 'tasksEmpty'];
const preview = ['channelsArrange', 'preview', 'previewSecond'];
const taskList = '/api/api/v1/vision/pipeline-tasks/organized';

function caseControls(ctx, responses) {
  const { calls, expect, scenario } = ctx;
  const controls = pipelineControls(ctx);
  const written = new Set();
  const filters = new Map();
  function call(id, index = -1) {
    const match = calls.filter((c) => c.id === id).at(index);
    expect(match, id).toBeDefined();
    return match;
  }
  function write(id, body, index) {
    const request = call(id, index);
    expect(request.method).toBe('POST');
    expect(request.body, id).toStrictEqual(body);
    written.add(request);
    return request.body;
  }
  function query(id, values, index) {
    const request = call(id, index);
    expect(request.path).toBe(taskList);
    filters.set(request, values);
  }
  let position = 0;
  async function step(action) {
    await ctx.step(scenario.steps[position++], async () => {
      await action();
      controls.received(...scenario.responses.slice(0, calls.length));
      if (position !== scenario.steps.length) return;
      controls.received(...scenario.responses);
      for (const request of calls) {
        const { id } = request;
        expect(request.query, id).toStrictEqual({
          ...responses[id].query,
          ...filters.get(request),
        });
        if (request.method === 'GET') expect(request.body).toBeUndefined();
        else expect(written.has(request), id).toBe(true);
      }
    });
  }
  return {
    ...ctx,
    ...controls,
    call,
    write,
    query,
    step,
    shot: () => ctx.capture(scenario.id),
  };
}

export function recoveryJobs(snapshot, target) {
  const { contract, route, cases } = target;
  const { globalResponses } = bindPage(
    snapshot,
    route.id,
    cases.find((c) => c.id === 'admin'),
    contract,
  );
  const jobs = [];
  const paths = new Map();
  function add(id, sequence, steps, check) {
    const responses = {};
    for (const key of new Set(sequence)) {
      // Use the page's existing concrete routes. The snapshot supplies the
      // status and body of each success and rejection by its own binding.
      const operation =
        {
          draftCanvas503: 'draftCanvasPassed',
          start403: 'start',
          templates403: 'templatesAdminInitial',
          tasksAdminAccepted: 'tasksEmpty',
          organizedOneTaggedAccepted: 'organizedEmpty',
          organized503: 'organizedEmpty',
        }[key] ?? key;
      const { method, path, query } = contract.responses[operation];
      const record = snapshot.response(
        `page:${route.id}:${key}`,
        method,
        path.slice(4),
      );
      assert.ok(record.body && !record.apifox.replayOnly, key);
      const mock = record.apifox.mockId;
      if (paths.has(mock)) assert.equal(paths.get(mock), path, key);
      paths.set(mock, path);
      responses[key] = { method, path, query, ...record };
    }
    const scenario = {
      id,
      kind: 'recovery',
      steps,
      responses: sequence,
      snapshots: [id],
    };
    jobs.push({
      scenario,
      globalResponses,
      contract: { responses },
      run: (ctx) => check(caseControls(ctx, responses)),
    });
  }
  for (const interrupted of [false, true]) {
    add(
      interrupted ? 'published-exit' : 'published-conflict',
      [
        ...admin,
        'draftsCanvasInitial',
        'detailCanvasPassed',
        'draftCanvasPassed',
        'saveCanvas409',
        'detailCanvasPublished',
        ...(interrupted ? ['draftCanvas503', 'detailCanvasPublished'] : []),
        'draftCanvasPublished',
        'templatesAdminFullV2',
        'grantsCanvasV2',
        'tasksEmpty',
      ],
      [
        interrupted
          ? '已发布画布回读中断，误关不丢稿，重新读取不补写'
          : '修改试跑通过的草稿，其他窗口抢先发布',
        '保留本地内容并锁定写入，明确放弃才读取已发布图',
      ],
      publishedConflict,
    );
  }
  denialCases(add);
  labelCases(add);
  return jobs;
}

async function keepPendingDraft(ctx, node, local, save) {
  const { dialog, page, expect, measure, calls } = ctx;
  const reread = dialog.locator('#pipeline-reread-draft');
  await expect(reread).toHaveAccessibleName('重新读取草稿');
  await expect(reread).toBeEnabled();
  expect(calls.at(-1).id).toBe('draftCanvas503');
  const count = calls.length;
  await page.keyboard.press('Escape');
  await ctx.shot();
  measure('dialog-after-escape', await dialog.isVisible());
  measure('reread-after-escape', await reread.isVisible());
  await expect(dialog).toBeVisible();
  if (ctx.width === 1440) await page.mouse.click(32, 240);
  await expect(node).toContainText(String(local));
  await expect(save).toBeDisabled();
  await expect(ctx.button('返回草稿列表')).toBeDisabled();
  await dialog.getByTestId('lf-cancel-pending').click();
  const confirm = page.locator('.ant-popconfirm:visible');
  await expect(confirm).toContainText('放弃本地画布修改并关闭？');
  await expect(
    confirm.getByRole('button', { name: '放弃并关闭' }),
  ).toBeEnabled();
  await confirm.getByRole('button', { name: '继续核对' }).click();
  await expect(confirm).toBeHidden();
  await expect(node).toContainText(String(local));
  await expect(reread).toBeEnabled();
  expect(calls).toHaveLength(count);
  await reread.click();
}

async function publishedConflict(ctx) {
  const interrupted = ctx.scenario.id === 'published-exit';
  const {
    page,
    expect,
    button,
    dialog,
    readFixture,
    step,
    write,
    calls,
    shot,
    measure,
  } = ctx;
  const node = dialog.getByTestId('lf-node-confidence');
  const alert = dialog.getByTestId('lf-conflict');
  const restore = dialog.getByTestId('lf-restore');
  const save = button('保存草稿');
  const local = 0.95;
  await step(async () => {
    await button('模板版本').click();
    await dialog
      .getByTestId('draft-row')
      .getByRole('button', { name: '继续编辑' })
      .click();
    await dialog.getByTestId('lf-open').click();
    await node.click();
    const before = readFixture('draftCanvasPassed');
    expect(before.state).toBe('TESTED');
    await expect(button('发布新版本')).toBeEnabled();
    const input = dialog.getByLabel('筛选阈值', { exact: true });
    await input.fill(String(local));
    await input.blur();
    await expect(node).toContainText(String(local));
    await save.click();
    if (interrupted) await keepPendingDraft(ctx, node, local, save);
    await expect.poll(() => calls.length).toBe(ctx.scenario.responses.length);
    await expect(dialog).toContainText('修订 5');
    write('saveCanvas409', {
      templateName: before.templateName,
      expectedVersion: before.version,
      nodes: before.nodes.map((n) =>
        n.id === 'confidence'
          ? { ...n, config: { ...n.config, confidenceMin: local } }
          : n,
      ),
      edges: before.edges,
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  await step(async () => {
    const published = readFixture('detailCanvasPublished');
    const graph = readFixture('draftCanvasPublished');
    const remote = graph.nodes.find((n) => n.id === 'confidence').config
      .confidenceMin;
    expect(graph.state).toBe('PUBLISHED');
    expect(published.version).toBe(graph.version);
    expect(remote).not.toBe(local);
    await expect(alert).toBeVisible();
    await alert.scrollIntoViewIfNeeded();
    const observed = await node.innerText();
    measure('local-filter-retained', observed.includes(String(local)));
    measure('remote-filter-shown', observed.includes(String(remote)));
    measure('restore-enabled', await restore.isEnabled());
    if (!interrupted) await shot();
    await expect(node).toContainText(String(local));
    await expect(alert).toContainText('远端已发布');
    await expect(alert).toContainText(published.publishedReleaseId);
    await expect(restore).toHaveAccessibleName('放弃修改并查看发布版');
    await expect(restore).toBeEnabled();
    await expect(save).toBeDisabled();
    await expect(button('返回草稿列表')).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: /^取\s*消$/ }),
    ).toBeDisabled();
    await expect(button('发布新版本')).toHaveCount(0);
    await expect(dialog.getByTestId('lf-library')).toHaveCount(0);
    await page.keyboard.press('Escape');
    if (ctx.width === 1440) await page.mouse.click(32, 240);
    await expect(dialog).toBeVisible();
    await expect(node).toContainText(String(local));
    await restore.click();
    await expect(alert).toHaveCount(0);
    await expect(node).toContainText(String(remote));
    await expect(save).toHaveCount(0);
    await expect(button('发布新版本')).toHaveCount(0);
    await expect(button('返回草稿列表')).toBeEnabled();
    await expect(dialog).toContainText('只读');
  });
}

function batchControls(ctx) {
  const { page, dialog, expect, readFixture, decoded, write } = ctx;
  const trigger = page.getByTestId('batch-open');
  const choices = dialog.getByTestId('batch-channel');
  const start = dialog.getByTestId('batch-start');
  const row = (item) =>
    dialog
      .getByTestId('batch-row')
      .and(
        dialog.locator(
          `[data-device-id="${item.deviceId}"][data-channel-id="${item.channelId}"]`,
        ),
      );
  const sources = [];
  async function prepare({ single = false, labels = false } = {}) {
    await trigger.click();
    await expect(choices).toHaveCount(single ? 1 : 3);
    const channels = readFixture(
      single ? 'channels' : 'channelsArrange',
    ).filter((c) => c.online);
    const { releaseId } = readFixture(
      single ? 'templatesAdminInitial' : 'templatesArrange',
    ).items[0];
    for (const [i, { deviceId, channelId }] of channels.entries()) {
      const origin = { deviceId, channelId, releaseId };
      if (single) expect(origin).toEqual(sources[0]);
      else sources.push(origin);
      const option = choices.nth(i);
      await expect(option).toHaveAttribute('data-channel-id', channelId);
      await expect(option).toHaveAttribute('data-device-id', deviceId);
      await option.getByRole('checkbox').press('Space');
    }
    if (labels) {
      await dialog.getByLabel('任务分组', { exact: true }).fill('出入口');
      const tag = dialog.getByLabel('添加标签', { exact: true });
      for (const value of ['重点', '夜班']) {
        await tag.fill(value);
        await tag.press('Enter');
      }
    }
    await dialog.getByTestId('batch-preview').click();
    await expect(dialog.getByTestId('batch-row')).toHaveCount(channels.length);
    for (const [i, item] of channels.entries()) {
      await decoded(row(item).locator('img'));
      write(i ? 'previewSecond' : 'preview', sources[i]);
    }
    await expect(start).toBeEnabled();
  }
  function started(id, index) {
    return write(id, {
      ...sources[index],
      idempotencyKey: expect.stringMatching(/^[!-~]{1,128}$/),
    });
  }
  return { trigger, prepare, start, started, row, sources };
}

function denialCases(add) {
  const refresh = ['templatesAdminInitial', 'grantsInitial'];
  const retry = [
    ...admin,
    'channels',
    'preview',
    'start',
    'organizedFirstAccepted',
    'tasksAdminAccepted',
  ];
  /** @type {[string, string[], string[]][]} */
  const variants = [
    ['channel-pending', ['start503', 'start403'], retry],
    [
      'channel-accepted',
      ['start', 'organizedFirstAccepted', 'start403'],
      [...refresh, 'tasksAdminAccepted'],
    ],
    ['channel-skipped', ['start403'], []],
    ['page-denied', ['start503', 'start403'], ['templates403', ...retry]],
  ];
  for (const [id, requests, after] of variants) {
    add(
      id,
      [...batch, ...preview, ...requests, ...after],
      [
        '双路预览，单路失权时停止队列并清除受保护内容',
        '逐项核对计数和授权边界，待确认启动只在同一会话重新授权后复用原键',
      ],
      denied,
    );
  }
}

async function denied(ctx) {
  const {
    expect,
    page,
    dialog,
    step,
    button,
    readFixture,
    query,
    shot,
    measure,
    calls,
  } = ctx;
  const ui = batchControls(ctx);
  const accepted = ctx.scenario.id === 'channel-accepted';
  const skipped = ctx.scenario.id === 'channel-skipped';
  const revoked = ctx.scenario.id === 'page-denied';
  const alert = page.getByRole('alert');
  const refresh = button('刷新页面');
  let first, summary;
  async function cleared() {
    await expect(dialog).toBeHidden();
    await expect(alert).toContainText('访问权限已失效');
    for (const id of [
      'batch-open',
      'batch-row',
      'task',
      'organized-task',
      'grant',
      'organize-open',
    ])
      await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: /重试启动|启动检测|新建检测任务|重试标签/,
      }),
    ).toHaveCount(0);
    await expect(page.getByAltText(/单帧预览/)).toHaveCount(0);
    for (const source of ui.sources)
      for (const value of Object.values(source))
        await expect(page.locator('body')).not.toContainText(value);
  }
  await step(async () => {
    await ui.prepare();
    await ui.start.click();
    await cleared();
    summary = await alert.innerText();
    measure('shows-status-counts', summary.includes('未处理'));
    const deniedSource = ui.started('start403', skipped ? 0 : 1);
    if (!skipped) {
      first = ui.started(accepted ? 'start' : 'start503', 0);
      expect(first.idempotencyKey).not.toBe(deniedSource.idempotencyKey);
    }
    if (accepted)
      query('organizedFirstAccepted', { taskId: readFixture('start').taskId });
    expect(calls.at(-1).id).toBe('start403');
    await shot();
  });
  await step(async () => {
    if (revoked) {
      await refresh.click();
      await expect.poll(() => calls.at(-1).id).toBe('templates403');
      await expect(refresh).toBeEnabled();
      await cleared();
      await expect(alert).not.toContainText('启动结果待确认');
    }
    if (!skipped) {
      await refresh.click();
      await expect(ui.trigger).toBeEnabled();
      await expect(alert).toHaveCount(0);
      if (accepted) {
        await expect(page.getByTestId('task')).toContainText(
          readFixture('start').taskId,
        );
        expect(calls.filter((c) => c.id === 'start')).toHaveLength(1);
      } else {
        await ui.prepare({ single: true });
        expect(calls.filter((c) => c.id === 'start')).toHaveLength(0);
        await ui.start.click();
        await expect(
          dialog.getByRole('button', { name: '返回任务' }),
        ).toBeEnabled();
        const second = ui.started('start', 0);
        const reused = first.idempotencyKey === second.idempotencyKey;
        measure('reused-after-authorization', reused);
        expect(
          reused,
          'Only a channel-level denial preserves the pending key',
        ).toBe(!revoked);
        const task = readFixture('start');
        query('organizedFirstAccepted', { taskId: task.taskId });
        await expect(ui.row(ui.sources[0])).toContainText(task.taskId);
        await expect(ui.row(ui.sources[0])).toContainText('已受理');
      }
    }
    expect(summary).toContain(
      `已受理 ${Number(accepted)} 路，启动结果待确认 ${Number(!accepted && !skipped)} 路，权限失效 1 路，未处理 ${Number(skipped)} 路。`,
    );
  });
}

function labelCases(add) {
  const first = [
    'start',
    'organizedFirstAccepted',
    'saveLabels',
    'organizedFirstTaggedAccepted',
  ];
  const failed = [
    'organizedSecondAccepted',
    'saveLabels503',
    'organizedSecondAccepted',
  ];
  /** @type {[string, string[], string[]][]} */
  const variants = [
    [
      'label-retry',
      [...failed, 'organizedOneTaggedAccepted'],
      ['organizedBothTaggedAccepted'],
    ],
    [
      'label-exit',
      [...failed, 'organizedOneTaggedAccepted'],
      ['organizedBothTaggedAccepted'],
    ],
    [
      'label-list-failed',
      [...failed, 'organizedOneTaggedAccepted'],
      ['organized503', 'organizedBothTaggedAccepted'],
    ],
    [
      'label-read-failed',
      ['organized503', 'organizedSecondAccepted', 'organizedSecondAccepted'],
      ['organizedEmpty'],
    ],
  ];
  for (const [id, middle, recovery] of variants) {
    add(
      id,
      [
        ...batch,
        'organizedEmpty',
        'organizedEmpty',
        ...preview,
        ...first,
        'startSecond',
        ...middle,
        'saveLabelsSecond',
        id === 'label-exit' ? 'organized503' : 'organizedSecondTaggedAccepted',
        ...recovery,
      ],
      [
        '进入已筛选列表，批次中确认首路并定位次路失败',
        id === 'label-exit'
          ? '补写后单项回读失败，直接退出清空旧行，按原条件只读恢复'
          : '单项恢复后按原筛选与页码刷新，失败只重读列表',
      ],
      labels,
    );
  }
}

async function checkListFailure(ctx, error, refresh) {
  const { expect, measure } = ctx;
  await expect(error).toBeVisible();
  await expect(refresh).toBeEnabled();
  // Keep the user's scroll position through the assertions and screenshot.
  try {
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(refresh).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        refresh.evaluate((button) => {
          const rect = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2,
            ),
          );
        }),
      )
      .toBe(true);
  } finally {
    for (const [name, target] of [
      ['alert', error],
      ['refresh', refresh],
    ]) {
      const { y, height } = await target.boundingBox();
      measure(`${name}-top`, y);
      measure(`${name}-bottom`, y + height);
    }
    await ctx.shot();
  }
}

async function labels(ctx) {
  const {
    page,
    expect,
    dialog,
    step,
    readFixture,
    query,
    write,
    calls,
    shot,
    closed,
    measure,
  } = ctx;
  const ui = batchControls(ctx);
  const ungrouped = ctx.scenario.id === 'label-read-failed';
  const failedList = ctx.scenario.id === 'label-list-failed';
  const exit = ctx.scenario.id === 'label-exit';
  const panel = page.getByTestId('organized-panel');
  const rows = panel.getByTestId('organized-task');
  const back = dialog.getByRole('button', { name: '返回任务' });
  const retry = ungrouped ? '重新读取任务' : '重试标签';
  const taskRow = (item) =>
    rows.and(panel.locator(`[data-task-id="${item.taskId}"]`));
  const zero = ungrouped
    ? 'organizedSecondAccepted'
    : 'organizedOneTaggedAccepted';
  let filters, second;
  function checkLabels(id, item) {
    const { taskId, groupName, tags, labelVersion } = readFixture(id);
    expect(taskId).toBe(item.taskId);
    expect(labelVersion).toBe(1);
    write(id, { expectedVersion: 0, groupName, tags });
  }
  await step(async () => {
    await page.getByTestId('organize-open').click();
    const search = panel.getByTestId('organize-search');
    await expect(search).toBeEnabled();
    if (ungrouped) {
      await panel.getByRole('checkbox', { name: '仅未分组' }).press('Space');
      filters = { groupName: '' };
    } else {
      const { releaseId } = readFixture('templatesArrange').items[0];
      const input = panel.getByLabel('筛选发布版', { exact: true });
      await input.fill(releaseId);
      await expect(
        page.locator(
          '.ant-select-dropdown:visible .ant-select-item-option-content',
        ),
      ).toHaveCount(1);
      await input.press('Enter');
      await expect(input).toHaveAttribute('aria-expanded', 'false');
      filters = { releaseId };
    }
    await search.click();
    await expect
      .poll(() => calls.filter((c) => c.id === 'organizedEmpty').length)
      .toBe(2);
    query('organizedEmpty', filters, 1);
    await ui.prepare({ labels: true });
    await ui.start.click();
    await expect(back).toBeEnabled();
    const a = ui.started('start', 0);
    const b = ui.started('startSecond', 1);
    expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
    const first = readFixture('start');
    second = readFixture('startSecond');
    query('organizedFirstAccepted', { taskId: first.taskId });
    checkLabels('saveLabels', first);
    query('organizedFirstTaggedAccepted', { taskId: first.taskId });
    if (ungrouped) query('organized503', { taskId: second.taskId });
    else {
      query('organizedSecondAccepted', { taskId: second.taskId }, 0);
      query('organizedSecondAccepted', { taskId: second.taskId }, 1);
    }
    query(zero, filters);
    await expect(ui.row(ui.sources[0])).toContainText('标签已保存');
    await expect(ui.row(ui.sources[1])).toContainText(
      ungrouped ? '任务状态待确认' : '标签未保存',
    );
    await expect(taskRow(second)).toHaveAttribute('data-label-version', '0');
  });
  await step(async () => {
    const before = calls.length;
    const item = ui.row(ui.sources[1]);
    await item.getByRole('button', { name: retry }).click();
    await expect(item).toContainText(exit ? '任务状态待确认' : '标签已保存');
    await expect(back).toBeEnabled();
    await expect(item.getByRole('button', { name: /重试/ })).toHaveCount(0);
    if (ungrouped) query('organizedSecondAccepted', { taskId: second.taskId });
    else write('saveLabels503', ctx.call('saveLabelsSecond').body);
    checkLabels('saveLabelsSecond', second);
    query(exit ? 'organized503' : 'organizedSecondTaggedAccepted', {
      taskId: second.taskId,
    });
    const fresh = exit
      ? readFixture('saveLabelsSecond')
      : readFixture('organizedSecondTaggedAccepted').items[0];
    expect(fresh.labelVersion).toBe(1);
    const last = ungrouped ? 'organizedEmpty' : 'organizedBothTaggedAccepted';
    if (exit) {
      await expect(
        item.getByRole('button', { name: '重新读取任务' }),
      ).toBeEnabled();
      await back.click();
      await closed(ui.trigger);
      const old = taskRow(second);
      const editable = await old
        .getByRole('button', { name: '编辑分组与标签', disabled: false })
        .count();
      measure('editable-after-exit', editable);
      await shot();
      expect(editable).toBe(0);
      await expect(rows).toHaveCount(0);
      const warning = page.getByRole('alert').filter({
        hasText: '标签写入结果待确认，请刷新任务查看最新分组和标签。',
      });
      await expect(warning).toBeVisible();
      expect(calls.slice(before).map((c) => c.id)).toEqual([
        'saveLabelsSecond',
        'organized503',
      ]);
      const refresh = panel.locator('#pipeline-tasks-refresh');
      await expect(refresh).toHaveAccessibleName('刷新任务');
      await refresh.click();
      await expect(warning).toHaveCount(0);
      await expect(taskRow(second)).toHaveAttribute('data-label-version', '1');
    }
    measure(
      'page-refreshed',
      calls.at(-1).id === (failedList ? 'organized503' : last),
    );
    if (failedList) {
      const error = dialog
        .getByRole('alert')
        .filter({ hasText: '任务已受理，列表刷新失败' });
      const refresh = error.getByRole('button', { name: '刷新任务' });
      await checkListFailure(ctx, error, refresh);
      query('organized503', filters);
      const count = calls.length;
      await refresh.click();
      await expect(error).toHaveCount(0);
      expect(calls.slice(count).map((c) => c.id)).toEqual([last]);
    }
    if (!exit) {
      await back.click();
      await closed(ui.trigger);
      if (!failedList) {
        await panel
          .getByTestId('organize-search')
          .evaluate((el) =>
            el.scrollIntoView({ block: 'center', behavior: 'instant' }),
          );
        await shot();
      }
    }
    measure(
      'stale-row-present',
      await taskRow(second).evaluateAll((els) =>
        els.some((el) => el.dataset.labelVersion === '0'),
      ),
    );
    if (ungrouped) {
      await expect(rows).toHaveCount(0);
      await expect(
        panel.getByRole('checkbox', { name: '仅未分组' }),
      ).toBeChecked();
      await expect(panel).toContainText('没有符合条件的任务');
    } else {
      await expect(taskRow(second)).toHaveAttribute(
        'data-label-version',
        String(fresh.labelVersion),
      );
      for (const text of [fresh.groupName, ...fresh.tags])
        await expect(taskRow(second)).toContainText(text);
      await taskRow(second)
        .getByRole('button', { name: '编辑分组与标签' })
        .click();
      await expect(dialog.getByLabel('任务分组', { exact: true })).toHaveValue(
        fresh.groupName,
      );
      await expect(dialog.getByTestId('task-label')).toHaveCount(
        fresh.tags.length,
      );
    }
    query(last, filters);
    expect(
      calls
        .slice(before)
        .filter((c) => c.method === 'POST')
        .map((c) => c.id),
    ).toEqual(['saveLabelsSecond']);
  });
}
