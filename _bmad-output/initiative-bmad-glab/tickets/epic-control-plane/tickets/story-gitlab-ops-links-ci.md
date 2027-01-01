---
tracker_id: "7"
id: 3
type: story
title: "共享 GitLab Ops、Issue Links 与 CI 五态契约"
parent: "epic-control-plane"
covers: ["E01-REQ-06"]
okrs: ["OKR-1","OKR-2"]
invariants: ["INV-1","INV-4"]
context: ["docs/architecture.md", "docs/capability-matrix.md", "_bmad-output/spec-bmad-glab.md"]
after: [2]
assignee: "wqwz111"
refined: true
hitl: false
risk: "high"
remote: "https://github.com/wqwz111/bmad-glab/issues/7"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:44Z"
admitted_from_hash: "sha256:2f2db6a22d4e32cf535d450b971e9e523818579ab9330a916e456f3d12f4e18a"
issue_repo: "wqwz111/bmad-glab"
---

# 共享 GitLab Ops、Issue Links 与 CI 五态契约

## Description

交付 共享 GitLab Ops、Issue Links 与 CI 五态契约，完整保留 bmad-gh 对应能力在 GitLab 语义下的可观察行为、失败边界、安全守卫与结构化报告。

## Requirements

- **E01-REQ-06 — 验收路径 1：** WHEN 调用本 story 的公开入口时，系统 shall 满足 epic 中 E01-REQ-06 的行为并输出可验证结果；IF 输入、项目边界、head、权限、密钥或门禁不合规，THEN 系统 shall fail-closed 且不产生越界写入。

## Invariants & Boundaries

- Binding invariants: INV-1, INV-4
- Must not change: 不得把 issue 写入 codeProject、把自动合并默认打开、把手工 waiver 当作 Autopilot 通过，或声称已做真实 GitLab 在线验证。

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-06 | 合法输入与完整配置 | 输出符合契约 JSON/文件且状态一致 | Vitest 行为测试与 CLI 契约 |
| E01-REQ-06 | 越界项目/失败依赖/冲突状态 | 非零退出、结构化原因、无越界写入 | 负向 Vitest + fake glab/临时仓库 |

Verify: 运行该 story 对应测试文件与 npm run check，并在最终批次运行全量 npm test。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-control-plane/epic-control-plane.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): 采用 GitLab REST v4 + 标准 glab api/glab mr 契约，测试使用 fake glab。

