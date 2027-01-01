---
tracker_id: "2"
remote: "https://github.com/wqwz111/bmad-glab/issues/2"
tracker_status: "backlog"
type: epic
title: "手工交付闭环与 13 个 GitLab Skills"
parent: "initiative-bmad-glab"
covers: ["CAP-2"]
okrs: ["OKR-1","OKR-2","OKR-3"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["_bmad-output/spec-bmad-glab.md", "docs/architecture.md", "docs/capability-matrix.md"]
companions: ["docs/capability-matrix.md"]
after: []
refined: true
risk: high
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:29Z"
admitted_from_hash: "sha256:e94742932c50b78e13e0b098d6b5fd1f6579e47c94de4dfbedfc0cd30d931be2"
issue_repo: "wqwz111/bmad-glab"
---

# 手工交付闭环与 13 个 GitLab Skills

## Description

交付 Story Build、Open MR、Review、MR Check、Sync、Content Sync、Setup CI 及其 CI/触发语义，支持 worktree、TEA、合并证明和跨项目边界。

## Outcome

该 epic 完成后，对应的 GitLab 能力以可安装脚本、测试、模板和文档交付，错误边界 fail-closed，并可在 GitHub 的 epic/milestone 上准确观察进展。

## Requirements

- **E02-REQ-01 (OKR-1) — 工单领取：WHEN Story Build 选择就绪工单时，系统 shall 校验 live issue，领取状态并创建或复用 story/<ticket_key> worktree。**
- **E02-REQ-02 (OKR-1) — 守卫与交接：WHEN 构建或外部编排接管时，系统 shall 执行 admission/feedback/path/TEA guardrails 并按 stop_after 输出真实副作用。**
- **E02-REQ-03 (OKR-2, OKR-3) — Open MR：WHEN 推送 story 分支时，系统 shall 创建或更新 MR、写入精确 closing reference、应用双项目标签并保持幂等。**
- **E02-REQ-04 (OKR-3) — Review：WHEN 对 MR 追加评审时，系统 shall 运行独立评审与 TEA 重验，只在通过后提交并推送修复。**
- **E02-REQ-05 (OKR-3) — MR Check：WHEN 查询 MR CI 时，系统 shall 输出 green/pending/failed/timeout/no-checks，且不把 manual/no-checks 当绿灯。**
- **E02-REQ-06 (OKR-2, OKR-3) — Story Sync：WHEN issue 关闭时，系统 shall 验证同项目默认分支已合并 MR 与精确 closing reference，再镜像状态并清理本地 worktree。**
- **E02-REQ-07 (OKR-3) — Content Sync：WHEN 同步本地 title/body 时，系统 shall 支持 dry-run/check、哈希基线和写前重读，遇远端双改时零写入。**
- **E02-REQ-08 (OKR-3) — Setup CI：WHEN 安装 CI 时，系统 shall 幂等写入 .gitlab/ci 模板与脚本，保留用户自定义配置并报告 include 指令。**
- **E02-REQ-09 (OKR-3) — 触发模型：WHEN schedule、manual、trigger 或 webhook relay 触发时，系统 shall 以最小事件变量进入代码项目并重新读取 live issue 验证。**

## Story Coverage Matrix

| **S1** | Story Build、Admission/Feedback 守卫与结构化交接 | E02-REQ-01, E02-REQ-02 | INV-1, INV-2, INV-3 | OKR-1, OKR-2, OKR-3 |
| **S2** | Story Open MR、Review 与 MR Check | E02-REQ-03, E02-REQ-04, E02-REQ-05 | INV-1, INV-2 | OKR-1, OKR-2, OKR-3 |
| **S3** | Story Sync 与 Content Sync | E02-REQ-06, E02-REQ-07 | INV-1, INV-2 | OKR-1, OKR-2, OKR-3 |
| **S4** | Story Setup CI、跨项目触发与 Webhook Relay | E02-REQ-08, E02-REQ-09 | INV-1, INV-3 | OKR-1, OKR-2, OKR-3 |

## Done when

- 本 epic 的所有 story 均有行为测试、文档与真实边界证据。
- 对应 E02-REQ 需求全部 trace 到验收测试或明确标记未验证。
- GitHub epic issue、子 issue、依赖和 milestone 状态与本地树一致。

## Boundaries

- 不引入与 BMAD v7 无关的兼容层或大型依赖。
- 不以 mock 测试替代关键失败路径；不声称真实 GitLab 在线验证。

## References

- parent — _bmad-output/initiative-bmad-glab/initiative-bmad-glab.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

