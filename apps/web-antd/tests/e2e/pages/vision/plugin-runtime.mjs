// One page, two distinct control scopes. All objects come from the broker.
const firstPage = { pageNum: '1', pageSize: '20' };
function runtime(ctx) {
  const {
    at,
    button,
    calls,
    expect,
    narrow,
    page,
    readFixture,
    release,
    select,
    waitFor,
  } = ctx;
  const root = at('runtime');
  const dialog = page.getByRole('dialog');
  const worker = at('worker');
  const record = (r) => at(`record-${r.invocationId}`);
  const row = (t) => at(`task-${t.taskId}`);
  const execution = (id) => at(`execution-${id}`);
  const buttonIn = (scope, name) =>
    scope.getByRole('button', { name, exact: typeof name === 'string' });
  const field = (name) => root.getByLabel(name, { exact: true });
  const keySet = new Set();
  async function list(id, extra = {}, count = 1) {
    const { query } = await waitFor(id, count);
    expect(query).toEqual({ ...firstPage, ...extra });
    return readFixture(id).items;
  }
  async function enter(name, detail = name) {
    await select('任务运行');
    const [item] = await list(`flowList${name}`);
    if (narrow) await row(item).click();
    const id = `flowDetail${detail}`;
    const { query } = await waitFor(id);
    expect(query).toEqual({});
    const data = readFixture(id);
    expect(data.task.taskId).toBe(item.taskId);
    await expect(execution(data.selectedExecutionId)).toBeVisible();
    await expect(root).toContainText(item.taskName);
    return data;
  }
  async function openWorker(detail = 'Python') {
    const data = await enter('Python', detail);
    await at('binding-yolo').click();
    await expect(at('binding-yolo')).toHaveAttribute('aria-pressed', 'true');
    await waitFor('flowInstanceRunning');
    await expect(worker).toContainText(
      readFixture('flowInstanceRunning').instanceId,
    );
    return data;
  }
  async function taskCommand(name, action, state, previous) {
    await button(name).click();
    await expect(dialog).toContainText(previous.task.taskName);
    await buttonIn(dialog, name).click();
    const id = `flowTask${state}`;
    const call = await waitFor(id);
    expect(call.body).toEqual({
      action,
      expectedVersion: previous.task.version,
    });
    expect(readFixture(id).taskId).toBe(previous.task.taskId);
    const detail = `flowDetail${state}`;
    const { query } = await waitFor(detail);
    expect(query).toEqual({
      executionId: previous.selectedExecutionId,
    });
    const next = readFixture(detail);
    expect(next.task.version).toBeGreaterThan(previous.task.version);
    const [item] = await list(`flowList${state}`);
    expect(item).toEqual(next.task);
    await expect(dialog).toBeHidden();
    await expect(execution(previous.selectedExecutionId)).toBeVisible();
    return next;
  }
  async function confirm(name) {
    const trigger = button(name);
    const length = calls.length;
    await trigger.click();
    await expect(dialog).toBeVisible();
    expect(calls).toHaveLength(length + 1);
    const preflight = calls.at(-1);
    expect(preflight.method).toBe('GET');
    expect(preflight.id).toMatch(/^flowInstance/);
    const impact = readFixture(preflight.id);
    expect(impact.affected).toHaveLength(impact.affectedTotal);
    for (const task of impact.affected) {
      await expect(dialog).toContainText(task.taskName);
      await expect(dialog).toContainText(task.taskId);
    }
    await expect(dialog).toContainText(impact.revision);
    await expect(dialog).toContainText(
      `影响 ${impact.affectedTotal} 个活动任务`,
    );
    await expect(dialog).toContainText(impact.instanceId);
    return { trigger, impact };
  }
  async function command(name, action, operation, next, retryOf) {
    const { impact } = await confirm(name);
    if (retryOf) await expect(dialog).toContainText(retryOf);
    const confirmButton = buttonIn(dialog, name);
    await confirmButton.click();
    const id = `flowOperation${operation}`;
    const call = await waitFor(id);
    expect(call.body).toEqual({
      action,
      confirmed: true,
      expectedRevision: impact.revision,
      requestId: expect.stringMatching(/^[\w-]{16,96}$/),
      ...(retryOf ? { retryOf } : {}),
    });
    expect(keySet.has(call.body.requestId)).toBe(false);
    keySet.add(call.body.requestId);
    if (action === 'STOP') {
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      const pending = buttonIn(dialog, /停止实例/);
      await expect(pending).toHaveClass(/ant-btn-loading/);
      await expect(buttonIn(dialog, /取\s*消/)).toBeDisabled();
      await pending.press('Enter');
      expect(calls.at(-1).id).toBe(id);
      await release(id);
    }
    const target = `flowInstance${next}`;
    await waitFor(target);
    await expect(dialog).toBeHidden();
    const result = readFixture(target);
    const reply = readFixture(id);
    expect(reply.instanceId).toBe(impact.instanceId);
    expect(result.revision).not.toBe(impact.revision);
    expect(reply.operation.action).toBe(action);
    const state = { Stopped: 'STOPPED', Failed: 'FAILED' }[next] ?? 'RUNNING';
    expect(result.state).toBe(state);
    await expect(worker).toContainText(result.revision);
    await expect(worker).toContainText(
      { STOPPED: '已停止', FAILED: '失败', RUNNING: '运行中' }[state],
    );
    expect(result.operations[0]).toEqual(reply.operation);
    await expect(worker).toContainText(reply.operation.operationId);
    return reply.operation;
  }
  return {
    root,
    worker,
    dialog,
    record,
    row,
    execution,
    field,
    buttonIn,
    list,
    enter,
    openWorker,
    taskCommand,
    confirm,
    command,
  };
}

async function controlTask(ctx, r) {
  const { at, button, capture, check, expect } = ctx;
  let detail;
  await check(0, async () => {
    detail = await r.enter('Metric');
    await at('binding-brightness').click();
    await expect(at('binding-brightness')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(r.root).toContainText('进程内');
    const { records } = detail;
    for (const rec of records) {
      await expect(r.record(rec)).toHaveAttribute(
        'data-attempt',
        String(rec.attempt),
      );
      if (rec.durationMs !== undefined)
        await expect(r.record(rec)).toContainText(`${rec.durationMs} ms`);
    }
    await expect(r.worker).toBeHidden();
    await expect(button(/^(启动|停止|重启)实例$/)).toHaveCount(0);
  });
  await check(1, async () => {
    detail = await r.taskCommand('暂停任务', 'PAUSE', 'Paused', detail);
    await expect(button('恢复任务')).toBeEnabled();
    detail = await r.taskCommand('恢复任务', 'RESUME', 'Resumed', detail);
    await expect(button('暂停任务')).toBeEnabled();
    detail = await r.taskCommand('停止任务', 'STOP', 'Stopped', detail);
    expect(detail.task.state).toBe('CANCELLED');
    await expect(button(/^(暂停|恢复|停止)任务$/)).toHaveCount(0);
    await expect(r.root).toContainText(/已取消|已停止/);
    await capture('stopped');
  });
}

async function controlWorker(ctx, r) {
  const { button, calls, capture, check, expect, page, readFixture } = ctx;
  await check(0, async () => {
    await r.openWorker();
    const { trigger, impact } = await r.confirm('停止实例');
    expect(impact.affectedTotal).toBe(2);
    await expect(r.dialog).toContainText('下一帧不会自动启动此实例');
    await capture('impact');
    await page.keyboard.press('Escape');
    await expect(r.dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  await check(1, async () => {
    await r.command('停止实例', 'STOP', 'Stop', 'Stopped');
    await expect(r.worker).toContainText(
      readFixture('flowInstanceStopped').reason,
    );
    await expect(button('启动实例')).toBeEnabled();
    await expect(r.worker).toContainText('下一帧不会自动启动此实例');
    await ctx.center(button('启动实例'));
    await capture('stopped');
  });
  await check(2, async () => {
    await r.command('启动实例', 'START', 'Start', 'Started');
    await expect(button('重启实例')).toBeEnabled();
    await r.command('重启实例', 'RESTART', 'Restart', 'Restarted');
    await expect(button('停止实例')).toBeEnabled();
    for (const operation of readFixture('flowInstanceRestarted').operations)
      await expect(r.worker).toContainText(operation.operationId);
    await ctx.center(button('刷新实例'));
    await capture('restarted');
  });
}

async function retry(ctx, r) {
  const { at, button, capture, check, expect, readFixture, waitFor } = ctx;
  let failure;
  let original;
  await check(0, async () => {
    const data = await r.openWorker('Failure');
    original = data.records.find((call) => call.retryable);
    await expect(r.record(original)).toContainText(original.summary);
    await expect(r.root).toContainText(original.errorCode);
    failure = await r.command('重启实例', 'RESTART', 'Failed', 'Failed');
    expect(failure.state).toBe('FAILED');
    await expect(r.worker).toContainText(failure.errorCode);
    await expect(button('重试启动')).toBeEnabled();
    await ctx.center(button('重试启动'));
    await capture('failed');
  });
  await check(1, async () => {
    const result = await r.command(
      '重试启动',
      'RETRY',
      'Retry',
      'Retried',
      failure.operationId,
    );
    expect(result.retryOf).toBe(failure.operationId);
    await expect(r.worker).toContainText(failure.operationId);
    await expect(button('重试启动')).toBeHidden();
    await ctx.center(r.worker.getByText(result.operationId, { exact: true }));
    await capture('retried');
  });
  await check(2, async () => {
    await button('刷新实例').click();
    await waitFor('flowInstanceRetryable');
    await r.record(original).click();
    await expect(at('binding-yolo')).toHaveAttribute('aria-pressed', 'true');
    const op = await r.command(
      '重试本次检测',
      'RETRY',
      'Recompute',
      'Recomputed',
      original.invocationId,
    );
    expect(op.retryOf).toBe(original.invocationId);
    const { query } = await waitFor('flowDetailRetried');
    expect(query).toEqual({ executionId: original.executionId });
    const { records } = readFixture('flowDetailRetried');
    const current = records.find(
      (rec) => rec.retryOf === original.invocationId,
    );
    expect(current.frameId).toBe(original.frameId);
    expect(current.source).toBe('MANUAL');
    await expect(r.record(current)).toContainText(current.summary);
    await expect(r.record(original)).toContainText(original.summary);
    await expect(button('重试本次检测')).toBeHidden();
    await ctx.center(r.record(current));
    await capture('recomputed');
  });
}

// A revoked account must lose previously loaded data, including hidden tab panes.
async function revokeAccess(ctx, r) {
  const { at, button, capture, expect, page, release, select, waitFor } = ctx;
  async function emptyRuntime(data) {
    const pane = page.locator('#plugin-panel-runtime');
    for (const value of [
      data.task.taskName,
      data.task.taskId,
      data.task.deviceName,
      data.selectedExecutionId,
      data.records[0].invocationId,
    ]) {
      expect(value).toBeTruthy();
      await expect(pane.getByText(value, { exact: false })).toHaveCount(0);
    }
    await expect(
      pane.getByTestId(/^flow-(task|binding|execution|record)-/),
    ).toHaveCount(0);
    await expect(at('worker')).toHaveCount(0);
    await expect(r.dialog).toHaveCount(0);
  }
  const before = await r.enter('Contrast');
  await expect(r.record(before.records[0])).toBeVisible();
  await select('任务设计器');
  await waitFor('flowCatalog403');
  await expect(at('designer')).toContainText(/管理员|无权/);
  await emptyRuntime(before);
  await capture('catalog');
  await select('任务运行');
  const failed = await waitFor('flowList503');
  expect(failed.query).toEqual(firstPage);
  await emptyRuntime(before);
  await release('flowList503');
  await expect(r.root).toContainText(/无法读取运行数据/);
  await emptyRuntime(before);
  await select('任务设计器');
  await waitFor('flowCatalog', 2);
  await expect(at('canvas')).toBeVisible();
  const again = await r.enter('Metric');
  await expect(r.record(again.records[0])).toBeVisible();
  await select('插件版本');
  await waitFor('flowCapability403');
  const versions = page.getByTestId('python-plugin-registry');
  await expect(versions).toContainText('仅站点管理员可管理 Python 插件');
  await expect(
    versions.getByRole('listitem', { includeHidden: true }),
  ).toHaveCount(0);
  await expect(button('导入 ZIP')).toHaveCount(0);
  await emptyRuntime(again);
  await capture('versions');
}

async function conflict(ctx, r) {
  const { button, capture, check, expect, readFixture, waitFor } = ctx;
  await check(0, () => revokeAccess(ctx, r));
  await check(1, async () => {
    await r.openWorker();
    const { impact } = await r.confirm('重启实例');
    await r.buttonIn(r.dialog, '重启实例').click();
    const { body } = await waitFor('flowInstanceControl409');
    expect(body).toEqual({
      action: 'RESTART',
      confirmed: true,
      expectedRevision: impact.revision,
      requestId: expect.stringMatching(/^[\w-]{16,96}$/),
    });
    await waitFor('flowInstanceChanged');
    const current = readFixture('flowInstanceChanged');
    expect(current.affectedTotal).toBeLessThan(impact.affectedTotal);
    await expect(r.worker).toContainText(current.revision);
    await expect(r.worker).toContainText(
      `影响 ${current.affectedTotal} 个活动任务`,
    );
    await expect(r.dialog).toBeHidden();
    await expect(r.root).toContainText(/变化|冲突|过期/);
    await ctx.center(r.root.getByRole('alert'));
    await capture('conflict');
  });
  await check(2, async () => {
    await button('刷新实例').click();
    await waitFor('flowInstance503');
    await expect(r.root).toContainText(/实例失联/);
    await button('刷新实例').click();
    await waitFor('flowInstanceUnavailable');
    await expect(r.worker).toContainText(
      readFixture('flowInstanceUnavailable').reason,
    );
    await expect(button('重启实例')).toBeHidden();
    await button('刷新实例').click();
    await waitFor('flowInstance403');
    await expect(r.worker).toBeHidden();
    await expect(r.root).not.toContainText(
      readFixture('flowInstanceRunning').instanceId,
    );
    await expect(r.root).toContainText(/权限|管理员/);
    await capture('forbidden');
  });
}

async function history(ctx, r) {
  const {
    at,
    button,
    capture,
    check,
    expect,
    narrow,
    page,
    readFixture,
    release,
    waitFor,
  } = ctx;
  let tasks;
  let data;
  let previous;
  const back = async (task) => {
    if (narrow) {
      await button('返回任务列表').click();
      await expect(r.row(task)).toBeFocused();
    }
  };
  await check(0, async () => {
    const first = await r.enter('Python', 'History');
    await back(first.task);
    const { pluginId, version } = first.graph.nodes.find(
      (n) => n.id === 'yolo',
    );
    const plugin = readFixture('flowCatalog').plugins.find(
      (p) => p.pluginId === pluginId && p.version === version,
    );
    await r.field('插件').fill(narrow ? pluginId : plugin.name);
    await r.field('插件版本').fill(version);
    await button(/查\s*询/).click();
    tasks = await r.list('flowListRefs', { pluginId, version });
    expect(tasks).toHaveLength(2);
    for (const task of tasks)
      await expect(r.row(task)).toContainText(task.taskName);
    await r.row(tasks[0]).click();
    await waitFor('flowDetailHistory', 2);
    await waitFor('flowInstanceRunning');
    data = readFixture('flowDetailHistory');
    previous = data.executions[1].executionId;
    await expect(at('binding-yolo')).toHaveAttribute('aria-pressed', 'true');
    await expect(r.root).toContainText(/截断|部分记录|已省略/);
    await ctx.center(r.root.getByText('记录已截断'));
    await capture('history');
  });
  await check(1, async () => {
    const attempt = r.root.getByRole('combobox', { name: '尝试', exact: true });
    const frame = r.root.getByRole('combobox', { name: '帧', exact: true });
    await expect(attempt).toHaveValue('2');
    const old = data.records.find((item) => item.attempt === 1);
    await attempt.selectOption('1');
    await expect(frame).toHaveValue(old.frameId);
    await frame.selectOption(old.frameId);
    await expect(r.record(old)).toContainText(old.summary);
    await expect(page.getByTestId(/^flow-record-/)).toHaveCount(1);
    await expect(button('重启实例')).toBeHidden();
    await attempt.selectOption('2');
    await expect(frame).toHaveValue(data.records.at(-1).frameId);
    await expect(r.record(old)).toBeHidden();
    await at('binding-source').click();
    await r.execution(previous).click();
    const { query } = await waitFor('flowDetailPrevious');
    expect(query).toEqual({ executionId: previous });
    await release('flowDetailPrevious');
    const past = readFixture('flowDetailPrevious').records[0];
    await expect(r.record(past)).toContainText(past.summary);
    await expect(r.root).toContainText(past.errorCode);
    await ctx.center(r.record(past));
    await capture('previous');
  });
  await check(2, async () => {
    await r.execution(data.selectedExecutionId).click();
    await waitFor('flowDetailHistory', 3);
    await expect(r.execution(data.selectedExecutionId)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await r.execution(previous).click();
    await waitFor('flowDetailPrevious', 2);
    await back(tasks[0]);
    await r.row(tasks[1]).click();
    await waitFor('flowDetailLegacy');
    await waitFor('flowInstanceRunning', 2);
    await release('flowDetailPrevious');
    const legacy = readFixture('flowDetailLegacy');
    await expect(r.execution(legacy.selectedExecutionId)).toBeVisible();
    await expect(r.execution(previous)).toHaveCount(0);
    await expect(r.root).toContainText('未记录');
    await expect(page.getByTestId(/^flow-record-/)).toHaveCount(0);
    await expect(button(/暂停任务|停止任务|重启实例/)).toHaveCount(0);
    await ctx.center(r.root.getByText(/未记录本次调用/));
    await capture('legacy');
  });
}

async function empty(ctx, r) {
  const { at, button, capture, check, expect, page, select, waitFor } = ctx;
  await check(0, async () => {
    await expect(at('designer')).toContainText('暂无可用通道');
    await capture('channels');
    await button('刷新目录').click();
    await waitFor('flowCatalogOff');
    await expect(at('designer')).toContainText(
      ctx.readFixture('flowCatalogOff').reason,
    );
    await expect(page.getByRole('button', { name: '创建并启动' })).toHaveCount(
      0,
    );
  });
  await check(1, async () => {
    await select('任务运行');
    await r.list('flowListEmpty');
    await expect(button('新建任务')).toBeVisible();
    const keyword = '未命中的任务';
    await r.field('任务名称或编号').fill(keyword);
    await button(/查\s*询/).click();
    await r.list('flowListEmpty', { keyword }, 2);
    await expect(r.root).toContainText('没有匹配的任务');
    await capture('empty');
  });
  await check(2, async () => {
    await select('任务设计器');
    await waitFor('flowCatalog503');
    await expect(at('designer')).toContainText(/读取失败|无法/);
    await capture('offline');
    await select('插件版本');
    await expect(page.getByTestId('python-plugin-registry')).toContainText(
      'demo-zone',
    );
    await expect(button('导入 ZIP')).toBeDisabled();
    const { pluginId, version } = ctx.readFixture('list')[0];
    const row = page
      .getByTestId('python-plugin-registry')
      .getByRole('listitem')
      .filter({ hasText: pluginId });
    await row.getByText('查看版本').click();
    await r.buttonIn(row, '查看关联任务').click();
    await r.list('flowListEmpty', { pluginId, version }, 3);
    await expect(ctx.tab('任务运行')).toHaveAttribute('aria-selected', 'true');
    await expect(r.field('插件')).toHaveValue(pluginId);
    await expect(r.field('插件版本')).toHaveValue(version);
    await expect(r.field('任务名称或编号')).toHaveValue('');
    await expect(r.root).toContainText('没有匹配的任务');
  });
}

export async function operate(ctx) {
  const actions = {
    flowHistory: history,
    flowTask: controlTask,
    flowWorker: controlWorker,
    flowRetry: retry,
    flowConflict: conflict,
    flowEmpty: empty,
  };
  return actions[ctx.id](ctx, runtime(ctx));
}
