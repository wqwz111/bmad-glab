---
name: bmad-glab-gitlab-ops
description: 'Provide the shared GitLab REST v4 control plane and atomic JSON actions for issues, milestones, issue links, merge-request head checks, pipeline five-state evaluation, and comments.'
---

# GitLab Ops：共享原子控制面

统一模块：`scripts/gitlab-core.mjs` 与 `scripts/gitlab-ops.mjs`。

动作：

- `find-issue`：读取 issueProject 的 live issue。
- `ensure-issue-ref`：按 exact title 查找，缺失时计划或创建；客户端生成稳定幂等键，重试前先查询。
- `update-status`：单状态标签切换，done 移除状态并 close，dropped 添加 `dropped` 并 close。
- `link-issues`：创建 `relates_to`、`blocks` 或 `is_blocked_by` 链接。
- `mr-checks`：校验 MR 归属、source project、head SHA、默认分支和 Pipeline 五态。
- `comment`：向 issueProject issue 或 codeProject MR 写清洗后的 note；MR 评论必须提供并匹配 `--expected-head`。

所有动作输出带 `schema_version` 与 `dry_run` 的 JSON；写动作成功后包含 `executed` 与共享 plan。`--repo` 只用于断言：issue 动作必须等于 issueProject，MR 动作必须等于 codeProject，禁止越权路由。评论正文会脱敏、清除控制字符并限制为 60,000 字符。

