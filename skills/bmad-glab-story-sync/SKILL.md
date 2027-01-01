---
name: bmad-glab-story-sync
description: 'Mirror GitLab issue lifecycle into the local BMAD ticket tree from the main checkout, require merged-MR proof for done, handle dropped and explicit manual closes, report completed epics, and clean up merged worktrees.'
---

# Story Sync：GitLab → BMAD 工单树

在主检出默认分支运行。

1. 从 issueProject 读取 live issue、状态标签与 assignee。
2. GitLab 只有 opened/closed：closed 且无 `dropped` 表示候选 done，但默认只有同实例 codeProject 默认分支上的已合并 MR 且精确 closing reference 指向该 issue 时才写 done。其他关闭进入 `needs_decision`；`--accept-closed` 是显式人工决定。
3. `dropped` 标签加 closed 映射为 dropped。
4. 通过 `tickets.py mirror` 写入 tracker_status/assignee，事务失败回滚。
5. 本地模式下清理已合并 MR 对应的干净 worktree 与分支；CI 不清理开发机。
6. CI 模式在同步后运行 `assets/commit-sync.sh`，只提交报告里的 `_bmad-output/` 工单文件并使用 `BMAD_GLAB_SYNC_TOKEN` 或既有认证推送。

支持旧 `gitlab-issue-map.json` 的 dry-run 接管，但不从本地树补建 issue。

