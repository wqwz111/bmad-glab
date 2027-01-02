# bmad-glab

bmad-glab 把 BMAD v7 的工单树、GitLab Issues、Milestones、Merge Requests、Pipelines 与状态回写串成可重复执行的交付流程，并默认集成启用 **BMAD Autopilot**。Codex CLI、OpenCode v2 与 BMAD v7 模块共用 **skills/** 作为唯一事实源。

> 支持边界：BMAD v7.2.1+、Method 模块、TEA 4.10.3、Node.js v22+、OpenCode v2 与标准 glab CLI。不支持 BMAD v6。当前仓库初始版本为 0.1.0。

## 快速开始

前置条件：一个带 origin 远程的 Git 项目、GitLab 项目与 glab 登录、Node.js v22+、uv、BMAD v7.2.1+ 与 TEA 4.10.3。真实 GitLab 操作需要项目/组访问令牌；本地契约测试不需要安装 glab。

任选一种宿主安装方式：

~~~bash
# Codex CLI
codex plugin marketplace add wqwz111/bmad-glab
codex plugin add bmad-glab@bmad-glab

# OpenCode v2
opencode plugin add "bmad-glab@git+https://github.com/wqwz111/bmad-glab.git"

# BMAD v7 模块
npx skills add wqwz111/bmad-glab/skills --skill '*'
~~~

BMAD 模块安装后运行 bmad setup bmad-glab。随后在主检出运行 **bmad-glab-story-init**：它校验或初始化完整 GitLab ticketing store、确认正式 epic/story 都有 live GitLab Issue，并默认安装、启用 Autopilot CI 模板与安全策略（auto_merge = false，外部反馈关闭）。

本地验证：

~~~bash
npm ci
npm run check
npm test
npm run test:host-compat
npm run release:check
~~~

完整安装、变量、CI 触发与排障见 [快速开始与安装](docs/guides/getting-started.md)。

## 工作流程

1. **规划与 Issue-first：** Sofia 通过 BMAD v7 工单树拆分 Initiative、Epic 与 Story/Spike/Bug；每个正式工单先在 GitLab issueProject 创建 live Issue，再经 admit/materialize 映射为本地工作副本。
2. **构建：** bmad-glab-story-build 领取 Issue、创建 story/&lt;ticket_key&gt; worktree，执行固定 TEA gate，调用 bmad-build，并输出结构化 handoff。
3. **MR 与评审：** bmad-glab-story-open-mr 推送分支并创建带精确 closing reference 的 MR；bmad-glab-story-review 追加独立评审；bmad-glab-story-mr-check 汇总 Pipeline 五态。
4. **同步：** bmad-glab-story-sync 以 merged MR 证明回写 done；bmad-glab-story-sync-content 在哈希基线与冲突检测下同步标题/描述；bmad-glab-story-setup-ci 安装 GitLab CI 与 webhook relay。
5. **Autopilot 与外部反馈：** bmad-glab-autopilot 处理 v2 策略、Intake reducer、lease、隔离模型 proposal 与受控 consume；bmad-glab-feedback-intake 支持四种 GitLab issue 模板、角色判定、模型提案与维护者显式接纳。

GitHub 与 GitLab 的语义差异、Issue Links 代替 sub-issues、closed+dropped、跨项目 closing reference、Pipeline 五态与 merge proof 见 [架构与 GitLab 语义](docs/architecture.md)。

## 13 个 skill

| Skill | 作用 |
| --- | --- |
| bmad-glab-story-init | 初始化/校验 GitLab store、issue-first 映射与默认 Autopilot |
| bmad-glab-story-build | 领取工单、worktree、TEA、bmad-build 与 handoff |
| bmad-glab-story-open-mr | 推送分支并创建/更新带 closing reference 的 MR |
| bmad-glab-story-review | 独立评审、修复、重跑 TEA 并更新 MR |
| bmad-glab-story-mr-check | 读取 MR Pipeline 并返回 green/pending/failed/timeout/no-checks |
| bmad-glab-story-sync-content | 本地 title/description 到 GitLab Issue 的安全同步 |
| bmad-glab-story-sync | GitLab 生命周期到 BMAD 工单树的同步与 worktree 清理 |
| bmad-glab-gitlab-ops | 共享 GitLab REST v4 控制面与原子 JSON 动作 |
| bmad-glab-story-setup-ci | 安装 GitLab CI 模板、runtime 副本与 webhook relay |
| bmad-glab-story-context | 解析 BMAD、TEA、worktree、issue/code project 与分支映射 |
| bmad-glab-feedback-intake | 外部反馈模板、角色、模型提案、写回与显式接纳 |
| bmad-glab-autopilot | 统一 Intake、调度、租约、隔离分析、消费、合并与审计 |
| bmad-glab-story-setup-autopilot | 默认 Autopilot 安装、检查、刷新、关闭与恢复 |

模块记录位于 skills/bmod-bmad-glab/，不属于 13 个成员 skill。

## 仓库自身管理

bmad-glab 仓库自身由 BMAD v7 与 bmad-gh（GitHub Issues store）管理。正式规划工单发布在 GitHub issues，并以 GitHub milestones 跟踪；_bmad-output/initiative-bmad-glab/ 纳入版本控制。产品实现面向 GitLab，.github/scripts 是从 bmad-gh 复制的 dogfood 管理运行时，不是 bmad-glab 产品代码。仓库 dogfood 策略保持 auto_merge = false、外部反馈关闭，不启用未经说明的高权限。

## 验证边界

默认 `npm test`、`npm run check`、`npm run test:host-compat` 与 GitHub Actions CI 中的测试执行不访问真实 GitLab、模型端点或其他外部服务，也不需要 GitLab/模型凭据：GitLab 边界使用 fake glab、临时 Git 仓库、临时 BMAD 工单树与 API/CI 契约测试。GitHub Actions 运行器自身仍从 GitHub/npm 拉取 actions 与依赖。

真实 GitLab 在线 smoke 通过显式环境变量启用：

~~~bash
BMAD_ONLINE_GITLAB=1 GITLAB_HOST=<host> BMAD_ONLINE_GITLAB_TOKEN_FILE=<0600-root-token-file> \
  BMAD_ONLINE_COLAB_SESSION=<colab-session> \
  npm run test:online -- --output <report.json>
~~~

若目标 GitLab 已有可用的共享 Runner，可省略 `BMAD_ONLINE_COLAB_SESSION`；省略时脚本跳过 Colab shell Runner 安装，Pipeline 检查要求目标实例已有合适 Runner。需要由脚本在临时 Colab 环境安装 Runner 时，同时设置 Colab session（必要时设置 `BMAD_ONLINE_COLAB_BIN` 与 `GOOGLE_APPLICATION_CREDENTIALS`）。

已在临时 GitLab CE 19.7.0（Free plan）上执行嵌套 namespace、issue-first store、跨项目 MR、合并证明、Sync/Content Sync、shell Runner/Pipeline 五态、受保护变量、PAT/CI_JOB_TOKEN 推送、schedule/trigger/webhook、Autopilot 守卫与真实 DeepSeek 隔离调用验证；完整项目/IID/命令/时间/限制见 `_bmad-output/gitlab-online-verification-result.md` 和 `_bmad-output/test-artifacts/online/`。CE Free 的 blocking issue links 与 CI_JOB_TOKEN 推送策略、不同 GitLab 版本或付费计划、以及完整长时 Codex consume 循环仍按结果文档明确标注边界；生产环境应按 `scripts/online/gitlab-smoke.mjs` 重跑。

## 文档

- [文档索引](docs/README.md)
- [快速开始与安装](docs/guides/getting-started.md)
- [架构与 GitLab 语义](docs/architecture.md)
- [能力对标矩阵](docs/capability-matrix.md)
- [工单树与 GitLab Issues](docs/guides/ticket-tree.md)
- [BMAD 场景](docs/guides/bmad-scenarios.md)
- [Autopilot 参考](docs/reference/autopilot.md)
- [配置参考](docs/reference/configuration.md)
- [开发指南](docs/development/development.md)
- [测试与验证](docs/development/testing.md)
- [评审指南](docs/development/review.md)
- [术语表](docs/glossary.md)

## 许可证

MIT。部分宿主适配与流程约定改编自 bmad-gh，原版权与许可声明保留在 [LICENSE](LICENSE)。
