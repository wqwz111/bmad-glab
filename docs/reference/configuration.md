# 配置参考

## 项目配置分层

BMAD 配置从低到高读取模块默认值、_bmad/config.toml、_bmad/custom/config.toml 与 _bmad/custom/config.user.toml。个人 *.user.toml 与 _bmad/render/ 不提交。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| modules.bmad-glab.worktree_root | {project-root}/../{directory_name}-worktrees | story worktree 根目录 |
| modules.tea.test_artifacts | {project-root}/_bmad-output/test-artifacts | TEA 固定门禁产物根 |

## GitLab store

_bmad/custom/ticketing-store-config.toml 是 Sofia 的唯一 issue 源配置：

| 键 | 说明 |
| --- | --- |
| tickets.store | 必须为 gitlab |
| tickets.repo | issueProject；留空时使用 codeProject。支持 group/subgroup/project、host/group/project 或 URL |
| tickets.host | 裸项目路径使用的默认 GitLab host |
| verbs.setup/write/query | BMAD read_store.py 使用的完整 GitLab verb 说明 |
| tickets.types | epic/story/spike/bug 与 milestone 映射 |
| tickets.status | backlog/in-progress/review/done/dropped 映射 |

完整模板见 skills/bmad-glab-story-init/assets/ticketing-store-config.toml。

## 仓库解析优先级

codeProject：CI_PROJECT_PATH + CI_SERVER_HOST，否则 git config remote.origin.url。issueProject：tickets.repo，留空则等于 codeProject。项目身份包含 host 与完整 namespace path；仅 IID 相同不视为同一 issue。

跨 host 的 issueProject/codeProject 在初始化与写操作前 fail-closed。同实例跨项目 MR 使用 Closes group/project#iid；同项目使用 Closes #iid。

## Autopilot 策略

规范文件：_bmad/custom/glab-intake.toml。安装模板位于 skills/bmad-glab-autopilot/assets/glab-intake.toml。

关键字段：version=2、enabled、timezone、intake.mode/admission/default_target/content_drift/legacy_backfill、type_labels、triage、external_feedback、control、consume、models、schedule。完整语义见 [Autopilot 参考](autopilot.md)。

默认安全差异：安装模板 auto_merge=false、外部反馈关闭、triage=proposal；本仓库 GitHub dogfood 使用独立 _bmad/custom/gh-intake.toml，intake/consume=assist、auto_merge=false、外部反馈关闭。不得把 dogfood 文件当成 GitLab 安装模板。

## GitLab token 与 CI 变量

| 变量 | 适用范围 | 禁止事项 |
| --- | --- | --- |
| BMAD_GITLAB_ISSUE_TOKEN | issueProject issue/note/label/milestone/link | 不授予代码写权限；不注入模型/代码 checkout |
| BMAD_GITLAB_CODE_TOKEN | codeProject MR/pipeline/仓库，含 GitLab CI story 分支推送 | 不写入 issueProject |
| BMAD_GITLAB_SYNC_TOKEN | 工单镜像提交推送（write_repository） | 不进入模型上下文或 issue 操作 |
| BMAD_GLAB_TRIGGER_TOKEN | relay 触发代码项目 pipeline | 不用于读写 issue |
| BMAD_RELAY_SECRET | webhook 验签 | 不写入仓库 |

glabApi 构造独立子进程环境：只保留目标 token 映射到 GITLAB_TOKEN，清除 GLAB_TOKEN、CI_JOB_TOKEN、GitHub token 与模型密钥；并设置 GITLAB_HOST。本地无 token 时可使用 glab 已登录配置；CI 跨项目缺少专用 issue token 时 fail-closed。

## 内容同步状态

bmad-glab-story-sync-content 默认基线为 _bmad-output/.bmad-glab/issue-content-state.json，只保存 SHA-256 哈希与时间，不保存正文。该目录由仓库 .gitignore 排除。

