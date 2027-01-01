# 快速开始与安装

## 前置条件

- Git 项目，origin 指向 GitLab（同实例跨项目 issue 源也使用同一 origin 所属代码项目）。
- Node.js v22+、npm、uv 与 Git。
- BMAD v7.2.1+（含 Method 模块与 v7 工单树）、TEA 4.10.3。
- 真实 GitLab 操作需要标准 glab CLI 与登录状态；本地验证不依赖已安装 glab。
- 默认 Autopilot 消费需要 Codex CLI 与配置模型 profile 的 API key；未配置时保持观察/显式启停，不产生模型调用。

## 三种宿主入口

~~~bash
# Codex CLI
codex plugin marketplace add wqwz111/bmad-glab
codex plugin add bmad-glab@bmad-glab

# OpenCode v2
opencode plugin add "bmad-glab@git+https://github.com/wqwz111/bmad-glab.git"

# BMAD v7 模块
npx skills add wqwz111/bmad-glab/skills --skill '*'
bmad setup bmad-glab
~~~

三种入口都从 skills/ 读取同名 skill。安装后可运行 npm run test:host-compat 检查本地清单、OpenCode 插件注册与 BMAD 模块记录。

## 初始化项目

1. 确认主检出位于默认分支，且 _bmad/ 已提交。
2. 运行 bmad-glab-story-init。它会在 store 尚未配置时写入完整 _bmad/custom/ticketing-store-config.toml，校验每个正式工单的 live GitLab Issue、tracker_id、remote 与项目边界。
3. 安装器默认写入 _bmad/custom/glab-intake.toml、.gitlab/bmad-glab/ci/bmad-glab.yml、.gitlab/bmad-glab/skills/ 运行副本与 .gitlab/bmad-glab/scripts/webhook-relay.mjs。根 .gitlab-ci.yml 不存在时会创建 include；已存在但未 include 时只报告 include 片段，不覆盖用户文件。
4. 之后单独运行 story-setup-ci 时会复用已安装的完整 Autopilot 模板并检查其字节一致性，不再要求重复 include Sync 片段；若完整模板被篡改，检查会返回非零并提示用 setup-autopilot --force 修复。
5. 运行：

~~~bash
node .gitlab/bmad-glab/skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy _bmad/custom/glab-intake.toml
node .gitlab/bmad-glab/skills/bmad-glab-autopilot/scripts/autopilot.mjs audit --strict
~~~

## 默认策略与权限

安装模板默认 enabled = true、intake.mode = auto、consume.mode = auto、auto_merge = false、require_ci_green = true、external_feedback.enabled = false。默认 CI 不会自动启用 consume，只有显式设置 BMAD_GLAB_ENABLE_CONSUME = true 时才运行消费 job；自动合并还须维护者显式改为 auto_merge = true。

推荐 GitLab CI/CD 变量：

| 变量 | 用途 |
| --- | --- |
| BMAD_GITLAB_ISSUE_TOKEN | 只访问 issueProject 的 issue、note、label、milestone 与 issue link |
| BMAD_GITLAB_CODE_TOKEN | 只访问 codeProject 的 MR、pipeline 与仓库代码 |
| BMAD_GITLAB_SYNC_TOKEN | 仅用于同步工单镜像的推送认证 |
| BMAD_GLAB_TRIGGER_TOKEN | 仅 webhook relay 触发目标项目 pipeline |
| BMAD_RELAY_SECRET | 校验 GitLab webhook 的 X-Gitlab-Token |
| TRIAGE_API_KEY | 隔离 triage 分析模型密钥 |
| EXTERNAL_FEEDBACK_API_KEY | 隔离外部反馈分析模型密钥 |
| DEEPSEEK_API_KEY 或配置 profile 密钥 | 仅 consume 模型上下文；不得与 GitLab token 混用 |

令牌必须有最小权限并设为 masked/protected；不要写入 TOML、脚本或 issue 正文。

`BMAD_GITLAB_SYNC_TOKEN` 应使用具备 `write_repository` 权限的 masked protected project/group access token；`BMAD_GITLAB_CODE_TOKEN` 同时用于 MR API 与 GitLab CI consume 的 story 分支推送，`BMAD_GITLAB_ISSUE_TOKEN` 不得授予代码写权限。基础 CI job 超时为 240 分钟；如 GitLab 实例全局上限更低，请在项目/实例设置中放宽到至少 150 分钟以覆盖默认 implement 90 分钟 + review 60 分钟预算。

## GitLab CI 触发

- **MR Pipeline：** 运行 bmad-glab:mr-check，只查询 codeProject 的 MR Pipeline。
- **Schedule：** 运行 sync、plan，按需运行 triage 与 consume。
- **Manual / API / Trigger Pipeline：** 由 GitLab UI、API 或 trigger token 启动；事件参数只包含 kind、event_project、issue_iid、action。
- **Webhook Relay：** 将 issue 或 issue note webhook 发给 webhook-relay.mjs；relay 校验 X-Gitlab-Token、允许项目与 issue IID 后，只提交最小变量到代码项目 pipeline。MR 事件使用 GitLab 原生 MR pipeline；代码侧在收到事件后重新读取 live Issue 与权限。
- **事件命令：** 带 `BMAD_GLAB_EVENT_ISSUE_IID` 的 pipeline 在 `bmad-glab:handle` 中执行可信 `/bmad admit`、`/bmad drop`、`/bmad accept-feedback` 等 reducer 动作；`bmad-glab:consume` 在 handle 之后运行。
- **同步提交：** schedule/manual/trigger 的 Sync job 在 `sync-gitlab-status.mjs` 后运行 `commit-sync.sh`，只暂存 `changed_files` 中位于 `_bmad-output/` 的工单文件并提交；未配置 `BMAD_GLAB_SYNC_TOKEN` 时回退 runner 对 origin 的既有认证。
- **工单持久化：** 带 `BMAD_GLAB_EVENT_ISSUE_IID` 的 handle 与启用 consume 的作业也会在完成后调用 `commit-sync.sh`；消费作业开始前会 fetch 最新默认分支，避免独立 runner 看不到 handle 刚提交的工单。同步提交使用 `-o ci.skip`，避免形成自触发循环。
- **推送认证：** GitLab CI 中 code token 与 sync token 通过临时 `GIT_ASKPASS`（权限 0600）提供，不写入远程 URL 或命令行参数；作业结束自动删除临时文件。

示例：使用 pipeline schedule 每 30 分钟运行 plan/sync，在仓库需要无人消费时设置 BMAD_GLAB_ENABLE_CONSUME = true，并先在维护者环境中验证模型密钥、TEA、路径 guardrails 与自动合并策略。

## 外部反馈启用

1. 将 skills/bmad-glab-feedback-intake/assets/issue_templates/ 下的四个 Markdown 模板复制到 .gitlab/issue_templates/。
2. 在 issueProject 创建 feedback:new、feedback:proposed、feedback:needs-clarification 标签。
3. 在 glab-intake.toml 将 [intake.external_feedback].enabled 改为 true，并保持默认 require_human_acceptance = true。
4. 配置独立分析模型 profile 与密钥；收集/分析/写回分阶段运行，维护者用 /bmad accept-feedback &lt;story|spike|bug&gt; 显式接纳。

## 排障

- **store 未配置：** 确认 _bmad/custom/ticketing-store-config.toml 包含完整 GitLab store，而非只写 store = "gitlab"。
- **issueProject/codeProject 错配：** 检查 origin、CI_PROJECT_PATH、CI_SERVER_HOST 与 [tickets] repo；跨 host 不支持自动关闭。
- **no-checks：** MR 没有 Pipeline 或没有可执行 job；该状态不是绿灯。
- **manual/pending：** 保守视为 pending，不会自动合并。
- **TEA blocked：** 检查 TEA 4.10.3、test_artifacts containment、trace/gate-decision 的 source_sha 与当前代码提交。
- **模型隔离失败：** 分析进程不得带 GitLab token；写回进程不得带模型密钥。使用隔离 runner 或 env -i 白名单。

