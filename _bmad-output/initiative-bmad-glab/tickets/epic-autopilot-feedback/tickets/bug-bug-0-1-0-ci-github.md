---
id: 5
type: bug
title: "[Bug] 修复 0.1.0 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷"
parent: epic-autopilot-feedback
after: ["19"]
refined: false
hitl: false
tracker_id: "20"
remote: "https://github.com/wqwz111/bmad-glab/issues/20"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T17:47:59.000Z"
admitted_from_hash: "sha256:79182443702dc9652dacd52ce6413ad6a93b742e3da783ba3628a2e0dd521671"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 修复 0.1.0 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷

## Description

# 修复 0.1.0 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷

## 背景

0.1.0 已实现并推送到 `main`，但 Hermes 独立核验发现 GitHub 交付仍存在必须修复的缺口：

- `.github/workflows/ci.yml` 在 `npm test` 之后才执行 `setup-uv`，而测试会调用 `uv run .../tickets.py`。干净 CI runner 缺少 `uv` 时，大量 tickets.py / sync / autopilot / init-tea 测试失败；本地因已安装 `uv` 而误判通过。
- 最近 5 次 `CI` run 均为 failure，最新基线 `f49f780` 的失败 run 为 https://github.com/wqwz111/bmad-glab/actions/runs/53175011027 。
- CI 尚未覆盖 `npm run test:host-adapter`、pinned BMAD v7.2.1 module/skill 校验和完整只读 release check。
- GitHub milestones M1–M5 均为空（0 open / 0 closed），与真实 Epic/Story milestone 结构重复。
- Story issues #5–#19 直接关闭且没有 merged PR，留下 bmad-gh 的 `unmerged-close` 审计评论，尚未用受支持的 `/bmad accept` 维护者确认流程收口。

## Requirements

- 修复 CI 根因：在任何调用 `uv` 的测试与校验之前安装 `uv`，并确保干净 checkout 不依赖未提交文件。
- CI 至少覆盖：`npm run check`、全量 `npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、pinned BMAD v7.2.1 manifest/skill 校验、`resolve_config`、ticket tree 校验与只读 release check。
- 增加防回归测试，在旧 workflow 上真实失败、修复后通过。
- 清理无关联空 milestone；所有保留 milestone 必须关联真实 issue 且状态准确。
- 通过受支持的维护者 `/bmad accept` 流程确认 #5–#19 的历史关闭，并验证没有遗留待确认状态；不得用普通评论伪造清理。
- 推送 `origin/main` 后实际等待并核验 GitHub Actions：`CI`、`OpenCode v2 Host Regression`、`BMAD Intake` 与 `BMAD Story Sync`（如触发）均成功；记录真实 run ID 与 URL。
- 保持既有边界：不创建 tag/Release，不写入密钥，不修改 `/root/bmad-gh`，不削弱测试，不声称已完成真实 GitLab 在线验证。

## Acceptance Criteria

- [ ] PR/提交在 `origin/main` 上触发的新 `CI` run 成功，覆盖上述全部质量门禁。
- [ ] 新防回归测试在 `baseline_revision: f49f7807ef649cdb23ade258dc6ab5f89d751938` 上 RED，修复后 GREEN。
- [ ] 无空的 M1–M5 milestone 残留；保留下来的 milestone 均有真实 issue 关联，且 open/closed 状态准确。
- [ ] #5–#19 均有 bmad-gh 认可的维护者 `/bmad accept` 命令与 `accepted` 审计标记，后续 plan 不再将其报告为待确认。
- [ ] 最新 `main` 上 `CI`、`OpenCode v2 Host Regression` 成功，相关 `BMAD Intake` / `BMAD Story Sync` run 结论已核验并记录。
- [ ] `_bmad-output/` 结果文档、工单树与 GitHub issue/milestone 状态一致，最终工作树与远端干净。
- [ ] 未创建 tag/Release，未写入任何密钥；真实 GitLab 在线验证仍明确标记为未验证。

## References

- Story 4.3: #19
- Epic 4: #4
- 失败 CI 证据: https://github.com/wqwz111/bmad-glab/actions/runs/53175011027
- 基线提交: `f49f7807ef649cdb23ade258dc6ab5f89d751938`
- 行为契约: `docs/development/testing.md`、`docs/development/review.md`



## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/20
