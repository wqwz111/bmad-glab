---
tracker_id: "20"
id: 4
type: bug
title: "修复 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷"
parent: "epic-docs-validation"
covers: ["E04-REQ-04","E04-REQ-05","E04-REQ-06"]
okrs: ["OKR-6"]
invariants: ["INV-4","INV-5"]
after: [3]
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/20"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T17:48:21Z"
admitted_from_hash: "sha256:79182443702dc9652dacd52ce6413ad6a93b742e3da783ba3628a2e0dd521671"
issue_repo: "wqwz111/bmad-glab"
---

# 修复 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷

## Description

修复 0.1.0 交付后发现的 GitHub Actions CI 环境顺序与质量门禁缺口，并完成里程碑、历史关闭审计与真实 run 核验。

## Requirements

- **REQ-CI-01：** CI 在调用 `uv` 的测试与校验之前安装 `uv`，且干净 checkout 不依赖未提交文件。
- **REQ-CI-02：** CI 覆盖 lint、全量测试、host compat、host adapter、pinned BMAD v7.2.1 module/skill 校验与只读 release check。
- **REQ-CI-03：** 防回归测试在旧 workflow 上失败、修复后通过。
- **REQ-GH-01：** 清理无关联 M1–M5 milestone，保留 milestone 与 issue 真实关联且状态准确。
- **REQ-GH-02：** 通过 bmad-gh 认可的维护者 `/bmad accept` 流程确认 #5–#19 的历史关闭。
- **REQ-GH-03：** 推送 `origin/main` 后核验真实 GitHub Actions run 并记录 ID/URL/结论。

## Verification

- 在基线 `f49f7807ef649cdb23ade258dc6ab5f89d751938` 上运行新增 workflow 回归测试并记录 RED。
- 修复后在本地干净检出环境运行全部 CI 命令并记录结果。
- 推送后等待 GitHub Actions 的 `CI`、`OpenCode v2 Host Regression`、`BMAD Intake` 与 `BMAD Story Sync` 完成并核验最新 `main` run。
- 核验 M1–M5 清理结果、保留 milestone 计数、#5–#19 的 `accepted` 审计标记与最终工作树。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-docs-validation/epic-docs-validation.md
- GitHub issue — https://github.com/wqwz111/bmad-glab/issues/20
- spec — _bmad-output/spec-ci-github-delivery.md
