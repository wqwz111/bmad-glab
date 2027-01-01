---
name: bmad-glab-story-setup-ci
description: 'Install GitLab CI templates, runtime script copies, and optional webhook relay support for story sync, MR checks, schedules, manual pipelines, and cross-project triggers without overwriting user CI.'
---

# Story Setup CI：GitLab CI 模板与触发

安装 Sync 片段 `.gitlab/bmad-glab/ci/bmad-glab-sync.yml`（若 Autopilot 完整模板 `.gitlab/bmad-glab/ci/bmad-glab.yml` 已存在，则复用其 Sync job 而不重复 include）、`.gitlab/bmad-glab/skills/` 运行副本及可选 webhook relay，不覆盖用户根 `.gitlab-ci.yml`。

- 根文件缺失时创建只含 `include: local` 的最小配置；存在但未 include 时报告片段并零覆盖。
- 覆盖 MR pipeline、schedule、manual/api/trigger 与可选 webhook 事件。
- 事件触发器只传最小项目与 issue IID，代码侧重新读取 live issue。
- 跨项目访问仅使用 issueProject 的 `BMAD_GITLAB_ISSUE_TOKEN`；缺失时 fail-closed。
- Story Sync CI 运行后调用 `commit-sync.sh`，只提交报告中位于 `_bmad-output/` 的 `changed_files`，并使用 `BMAD_GLAB_SYNC_TOKEN` 或既有 origin 认证推送。
- MR 分支推送使用 `git push -o ci.skip`；Webhook relay 仅接受 issue/issue note 事件，MR 由原生 MR pipeline 处理。

