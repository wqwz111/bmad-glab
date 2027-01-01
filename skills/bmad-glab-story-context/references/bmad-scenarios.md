# BMAD 场景参考

- **Standalone story：** 直接使用 bmad-glab-story-build；若已有 live Issue 与 refined 本地工单，不新增 epic。
- **Epic/Initiative：** Sofia 维护 milestone、epic issue、story issues、父子 relates_to 与 after is_blocked_by；每个 story 需 refined 后才能消费。
- **评审：** 手工用 bmad-glab-story-review；Autopilot 分 implement 与独立 review 两阶段；TEA 4.10.3 固定门禁。
- **合并：** 默认人工合并；显式 auto_merge = true 时受全部 guardrails 约束并在同运行关闭 issue/回写 done。
- **外部反馈：** 模板 + 模型 proposal + 维护者显式接纳；未接纳前不进入本地树和消费队列。
- **跨项目：** issueProject 与 codeProject 同 host，分 token；跨 host 不自动关闭。

