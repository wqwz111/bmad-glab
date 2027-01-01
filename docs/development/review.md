# 评审指南

本仓库的实现批次使用 review=high。每个非平凡变更在实现前写 _bmad-output/spec-*.md，先运行失败测试确认 RED，再实现与运行全量验证。

## High review 四个角度

1. **冷启动控制流：** 检查每个 hunk 所在完整函数、状态分支、错误处理、清理与外部输入信任边界。
2. **冷启动跨文件：** 检查删除的保护、签名/默认值/输出格式变化及 2–4 跳调用方、共享 helper、序列化边界。
3. **测试缺口：** 对照 REQ/INV/AC，确认行为测试会在真实回归上失败，覆盖备用路径、解析器边界与失败路径。
4. **契约与仓库标准：** 对照 spec、AGENTS.md、CONTRIBUTING.md、架构与配置文档，检查未满足需求、契约漂移、越界改动与过时注释。

完整评审后再运行一次 fresh gap sweep，只寻找最终 diff 中仍存在的实质缺陷。

## 记录要求

_bmad-output/&lt;slug&gt;-result.md 的 Review 段记录 reviewer 类型/模型/fallback、每个 reviewer 的 Checked 覆盖、CONFIRMED/PLAUSIBLE/REFUTED 分类、被拒绝的 claim 与覆盖缺口。确认缺陷先写失败测试，再次修复与全量验证。

## TEA 联动

任何代码/测试修复后都必须重跑 TEA test-review、trace/gate 与相关测试。TEA 缺失、失败或无法收集时 fail-closed；不得用更高 review 深度代替 TEA gate。

