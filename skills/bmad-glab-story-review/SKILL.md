---
name: bmad-glab-story-review
description: 'Run an independent BMAD code review on an open GitLab merge request, fix confirmed findings, repeat the TEA gate, commit, push, and update the MR evidence.'
---

# Story Review：独立评审与修复推送

在已有开放 MR 的 story worktree 中运行。

1. 验证 MR 属于 codeProject、目标为默认分支、head 与本地分支一致、工作树干净。
2. 使用 `bmad-code-review`（review=high）独立评审；确认问题后修复并补充真实行为测试。
3. 重新运行 TEA test-review 与 trace，更新 gate-decision；门禁失败不提交推送。
4. 提交修复、重新推送、更新 MR 描述证据并追加结构化 note。
5. 输出评审结论、提交 SHA 与未解决风险。

