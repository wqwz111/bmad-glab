# BMAD 场景使用指南

| 场景 | 入口 | 说明 |
| --- | --- | --- |
| 连接 GitLab 并校验 issue-first | bmad-glab-story-init | 初始化 store、校验 live Issue、安装默认 Autopilot |
| 构建指定或下一 ready story | bmad-glab-story-build | 领取 Issue、story worktree、TEA gate、bmad-build 与 handoff |
| 推送并打开/更新 MR | bmad-glab-story-open-mr | 要求 TEA PASS、clean worktree、精确 closing reference |
| 追加独立评审 | bmad-glab-story-review | 修复确认问题并重跑 TEA，不自动合并 |
| 查看 MR Pipeline | bmad-glab-story-mr-check | 五态 JSON；manual/no-checks 不当绿灯 |
| 合并后回写工单树 | bmad-glab-story-sync | merged MR proof、dropped、人工关闭决策、worktree 清理 |
| 同步本地标题/描述 | bmad-glab-story-sync-content | dry-run/check、哈希基线、远端冲突与外部反馈隔离 |
| 安装 Story Sync CI | bmad-glab-story-setup-ci | GitLab CI 模板、runtime 副本、webhook relay |
| 运行或审计 Autopilot | bmad-glab-autopilot | check/plan/handle/consume/audit/migrate/convert-labels |
| 管理外部反馈 | bmad-glab-feedback-intake | 四模板、角色判定、隔离模型 proposal、显式接纳 |
| 安装/关闭默认 Autopilot | bmad-glab-story-setup-autopilot | 幂等安装、drift 报告、force/disabled/enable |

## 版本与评审映射

支持范围为 BMAD v7.2.1+ 与 TEA 4.10.3。BMAD v7.3+ 的 bmad-agent-dev 与 bmad-code-review 可使用 review=high；本仓库实现批次固定使用 high。BMAD v7.2.1 的 bmad-build 与 bmad-code-review 不接受 high/medium 参数，产品 skill 采用 thorough 兼容映射，评审内容不降级。Autopilot 固定执行独立 implement 与 review 两阶段，并拒绝手工 TEA waiver。

## 最小路径

- 小改且不改变行为/契约：直接修改与相关检查，不建 ticket。
- 单 story：spec 或 refined story → 失败测试 → 实现 → TEA trace/gate → 独立评审 → 提交。
- Epic：Sofia 规划拆分 → 逐 story 交付 → 更新 epic 与 milestone → 回顾。
- 外部反馈：先模板收集与模型 proposal，维护者显式接纳后才进入本地树与消费队列。

## Worktree 与交接

Story 分支统一为 story/&lt;ticket_key&gt;。bmad-glab-story-build 支持 ownership=bmad-glab|caller 与 stop_after=claim|worktree|build；story-handoff.mjs 只报告真实 Git branch/head、已执行副作用与 caller_actions，不依赖持久 marker。

完整场景规则源位于技能参考：skills/bmad-glab-story-context/references/bmad-scenarios.md。

