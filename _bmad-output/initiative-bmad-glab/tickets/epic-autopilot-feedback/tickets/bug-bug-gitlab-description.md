---
id: 6
type: bug
title: "[Bug] 修复真实 GitLab 内容同步对 description 尾随换行的规范化不一致"
parent: epic-autopilot-feedback
after: []
refined: false
hitl: false
tracker_id: "23"
remote: "https://github.com/wqwz111/bmad-glab/issues/23"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T23:00:10.000Z"
admitted_from_hash: "sha256:e6e52c6a82dbb08004a3335323d85e67c4d97f59e137e0c25be670af1dadd546"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 修复真实 GitLab 内容同步对 description 尾随换行的规范化不一致

## Description

# 修复真实 GitLab 内容同步对 description 尾随换行的规范化不一致

## 背景

真实 GitLab CE 19.7.0（Free plan）在线验证发现：

- `tickets.py body` 从本地工单返回的正文以换行结尾，例如 `Verify: ...\n`。
- GitLab REST API 读取 issue 时会对 description 去除尾随换行，返回不含末尾 `\n` 的正文。
- `skills/bmad-glab-story-sync-content/scripts/sync-issue-content.mjs` 当前直接对原始 `title` 与 `body` 计算 SHA-256，并用原始字符串比较 local/remote；因此本地与 GitLab 实际内容一致时仍判定哈希不同，首次同步报 `conflict / baseline_missing`，后续更新还可能误报 `remote_changed`。
- 该问题由真实 GitLab 在线 smoke 复现（issueProject `bmad-glab-online-mydl7uld/planning/issues`，issue #6），不是 fake glab 契约测试可发现的差异。

## Requirements

- 在内容同步比较与哈希中，对标题/正文使用同一套轻量规范化：统一 CRLF/CR 为 LF，并去除正文尾随换行/空白，保持正文内部内容不变。
- 首次无基线且规范化后 local/remote 相同的内容应建立基线并返回 `noop`；后续真实更新、远端编辑冲突与 both-changed 冲突仍按原契约工作。
- 写入 GitLab 时保留本地正文内容；写前重读仍使用同一规范化和当前 hash 断言，避免真实 GitLab 的尾随换行行为绕过并发保护。
- 新增真实行为回归测试，先在当前实现上 RED，再修复为 GREEN；不削弱现有 baseline_missing、remote_edited、both_changed 与回滚测试。
- 重新执行真实 GitLab 内容同步 smoke，并记录 issue/IID、结果与时间。

## Acceptance Criteria

- [ ] 新回归测试在旧实现上失败，修复后通过。
- [ ] 真实 GitLab 上内容一致的 issue 能建立基线（noop），本地更新可成功回写，远端编辑会返回冲突。
- [ ] 现有 `tests/bmad-glab/sync.test.mjs` 与全量测试全部通过。
- [ ] 真实 GitLab 在线 smoke 与文档证据更新。
- [ ] 提交并推送 origin main；相关 issue 与 milestone 状态准确更新。

## References

- Parent Story 5.1: #22
- Epic E5: #21
- 在线证据: `_bmad-output/gitlab-online-verification-result.md`（待最终写入）


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/23
