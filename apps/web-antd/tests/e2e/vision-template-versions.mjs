// Isolated, dual-viewport VisionPipeline checks using the same build, login, broker and
// frozen responses as the registered P0 cases. The original page fixtures remain intact.
// Run without options for the 10 template cases, or with --recovery for the
// ten #567 conflict, authorization and label cases. Both modes accept
// --dry-run or --case <scenario>, and keep their own reports and screenshots.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { bindPage, loadApifox } from './apifox.mjs';
import { renderingInfo } from './page-browser.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { digest, inspectPages, viewports } from './page-suite.mjs';
import { accessCases } from './pages/access.mjs';
import { launchOptions, runCase } from './pages/runtime.mjs';
import { pipelineControls } from './pages/vision/VisionPipeline/flow.mjs';
import { recoveryJobs } from './vision-pipeline-recovery.mjs';

process.umask(0o077);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const reports = join(root, '.page-reports');
const snapshot = loadApifox();
const suite = inspectPages(join(root, 'apps/web-antd'), accessCases, {
  readImages: false,
});
const pageId = 'VisionPipeline';
const target = suite.pages.find((p) => p.route.id === pageId);
assert.ok(target && !suite.registry.deferredPages[pageId]);
const path = '/api/v1/vision/pipeline-templates';
const collection = `${path}/drafts`;
const responses = {};
function bind(id, method, url, match = {}, key = id) {
  const result = snapshot.response(`page:${pageId}:${key}`, method, url);
  assert.ok(!result.apifox.replayOnly && !responses[id], id);
  if (result.text !== undefined) {
    assert.equal(result.contentType, 'image/jpeg');
    result.base64 = result.text;
    delete result.text;
  }
  responses[id] = { method, path: `/api${url}`, ...match, ...result };
  return result.body?.data;
}
const paging = { query: { pageNum: '1', pageSize: '20' } };
for (const key of [
  'draftsEmpty',
  'draftsCopy',
  'drafts',
  'draftsV2',
  'drafts403',
])
  bind(key, 'GET', collection, paging);
const {
  items: [saved, copy],
  versions: [original],
} = responses.drafts.body.data;
const [next] = responses.draftsV2.body.data.versions;
for (const key of ['copyDraft503', 'copyDraft', 'upgradeDraft']) {
  bind(key, 'POST', collection, {
    request: {
      mode: key === 'upgradeDraft' ? 'UPGRADE' : 'COPY',
      sourceReleaseId: original.releaseId,
    },
  });
}
const draftPath = `${collection}/${saved.draftId}`;
bind('draftCopied', 'GET', `${collection}/${copy.draftId}/detail`);
for (const key of [
  'draftUpgrade',
  'draftSaved',
  'draftValidated',
  'draftTested',
  'draftTrialFailed',
  'draftPublished',
])
  bind(key, 'GET', `${draftPath}/detail`);
for (const [action, version, keys] of [
  ['save', 1, ['saveDraft', 'saveDraft409']],
  ['validate', 2, ['validateDraft']],
  ['trial', 3, ['trialDraft503', 'trialDraft', 'trialFailed']],
  ['publish', 4, ['publishDraft', 'publishDraft409', 'publishDraft503']],
]) {
  for (const key of keys) {
    const exactRequest = { expectedVersion: version };
    if (action === 'save')
      Object.assign(exactRequest, {
        templateName: key === 'saveDraft' ? saved.templateName : '本地未保存',
        confidenceMin: saved.confidenceMin,
      });
    bind(key, 'POST', `${draftPath}/${String(action)}`, {
      exactRequest,
      hold: key === 'publishDraft',
    });
  }
}
for (const key of [
  'templatesAdminFull',
  'templatesAdminFullV2',
  'templatesHistoryUse',
  'templatesHistoryReview',
  'templatesBothUse',
])
  bind(key, 'GET', path);
bind('grantsEmpty', 'GET', `${path}/${next.releaseId}/grants`);
bind('channels', 'GET', `${path}/${next.releaseId}/channels`);
for (const key of [
  'templatesEmpty',
  'grantsBoth',
  'revoke',
  'grantsReview',
  'users',
  'devices',
  'deviceChannels',
  'grant',
  'tasksEmpty',
  'tasks',
  'tasksPaused',
  'tasksStopping',
  'tasksStopped',
  'tasksReview',
  'events',
  'original',
  'original403',
]) {
  const {
    method,
    path: url,
    query,
    exactRequest,
  } = target.contract.responses[key];
  bind(key, method, url.slice(4), {
    query,
    ...(exactRequest ? { exactRequest } : {}),
  });
}
const control = target.contract.responses.control;
for (const action of ['PAUSE', 'RESUME', 'STOP'])
  bind(
    action,
    control.method,
    control.path.slice(4),
    { exactRequest: { action } },
    'control',
  );

// Capture first so a clipped control is still visible in the failure report.
// A page shell may hide overflow even when document.scrollWidth looks normal.
async function checkReleaseLayout({ page, expect, measure, width }, id) {
  const picker = page
    .locator('.ant-select')
    .filter({ has: page.locator('#pipeline-release') });
  const template = page.locator('.ant-card').filter({ has: picker });
  const tasks = page.getByTestId('task');
  const actions = page.getByTestId('organize-open');
  const list = page.locator('.ant-card').filter({ has: actions });
  const targets = [
    ['document', page.locator('html')],
    ['release', picker],
    ['template', template],
    ['task-list', list],
    ['organize', actions],
    ['start', page.getByRole('button', { name: '新建检测任务', exact: true })],
    ['batch', page.getByTestId('batch-open')],
  ];
  if (id === 'version-switch') targets.push(['task', tasks.first()]);
  else
    targets.push([
      'authorize',
      page.getByRole('button', { name: '添加授权', exact: true }),
    ]);
  const overflow = [];
  for (const [name, element] of targets) {
    await expect(element).toBeVisible();
    const bounds = await element.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      let end = window.innerWidth;
      let start = 0;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX === 'visible') continue;
        const x = p.getBoundingClientRect().left + p.clientLeft;
        start = Math.max(start, x);
        end = Math.min(end, x + p.clientWidth);
      }
      return {
        left,
        right,
        start,
        end,
        excess: el.scrollWidth - el.clientWidth,
      };
    });
    for (const [key, value] of Object.entries(bounds))
      measure(`${name}-${key}`, value);
    if (
      bounds.left < bounds.start - 1 ||
      bounds.right > Math.min(width, bounds.end) + 1 ||
      bounds.excess > 1
    )
      overflow.push(name);
  }
  expect(
    overflow,
    `Horizontally clipped at ${width}px: ${overflow.join(', ')}`,
  ).toEqual([]);
}

const jobs = [];
function scene(id, role, sequence, steps, check) {
  const login = target.cases.find((c) => c.id === role);
  const { globalResponses } = bindPage(
    snapshot,
    pageId,
    login,
    target.contract,
  );
  const scenario = {
    ...login,
    id,
    responses: sequence,
    steps,
    snapshots: [id],
  };
  const run = async (ctx) => {
    const controls = pipelineControls(ctx);
    const { expect: verify, page, calls } = ctx;
    const { button, dialog, closed, checkWidth } = controls;
    const versions = button('模板版本');
    const name = dialog.getByLabel('模板名称', { exact: true });
    const threshold = dialog.getByLabel('最低置信度', { exact: true });
    const grants = page.getByTestId('grant');
    const tasks = page.getByTestId('task');
    const trial = button('隔离试运行');
    const publish = button('发布新版本');
    const noStart = async () => {
      await verify(button('新建检测任务')).toHaveCount(0);
      await verify(versions).toHaveCount(0);
      await verify(button('添加授权')).toHaveCount(0);
    };
    async function chooseRelease(row) {
      const input = page.getByLabel('选择发布版', { exact: true });
      await input.fill(row.releaseId);
      await verify(
        page.locator(
          '.ant-select-dropdown:visible .ant-select-item-option-content',
        ),
      ).toHaveCount(1);
      await input.press('Enter');
      await verify(input).toHaveAttribute('aria-expanded', 'false');
    }
    async function validate() {
      await versions.click();
      const rows = dialog.getByTestId('draft-row');
      await verify(rows).toHaveCount(2);
      await verify(rows.first()).toContainText(saved.templateName);
      await verify(rows.last()).toContainText(copy.templateName);
      await rows.first().getByRole('button', { name: '继续编辑' }).click();
      await verify(name).toHaveValue(saved.templateName);
      await verify(threshold).toHaveValue(String(saved.confidenceMin));
      await verify(trial).toHaveCount(0);
      await verify(publish).toHaveCount(0);
      await button('校验草稿').click();
      await verify(trial).toBeEnabled();
      await verify(dialog).toContainText('校验通过');
    }
    async function testDraft() {
      await trial.click();
      await verify(publish).toBeEnabled();
      const samples = dialog.getByTestId('trial-sample');
      await verify(samples).toHaveCount(3);
      await verify(samples.nth(0)).toContainText('无人');
      await verify(samples.nth(1)).toContainText('有人');
      await verify(samples.nth(2)).toContainText('无人');
      await verify(dialog).toContainText('出现 → 离开');
      await dialog.locator('summary').click();
      const { trial: proof } = ctx.readFixture('draftTested');
      for (const digest of [
        proof.graphSha256,
        proof.modelSha256,
        ...proof.samples.map((row) => row.sha256),
      ])
        await verify(dialog.locator('details')).toContainText(digest);
      await checkWidth(dialog);
    }
    async function confirm() {
      await publish.click();
      const question = page.locator('.ant-popconfirm:visible');
      await verify(question).toContainText(saved.templateName);
      await verify(question).toContainText('旧任务保持原版');
      await button('确认发布').click();
    }
    let i = 0;
    const step = (fn) =>
      ctx.step(steps[i++], async () => {
        await fn();
        if (i !== steps.length) return;
        controls.received(...sequence);
        for (const call of calls) {
          verify(call.query).toEqual(responses[call.id].query ?? {});
          if (call.method === 'GET') verify(call.body).toBeUndefined();
          if (call.path === `/api${collection}` && call.method === 'POST')
            verify(call.body).toEqual({
              ...responses[call.id].request,
              idempotencyKey: verify.stringMatching(/^[!-~]{1,128}$/),
            });
        }
        await ctx.capture(id);
        if (id === 'version-grants' || id === 'version-switch')
          await checkReleaseLayout(ctx, id);
      });
    await check({
      ...ctx,
      ...controls,
      versions,
      step,
      name,
      threshold,
      grants,
      tasks,
      validate,
      testDraft,
      trial,
      publish,
      confirm,
      chooseRelease,
      noStart,
      closed,
    });
  };
  jobs.push({ scenario, run, globalResponses, contract: { responses } });
}
const admin = ['templatesAdminFull', 'grantsBoth', 'tasksEmpty'];
const validateDraft = [
  'drafts',
  'draftSaved',
  'validateDraft',
  'draftValidated',
];
const tested = ['trialDraft', 'draftTested'];

scene(
  'version-upgrade',
  'admin',
  [
    ...admin,
    'draftsEmpty',
    'copyDraft503',
    'copyDraft',
    'draftCopied',
    'draftsCopy',
    'upgradeDraft',
    'draftUpgrade',
    'saveDraft',
    'draftSaved',
    ...validateDraft,
    'trialDraft503',
    'draftValidated',
    ...tested,
    'publishDraft',
    'draftPublished',
    'templatesAdminFullV2',
    'grantsEmpty',
    'tasksEmpty',
    'draftsV2',
    'draftCopied',
  ],
  [
    '复制失败后手动同键重试',
    '校验名称和阈值并保存升级稿',
    '重开回填，隔离故障后重试',
    '取消确认后再发布并回读授权',
    '来源升级后独立副本不变',
  ],
  async ({
    step,
    versions,
    dialog,
    expect,
    button,
    calls,
    name,
    threshold,
    closed,
    validate,
    trial,
    publish,
    testDraft,
    confirm,
    waitFor,
    page,
    width,
    release,
    grants,
    checkWidth,
  }) => {
    const copyButton = button('复制为新模板');
    const save = button('保存草稿');
    await step(async () => {
      await expect(button('新建检测任务')).toBeEnabled();
      await versions.press('Enter');
      await expect(dialog).toContainText('暂无未发布草稿');
      await copyButton.click();
      await expect(dialog).toContainText('操作未确认');
      await copyButton.click();
      await expect(dialog).toContainText('独立副本');
      await expect(name).toHaveValue(copy.templateName);
      expect(calls.find((c) => c.id === 'copyDraft503').body).toEqual(
        calls.find((c) => c.id === 'copyDraft').body,
      );
      await page.keyboard.press('Escape');
      await closed(versions);
    });
    await step(async () => {
      await versions.click();
      await expect(dialog.getByTestId('draft-row')).toHaveCount(1);
      await button('升级此模板').click();
      await expect(dialog).toContainText('目标 v2');
      await name.fill(' ');
      await save.click();
      await expect(name).toBeFocused();
      await expect(dialog.getByRole('alert')).toContainText('首尾空白');
      await name.fill(saved.templateName);
      await threshold.fill('1.2');
      await save.click();
      await expect(threshold).toBeFocused();
      await expect(dialog.getByRole('alert')).toContainText('0 到 1');
      expect(calls.filter((c) => c.id === 'saveDraft')).toHaveLength(0);
      await threshold.fill(String(saved.confidenceMin));
      await save.click();
      await expect(dialog).toContainText('修订 2');
      await expect(button('校验草稿')).toBeEnabled();
      await expect(publish).toHaveCount(0);
      expect(
        calls.find((c) => c.id === 'copyDraft').body.idempotencyKey,
      ).not.toEqual(
        calls.find((c) => c.id === 'upgradeDraft').body.idempotencyKey,
      );
      await page.keyboard.press('Escape');
      await closed(versions);
    });
    await step(async () => {
      await validate();
      await trial.click();
      await expect(dialog).toContainText('操作未确认');
      await expect(publish).toHaveCount(0);
      await expect(trial).toBeEnabled();
      await testDraft();
    });
    await step(async () => {
      await publish.click();
      const question = page.locator('.ant-popconfirm:visible');
      await question.getByRole('button', { name: /取\s*消/ }).click();
      await expect(button('确认发布')).toBeHidden();
      expect(calls.some((c) => c.id === 'publishDraft')).toBe(false);
      await confirm();
      await waitFor('publishDraft');
      await page.keyboard.press('Escape');
      if (width === 1440) await page.mouse.click(40, 240);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId('version-publish')).toBeDisabled();
      await release('publishDraft');
      await closed(versions);
      await expect(page.getByRole('status')).toContainText(
        '单独配置新版本授权',
      );
      await expect(grants).toHaveCount(0);
      await expect(button('新建检测任务')).toBeEnabled();
      await expect(
        page.getByRole('heading', {
          name: `${next.templateName} v2`,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText('暂无检测任务', { exact: true }),
      ).toBeVisible();
    });
    await step(async () => {
      await versions.click();
      const row = dialog.getByTestId('draft-row');
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(copy.draftId);
      await expect(dialog).toContainText(next.releaseId);
      await row.getByRole('button', { name: '继续编辑' }).click();
      await expect(name).toHaveValue(copy.templateName);
      await expect(threshold).toHaveValue(String(copy.confidenceMin));
      await expect(dialog).toContainText(original.releaseId);
      await expect(dialog).toContainText('目标 v1');
      await checkWidth(dialog);
    });
  },
);

scene(
  'trial-failed',
  'admin',
  [...admin, ...validateDraft, 'trialFailed', 'draftTrialFailed'],
  ['观测不符保留反馈并拦截发布'],
  async ({ step, validate, trial, expect, dialog, publish, button }) => {
    await step(async () => {
      await validate();
      await trial.click();
      await expect(dialog).toContainText('试运行未通过');
      await expect(dialog.getByTestId('trial-sample')).toHaveCount(3);
      await expect(dialog).toContainText('暂无变化事件');
      await expect(publish).toHaveCount(0);
      await expect(button('重新校验')).toBeEnabled();
    });
  },
);
scene(
  'save-conflict',
  'admin',
  [
    ...admin,
    'draftsCopy',
    'upgradeDraft',
    'draftUpgrade',
    'saveDraft409',
    'draftSaved',
  ],
  ['并发编辑回读后保留本地值，主动恢复已存值'],
  async ({
    step,
    versions,
    button,
    name,
    threshold,
    expect,
    dialog,
    publish,
  }) => {
    await step(async () => {
      await versions.click();
      await button('升级此模板').click();
      await name.fill('本地未保存');
      await threshold.fill(String(saved.confidenceMin));
      await button('保存草稿').click();
      await expect(dialog).toContainText('草稿或来源版本已变化');
      await expect(name).toHaveValue('本地未保存');
      await expect(dialog).toContainText(saved.templateName);
      await expect(publish).toHaveCount(0);
      await button('载入已保存值').click();
      await expect(name).toHaveValue(saved.templateName);
      await expect(button('校验草稿')).toBeEnabled();
    });
  },
);
for (const conflict of [true, false]) {
  const after = conflict
    ? [
        'publishDraft409',
        'draftTested',
        'templatesAdminFullV2',
        'grantsBoth',
        'tasksEmpty',
      ]
    : ['publishDraft503', 'draftTested', ...admin];
  scene(
    conflict ? 'publish-conflict' : 'publish-unconfirmed',
    'admin',
    [...admin, ...validateDraft, ...tested, ...after],
    ['核对试运行和待发布版本', '发布异常按草稿与目录回读，不盲目重试'],
    async ({
      step,
      validate,
      testDraft,
      confirm,
      expect,
      dialog,
      name,
      publish,
      page,
      button,
      calls,
    }) => {
      await step(async () => {
        await validate();
        await testDraft();
      });
      await step(async () => {
        await confirm();
        await expect(dialog).toContainText(
          conflict ? '草稿或来源版本已变化' : '操作未确认',
        );
        await expect(dialog).toContainText('修订 4');
        expect(
          calls.filter((c) => c.id.startsWith('publishDraft')),
        ).toHaveLength(1);
        await expect(page.getByText(/请单独配置新版本授权/)).toHaveCount(0);
        if (conflict) await expect(publish).toHaveCount(0);
        await name.fill('修改后尚未保存');
        await expect(publish).toHaveCount(0);
        await expect(button('保存草稿')).toBeEnabled();
        await expect(dialog.getByTestId('trial-sample')).toHaveCount(0);
      });
    },
  );
}
scene(
  'version-denied',
  'admin',
  [...admin, 'drafts403', 'templatesEmpty'],
  ['访问被拒后清空管理员状态'],
  async ({ step, versions, grants, dialog, page, expect, button, noStart }) => {
    await step(async () => {
      await expect(grants).toHaveCount(2);
      await versions.click();
      await expect(page.getByRole('alert')).toContainText('访问权限已失效');
      await expect(dialog).toBeHidden();
      await expect(grants).toHaveCount(0);
      await noStart();
      await button('刷新页面').click();
      await expect(page.getByText(/当前没有可用模板/)).toBeVisible();
    });
  },
);
scene(
  'version-grants',
  'admin',
  [
    'templatesAdminFullV2',
    'grantsEmpty',
    'tasksEmpty',
    'grantsBoth',
    'revoke',
    'grantsReview',
    'users',
    'devices',
    'deviceChannels',
    'grant',
    'grantsBoth',
    'grantsEmpty',
  ],
  ['撤销历史使用权并保留复核权', '重新授权只影响指定的旧版'],
  async ({
    step,
    chooseRelease,
    expect,
    grants,
    button,
    select,
    dialog,
    closed,
    page,
  }) => {
    await step(async () => {
      await expect(page.getByText('尚未给其他账号授权')).toBeVisible();
      await expect(button('新建检测任务')).toBeEnabled();
      await chooseRelease(original);
      await expect(button('新建检测任务')).toHaveCount(0);
      await expect(grants).toHaveCount(2);
      await button('撤销授权').first().click();
      await button('确认撤销').click();
      await expect(grants).toHaveCount(1);
      await expect(grants).toContainText('复核事件');
    });
    await step(async () => {
      const open = button('添加授权');
      await open.click();
      await select('授权账号', '东区巡检');
      await select('设备', '北站');
      await select('通道', '东门');
      await dialog.getByText('使用模板', { exact: true }).click();
      await button('保存授权').click();
      await closed(open);
      await expect(grants).toHaveCount(2);
      await chooseRelease(next);
      await expect(button('新建检测任务')).toBeEnabled();
      await expect(page.getByText('尚未给其他账号授权')).toBeVisible();
      await expect(grants).toHaveCount(0);
    });
  },
);

scene(
  'history-control',
  'operate',
  [
    'templatesHistoryUse',
    'tasks',
    'PAUSE',
    'tasksPaused',
    'RESUME',
    'tasks',
    'STOP',
    'tasksStopping',
    'tasksStopped',
  ],
  ['历史使用者能控制本人任务但不能新建或复核'],
  async ({ step, noStart, tasks, expect, button, page }) => {
    await step(async () => {
      await expect(tasks).toHaveCount(1);
      await noStart();
      await expect(button('变化事件')).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: `${original.templateName}（历史）` }),
      ).toBeVisible();
      await expect(tasks).not.toContainText('（历史）');
      await button(/暂\s*停/).click();
      await expect(tasks).toContainText('已暂停');
      await button(/恢\s*复/).click();
      await expect(tasks).toContainText('运行中');
      await button(/^停\s*止$/).click();
      await button('确认停止').click();
      await expect(tasks).toContainText('停止中');
      await button('刷新任务').click();
      await expect(tasks).toContainText('已停止');
      await expect(tasks.getByRole('button')).toHaveCount(0);
    });
  },
);
scene(
  'history-review',
  'review',
  [
    'templatesHistoryReview',
    'tasksReview',
    'events',
    'original',
    'original403',
    'templatesEmpty',
  ],
  ['复核历史证据与撤权清屏'],
  async ({ step, tasks, noStart, button, page, decoded, expect, dialog }) => {
    await step(async () => {
      await expect(tasks).toHaveCount(1);
      await noStart();
      await expect(tasks.getByRole('button')).toHaveCount(1);
      await button('变化事件').click();
      const image = page.getByAltText('变化事件原图');
      await button('查看原图').first().click();
      await decoded(image);
      await button('关闭原图').click();
      await expect(image).toHaveCount(0);
      await button('查看原图').first().click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('alert')).toContainText('访问权限已失效');
      await expect(image).toHaveCount(0);
      await expect(tasks).toHaveCount(0);
      await button('刷新页面').click();
      await expect(page.getByText(/当前没有可用模板/)).toBeVisible();
    });
  },
);
scene(
  'version-switch',
  'operate',
  ['templatesBothUse', 'tasks', 'channels'],
  ['切换版本不替换旧任务，仅新版可读取新建通道'],
  async ({
    step,
    chooseRelease,
    expect,
    tasks,
    button,
    dialog,
    page,
    closed,
    versions,
  }) => {
    await step(async () => {
      const start = button('新建检测任务');
      await expect(tasks).toContainText(original.templateName);
      await expect(versions).toHaveCount(0);
      await expect(start).toBeEnabled();
      await chooseRelease(original);
      await expect(start).toHaveCount(0);
      await expect(tasks).toContainText(original.templateName);
      await expect(button(/暂\s*停/)).toBeEnabled();
      await chooseRelease(next);
      await start.click();
      await expect(dialog).toContainText(`${next.templateName} v2`);
      await expect(dialog.getByLabel('检测通道')).toBeEnabled();
      await page.keyboard.press('Escape');
      await closed(start);
      await expect(tasks).toContainText(original.templateName);
    });
  },
);

const plan = jobs.flatMap((job) =>
  viewports.map((view) => ({ ...job, ...view })),
);
assert.equal(new Set(jobs.map((j) => j.scenario.id)).size, 10);
assert.equal(plan.length, 20);
for (const { scenario } of jobs)
  for (const id of scenario.responses) assert.ok(responses[id], id);
const args = process.argv.slice(2);
const recovery = args[0] === '--recovery';
if (recovery) args.shift();
const scenarios = recovery ? recoveryJobs(snapshot, target) : jobs;
const scope = recovery
  ? scenarios.flatMap((job) => viewports.map((view) => ({ ...job, ...view })))
  : plan;
if (recovery) {
  assert.equal(new Set(scenarios.map((j) => j.scenario.id)).size, 10);
  assert.equal(scope.length, 20);
}
assert.ok(
  args.length === 0 ||
    (args.length === 1 && args[0] === '--dry-run') ||
    (args.length === 2 &&
      args[0] === '--case' &&
      scenarios.some((j) => j.scenario.id === args[1])),
  'Run [--recovery] [--dry-run | --case <scenario>]',
);
const selected =
  args[0] === '--case' ? scope.filter((j) => j.scenario.id === args[1]) : scope;
process.stdout.write(`VisionPipeline: ${selected.length} viewport cases\n`);
if (args[0] === '--dry-run') {
  for (const { scenario } of scenarios)
    process.stdout.write(
      `${scenario.id} ${scenario.responses.length} requests\n`,
    );
} else {
  await runSuite();
}

async function runSuite() {
  const source = currentSource(root);
  const { dist, ...build } = prepareBuild(root, reports, source);
  const dir = mkdtempSync(
    join(reports, recovery ? 'vision-recovery-' : 'vision-versions-'),
  );
  process.stdout.write(`Report: ${dir}\n`);
  const browser = await chromium.launch(launchOptions);
  try {
    const report = {
      ...source,
      build,
      apifox: snapshot.source,
      inputSha256: suite.inputSha256,
      scriptSha256: digest(readFileSync(import.meta.filename)),
      ...(recovery && {
        recoverySha256: digest(
          readFileSync(
            new URL('vision-pipeline-recovery.mjs', import.meta.url),
          ),
        ),
      }),
      rendering: renderingInfo(browser, launchOptions, suite.shared),
      results: [],
    };
    for (const {
      scenario,
      width,
      height,
      run,
      contract,
      globalResponses,
    } of selected) {
      const row = { id: scenario.id, width, height };
      try {
        const result = await runCase({
          browser,
          expect,
          shared: suite.shared,
          dist,
          run,
          width,
          height,
          route: target.route,
          scenario,
          contract,
          globalResponses,
          onViewport({ name, buffer }) {
            const file = `${name}-${width}.png`;
            writeFileSync(join(dir, file), buffer, { flag: 'wx' });
            row.image = { file, sha256: digest(buffer) };
          },
          onCapture() {},
        });
        assert.equal(
          result.apifox.length,
          scenario.responses.length + 4,
          'Unexpected binding count',
        );
        Object.assign(row, result);
      } catch (error) {
        process.exitCode = 1;
        Object.assign(row, error.result, { status: 'failed' });
        console.error(scenario.id, width, error.result?.errors ?? error.name);
      }
      report.results.push(row);
      process.stdout.write(`${scenario.id} ${width} ${row.status}\n`);
      writeFileSync(join(dir, 'run.json'), JSON.stringify(report, null, 2));
    }
    assert.deepEqual(currentSource(root), source);
    assert.equal(distHash(dist), build.distSha256);
    assert.equal(
      report.results.filter((r) => r.status === 'passed').length,
      selected.length,
    );
  } finally {
    await browser.close();
  }
}
