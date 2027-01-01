---
id: 3
type: bug
title: "修复 GitLab issue webhook 事件缺少 issue.iid 时 relay 误拒"
parent: epic-online-verification
after: []
refined: true
hitl: false
risk: high
tracker_id: "24"
remote: "https://github.com/wqwz111/bmad-glab/issues/24"
origin: "planned_issue"
admitted_at: "2027-01-01T23:14:34.561Z"
admitted_from_hash: "sha256:e8f689fb394b65d2ffac0ab866d25e610bb871c2263a00c93d65d56fa12c11d1"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
tracker_id: "24"
remote: "https://github.com/wqwz111/bmad-glab/issues/24"
assignee: "wqwz111"
tracker_status: in-progress
---

# 修复 GitLab issue webhook 事件缺少 issue.iid 时 relay 误拒

## Description

GitLab 19.7 issue hook 使用 object_attributes.iid；relay 只读 payload.issue.iid，导致真实 webhook 返回 400 missing_issue_iid。

## Requirements

Verify: 新增 RED→GREEN 行为测试；npm test / npm run check；真实 GitLab webhook 事件触发 trigger pipeline。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- docs/development/testing.md
- _bmad-output/gitlab-online-verification-result.md
