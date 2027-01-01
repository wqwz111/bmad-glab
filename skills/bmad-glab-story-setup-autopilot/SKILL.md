---
name: bmad-glab-story-setup-autopilot
description: 'Install, inspect, refresh, repair, disable, or re-enable the default GitLab Autopilot CI templates, runtime scripts, and policy while preserving user changes and rejecting unsafe paths.'
---

# Story Setup Autopilot：默认安装器

幂等安装或检查 `.gitlab/bmad-glab/ci/bmad-glab.yml`、Autopilot 脚本副本与 `_bmad/custom/glab-intake.toml`。

选项：`--check`、`--dry-run`、`--force`、`--disabled`、`--enable`。

- 已有策略始终保留（`--force` 只刷新脚本/模板，不覆盖策略）；`--disabled` 与 `--enable` 只切换现有策略的顶层 enabled。
- 拒绝 symlink、非普通文件与逃逸项目根的路径。
- 基础 CI job 超时为 240 分钟，覆盖默认 implement 90 分钟与 review 60 分钟预算；实例全局超时不足时需由维护者调高。
- 模板默认安全值不得被 dogfood 覆盖。
- 不创建 issue、不推送、不运行 CI；只报告安装结果与权限/变量要求。

