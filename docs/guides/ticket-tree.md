# 工单树与 GitLab Issues

所有正式工单必须先有 live GitLab Issue。接纳后，_bmad-output/initiative-*/ 与 _bmad-output/backlog/ 是规划内容工作副本；GitLab Issue 继续承担公开身份、协作与生命周期入口。

## 映射

| BMAD 概念 | GitLab 表示 |
| --- | --- |
| Initiative | project milestone |
| Epic | 带 epic 标签的 issue 容器 |
| Story / Spike / Bug | 带 story、spike 或 bug 标签的 issue |
| 父子 | child 与 epic 之间双向 relates_to link；正文/标记记录 Parent |
| after 依赖 | is_blocked_by issue link；跨项目使用 target_project_id |
| backlog / in-progress / review | open issue 的单一状态标签 |
| done | 移除状态标签并 close；自动同步须有 merged MR 证明 |
| dropped | 加 dropped 标签并 close |
| tracker_id | issue IID（字符串） |
| remote | issue web URL；校验 host、项目完整路径与 IID |

GitLab 没有 GitHub sub-issues 与 not planned state_reason。bmad-glab 使用 Free 档可用的 Issue Links API 表达父子与依赖，不依赖 Premium Epic 或实验性 work-item hierarchy。若实例不支持 is_blocked_by，实现 fail-closed，不把依赖视为已满足。

## 状态与标签

- 类型：epic、story、spike、bug。
- 开放状态：backlog、in-progress、review；每个 open issue 最多一个。
- 关闭：done 对应无状态标签的 closed；dropped 对应 dropped + closed。
- 风险与严重度：risk:low|risk:medium|risk:high、P0–P3。
- 人工闸门：needs-human。
- 外部反馈：feedback:new、feedback:proposed、feedback:needs-clarification 三选一。
- 禁止内部 autopilot:* 标签；暂停/失败/重试由可信 note 事件与 reducer 派生。

## Sofia GitLab store

_bmad/custom/ticketing-store-config.toml 使用 store = "gitlab" 并包含完整 [verbs] setup/write/query、[tickets.types] 与 [tickets.status]。BMAD 7.3 没有内置 gitlab starter，因此不能只配置 store 名称。

~~~toml
[tickets]
store = "gitlab"
repo = "group/subgroup/issue-project"
host = "gitlab.example.com"
~~~

repo 留空时 issueProject 与 codeProject 相同。同一项目只绑定一个 issue 源仓库；host 不同的 issue/code 组合不支持自动 MR 关闭，必须在创建 MR 前阻断。

## 合并证明

GitLab MR 描述使用 Closes #42 或同实例跨项目的 Closes group/project#42。Story Sync 只有在以下条件全部成立时才写 done：

- issue 属于配置的 issueProject，且为 closed 非 dropped；
- codeProject 中存在已合并 MR；
- MR 非 fork，目标分支为 codeProject 默认分支；
- source branch 为 story/*；
- MR 描述中的 closing reference 精确指向 issueProject#iid；
- issue 的 closed_by 或 MR 关闭关系可证明该 MR 关闭了 issue。

人工关闭没有合并证明时进入 needs_decision；只有显式 --accept-closed 才记录人工完成。

## 本地命令

~~~bash
uv run _bmad/method/scripts/tickets.py --project-root . status
uv run _bmad/method/scripts/tickets.py --project-root . trace
uv run _bmad/method/scripts/tickets.py --project-root . body 1.2
~~~

bmad-glab-story-sync 只写 tracker_status 与 assignee；bmad-glab-story-sync-content 只写 GitLab issue title/description，不改变标签、assignee 或关系。

## 本仓库的 GitHub dogfood 管理

bmad-glab 仓库自身使用 GitHub Issues store 管理规划与进度：_bmad/custom/ticketing-store-config.toml 指向 github，.github/scripts 为 bmad-gh dogfood 运行时，GitHub milestones 与 issues 是用户可见跟踪面。.github 运行时不参与 npm 产品包，也不改变面向 GitLab 的 skills/ 实现。

