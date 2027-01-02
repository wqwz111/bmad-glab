---
id: 5
type: bug
title: "修复在线 smoke 报告聚合覆盖检查状态导致证据失真"
parent: epic-online-verification
after: []
refined: true
hitl: false
risk: high
tracker_id: "26"
remote: "https://github.com/wqwz111/bmad-glab/issues/26"
origin: "planned_issue"
admitted_at: "2027-01-02T00:14:51.000Z"
admitted_from_hash: "sha256:e12637452970a1de20532a1ebf662211e794a846f5891cab5d876401ddadd489"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
---

# 修复在线 smoke 报告聚合覆盖检查状态导致证据失真

## Description

第 13 轮真实 GitLab 在线 smoke 中，Runner/Pipeline/Content Sync 详情里的 `status` 覆盖了 `recordCheck` 的规范检查状态，导致报告把实际通过的检查写成 `online`、`success` 或 `noop`；汇总逻辑也未对未知状态 fail-closed。

## Requirements

Verify: 新增 RED→GREEN 离线测试覆盖状态字段不可覆盖与未知状态 fail-closed；用最终代码重新执行真实 GitLab 在线 smoke，确认为所有检查状态均为 `passed` 或 `not_verified` 并保留原始 `runner_status`、`pipeline_status`、`sync_status`。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- _bmad-output/test-artifacts/online/gitlab-smoke-report.json
