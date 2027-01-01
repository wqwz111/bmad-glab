# BMAD Autopilot 参考

bmad-glab-autopilot 是默认集成并启用的统一 issue-first Intake 控制器与受控执行器。策略文件为 _bmad/custom/glab-intake.toml（version = 2）。

## 命令

~~~bash
node skills/bmad-glab-autopilot/scripts/autopilot.mjs check --strict --policy _bmad/custom/glab-intake.toml
node skills/bmad-glab-autopilot/scripts/autopilot.mjs plan --dry-run --policy _bmad/custom/glab-intake.toml
node skills/bmad-glab-autopilot/scripts/autopilot.mjs handle --issue 42
node skills/bmad-glab-autopilot/scripts/autopilot.mjs consume --policy _bmad/custom/glab-intake.toml
node skills/bmad-glab-autopilot/scripts/autopilot.mjs summary
node skills/bmad-glab-autopilot/scripts/autopilot.mjs audit --strict
node skills/bmad-glab-autopilot/scripts/autopilot.mjs migrate --dry-run
node skills/bmad-glab-autopilot/scripts/autopilot.mjs convert-labels --dry-run
node skills/bmad-glab-autopilot/scripts/autopilot.mjs backfill-legacy-issues --dry-run
node skills/bmad-glab-autopilot/scripts/autopilot.mjs accept-feedback --issue 42 --type bug
~~~

## 策略与默认安全值

安装模板默认：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| enabled | true | 默认集成，可显式关闭 |
| intake.mode | auto | 显式类型快速接纳，缺类型走提案 |
| intake.admission | issue_first | 所有正式工单先有 live Issue |
| consume.mode | auto | 满足条件时受控消费 |
| consume.auto_merge | false | 最终合入留给人工 |
| consume.require_ci_green | true | 合并/完成前要求 Pipeline 绿灯 |
| intake.external_feedback.enabled | false | 外部反馈默认关闭 |
| intake.triage.mode | proposal | 模型只生成提案，不自动写标签/本地工单 |

严格校验会拒绝 autopilot:* 内部标签、版本不符、非 issue_first 准入、阶段预算不小于 lease TTL、模型密钥环境名重叠、反馈状态标签缺失或重复以及不安全模型 base_url。

## 调度与模型

schedule.windows 支持 IANA timezone、days、start/end 与 dates；dates 优先于周期窗口。示例模板覆盖工作日空闲窗、周末与 2027 节假日。on_outside_window = pause 时窗口外不消费。

models.roles 显式映射 plan、implement、review、triage、feedback_analysis 到 profiles。consume 的 plan/implement/review 可共享 consume profile；triage 与 feedback_analysis 的环境名必须与 consume 及其他角色分离。

模型密钥只进入对应隔离上下文：

- plan、writeback、接纳与 artifact 不接收模型密钥。
- triage/feedback 分析使用 env -i 白名单，无 GitLab token、无仓库写工具。
- consume 先以 implement profile 启动 Codex，再以独立 review profile 启动独立 Codex 评审；每次只注入所选 profile 的模型密钥，并剔除 GitLab/GitHub/relay 凭据。

## Issue-first Intake

显式类型标签进入快速路径：story、spike、bug 可消费，epic 只作容器。多个类型标签冲突时跳过。缺类型 Issue 由隔离模型生成严格 JSON proposal，经 schema、来源 hash 与 proposal hash 校验后写回评论；维护者 /bmad admit 后才材料化本地工单。模型失败不回退关键词规则。

评论命令只接受配置角色：/bmad run、admit、pause、resume、retry、drop、accept-feedback &lt;type&gt;。`consume.mode = "assist"` 与本地 `hitl=true` 工单要求最新可信 `/bmad run` 授权；默认 `auto` 模式下非 hitl 工单按策略自动消费。控制面使用公开标签、assignee 与 issue/MR 状态，不写 autopilot:* 标签。

## Lease 与恢复

消费前写入带 id、actor、expires 的评论 lease marker，写入后重读并确认唯一活跃 lease。已有其他活跃 lease 时跳过；implement/review/Open MR/merge 前再次确认该 lease 仍为唯一活跃 owner。失败在 issue 写 bmad-glab:failed marker，lease 结束写入 lease-ended marker，且只有当前 lease 仍拥有锁时才把 `in-progress` 退回 `backlog`。重试受 max_attempts、retry_backoff_minutes 与 24 小时 max_daily_runs 约束，日上限统计包括已关闭 issue 的当日 lease。`tea_unavailable` 不自动重试，需维护者显式 `/bmad retry`。

## 受控消费与自动合并

consume 自动接纳时只创建本地工作副本；未 refined 的工单停在 needs_refinement。执行前校验 TEA 配置与 artifact 根、路径 guardrails、worktree 和 lease。

自动合并只有在维护者显式开启 auto_merge = true 时才可能发生，且要求：

- MR 属于 codeProject、非 fork、同项目源/目标；
- 目标为默认分支，source branch 为 story/*；
- 作者角色为 owner/maintainer；
- 非 draft、无冲突、detailed_merge_status 允许合并；
- Pipeline 为 green（require_ci_green = true 时）；
- 变更文件数与 allow/forbid 路径通过；
- 合并前重读 head SHA 与消费时一致；
- Merge API 传 sha；成功后同一次运行关闭关联 Issue、验证 merged proof 并回写本地 done。

## TEA 门禁

固定使用 TEA 4.10.3。Autopilot 在 Codex 前校验模块版本、`bmod-tea` 与四个必需 skill、artifact 根 containment；最终 gate 拒绝 WAIVED，且 test-design、automate、test-review、trace/gate-decision 与 traceability matrix 必须与当前 source SHA、story id、runKey 一致。matrix 必须包含匹配 frontmatter 与 `Gate Decision: PASS`；stage 文件与 trace 文件拒绝 symlink/越界路径。criteria 全部 MET、blockers 为空，artifact 中不得出现已配置密钥。手工流程只有维护者显式记录 scope/reason/approved_by/date 才可使用 waiver。

## 迁移与审计

migrate 读取旧 glab-autopilot.toml，确认后生成保守 v2 策略（triage off、auto_merge false）。convert-labels 先 dry-run，确认后移除旧 autopilot:* 引用；delete-labels 只删除引用清零的标签定义。backfill-legacy-issues 仅在策略显式 open 时运行，是历史 local-only 工单的一次性迁移入口；完成后应恢复 closed。audit --strict 校验 live Issue、project/IID、重复 tracker_id、类型标签、内部标签与准入来源哈希。

