---
tracker_id: "1"
remote: "https://github.com/wqwz111/bmad-glab/issues/1"
tracker_status: "backlog"
type: epic
title: "GitLab 控制面与工程基线"
parent: "initiative-bmad-glab"
covers: ["CAP-1"]
okrs: ["OKR-1","OKR-2"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["_bmad-output/spec-bmad-glab.md", "docs/architecture.md", "docs/capability-matrix.md"]
companions: ["docs/capability-matrix.md"]
after: []
refined: true
risk: high
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:26Z"
admitted_from_hash: "sha256:7ed03e41f7ed76d5bfbd93ac6550463deaaa893c6747a8648fe7530b6384e115"
issue_repo: "wqwz111/bmad-glab"
---

# GitLab 控制面与工程基线

## Description

建立 Node 工程、三宿主包装、GitLab 项目边界、Sofia 工单 store、共享原子 Ops、Issue Links/MR/CI 契约与 TEA/Story Context/Init 基线。

## Outcome

该 epic 完成后，对应的 GitLab 能力以可安装脚本、测试、模板和文档交付，错误边界 fail-closed，并可在 GitHub 的 epic/milestone 上准确观察进展。

## Requirements

- **E01-REQ-01 (OKR-1) — 工程与宿主基线：WHEN 安装或测试包时，系统 shall 暴露 v0.1.0 的 Codex、OpenCode v2 与 BMAD 模块入口并共用 skills 唯一事实源。**
- **E01-REQ-02 (OKR-2) — 项目解析：WHEN 解析本地 remote、CI 变量或 [tickets] repo 时，系统 shall 支持嵌套 GitLab namespace 与 host 并输出规范化 issue/code project。**
- **E01-REQ-03 (OKR-2) — 跨项目边界：IF issueProject 与 codeProject 的 host 不兼容或调用路由错误，THEN 系统 shall 在任何写入前 fail-closed。**
- **E01-REQ-04 (OKR-1) — GitLab store：WHEN Sofia 查看工单时，系统 shall 用完整 store = gitlab 配置并通过 tickets.py status/trace/mirror 维护本地树。**
- **E01-REQ-05 (OKR-2) — 工单映射：WHEN 发布或同步工单时，系统 shall 使用 milestone、类型/状态/风险标签、relates_to 父级和 is_blocked_by 依赖表达 BMAD 关系。**
- **E01-REQ-06 (OKR-2) — 原子 Ops：WHEN 调用共享 Ops 动作时，系统 shall 以 glab api 校验项目、MR head SHA 与 Pipeline 五态并输出可审计 JSON。**
- **E01-REQ-07 (OKR-1) — 上下文与 TEA：WHEN 开始或验证 story 时，系统 shall 解析 worktree/branch/TEA artifacts 并在版本、路径或 gate 不合规时 fail-closed。**

## Story Coverage Matrix

| **S1** | 工程基线、三宿主包装与版本门禁 | E01-REQ-01 | INV-3, INV-5 | OKR-1, OKR-2 |
| **S2** | GitLab 仓库边界解析与 Sofia 工单 Store 映射 | E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05 | INV-1, INV-2 | OKR-1, OKR-2 |
| **S3** | 共享 GitLab Ops、Issue Links 与 CI 五态契约 | E01-REQ-06 | INV-1, INV-4 | OKR-1, OKR-2 |
| **S4** | Story Context、Story Init 与 TEA 固定门禁 | E01-REQ-07 | INV-1, INV-2, INV-3 | OKR-1, OKR-2 |

## Done when

- 本 epic 的所有 story 均有行为测试、文档与真实边界证据。
- 对应 E01-REQ 需求全部 trace 到验收测试或明确标记未验证。
- GitHub epic issue、子 issue、依赖和 milestone 状态与本地树一致。

## Boundaries

- 不引入与 BMAD v7 无关的兼容层或大型依赖。
- 不以 mock 测试替代关键失败路径；不声称真实 GitLab 在线验证。

## References

- parent — _bmad-output/initiative-bmad-glab/initiative-bmad-glab.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

