# 历史归档说明

本目录保存已结束历史阶段或已退出主线的归档资料。原始成功、失败和未验证边界不因归档改变；旧计划与历史报告仅用于追溯，不作为新任务授权。

## 归档目录

| 目录 | 范围 | 说明 |
| --- | --- | --- |
| [`early-workbench/`](early-workbench/) | 早期 POC4 / EnsoAI 工作台（128 个文件） | 原 `poc4/docs/` 早期阶段 0–6 资料（2026-10-29 初次归档至 `docs/old_docs/poc4/`，现迁至此处），文件名与内部相对层级不变：根目录 7 份设计、调查与 MVP 结果，[`plans/`](early-workbench/plans/) 下 10 份阶段 0–6 实施与修复计划，[`evidence/`](early-workbench/evidence/) 下 `stage-0` 至 `stage-6` 的 111 份结果、截图、日志与收据。历史 6A 结果的现行汇总见 [`../topics/stage-6a/evidence/current-facts.md`](../topics/stage-6a/evidence/current-facts.md)，阶段决策演变见 [`../topics/stage-6a/evolution-timeline.md`](../topics/stage-6a/evolution-timeline.md) |
| [`poc2/`](poc2/) | POC2 实时日志流设计与实施计划（2 份） | [`2026-06-05-poc2-realtime-log-stream-design.md`](poc2/2026-06-05-poc2-realtime-log-stream-design.md) 与 [`2026-06-05-poc2-realtime-log-stream.md`](poc2/2026-06-05-poc2-realtime-log-stream.md)。对应验证阶段代码已删除，找回方式见下节 |
| [`poc-advice/`](poc-advice/) | 早期架构与设计建议（2 份） | [`Claude-Advices.md`](poc-advice/Claude-Advices.md) 与 [`Codex-Advices.md`](poc-advice/Codex-Advices.md) |
| [`sdd-reports/`](sdd-reports/) | 早期 SDD 子任务报告（3 份） | 原 `.superpowers/sdd/` 下已入库的 3 份阶段 6 / 6B 任务报告，保留原子目录名 |

## 已删除遗留代码的找回方式

以下早期验证代码、静态原型与已被取代的大纲已在代码库整理阶段二从主分支删除，不保留在工作树中：

- `poc1/`（18 个文件，早期验证代码及旧版文档副本）
- `poc2/`（30 个文件，POC2 验证代码）
- `frontend/`（2 个文件，早期顶层静态视觉稿）
- `open_design/`（1 个文件，早期工作台静态原型）
- `xmind/`（1 个文件，PRD v3.0 思维导图大纲，已被 [`../product/prd-v4.0.md`](../product/prd-v4.0.md) 取代）

**找回入口**：Annotated tag `pre-reorg-2026-11`（指向整理前基线提交 `b728149`）保存了包含上述全部目录的完整快照。可随时通过 `git show pre-reorg-2026-11:<路径>` 或 `git worktree add <目录> pre-reorg-2026-11` 查阅。
