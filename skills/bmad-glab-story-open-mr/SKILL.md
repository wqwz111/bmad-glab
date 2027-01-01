---
name: bmad-glab-story-open-mr
description: 'Push a story worktree and open or update its GitLab merge request with an exact closing reference, project-scoped labels, MR head verification, and an issue review-state transition.'
---

# Story Open MR：推送分支与合并请求

在 `story/<ticket_key>` worktree 内运行。

1. 验证工作树干净、当前分支与工单一致、TEA gate PASS、issue 为 live 且属于 issueProject。
2. 推送分支，调用 `gitlab-ops` 创建或更新 MR；描述包含同项目 `Closes #iid` 或同实例跨项目 `Closes group/project#iid`。
3. 校验 MR `sha` 等于本地 HEAD；已有开放 MR 时更新，不重复创建。
4. 将 `review` 等非状态标签应用到 codeProject MR，将 issue 状态推进到 `review`。
5. 跨实例 issue/code 组合必须在推送和创建 MR 前 fail-closed。

输出 JSON 报告，不自动合并。

