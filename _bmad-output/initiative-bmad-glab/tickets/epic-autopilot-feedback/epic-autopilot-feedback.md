---
tracker_id: "3"
remote: "https://github.com/wqwz111/bmad-glab/issues/3"
tracker_status: "backlog"
type: epic
title: "Autopilot、统一 Intake 与外部反馈"
parent: "initiative-bmad-glab"
covers: ["CAP-3"]
okrs: ["OKR-4","OKR-5"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["_bmad-output/spec-bmad-glab.md", "docs/architecture.md", "docs/capability-matrix.md"]
companions: ["docs/capability-matrix.md"]
after: []
refined: true
risk: high
origin: "planned_issue"
admitted_at: "2027-01-01T16:03:32Z"
admitted_from_hash: "sha256:29f4274d32beb1cce46ea68bf789d7dea5af1f8e8d3688a8496a156594cc6cb1"
issue_repo: "wqwz111/bmad-glab"
---

# Autopilot、统一 Intake 与外部反馈

## Description

交付 v2 策略、统一 Intake/reducer/lease、隔离模型 triage 与外部反馈提案、显式接纳、受控消费、自动合并守卫和默认安装器。

## Outcome

该 epic 完成后，对应的 GitLab 能力以可安装脚本、测试、模板和文档交付，错误边界 fail-closed，并可在 GitHub 的 epic/milestone 上准确观察进展。

## Requirements

- **E03-REQ-01 (OKR-4) — 策略校验：WHEN 加载 glab-intake.toml 时，系统 shall 严格校验 v2 结构、默认安全值、禁止内部标签和阶段预算。**
- **E03-REQ-02 (OKR-4) — 计划与密钥：WHEN 计算 schedule/profile 时，系统 shall 使用配置时区与模型角色并确保 triage/feedback/consume 密钥环境名分离。**
- **E03-REQ-03 (OKR-4) — 统一 Intake：WHEN 处理 issue 或可信 note 命令时，系统 shall 通过纯函数 reducer、lease 与公开标签状态机决定接纳/暂停/重试。**
- **E03-REQ-04 (OKR-4) — 模型 Triage：WHEN issue 缺少显式类型时，系统 shall 在无 GitLab token 的隔离分析中生成经 schema/来源/哈希校验的 proposal，失败不回退关键词规则。**
- **E03-REQ-05 (OKR-4) — 迁移审计：WHEN 运行 migration、convert-labels、backfill 或 strict audit 时，系统 shall 幂等、预览可见并在不安全状态零写入。**
- **E03-REQ-06 (OKR-5) — 反馈来源：WHEN 收集外部反馈时，系统 shall 支持四种 GitLab issue 模板并按项目/组继承成员角色判定作者可信度。**
- **E03-REQ-07 (OKR-5) — 反馈提案：WHEN 分析外部反馈时，系统 shall 生成严格 JSON proposal，保留来源哈希并隔离未接纳内容。**
- **E03-REQ-08 (OKR-5) — 显式接纳：WHEN 维护者执行 accept-feedback 时，系统 shall 在锁内事务化创建 refined 工单、映射原 issue、移除反馈状态标签并隔离后续外部编辑。**
- **E03-REQ-09 (OKR-4) — 受控消费：WHEN Autopilot consume 运行时，系统 shall 执行 plan、路径/测试/模型/时间窗守卫并调用 Codex CLI，失败保存结构化原因。**
- **E03-REQ-10 (OKR-4) — 合并闭环：WHEN 显式启用 auto_merge 且全部条件满足时，系统 shall 以 head SHA 合并 MR，并在同一运行关闭 issue、回写 done。**
- **E03-REQ-11 (OKR-4) — 默认安装器：WHEN 安装或刷新 Autopilot 时，系统 shall 幂等写入模板/脚本/策略、支持 check/force/disabled/enable 并拒绝 symlink 逃逸。**

## Story Coverage Matrix

| **S1** | 策略 v2、统一 Intake、Reducer、租约与迁移审计 | E03-REQ-01, E03-REQ-02, E03-REQ-03, E03-REQ-05 | INV-1, INV-2, INV-3 | OKR-4, OKR-5 |
| **S2** | 隔离 Triage 模型 Pipeline 与 Proposal 校验 | E03-REQ-04 | INV-3 | OKR-4, OKR-5 |
| **S3** | 外部反馈模板、模型提案与显式接纳 | E03-REQ-06, E03-REQ-07, E03-REQ-08 | INV-1, INV-2, INV-3 | OKR-4, OKR-5 |
| **S4** | Autopilot 消费、自动合并守卫与默认安装器 | E03-REQ-09, E03-REQ-10, E03-REQ-11 | INV-1, INV-3 | OKR-4, OKR-5 |

## Done when

- 本 epic 的所有 story 均有行为测试、文档与真实边界证据。
- 对应 E03-REQ 需求全部 trace 到验收测试或明确标记未验证。
- GitHub epic issue、子 issue、依赖和 milestone 状态与本地树一致。

## Boundaries

- 不引入与 BMAD v7 无关的兼容层或大型依赖。
- 不以 mock 测试替代关键失败路径；不声称真实 GitLab 在线验证。

## References

- parent — _bmad-output/initiative-bmad-glab/initiative-bmad-glab.md
- architecture — docs/architecture.md
- matrix — docs/capability-matrix.md

