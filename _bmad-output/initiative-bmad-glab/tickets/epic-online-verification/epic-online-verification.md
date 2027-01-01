---
tracker_id: "21"
remote: "https://github.com/wqwz111/bmad-glab/issues/21"
tracker_status: "in-progress"
type: epic
title: "真实 GitLab 在线验证与 v0.1.0 遗留项收口"
parent: "initiative-bmad-glab"
covers: ["CAP-4"]
okrs: ["OKR-6"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["_bmad-output/spec-gitlab-online-verification.md", "docs/architecture.md", "docs/capability-matrix.md", "docs/development/testing.md"]
companions: ["docs/capability-matrix.md", "docs/development/testing.md"]
after: []
refined: true
risk: high
origin: "planned_issue"
admitted_at: "2027-01-01T22:25:50.763Z"
admitted_from_hash: "sha256:e20a9e32904a28b6eb8798cef007687b9790d3b373ee251ea3d12dc56aca76b1"
issue_repo: "wqwz111/bmad-glab"
---

# 真实 GitLab 在线验证与 v0.1.0 遗留项收口

## Description

使用临时真实 GitLab CE 19.7.0（Free plan）与标准 `glab` CLI / REST API v4，对 bmad-glab v0.1.0 的核心路径、Runner/Pipeline、同步、Autopilot 安全守卫、作用域隔离与触发能力进行真实在线验证，并收口真实模型 provider、OpenCode v2 UI 评估、隔离 cold review 与文档边界更新。

## Outcome

仓库交付可复用、默认测试不联网且由环境变量门控的在线 smoke 工具与完整证据；文档明确区分已在线验证与仍未验证边界；发现的产品缺陷以 bug issue 跟踪修复；测试资源、未清理临时资源与残余风险可审计；不记录任何 token。

## Requirements

- **E05-REQ-01 (OKR-6) — 仓库与工单控制面：** WHEN 在真实 GitLab 嵌套 namespace 中运行 bmad-glab 时，系统 shall 以标准 glab/REST v4 完成仓库解析、issue-first store、labels、milestones、父子与 blocked_by links。
- **E05-REQ-02 (OKR-6) — 跨项目交付与同步：** WHEN issueProject 与 codeProject 分离时，系统 shall 验证跨项目 closing reference、MR 创建/更新/head 断言、merged 证明、关闭时间新鲜度、Sync/Content Sync 与 Pipeline 五态。
- **E05-REQ-03 (OKR-6) — 作用域隔离与触发：** WHEN 创建最小权限 project/group access token 时，系统 shall 验证 issue/code/sync 权限隔离与越权拒绝，并验证 Runner、变量、schedule/trigger 与可行的 webhook relay。
- **E05-REQ-04 (OKR-6) — Autopilot 在线守卫：** WHEN 在真实 GitLab issue/MR/pipeline 上 smoke Autopilot 时，系统 shall 验证 lease、assist/hitl 命令、受控 consume 与 auto_merge 的路径、可信作者、Pipeline、head SHA 与 merge sha 守卫。
- **E05-REQ-05 (OKR-6) — 遗留项与交付边界：** WHEN 完成验证时，系统 shall 验证真实 DeepSeek 隔离调用路径，评估 OpenCode v2 自动化/人工残余项，执行隔离 CODEX_HOME 的 cold review，更新 README/docs/能力矩阵与结果证据，并通过全量本地与 GitHub Actions 门禁。

## Story Coverage Matrix

| **S1** | 真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口 | E05-REQ-01, E05-REQ-02, E05-REQ-03, E05-REQ-04, E05-REQ-05 | INV-1, INV-2, INV-3, INV-4, INV-5 | OKR-1, OKR-2, OKR-3, OKR-4, OKR-5, OKR-6 |

## Done when

- 所有可在真实 GitLab CE Free 19.7.0 上执行的验证均有真实命令、资源、IID、关键输出与时间证据。
- 无法在线验证或需人工操作的项目有明确原因、精确步骤与残余风险，不以 fake/mock 结果冒充在线结论。
- 发现的产品缺陷已以 bug issue 跟踪、修复并回归。
- GitHub epic、story、依赖、milestone 状态与本地工单树一致；最终 main 的 CI 与 OpenCode Host Regression 为 success。
- 未记录 token，未创建 tag/Release，未修改 `/root/bmad-gh`。

## Boundaries

- 真实 GitLab 是临时 Colab runtime；结束时保持 session、GitLab 与 cloudflared 运行。
- 不写入、不打印、不提交任何 PAT、scoped token、runner token 或模型密钥。
- 不夸大覆盖范围；Free plan 或环境限制导致不可验证的项目继续明确标为未验证。

## References

- parent — `_bmad-output/initiative-bmad-glab/initiative-bmad-glab.md`
- spec — `_bmad-output/spec-gitlab-online-verification.md`
- matrix — `docs/capability-matrix.md`
- testing — `docs/development/testing.md`
