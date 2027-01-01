---
tracker_id: "6"
id: 2
type: story
title: "GitLab 仓库边界解析与 Sofia 工单 Store 映射"
parent: "epic-control-plane"
covers: ["E01-REQ-02","E01-REQ-03","E01-REQ-04","E01-REQ-05"]
okrs: ["OKR-1","OKR-2"]
invariants: ["INV-1","INV-2"]
context: ["docs/architecture.md", "docs/capability-matrix.md", "_bmad-output/spec-bmad-glab.md"]
after: [1]
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/6"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:41Z"
admitted_from_hash: "sha256:235f27e16cc3b6ab8abe153b8402b8c6fe62534323f7d8e84966849ca19c7b91"
issue_repo: "wqwz111/bmad-glab"
---

# GitLab 仓库边界解析与 Sofia 工单 Store 映射

## Description

交付 GitLab 仓库边界解析与 Sofia 工单 Store 映射，完整保留 bmad-gh 对应能力在 GitLab 语义下的可观察行为、失败边界、安全守卫与结构化报告。

## Requirements

- **E01-REQ-02 — 验收路径 1：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E01-REQ-02 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E01-REQ-03 — 验收路径 2：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E01-REQ-03 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E01-REQ-04 — 验收路径 3：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E01-REQ-04 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。
- **E01-REQ-05 — 验收路径 4：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E01-REQ-05 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。

## Invariants & Boundaries

- Binding invariants: INV-1, INV-2
- Must not change: 不得把 issue 写入 codeProject、把自动合并默认打开、把手工 waiver 当作 Autopilot 通过，或声称已做真实 GitLab 在线验证。

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-02 | 合法输入与完整配置 | 输出符合契约 JSON/文件且状态一致 | Vitest 行为测试与 CLI 契约 |
| E01-REQ-05 | 越界项目/失败依赖/冲突状态 | 非零退出、结构化原因、无越界写入 | 负向 Vitest + fake glab/临时仓库 |

Verify: 运行该 story 对应测试文件与 npm run check，并在最终批次运行全量 npm test。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-control-plane/epic-control-plane.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): 采用 GitLab REST v4 + 标准 glab api/glab mr 契约，测试使用 fake glab。

