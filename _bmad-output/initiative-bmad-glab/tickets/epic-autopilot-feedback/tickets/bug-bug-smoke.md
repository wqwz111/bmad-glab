---
id: 5
type: bug
title: "[Bug] 收口真实在线 smoke 评审发现的安全守卫与清理缺陷"
parent: epic-autopilot-feedback
after: []
refined: false
hitl: false
tracker_id: "27"
remote: "https://github.com/wqwz111/bmad-glab/issues/27"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-02T00:34:20.000Z"
admitted_from_hash: "sha256:f4f57ec598a6c710c3623213412bf72b1194d25c7cda7a8a252e98e5e8542304"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 收口真实在线 smoke 评审发现的安全守卫与清理缺陷

## Description

## 背景

第 14 轮真实 GitLab 在线 smoke 与四路独立评审（控制流、跨文件、测试缺口、契约标准）发现一组需要通过最终代码统一收口的在线验证与安全缺陷：

- 受保护变量探针输出空值而不是 `no`，导致真实 Pipeline 的 `pipeline-protected-variables` 检查在第 14 轮失败。
- `colabExec` 使用 `!bash -lc` 拼接命令，会先经外层 shell 展开 `$`/`$(...)`，且 IPython `!` 不向 `colab` CLI 传播子命令非零退出码；最终改为 Python `subprocess.run` 并透传 stdout/stderr/returncode。
- webhook readiness/trigger 的异常和超时被记为 `not_verified`，可能让整体报告通过；改为在 relay/hook 可用后失败即失败，仅在环境不可用时记限制。
- 模型调用出现密钥泄漏时被记为 `not_verified`；改为直接失败，并清理原始 triage 输出文件、扫描 stdout/stderr/输出文件。
- `sync` token 只验证 API 越权拒绝，未验证其 `write_repository` 正向能力；增加真实推送临时分支并清理的正向探针。
- `mr-head-assertion` 在 story 分支本地先失败，未触达真实 MR head 比较；改为在非 story 分支验证 `mr_head_mismatch`。
- `story-sync-mirror` 在 auto-merge 已写入 `done` 后检查，无法证明 Sync 自己写入；改为先把本地叶状态重置为 `in-progress` 再执行真实 mirror。
- 在线 smoke 未清理仓库外临时工作区，未停止 webhook relay/tunnel，也未记录 cleanup 状态；补齐 `finally` 清理、远程 secret 清理与受控停止。
- `blocked_by` 检查把任意 400/403 当作 CE Free 限制；改为只接受 GitLab 返回的 `link_type does not have a valid value` 精确响应。
- `runCommand` 超时只杀直接子进程；改为杀死进程组。
- webhook relay 的 IID 解析接受负数和分数；改为只接受正安全整数。
- developer user 创建失败被记为限制但后续阶段无条件依赖该用户；改为 fail-closed。

## Requirements

- 上述缺陷均按 RED→GREEN 或真实在线失败证据修复，并补相应离线契约测试。
- 用最终代码重新执行完整真实 GitLab 在线 smoke，所有检查状态仅允许 `passed` 或 `not_verified`，并验证 cleanup 状态。
- 真实 GitLab 资源清单、IID、Pipeline、Runner、schedule/trigger/webhook 与模型结果写入 `_bmad-output/gitlab-online-verification-result.md`。
- 同步更新 H/M/L 文档、TEA 4.10.3 证据、BMAD 工单树与 GitHub 状态。

## Acceptance Criteria

- [ ] 新增/更新离线测试全部通过，`npm run check` 与 `npm test` 通过。
- [ ] 最终真实在线 smoke 通过，包含 token 隔离正向写探针、受保护变量探针、webhook 失败语义、MR head 断言、Sync mirror、临时工作区与 relay 清理。
- [ ] 无 token/密钥泄漏；提交并推送 `origin/main` 并确认 Actions CI/OpenCode Host Regression 成功。

## References

- Parent Story 5.1: #22
- Epic E5: #21
- 相关 bug: #26
- 真实在线证据: `_bmad-output/test-artifacts/online/gitlab-smoke-report.json`


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/27
