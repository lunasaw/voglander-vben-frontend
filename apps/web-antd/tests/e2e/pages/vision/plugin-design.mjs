// Drive the real catalog and ports. Only the broker may supply HTTP responses.
const paths = {
  Capture: ['北门图像采集', '园区北门', 10, 'source store'],
  Metric: [
    '地库亮度巡检',
    '地库入口',
    15,
    'source store brightness threshold report',
  ],
  Contrast: ['大厅对比度', '大厅东侧', 20, 'source store contrast report'],
  Python: [
    '装卸区人员告警',
    '装卸平台',
    5,
    'source store yolo confidence event',
  ],
};
const kind = {
  source: 'zlm.getSnap',
  store: 'image.asset.store',
  brightness: 'image.brightness',
  contrast: 'image.contrast',
  threshold: 'metric.threshold',
  report: 'metric.reporter',
  yolo: 'yolo.person',
  confidence: 'person.confidence',
  event: 'event.reporter',
};

function editor(ctx, type) {
  const {
    at,
    button,
    calls,
    expect,
    narrow,
    page,
    readFixture,
    scenario,
    waitFor,
  } = ctx;
  const [name, channel, seconds, route] = paths[type];
  const order = route.split(' ');
  const node = (id) => at(`node-${id}`);
  const edge = (from, to) => at(`edge-${from}-${to}`);
  const nodes = page.getByTestId(/^flow-node-/);
  const edges = page.getByTestId(/^flow-edge-/);
  const catalog = () => readFixture(scenario.responses[0]);
  const plugin = (id) =>
    catalog().plugins.find((p) => p.kind === kind[id] && p.available);
  const check = button('检查任务');
  const submit = button('创建并启动');
  const review = at('review');
  const close = async () => {
    if (narrow) await button(/完\s*成/).click();
  };
  async function fill(alreadyOpen = false) {
    if (narrow && !alreadyOpen) await button('任务设置').click();
    await at('name').fill(name);
    await at('channel').click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: channel })
      .click();
    await at('interval').fill(String(seconds));
    await at('interval').press('Tab');
    await expect(at('name')).toHaveValue(name);
    await expect(at('interval')).toHaveValue(String(seconds));
    await close();
  }
  async function add(id, key = false) {
    if (narrow) await button('添加插件').click();
    const item = at(`add-${plugin(id).pluginId}`);
    await (key ? item.press('Enter') : item.click());
    await expect(node(id)).toHaveAttribute(
      'data-plugin-id',
      plugin(id).pluginId,
    );
    if (narrow) await expect(at('catalog')).toBeHidden();
  }
  async function connect(from, to, key = false) {
    const out = at(`out-${from}`);
    const input = at(`in-${to}`);
    await expect(out).toHaveAttribute('data-port', plugin(from).output);
    await expect(input).toHaveAttribute('data-port', plugin(to).input);
    if (key) {
      await out.press('Enter');
      await input.press('Space');
    } else {
      await out.click();
      await input.click();
    }
    await expect(edge(from, to)).toHaveCount(1);
  }
  async function compose() {
    await expect(nodes).toHaveCount(0);
    await fill();
    for (const id of order) await add(id);
    await expect(nodes).toHaveCount(order.length);
    await expect(edges).toHaveCount(0);
    for (let i = 1; i < order.length; i++)
      await connect(order[i - 1], order[i], type === 'Contrast');
    await expect(edges).toHaveCount(order.length - 1);
  }
  async function validate(count = 1) {
    await check.click();
    const result = `flowValid${type}`;
    const { body } = await waitFor(result, count);
    await expect(review).toBeVisible();
    await expect(review).toContainText(name);
    await expect(review).toContainText(channel);
    expect(readFixture(result).order).toEqual(order);
    const selected = catalog().channels.find((c) => c.channelName === channel);
    expect(body).toEqual({
      taskName: name,
      deviceId: selected.deviceId,
      channelId: selected.channelId,
      intervalSeconds: seconds,
      graph: expect.any(Object),
    });
    expect(Object.keys(body.graph).toSorted()).toEqual(['edges', 'nodes']);
    expect(body.graph.nodes).toHaveLength(order.length);
    for (const id of order) {
      const p = plugin(id);
      const config = Object.fromEntries(
        p.parameters.map((field) => [
          field.key,
          field.key === 'threshold' ? 75 : field.defaultValue,
        ]),
      );
      expect(body.graph.nodes.find((n) => n.id === id)).toEqual({
        id,
        kind: p.kind,
        pluginId: p.pluginId,
        version: p.version,
        instanceId: p.instanceId,
        x: expect.any(Number),
        y: expect.any(Number),
        config,
      });
      await expect(review).toContainText(p.name);
    }
    expect(body.graph.edges).toHaveLength(order.length - 1);
    for (const [i, to] of order.slice(1).entries()) {
      const from = order[i];
      expect(body.graph.edges).toContainEqual({
        from,
        to,
        fromPort: plugin(from).output,
        toPort: plugin(to).input,
      });
    }
    await expect(review.getByRole('listitem')).toContainText(
      order.map((id) => plugin(id).name),
    );
    expect(calls.at(-1).id).toBe(result);
    return body;
  }
  async function create(draft, held = false) {
    await submit.click();
    const key = `flowCreate${type}`;
    const { body } = await waitFor(key);
    expect(body).toEqual({
      requestId: expect.stringMatching(/^[\w-]{16,96}$/),
      task: draft,
    });
    if (held) {
      await page.keyboard.press('Escape');
      await expect(review).toBeVisible();
      const pending = page
        .getByRole('dialog')
        .getByRole('button', { name: /创建并启动/ });
      await expect(pending).toHaveClass(/ant-btn-loading/);
      await expect(button(/取\s*消/)).toBeDisabled();
      await expect(pending).toBeDisabled();
      await pending.press('Enter');
      expect(calls.at(-1).id).toBe(key);
      await ctx.release(key);
    }
  }
  async function saved(state = type) {
    const created = readFixture(`flowCreate${type}`);
    const detail = `flowDetail${state}`;
    const { query } = await waitFor(detail);
    expect(query).toEqual({ executionId: created.executionId });
    const { task, graph, selectedExecutionId, records } = readFixture(detail);
    expect([task.taskId, task.releaseId, selectedExecutionId]).toEqual([
      created.taskId,
      created.releaseId,
      created.executionId,
    ]);
    const submitted = calls.find((c) => c.id === `flowCreate${type}`).body.task;
    const { graph: sent, ...fields } = submitted;
    expect(task).toMatchObject(fields);
    expect(graph.nodes).toEqual(sent.nodes);
    const bySource = (a, b) => a.from.localeCompare(b.from);
    expect(graph.edges.toSorted(bySource)).toEqual(
      sent.edges.toSorted(bySource),
    );
    const list = await waitFor(`flowList${state}`);
    expect(list.query).toEqual({ pageNum: '1', pageSize: '20' });
    await expect(ctx.tab('任务运行')).toHaveAttribute('aria-selected', 'true');
    await expect(at('runtime')).toContainText(name);
    await expect(at(`execution-${created.executionId}`)).toBeVisible();
    for (const n of graph.nodes)
      await expect(at(`binding-${n.id}`)).toHaveAttribute(
        'data-plugin-id',
        n.pluginId,
      );
    await expect(page.getByTestId(/^flow-record-/)).toHaveCount(records.length);
    return records;
  }
  async function revealRecord(record) {
    const item = at(`record-${record.invocationId}`);
    await ctx.center(item);
    // Verify the end of the timestamp remains visible beside the floating BackTop.
    await expect
      .poll(() =>
        item.locator('.timing small').evaluate((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          const line = [...text.getClientRects()].at(-1);
          return (
            line &&
            el.contains(
              document.elementFromPoint(
                line.right - 1,
                line.top + line.height / 2,
              ),
            )
          );
        }),
      )
      .toBe(true);
  }
  async function result() {
    const records = await saved();
    const last = records.at(-1);
    await expect(at(`record-${last.invocationId}`)).toContainText(last.summary);
    if (type === 'Metric' || type === 'Contrast') {
      const analysis = type === 'Metric' ? 'brightness' : 'contrast';
      expect(last.metric).toBe(analysis);
      await expect(at(`record-${last.invocationId}`)).toContainText(
        plugin('report').name,
      );
      if (type === 'Contrast')
        await expect(at(`record-${last.invocationId}`)).not.toContainText(
          /亮度|阈值/,
        );
      expect(last.threshold).toBe(type === 'Metric' ? 75 : undefined);
      await at(`record-${last.invocationId}`).click();
      await expect(at('binding-report')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(at('runtime')).toContainText(String(last.value));
      await revealRecord(last);
    }
  }
  return {
    add,
    check,
    close,
    compose,
    connect,
    create,
    edge,
    edges,
    fill,
    node,
    nodes,
    result,
    revealRecord,
    review,
    saved,
    submit,
    validate,
  };
}

async function move(ctx, control) {
  const { page, expect, button, narrow } = ctx;
  const source = control.node('source');
  if (narrow) await source.press('ArrowDown');
  else {
    await source.scrollIntoViewIfNeeded();
    const start = await source.boundingBox();
    await page.mouse.move(start.x + 35, start.y + 24);
    await page.mouse.down();
    await page.mouse.move(start.x + 53, start.y + 65, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const box = await source.boundingBox();
        return box.y;
      })
      .toBeGreaterThan(start.y + 15);
  }
  await button(/撤\s*销/).click();
  await expect(button(/重\s*做/)).toBeEnabled();
  await button(/重\s*做/).click();
  await button('自动布局').click();
  await control.edge('brightness', 'threshold').click();
  await button('断开连接').click();
  await expect(control.edges).toHaveCount(3);
  await control.connect('brightness', 'threshold');
  await control.node('threshold').click();
  const param = page.getByLabel('低值阈值', { exact: true });
  await expect(param).toHaveValue('60');
  await param.fill('75');
  await param.press('Tab');
  await expect(param).toHaveValue('75');
  await control.close();
}

async function validation(ctx) {
  const {
    button,
    at,
    calls,
    capture,
    check,
    expect,
    page,
    readFixture,
    waitFor,
  } = ctx;
  const form = editor(ctx, 'Python');
  await check(0, async () => {
    await form.check.press('Enter');
    await expect(at('name')).toBeFocused();
    await expect(page.getByText(/请填写 1 至 64/).first()).toBeVisible();
    await capture('invalid');
    await form.fill(true);
    await form.add('source', true);
    await form.add('store', true);
    await form.check.click();
    await expect(page.getByText(/未连接到完整/).first()).toBeVisible();
    expect(calls).toHaveLength(1);
    await form.close();
    await form.node('store').press('Enter');
    await button('删除节点').press('Enter');
    await expect(form.node('store')).toHaveCount(0);
    await button(/撤\s*销/).click();
    await expect(form.nodes).toHaveCount(2);
    await button('自动布局').click();
  });
  await check(1, async () => {
    await form.node('store').press('Delete');
    await form.node('source').press('Delete');
    await expect(form.nodes).toHaveCount(0);
    await button('人员检测').click();
    await expect(form.nodes).toHaveCount(5);
    await expect(form.edges).toHaveCount(4);
    await form.node('confidence').click();
    const value = page.getByLabel('最低置信度', { exact: true });
    await value.fill('0.9');
    await value.press('Tab');
    await form.close();
    await form.check.click();
    const { body } = await waitFor('flowInvalidChannel');
    expect(
      body.graph.nodes.find((n) => n.id === 'confidence').config.confidenceMin,
    ).toBe(0.9);
    await expect(
      page
        .getByText(readFixture('flowInvalidChannel').issues[0].message)
        .first(),
    ).toBeVisible();
    await expect(form.review).toBeHidden();
  });
  await check(2, async () => {
    await expect(at('name')).toHaveValue(paths.Python[0]);
    await at('channel').click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: '园区北门' })
      .click();
    await form.close();
    await form.check.click();
    const { body } = await waitFor('flowInvalidBinding');
    expect(body.channelId).toBe(
      readFixture('flowCatalog').channels[0].channelId,
    );
    await expect(
      page
        .getByText(readFixture('flowInvalidBinding').issues[0].message)
        .first(),
    ).toBeVisible();
    await expect(form.node('yolo')).toHaveAttribute('aria-pressed', 'true');
    await expect(form.nodes).toHaveCount(5);
    await expect(form.submit).toBeHidden();
    await capture('binding');
  });
}

async function recovery(ctx) {
  const { calls, capture, check, expect, page, waitFor } = ctx;
  const form = editor(ctx, 'Contrast');
  let conflict;
  await check(0, async () => {
    await form.compose();
    const draft = await form.validate();
    await form.submit.click();
    ({ body: conflict } = await waitFor('flowCreate409'));
    expect(conflict.task).toEqual(draft);
    await expect(page.getByText(/创建冲突/)).toBeVisible();
    await expect(form.nodes).toHaveCount(4);
    await expect(form.edges).toHaveCount(3);
    await capture('conflict');
  });
  await check(1, async () => {
    const draft = await form.validate(2);
    expect(draft).toEqual(conflict.task);
    await form.submit.click();
    const { body: pending } = await waitFor('flowCreate503');
    expect(pending.task).toEqual(draft);
    expect(pending.requestId).not.toBe(conflict.requestId);
    await expect(form.review).toContainText('创建结果未确认');
    expect(calls.at(-1).id).toBe('flowCreate503');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '重试创建' })
      .click();
    const { body } = await waitFor('flowCreateContrast');
    expect(body).toEqual(pending);
    await form.result();
    await capture('recovered');
  });
}

export async function design(ctx) {
  const {
    at,
    button,
    capture,
    check,
    expect,
    id,
    narrow,
    page,
    readFixture,
    waitFor,
  } = ctx;
  if (id === 'flowValidate') return validation(ctx);
  if (id === 'flowRecover') return recovery(ctx);
  const type = id.slice(4);
  const form = editor(ctx, type);
  await check(0, async () => {
    await expect(at('canvas')).toBeVisible();
    await expect(form.nodes).toHaveCount(0);
    if (type === 'Capture' || type === 'Python') {
      if (type === 'Capture') await capture('blank');
      if (narrow) await button('添加插件').click();
      const unavailable = readFixture(ctx.scenario.responses[0]).plugins.find(
        (p) => p.runtime === 'PYTHON' && !p.available,
      );
      await expect(at('catalog')).toContainText(unavailable.reason);
      if (type === 'Capture')
        await expect(at(`add-${unavailable.pluginId}`)).toBeDisabled();
      if (narrow) {
        await at('catalog').getByRole('button').first().focus();
        await page.keyboard.press('Escape');
        await expect(at('catalog')).toBeHidden();
      }
    }
    await form.compose();
    if (type === 'Python') {
      await form.node('yolo').click();
      const worker = readFixture('flowCatalog').plugins.find(
        (p) => p.runtime === 'PYTHON' && p.available,
      );
      await expect(at('inspector')).toContainText(worker.version);
      await expect(at('inspector')).toContainText(worker.instanceId);
      await capture('binding');
      await form.close();
    }
  });
  if (type === 'Metric')
    await check(1, async () => {
      await move(ctx, form);
      await expect(form.edges).toHaveCount(4);
      if (!narrow) {
        await expect(button('100%')).toBeVisible();
        await expect(form.nodes).toHaveCount(5);
        for (const item of [
          ...(await form.nodes.all()),
          ...(await form.edges.all()),
        ]) {
          await expect(item).toBeInViewport({ ratio: 1 });
        }
      }
      await capture('edited');
    });
  await check(type === 'Metric' ? 2 : 1, async () => {
    const draft = await form.validate();
    if (type === 'Metric') {
      await expect(form.review).toContainText('75');
      await capture('review');
    }
    await form.create(draft, type === 'Capture');
    if (type !== 'Capture') await form.result();
    if (type === 'Contrast') await capture('contrast');
    if (type === 'Metric') await capture('result');
  });
  if (type === 'Capture')
    await check(2, async () => {
      const records = await form.saved('Queued');
      expect(records).toHaveLength(0);
      await expect(at('runtime')).toContainText(/排队|待执行/);
      await expect(at('runtime')).not.toContainText('图像已入库');
      await ctx.center(at('runtime').getByText(/已受理.*排队/));
      await capture('queued');
      await button(/刷\s*新/).click();
      await form.result();
      await expect(at('worker')).toBeHidden();
      const last = readFixture('flowDetailCapture').records.at(-1);
      await form.revealRecord(last);
      await capture('stored');
    });
  if (type === 'Python')
    await check(2, async () => {
      const { records } = readFixture('flowDetailPython');
      const invocation = records.find((r) => r.nodeId === 'yolo');
      const call = at(`record-${invocation.invocationId}`);
      await call.click();
      await expect(at('binding-yolo')).toHaveAttribute('aria-pressed', 'true');
      await expect(call).toHaveAttribute('aria-pressed', 'true');
      await waitFor('flowInstanceRunning');
      await expect(at('worker')).toContainText(invocation.instanceId);
      await expect(at('worker')).toContainText('影响 2 个活动任务');
      await ctx.center(at('worker').getByRole('button', { name: '刷新实例' }));
      await capture('worker');
    });
}
