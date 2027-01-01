---
name: bmad-glab-story-sync-content
description: 'Synchronize a local BMAD ticket title and description to its live GitLab issue with dry-run, check mode, SHA-256 baselines, remote-edit conflict detection, and external-feedback source isolation.'
---

# Story Sync Content：本地到 GitLab 的安全正文同步

在主检出运行。使用 `tickets.py body` 获取本地 title/description，通过 SHA-256 基线检测远端手工编辑与双改。

- 先运行 `--dry-run` 或 `--check`。
- 冲突码：`baseline_missing`、`remote_edited`、`both_changed`；写前重新读取远端，发现变化即整批零写入。
- 只写 issueProject 的 title/description，不写状态、assignee、link 或 milestone。
- 已接纳外部反馈工单默认隔离；只有显式 `--allow-external-update` 才可人工写入。
- 状态文件默认 `_bmad-output/.bmad-glab/issue-content-state.json`，只存哈希与时间。

