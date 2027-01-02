---
id: 6
type: bug
title: "收口真实在线 smoke 评审发现的安全守卫与清理缺陷"
parent: epic-online-verification
after: []
refined: true
hitl: false
risk: high
tracker_id: "27"
remote: "https://github.com/wqwz111/bmad-glab/issues/27"
origin: "planned_issue"
admitted_at: "2027-01-02T00:34:20.000Z"
admitted_from_hash: "sha256:f4f57ec598a6c710c3623213412bf72b1194d25c7cda7a8a252e98e5e8542304"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
---

# 收口真实在线 smoke 评审发现的安全守卫与清理缺陷

## Description

真实在线 smoke 第 14 轮与四路独立评审发现受保护变量探针、Colab 子进程退出码、webhook/模型 fail-closed、sync token 正向写、MR 远端 head 断言、Story Sync mirror、临时工作区与 relay 清理、blocked-by 精确分类、进程组超时和 webhook IID 校验等缺陷。

## Requirements

Verify: 新增 RED→GREEN 离线契约测试并重新执行最终真实 GitLab 在线 smoke；确认为所有检查状态仅为 `passed` 或 `not_verified`、无密钥泄漏，且 cleanup 状态可审计。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- _bmad-output/test-artifacts/online/gitlab-smoke-report.json
