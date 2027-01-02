---
id: 9
type: bug
title: "[Bug] 修复在线 smoke 报告聚合覆盖检查状态导致证据失真"
parent: epic-autopilot-feedback
after: []
refined: false
hitl: false
tracker_id: "26"
remote: "https://github.com/wqwz111/bmad-glab/issues/26"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-02T00:14:51.000Z"
admitted_from_hash: "sha256:e12637452970a1de20532a1ebf662211e794a846f5891cab5d876401ddadd489"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 修复在线 smoke 报告聚合覆盖检查状态导致证据失真

## Description

## 背景

第 13 轮真实 GitLab CE 19.7.0 在线 smoke 退出码为 0，但脱敏报告的检查状态字段出现失真：

- `runner-online` 被写成 `status: "online"`，而不是规范结果 `passed`；
- `pipeline-main-green`、`pipeline-protected-variables`、`pipeline-trigger`、`pipeline-schedule` 被写成 `status: "success"`；
- `content-sync-baseline` 被写成 `status: "noop"`。

这些检查的判定表达式实际已通过，但 `recordCheck` 使用 `{ name, status, ...details }` 聚合，详情中的 `status` 覆盖了规范检查状态；`recordLimitation` 存在同类覆盖风险。同时 `summarizeReportStatus` 只把字面值 `failed` 视为失败，未对未知状态 fail-closed。

## Requirements

- `recordCheck` 与 `recordLimitation` 必须保证规范字段 `name`、`status`、`reason` 不被详情覆盖。
- 详情中的 Runner/Pipeline/Sync 原始状态改用明确的 `runner_status`、`pipeline_status`、`sync_status` 字段，避免信息丢失。
- 报告汇总只接受 `passed` 与 `not_verified`；任何未知状态均按失败处理。
- 新增 RED→GREEN 离线契约测试，覆盖状态不可覆盖与未知状态 fail-closed。
- 用最终代码重新执行完整真实 GitLab 在线 smoke，生成最终脱敏报告与证据。

## Acceptance Criteria

- [ ] 新回归测试在旧实现上失败，修复后通过。
- [ ] `npm run check`、`npm test` 与全量门禁通过。
- [ ] 最终在线报告的所有检查状态仅为 `passed` 或 `not_verified`，并保留原始 `runner_status` / `pipeline_status` / `sync_status`。
- [ ] 提交并推送 `origin/main`，关闭本 issue 与相关 milestone 状态。

## References

- Parent Story 5.1: #22
- Epic E5: #21
- 第 13 轮报告: `_bmad-output/test-artifacts/online/gitlab-smoke-report-run13.json`


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/26
