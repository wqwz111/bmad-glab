---
name: bmad-glab-story-setup-ci
description: 'Install GitLab CI templates, runtime script copies, and optional webhook relay support for story sync, MR checks, schedules, manual pipelines, and cross-project triggers without overwriting user CI.'
---

# Story Setup CI：GitLab CI 模板与触发

安装 `.gitlab/bmad-glab/ci/bmad-glab.yml`、`.gitlab/bmad-glab/skills/` 运行副本及可选 webhook relay，不覆盖用户根 `.gitlab-ci.yml`。

- 根文件缺失时创建只含 `include: local` 的最小配置；存在但未 include 时报告片段并零覆盖。
- 覆盖 MR pipeline、schedule、manual/api/trigger 与可选 webhook 事件。
- 事件触发器只传最小项目与 issue IID，代码侧重新读取 live issue。
- 跨项目访问仅使用 issueProject 的 `BMAD_GITLAB_ISSUE_TOKEN`；缺失时 fail-closed。
- 镜像提交使用 `git push -o ci.skip`。

