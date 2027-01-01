---
title: "bmad-gh → bmad-glab 能力对标矩阵"
status: ready
owner: Sofia / Winston
---

# 能力对标矩阵

本矩阵逐项映射 `/root/bmad-gh` 的 13 个 skill 与横切能力。默认验收以 fake `glab`、临时 Git 仓库、临时 BMAD 工单树和契约测试保证离线可重复；真实在线验证通过 `scripts/online/gitlab-smoke.mjs` 在具备真实凭据的环境显式执行，结果与限制见 `_bmad-output/gitlab-online-verification-result.md`。

| 能力 | bmad-gh 机制 | bmad-glab GitLab 机制 | 验收标准 | Epic / Story |
| --- | --- | --- | --- | --- |
| 仓库与工单上下文 | `resolve-repo.mjs`、`gh` repo、`[tickets] repo` | `resolve-repo.mjs`、嵌套组 project path、CI 变量、`issueProject`/`codeProject` | 解析 HTTPS/SSH/嵌套组；错配 host/project fail-closed | E1 / 1.2 |
| 共享原子控制面 | `github-core.mjs`、`github-ops.mjs` | `gitlab-core.mjs`、`gitlab-ops.mjs`、`glab api` REST v4 | 六个 JSON 动作、预览/执行一致、状态与 CI 映射有契约测试 | E1 / 1.3 |
| Sofia 工单 store | GitHub store starter | 完整 GitLab store 配置模板，`store=gitlab` | `tickets.py status/trace/mirror` 通过；Issue-first 映射无重复 | E1 / 1.2 |
| Story Init | 校验 live issue、默认安装 Autopilot、拒 local-first | 校验 GitLab live issue、project/IID/remote、默认安装 | 不创建重复 issue；缺失/跨项目映射零写入阻断 | E1 / 1.4 |
| Story Context | BMAD/TEA/worktree/branch 解析 | 同名能力 + GitLab 项目身份 + TEA gate | 纯解析与失败路径测试；分支映射正确 | E1 / 1.4 |
| TEA 固定门禁 | 4.10.3、artifact path、review/trace 一致性 | 同契约，支持 GitLab story result/MR 正文 | 版本/路径逃逸/缺失 fail-closed；Autopilot 拒绝 waiver | E1 / 1.4、E4 / 4.3 |
| GitLab Ops | 五动作 + PR/CI 校验 | 五动作增强 link-issues/milestone；MR head/pipeline 校验 | fake glab 记录真实 API 调用，拒绝错仓库/错 head | E1 / 1.3 |
| Story Build | issue-first 领取、worktree、TEA、handoff | 同流程 + GitLab labels/assignees、guard 脚本 | 临时仓库创建 worktree；caller stop_after 精确；无 live issue阻断 | E2 / 2.1 |
| Open MR | 推分支、创建/更新 PR、closing ref | 推分支、创建/更新 MR、跨项目 `Closes`、状态标签 | 重复执行幂等；MR head 与本地 HEAD 一致；错 host 阻断 | E2 / 2.2 |
| Story Review | 追加独立评审、修复、推送 | 同流程 + MR notes/description/TEA 重验 | 修复后提交/push，gate 失败不推送 | E2 / 2.2 |
| MR Check | PR 五态与失败摘要 | MR pipeline/jobs/bridges 五态，manual/skipped 保守处理 | green/pending/failed/timeout/no-checks 全覆盖 | E2 / 2.2 |
| Story Sync | merged PR 证明、标签/assignee 镜像、清理 | `closed_by` MR 证明、project 边界、`dropped`、worktree cleanup | dry-run 零写入；人工关闭需批准；错项目/错分支阻断 | E2 / 2.3 |
| Content Sync | 单向 title/body、冲突哈希 | 同状态机 + GitLab description、external source 隔离 | remote/both/baseline 冲突、写前重读与回滚测试 | E2 / 2.3 |
| Setup CI | Actions workflow + cross-repo relay | `.gitlab/ci` 模板、schedule/trigger/webhook relay、同步提交脚本 | MR/schedule/manual/trigger rules；不覆盖用户 CI；验签；仅提交报告工单文件 | E2 / 2.4 |
| Autopilot policy | v2 `gh-intake.toml`、schedule、models | v2 `glab-intake.toml`、时间窗、profile 隔离 | strict validate、禁止 `autopilot:*`、预算与密钥校验 | E3 / 3.1 |
| 统一 Intake | proposal、reducer、lease、migration、audit | 同领域模型 + GitLab label/note/link、membership | 命令角色、租约竞态、幂等迁移、strict audit 测试 | E3 / 3.1 |
| 模型 Triage | 隔离分析、schema、哈希、人工 `/bmad admit` | 独立 `triage-pipeline.mjs`、无 token 分析 | 无关键词回退；篡改/过期/隔离失败阻断 | E3 / 3.2 |
| 外部反馈 | GitHub Issue Forms、模型 proposal、显式接纳 | `.gitlab/issue_templates/*.md`、项目/组成员角色、接纳 | 四模板、未接纳隔离、哈希、事务化 materialize | E3 / 3.3 |
| Autopilot 执行 | plan/consume/auto-merge/TEA/恢复 | GitLab MR+merge `sha`、pipeline、Codex CLI、同运行关闭 | 路径/CI/head/lease 守卫；成功合并后 issue 关闭与 done 回写 | E3 / 3.4 |
| 安装器 | `install-autopilot.mjs`、drift/force/disabled | GitLab CI/脚本/策略安装器，幂等与 symlink 防护 | 首次/重复/冲突/force/disabled/enable 全覆盖 | E3 / 3.4 |
| 三宿主入口 | Codex、OpenCode v2、BMAD module | 同名入口，`skills/` 唯一事实源 | 清单、导出、加载、坏 skill 隔离与版本一致性测试 | E1 / 1.1、E4 / 4.2 |
| 文档与发布 | README/docs/AGENTS/发布检查 | 中文完整文档、只读 release check、0.1.0 | 无 tag/release；版本五处一致；文档声明在线验证边界 | E4 / 4.1、4.2 |
| 质量与 Dogfood | fake gh、临时 Git、TEA、GitHub issues | fake glab、临时 Git、TEA、GitHub milestones/issues | 全量测试/检查通过；所有 epic/story issue 与状态一致 | E4 / 4.3 |

## 真实在线验证状态

以下结果来自临时 GitLab CE 19.7.0（Free plan，2027-01-01）上的真实 `glab`/REST v4、shell Runner 与独立资源，不以 fake glab 结果代替。详细 IID、URL、命令与时间见 `_bmad-output/gitlab-online-verification-result.md`。

| 在线能力 | 状态 | 说明 |
| --- | --- | --- |
| 嵌套 namespace 与双项目解析 | 已验证 | 真实 `planning/issues` 与 `delivery/code` 分离，closing reference 正确 |
| 最小权限 token 隔离 | 已验证 | issue/code token 越项目访问被拒，sync token API 访问被拒 |
| Issue-first store、labels、milestones、mirror | 已验证 | 真实创建/读取、状态转换与 `tickets.py mirror` |
| Issue Links 父子关系 | 已验证 | `relates_to` 真实创建与读取 |
| Issue Links `blocked_by` | 受环境限制 | CE Free API 返回 400；产品 fail-closed 已验证，未放宽为 `relates_to` |
| 跨项目 MR、head 断言、merge sha | 已验证 | MR 创建/更新、错误 head 拒绝、错误 merge sha 409、正确 sha 合并 |
| merged proof 与关闭时间新鲜度 | 已验证 | 真实 merged MR 证明通过；注入过期关闭时间被拒；无 MR 关闭进入 `needs_decision` |
| Sync / Content Sync | 已验证 | 真实同步镜像与 content baseline/update/conflict；修复 GitLab description 尾随换行缺陷 |
| Pipeline 五态与 timeout | 已验证 | 真实 green/failed/pending/no-checks，等待超时映射为 `timeout` |
| Shell Runner 与受保护变量 | 已验证 | Runner online；main 可见 protected/public，非保护分支仅 public |
| Project Access Token 推送 | 已验证 | 真实 CI job 成功；修复 Runner `insteadOf/extraHeader` 覆盖缺陷 |
| CI_JOB_TOKEN 推送 | 受环境限制 | 真实 job 观察到 GitLab 拒绝推送；单独记录为未在线通过 |
| Schedule / Trigger / Webhook relay | 已验证 | 真实 schedule、trigger token 与 issue webhook 触发 pipeline，事件变量匹配 |
| Autopilot lease、assist/hitl、守卫与受控 auto-merge | 已验证 | 真实 GitLab MR/pipeline 上验证 lease、命令、路径/作者/CI/head/merge 守卫与合并闭环 |
| 真实模型隔离路径 | 已验证（含失败处理） | `deepseek-flash` 真实 proposal 写回成功；畸形响应记录 `model_failed`，无密钥泄漏 |
| OpenCode v2.6.7 TUI 加载 | 已验证（自动） | 隔离 XDG 下 TUI 启动、加载 bmad-glab 插件并完成 14 项插件协调 |
| 完整长时 Codex consume 循环 | 未在线验证 | 仅完成受控单步 smoke 与 no-op stub 材质化；完整周期需在目标环境验证 |
