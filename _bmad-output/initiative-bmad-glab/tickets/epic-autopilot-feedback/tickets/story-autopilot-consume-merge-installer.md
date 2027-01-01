---
tracker_id: "16"
id: 4
type: story
title: "Autopilot 消费、自动合并守卫与默认安装器"
parent: "epic-autopilot-feedback"
covers: ["E03-REQ-09","E03-REQ-10","E03-REQ-11"]
okrs: ["OKR-4","OKR-5"]
invariants: ["INV-1","INV-3"]
context: ["docs/architecture.md", "docs/capability-matrix.md", "_bmad-output/spec-bmad-glab.md"]
after: [1,2,3,"2.4"]
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/16"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T16:04:24Z"
admitted_from_hash: "sha256:b72b043b01f7959a2686f43b654ce9a97d3b44eba143cbdcae40d5e919fa9145"
issue_repo: "wqwz111/bmad-glab"
---

# Autopilot 消费、自动合并守卫与默认安装器

## Description

交付 Autopilot 消费、自动合并守卫与默认安装器，完整保留 bmad-gh 对应能力在 GitLab 语义下的可观察行为、失败边界、安全守卫与结构化报告。

## Requirements

- **E03-REQ-09 — 验收路径 1：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-09 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E03-REQ-10 — 验收路径 2：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-10 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E03-REQ-11 — 验收路径 3：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E03-REQ-11 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。

## Invariants & Boundaries

- Binding invariants: INV-1, INV-3
- Must not change: 不得把 issue 写入 codeProject、把自动合并默认打开、把手工 waiver 当作 Autopilot 通过，或声称已做真实 GitLab 在线验证。

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-09 | 合法输入与完整配置 | 输出符合契约 JSON/文件且状态一致 | Vitest 行为测试与 CLI 契约 |
| E03-REQ-11 | 越界项目/失败依赖/冲突状态 | 非零退出、结构化原因、无越界写入 | 负向 Vitest + fake glab/临时仓库 |

Verify: 运行该 story 对应测试文件与 npm run check，并在最终批次运行全量 npm test。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): 采用 GitLab REST v4 + 标准 glab api/glab mr 契约，测试使用 fake glab。

