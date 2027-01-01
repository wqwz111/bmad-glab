---
id: 2
type: bug
title: "修复真实 GitLab 内容同步对 description 尾随换行的规范化不一致"
parent: epic-online-verification
after: []
refined: true
hitl: false
risk: high
tracker_id: "23"
remote: "https://github.com/wqwz111/bmad-glab/issues/23"
origin: "planned_issue"
admitted_at: "2027-01-01T23:00:08.493Z"
admitted_from_hash: "sha256:e6e52c6a82dbb08004a3335323d85e67c4d97f59e137e0c25be670af1dadd546"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
tracker_id: "23"
remote: "https://github.com/wqwz111/bmad-glab/issues/23"
assignee: "wqwz111"
tracker_status: in-progress
---

# 修复真实 GitLab 内容同步对 description 尾随换行的规范化不一致

## Description

真实 GitLab CE 19.7 去掉 issue description 末尾换行，而本地 tickets.py body 返回带尾随换行的正文；sync-issue-content 直接哈希原始字符串导致基线永远无法建立。

## Requirements

Verify: 新增 RED→GREEN 回归测试；npm test / npm run check；真实 GitLab 内容同步基线、更新与远端冲突 smoke。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- docs/development/testing.md
- _bmad-output/gitlab-online-verification-result.md
