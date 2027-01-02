# 测试与验证

## 全量命令

~~~bash
npm ci
npm run check
npm test
npm run test:host-compat
npm run test:host-adapter
uv run _bmad/scripts/resolve_config.py --project-root . --check
uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab
uv run _bmad/method/scripts/tickets.py --project-root . trace _bmad-output/initiative-bmad-glab
node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml
node scripts/release-check.mjs
~~~

## GitHub Actions CI 门禁

GitHub Actions 在干净的 `ubuntu-latest` checkout 上运行。CI 保留完整 Git 历史以满足 TEA source SHA 校验，并先安装 Node.js 22 与 `uv`，再执行全量测试与 BMAD 脚本；门禁覆盖 `npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、BMAD 配置与工单树校验、只读 `npm run release:check`，使用 pinned TEA v4.10.3（移动到 `$RUNNER_TEMP` 并通过 `BMAD_TEA_ROOT` 提供，避免 Vitest 扫描其测试夹具），并使用 pinned BMAD v7.2.1 执行 module manifest 与全部 skill 的 strict 校验。CI 不得依赖本机预装工具或未提交文件。

## 真实边界策略

- GitLab CLI/API：使用 tests/fixtures/fake-glab.mjs。fake glab 记录 method、endpoint、host、token 是否存在与 token 哈希摘要、env key 列表，不记录 token 明文。
- Git：每个测试创建临时仓库、裸远端与 URL insteadOf 映射，真实验证 branch、commit、push、worktree 与 diff。
- BMAD：临时 _bmad 与工单树调用真实 tickets.py；测试不伪造 tickets.py 输出格式。
- 模型：隔离分析使用 mock response 文件，测试拒绝环境中出现 GitLab/其他模型密钥；consume 使用 fake Codex 可执行文件，真实校验子进程环境白名单与提交/TEA artifacts。
- Webhook：使用真实 Node HTTP server 与本地 fetch 验证验签、allowlist 与 202 响应。

## 真实 GitLab 在线 smoke

默认测试不访问真实 GitLab、模型端点或其他外部服务，也不需要 GitLab/模型凭据；GitHub Actions 运行器自身仍拉取 actions 与 npm 依赖。真实在线验证使用独立、显式门控的入口：

~~~bash
BMAD_ONLINE_GITLAB=1 \
GITLAB_HOST=<gitlab-host> \
BMAD_ONLINE_GITLAB_TOKEN_FILE=<0600-root-token-file> \
BMAD_ONLINE_COLAB_SESSION=<colab-session> \
node scripts/online/gitlab-smoke.mjs --output <report.json>
~~~

若目标 GitLab 已有可用的共享 Runner，可省略 `BMAD_ONLINE_COLAB_SESSION`；省略时脚本跳过 Colab shell Runner 安装，Pipeline 五态检查要求目标实例已有合适 Runner。需要由脚本在临时 Colab 环境安装 Runner 时，同时设置 Colab session（必要时设置 `BMAD_ONLINE_COLAB_BIN` 与 `GOOGLE_APPLICATION_CREDENTIALS`）。

- `scripts/online/gitlab-smoke.mjs` 默认关闭；未设置 `BMAD_ONLINE_GITLAB=1` 时返回 `status=disabled`，不访问网络。
- 脚本使用标准 `glab api` / GitLab REST API v4、仓库外临时目录、0600 凭据文件和统一脱敏；不写入或打印任何 token。
- `scripts/online/colab-gitlab-helper.sh` 仅用于临时 Colab 环境安装/启动 shell Runner 与 webhook relay/tunnel；webhook relay/tunnel 在检查结束时停止，Helper 本身不包含凭据。
- 在临时 GitLab CE 19.7.0（Free plan）上已真实执行嵌套 namespace、issue-first store、labels/milestones、issue links、跨项目 MR/closing/merge proof、Sync/Content Sync、Pipeline 五态、Runner/受保护变量、PAT/CI_JOB_TOKEN 推送、schedule/trigger/webhook、Autopilot 守卫与真实 DeepSeek 隔离调用。项目路径、IID、命令、时间、限制与脱敏报告见 `_bmad-output/gitlab-online-verification-result.md`、`_bmad-output/test-artifacts/online/gitlab-smoke-report.json` 与 `_bmad-output/test-artifacts/online/deepseek-model-evidence.json`。
- 在线 smoke 的缺陷修复全部先写失败行为测试：`tests/bmad-glab/sync.test.mjs`、`tests/bmad-glab/webhook-release.test.mjs` 与 `tests/bmad-glab/ci-runner-push.test.mjs` 分别覆盖 GitLab description 尾随换行、issue hook IID 形状和 Runner `insteadOf/extraHeader` 覆盖 PAT 推送。

## 覆盖矩阵

| 领域 | 测试文件 |
| --- | --- |
| 包、版本、三宿主 | tests/packaging.test.mjs、tests/bmad-glab/host-adapter.test.mjs、webhook-release.test.mjs |
| GitLab 解析/状态/Pipeline/路径 | gitlab-core.test.mjs |
| 跨项目、token 隔离与原子 Ops | repo-ops.test.mjs |
| Story Init、TEA gate | init-tea.test.mjs |
| 手动交付、MR、review guard、handoff | manual-delivery.test.mjs |
| Sync 与 Content Sync | sync.test.mjs |
| Autopilot policy/plan/triage/audit | autopilot-core.test.mjs |
| Feedback 收集/分析/接纳 | feedback-acceptance.test.mjs |
| Consume、review 阶段、auto-merge | autopilot-consume.test.mjs |
| 安装器与 webhook relay | installer.test.mjs、webhook-release.test.mjs |
| Runner 注入配置下的 CI PAT/同步推送 | tests/bmad-glab/ci-runner-push.test.mjs |
| 在线 smoke 门控、脱敏与文档边界 | tests/bmad-glab/online-smoke.test.mjs |
| GitHub Actions 质量门禁 | ci-workflow.test.mjs |
| 安全硬化、TEA/CI/token 边界与跨模块回归 | hardening.test.mjs |

## TEA 4.10.3 门禁

验证器：skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs。它检查版本、bmod-tea 与必需 TEA skills、modules.tea.test_artifacts 真实路径 containment、trace summary（schema 0.3.0）与 gate-decision（schema 0.1.0）的 collection_status、gate_status、gate_basis、source SHA、target type/id、runKey、criteria、gate_policy 与 blockers。traceability matrix 必须具备匹配的 frontmatter 与 Gate Decision: PASS；test-design 必须是最终产物并排除 progress checkpoint；test-review 的 Decision 前后 Recommendation 必须一致且为 Approve/Approve with Comments；stage/trace 文件拒绝 symlink 与越界。Autopilot 路径拒绝 WAIVED。

产物保存于 _bmad-output/test-artifacts/test-design/、test-review/ 与 trace/。

测试默认超时为 30 秒（vitest.config.mjs），用于容纳真实临时仓库、多个 uv/glab 子进程与 fake Codex 全链路测试；超时不会放宽任何断言。

## 在线验证状态与剩余边界

临时 GitLab CE 19.7.0（Free plan）的真实 GitLab 在线结果已记录在 `_bmad-output/gitlab-online-verification-result.md`：核心 API、跨项目 MR、merged proof、Sync/Content Sync、Runner/Pipeline、受保护变量、Autopilot 守卫、schedule/trigger/webhook 与 PAT 推送已验证；真实 DeepSeek `deepseek-flash` 调用既有成功写回，也验证了畸形响应的 `model_failed` 处理与密钥隔离。

以下项目仍是未在线验证或环境限制项，不得用本地 fake 结果替代：

- CE Free 实例拒绝 blocking issue links（`blocks`/`is_blocked_by` HTTP 400）；产品已验证 fail-closed，受支持计划/实例仍需重跑；
- 该 CE Free 实例拒绝 CI_JOB_TOKEN 推送，PAT 推送已通过；不同 GitLab 版本的 job-token 策略仍需按目标实例验证；
- 完整的长时真实 Codex `consume` 实现/评审循环未在线跑完整周期；已用真实 GitLab 资源完成 lease、assist/hitl、路径/作者/CI/head/merge 守卫与受控 auto-merge 单步 smoke，材质化使用明确记录的 no-op Codex stub；
- OpenCode v2.6.7 的自动 TUI 启动与插件加载已在隔离 XDG 配置下验证，人工视觉体验检查是可选步骤：`cd /root/bmad-glab && opencode --standalone /root/bmad-glab`；
- 其他 GitLab.com/Self-Managed 版本、付费 plan、真实网络计费与生产环境权限仍需按目标环境重跑 `scripts/online/gitlab-smoke.mjs`；
- GitHub Actions dogfood 工作流须以 `origin/main` 上实际 run 结论为准，本地测试不得冒充远端通过。

本地契约测试通过不代表所有目标 GitLab 环境已经验证；结果文档必须继续明确区分已验证、环境限制与未在线验证项。

