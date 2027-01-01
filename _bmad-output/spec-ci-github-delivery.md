---
title: "修复 0.1.0 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷"
ticket: "20"
source: "GitHub issue #20 / Story 4.3 交付核验"
status: ready-for-dev
review: high
baseline_revision: "f49f7807ef649cdb23ade258dc6ab5f89d751938"
---

# 修复 0.1.0 CI 环境顺序、质量门禁与 GitHub 交付跟踪缺陷

## Intent

修复 `origin/main` 上连续失败的 GitHub Actions CI，使干净 runner 真实通过 lint、全量测试、宿主兼容、pinned BMAD 校验与只读发布检查；同时清理 GitHub milestone 与 bmad-gh `unmerged-close` 跟踪遗留，并以真实 GitHub Actions run 作为最终证明。

## Invariants

- **INV-1 — 干净环境：** CI 不得依赖本地预装 `uv`、未提交文件或 `/root/bmad-gh` 工作区。
- **INV-2 — 质量门禁不削弱：** 不删除、跳过或弱化测试；CI 覆盖范围不得少于现有本地验证。
- **INV-3 — 真实证据：** 最终结论以 `origin/main` 上实际 GitHub Actions run 为准，记录 run ID、URL 与结论。
- **INV-4 — 发布边界：** 不创建 tag/Release，不写入密钥，不修改 `/root/bmad-gh`，不伪造真实 GitLab 在线验证。
- **INV-5 — 跟踪一致：** 所有保留 milestone 均关联真实 issue；历史关闭仅通过 bmad-gh 受支持的维护者命令确认，不使用普通评论伪装。

## Requirements

- **REQ-01：** `.github/workflows/ci.yml` shall 在所有调用 `uv` 的步骤之前安装 `uv`。
- **REQ-02：** CI shall 覆盖 `npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、`resolve_config`、ticket tree 校验与只读 release check。
- **REQ-03：** CI shall 检出 pinned BMAD v7.2.1 并执行 manifest 与全部 skill 的 strict 校验。
- **REQ-04：** 仓库 shall 增加针对 CI workflow 结构的有行为意义的防回归测试。
- **REQ-05：** GitHub milestones M1–M5 shall 删除，保留的 milestone 状态 shall 准确反映关联 issue。
- **REQ-06：** #5–#19 shall 通过维护者 `/bmad accept` 命令生成 bmad-gh `accepted` 审计标记。
- **REQ-07：** 最终 `_bmad-output/` 结果文档与本地工单树 shall 记录真实命令、run ID、URL、结论和残余未验证风险。

## Verification Plan

| Requirement | Verification |
| --- | --- |
| REQ-01..04 | 在基线提交运行新增 workflow 测试观察 RED；修复后在干净临时检出（无未跟踪文件）执行 CI 全部门禁并观察 GREEN。 |
| REQ-05 | GitHub API 查询全部 milestone 与 issue 计数，确认 M1–M5 不存在、保留项均有关联 issue 且状态正确。 |
| REQ-06 | 检查 #5–#19 评论包含 bmad-gh `accepted` 审计标记，并核验后续 `BMAD Intake` run 不再报告 `unmerged_close` 待确认。 |
| REQ-07 | 等待并 `gh run view` 核验最新 `main` 的 CI、OpenCode v2 Host Regression、BMAD Intake 与 BMAD Story Sync run。 |
