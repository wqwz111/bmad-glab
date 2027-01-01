---
tracker_id: "4"
remote: "https://github.com/wqwz111/bmad-glab/issues/4"
tracker_status: "backlog"
type: epic
title: "文档、宿主兼容、验证与 v0.1.0 交付"
parent: "initiative-bmad-glab"
covers: ["CAP-4"]
okrs: ["OKR-6"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["_bmad-output/spec-bmad-glab.md", "docs/architecture.md", "docs/capability-matrix.md"]
companions: ["docs/capability-matrix.md"]
after: []
refined: true
risk: medium
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:35Z"
admitted_from_hash: "sha256:f312fd98307317465978db535bda27c05338ff9d77f30e0730dba78bb861efe4"
issue_repo: "wqwz111/bmad-glab"
---

# 文档、宿主兼容、验证与 v0.1.0 交付

## Description

完成中文文档套件、仓库治理、三宿主兼容与打包检查、全量测试/trace/评审，并精确维护 GitHub milestones/issues。

## Outcome

该 epic 完成后，对应的 GitLab 能力以可安装脚本、测试、模板和文档交付，错误边界 fail-closed，并可在 GitHub 的 epic/milestone 上准确观察进展。

## Requirements

- **E04-REQ-01 (OKR-6) — 文档套件：WHEN 用户或维护者阅读仓库时，系统 shall 提供精简 README 与完整中文 docs，说明安装、架构、语义、配置、测试和在线验证边界。**
- **E04-REQ-02 (OKR-6) — 仓库治理：WHEN 贡献者进入仓库时，系统 shall 通过 AGENTS.md 与 CONTRIBUTING.md 明确 BMAD、TEA、分支、提交、中文产物与版本规则。**
- **E04-REQ-03 (OKR-6) — 宿主兼容：WHEN 打包并加载插件时，系统 shall 证明 Codex、OpenCode v2 与 BMAD 模块都注册 13 个 skill，且版本五处一致。**
- **E04-REQ-04 (OKR-6) — 测试矩阵：WHEN 运行验证时，系统 shall 用 fake glab、临时 Git 与临时 BMAD 树覆盖成功、失败、幂等、跨项目与密钥隔离边界。**
- **E04-REQ-05 (OKR-6) — 门禁与评审：WHEN 完成最终修改时，系统 shall 运行全量测试/检查、BMAD validators、TEA trace/gate 与 high review 独立评审。**
- **E04-REQ-06 (OKR-6) — Dogfood 交付：WHEN 交付完成时，系统 shall 推送 main、保持 GitHub milestones/issues 与真实状态一致，并写 result/handoff；不得创建 tag/release。**

## Story Coverage Matrix

| **S1** | 文档、架构、能力矩阵与仓库治理 | E04-REQ-01, E04-REQ-02 | INV-4, INV-5 | OKR-6 |
| **S2** | 三宿主兼容、打包与只读发布检查 | E04-REQ-03 | INV-4, INV-5 | OKR-6 |
| **S3** | 全量验证、TEA/BMAD 门禁、独立评审与 Dogfood 交付 | E04-REQ-04, E04-REQ-05, E04-REQ-06 | INV-4, INV-5 | OKR-6 |

## Done when

- 本 epic 的所有 story 均有行为测试、文档与真实边界证据。
- 对应 E04-REQ 需求全部 trace 到验收测试或明确标记未验证。
- GitHub epic issue、子 issue、依赖和 milestone 状态与本地树一致。

## Boundaries

- 不引入与 BMAD v7 无关的兼容层或大型依赖。
- 不以 mock 测试替代关键失败路径；不声称真实 GitLab 在线验证。

## References

- parent — _bmad-output/initiative-bmad-glab/initiative-bmad-glab.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

