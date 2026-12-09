# 项目文档导航

先按问题选择一个入口，只阅读与当前任务相关的章节。无需把下面所有文档作为启动上下文。

## 常用入口

| 要解决的问题 | 从这里开始 |
| --- | --- |
| 当前交付到哪一步、还有哪些未完成或暂停项 | [项目进度](what-we-have-done.md) |
| 已结束运行的匿名日志分享、撤销与 72 小时生命周期 | [运行结果分享](topics/run-result-sharing/guide.md) |
| 多账号与账号生命周期的本地实现/验收状态、真实环境 NOT_RUN 边界 | [多账号验收记录](topics/multi-account/evidence/acceptance.md) |
| 新版 AI 对话、逐块审阅与本地演示 | [AI 对话工作台](topics/assistant-studio/guide.md) |
| JavaScript / TypeScript 模板、Node.js 运行器与本地验证 | [Node.js 运行环境](topics/node-runtime/guide.md) |
| AI 图片输入、24 小时期满清理的本地实现与真实环境 NOT_RUN 边界 | [图片输入验收记录](topics/ai-image-input/evidence/acceptance.md) |
| 产品目标、已交付范围与非目标 | [项目目标](project-goal.md) |
| 产品需求规格（PRD v4.0）与架构时序图 | [PRD v4.0](product/prd-v4.0.md)、[架构与时序图](product/prd-v4.0-diagrams.md) |
| Project、Run、AgentTask 等术语的含义 | [领域术语](../CONTEXT.md) |
| 修改、测试、运行环境与清理的约定 | [协作与验证指南](development-guide.md) |
| 前端启动、常用命令、环境文件与测试套件 | [Frontend README](../frontend/README.md) |
| 最近一次 AI 收尾修复的发布、回滚与旧任务处理 | [AI 收尾维护手册](../deploy/ai-terminal-settlement/README.md) |
| 早期工作台（阶段 0–6）、POC2 归档与已删除遗留代码找回 | [历史归档说明](archive/README.md) |

## 专题索引

每个专题的使用说明（`guide.md`）、设计与审查（`specs/`）、实施计划与交接（`plans/`）以及验收记录与附件（`evidence/`）集中在 `docs/topics/<专题>/` 下。跨多个 AI 专题的早期选型与切片评估见 [AI 方案评估](research/2026-10-13-ai-integration-framework-evaluation.md) 与 [Pi 最小集成切片](research/2026-10-13-pi-minimal-integration-implementation-slicing.md)。

| 专题 | 使用说明 | 设计与计划 | 验收入口 | 发布手册 |
| --- | --- | --- | --- | --- |
| [`team-management`](topics/team-management/)（团队功能，Issue #16） | — | [设计](topics/team-management/specs/2026-12-09-team-management-design.md)、[计划](topics/team-management/plans/2026-12-09-team-management.md) | [验收记录](topics/team-management/evidence/acceptance.md) | — |
| [`run-result-sharing`](topics/run-result-sharing/)（运行结果分享） | [使用说明](topics/run-result-sharing/guide.md) | [设计](topics/run-result-sharing/specs/2026-11-16-run-result-sharing-design.md)、[计划](topics/run-result-sharing/plans/2026-11-16-run-result-sharing.md) | [验收记录](topics/run-result-sharing/evidence/acceptance.md)、[云端发布](topics/run-result-sharing/evidence/cloud-2026-11-17.md)、[安全收据](topics/run-result-sharing/evidence/cloud-2026-11-17.json) | — |
| [`ai-tab-completion`](topics/ai-tab-completion/)（AI Tab 补全） | [使用与配置](topics/ai-tab-completion/guide.md) | [设计](topics/ai-tab-completion/specs/2026-11-15-ai-tab-completion-design.md)、[计划](topics/ai-tab-completion/plans/2026-11-15-ai-tab-completion.md) | [分层验收](topics/ai-tab-completion/evidence/acceptance.md)、[真实联调与云端发布](topics/ai-tab-completion/evidence/2026-11-15-cloud.md) | — |
| [`assistant-studio`](topics/assistant-studio/)（新版 AI 对话工作台） | [使用与配置](topics/assistant-studio/guide.md) | — | [PR 整合验收](topics/assistant-studio/evidence/2026-11-05-pr-integration.md)、[云端记录](topics/assistant-studio/evidence/cloud-20261112.md)、[HTTP UUID 修复](topics/assistant-studio/evidence/cloud-20261114-http-uuid.md)、[本地验收](topics/assistant-studio/evidence/2026-11-03.md) | — |
| [`node-runtime`](topics/node-runtime/)（Node.js 运行环境） | [使用与配置](topics/node-runtime/guide.md) | — | [本地验收](topics/node-runtime/evidence/2026-11-04.md) | — |
| [`ai-python-environment`](topics/ai-python-environment/)（AI 四模板环境与 Python 闭环） | — | [设计](topics/ai-python-environment/specs/2026-11-04-ai-python-environment-design.md)、[计划](topics/ai-python-environment/plans/2026-11-04-ai-python-environment-implementation-plan.md)、[跟进计划](topics/ai-python-environment/plans/2026-11-05-ai-python-cloud-followup-plan.md)、[终验计划](topics/ai-python-environment/plans/2026-11-05-ai-python-final-verification-plan.md) | [验收](topics/ai-python-environment/evidence/acceptance.md)、[首轮云流程](topics/ai-python-environment/evidence/cloud-20261104.md)、[依赖/回滚](topics/ai-python-environment/evidence/cloud-followup-20261105.md)、[最终验证](topics/ai-python-environment/evidence/final-verification-20261105.md) | [发布手册](../deploy/ai-python-environment/README.md) |
| [`ai-image-input`](topics/ai-image-input/)（AI 图片输入） | — | [计划](topics/ai-image-input/plans/2026-11-02-ai-image-input-implementation-plan.md) | [验收记录](topics/ai-image-input/evidence/acceptance.md)、[云端发布](topics/ai-image-input/evidence/cloud-release-20261103.md) | — |
| [`frontend-integration`](topics/frontend-integration/)（前端整合） | — | — | [本地验收](topics/frontend-integration/evidence/2026-11-02.md) | — |
| [`multi-account`](topics/multi-account/)（多账号与生命周期） | — | [设计](topics/multi-account/specs/2026-10-29-multi-account-design.md)、[计划](topics/multi-account/plans/2026-10-29-multi-account-implementation-plan.md) | [验收记录](topics/multi-account/evidence/acceptance.md) | [发布手册](../deploy/multi-account/README.md) |
| [`ai-stage4`](topics/ai-stage4/)（AI 阶段四：暂停接管与继续） | — | [设计](topics/ai-stage4/specs/2026-10-27-pi-stage4-control-recovery-design.md)、[计划](topics/ai-stage4/plans/2026-10-27-pi-stage4-control-recovery-implementation-plan.md)、[交接](topics/ai-stage4/plans/2026-10-27-pi-stage4-control-recovery-agent-handoff.md) | [验收记录](topics/ai-stage4/evidence/acceptance.md) | [阶段四增量发布](../deploy/ai-terminal-settlement/README.md#阶段四增量发布准备2026-10-27) |
| [`ai-terminal-settlement`](topics/ai-terminal-settlement/)（AI 任务收尾与故障专项） | — | [设计](topics/ai-terminal-settlement/specs/2026-10-25-ai-terminal-settlement-design.md)、[计划](topics/ai-terminal-settlement/plans/2026-10-25-ai-terminal-settlement-implementation-plan.md)、[交接](topics/ai-terminal-settlement/plans/2026-10-25-ai-terminal-settlement-agent-handoff.md) | [验收记录](topics/ai-terminal-settlement/evidence/acceptance.md)、[关键云端故障](topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md)、[整合清理](topics/ai-terminal-settlement/evidence/cleanup-merge-20261026.md) | [发布手册](../deploy/ai-terminal-settlement/README.md) |
| [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](topics/ai-ui/evidence/frontend-change-record.md) | [发布章节](../deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |
| [`ai-output`](topics/ai-output/)（AI 流式输出、思考强度与 Markdown） | — | [设计](topics/ai-output/specs/2026-10-20-ai-streaming-reasoning-markdown-design.md)、[计划](topics/ai-output/plans/2026-10-20-ai-streaming-reasoning-markdown-implementation-plan.md) | [验收记录](topics/ai-output/evidence/acceptance.md) | [发布章节](../deploy/ai-context/README.md#5-streaming--reasoning--markdown-v14-release) |
| [`ai-context`](topics/ai-context/)（AI 多轮会话与上下文压缩） | — | [设计](topics/ai-context/specs/2026-10-19-ai-conversation-context-design.md)、[计划](topics/ai-context/plans/2026-10-19-ai-conversation-context-implementation-plan.md)、[工具结果展示修复](topics/ai-context/plans/2026-10-19-ai-tool-result-display-fix.md) | [验收记录](topics/ai-context/evidence/acceptance.md) | [发布手册](../deploy/ai-context/README.md) |
| [`ai-stage3`](topics/ai-stage3/)（AI 阶段三：实际 CRUD 使命确认） | — | — | [用户确认](topics/ai-stage3/evidence/acceptance.md) | — |
| [`ai-project-access`](topics/ai-project-access/)（AI 项目准入） | — | — | [验收记录](topics/ai-project-access/evidence/acceptance.md) | — |
| [`ai-task-budget`](topics/ai-task-budget/)（AI 工具与构建预算） | — | — | [验收记录](topics/ai-task-budget/evidence/acceptance.md) | — |
| [`ai-stage2`](topics/ai-stage2/)（AI 阶段二：应用反馈及失败诊断） | — | [设计](topics/ai-stage2/specs/2026-10-16-pi-stage2-design.md)、[计划](topics/ai-stage2/plans/2026-10-16-pi-stage2-implementation-plan.md)、[交接](topics/ai-stage2/plans/2026-10-16-pi-stage2-agent-handoff.md)、[恢复合同修复](topics/ai-stage2/plans/2026-10-17-run-recovery-contract-fix.md) | [验收记录](topics/ai-stage2/evidence/acceptance.md)、[既有诊断归档](topics/ai-stage2/evidence/archive-20261016/README.md) | [发布手册](../deploy/ai-stage2/README.md) |
| [`ai-stage1`](topics/ai-stage1/)（AI 阶段一：代码修改与构建测试） | — | [设计](topics/ai-stage1/specs/2026-10-13-pi-stage1-design.md)、[计划](topics/ai-stage1/plans/2026-10-13-pi-stage1-implementation-plan.md)、[交接](topics/ai-stage1/plans/2026-10-13-pi-stage1-agent-handoff.md)、[Revision 缓存修复](topics/ai-stage1/plans/2026-10-15-ai-revision-availability-fix-plan.md) | [验收记录](topics/ai-stage1/evidence/acceptance.md) | [发布手册](../deploy/ai-stage1/README.md) |
| [`python-runtime`](topics/python-runtime/)（Python 运行时与依赖编辑） | — | [设计](topics/python-runtime/specs/2026-09-25-python-runtime-design.md)、[计划](topics/python-runtime/plans/2026-09-25-python-runtime-implementation-plan.md)、[交接](topics/python-runtime/plans/2026-09-25-python-runtime-agent-handoff.md)、[审查修复](topics/python-runtime/plans/2026-09-26-python-runtime-review-fix-plan.md)、[日志修复指引](topics/python-runtime/plans/2026-09-29-python-runtime-workbench-and-log-repair-guidance.md)、[镜像源与批量导入](topics/python-runtime/plans/2026-10-11-python-dependency-mirror-batch-import-plan.md) | [验收记录](topics/python-runtime/evidence/acceptance.md) | [6B 部署手册 §11](../deploy/6b/README.md) |
| [`java-runtime`](topics/java-runtime/)（Java 运行时与 Maven 缓存） | — | [设计](topics/java-runtime/specs/2026-09-21-java-project-runtime-design.md)、[模块审查](topics/java-runtime/specs/2026-09-21-java-runtime-module-review.md)、[计划](topics/java-runtime/plans/2026-09-21-java-project-runtime-implementation-plan.md)、[Maven 缓存计划](topics/java-runtime/plans/2026-09-22-java-maven-cache-implementation-plan.md) | [验收记录](topics/java-runtime/evidence/acceptance.md) | [6B 部署手册 §10](../deploy/6b/README.md) |
| [`stage-6b`](topics/stage-6b/)（6B 单用户云工作台与基础设施） | [基础设施说明](topics/stage-6b/infrastructure.md) | [计划](topics/stage-6b/plans/2026-09-18-stage6b-cloud-workbench-implementation-plan.md) | [验收记录](topics/stage-6b/evidence/acceptance.md) | [6B 部署手册](../deploy/6b/README.md) |
| [`stage-6a`](topics/stage-6a/)（6A 真实后端/Kubernetes MVP） | [阶段演进记录](topics/stage-6a/evolution-timeline.md) | [清理设计](topics/stage-6a/specs/2026-09-10-stage6-reliable-project-cleanup-design.md)、[清理计划](topics/stage-6a/plans/2026-09-10-stage6-reliable-project-cleanup-implementation-plan.md)、[MVP 闭环设计](topics/stage-6a/specs/2026-09-15-poc4-mvp-loop-design.md)、[MVP 闭环计划](topics/stage-6a/plans/2026-09-15-poc4-mvp-core-loop-implementation-plan.md) | [6A 当前事实](topics/stage-6a/evidence/current-facts.md)、[阶段 6 原始证据归档](archive/early-workbench/evidence/stage-6/) | — |
| [`codebase-organization`](topics/codebase-organization/)（代码库整理） | — | [设计](topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md)、[阶段一/二计划](topics/codebase-organization/plans/2026-11-28-codebase-organization.md)、[阶段三计划](topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md)、[阶段四计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md)、[阶段五计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md) | — | — |

各专题记录中的 PASS、FAILED、SKIPPED、WAIVED_BY_USER、NOT_RUN 和 NOT_REVERIFIED 保留原有范围。附件的日期、镜像、Task/Run 身份与验收时点一起解读，不能把历史结果视为当前部署实测。后续 AI 发布是基础环境之上的增量；具体镜像、迁移和回滚读该次发布手册，不能只重放旧的 6B 部署步骤。

## 文档职责与维护

| 位置 | 只记录什么 |
| --- | --- |
| 根目录 `AGENTS.md` | 每次任务都需要的少量规则，以及文档入口 |
| 本页（`docs/README.md`） | 按问题导航与专题索引，不复制验收或发布流水 |
| `what-we-have-done.md` | 当前交付结论、待定事项及对应证据入口 |
| `project-goal.md` / `product/` / `CONTEXT.md` | 产品目标与 PRD / 领域定义 |
| `development-guide.md` | 按操作场景查阅的长期工作约定 |
| `research/` | 跨专题方案评估 |
| `topics/<topic>/guide.md` | 该专题的使用、配置与验证说明（有才建） |
| `topics/<topic>/specs/` 与 `plans/` | 该专题的设计与审查、实施计划与交接 |
| `topics/<topic>/evidence/` | 该专题的验收日期、验证范围、失败与实际结果附件 |
| `archive/` | 早期工作台（阶段 0–6）、POC2、早期建议与 SDD 报告归档说明及内容 |
| `../deploy/<topic>/` | 发布身份、操作命令、迁移与回滚 |

- 可记录的变更更新其所属文档；只有入口、长期规则或职责变化才修改 `AGENTS.md`。
- 当前结论只维护在所属验收记录，进度页仅作简短摘要；测试数量、镜像 digest、任务 ID、逐次审查及清理清单留在专题记录。
- 新设计直接写入 `docs/topics/<专题>/specs/`，新计划写入 `docs/topics/<专题>/plans/`。仅当新增了常用查找问题或新专题时才补充本页导航，不为每次提交增加一份状态文档。
- 链接使用相对当前文件的位置，保持随分支合并后可用；不得链接到私人配置或某个 `.worktree` 的绝对路径。

## 历史路径对照表

历史验收记录、设计与计划正文中以文字或反引号形式写出的旧路径保持原貌不改，按下表对应到现行位置：

| 旧路径 | 现行路径 |
| --- | --- |
| `docs/Manao-Projects-goal.md` | `docs/project-goal.md` |
| `docs/Manao_PRD_V4-0.md` | `docs/product/prd-v4.0.md` |
| `docs/Manao_PRD_V4-0-diagrams.md` | `docs/product/prd-v4.0-diagrams.md` |
| `docs/Stage6-Infrastructure-Status.md` | `docs/topics/stage-6b/infrastructure.md` |
| `docs/Stage6A-Current-Facts.md` | `docs/topics/stage-6a/evidence/current-facts.md` |
| `docs/Stage6A-Evolution-Timeline.md` | `docs/topics/stage-6a/evolution-timeline.md` |
| `docs/Claude-Advices.md`、`docs/Codex-Advices.md` | `docs/archive/poc-advice/` 下同名文件 |
| `poc4/docs/README.md` | 并入 `docs/README.md`（专题索引）与 `docs/archive/README.md`（归档说明） |
| `poc4/docs/<专题>.md`（`ai-tab-completion`、`assistant-studio`、`node-runtime`、`run-result-sharing`） | `docs/topics/<专题>/guide.md` |
| `poc4/docs/evidence/<专题>/...` | `docs/topics/<专题>/evidence/...` |
| `docs/superpowers/specs/...`、`docs/old_docs/superpowers/specs/...` | 对应专题 `docs/topics/<专题>/specs/...`（POC2 入 `docs/archive/poc2/`） |
| `docs/superpowers/plans/...`、`docs/old_docs/superpowers/plans/...` | 对应专题 `docs/topics/<专题>/plans/...`（POC2 入 `docs/archive/poc2/`） |
| `docs/old_docs/poc4/...`（及更早的 `poc4/docs/plans/...`、`poc4/docs/evidence/stage-0..6/...`） | `docs/archive/early-workbench/...` |
| `.superpowers/sdd/...`（已入库的 3 份报告） | `docs/archive/sdd-reports/...` |
| `poc1/`、`poc2/`、`frontend/`（早期顶层静态稿）、`open_design/`、`xmind/` | 已在阶段二删除，见 tag `pre-reorg-2026-11` 及 [`docs/archive/README.md`](archive/README.md) |
| `poc4/frontend/README.md`（阶段四之前的历史记录正文） | [`docs/topics/ai-ui/evidence/frontend-change-record.md`](topics/ai-ui/evidence/frontend-change-record.md)（原路径现为精简模块 README） |
| `poc4/<模块>/`（`backend`、`frontend`、`pi-worker`、`workspace-agent`、`maven-runner`、`python-runner`、`node-runner`、`deploy`、`fixtures`） | 仓库根 `<模块>/` |
