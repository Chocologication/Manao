# 代码库整理设计

日期：2026-11-28。状态：待用户审阅，尚未实施；已按一轮独立审阅的意见修订。分支：`Chocologication/codebase_organization`，盘点时与 `master` 同为 `b728149`（只说明盘点时点，不作为永久基线）。

本文确定“整理成什么样、按什么顺序、怎样算做对”。逐条命令属于实施计划，另写。

## 1. 为什么做

仓库经历了 POC1、POC2、POC4 早期工作台、6A/6B、Java/Python/Node 运行时和 AI 各阶段，目录是按时间一层层叠上去的。现在有三个实际问题：

- `poc4/` 名为验证阶段，实际装着全部产品代码（1131 个已跟踪文件中的绝大部分）。
- 文档分在 `docs/` 和 `poc4/docs/` 两棵树里。同一个专题的设计、计划、使用说明、验收证据散在四五个位置，靠人工维护的导航表串起来。
- 顶层还留着无人引用的早期产物，以及已经写进 `.gitignore` 却仍被跟踪的本地文件。

目的：让人和 Agent 都能凭目录结构找到东西，而不是凭记忆或导航表。

## 2. 目标与边界

### 2.1 目标

1. 顶层只有产品模块、`deploy/`、`docs/` 和少量根文件。
2. 文档只有一棵树。一个专题的使用说明、设计与计划、验收证据在同一个目录下。
3. 仓库不再跟踪被忽略的本地文件。
4. 每个阶段是一个可独立评审、验证、回滚的 PR。

### 2.2 不做

- 不改运行时标识：Java 包 `com.manao.poc4`、`Poc4BackendApplication`、artifact `manao-poc4-backend`（jar 名）、K8s label `manao.poc4/*`、`app.kubernetes.io/managed-by=manao-poc4-backend`、StorageClass `manao-poc4-delete`、schema `manao_poc4` / `manao_poc4_6b`、镜像 tag。它们绑定线上资源和数据库。
- 不部署、不迁移数据库、不调用模型、不清理集群资源。本次不改变任何镜像的内容，线上部署不受影响。
- 不改写 Git 历史。多账号验收 §9 C1 的结论（用户 2026-10-31 决定不处理、不改历史）保持不变，见 §10。
- 不删除前端的 stage0 spike（`stage0.html`、`src/spike/`、`src/stage0-main.tsx`）。它仍接在 mock 构建、`spike.spec.ts` 和生产边界检查上，删除是代码变更，需要单独验证。
- 不重命名按阶段命名的脚本和测试（`ai-stage1-*.mjs`、`inject-stage6-fault.ps1` 等）。这些名字与验收记录中的复验步骤一一对应。
- 不重命名专题目录名（`ai-stage1`、`stage-6b` 等）和证据文件名，不调整早期工作台归档的内部层级。
- 不修复盘点时已经存在的 11 条坏链（见 §3），只保证不新增。
- 不更新 PRD、项目目标等文档的正文内容。

### 2.3 不可接受的结果

- 任何验收结论、证据数据被改写或丢失，包括 PASS / FAILED / SKIPPED / WAIVED_BY_USER / NOT_RUN / NOT_REVERIFIED 的原意。
- 行尾变化导致镜像构建失败，或使验收记录中登记的文件摘要失配。
- 一次性大提交，无法分段评审或回滚。
- 整理之后仍然需要在多处重复维护导航。

## 3. 盘点结论

以下数字均在 2026-11-27 至 28 日于本分支实测。

| 事项 | 结果 |
| --- | --- |
| 已跟踪文件 | 1415：`poc4` 1131、`docs` 189、`poc2` 30、`.codex` 30、`poc1` 18，其余各 1–3 |
| 构建耦合 | 无 CI 配置；各 `pom.xml` 互不引用；`frontend` 与 `pi-worker` 各自独立的 pnpm 包 |
| 已跟踪但被忽略 | 33 个：`.codex/skills` 28、`.claude/settings.local.json`、`.firecrawl/*.json`、`demo-test/` 各 1，以及 2 份验收日志（被 `*.log` 规则命中） |
| 遗留目录被引用情况 | 指向 `frontend/`、`open_design/`、`xmind/`、`poc1/`、`poc2/`、`demo-test/` 的 Markdown 链接为 0；仅 2 份归档文档在正文里提到 `poc1`/`poc2` 路径 |
| `poc1/` 内的文档副本 | `Manao_PRD_V4-0.md`、`Claude-Advices.md` 均早于 `docs/` 下的同名文件，是旧版本 |
| Markdown 链接 | 177 份 Markdown、783 个相对链接。去掉将删除、取消跟踪和并入导航页的 6 份后是 171 份、745 个：指向文件 725、指向目录 9、现存坏链 11 |
| 现存坏链 | 11 条，分布在 6 份文件，指向 8 个不存在的附件。其中 7 个从未入库；`cloud-release-20261026.json` 于 2026-10-26 入库、2026-10-29 被提交 `4082430` 删除，可从历史找回 |
| 内容被登记的文件 | 38 个文件的当前内容被验收记录以摘要登记：36 个按 SHA-256，2 个按 Git blob ID。其中 23 个是证据附件，15 个是代码与夹具（两份模板 `uv.lock`、`playwright.project-deletion.config.ts`、`playwright.run-sharing.config.ts`、`DeleteProjectDialog.tsx`、`src/mocks/handlers.ts`、`tests/e2e/ai-tab-completion.spec.ts`、`tests/e2e/run-sharing.spec.ts`，以及 `tests/fixtures/ai-stage1`、`ai-stage2`、`ai-python` 下 7 个夹具） |
| 摘要的计算口径 | 36 个 SHA-256 的口径不统一：10 个按工作区字节和入库字节计算都吻合，19 个只按工作区的 CRLF 字节吻合，7 个只按入库的 LF 字节吻合 |
| 行尾 | `core.autocrlf=true`；`.gitattributes` 有 13 条以 `poc4/` 开头的 `eol=lf` 规则，覆盖 runner 入口脚本、模板资源和验收夹具；入库内容没有 CRLF 或混合行尾 |
| 代码对文档的引用 | 代码和配置里引用文档目录的只有 3 处：两处清单注释，以及 `tests/visual/ai-ui.spec.ts` 的截图目录（它运行时会把截图写进证据目录） |
| 编码 | 带 BOM 的已跟踪文件为 0 |
| 路径长度 | 最长相对路径 116 字符 |
| 协作状态 | GitHub 公开仓库；8 个 PR 全部已合并，0 个 open；协作者通过 fork 提交过 3 个 PR，其中 PR #5 在 `poc4/docs/` 下新增过 9 个文件；本地另有 16 个 worktree |

`poc4/` 内部：`frontend` 461、`backend` 412、`docs` 128、`pi-worker` 37、`deploy` 28、`workspace-agent` 26、`maven-runner` 17、`python-runner` 14、`node-runner` 6、`fixtures` 2。

对草案的一处更正：草案里说 `.superpowers/sdd/` 下 3 份任务报告“被多份验收记录引用”，不准确。验收记录引用的是同一前缀下未入库的本地目录，这 3 份已入库的报告本身没有被引用。

## 4. 决定

### 4.1 用户已决定

1. 认可五阶段草案：清理误入库文件 → 删除遗留目录 → 文档合并为一棵树 → 模块内整理 → 取消 `poc4/`。风险从低到高，每阶段一个 PR。
2. 取消 `poc4/` 目录，把其中的 `backend`、`deploy` 等提升为一级目录。
3. 遗留代码直接删除，不设归档目录。
4. 文档分现行、专题、归档三层；专题下设计、使用说明、验收放在一起；统一命名；用脚本校验全部相对链接；证据内容和结论不改，只搬位置。

### 4.2 我的取舍

以下是我在细化时做的选择，不是用户说过的话。审阅时可以逐条否决。

| # | 取舍 | 理由 |
| --- | --- | --- |
| A | 提升时九个目录保持原名、平铺到顶层 | 它们一起移动，相互之间的相对路径不变（见 §8.5） |
| B | 取消草案中的“Playwright 配置收进子目录” | 见 §5.4。2026-11-28 用户同意取消 |
| C | 专题目录用四个位置：`guide.md`、`specs/`、`plans/`、`evidence/` | 沿用现有的两个目录名，同一专题内设计与计划之间的 37 个互链不用改；证据目录整体迁入，目录内的相对链接也不受影响。比较见 §5.3 |
| D | 6A 作为专题 `stage-6a`，不进归档 | 进度页仍以 6A 记录作为现行结论的依据 |
| E | `docs/research/` 原地不动 | 两份评估跨多个 AI 专题，不属于任何单一专题 |
| F | `xmind/` 下的 PRD 大纲随遗留目录一并删除 | 它是 v3.0 大纲，已被 PRD v4.0 取代 |
| G | `Claude-Advices.md`、`Codex-Advices.md` 归档而不删除 | 它们是文档不是代码，用户的删除决定针对代码 |
| H | 两份 POC2 设计与计划留在归档 | 同上；归档说明里注明代码已删除及找回方式 |
| I | `what-we-have-done.md`、`development-guide.md` 不改名 | 已是小写连字符风格，且被广泛引用 |
| J | 删除前在 `master` 打并推送 tag `pre-reorg-2026-11` 作为找回入口 | 不占目录。2026-11-28 用户同意打并推送 |
| K | 新增极简 `.editorconfig`（只声明 `charset = utf-8`） | `AGENTS.md` 引用了它但文件不存在。不设行尾和去尾空格规则，避免编辑器改动证据文件 |
| L | 新增根 `README.md`（项目一句话说明、模块表、文档入口） | 公开仓库目前没有落地页 |
| M | 历史文档只改链接目标，正文里写的旧路径不改，另给一张路径对照表 | 见 §7 第 2 条 |
| N | 前端 README 的现有内容整体迁为验收记录，另写一份简短的新 README | 见 §8.4 |
| O | 迁移脚本和链接检查脚本不入库 | 属一次性工具；是否留作长期守卫另行约定 |
| P | 本文和实施计划先放在 `docs/superpowers/`，随阶段一的 PR 入库，阶段三时和其他设计一起迁入专题 | 阶段三之前专题目录还不存在 |
| Q | 向协作者确认在途分支的时间点定在阶段三之前，而不只是阶段五之前 | 阶段三就会搬走 `poc4/docs/` 和 `docs/superpowers/`；在旧路径下新增的文件合并时不冲突，会把旧目录带回来 |

## 5. 考虑过的做法

### 5.1 `poc4` 这个名字

| 做法 | 取舍 | 结论 |
| --- | --- | --- |
| 不动 | 零风险，但名不副实的问题保留 | 未选 |
| 只取消目录，运行时标识不动 | 改动可枚举，镜像内容不变，无需重新部署 | **用户选定** |
| 连包名、label、schema 一起改 | 约 400 个 Java 文件；清理脚本靠 label 选资源；需迁移线上资源和数据库 | 排除 |

### 5.2 提升后的布局

| 做法 | 取舍 | 结论 |
| --- | --- | --- |
| 九个目录原名平铺 | 顶层 10 个目录；模块间相对路径全部保持有效 | **采用** |
| 再分组（如 `runners/`、`services/`） | 顶层更少，但 `python-runner`、`node-runner` 的 Dockerfile 要从 `maven-runner` 复制文件，后端和 worker 的测试要读兄弟目录，分组会让这些路径全部失效 | 排除 |

### 5.3 文档怎么组织

| 做法 | 取舍 | 结论 |
| --- | --- | --- |
| 只把两棵树并成一棵，仍按类型分（设计、计划、说明、证据各一个目录） | 移动最少，但一个专题仍散在四处，导航表每行仍要列四五个链接 | 未选 |
| 按专题分，专题内再分类型 | 一个专题一个目录，导航表每个专题一行；需要给 48 份设计与计划逐一归属专题 | **用户在草案中认可** |
| 新设计先写进 `docs/superpowers/`，完成后再归档到专题 | 沿用工具默认位置，但引入一项需要持续执行的归档工作，现状正是这样乱起来的 | 排除；新设计直接写进专题目录 |

专题内部设计与计划怎么放，也比较了三种。数字是按 §6 的对照用脚本模拟出来的，阶段三需要改写的链接数和文件数：

| 做法 | 链接 / 文件 | 结论 |
| --- | --- | --- |
| 合并为一个 `design/` | 522 / 102 | 未选：同专题的设计与计划互链全部要改 |
| `design/specs/` + `design/plans/` | 540 / 97 | 未选：多一层目录，向外的链接都要多写一级 |
| 专题下直接 `specs/` + `plans/` | 485 / 96 | **采用** |

采用的做法下，原来在 `specs/` 的文件进 `specs/`，原来在 `plans/` 的进 `plans/`，不需要逐份判断类型。

### 5.4 Playwright 配置是否收进子目录

草案里有这一项，目的是减少 `frontend` 根目录的文件（44 个，其中 Playwright 配置 22 个）。细查后建议取消：

- 有两份配置的内容被验收记录登记，目前都吻合：`playwright.project-deletion.config.ts`（SHA-256，6A 验收记录）和 `playwright.run-sharing.config.ts`（Git blob ID，运行结果分享验收）。移动配置必须改它内部的相对路径，一改就失配。
- Playwright 以配置文件所在目录解析 `testDir`、`globalSetup` 和 `webServer` 的工作目录（已查官方文档与源码确认）。带专题名的配置移动后都要改内容，另有 3 份 tsconfig 和 12 条 `package.json` 脚本要跟着改。
- 多数套件依赖云环境或真实模型，本地只能核对“能发现同样的测试”，不能真正运行。
- 验收记录里大量出现 `--config playwright.<名>.config.ts` 形式的原始命令。

收益是外观上的，代价落在证据的可核对性上。**2026-11-28 用户同意取消这一项**，阶段四不再移动这些配置。

### 5.5 遗留代码

| 做法 | 取舍 | 结论 |
| --- | --- | --- |
| 移入 `archive/` 目录 | 仓库里仍然可见，但顶层多一个目录，搜索结果里继续出现旧代码 | 未选 |
| 直接删除 | 靠 Git 历史找回 | **用户选定** |

## 6. 目标结构

### 6.1 顶层

```text
AGENTS.md  CONTEXT.md  README.md(新)  .editorconfig(新)  .gitattributes  .gitignore
backend/          Spring Boot 后端
frontend/         工作台前端
pi-worker/        AI worker
workspace-agent/  工作区代理
maven-runner/  python-runner/  node-runner/   三个运行镜像
deploy/           部署清单与发布手册
fixtures/         后端与 worker 共用的测试夹具
docs/             全部文档
.codex/  .grok/  .zcode/  .codegraph/   工具配置，保持现状
```

### 6.2 `docs/`

```text
docs/
  README.md               按问题导航 + 专题索引（合并原 poc4/docs/README.md 的专题表）
  what-we-have-done.md    项目进度（不改名）
  development-guide.md    协作与验证指南（不改名）
  project-goal.md         ← Manao-Projects-goal.md
  product/
    prd-v4.0.md           ← Manao_PRD_V4-0.md
    prd-v4.0-diagrams.md  ← Manao_PRD_V4-0-diagrams.md
  research/               不动
  topics/<专题>/          见 6.3
  archive/
    README.md             新：归档范围、遗留代码的删除说明与找回入口
    early-workbench/      ← docs/old_docs/poc4/（128 个文件，内部层级和文件名不变）
    poc2/                 ← 2 份 POC2 设计与计划
    poc-advice/           ← Claude-Advices.md、Codex-Advices.md
    sdd-reports/          ← .superpowers/sdd/（3 份，保留原子目录名）
```

`docs/superpowers/` 和 `docs/old_docs/` 清空后不再保留。

### 6.3 专题目录

```text
docs/topics/<专题>/
  guide.md     使用与配置（有才建）
  specs/       设计与审查；原 specs/ 下的文件，文件名不变
  plans/       实施计划、修复计划、交接；原 plans/ 下的文件，文件名不变
  evidence/    验收记录与附件；原 poc4/docs/evidence/<专题>/ 整体迁入，文件名不变
```

- 四个位置是常见情况的约定，没有内容的不建。个别不属于这四类的文档可以放在专题根目录，用小写连字符命名。
- 不为每个专题新建 README。专题的入口由 `docs/README.md` 的专题索引给出，每个专题一行，列出使用说明、设计与计划、验收入口、发布手册。
- 并非每个专题都有 `acceptance.md`（`ai-ui`、`assistant-studio`、`frontend-integration`、`node-runtime` 用的是按日期命名的记录），所以专题索引要写明具体入口文件，不能假设统一文件名。
- 今后的新设计写入 `docs/topics/<专题>/specs/`，新计划写入 `docs/topics/<专题>/plans/`，在 `AGENTS.md` 的“文档维护”里加一句说明。

### 6.4 归属对照

证据目录按原专题名一对一迁移（21 个专题、123 个文件）。设计与计划各自进入所属专题的 `specs/` 或 `plans/`，以它原来所在的目录为准。下面列出各专题收入哪些文件。标“我的判断”的是文件名看不出归属、我读了开头后定的。

| 专题 | `guide.md` 来自 | `specs/` 与 `plans/` 收入 | 发布手册 |
| --- | --- | --- | --- |
| `ai-stage1` | — | pi-stage1 设计、计划、交接；`2026-10-15-ai-revision-availability-fix-plan.md`（我的判断） | `deploy/ai-stage1` |
| `ai-stage2` | — | pi-stage2 设计、计划、交接；`2026-10-17-run-recovery-contract-fix.md`（我的判断） | `deploy/ai-stage2` |
| `ai-stage3` | — | — | — |
| `ai-stage4` | — | pi-stage4-control-recovery 设计、计划、交接 | `deploy/ai-terminal-settlement`（阶段四增量发布一节） |
| `ai-context` | — | ai-conversation-context 设计、计划；`2026-10-19-ai-tool-result-display-fix.md`（我的判断） | `deploy/ai-context` |
| `ai-output` | — | ai-streaming-reasoning-markdown 设计、计划 | `deploy/ai-context` §5 |
| `ai-ui` | — | `2026-10-20-ai-thinkrail-style-implementation-plan.md` | `deploy/ai-context` §5.3 |
| `ai-terminal-settlement` | — | 设计、计划、交接 | `deploy/ai-terminal-settlement` |
| `ai-project-access`、`ai-task-budget`、`frontend-integration` | — | — | — |
| `ai-image-input` | — | `2026-11-02-ai-image-input-implementation-plan.md` | — |
| `ai-python-environment` | — | 设计、计划、cloud-followup 计划、final-verification 计划 | `deploy/ai-python-environment` |
| `ai-tab-completion` | `poc4/docs/ai-tab-completion.md` | 设计、计划 | — |
| `assistant-studio` | `poc4/docs/assistant-studio.md` | — | — |
| `node-runtime` | `poc4/docs/node-runtime.md` | — | — |
| `run-result-sharing` | `poc4/docs/run-result-sharing.md` | 设计、计划 | — |
| `multi-account` | — | 设计、计划 | `deploy/multi-account` |
| `java-runtime` | — | java-project-runtime 设计、module-review、计划；java-maven-cache 计划 | `deploy/6b` §10 |
| `python-runtime` | — | 设计、交接、计划、review-fix 计划、workbench-and-log-repair 指引、dependency-mirror-batch-import 计划 | `deploy/6b` §11 |
| `stage-6b` | — | `2026-09-18-stage6b-cloud-workbench-implementation-plan.md`；专题根目录另放 `infrastructure.md` ← `Stage6-Infrastructure-Status.md` | `deploy/6b` |
| `stage-6a`（新） | — | stage6-reliable-project-cleanup 设计与计划、poc4-mvp-loop 设计与 mvp-core-loop 计划；专题根目录另放 `evolution-timeline.md` ← `Stage6A-Evolution-Timeline.md`；`evidence/current-facts.md` ← `Stage6A-Current-Facts.md` | — |
| `codebase-organization`（新） | — | 本文及后续计划 | — |

核对用的合计：`docs/superpowers/` 下 31 份全部进入专题；`docs/old_docs/superpowers/` 下 17 份中 15 份进入专题、2 份 POC2 文档进归档。按上表模拟全部 1415 个路径的结果：新路径 1331 个，无重名、无未归属，最长 126 字符。

6A 的材料会分在两处：结论、演变记录和 4 份设计与计划在 `topics/stage-6a/`；阶段 6 的原始证据仍在 `archive/early-workbench/evidence/stage-6/`，由 `current-facts.md` 链接过去。这是为了不拆动早期工作台归档的内部层级。归入 `stage-6a/` 的 4 份设计与计划开头都带有“历史来源，已被现行记录取代”的说明，迁移后保留。

`poc4/docs/README.md` 有三块内容，分别并入：专题表 → `docs/README.md` 的专题索引；早期工作台归档说明 → `docs/archive/README.md`；“新测试产物”一段 → 前端 README（现有 README 第 39 行已有同样的说明，阶段四写新 README 时保留这一条）。并入后删除该文件，3 个指向它的链接改指 `docs/README.md`。

## 7. 必须守住的约束

1. **文件内容不丢。** 每个阶段前后比较全部已跟踪文件的内容哈希：除该阶段明确列出的删除和改写外，原有的每一份内容都必须仍然存在于某个路径。非 Markdown 文件的移动必须是 100% 相同的重命名。
2. **证据只改链接目标。** 被移动的 Markdown 中，只允许改动 `](...)` 里的相对路径，而且只在移动使它失效时才改。把链接目标遮掉后，移动前后的文件必须逐字节相同。正文里以文字形式写出的旧路径（反引号里的路径、记录下来的历史命令）不改，由 `docs/README.md` 里的一张路径对照表说明新旧对应关系。JSON、日志、图片等附件一个字节都不动。现存的 11 条坏链按同一张对照表改写，让它们仍然指向同一个缺失附件在新树里的位置。
3. **§3 所列 38 个内容被登记的文件，一个字节都不能变。** 现有方案满足这一点：23 个附件原样迁移，其中唯一的 Markdown 没有相对链接；15 个代码与夹具文件只随目录移动，不在任何阶段的修改清单里。验证时两种口径都要算（工作区字节和入库字节），每个文件吻合的口径在整理前后必须相同。
4. **现行说明要更新。** 读者会照着执行的内容——模块 README、`guide.md`、发布手册里的构建与部署命令、脚本里的用法注释——其中以文字写出的路径，随它所指的东西移动而更新：阶段三更新文档路径，阶段五更新 `poc4/<模块>` 路径。发布手册里记录某次发布实际执行情况的段落属于历史记录，按第 2 条处理。拿不准时不改，交给路径对照表。
5. **行尾规则与目录移动同一个提交，而且只改前缀。** `.gitattributes` 的 13 条规则必须和 `poc4/` 的移动在同一个提交里改掉前缀。否则在 `core.autocrlf=true` 的机器上检出时，runner 入口脚本和验收夹具会变成 CRLF，后果是镜像构建以 127 退出，以及夹具摘要与验收记录不符。反过来也不能新增行尾规则：有 19 个文件登记的摘要是按 CRLF 检出的字节算的（18 个证据附件，加上 `frontend/src/mocks/handlers.ts`），给文档目录或 `frontend/src` 加上 `eol=lf` 会让它们无法复现。
6. **移动用 `git mv`，一个提交只做移动。** 路径改写放在紧随其后的另一个提交。这样重命名能被精确识别，`git log --follow` 和 `git blame` 可用。PR 以合并提交方式合入，不 squash。
7. **两份被忽略规则命中的验收日志不能掉。** `live-ui-resume4-run.log` 和 `lifecycle.log` 被 `*.log` 规则命中却是有效证据。如果用“移动文件再 `git add -A`”的方式迁移，它们会被静默漏掉。先在 `.gitignore` 加例外规则，再移动。
8. **链接改写的范围。** 覆盖仓库内全部 Markdown，包括代码目录里的（例如 `frontend/src/features/auth/Registration.md`）。不得进入 `backend/src/main/resources/workspace-template-*`、`frontend/tests/fixtures/` 和 `.codex/skills/`。
9. **编码与路径。** 生成和改写的文件保持 UTF-8 无 BOM，保留原有行尾（`maven-runner`、`pi-worker`、`python-runner` 三份 README 在工作区是 LF，其余 Markdown 是 CRLF）。整理后最长相对路径不超过 130 字符（按 §6.2 的命名，最长为 126）。
10. **不触碰线上。** 不部署、不迁移、不连接运行库；测试只用一次性 schema，不重置 `manao_poc4` / `manao_poc4_6b`。
11. **合并由用户决定。** 每个 PR 的合并、tag 的推送都等用户确认。
12. **旧路径不回流。** 每个阶段合入后，该阶段清空的旧路径下不应再有已跟踪文件。之后的合并如果带回了旧路径下的文件，按 §6 的对照补迁，不保留两套位置。

## 8. 分阶段实施

每个阶段一个 PR，从当时最新的 `master` 开分支。各阶段合入时在进度页“最近一次整合与清理”下追加一条简短记录。本文和实施计划随阶段一的 PR 入库。阶段三、四、五各自合入之前，都要确认没有在途分支还在旧路径下新增或修改文件（§10 第 3 项）。

### 8.1 阶段一：清理误入库文件

- 取消跟踪 31 个文件：`.claude/settings.local.json`、`.codex/skills/**`（28）、`.firecrawl/search-us-president-china.json`、`demo-test/k8s/nginx-probe-exec.yaml`。只从索引移除，本地文件保留。
- `.gitignore`：补上 `/.claude/settings.local.json`（目前只有用户的全局忽略规则在管它）；为 `docs/` 和 `poc4/docs/` 下的 `*.log` 加例外规则。
- 新增 `.editorconfig`。
- 验证：`git ls-files -ci --exclude-standard` 输出为空；取消跟踪的文件在本 worktree 仍在；§7 第 1 条的内容比对通过。
- 副作用：其他 checkout 拉取这个提交时，这 31 个文件会从工作区被删除（本地有未提交改动时 Git 会拒绝并报错）。主 checkout 更新前要先备份，更新后还原。还原后它们处于被忽略状态，不会再被跟踪。

### 8.2 阶段二：删除遗留目录

- 删除 `frontend/`（2）、`open_design/`（1）、`xmind/`（1）、`poc1/`（18）、`poc2/`（30），共 52 个文件。
- 必须排在阶段五之前：顶层的 `frontend/` 不删，`poc4/frontend` 就无法提升到同名位置。
- 验证：全仓库没有指向这些目录的链接（盘点时已为 0）；链接检查结果与基线相同；内容比对显示恰好少了这 52 个路径。

### 8.3 阶段三：文档合并为一棵树

按 §6.2 至 §6.4 移动，分两个提交：先纯移动，再改写。

改写提交包含：

- 全仓库 Markdown 的链接目标改写。按模拟要改 485 个链接、96 份文件；另外 75 份不用改，其中包括 C1 涉及的那份计划（§10 第 6 项）和摘要被登记的那份 Markdown。现存 11 条坏链里有 3 条的链接文本会随之变化。
- `docs/README.md`：更新“常用入口”的链接；用专题索引替换“专题资料”各段；更新“文档职责与维护”表；加入路径对照表。该页有 3 个链接指向会被拆散的目录（`superpowers/plans/`、`old_docs/superpowers/plans/`、`old_docs/superpowers/specs/`），脚本无法改指，随这次改写手工处理。全仓库指向被拆散目录的链接只有这 3 个。
- `docs/what-we-have-done.md` 第 49 行以文字提到导航页的“基础云环境与历史阶段”一节，随导航页的调整改写这句指引。全仓库以文字引用导航页章节名的只有这一处。
- 新增 `docs/archive/README.md`。
- `AGENTS.md`“文档维护”加一句新设计与计划的落位。
- 现行说明里以文字写出的文档路径（§7 第 4 条）。
- `.gitignore`：加 `/.superpowers/`，使它与文档里“不入库”的说法一致；日志例外规则的路径跟随调整。
- 一处测试代码：`poc4/frontend/tests/visual/ai-ui.spec.ts:5` 的截图目录改为 `docs/topics/ai-ui/evidence/screenshots`（此时相对于前端目录要向上两级）。
- 两处清单注释里的证据路径（`poc4/deploy/6b/configmap.yaml:11`、`poc4/deploy/ai-stage1/development-network-policy.yaml:26`）。

验证：

- 链接检查：坏链集合与基线相同（11 条，源文件按新路径对应），没有新增。
- §7 第 1、2、3、9 条逐项核对。
- `docs/superpowers/`、`docs/old_docs/`、`poc4/docs/`、`.superpowers/` 下没有已跟踪文件。
- `ai-ui.spec.ts` 只核对新路径存在，不运行该套件：它运行时会重写证据目录里的截图。

### 8.4 阶段四：前端 README

- 现有 `poc4/frontend/README.md` 标题仍是 “EnsoAI Stage 5 Active Job Terminal”，199 行，是按阶段累加的记录，并且被进度页当作“Cloud IDE 与 AI 展示”的证据入口。把它整体用 `git mv` 迁到 `docs/topics/ai-ui/evidence/frontend-change-record.md`，正文不改，只改链接目标。
- 另写一份简短的新 README：模块是什么、前置条件、常用命令、环境文件、测试套件分类、测试产物输出位置、文档入口。只写能从仓库核实的事实（`package.json` 脚本、目录、环境文件示例），不复制验收结论。旧记录里拿不准是否仍然准确的说明不抄，改为链接到旧记录。
- 改指原来指向这份 README 的链接：把它当证据引用的（进度页、验收记录）改指迁移后的记录；把它当启动说明引用的改指新 README。按模拟共 10 个链接、5 份文件。
- 草案中的 Playwright 配置移动，按 §5.4 建议取消。spike 和按阶段命名的脚本保持原样（§2.2）。
- 验证：迁移后的记录遮掉链接目标后与原文件逐字节相同；链接检查无新增。

### 8.5 阶段五：取消 `poc4/`

把 `poc4/` 下九个目录（盘点时 1003 个文件）移到仓库根。分两个提交。

**提交一：纯移动，加上 `.gitattributes`（13 条）与 `.gitignore`（2 条）的前缀修改。**

**提交二：路径修正。** 盘点时已全仓库搜索，需要修改的位置如下（路径按提升后的写法，行号是盘点时的行号）：

| 位置 | 修改 |
| --- | --- |
| `python-runner/Dockerfile` | 构建上下文是仓库根，16 行含 `poc4/`（其中 12 行 `COPY`） |
| `node-runner/Dockerfile` | 同上，10 行 `COPY` |
| `frontend/tests/fixtures/ai-terminal-settlement/setup.ts:7,24,37,42` | 仓库根由向上 5 级改为 4 级；拼接的 `poc4/backend/...`、`poc4/pi-worker` 去掉前缀 |
| `node-runner/runner.test.mjs:12,17` | 仓库根由 `../../` 改为 `../`；`poc4/backend/...` 去掉前缀 |
| `frontend/tests/e2e/ai-terminal-settlement.spec.ts:29` | 默认证据目录由向上 4 级改为 3 级 |
| `frontend/tests/visual/ai-ui.spec.ts:5` | 截图目录改为向上 1 级（阶段三改过一次） |
| `deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java:241` | `Path.of("poc4/deploy/...")` 去掉前缀 |
| 脚本与清单里的用法注释和提示文字，约 30 行 | `bash poc4/...`、`powershell -File poc4/...`、`# Build context: poc4/backend` 等 |
| 现行说明：发布手册 9 份 Markdown 约 78 行，模块 README 与使用说明 6 份约 31 行 | 按 §7 第 4 条逐行判断，属于历史记录的不改 |
| Markdown 链接：按模拟 228 个、36 份文件，其中 35 份在阶段三已改过一次 | 脚本改写 |
| 新增根 `README.md`；`docs/README.md` 的路径对照表补上 `poc4/<模块>/` → `<模块>/` | — |

上表没有列到 §3 所说 15 个内容被登记的代码与夹具文件，它们都不需要改。

**不需要改的**（九个目录一起移动，相互位置不变）：

- 后端测试读取 `../fixtures/...`（10 处）和 `../workspace-agent/target/classes`。
- `pi-worker` 测试读取 `../../fixtures/...`。
- 前端脚本与测试读取 `../../deploy/...`、`../../backend/...`、`../../../backend/target/...`。
- `python-runner/tests/dependency-editor.sh` 读取 `../../backend/...`。
- 用 `$PSScriptRoot` 逐级定位的 PowerShell 脚本。
- 以模块目录为构建上下文的五个 Dockerfile（`backend`、`frontend`、`maven-runner`、`pi-worker`、`workspace-agent`）。

验证：

- 提交一中九个目录的文件全部是 100% 重命名；`poc4/` 下没有已跟踪文件。
- 在另一个 checkout 检出后，`git ls-files --eol` 显示 `eol=lf` 规则覆盖的文件工作区行尾均为 LF，其余文件的行尾与移动前相同。
- 全仓库搜索目录形式的 `poc4/`：剩余的只有历史文档正文、JSON 证据和路径对照表。Java 包路径 `com/manao/poc4` 和 label `manao.poc4/` 不算。
- 后端与 `workspace-agent` 能编译；读取 `../fixtures` 的测试类通过。
- 前端：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm typecheck:stage6`、`pnpm test`、`pnpm build`、`pnpm test:boundary`、`pnpm test:ai-stage1:scripts` 通过；运行 `scripts/sync-node-template-fixtures.mjs --check` 通过。
- `pi-worker` 测试通过；`node --test node-runner/runner.test.mjs` 通过。
- 七个镜像按新的构建上下文能构建成功。
- 链接检查无新增。

前置条件：

- 阶段二、三已合入。否则顶层 `frontend/` 和 `docs/` 重名。
- 协作者没有基于旧布局、尚未合入的分支，或者已约好在此之后变基。这一步移动 1003 个文件，任何在途的代码分支都会全面冲突。

## 9. 验证口径

- 沿用项目的结论用语。每个 PR 的说明里逐项写明实际运行了什么、结果是什么；没运行的写 NOT_RUN 并说明原因，不写成通过。
- 本次的验证全部在本地：内容比对、链接检查、类型检查、单元测试、镜像构建。不包含云端部署、真实模型、真实浏览器验收。
- 依赖云环境或真实模型的 Playwright 套件不运行，记为 NOT_RUN。本次没有改变它们的测试代码逻辑，只可能改到路径。
- 后端 135 个测试类中约 54 个需要本机 MySQL（通过 `MANAO_DB_URL`、`MANAO_DB_USERNAME`、`MANAO_DB_PASSWORD` 指定，测试自行创建并删除一次性 schema）。环境可用就运行完整套件；不可用记为 NOT_RUN，并至少运行不依赖数据库的那部分。
- 镜像构建需要本机 Docker；`maven-runner` 和 `python-runner` 还需要先导出模板。不具备时记为 NOT_RUN。
- 链接检查的通过标准是“坏链集合与基线相同”，不是“零坏链”。

## 10. 需要用户确认或亲自处理

**2026-11-28 已确认：** 第 1 项取消“Playwright 配置收进子目录”；第 2 项打并推送 tag `pre-reorg-2026-11`；第 3 项当前没有其他在途开发分支，先在本工作树实施阶段一和阶段二，其余阶段另行安排。

1. ~~是否取消“Playwright 配置收进子目录”~~（§5.4）。**已确认取消。**
2. ~~是否打并推送 tag `pre-reorg-2026-11`~~（§4.2 J）。**已确认打并推送。**
3. ~~阶段三之前与协作者确认没有在途分支~~。**2026-11-28 已确认为无。** 阶段五移动 1003 个文件前如需再确认一次，届时再问。
4. **阶段一合入后，主 checkout 更新前备份本地文件**（§8.1 副作用）。
5. **已删除的验收附件** `cloud-release-20261026.json` 是否从历史恢复。默认不动；它有两处引用，目前是坏链。
6. **C1 保持原状。** 该结论涉及三个文件，本次的处理是：
   - `.claude/settings.local.json`：按已认可的草案取消跟踪。这只影响之后的提交，不改历史。
   - `.zcode/config.json`：不动。
   - `2026-09-26-python-runtime-review-fix-plan.md`：随 `python-runtime` 专题移动，内容一个字节不改。它只有一个相对链接，在 §6.3 的布局下保持有效。

   整个整理过程不会产生含这些凭据的新版本文件。补充一个事实供你判断：仓库目前是公开的，这三个文件在 `origin/master` 上可见。取消跟踪和移动都不会让其中的凭据失效，是否轮换由你决定。
7. **阶段五之后**需要在 IDEA 里重新导入两个 Maven 模块，CodeGraph 索引会重建。两者都是本地操作。

## 11. 留给实施者

- 迁移脚本和链接检查脚本的写法，移动清单用什么格式。
- 每个阶段的分支名、提交拆分的细节、PR 说明的措辞。
- `docs/README.md` 专题索引的列与排序，`docs/archive/README.md` 与根 `README.md` 的具体文字（事实以仓库为准）。
- 发布手册里哪些行是“现行说明”、哪些是“历史记录”的逐行判断（规则见 §7 第 4 条）。
- 后端测试具体运行哪些类，取决于本机测试库是否可用。

## 12. 发现但不处理

- `.codex/config.toml` 和 `.zcode/config.json` 里写了本机绝对路径，只在这台机器的主 checkout 有效。
- `pi-worker/README.md` 的标题仍是 “Manao stage-one Pi worker”。
- `backend`、`workspace-agent`、`node-runner`、`deploy`、`fixtures` 没有 README；根 README 的模块表会各给一行说明，不另建文件。
- 本地有 3 个分支显示为未合入 `master`（`codex/ai-integration`、`codex/fix-ai-terminal-settlement`、`codex/pi-stage4-control-recovery`）。按进度页记录，它们的内容已通过单父提交同步，本次不处理。
- 按 SHA-256 登记的 36 个文件口径不统一（§3），其中 19 个只在 `core.autocrlf=true` 的检出下能复现。本次保持现状，不统一口径，也不补注。
