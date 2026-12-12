# Voglander 前端项目指引

- 通用架构、工程和测试约定见 [CLAUDE.md](CLAUDE.md)。
- 设计、实现、评审或验收 `apps/web-antd` 管理表单、设置面板与只读概览前，先读当前候选工作树的[项目管理表单规范](docs/skills/voglander-management-forms/SKILL.md)。它优先于通用 Playground 示例。用 Vben、Ant Design Vue 和项目主题落实 `apple-design` 的视觉与交互原则。
- 在[交验模板](.github/pull_request_template.md)记录同页参照和必要差异。首次基线与布局调整需人工对照参照实图。组件和整页分开报告，各列桌面、窄屏的交互与视觉结论。

## 前端组件回归

- 新增业务组件时一并登记单测、依赖、独立浏览器场景与已复核的桌面、窄屏基线。修改组件先复用已有脚本。修复 Bug 先补相同输入下能复现问题的回归用例。
- 按[组件验收说明](apps/web-antd/tests/e2e/README.md)在原 PR 保存合成契约、结构化交互与脚本。开发运行 `pnpm test:components:unit` 和 `pnpm test:components:changed`，交代未覆盖项。遇到未登记的受影响组件，补齐场景或记录缺口，不能用其他组件通过代替。
- 独立 QA 从干净候选提交按约定 JSON 复跑交互和视觉，核对提交与输入摘要。报告、Trace、实际截图仅私有保存。出现差异先按同版 JSON 重放并登记，禁止自动覆盖基线、修改预期消除失败或退回现役服务。
