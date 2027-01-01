# 术语表

| 术语 | 含义 |
|---|---|
| BMAD v7 | 本项目唯一兼容的 BMAD Method 主版本；最低支持 7.2.1。 |
| Initiative | 一组共享成果和不变量的工作，映射为 GitLab project milestone。 |
| Epic | 一组相关 story 的顶层容器，在 GitLab 中为带 `epic` 标签的普通 Issue。 |
| Story / Spike / Bug | 可交付工单，在 GitLab 中为带对应类型标签的 Issue。 |
| issue-first | 所有正式工单必须先有 live GitLab Issue；本地工单树是接纳后的工作副本。 |
| admit / materialize | 复验 live Issue 与来源哈希，并在本地文件锁内创建或更新工单映射的动作。 |
| GitLab store | BMAD Sofia 使用 GitLab Issues/Milestones 作为远程工单存储的配置与 verb 契约。 |
| MR | GitLab Merge Request，替代 GitHub Pull Request；分支到默认分支的合并提案。 |
| Head pipeline | GitLab MR 当前 head SHA 对应的 pipeline。 |
| TEA gate | 固定 TEA 4.10.3 测试设计、自动化、test-review、trace 与 gate 校验。 |
| Worktree | 每个 story 独立检出的 Git 工作树，避免并行修改主检出。 |
| Intake reducer | 从 live Issue、可信评论事件、标签、assignee 与 MR 证据派生当前状态的纯函数逻辑。 |
| Lease | 带所有者、时间和 TTL 的消费锁；避免多个 Autopilot runner 重复执行同一工单。 |
| Proposal | 模型对未接纳 Issue 生成且经 schema/allowlist 校验的结构化建议；模型不能自行接纳。 |
| Feedback source isolation | 外部反馈原始 Issue 在接纳后继续作为来源记录；外部编辑/关闭不静默覆盖本地工单。 |
| Path guardrails | Autopilot 对可修改文件数量、允许路径与禁止路径的限制。 |
| Closing reference | GitLab MR/commit 中关闭 Issue 的标准引用，如 `Closes #12` 或 `Closes group/project#12`。 |
| Merge proof | 由 merged MR、目标默认分支、source branch、head SHA、关闭引用与项目边界共同组成的完成证明。 |
| Relay | 独立 issue 项目中运行的最小 CI/Webhook 转发器，只发事件，不 checkout 代码、不写 Issue。 |
