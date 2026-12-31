// Selectors are scoped to a particular task or channel. The displayed order is
// asserted separately, so sorting cannot silently change the target of a write.
const keyPattern = /^[!-~]{1,128}$/;
const field = (area, name) => area.getByLabel(name, { exact: true });
const action = (area, name) => area.getByRole('button', { name, exact: true });
const byId = (area, id) => area.getByTestId(id);
const editLabel = '编辑分组与标签';

async function chooseRelease(ctx, input, releaseId) {
  const { expect, page } = ctx;
  await input.fill(releaseId);
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  const options = page.locator(
    '.ant-select-dropdown:visible .ant-select-item-option-content',
  );
  await expect(options).toHaveCount(1);
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-expanded', 'false');
}

function labels(ctx) {
  const { dialog, expect, readFixture, filtered, last, write, calls } = ctx;
  const group = field(dialog, '任务分组');
  const tag = field(dialog, '添加标签');
  const chips = dialog.getByTestId('task-label');
  const save = dialog.getByTestId('labels-save');
  const clear = action(dialog, '清空分组和标签');
  async function enter(value) {
    await tag.fill(value);
    await tag.press('Enter');
  }
  async function fill() {
    await group.fill(' 出入口 ');
    await enter(' 重点 ');
    await enter('夜班');
    await enter('重点');
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toContainText('重点');
    await expect(chips.nth(1)).toContainText('夜班');
  }
  function read(id, taskId, index = -1) {
    const match = calls.filter((c) => c.id === id).at(index);
    filtered(id, { taskId }, match);
    const { items, total } = readFixture(id);
    expect(total).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0].taskId).toBe(taskId);
    return items[0];
  }
  function saved(id, detail, prior, index = -1) {
    const { groupName, tags, labelVersion, taskId } = readFixture(id);
    expect(taskId).toBe(prior.taskId);
    expect(labelVersion).toBe(prior.labelVersion + 1);
    expect(last(id).path).toBe(
      `/api/api/v1/vision/pipeline-tasks/${taskId}/labels`,
    );
    write(id, { expectedVersion: prior.labelVersion, groupName, tags });
    const row = read(detail, taskId, index);
    expect(row.labelVersion).toBe(labelVersion);
    expect(row.groupName).toBe(groupName);
    expect(row.tags).toEqual(tags);
    return row;
  }
  return { group, tag, chips, save, clear, enter, fill, read, saved };
}

function list(ctx) {
  const { expect, page, readFixture, filtered, calls } = ctx;
  const panel = page.getByTestId('organized-panel');
  const rows = page.getByTestId('organized-task');
  const row = (task) => rows.filter({ hasText: task.taskId });
  const edit = (task) => action(row(task), editLabel);
  const search = page.getByTestId('organize-search');
  const group = field(panel, '筛选分组');
  const tag = field(panel, '筛选标签');
  const ungrouped = panel.getByRole('checkbox', { name: '仅未分组' });
  const reset = page.getByTestId('organize-reset');
  async function results(id) {
    await expect(search).toBeEnabled();
    await expect.poll(() => calls.at(-1)?.id).toBe(id);
    const { items, total } = readFixture(id);
    await expect(panel).toContainText(`共 ${total} 个任务`);
    await expect(rows).toHaveCount(items.length);
    for (const [index, item] of items.entries()) {
      const target = row(item);
      await expect(rows.nth(index)).toHaveAttribute(
        'data-task-id',
        item.taskId,
      );
      await expect(target).toHaveAttribute('data-release-id', item.releaseId);
      await expect(target).toHaveAttribute(
        'data-label-version',
        String(item.labelVersion),
      );
      for (const value of [
        item.templateName,
        item.releaseId,
        item.groupName || '未分组',
        ...item.tags,
      ])
        await expect(target).toContainText(value);
      await expect(edit(item)).toHaveCount(item.canEditLabels ? 1 : 0);
    }
    return items;
  }
  async function open(id) {
    expect(
      calls.some((c) => c.path.endsWith('/organized') && !c.query.taskId),
    ).toBe(false);
    await page.getByTestId('organize-open').click();
    await expect(panel).toBeVisible();
    return results(id);
  }
  async function intersection(task, id) {
    const { groupName, tags, releaseId } = task;
    await group.fill(groupName);
    await tag.fill(tags[0]);
    await chooseRelease(ctx, field(panel, '筛选发布版'), releaseId);
    const count = calls.length;
    await search.click();
    await expect.poll(() => calls.length).toBe(count + 1);
    await results(id);
    filtered(id, { groupName, tag: tags[0], releaseId });
  }
  return {
    panel,
    rows,
    row,
    edit,
    search,
    group,
    tag,
    ungrouped,
    reset,
    results,
    open,
    intersection,
  };
}

// After publishing a successor, the stopped task still refers to its own
// release. Compare this editable row with the read-only organizeReview case.
export async function terminalTask(ctx, original) {
  const { expect, dialog } = ctx;
  const ui = list(ctx);
  const form = labels(ctx);
  const [task] = await ui.open('organizedStopped');
  expect(task.taskId).toBe(original.taskId);
  expect(task.releaseId).toBe(original.releaseId);
  await expect(ui.row(task)).toContainText('已停止');
  await expect(
    ui.row(task).getByRole('button', { name: /暂\s*停|恢\s*复|停\s*止/ }),
  ).toHaveCount(0);
  await ui.edit(task).click();
  await expect(form.group).toHaveValue(task.groupName);
  await form.clear.click();
  await form.save.click();
  await expect(dialog).toBeHidden();
  const [cleared] = await ui.results('organizedStoppedCleared');
  expect(form.saved('clearLabels', 'organizedStoppedCleared', task, 0)).toEqual(
    cleared,
  );
  await expect(ui.row(cleared)).toContainText('未分组');
}

export async function organize(ctx) {
  const {
    expect,
    dialog,
    page,
    calls,
    next,
    evidence,
    unlock,
    closed,
    filtered,
    write,
  } = ctx;
  const ui = list(ctx);
  const form = labels(ctx);
  let task;
  await next(async () => {
    await expect(page.getByTestId('task')).toHaveCount(2);
    const [b, a] = await ui.open('organized');
    task = a;
    expect(a.taskId).not.toBe(b.taskId);
    const trigger = ui.edit(task);
    const before = calls.length;
    await trigger.click();
    await form.group.fill('站'.repeat(33));
    await form.save.click();
    await expect(form.group).toBeFocused();
    await expect(dialog.getByRole('alert')).toContainText('分组最多 32 个字符');
    await form.group.fill('🚪'.repeat(32));
    await form.enter('甲'.repeat(21));
    await expect(form.tag).toBeFocused();
    await expect(dialog.getByRole('alert')).toContainText('1 至 20 个字符');
    await expect(form.chips).toHaveCount(0);
    for (const label of [
      'A',
      'a',
      '一',
      '二',
      '三',
      '四',
      '五',
      '🚪'.repeat(20),
    ])
      await form.enter(label);
    await expect(form.chips).toHaveCount(8);
    await form.enter('超额');
    await expect(form.chips).toHaveCount(8);
    await expect(form.tag).toBeFocused();
    await expect(dialog.getByRole('alert')).toContainText('最多添加 8 个标签');
    await page.keyboard.press('Escape');
    await closed(trigger);
    expect(calls).toHaveLength(before);
  });
  await next(async () => {
    await ui.edit(task).click();
    await expect(form.group).toHaveValue('');
    await expect(form.chips).toHaveCount(0);
    await form.fill();
    await evidence('edit');
    await form.save.click();
    await unlock('saveLabels', form.save);
    await expect(dialog).toBeHidden();
    const [, updated] = await ui.results('organizedTagged');
    expect(form.saved('saveLabels', 'organizedFirstTagged', task)).toEqual(
      updated,
    );
    task = updated;
  });
  await next(async () => {
    await ui.ungrouped.press('Space');
    await expect(ui.ungrouped).toBeChecked();
    await ui.search.click();
    await ui.results('organizedSecond');
    filtered('organizedSecond', { groupName: '' });
    await expect(ui.row(task)).toHaveCount(0);
    await expect(ui.group).toBeDisabled();
    await ui.ungrouped.press('Space');
    await expect(ui.ungrouped).not.toBeChecked();
    await ui.intersection(task, 'organizedFirstTagged');
    await expect(ui.row(task)).toHaveCount(1);
    await ui.row(task).scrollIntoViewIfNeeded();
    await evidence('filtered', ui.panel);
    const missing = '无匹配标签';
    await ui.tag.fill(missing);
    await ui.search.click();
    await ui.results('organizedEmpty');
    filtered('organizedEmpty', {
      groupName: task.groupName,
      tag: missing,
      releaseId: task.releaseId,
    });
    await expect(ui.panel).toContainText('没有符合条件的任务');
    await ui.reset.click();
    await ui.results('organizedTagged');
    await expect(ui.group).toHaveValue('');
    await expect(ui.tag).toHaveValue('');
    await expect(ui.ungrouped).not.toBeChecked();
  });
  await next(async () => {
    await ui.edit(task).click();
    await expect(form.group).toHaveValue(task.groupName);
    await expect(form.chips).toHaveCount(2);
    await action(dialog, `移除 ${task.tags[0]}`).click();
    await form.group.fill('南区');
    await form.tag.fill('待复核');
    await form.save.click();
    await expect(dialog).toBeHidden();
    const [, changed] = await ui.results('organizedEdited');
    expect(form.saved('editLabels', 'organizedFirstEdited', task)).toEqual(
      changed,
    );
    task = changed;
    await expect(ui.row(task)).not.toContainText('重点');
    await ui.row(task).scrollIntoViewIfNeeded();
    await evidence('updated', ui.panel);
  });
  await next(async () => {
    await ui.edit(task).click();
    const count = calls.length;
    await form.clear.click();
    await expect(form.group).toHaveValue('');
    await expect(form.chips).toHaveCount(0);
    expect(calls).toHaveLength(count);
    await form.save.click();
    await expect(dialog).toBeHidden();
    const [, empty] = await ui.results('organizedClearedAfterEdit');
    expect(
      form.saved(
        'clearLabelsAfterEdit',
        'organizedFirstClearedAfterEdit',
        task,
      ),
    ).toEqual(empty);
    await ui.edit(empty).click();
    await form.group.fill(task.groupName);
    await form.save.click();
    await expect(dialog).toBeHidden();
    write('saveLabels403', {
      expectedVersion: empty.labelVersion,
      groupName: task.groupName,
      tags: empty.tags,
    });
    await expect(page.getByRole('alert')).toContainText('访问权限已失效');
    await expect(ui.rows).toHaveCount(0);
    await expect(page.getByTestId('organize-open')).toHaveCount(0);
    await expect(page.getByTestId('task')).toHaveCount(0);
  });
}

export async function organizeReview(ctx) {
  const {
    page,
    expect,
    button,
    dialog,
    next,
    calls,
    evidence,
    decoded,
    closed,
    readFixture,
    last,
  } = ctx;
  const ui = list(ctx);
  let task;
  await next(async () => {
    await expect(page.getByTestId('task')).toHaveCount(1);
    [task] = await ui.open('organizedReview');
    await ui.intersection(task, 'organizedReview');
    await expect(ui.row(task)).toContainText('已停止');
    await expect(ui.row(task)).toContainText('仅可查看分组和标签');
    await expect(ui.row(task).getByRole('button')).toHaveCount(1);
    await expect(page.getByTestId('liteflow-open')).toHaveCount(0);
    for (const label of [
      editLabel,
      '模板版本',
      '多通道编排',
      '新建检测任务',
      '添加授权',
    ])
      await expect(button(label)).toHaveCount(0);
    await ui.row(task).scrollIntoViewIfNeeded();
    await evidence('readonly', ui.panel);
  });
  await next(async () => {
    const review = action(ui.row(task), '变化事件');
    await review.click();
    await expect(dialog).toContainText(task.taskId);
    const changes = dialog.getByTestId('change');
    await expect(changes).toHaveCount(2);
    const event = readFixture('events').items[0];
    expect(event.taskId).toBe(task.taskId);
    expect(event.eventId).toBe(task.latestEvent.eventId);
    await action(changes.first(), '查看原图').click();
    const image = dialog.getByAltText('变化事件原图');
    await decoded(image);
    await expect(image).toHaveAttribute('src', /^blob:/);
    expect(last('original').path).toBe(
      `/api/api/v1/vision/pipeline-tasks/${task.taskId}/events/${
        event.eventId
      }/original`,
    );
    await evidence('evidence');
    await button('关闭原图').click();
    await expect(image).toHaveCount(0);
    await page.keyboard.press('Escape');
    await closed(review);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
}

export async function orchestrate(ctx) {
  const {
    page,
    dialog,
    expect,
    evidence,
    readFixture,
    decoded,
    calls,
    next,
    closed,
    unlock,
    write,
    last,
  } = ctx;
  const form = labels(ctx);
  const trigger = byId(page, 'batch-open');
  const channels = byId(dialog, 'batch-channel');
  const search = field(dialog, '搜索通道');
  const preview = byId(dialog, 'batch-preview');
  const start = byId(dialog, 'batch-start');
  const rows = byId(dialog, 'batch-row');
  const target = (collection, item) =>
    collection.and(
      dialog.locator(
        `[data-device-id="${item.deviceId}"][data-channel-id="${
          item.channelId
        }"]`,
      ),
    );
  const check = (item) => target(channels, item).getByRole('checkbox');
  const row = (item) => target(rows, item);
  const back = action(dialog, '返回任务');
  let a, b, current, firstAttempt, offline, secondAttempt, taggedA, taggedB;
  function source(item) {
    return {
      releaseId: current.releaseId,
      deviceId: item.deviceId,
      channelId: item.channelId,
    };
  }
  async function open(template, count) {
    await trigger.click();
    await expect(channels).toHaveCount(count);
    await expect(dialog).toContainText(template.releaseId);
    await expect(dialog).toContainText(template.templateName);
    await expect(preview).toBeEnabled();
  }
  async function frame(item, key) {
    const area = row(item);
    await expect(area).toHaveAttribute('data-release-id', current.releaseId);
    await expect(area).toContainText(item.deviceName);
    await expect(area).toContainText(item.channelName);
    await decoded(area.locator('img'));
    write(key, source(item));
    const result = readFixture(key);
    await expect(area).toContainText(result.hasPerson ? '有人' : '无人');
    await expect(area).toContainText(String(result.elapsedMs));
  }
  async function pendingPreview(count) {
    await expect
      .poll(() => calls.filter((c) => c.id === 'previewSecond').length)
      .toBe(count);
    write('previewSecond', source(b));
    await expect(start).toBeDisabled();
    await expect(row(b).locator('img')).toHaveCount(0);
  }
  async function finish() {
    await back.click();
    await closed(trigger);
    const entries = page.getByTestId('task');
    await expect(entries).toHaveCount(2);
    await expect(entries.first()).toContainText(taggedB.taskId);
    await expect(entries.last()).toContainText(taggedA.taskId);
  }
  await next(async () => {
    await expect(trigger).toBeEnabled();
    const [initial, alternate] = readFixture('templatesArrange').items;
    current = initial;
    await open(current, 3);
    [a, b, offline] = readFixture('channelsArrange');
    await check(a).press('Space');
    await check(b).press('Space');
    await preview.click();
    await frame(a, 'preview');
    await pendingPreview(1);
    await page.keyboard.press('Escape');
    await closed(trigger);
    const release = field(page, '选择发布版');
    await chooseRelease(ctx, release, alternate.releaseId);
    await open(alternate, 1);
    // Deliver the old template's outstanding preview after reopening on B.
    await ctx.release('previewSecond');
    await expect(check(b)).not.toBeChecked();
    await expect(dialog).toContainText(alternate.releaseId);
    await expect(rows).toHaveCount(0);
    await expect(target(channels, a)).toHaveCount(0);
    await expect(dialog.locator('img')).toHaveCount(0);
    await dialog.getByRole('button', { name: /^取\s*消$/ }).click();
    await closed(trigger);
    await chooseRelease(ctx, release, current.releaseId);
    await expect(trigger).toBeEnabled();
  });
  await next(async () => {
    await open(current, 3);
    const count = calls.length;
    await preview.click();
    await expect(dialog).toContainText('请至少选择一条在线通道。');
    await expect(search).toBeFocused();
    await expect(check(offline)).toBeDisabled();
    await check(a).press('Space');
    await expect(check(a)).toBeChecked();
    await search.fill(b.channelName);
    await expect(dialog).toContainText('其中 1 路不在搜索结果中');
    await check(b).press('Space');
    await search.clear();
    for (const item of [a, b]) await expect(check(item)).toBeChecked();
    await form.fill();
    expect(calls).toHaveLength(count);
    await preview.click();
    await expect(rows).toHaveCount(2);
    await frame(a, 'preview');
    await pendingPreview(2);
    await ctx.release('previewSecond');
    await frame(b, 'previewSecond');
    await expect(start).toBeEnabled();
    expect(calls.some((c) => c.id.startsWith('start'))).toBe(false);
    await evidence('previews');
  });
  await next(async () => {
    await start.click();
    await unlock('start503', start);
    firstAttempt = write('start503', {
      ...source(a),
      idempotencyKey: expect.stringMatching(keyPattern),
    });
    await expect(action(row(a), '重试启动')).toBeEnabled();
    await expect(action(row(b), '重试标签')).toBeEnabled();
    await expect(row(b)).toContainText('标签未保存');
    secondAttempt = write('startSecond', {
      ...source(b),
      idempotencyKey: expect.stringMatching(keyPattern),
    });
    expect(secondAttempt.idempotencyKey).not.toBe(firstAttempt.idempotencyKey);
    const { taskId } = readFixture('startSecond');
    const before = form.read('organizedSecondAccepted', taskId, 0);
    expect(form.read('organizedSecondAccepted', taskId)).toEqual(before);
    expect(before.labelVersion).toBe(0);
    expect(last('saveLabels503').path).toBe(
      `/api/api/v1/vision/pipeline-tasks/${taskId}/labels`,
    );
    expect(last('saveLabels503').body.expectedVersion).toBe(
      before.labelVersion,
    );
    await expect(row(b)).toContainText(taskId);
    await expect(action(row(b), '重试启动')).toHaveCount(0);
    await row(b).scrollIntoViewIfNeeded();
    await evidence('partial');
  });
  await next(async () => {
    await action(row(a), '重试启动').click();
    await unlock('start');
    expect(write('start', firstAttempt)).toEqual(firstAttempt);
    await unlock('saveLabels');
    await expect(row(a)).toContainText('标签已保存');
    await expect(action(row(b), '重试标签')).toBeEnabled();
    const { taskId } = readFixture('start');
    const accepted = form.read('organizedFirstAccepted', taskId);
    expect(accepted.labelVersion).toBe(0);
    taggedA = form.saved(
      'saveLabels',
      'organizedFirstTaggedAccepted',
      accepted,
    );
    expect(taggedA.taskId).not.toBe(readFixture('startSecond').taskId);
    const before = calls.length;
    await action(row(b), '重试标签').click();
    await expect(row(b)).toContainText('标签已保存');
    taggedB = form.saved(
      'saveLabelsSecond',
      'organizedSecondTaggedAccepted',
      readFixture('organizedSecondAccepted').items[0],
    );
    // Only a requested response can be read. Check the failed payload against
    // the full versioned retry once its independent read-back has succeeded.
    write('saveLabels503', last('saveLabelsSecond').body);
    expect(calls.slice(before).map((c) => c.id)).toEqual([
      'saveLabelsSecond',
      'organizedSecondTaggedAccepted',
    ]);
    for (const task of [taggedA, taggedB]) {
      await expect(row(task)).toContainText(task.taskId);
      await expect(row(task)).toContainText('已受理');
      await expect(row(task).getByRole('button', { name: /重试/ })).toHaveCount(
        0,
      );
    }
    await evidence('recovered');
    await finish();
  });
  await next(async () => {
    await open(current, 3);
    await target(channels, a).locator('label').click();
    await expect(check(a)).toBeChecked();
    await form.group.fill('临时分组');
    await preview.click();
    await frame(a, 'preview');
    await start.click();
    await unlock('start', undefined, 2);
    const request = write('start', {
      ...source(a),
      idempotencyKey: expect.stringMatching(keyPattern),
    });
    expect(request.idempotencyKey).not.toBe(firstAttempt.idempotencyKey);
    await expect(row(a)).toContainText('已保留原分组和标签');
    expect(form.read('organizedReusedTagged', taggedA.taskId)).toEqual(taggedA);
    await finish();
  });
  await next(async () => {
    const ui = list(ctx);
    const [second, first] = await ui.open('organizedBothTaggedAccepted');
    expect(first).toEqual(taggedA);
    expect(second).toEqual(taggedB);
    await ui.edit(first).click();
    const local = '本地修改';
    await form.group.fill(local);
    await form.save.click();
    await expect(dialog).toContainText('分组和标签已更新');
    write('saveLabels409', {
      expectedVersion: first.labelVersion,
      groupName: local,
      tags: first.tags,
    });
    const remote = form.read('organizedConflict', first.taskId);
    expect(remote.labelVersion).toBeGreaterThan(first.labelVersion);
    await expect(form.group).toHaveValue(local);
    await expect(dialog).toContainText(remote.groupName);
    for (const tag of remote.tags) await expect(dialog).toContainText(tag);
    await evidence('conflict');
    const count = calls.length;
    await action(dialog, '载入最新值').click();
    await expect(form.group).toHaveValue(remote.groupName);
    await expect(form.chips).toHaveCount(remote.tags.length);
    await expect(form.chips.first()).toContainText(remote.tags[0]);
    expect(calls).toHaveLength(count);
  });
}
