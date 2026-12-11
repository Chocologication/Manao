# 项目进度

更新：2026-11-14。Studio HTTP UUID 最小修复已发布 frontend，真实配置弹窗、添加模型入口和新建会话冒烟通过；当前账号没有个人模型，本轮真实聊天与任务审阅 NOT_RUN，见[修复发布与验证](topics/assistant-studio/evidence/cloud-20261114-http-uuid.md)。PR #5 的 Node 四模板及此前局部真实链路见[2026-11-12 记录](topics/assistant-studio/evidence/cloud-20261112.md)，原完整浏览器验收 FAILED 保留为历史结论。

2026-10-31 历史整合：按用户要求，将 `codex/ai-integration@e1da794` 的实现、验收记录及文档归档以单父提交同步到 `master`，保留 master 原有 IDEA 配置；不创建 merge 提交，AI 分支和工作树继续保留。以下历史云端结论不是本次重新执行的集群检查。

## 当前结论

- 2026-12-10 `team-management`（Issue #16）Phase 1 已完成本地实现、局部自动化验证、`manao-stage6b` 不可变镜像发布（含 Run/Build Job `2C/4Gi/10Gi` 上限收紧）、`manao_poc4_6b` V23 运行库迁移与双账号真实集群全栈 E2E（建团/邀请、模板锁定、四格式资料、真实 `RUNNING` Run 与公网预览、队长只读实时日志监控与 6/6 越权 `404`、活跃态解散 WS `4403`/`run_share` `410` 及 K8s/MySQL 零残留），以上均 `PASS`；Phase 2（M4 四格式站内预览 `13e3783`、M5 Studio 团队资料导入、`read_attachment` 分页读取、`V24` 迁移与 `pi-worker` v2 `531d4ba`）已完成本地实现、后端/`pi-worker`/前端局部自动化验证、生产构建与 Mock 双会话浏览器闭环（`PASS`）。2026-12-11 已发布 Phase 2 三镜像并完成线上 `V24`，真实集群双账号验收整体 `PASS`：四格式预览、Studio 团队资料导入（`201`）、D-6、账号切换、队长真实 LLM `read_attachment`（`schemaVersion=2`）、真实 FastAPI `RUNNING` Run 与公网 `30141 /health/ready` `200`、队长只读运行监控/日志/跨账号访问隔离及解散级联零残留清理均为 `PASS`；本地 `.xlsx` 上传（`POST /api/v1/projects/{projectId}/assistant/attachments`）实测 `200` 且草稿/提取文本通过，首轮曾因误按 `201` 口径核对记为 `FAILED`，经核查既有 V21 契约 `StudioController.upload`（`StudioController.java:61`）本就返回 `200 OK`（仅新增 `from-team-material` 返回 `201`），已勘误为 `PASS`。队员账号真实 LLM 调用、`<50ms` 延迟/并发压测与用户人工验收仍为 `NOT_RUN`。见[团队功能验收](topics/team-management/evidence/acceptance.md)。
- 2026-11-17 运行结果分享已云端发布：HTTP UUID 修复后第三轮真实浏览器验证生成→匿名读取→删源后原文保持→账户撤销→匿名410，DEPLOYED_CLOUD_RUN_SHARE_PASS；专属资源精确清理、临停 AI worker 恢复 PASS。长期 CPU 容量仍需规划，未来新运行可能无法调度。前两轮云端失败、既有本地结果和证据范围保留；见[分享验收](topics/run-result-sharing/evidence/acceptance.md)与[云端发布记录](topics/run-result-sharing/evidence/cloud-2026-11-17.md)。
- 2026-11-15 AI Tab 补全已接入并增量发布 frontend/backend：固定响应、本地真实 Java + DeepSeek、云端三语言自动补全/Tab/Undo/保存重开均 PASS；Python 换行修复 WAIVED_BY_USER，既有 Canceled 单列保留。见[分层验收](topics/ai-tab-completion/evidence/acceptance.md)与[发布记录](topics/ai-tab-completion/evidence/2026-11-15-cloud.md)。
- 新版 AI 对话工作台已部署：2026-11-14 修复普通 HTTP 的 UUID 兼容问题，真实配置弹窗与新建会话取得 `HTTP_UUID_BROWSER_SMOKE_PASS`，见[修复记录](topics/assistant-studio/evidence/cloud-20261114-http-uuid.md)；真实模型聊天与任务审阅本轮 NOT_RUN。此前只读聊天、Node 审阅应用、大图片、Python 目录及 pytest 的局部验证见[2026-11-12 记录](topics/assistant-studio/evidence/cloud-20261112.md)，不合并推断完整浏览器 PASS。本地历史结果见[PR 整合验收](topics/assistant-studio/evidence/2026-11-05-pr-integration.md)。
- AI四模板环境与Python工具链取得 **AI_PYTHON_CLOSED_LOOP_PASS（原设计E1–R1范围）**：两类Python真实闭环、依赖故障/回滚、独立重启、自动/手动压缩、图片和B2负面/真实UI全部闭合，独立审查APPROVE。自动压缩中发现空摘要丢目标已TDD修复并发布worker66d5968；历史失败不改写。详见[最终验收](topics/ai-python-environment/evidence/final-verification-20261105.md)，不授予全平台压力/故障/预算耗尽保证。
- 云工作台、Java 和 Python 已按各自验收范围交付；旧 6A/6B gate 和已完成计划不再是默认待办。
- AI 已交付代码修改/构建测试、应用反馈、多轮会话、上下文压缩及展示改进。阶段一已通过；阶段二工程验收仍为 **PAUSED / NOT_GRANTED**；阶段三由用户确认实际 CRUD 使用已完成使命。
- 2026-10-26 收尾修复已本地审查、实际部署并完成一次最小真实模型/浏览器验证：**LOCAL_REPAIR_VERIFIED / DEPLOYED_SMOKE_VERIFIED**。修复分支先合回 AI 分支，现随 AI 集成内容同步到 master；原发布和验证边界保持不变。
- 阶段四本地实现及已授权云端发布、真实模型验证完成，授予 **PI_STAGE4_CONTROL_RECOVERY_PASS**：暂停后安全接管、保存修改后同 conversation 新 Task、浏览器重进及 Worker 异常核对后手动继续通过。范围见[阶段四验收](topics/ai-stage4/evidence/acceptance.md)。
- 原故障 Task 仍为 **NOT_REPAIRED**，其处理与阶段二验收按用户决定暂缓。2026-10-27 关键云端故障专项已完成；这些结果不授予阶段二、完整云端故障矩阵或整个 AI 首版 PASS。
- 多账号与账号生命周期：本地实现、完整测试与 mock 浏览器验收已记录；2026-10-30 经用户授权完成 6B 真实部署、V17+V18 运行库迁移、旧依赖策略预览+Apply+回读、实际镜像 captcha PNG 验证、跨项目依赖隔离探测，以及正式转态部署（注册/邮件正式启用、邮件文案改相对有效期、AI 入口恢复）。用户人工邮件 E1–E6、云端两账号隔离/8 项目上限/改密撤销/跨账号拒绝、公开应用匿名访问均 PASS；E7 WAIVED_BY_USER（演示账号不绑定邮箱）；C1 用户明确不处理、不修改 Git 历史（用户所有，未 push/merge/publish）。2026-10-31 云端补测补齐真实终端 PTY WS、AI 输出 SSE、自然到期、改密后后台 Run 继续与清理证据，**MULTI_ACCOUNT_MVP_PASS 已授予（round-6 复核 APPROVED；边界见验收 §12.6/§12.10）**。

## AI 专题交付

每行只保留结论和一个证据入口；精确提交、测试数量、失败轮次、镜像、任务身份与后续操作见对应记录。

| 专题 | 已记录结果与边界 | 证据入口 |
| --- | --- | --- |
| 阶段一：代码/测试修复闭环 | 2026-10-15 真实模型、浏览器与集群验收通过，授予 `PI_STAGE1_CODE_TEST_LOOP_PASS`；后续 revision-cache 修复的验证边界单列于 §8.7 | [阶段一记录](topics/ai-stage1/evidence/acceptance.md) |
| 阶段二：应用反馈 | 已实现并部署；历史主场景失败、浏览器 main/close 与独立资源证据未闭合，验收暂停。后续 operator 样本不能替代原失败 | [阶段二记录](topics/ai-stage2/evidence/acceptance.md) |
| 阶段三：书籍 CRUD | 2026-10-19 用户依据实际 CRUD 使用确认使命完成；不默认再安排独立实现轮次，不替代阶段二工程验收 | [用户确认](topics/ai-stage3/evidence/acceptance.md) |
| AI 任务收尾修复 | 2026-10-26 发布三组件及 V15/V16，一次最小真实任务完成、回执/ACK 对齐并释放写占用；完整云端 A–N 故障矩阵未执行，原故障 Task 未修复 | [收尾验收](topics/ai-terminal-settlement/evidence/acceptance.md) |
| 关键云端故障专项 | 2026-10-27失败、手动结束、backend重启及Worker丢失/真实期限四类场景PASS，KEY_CLOUD_FAULTS_VERIFIED；不代表完整矩阵 | [专项记录](topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md) |
| 阶段四：接管与手动继续 | 本地实现、定向测试及已授权云端三条链完成，PI_STAGE4_CONTROL_RECOVERY_PASS；继续使用同会话新 Task、新预算和最新已保存 revision | [阶段四验收](topics/ai-stage4/evidence/acceptance.md) |
| 多轮会话、压缩、工具结果与用量显示 | 已实现、审查、部署；真实多轮/隔离/手动压缩通过，工具结果与用量圈经既有历史回放验证；云端 75% 自动压缩触发仍 NOT_RUN | [上下文记录](topics/ai-context/evidence/acceptance.md) |
| 流式输出、思考强度与 Markdown | 已发布并验证四档实际 provider 参数；high/off 检查点和有界 max 续跑通过，组合 round2 仍 FAILED，low 流式时序 UNVERIFIED | [输出记录](topics/ai-output/evidence/acceptance.md) |
| 项目准入 | 已移除单项目试点限制；保留 owner/READY/revision/occupancy 检查，不改变阶段二结论 | [项目准入记录](topics/ai-project-access/evidence/acceptance.md) |
| AI 工具预算 | 已发布 180 次工具调用 / 20 次构建上限，1800s 任务期限不变；不等于应用寿命 | [预算记录](topics/ai-task-budget/evidence/acceptance.md) |
| Cloud IDE 与 AI 展示 | master UI 已同步进 AI 分支；ThinkRail、用量圈及 2026-10-21 登录/洞察文案已按记录发布，详细回归和发布入口归前端文档 | [前端记录](topics/ai-ui/evidence/frontend-change-record.md) |

## 工作台与语言运行时

2026-11-04 本地新增 Node.js 24 的 JavaScript / TypeScript 四模板；2026-11-12 已部署，四模板真实运行、Web 就绪和停止验证通过。公网端口与 MySQL/Redis 组合未验证，见[云端记录](topics/assistant-studio/evidence/cloud-20261112.md)；[本地验收](topics/node-runtime/evidence/2026-11-04.md)保留历史范围。

| 专题 | 已记录结果与边界 | 证据入口 |
| --- | --- | --- |
| 6A：真实后端/Kubernetes MVP | 用户于 2026-09-17 验收，2026-09-18 合入 master；MVP PASS 不包含原完整 PTY/audit/stress/fault matrix | [6A 事实](topics/stage-6a/evidence/current-facts.md) |
| 6B：单用户云工作台 | 2026-09-20 验收、关闭并合入 master；云端生命周期、持久化、维护与定向删除通过，条件未触发的故障项仍为 SKIPPED | [6B 验收](topics/stage-6b/evidence/acceptance.md) |
| Java 运行时与 Maven 缓存 | 已部署验收，2026-09-25 合入 master；正式 7200s 案例 WAIVED_BY_USER，历史 DELETING 留项待操作决策，不能由旧记录推断当前残留 | [Java 验收](topics/java-runtime/evidence/acceptance.md) |
| Python、依赖恢复、镜像源与批量导入 | 2026-09-27 初始云验收通过，后续修复/镜像源/批量导入已发布，2026-10-12 经用户验收合入 master；7200s 案例 SKIPPED，镜像源轮保留既有依赖面板竞态和 deferred minors | [Python 验收](topics/python-runtime/evidence/acceptance.md) |

早期 0–5 阶段和 6A 方案调整仅作历史来源，不重新作为当前执行步骤；从文档导航的“专题索引”（`stage-6a` / `stage-6b`）与[历史归档说明](archive/README.md)按需查阅。

## 多账号与账号生命周期（本地实现 + 6B 正式部署/迁移与云端补测完成；MVP_PASS 已授予）

| 专题 | 已记录结果与边界 | 证据入口 |
| --- | --- | --- |
| 多账号与账号生命周期 | 本地实现、完整后端套件（1076/0/0/2 PASS）、mock 浏览器验收与维护脚本 fixture 已记录；2026-10-30 完成 6B 正式部署（backend/frontend digest 固定）、V17+V18 迁移、旧策略 2 条收窄+回读、实际镜像 captcha PNG、依赖跨项目隔离、用户人工邮件 E1–E6、云端两账号隔离/8 项目上限/改密撤销/跨账号拒绝、公开应用匿名访问；E7 WAIVED_BY_USER（用户明确豁免）；C1 用户明确不处理、不修改 Git 历史（用户所有，未 push/merge/publish）；2026-10-31 云端补测：真实终端 PTY WS、AI 输出 SSE、自然到期、改密后后台 Run 继续、清理均 PASS；MULTI_ACCOUNT_MVP_PASS 已授予（边界见 §12.6/§12.10） | [多账号验收记录](topics/multi-account/evidence/acceptance.md) |

## 最近一次整合与清理

2026-12-03，代码库整理阶段五（PR #14，合并提交 `9ea3afa`）以 merge commit 合入 master：按[整理设计](topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md) §8.5 与[阶段五计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md)分两提交取消 `poc4/` 目录（`d1cc2fd` 纯 `git mv` 将九个一级模块共 1003 个已跟踪文件提升至仓库根并同步去除 `.gitattributes` 13 条与 `.gitignore` 2 条 `poc4/` 前缀，Git 识别 100% rename；`186b146` 修正 26 份代码/Dockerfile/测试与脚本注释路径、改写 37 份 Markdown 内 247 条相对链接、更新 17 份现行说明与 [docs/README.md](README.md) 导航及路径对照表并新增根 [README.md](../README.md)）；全仓库离线坏链维持既有 11 条零新增，39 个受保护文件与运行时标识零改动，独立 `core.autocrlf=true` 全新检出核验 156 个 `eol=lf` 文件行尾一致，Codex 独立只读复审 APPROVED。本地验证：`frontend` 构建/单测（1908 passed）、`pi-worker`、`node-runner`（11/11）、`DependencyFaultGateSelfTest`、`workspace-agent`（88/88）、`backend` 夹具测试（94/94）、两个模板导出器及全部 7 个 Docker 镜像构建均 PASS；`sync-node-template-fixtures.mjs --check`（CRLF 基线差异）、`backend` 全套 1293 项中的 5 处 V21→V22 版本断言与 `AgentPythonDependencyRealJournalIT`（本机缺固定 digest 缓存镜像）均确认为既有基线/环境问题而非本次回归；Playwright/视觉测试（`ai-ui.spec.ts`）、云端部署与正式库操作均为 NOT_RUN。至此代码库整理全部五个阶段已完成合入。

2026-11-30，代码库整理阶段四（PR #13）以 merge commit 合入 master：按[整理设计](topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md) §8.4 与[阶段四计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md)分两提交拆分前端 README（`bbd9407` 纯 `git mv` 将原 `poc4/frontend/README.md` 迁至[前端变更记录](topics/ai-ui/evidence/frontend-change-record.md)，Git 识别 100% rename；`bf94422` 改写 5 份文件内 10 条相对链接、新建精简 `poc4/frontend/README.md` 并同步更新 [docs/README.md](README.md) 导航与历史路径对照表）；全仓库离线坏链维持既有 11 条零新增，39 个受保护文件与 22 份 Playwright 配置零改动，Codex 两轮实施后独立只读复审 APPROVED。本次仅改动 Markdown 文档，依赖安装、构建、单测、Playwright/视觉测试（`ai-ui.spec.ts`）与云端/数据库操作均为 NOT_RUN（因本条随 PR #13 一并提交，未记录合入时生成的 merge commit SHA，具体以 PR #13 合入记录为准）。

2026-11-29，代码库整理阶段三（PR #11，合并提交 `8854288`）以 merge commit 合入 master：按[整理设计](topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md) §8.3 分两提交完成文档树合并（`c7a50a4` 纯 `git mv` 迁移 317 个文件，`1b7268e` 改写 96 份 Markdown 相对链接、合并导航至 [docs/README.md](README.md) 与 [历史归档说明](archive/README.md) 并移除 `poc4/docs/README.md`，同步更新 `AGENTS.md`、`.gitignore`、5 份现行说明及 3 处代码/清单路径）；全仓库离线坏链维持既有 11 条零新增，39 个受保护文件字节不变，Codex 独立只读复审 PASS。此前阶段一（PR #9，`27237ad`，取消跟踪 31 个误入库本地文件并补 `.editorconfig`）与阶段二（PR #10，`bf10246`，删除 `poc1/`、`poc2/` 等 52 个遗留文件，整理前基线存于 annotated tag `pre-reorg-2026-11` / `b728149`）已于 2026-11-28 合入。上述整理均不触碰云端部署、数据库或视觉测试套件（`ai-ui.spec.ts` 为 NOT_RUN）。

2026-10-29，用户授权将 AI 集成内容同步到 master 并推送远端。内容来源 `e1da794a94166ddd7ca0abdeed5f1a30cbb607bd`，master 父提交 `77f543e8f659267e8a6902ddf811cdb1b44b3cc2`；采用普通单父提交保留 master 历史和独有 `.zcode/config.json` 配置，不导入 AI 分支提交拓扑。另清除一处源脚本尾随空格并更新本页当前状态；实际 Git 推送结果独立核验，不以源码同步扩大阶段验收结论。

2026-10-29，按用户要求将 `codex/pi-stage4-control-recovery@2423fa6` 整合到 AI 分支；先逐字备份原文档，仅对6份重叠文件提交保护快照，保留导航整理与第三项故障证据。阶段四旧临时产物重试删除成功：53文件、4,066,190 bytes及4个目录；必要云端日志、备份和源 worktree 保留。合并与本次回归由[阶段四记录第8节](topics/ai-stage4/evidence/acceptance.md#8-2026-10-29-本地清理重试与-ai-分支整合)负责；未 Git push 或合入 master。

2026-10-26，`codex/fix-ai-terminal-settlement` 通过 `da46643` 合并到 `codex/ai-integration`，源/合并树一致，定向合并后回归通过。最初一次前端异步超时和后续串行通过均保留，不能称单次全量全绿。

两批本地删除请求均在执行前被策略拒绝，实际删除 **0 项 / 0 文件 / 0 bytes**；修复 worktree、分支和必要诊断证据保留，旧保护 stash 不应重新 apply 覆盖当前结果。准确路径、验证与保护措施见[整合及清理记录](topics/ai-terminal-settlement/evidence/cleanup-merge-20261026.md)。该次本地整合没有重新部署集群，也未恢复原任务或删除运行资源。

<a id="next-work"></a>

## 后续工作的边界

- 阶段四已按验收范围完成；本次将已有实现同步到 master 并按授权推送，不重新部署或调用模型。原故障 Task 恢复、阶段二验收继续暂缓，新语言/功能按后续明确范围执行。
- 不自动重跑已完成的阶段三，不由一次收尾冒烟推断阶段二 PASS；Go/TypeScript 不是 AI 的前置任务。
- 产品目标、领域术语、设计/计划和发布维护入口统一从文档导航查找；精确操作遵循对应发布手册，不重放旧 continuation 身份或可能已应用的写操作。
