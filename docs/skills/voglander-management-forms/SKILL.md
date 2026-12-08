---
name: voglander-management-forms
description: Use when building or reviewing Voglander web-antd create and edit forms for management tasks, including cascade, devices, and image collection.
---

# Voglander 管理表单交互

[Emil Kowalski 的 apple-design](https://github.com/emilkowalski/skills/blob/main/skills/apple-design/SKILL.md) 仅用于交互：渐进展示、明确主次动作、及时反馈和键盘可用。继续使用 Vben、Ant Design Vue 和现有主题变量，不做 Apple 风格的全站视觉重做，不新增动画依赖。

## 实现顺序

1. **侧边抽屉。** 以[新增／编辑上级平台](../../../apps/web-antd/src/views/cascade/platform/modules/form.vue)为基准，复用 `useVbenDrawer` 和现有表单组件。标题与说明分行、左对齐，不抢空间；窄屏单列。抽屉底部固定放明确的主按钮（如「创建任务」「保存更改」）和次按钮「取消」。
2. **按职责分组。** 必填项与主流程先显示；认证、协议和其他可选参数按需展开。标签独立于输入框，不能只靠占位符。有关联的选项按依赖顺序展示。带错误的分组展开，错误留在字段附近，校验失败将焦点移到首个可编辑错误字段。
3. **明确关闭与提交状态。** 空闲时，点击抽屉外的左侧遮罩空白、按 Escape 或点「取消」均可关闭，且不会提交。提交中用现有抽屉锁定态阻止重复提交，并阻止遮罩、Escape、取消和关闭按钮误关。提交成功才关闭并刷新；失败提示原因，保留草稿并解锁。键盘可完成选择、展开和提交，关闭后焦点回到触发控件或合理的列表位置；不要为了跳过焦点管理而自动聚焦敏感或易被误填的输入。
4. **保留业务契约。** 保持原路由、权限、默认值、只读字段、前后端校验和请求数据结构；不把只读变成可编辑，不弱化后端校验。编辑时回填已有值；重新打开新增时从默认值开始。沿用项目中英文 i18n。

## 应用与验收

[新建图像采集](../../../apps/web-antd/src/views/image/collection/components/CollectionCreateDrawer.vue)是同一规则的例子：沿用已有区域、设备和通道依赖及校验，只调整信息分组和提交反馈。不要因复用模式而新增原本没有的编辑能力。

用真实页面入口在桌面和窄屏跑一遍：创建、编辑（如果已有）、键盘操作、校验失败、空闲关闭、保存中防误关、请求失败保留草稿，以及成功后列表更新。用可控测试数据验证请求次数和参数；仅看到抽屉能打开不算验收。
