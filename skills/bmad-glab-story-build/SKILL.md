---
name: bmad-glab-story-build
description: 'Build the next ready or named BMAD story as a GitLab merge request in its own git worktree: claim the live issue, apply admission and feedback guards, run the TEA gate, delegate implementation, and emit a structured handoff.'
---

# Story Build：GitLab worktree 与受控构建

在主检出或 story worktree 中构建指定或下一个就绪工单。所有正式工单必须有 live GitLab issue；缺失、重复或跨项目错配时阻断。

1. 运行 `bmad-glab-story-sync --dry-run` 与 admission/feedback guard。
2. 领取 issue 状态标签为 `in-progress`，创建或复用 `story/<ticket_key>` worktree。
3. 在 worktree 内创建 `_bmad-output/<slug>-plan.md`，执行 TEA 4.10.3 test-design、RED→GREEN、test-review 与 trace。
4. 调用 `bmad-build` 完成实现、全量验证与本地提交；不把 token 或模型密钥写入环境。
5. 可传 `ownership=bmad-glab|caller` 与 `stop_after=claim|worktree|build`；`story-handoff.mjs` 输出真实 branch/head 与已执行副作用。
6. 门禁通过后调用 `bmad-glab-story-open-mr`。

参考：`docs/guides/bmad-scenarios.md`、`docs/architecture.md`。

