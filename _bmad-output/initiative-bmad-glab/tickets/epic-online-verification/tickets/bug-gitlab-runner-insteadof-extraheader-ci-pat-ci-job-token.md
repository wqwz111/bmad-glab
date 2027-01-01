---
id: 4
type: bug
title: "修复 GitLab Runner 注入 insteadOf/extraHeader 时 CI PAT 推送被 CI_JOB_TOKEN 覆盖"
parent: epic-online-verification
after: []
refined: true
hitl: false
risk: high
tracker_id: "25"
remote: "https://github.com/wqwz111/bmad-glab/issues/25"
origin: "planned_issue"
admitted_at: "2027-01-01T23:34:48.734Z"
admitted_from_hash: "sha256:30a835e4c21b3b3d5e0a5c63c947f078bb91e8faa6f593fea71005cd02ffe847"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
tracker_id: "25"
remote: "https://github.com/wqwz111/bmad-glab/issues/25"
assignee: "wqwz111"
tracker_status: in-progress
---

# 修复 GitLab Runner 注入 insteadOf/extraHeader 时 CI PAT 推送被 CI_JOB_TOKEN 覆盖

## Description

Runner ext.conf 会把普通 HTTPS push 重写为 gitlab-ci-token 并附带 job-token header，导致 open-mr/commit-sync 的 PAT 推送 403；需用 oauth2@ URL 并清空 http.extraheader。

## Requirements

Verify: 新增 Runner ext.conf 行为回归测试；npm test / npm run check；真实 GitLab CI PAT push。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- docs/development/testing.md
- _bmad-output/gitlab-online-verification-result.md
