---
tracker_id: ""
type: initiative
title: "bmad-glab 0.1.0 GitLab 完整对标"
parent: ""
covers: []
okrs: ["OKR-1", "OKR-2", "OKR-3", "OKR-4", "OKR-5", "OKR-6"]
sources: ["_bmad-output/spec-bmad-glab.md", "docs/capability-matrix.md"]
companions: ["docs/architecture.md", "docs/capability-matrix.md"]
after: []
risk: high
---

# bmad-glab 0.1.0 GitLab 完整对标

## Description

本 initiative 将 bmad-gh 的 13 个 skill、默认 Autopilot、issue-first Intake、模型驱动外部反馈、跨仓库 issue 源和三宿主入口完整映射到 GitLab，并让 bmad-glab 工程自身由 BMAD v7 与 GitHub Issues 跟踪面管理。

## Outcome

维护者可以在 GitLab 项目中用与 bmad-gh 等价的 BMAD v7 流程创建工单、领取构建、提交 MR、观察 Pipeline、同步状态、运行受控 Autopilot 并显式接纳外部反馈；同时能在 GitHub 上准确查看本 initiative 的 milestone、epic 与 story 进度。

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | 13 个 bmad-gh skill 的 GitLab 对标覆盖 | 0/13 | 13/13 skill 具备 GitLab 语义与可执行脚本/契约 | 三宿主均加载全部 skill | 技能、安装器与文档可重复验证 | skills/packaging/host tests | epic-control-plane, epic-manual-delivery |
| OKR-2 | Issue-first 与跨项目边界安全 | 无 GitLab 实现 | issueProject/codeProject 解析、链接与状态映射 | 跨项目 MR 与 token 隔离完整 | 错误项目/主机/head 全部 fail-closed | core/ops/sync tests | epic-control-plane, epic-manual-delivery |
| OKR-3 | 手工交付闭环 | 0 | build/open MR/review/MR check | sync/content/CI 完整 | 临时仓库端到端全绿 | E2 tests | epic-manual-delivery |
| OKR-4 | 默认 Autopilot 与 Intake | 0 | v2 policy、plan、intake reducer | lease/迁移/恢复完整 | 自动合并与同运行关闭受全守卫约束 | autopilot tests | epic-autopilot-feedback |
| OKR-5 | 外部反馈显式接纳 | 0 | 四模板与角色判定 | 隔离模型 proposal 与哈希 | 事务化接纳与来源隔离 | feedback tests | epic-autopilot-feedback |
| OKR-6 | 工程文档、验证与交付 | 仅初始 README | 中文文档与基础测试 | 全量测试、BMAD/TEA 验证 | 独立评审、真实在线验证、dogfood 与 0.1.0 就绪 | 命令日志与评审记录 | epic-docs-validation, epic-online-verification |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | GitLab 控制面、仓库边界、工单 store 与工程基线 | epic-control-plane | OKR-1, OKR-2 |
| CAP-2 | 13 个 skill 的手工交付闭环与 GitLab CI 模板 | epic-manual-delivery | OKR-1, OKR-2, OKR-3 |
| CAP-3 | 默认 Autopilot、统一 Intake、模型 Triage 与外部反馈 | epic-autopilot-feedback | OKR-4, OKR-5 |
| CAP-4 | 文档、宿主兼容、全量验证证据与交付 | epic-docs-validation, epic-online-verification | OKR-6 |

## Invariants

- **INV-1 — Issue/代码边界：** issue 数据只写 issueProject，代码/MR/Pipeline 只写 codeProject。
- **INV-2 — Issue-first：** 正式工单必须有 live issue；本地树只保存规划工作副本。
- **INV-3 — 默认安全：** 安装模板不自动合并、外部反馈默认关闭、模型隔离、TEA fail-closed。
- **INV-4 — 在线边界可审计：** 默认本机测试只使用 fake glab、临时 Git 仓库和契约测试；真实 GitLab、模型与宿主在线验证必须显式门控、脱敏留证，并如实记录环境限制与未验证项。
- **INV-5 — 发布边界：** 初始版本 0.1.0，不创建 tag 或 Release。

## Done when

- OKR-1 至 OKR-6 的 Passable 边界均有自动化验收测试证明。
- npm test、npm run check、BMAD validators、TEA trace/gate 与 release check 全通过。
- GitHub 上所有 milestone、epic/story issue、父子/依赖关系与最终状态准确一致。
- 文档完整说明 GitLab 语义差异、安装、权限、配置、在线验证边界与遗留风险。

## Boundaries

- Non-goal: 不把真实 GitLab、模型或宿主凭据写入仓库、日志、报告或 artifact；真实在线验证仅在显式门控的临时环境中执行。
- Non-goal: 不创建 tag、GitHub Release 或 GitLab Release。
- Non-goal: 不修改 /root/bmad-gh。
- Non-goal: 不默认启用自动合并、外部反馈自动接纳或高风险工作流权限。

## References

- spec — _bmad-output/spec-bmad-glab.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

## Notes

- Decision (2027-01-01): Initiative 映射为 GitHub milestone，Epic 为父 issue，Story 为其子 issue；阶段里程碑按 Epic 分组以便观察进度。

