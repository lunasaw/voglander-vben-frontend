// User actions shared by the two VisionPipeline canvas scenarios.
import { terminalTask } from './pipeline-tasks.mjs';

function editor(ctx) {
  const { page, expect, dialog, button, calls, readFixture, last, write } = ctx;
  const versions = button('模板版本');
  const save = button('保存草稿');
  const validate = button('校验草稿');
  const trial = button('隔离试运行');
  const publish = button('发布新版本');
  const name = dialog.getByLabel('模板名称', { exact: true });
  const threshold = dialog.getByLabel('最低置信度', { exact: true });
  const filter = dialog.getByLabel('筛选阈值', { exact: true });
  const lf = (key) => dialog.getByTestId(`lf-${key}`);
  const node = (id) => lf(`node-${id}`);
  const edge = (a, b) => lf(`edge-${a}-${b}`);
  const link = edge('person', 'publishEvent');
  const person = node('person');
  const inputs = dialog.getByTestId(/^lf-node-/);
  const connections = dialog.getByTestId(/^lf-edge-/);
  async function graph(id) {
    const graph = readFixture(id);
    await expect(lf('canvas')).toBeVisible();
    await expect(inputs).toHaveCount(graph.nodes.length);
    await expect(connections).toHaveCount(graph.edges.length);
    for (const item of graph.nodes) {
      await expect(node(item.id)).toHaveAttribute('data-x', String(item.x));
      await expect(node(item.id)).toHaveAttribute('data-y', String(item.y));
    }
    for (const { from, to } of graph.edges)
      await expect(edge(from, to)).toHaveCount(1);
    return graph;
  }
  async function status(complete) {
    await expect(lf('status')).toContainText(
      complete ? '编排完整' : '编排未完成',
    );
  }
  async function resume(list, detail, canvas) {
    const id = readFixture(list).items[0].draftId;
    const row = dialog.getByTestId('draft-row').filter({ hasText: id });
    await row.getByRole('button', { name: '继续编辑' }).click();
    await expect(lf('open')).toBeEnabled();
    expect(calls.at(-1).id).toBe(detail);
    await expect(name).toHaveValue(readFixture(detail).templateName);
    await lf('open').click();
    await expect(lf('canvas')).toBeVisible();
    expect(calls.at(-1).id).toBe(canvas);
    const model = await graph(canvas);
    await status(model.complete);
    expect(model.draftId).toBe(id);
    expect(model.version).toBe(readFixture(detail).version);
  }
  async function readOnlyGraph(id, release) {
    const model = await graph(id);
    expect(model.releaseId).toBe(release.releaseId);
    expect(model.templateName).toBe(release.templateName);
    await expect(dialog).toContainText('只读');
    await expect(dialog).toContainText(model.releaseId);
    await expect(dialog).toContainText(model.templateName);
    await expect(lf('library')).toHaveCount(0);
    await expect(lf('remove')).toHaveCount(0);
    await expect(save).toHaveCount(0);
    await expect(
      lf('canvas').locator('input:enabled:not([readonly])'),
    ).toHaveCount(0);
    return model;
  }
  async function open(direct) {
    const entry = direct ?? versions;
    await expect(entry).toBeEnabled();
    await entry.press('Enter');
    if (direct) {
      await expect(lf('canvas')).toBeVisible();
      await readOnlyGraph(
        'releaseCanvas',
        readFixture('draftsCanvasInitial').versions[0],
      );
      await lf('release-close').click();
      await expect(lf('canvas')).toHaveCount(0);
    }
    await expect(dialog.getByTestId('draft-row')).toHaveCount(1);
    await resume('draftsCanvasInitial', 'draftUpgrade', 'draftCanvas');
    await expect(threshold).toHaveValue(
      String(readFixture('draftUpgrade').confidenceMin),
    );
  }
  async function disconnect() {
    await link.click();
    await link.press('Delete');
    await expect(link).toHaveCount(0);
    await expect(connections).toHaveCount(2);
    await status(false);
  }
  async function arrange() {
    await lf('library').click();
    await lf('add-confidence').click();
    await expect(inputs).toHaveCount(5);
    await expect(connections).toHaveCount(2);
    await lf('layout').click();
    await lf('out-person').press('Enter');
    await lf('in-confidence').press('Enter');
    await lf('out-confidence').click();
    await lf('in-publishEvent').click();
    await status(true);
    await expect(connections).toHaveCount(4);
    await node('confidence').click();
    await expect(filter).toHaveValue('0.85');
    await person.click();
    await person.press('Shift+ArrowDown');
    await expect(person).toHaveAttribute('data-y', '160');
    await threshold.fill('0.75');
    await threshold.blur();
    await name.fill('入口人员检测');
    await name.blur();
    await expect(save).toBeEnabled();
  }
  async function drag() {
    const initial = readFixture('draftCanvas').nodes.find(
      (n) => n.id === 'person',
    );
    await person.evaluate((el) =>
      el.scrollIntoView({ block: 'center', inline: 'center' }),
    );
    const box = await person.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x + 24, y + 36, { steps: 6 });
    } finally {
      await page.mouse.up();
    }
    await expect(person).not.toHaveAttribute('data-y', String(initial.y));
    const moved = await person.getAttribute('data-y');
    await lf('undo').click();
    await graph('draftCanvas');
    await lf('redo').click();
    await expect(person).toHaveAttribute('data-y', moved);
    await lf('undo').click();
    await graph('draftCanvas');
  }
  function action(id, detail, canvas, prior) {
    const result = readFixture(id);
    const { draftId, version } = readFixture(prior);
    const meta = readFixture(detail);
    const model = readFixture(canvas);
    const command = last(id);
    const target = `/api/api/v1/vision/pipeline-templates/drafts/${draftId}`;
    expect(command.path).toBe(
      `${target}/${
        {
          saveCanvas: 'canvas',
          saveCanvasPartial: 'canvas',
          validateDraft: 'validate',
          trialCanvasPassed: 'trial',
          publishCanvas: 'publish',
        }[id]
      }`,
    );
    expect(last(detail).path).toBe(`${target}/detail`);
    expect(last(canvas).path).toBe(`${target}/canvas`);
    if (id === 'saveCanvas' || id === 'saveCanvasPartial') {
      const { templateName, nodes, edges } = model;
      write(id, { expectedVersion: version, templateName, nodes, edges });
      expect(result).toEqual(model);
    } else {
      write(id, { expectedVersion: version });
      expect(result).toEqual(meta);
      expect(model.nodes).toEqual(readFixture(prior).nodes);
      expect(model.edges).toEqual(readFixture(prior).edges);
    }
    expect(model.draftId).toBe(draftId);
    expect(meta.draftId).toBe(draftId);
    expect(model.state).toBe(meta.state);
    expect(model.templateName).toBe(meta.templateName);
    expect(model.version).toBe(version + 1);
    expect(meta.version).toBe(model.version);
  }
  return {
    versions,
    save,
    validate,
    trial,
    publish,
    name,
    threshold,
    filter,
    lf,
    node,
    person,
    connections,
    edge,
    graph,
    readOnlyGraph,
    status,
    resume,
    open,
    disconnect,
    arrange,
    drag,
    action,
  };
}

export async function canvas(ctx) {
  const {
    expect,
    page,
    calls,
    next,
    button,
    dialog,
    evidence,
    unlock,
    closed,
    readFixture,
    write,
  } = ctx;
  const {
    versions,
    save,
    validate,
    trial,
    publish,
    name,
    threshold,
    lf,
    node,
    person,
    connections,
    edge,
    graph,
    readOnlyGraph,
    resume,
    open,
    disconnect,
    arrange,
    drag,
    action,
  } = editor(ctx);
  const tasks = page.getByTestId('task');
  const direct = page.getByTestId('liteflow-open');
  let original;
  await next(async () => {
    await expect(tasks).toHaveCount(1);
    original = readFixture('tasksAdminRunning').items[0];
    await expect(tasks).toContainText(original.taskId);
    await expect(direct).toHaveAccessibleName('LiteFlow 插件编排');
    await open(direct);
  });
  await next(async () => {
    const before = calls.length;
    await drag();
    await disconnect();
    await arrange();
    await node('confidence').click();
    await node('confidence').press('Delete');
    await expect(node('confidence')).toHaveCount(0);
    await expect(connections).toHaveCount(2);
    await lf('undo').click();
    await expect(edge('person', 'confidence')).toHaveCount(1);
    await expect(edge('confidence', 'publishEvent')).toHaveCount(1);
    await person.click();
    await expect(threshold).toHaveValue('0.75');
    await expect(name).toHaveValue('入口人员检测');
    await expect(publish).toHaveCount(0);
    expect(calls).toHaveLength(before);
    await evidence('edit');
  });
  await next(async () => {
    await save.click();
    await unlock(
      'saveCanvas',
      dialog.locator('button').filter({ hasText: '保存草稿' }),
    );
    await expect(validate).toBeEnabled();
    action('saveCanvas', 'draftSaved', 'draftCanvasSaved', 'draftCanvas');
    await graph('draftCanvasSaved');
    await button('返回草稿列表').click();
    await expect(dialog.getByTestId('draft-row')).toHaveCount(2);
    await resume('drafts', 'draftSaved', 'draftCanvasSaved');
    await expect(threshold).toHaveValue('0.75');
    await node('confidence').click();
    await expect(dialog.getByLabel('筛选阈值', { exact: true })).toHaveValue(
      '0.85',
    );
  });
  await next(async () => {
    await validate.click();
    await expect(trial).toBeEnabled();
    action(
      'validateDraft',
      'draftValidated',
      'draftCanvasValidated',
      'draftCanvasSaved',
    );
    await expect(publish).toHaveCount(0);
    await trial.click();
    await expect(publish).toBeEnabled();
    action(
      'trialCanvasPassed',
      'detailCanvasPassed',
      'draftCanvasPassed',
      'draftCanvasValidated',
    );
    const samples = dialog.getByTestId('trial-sample');
    const proof = readFixture('detailCanvasPassed').trial;
    await expect(samples).toHaveCount(3);
    for (const [i, label] of ['无人', '有人', '无人'].entries())
      await expect(samples.nth(i)).toContainText(label);
    await expect(dialog).toContainText('出现 → 离开');
    await dialog.locator('summary').click();
    for (const value of [
      proof.graphSha256,
      proof.modelSha256,
      ...proof.samples.map((row) => row.sha256),
    ])
      await expect(dialog.locator('details')).toContainText(value);
    await samples.first().scrollIntoViewIfNeeded();
    await evidence('trial');
    await person.click();
    await person.press('ArrowDown');
    await expect(publish).toHaveCount(0);
    await expect(samples).toHaveCount(0);
    await lf('undo').click();
    await expect(publish).toBeEnabled();
  });
  await next(async () => {
    const count = calls.length;
    const prompt = page.locator('.ant-popconfirm:visible');
    await publish.click();
    await expect(prompt).toContainText(readFixture('draftSaved').templateName);
    await expect(prompt).toContainText('旧任务保持原版');
    await prompt.getByRole('button', { name: /取\s*消/ }).click();
    await expect(prompt).toBeHidden();
    expect(calls).toHaveLength(count);
    await publish.click();
    await expect(prompt).toBeVisible();
    await evidence('confirm');
    await prompt.getByRole('button', { name: '确认发布' }).click();
    await closed(direct);
    action(
      'publishCanvas',
      'detailCanvasPublished',
      'draftCanvasPublished',
      'draftCanvasPassed',
    );
    await expect(page.getByRole('status')).toContainText('单独配置新版本授权');
    const [current, historical] = readFixture('templatesAdminFullV2').items;
    expect(current.templateName).toBe(
      `${readFixture('draftCanvasPublished').templateName} v2`,
    );
    expect(historical.releaseId).toBe(original.releaseId);
    expect(historical.templateName).toBe(`${original.templateName}（历史）`);
    await expect(
      page.getByRole('heading', { name: current.templateName, exact: true }),
    ).toBeVisible();
    expect(current.releaseId).toBe(
      readFixture('detailCanvasPublished').publishedReleaseId,
    );
    expect(current.releaseId).not.toBe(original.releaseId);
    await expect(page.getByTestId('grant')).toHaveCount(0);
    await expect(tasks).toContainText(original.taskId);
    await expect(tasks).toContainText(original.templateName);
    expect(calls.filter((c) => c.id === 'tasksAdminRunning')).toHaveLength(2);
  });
  await next(async () => {
    await versions.click();
    const copyButton = button('复制为新模板');
    const upgrade = button('升级此模板');
    await expect(copyButton).toBeEnabled();
    await expect(upgrade).toBeEnabled();
    const [current, old] = readFixture('draftsCanvasPublished').versions;
    expect(current.current).toBe(true);
    expect(old.current).toBe(false);
    expect(old.releaseId).toBe(original.releaseId);
    for (const [release, id, shot] of [
      [current, 'releaseCanvasV2', 'published'],
      [old, 'releaseCanvas', 'historical'],
    ]) {
      await lf(`release-${release.releaseId}`).click();
      await expect.poll(() => calls.at(-1).id).toBe(id);
      const model = await readOnlyGraph(id, release);
      // A historical viewer must not silently use the selected current source.
      await expect(lf('release-close')).toBeEnabled();
      if (release.current) {
        await expect(copyButton).toBeEnabled();
        await expect(upgrade).toBeEnabled();
      } else {
        await expect(copyButton).toBeDisabled();
        await expect(upgrade).toBeDisabled();
      }
      const saved = readFixture(
        release.current ? 'draftCanvasPublished' : 'draftCanvas',
      );
      expect(model.nodes).toEqual(saved.nodes);
      expect(model.edges).toEqual(saved.edges);
      await person.scrollIntoViewIfNeeded();
      await evidence(shot);
    }
    await lf('release-close').click();
    await expect(lf('canvas')).toHaveCount(0);
    await expect(copyButton).toBeEnabled();
    await expect(upgrade).toBeEnabled();
    await copyButton.click();
    await expect(lf('open')).toBeEnabled();
    write('copyCanvasV2', {
      mode: 'COPY',
      sourceReleaseId: current.releaseId,
      idempotencyKey: expect.stringMatching(/^[!-~]{1,128}$/),
    });
    await lf('open').click();
    await expect(lf('canvas')).toBeVisible();
    const copy = await graph('draftCanvasCopy');
    expect(copy.draftId).toBe(readFixture('detailCanvasCopy').draftId);
    expect(copy.draftId).not.toBe(readFixture('draftCanvas').draftId);
    expect(copy.nodes).toEqual(readFixture('releaseCanvasV2').nodes);
    expect(copy.edges).toEqual(readFixture('releaseCanvasV2').edges);
    await page.keyboard.press('Escape');
    await closed(versions);
  });
  await next(() => terminalTask(ctx, original));
}

export async function canvasRecovery(ctx) {
  const {
    expect,
    dialog,
    button,
    page,
    calls,
    next,
    readFixture,
    last,
    write,
    evidence,
  } = ctx;
  const {
    open,
    lf,
    person,
    node,
    edge,
    save,
    validate,
    publish,
    trial,
    filter,
    threshold,
    disconnect,
    arrange,
    graph,
    status,
    resume,
    action,
  } = editor(ctx);
  await next(async () => {
    await open();
    const count = calls.length;
    await disconnect();
    await lf('out-person').click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(edge('person', 'publishEvent')).toHaveCount(0);
    await person.click();
    await threshold.fill('1.2');
    await save.click();
    await expect(threshold).toBeFocused();
    await expect(
      dialog.getByRole('alert').filter({ hasText: '0 到 1' }),
    ).toBeVisible();
    await threshold.fill(String(readFixture('draftUpgrade').confidenceMin));
    await threshold.blur();
    expect(calls).toHaveLength(count);
    await evidence('partial');
  });
  await next(async () => {
    await save.click();
    const retry = button('重新读取草稿');
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(dialog).toContainText('操作未确认');
    await expect(
      dialog.getByRole('alert').filter({ hasText: '操作未确认' }),
    ).toBeInViewport({ ratio: 1 });
    expect(last('draft503').method).toBe('GET');
    await expect(publish).toHaveCount(0);
    await evidence('pending');
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(validate).toBeDisabled();
    action(
      'saveCanvasPartial',
      'detailCanvasPartial',
      'draftCanvasPartial',
      'draftCanvas',
    );
    await status(false);
    await graph('draftCanvasPartial');
    await expect(trial).toHaveCount(0);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  await next(async () => {
    await button('返回草稿列表').click();
    await expect(dialog.getByTestId('draft-row')).toHaveCount(1);
    await resume(
      'draftsCanvasPartial',
      'detailCanvasPartial',
      'draftCanvasPartial',
    );
    await expect(validate).toBeDisabled();
    await arrange();
    await node('confidence').click();
    await filter.fill('0.95');
    await filter.blur();
    await save.click();
    await expect(lf('conflict')).toBeVisible();
    const remote = readFixture('draftCanvasRepaired');
    const local = last('saveCanvas409').body;
    const { nodes, edges, templateName } = remote;
    write('saveCanvas409', {
      expectedVersion: readFixture('draftCanvasPartial').version,
      templateName,
      edges,
      nodes: nodes.map((n) =>
        n.id === 'confidence' ? { ...n, config: { confidenceMin: 0.95 } } : n,
      ),
    });
    expect(local.nodes).not.toEqual(remote.nodes);
    await node('confidence').click();
    await expect(filter).toHaveValue('0.95');
    await expect(publish).toHaveCount(0);
    await lf('conflict').scrollIntoViewIfNeeded();
    await evidence('conflict');
  });
  await next(async () => {
    const count = calls.length;
    await lf('restore').click();
    await expect(lf('conflict')).toHaveCount(0);
    await graph('draftCanvasRepaired');
    await node('confidence').click();
    await expect(filter).toHaveValue('0.85');
    await expect(validate).toBeEnabled();
    expect(calls).toHaveLength(count);
    await lf('reload').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('alert')).toContainText('访问权限已失效');
    await expect(button('模板版本')).toHaveCount(0);
    await expect(page.getByTestId('liteflow-open')).toHaveCount(0);
    await expect(page.getByTestId('grant')).toHaveCount(0);
    await expect(page.getByTestId('lf-canvas')).toHaveCount(0);
  });
}
