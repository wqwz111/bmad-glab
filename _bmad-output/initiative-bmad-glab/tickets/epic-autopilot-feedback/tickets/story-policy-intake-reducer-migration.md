---
tracker_id: "13"
id: 1
type: story
title: "策略 v2、统一 Intake、Reducer、租约与迁移审计"
parent: "epic-autopilot-feedback"
covers: ["E03-REQ-01","E03-REQ-02","E03-REQ-03","E03-REQ-05"]
okrs: ["OKR-4","OKR-5"]
invariants: ["INV-1","INV-2","INV-3"]
context: ["docs/architecture.md", "docs/capability-matrix.md", "_bmad-output/spec-bmad-glab.md"]
after: []
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/13"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T16:04:14Z"
admitted_from_hash: "sha256:b02d9b2d42bbad366ccd02d9ef48b44b4dd30e0e2b2af1cc6c56a014346b35f2"
issue_repo: "wqwz111/bmad-glab"
---

# 策略 v2、统一 Intake、Reducer、租约与迁移审计

## Description

交付 策略 v2、统一 Intake、Reducer、租约与迁移审计，完整保留 bmad-gh 对应能力在 GitLab 语义下的可观察行为、失败边界、安全守卫与结构化报告。

## Requirements

- **E03-REQ-01 — 验收路径 1：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-01 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E03-REQ-02 — 验收路径 2：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-02 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E03-REQ-03 — 验收路径 3：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-03 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E03-REQ-05 — 验收路径 4：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-05 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。

## Invariants & Boundaries

- Binding invariants: INV-1, INV-2, INV-3
- Must not change: 不得把 issue 写入 codeProject、把自动合并默认打开、把手工 waiver 当作 Autopilot 通过，或声称已做真实 GitLab 在线验证。

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-01 | 合法输入与完整配置 | 输出符合契约 JSON/文件且状态一致 | Vitest 行为测试与 CLI 契约 |
| E03-REQ-05 | 越界项目/失败依赖/冲突状态 | 非零退出、结构化原因、无越界写入 | 负向 Vitest + fake glab/临时仓库 |

Verify: 运行该 story 对应测试文件与 npm run check，并在最终批次运行全量 npm test。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): 采用 GitLab REST v4 + 标准 glab api/glab mr 契约，测试使用 fake glab。

