---
title: "bmad-glab 架构与 GitLab 语义设计"
status: ready
owner: Winston
---

# 架构与 GitLab 语义设计

`bmad-glab` 把 BMAD v7 的工单树、GitLab Issues、独立 worktree、Merge Request、Pipeline 和状态回写串成可重复执行的交付流程。设计与 `bmad-gh` 同层：`skills/` 是唯一事实源，Codex CLI、OpenCode v2 与 BMAD v7 模块只负责发现和注册 skill；共享领域内核负责 GitLab 边界和失败语义。

## 组件边界

| 层 | 组件 | 职责 |
| --- | --- | --- |
| 宿主入口 | `.codex-plugin/plugin.json`、`.opencode/plugins/bmad-glab.js`、`skills/bmod-bmad-glab/` | 声明元数据、发现并注册 `skills/`，隔离单个损坏 skill |
| 上下文层 | `bmad-glab-story-context` | 解析 BMAD 根、工单树、TEA 目录、worktree root、当前分支、`issueProject` 与 `codeProject` |
| 领域内核 | `gitlab-core.mjs` | 项目引用规范化、嵌套组、API 调用、状态标签、closing reference、MR/CI 评估、密钥清洗与路径边界 |
| 原子操作 | `gitlab-ops.mjs` | `find-issue`、`ensure-issue-ref`、`update-status`、`link-issues`、`mr-checks`、`comment` 的统一 JSON 计划与执行 |
| 手工交付 | Story Build / Open MR / Review / MR Check / Sync / Sync Content | 工单领取、worktree、TEA、MR 生命周期、合并证明与安全回写 |
| 自动化 | `bmad-glab-autopilot`、`bmad-glab-feedback-intake` | v2 策略、Intake reducer、lease、隔离模型分析、外部反馈提案、显式接纳与受控消费 |
| 安装层 | Setup CI / Setup Autopilot | 幂等复制 CI 模板、脚本与策略，保留 drift 并拒绝覆盖或越界 symlink |

## GitLab 映射

GitLab 项目支持多级 namespace。项目身份统一为 `{host}/{group}/{...}/{project}`，本地 `tracker_id` 保存项目内 IID，`remote` 保存 issue URL；比较时同时校验 host、完整 project path 与 IID，不能只按数字匹配。

| BMAD 概念 | `bmad-gh`（GitHub） | `bmad-glab`（GitLab） |
| --- | --- | --- |
| Initiative | Milestone | Milestone |
| Epic | 带 `epic` 标签的父 issue | 带 `epic` 标签的容器 issue |
| Story / Spike / Bug | sub-issue | 带类型标签的 issue；与 epic 建立 `relates_to` link，正文记录 `Parent project#iid` |
| `after` | blocked-by | Issue Links `is_blocked_by`；跨项目使用 `target_project_id` |
| 状态 | 开放标签；completed/not planned 关闭 | 开放标签；`done` 移除状态标签并 close，`dropped` 加 `dropped` 后 close |
| 代码评审 | Pull Request | Merge Request，`!iid` |
| 关闭引用 | `Closes #N` / `Closes owner/repo#N` | `Closes #N` / `Closes group/project#N`；主机不写入 closing keyword |
| 合并前 HEAD 校验 | `--match-head-commit` | Merge API `sha` 参数；不匹配返回 409 |
| CI 状态 | statusCheckRollup | MR pipeline + jobs/bridges 汇总为 `green/pending/failed/timeout/no-checks` |
| CI 事件 | Actions events | MR pipeline、schedule、manual/API/trigger pipeline、issue/note webhook relay |
| 外部作者 | `author_association` | 查询项目与组 inheritance members，映射 owner/maintainer/developer/reporter/guest/none |
| 令牌隔离 | job `permissions:` | 独立 CI 变量、`resource_group`、子进程环境白名单与 `env -i` 分析上下文 |

父级关系使用 `relates_to` 并由 issue 标签与 milestone 推导唯一 Epic，避免依赖 GitLab Premium 原生 Epic 或实验性 work-item hierarchy。若实例不支持 `blocks`/`is_blocked_by`，引擎 fail-closed，不退化为“无依赖”。

## 状态与标签

- 类型：`epic`、`story`、`spike`、`bug`。
- 状态：`backlog`、`in-progress`、`review`；关闭状态不作为开放标签。
- 放弃：`dropped` 标签加关闭。
- 风险与严重度：`risk:low|medium|high`、`P0`–`P3`。
- 人工闸门：`needs-human`。
- 外部反馈单一状态族：`feedback:new`、`feedback:proposed`、`feedback:needs-clarification`。
- 禁止内部 `autopilot:*` 标签；暂停、失败与重试由可信 note marker 和纯函数 reducer 派生。

`tickets.py` 接受任意非 repo store。`bmad-glab` 使用完整 `_bmad/custom/ticketing-store-config.toml`（`store = "gitlab"`）声明 Sofia 的读写规则，并只通过 `tickets.py body/status/trace/mirror` 访问本地树。接纳与材料化由共享 Intake 核心原子写入 BMAD 格式，再运行真实 `tickets.py` 校验。

## Issue 与代码仓库分离

`[tickets] repo` 是唯一 issue 源配置。留空时解析当前 `codeProject`；配置可为 `group/project`、`group/subgroup/project`、`host/group/subgroup/project` 或 URL。`issueProject` 承担 issue、label、milestone、note、link 与外部反馈；`codeProject` 承担分支、worktree、MR、pipeline 与 merge。

跨项目同实例时，MR 描述使用 `Closes group/project#iid`；跨实例配置在创建 MR 前 fail-closed。MR 合并证明同时检查 `codeProject`、源项目非 fork、目标默认分支、MR 已合并、`GET /issues/:iid/closed_by` 或回退扫描 codeProject 已合并 MR 的精确 closing reference 与 `issueProject` 匹配。

## 密钥与执行隔离

- `BMAD_GITLAB_ISSUE_TOKEN` 只用于 issue 行为；`BMAD_GITLAB_CODE_TOKEN` 只用于代码、MR 与 pipeline；`BMAD_GITLAB_SYNC_TOKEN` 只用于工单镜像推送。
- `TRIAGE_API_KEY`、`EXTERNAL_FEEDBACK_API_KEY` 与 consume 模型密钥分离。
- 调用 `glab` 时构造独立环境，只设置目标 token 对应的 `GITLAB_TOKEN`，移除 `GLAB_TOKEN`、`CI_JOB_TOKEN` 与其他模型密钥。
- 模型分析 job/CLI 使用 `env -i` 白名单，不注入 GitLab token、无 checkout、无仓库写工具；模型只输出经 schema、allowlist、来源与哈希校验的 proposal。
- 写回阶段不接收模型密钥，并在写入前重新读取 live issue/note。

## 自动合并安全条件

默认策略 `auto_merge = false`。显式启用后，合并前必须同时满足：MR 属于 `codeProject` 且非 fork；目标为默认分支；分支匹配 `story/<ticket_key>`；作者在可信角色集合；非 draft；无冲突；pipeline 全绿；变更文件与路径通过 guardrails；lease 仍有效；当前 MR `sha` 与消费时一致。合并请求传入 `sha`；成功后同一次运行在 `issueProject` 关闭关联 issue 并镜像 `done`。

## CI 与事件模型

GitLab CI 没有 GitHub Issues/comment 事件。交付使用三种入口：

1. MR pipeline (`CI_PIPELINE_SOURCE == "merge_request_event"`) 运行 MR 状态与恢复检查；
2. pipeline schedule 周期性执行 plan/consume/sync；
3. manual/API/pipeline trigger 与可选 webhook relay 将 issue/note 最小事件变量送入代码项目 pipeline，代码侧再读取 live issue 校验身份；MR 事件由 GitLab 原生 MR pipeline 处理。

GitLab 模板通过 `rules`、`resource_group` 与 240 分钟基础超时覆盖 implement/review 预算；MR 分支推送使用 `git push -o ci.skip`。Story Sync 在 CI 中仅提交报告的 `_bmad-output` 工单文件，并使用 `BMAD_GLAB_SYNC_TOKEN`（或 runner 既有认证）推送回代码项目。CI 模板不修改或覆盖用户根 `.gitlab-ci.yml`，安装器在根文件缺失时创建 include，存在时报告 include 片段。

CI 的 handle/consume 会先将自动材料化的新工单提交到默认分支基线，确保后续 story worktree 能通过 `tickets.py find` 读取；自动合并成功后写回的 `tracker_status: done` 同样由 `commit-sync.sh` 提交推送。默认分支在运行期间前进时，sync 提交会 fetch 后 rebase，不覆盖并发变更。GitLab CI 的 token 推送使用 0600 临时 `GIT_ASKPASS` 或环境变量，不把 token 放入 `git` 命令行参数。

Autopilot 在启动 Codex 之前校验 TEA 4.10.3 模块、`bmod-tea` 与四个必需 skill、artifact 根路径和真实路径 containment；缺失或版本错误不消耗模型调用。长链路在 implement、review、打开 MR 和 merge 前重新读取 lease，避免租约过期或另一 runner 接管后继续写入。
