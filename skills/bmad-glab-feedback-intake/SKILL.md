---
name: bmad-glab-feedback-intake
description: 'Manage GitLab issue description templates, project and group author roles, untrusted external feedback isolation, model-generated proposals, deterministic writeback, and explicit maintainer acceptance.'
---

# Feedback Intake：外部反馈模板、提案与显式接纳

为无写权限用户提供 `.gitlab/issue_templates/{bug,feature,spike,other}.md`。GitLab 没有 `author_association`，通过项目与祖先组成员接口映射 owner/maintainer/developer/reporter/guest/none。

- 收集：限额、不可信信封、只读；未接纳反馈不进入工单树或消费队列。
- 分析：唯一语义引擎是配置模型；独立 `env -i` 上下文无 GitLab token；输出经 schema、allowlist、来源与哈希校验。模型失败 fail-closed，不回退关键词规则。
- 提案：保留摘要、分类、验收条件、范围、风险、依赖、去重候选，不授予控制字段。
- 接纳：维护者 `/bmad accept-feedback <story|spike|bug>` 在锁内事务化 materialize refined 工单，映射原 issue，移除 `feedback:*` 标签。来源 issue 后续编辑默认隔离。

