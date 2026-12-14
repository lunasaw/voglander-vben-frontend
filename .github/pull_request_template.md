## Description

<!-- Please describe the change as necessary. If it's a feature or enhancement please be as detailed as possible. If it's a bug fix, please link the issue that it fixes or describe the bug in as much detail.

 -->

<!-- You can also add additional context here -->

## Type of change

Please delete options that are not relevant.

- [ ] Bug fix (non-breaking change which fixes an issue)
- [ ] New feature (non-breaking change which adds functionality)
- [ ] Breaking change (fix or feature that would cause existing functionality to not work as expected)
- [ ] This change requires a documentation update
- [ ] Please, don't make changes to `pnpm-lock.yaml` unless you introduce a new test example.

## Checklist

> ℹ️ Check all checkboxes - this will indicate that you have done everything in accordance with the rules in [CONTRIBUTING](contributing.md).

- [ ] If you introduce new functionality, document it. You can run documentation with `pnpm run docs:dev` command.
- [ ] Run the tests for the agreed scope. For a single-page change targeting `dev`, run `pnpm test:pages <PageId>`.
- [ ] Changes in changelog are generated from PR name. Please, make sure that it explains your changes in an understandable manner. Please, prefix changeset messages with `feat:`, `fix:`, `perf:`, `docs:`, or `chore:`.
- [ ] My code follows the style guidelines of this project
- [ ] I have performed a self-review of my own code
- [ ] I have commented my code, particularly in hard-to-understand areas
- [ ] I have made corresponding changes to the documentation
- [ ] My changes generate no new warnings
- [ ] I have added tests that prove my fix is effective or that my feature works
- [ ] New and existing unit tests pass locally with my changes
- [ ] Any dependent changes have been merged and published in downstream modules

## 页面、管理表单与设置面板验收

<!-- 目标为 dev 的页面改动，请在此注释外单独写一行 Page-ID 加英文冒号、空格和页面 ID。主分支自动全量。 -->
<!-- 涉及页面、权限、跨组件流程、表单、抽屉、设置面板或只读概览时填写，无关改动请删除此节。 -->
<!-- 填写对应页面路由、操作入口与组件路径、同页同类参照、对照状态、必要差异和理由。公共组件列出受影响调用页。 -->
<!-- 每个视口填实际尺寸与通过、失败、未测或不适用。首次基线或布局调整需写明人工对照实图的结论。 -->

| 实测范围与入口 | 场景 ID | 桌面交互 | 桌面视觉 | 窄屏交互 | 窄屏视觉 |
| -------------- | ------- | -------- | -------- | -------- | -------- |
| 组件           |         |          |          |          |          |
| 整页及分类切换 |         |          |          |          |          |

- [页面回归](../apps/web-antd/tests/e2e/PAGES.md)范围与结果。日常小改动和合入 `dev` 只填目标页面 ID 及结果。主分支 `main` 或 `master` 的 PR 需核对全量回归结果。
- 候选 SHA、JSON 版本与 SHA-256、构建摘要和 Chrome、Playwright、Node 版本
- 整页回归的 `rendering.sha256` 与独立 QA 核对结果
- 同页参照与预期差异
- 完整视口与局部比图范围、仅留证画面、基线人工复核人与结论
- 未覆盖页面、已知 Issue、复验结果和剩余条件
