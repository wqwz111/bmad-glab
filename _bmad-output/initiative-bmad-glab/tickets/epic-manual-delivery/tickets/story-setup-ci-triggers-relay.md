---
tracker_id: "12"
id: 4
type: story
title: "Story Setup CI、跨项目触发与 Webhook Relay"
parent: "epic-manual-delivery"
covers: ["E02-REQ-08","E02-REQ-09"]
okrs: ["OKR-1","OKR-2","OKR-3"]
invariants: ["INV-1","INV-3"]
context: ["docs/architecture.md", "docs/capability-matrix.md", "_bmad-output/spec-bmad-glab.md"]
after: [2]
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/12"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T16:04:11Z"
admitted_from_hash: "sha256:12a59bb36d769bdc11fc6f19f05378f467897c6c24fd179fe942a1e8b973b9ae"
issue_repo: "wqwz111/bmad-glab"
---

# Story Setup CI、跨项目触发与 Webhook Relay

## Description

交付 Story Setup CI、跨项目触发与 Webhook Relay，完整保留 bmad-gh 对应能力在 GitLab 语义下的可观察行为、失败边界、安全守卫与结构化报告。

## Requirements

- **E02-REQ-08 — 验收路径 1：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E02-REQ-08 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E02-REQ-09 — 验收路径 2：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E02-REQ-09 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。

## Invariants & Boundaries

- Binding invariants: INV-1, INV-3
- Must not change: 不得把 issue 写入 codeProject、把自动合并默认打开、把手工 waiver 当作 Autopilot 通过，或声称已做真实 GitLab 在线验证。

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-08 | 合法输入与完整配置 | 输出符合契约 JSON/文件且状态一致 | Vitest 行为测试与 CLI 契约 |
| E02-REQ-09 | 越界项目/失败依赖/冲突状态 | 非零退出、结构化原因、无越界写入 | 负向 Vitest + fake glab/临时仓库 |

Verify: 运行该 story 对应测试文件与 npm run check，并在最终批次运行全量 npm test。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-manual-delivery/epic-manual-delivery.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): 采用 GitLab REST v4 + 标准 glab api/glab mr 契约，测试使用 fake glab。

