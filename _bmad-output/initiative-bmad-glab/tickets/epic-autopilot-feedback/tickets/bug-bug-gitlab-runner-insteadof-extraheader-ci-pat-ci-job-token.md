---
id: 8
type: bug
title: "[Bug] 修复 GitLab Runner 注入 insteadOf/extraHeader 时 CI PAT 推送被 CI_JOB_TOKEN 覆盖"
parent: epic-autopilot-feedback
after: []
refined: false
hitl: false
tracker_id: "25"
remote: "https://github.com/wqwz111/bmad-glab/issues/25"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T23:34:56.000Z"
admitted_from_hash: "sha256:30a835e4c21b3b3d5e0a5c63c947f078bb91e8faa6f593fea71005cd02ffe847"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 修复 GitLab Runner 注入 insteadOf/extraHeader 时 CI PAT 推送被 CI_JOB_TOKEN 覆盖

## Description

# 修复 GitLab Runner 注入 insteadOf/extraHeader 时 CI PAT 推送被 CI_JOB_TOKEN 覆盖

## 背景

真实 GitLab CE 19.7.0（Free plan）在线验证在 shell Runner 上复现：

- Runner 在作业工作区注入 `.gitlab-runner.ext.conf`，包含 `include.path`、`http.extraheader` 与 `url.https://gitlab-ci-token:<job-token>@host...insteadOf`。
- `open-mr.mjs` 的 CI 分支与 `commit-sync.sh` 生成的推送 URL 是普通 `https://<host>/<path>.git`；Git 在推送前被 Runner 的 `insteadOf` 重写为带 CI_JOB_TOKEN 的 URL，即使显式注入 `BMAD_GITLAB_CODE_TOKEN` / `BMAD_GITLAB_SYNC_TOKEN` 和 askpass，GitLab 也返回 403 `You are not allowed to push code to this project`。
- 真实对照 job 显示 `PAT_SELF=200`（Project Access Token 有效且 scopes 正确）、token 长度非零；改用 `https://oauth2@<host>/<path>.git` 避开 Runner 的 host 前缀重写，并添加 `-c http.extraheader=` 清空 Runner 注入的 job-token header 后，真实 Pipeline job 推送成功。

## Requirements

- `bmad-glab-story-open-mr/scripts/open-mr.mjs` 在 CI 使用 `BMAD_GITLAB_CODE_TOKEN` 推送时，使用不被 Runner `insteadOf` 匹配的带 `oauth2@` userinfo URL，并在 git 子进程参数中清空 `http.extraheader` 与 credential helper，同时继续使用安全临时 askpass。
- `bmad-glab-story-sync/assets/commit-sync.sh` 在使用 `BMAD_GLAB_SYNC_TOKEN` 的 fetch/rebase/push 路径中采取同一防重写/清 header 策略，且不把 token 放进命令行或日志。
- 新增行为回归测试：构造包含 Runner 风格 `include.path`、`http.extraheader` 与指向无效地址的 `insteadOf` 的临时 Git 仓库，验证旧实现 RED、修复后 GREEN；真实 GitLab CI PAT push 再次通过。
- 不削弱现有跨项目 MR、push option、token 脱敏与同步事务测试。

## Acceptance Criteria

- [ ] 新回归测试在旧实现上失败、修复后通过。
- [ ] 真实 GitLab shell Runner 上 Project Access Token 推送 job 成功；CI_JOB_TOKEN 行为仍单独记录（当前 Free 策略下被拒绝）。
- [ ] 全量本地验证与最终 GitHub Actions CI 通过，并记录真实证据。

## References

- Parent Story 5.1: #22
- Epic E5: #21
- 真实失败证据：项目 `bmad-glab-online-mydma4qp/delivery/code` pipeline 71 job 48；修复对照 pipeline 79 job 56 success


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/25
