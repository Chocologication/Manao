# 代码库整理：阶段五（取消 `poc4/`）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `poc4/` 下全部 9 个一级模块目录（1003 个已跟踪文件）无损提升到仓库根目录，同步修正 `.gitattributes` / `.gitignore`、Dockerfile、代码/测试路径、脚本注释、现行说明与全仓库 Markdown 相对链接，并新增根 `README.md` 与更新 `docs/README.md` 路径对照表，形成一个可独立评审、验证、回滚的 PR。

**Architecture:** 严格遵循设计文档 §7 第 5、6 条与 §8.5 的「两提交」拆分：
- **提交一（纯移动 + 行尾/忽略前缀同步，记为 `$Move5`）**：使用 `git mv` 将 `poc4/` 下 9 个目录（`backend`、`deploy`、`fixtures`、`frontend`、`maven-runner`、`node-runner`、`pi-worker`、`python-runner`、`workspace-agent`）移到仓库根，并在**同一个提交**内去掉 `.gitattributes` 中 13 条 `eol=lf` 规则的 `poc4/` 前缀与 `.gitignore` 中 2 条规则的 `/poc4/` 前缀（不新增、不删减规则），确保 1003 个文件 100% 重命名识别且新检出工作区行尾不漂移。
- **提交二（路径修正、链接改写与根 README，记为 `$Fix5`）**：
  1. 修正 7 份代码/Dockerfile/测试文件中的硬编码 `poc4/` 与向上层级路径，以及 19 份脚本/清单/配置中的用法注释与提示文字（不动运行时标识 `com.manao.poc4`、`manao.poc4/*`、`manao-poc4`）。
  2. 用仓库外一次性脚本 `stage5-rewrite-links.mjs` 在内存中全量预校验后改写 37 份 Markdown 文件内的 247 条相对链接（246 条有效链接 + `deploy/ai-terminal-settlement/README.md:3` 的 1 条基线坏链），保持 28 份仅改链接的 Markdown（26 份 `docs/` 历史/验收文档 + `frontend/src/features/auth/Registration.md` + `pi-worker/README.md`）遮罩相对 URL 后逐字节不变且每条链接解析目标与 `#fragment`/`?query` 精确映射。
  3. 按 §7 第 4 条逐行更新 9 份发布手册与 8 份模块 README/专题使用说明中的现行命令路径（保留历史发布记录表与锁定摘要记录）。
  4. 新增根 `README.md` 并更新 `docs/README.md` 表格、阶段五计划索引与历史路径对照表。

**Tech Stack:** Git（`git mv`、`git ls-tree`、`git cat-file`、`git ls-files --eol`、`git diff --summary -M`、`git worktree`）、Node.js（仓库外一次性脚本 `stage5-common.mjs`、`stage5-snapshot.mjs`、`stage5-rewrite-links.mjs`、`verify-stage5.mjs`，不入库）、`lychee`（离线相对链接与锚点检查）、`pnpm` / `vitest` / `node --test` / `javac` / `mvn` / `docker`（按本机可用条件运行，不可用项按 §9 记为 `NOT_RUN`）。

**Spec:** `docs/topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md`（本次实施 §8.5，遵循 §2.2、§4.2 A/L/O、§5.1、§5.2、§6.1、§7、§8、§9、§10、§12）

## Global Constraints

- **前置条件与分支基线（§8.5、§10 第 3 项）**：阶段一至四（PR #9–#13）已全部合入 `master`，当前工作树分支 `Chocologication/cancel_poc4`（基于 `4d9bd5b`）下 `poc4/` 含 1003 个已跟踪文件，顶层与 9 个目录零重名冲突。开始移动前确保工作区干净、先提交本计划文件并记录起始提交 SHA 为 `$Base5`；PR 合入前需再次确认无协作者在途分支基于旧 `poc4/` 布局。
- **两提交与行尾原子性（§7 第 5、6 条）**：提交一（`$Move5`）只包含 9 个目录的 `git mv` 与 `.gitattributes`（13 条）、`.gitignore`（2 条）的前缀修改，禁止混入任何业务文件改写或根 `README.md`；不得新增或删减 `eol=lf` 规则。提交二（`$Fix5`）为单父线性提交且唯一父提交为 `$Move5`。PR 以 merge commit 方式合入，不 squash。
- **运行时标识零改动（§2.2）**：严禁修改 Java 包名 `com.manao.poc4`、`Poc4BackendApplication`、artifact `manao-poc4-backend`、K8s label `manao.poc4/*`、`app.kubernetes.io/managed-by=manao-poc4-backend`、StorageClass `manao-poc4-delete`、schema `manao_poc4` / `manao_poc4_6b`、镜像 tag 与 `HealthEndpointTest.java:125` 中的 `jdbc:mysql://manao-poc4/pvc`。
- **受保护文件字节不变（§7 第 1、3 条）**：38 个被验收记录登记摘要的文件（23 份证据附件 + 15 份代码与夹具，后者随目录移出 `poc4/`）及 C1 计划文件（`docs/topics/python-runtime/plans/2026-09-26-python-runtime-review-fix-plan.md`）合计 39 份文件，必须三口径（工作区原始字节 SHA-256、LF 归一化 SHA-256、Git blob SHA-256）与行尾 100% 不变。
- **证据与历史文档只改链接目标（§7 第 2 条）**：历史文档、设计与计划、验收记录中只允许改写 `](...)` 相对 URL，遮罩相对 URL 后工作区与 Git blob 双口径必须与 `$Base5` 逐字节一致；正文反引号旧路径与历史命令不改。11 条基线坏链中，`deploy/ai-terminal-settlement/README.md:3` 随文件上移一级同步改写 `../../../docs/...` → `../../docs/...`，使其仍指向同一缺失附件 `docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json`。
- **编码、行尾与路径（§7 第 8、9 条）**：所有新建与改写文件使用 UTF-8 无 BOM，保留原文件行尾（`maven-runner/README.md`、`pi-worker/README.md`、`python-runner/README.md`、`python-runner/Dockerfile`、`node-runner/Dockerfile`、`node-runner/runner.test.mjs` 等 `eol=lf` 覆盖文件工作区为 LF；其余 Markdown 与源码工作区保持原 CRLF、索引为 LF）。链接扫描排除 `.codex/skills/`、`backend/src/main/resources/workspace-template-*`、`frontend/tests/fixtures/`。整理后最长相对路径不超过 130 字符（实测 126 字符）。
- **不触碰线上与诚实验证口径（§7 第 10 条、§9）**：不部署、不迁移数据库、不调用真实模型、不运行 `frontend/tests/visual/ai-ui.spec.ts`（会覆写证据截图）。本机缺失依赖（如 `mvn`、MySQL、Docker daemon）或需云环境的测试必须如实记为 `NOT_RUN` 并说明原因，不得谎报通过。
- **合并与本地后续（§7 第 11 条、§8、§10 第 7 项）**：PR 合入由用户决定；合入后再按 §8 在 `docs/what-we-have-done.md`「最近一次整合与清理」下追加阶段五记录；合入后提醒用户在 IDEA 重新导入 `backend/pom.xml` 与 `workspace-agent/pom.xml` 并重建 CodeGraph 索引。

## Review Focus

- **提交一若漏改 `.gitattributes` 前缀或误增 `eol=lf` 规则，会导致全新检出行尾破坏**：`core.autocrlf=true` 下，13 条规则若未与 `git mv` 同提交去前缀，runner 入口脚本与夹具会在新检出时变成 CRLF（Docker 构建 127 退出、夹具摘要失配）；若误对 `docs/` 或 `frontend/src` 新增 `eol=lf`，19 份按 CRLF 登记 SHA-256 的文件会失配。→ Task 2 在提交一同提交改写 13 条规则，Task 5 Step 3 使用独立临时 `git worktree` 全新检出并核验 `git ls-files --eol` 与 39 份受保护文件三口径哈希。
- **基线坏链 `deploy/ai-terminal-settlement/README.md:3` 随文件上移一级后若漏改，会变成指向仓库外的坏路径**：该文件从 `poc4/deploy/ai-terminal-settlement/README.md` 移到 `deploy/ai-terminal-settlement/README.md`，其 `../../../docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json` 必须同步改为 `../../docs/...`，才能保持解析目标与基线一致。→ Task 4 Step 1 的 `stage5-rewrite-links.mjs` 按映射表统一重算全部相对链接（含基线坏链），Task 5 Step 2 校验 11 条坏链集合与基线精确对应。
- **反斜杠路径与向上层级数遗漏**：`maven-runner/README.md:24-25` 使用 Windows 反斜杠 `<abs>\poc4\backend\target\...`，仅搜 `poc4/` 会漏改；`frontend/tests/fixtures/ai-terminal-settlement/setup.ts:7`、`frontend/tests/e2e/ai-terminal-settlement.spec.ts:29`、`frontend/tests/visual/ai-ui.spec.ts:5`、`node-runner/runner.test.mjs:12` 使用 `../` 层级定位仓库根，仅搜 `poc4/` 同样会漏改。→ Task 3 Step 1 显式列出全部 4 处层级修改，Task 4 Step 2 显式覆盖反斜杠行，Task 5 Step 2 同时扫描 `poc4/` 与 `poc4\`。
- **误改运行时标识或历史发布记录表**：`HealthEndpointTest.java:125`（`jdbc:mysql://manao-poc4/pvc`）、`start-local-cluster.ps1:44`（`com\.manao\.poc4\.Poc4BackendApplication`）、`deploy/multi-account/README.md`（`manao.poc4/*`）、`deploy/6b/README.md:672-676`、`deploy/ai-context/README.md:114,166`、`deploy/ai-python-environment/README.md:11-15`、`python-runner/README.md:20`（历史发布与 lock 摘要记录）以及 `frontend/README.md:77`（历史说明）均不可误改。→ Task 3 / Task 4 逐行明确保留清单，Task 5 Step 2 在校验脚本中显式断言上述保留项未变动。
- **`git mv` 后残留未跟踪/被忽略的空 `poc4/` 目录或未清理本地构建产物**：移动后若 `poc4/` 下残留被忽略的本地文件（如 `node_modules`、`target`）或空目录，易导致混淆或 `verify-stage5.mjs` 误判。→ Task 1 Step 1 先核对 `git status --ignored --short poc4`，Task 2 Step 1 移动后清理空 `poc4/` 目录并校验 `git ls-files poc4` 为空。

---

### Task 1: 基线核对与仓库外快照/校验脚本准备

**Files:**
- Create（仓库外临时目录，不入库）:
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-common.mjs`（公共常量与工具：`POC4_MODULES`、`PROTECTED_39`、`EXPECTED_BROKEN_AFTER`、`FORBIDDEN_PREFIXES`、`mapPath`、`detectEol`、`findRelativeUrlSpans`、`findReferenceLinkUrls`、`findAllRelativeUrls`、`maskUrlSpans`）
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-snapshot.mjs`（移动前采集 `$Base5` 全量已跟踪文件的 Git blob SHA-1、三口径 SHA-256、行尾及 Markdown 双口径遮罩 URL 快照，输出 `baseline-snapshot.json`）
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs`（支持 `move-staged`、`move`、`final-staged`、`final` 四模式的只读校验器）

**Interfaces:**
- Produces:
  - `$Base5`：阶段五移动前的干净基线提交完整 40 位 SHA。
  - `baseline-snapshot.json`：`$Base5` 全量工作区与索引快照。
  - `stage5-common.mjs` 导出：`POC4_MODULES`（9 个目录名）、`mapPath(p)`（去 `poc4/` 前缀）、`PROTECTED_39`（39 份受保护文件的移动前路径）、`EXPECTED_BROKEN_AFTER`（11 条基线坏链在移动后的 `source -> resolvedTarget` 排序数组）、`FORBIDDEN_PREFIXES_AFTER`（3 条链接扫描禁区前缀）、`detectEol(buf)`、`findRelativeUrlSpans(text)`、`findReferenceLinkUrls(text)`、`findAllRelativeUrls(text)`、`maskUrlSpans(text)`。

- [ ] **Step 1: 确认分支干净、无 `poc4/` 下滞留忽略文件，按需提交本计划并记录 `$Base5`**

Run:
```powershell
git status --short -b
git status --ignored --short poc4
```

若本计划文件 `docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md` 尚未提交，先确保其工作区行尾与 `core.autocrlf=true` 检出策略一致（CRLF、UTF-8 无 BOM，与同目录阶段四计划一致，避免后续新检出行尾失配），再独立提交使其进入基线：
```powershell
git add docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md
if ($LASTEXITCODE -ne 0) { throw "git add plan failed" }
git commit -m "docs(plan): 新增阶段五取消 poc4 目录实施计划"
if ($LASTEXITCODE -ne 0) { throw "git commit plan failed" }
git checkout -- docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md
```

记录 `$Base5`：
```powershell
git status --short
$Base5 = (git rev-parse HEAD).Trim()
$Base5
```

Expected: `git status --short` 无输出；`git ls-files --eol docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md` 显示 `i/lf w/crlf`；`git status --ignored --short poc4` 无输出（若存在 `node_modules/` 或 `target/` 等本地生成目录，先移出或清理，避免 `git mv` 失败）；`$Base5` 为 40 位提交 SHA。

- [ ] **Step 2: 编写仓库外公共库 `stage5-common.mjs` 与快照脚本 `stage5-snapshot.mjs` 并采集基线**

在 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/` 创建 `stage5-common.mjs`（UTF-8 无 BOM），导出：
- `POC4_MODULES = ['backend', 'deploy', 'fixtures', 'frontend', 'maven-runner', 'node-runner', 'pi-worker', 'python-runner', 'workspace-agent']`
- `mapPath(p)`: 若 `p.startsWith('poc4/')` 返回 `p.slice(5)`，否则原样返回。
- `FORBIDDEN_PREFIXES_AFTER = ['backend/src/main/resources/workspace-template-', 'frontend/tests/fixtures/', '.codex/skills/']`
- `PROTECTED_39`：沿用阶段四计划 `docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md:90-130` 的 39 份移动前路径清单（其中 15 份位于 `poc4/` 下，移动后路径由 `mapPath(p)` 映射）。
- `EXPECTED_BROKEN_AFTER`：与阶段四 11 条坏链一致，仅将最后一条源路径由 `poc4/deploy/ai-terminal-settlement/README.md` 更新为 `deploy/ai-terminal-settlement/README.md`。
- `detectEol`、`findRelativeUrlSpans`、`findReferenceLinkUrls`、`findAllRelativeUrls`、`maskUrlSpans`：复用阶段四实现（支持围栏代码块、行内代码、尖括号 URL、单/跨行引用式链接）。

创建 `stage5-snapshot.mjs`（用法：`node stage5-snapshot.mjs <base5-sha>`），遍历 `git ls-tree -r --full-tree -z <base5-sha>` 全部已跟踪文件，记录每个文件的 `mode`、`blobSha`、`blobSha256`、`workSha256`、`lfSha256`、`eol`、`bytes` 及 `git check-attr text eol` 属性，对 `.md` 额外记录 `maskedWorkSha256`、`maskedBlobSha256`、`relUrls`（含解析后路径、`#fragment`、`?query` 与尾部 `/`），写入同目录 `baseline-snapshot.json`。

Run:
```powershell
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-snapshot.mjs" $Base5
if ($LASTEXITCODE -ne 0) { throw "stage5-snapshot failed" }
```

Expected: 输出保存 1338 个文件快照（当前 1337 + 本计划 1 份，以实测为准），退出码 0。

- [ ] **Step 3: 编写只读校验脚本 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs`**

接口：`node verify-stage5.mjs <base5-sha> <move|move-staged|final|final-staged> [move5-sha]`。

必须实现的检查项：
1. **工作区/暂存区清洁度**：`*-staged` 模式要求无未暂存差异、无未跟踪文件且 `git diff --cached --check` 无输出；提交后模式要求 `git status --short` 为空。
2. **`move-staged` 与 `move` 模式（严格区分暂存态与已提交态）**：
   - `move-staged`（提交前）：断言 `HEAD === $Base5`；从暂存区（`git ls-files --stage -z`）读取目标树与文件 mode；用 `git diff --cached --summary -M` 断言全部 1003 个原 `poc4/` 文件均为 `100%` rename。
   - `move`（提交后）：断言 `parentsOf(HEAD)` 精确等于 `[$Base5]`；从 `HEAD`（`git ls-tree -r --full-tree -z HEAD`）读取目标树与文件 mode；用 `git diff --summary -M $Base5 HEAD` 断言全部 1003 个原 `poc4/` 文件均为 `100%` rename。
   - 共同断言：全树路径集合精确等于 `mapPath(before)`，`poc4/` 下已跟踪文件数为 0，9 个顶层目录均存在；除 `.gitattributes` 与 `.gitignore` 外，**整棵树全部其余文件**（含全部原 `poc4/` 1003 个文件、全部 `docs/` 及根文件，含 5 个 `100755` 可执行脚本）的 `mode`、`blobSha`、工作区字节与行尾均与 `$Base5` 100% 一致；`.gitattributes` 恰好将 13 条 `poc4/` 前缀去掉（覆盖 156 个 `eol=lf` 检出文件）且回退前缀后与 `$Base5` 逐字节一致；`.gitignore` 恰好将 2 条 `/poc4/frontend/...` 改为 `/frontend/...` 且回退后与 `$Base5` 逐字节一致；39 份 `PROTECTED_39` 文件在 `mapPath(p)` 位置的三口径 SHA-256 与工作区行尾与 `$Base5` 100% 一致。
3. **`final-staged` 与 `final` 模式（严格区分暂存态与已提交态）**：
   - 先复验 `$Move5` 满足提交一（`move` 模式）全部条件。
   - `final-staged`（提交前）：断言 `HEAD === $Move5`；从暂存区（`git ls-files --stage -z`）读取目标树与 blob（`:<path>`）。
   - `final`（提交后）：断言 `parentsOf(HEAD)` 精确等于 `[$Move5]`；从 `HEAD` 读取目标树与 blob（`HEAD:<path>`）。
   - 文件集合：精确等于 `mapPath(before)` 加上且仅加上根目录 `README.md`。
   - 零波及（精确清单求并集，合计 73 份允许变动/新增文件）：允许集为 **7 份代码/Dockerfile/测试 + 19 份注释/提示文件 + 37 份链接改写 Markdown + 9 份仅改正文 Markdown（`deploy/ai-python-environment/operators/{README.md,compaction-observer.md}`、`deploy/multi-account/README.md`、`frontend/src/features/auth/EntryBackground.md`、`python-runner/README.md` 与 4 份 `docs/topics/*/guide.md`）+ 新增 `README.md`**（注意：`.gitattributes` 与 `.gitignore` **不在**提交二允许集内，必须与 `$Move5` 逐字节相同）。除该并集外，全仓库其余全部文件（含 39 份 `PROTECTED_39`、21 份未改 Playwright 配置、`stage0.html`、`src/stage0-main.tsx`、`HealthEndpointTest.java`、`start-local-cluster.ps1`、5 个 `100755` 可执行文件 mode）的 `mode`、`blobSha`、三口径哈希与行尾 100% 不变。
   - 链接精确映射与历史正文保护：
     - 对全部 37 份链接改写 Markdown，按相对链接顺序逐条比对：移动后每条相对 URL 的解析目标必须精确等于 `mapPath(oldResolvedTarget)`，且原 `#fragment`、`?query`、尾部 `/` 保持不变（杜绝“改指同目录其他存在文件”的静默错链）。
     - 对 28 份仅改链接的 Markdown（26 份 `docs/` 历史/验收文档 + `frontend/src/features/auth/Registration.md` + `pi-worker/README.md`），工作区与 Git blob 双口径遮罩相对 URL 后均与 `$Base5` 逐字节一致且行尾不变。
     - 对 17 份正文更新文档与 `docs/README.md`，断言工作区行尾不变，且历史保留行（`deploy/6b/README.md:672-676`、`deploy/ai-context/README.md:114,166`、`deploy/ai-python-environment/README.md:11-15`、`python-runner/README.md:20`、`frontend/README.md:77`）与 `$Base5` 逐字一致。
   - 编码、路径与忽略：全部新增/修改文件无 UTF-8 BOM；索引 blob 无 `\r` 且与工作区 LF 归一化一致；最长相对路径 `<= 130`；`git ls-files -ci --exclude-standard` 为空；`poc4/` 下无已跟踪文件。
   - 全仓库 `poc4/` 与 `poc4\` 残留审计（排除 `com/manao/poc4`、`manao.poc4/`、`manao-poc4`）：代码、Dockerfile、脚本、清单、配置中残留数为 0；非历史 Markdown 中仅允许 `docs/README.md` 历史路径对照表、`docs/archive/README.md:9`、`frontend/README.md:77`、`deploy/6b/README.md:672-676`、`deploy/ai-context/README.md:114,166`、`deploy/ai-python-environment/README.md:11-15`、`python-runner/README.md:20`。
   - 全仓库离线相对链接检查（内联 + 引用式，排除 `FORBIDDEN_PREFIXES_AFTER`）：坏链集合精确等于 `EXPECTED_BROKEN_AFTER`（11 条，零新增）；`frontend/tests/visual/ai-ui.spec.ts:5` 解析目标 `docs/topics/ai-ui/evidence/screenshots` 真实存在。
   - 属性与行尾全量核对：逐路径校验 `git check-attr text eol` 与 `$Base5` 在 `mapPath` 后完全一致（`eol=lf` 精确覆盖 156 个文件），工作区行尾与 `$Base5` 逐路径一致（新增 `README.md` 为 `i/lf w/crlf`）。

Run（语法自检）:
```powershell
node --check "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs"
```

Expected: 无报错，退出码 0。

---

### Task 2: 提交一——纯 `git mv` 提升 9 个目录并同步 `.gitattributes` / `.gitignore`

**Files:**
- Move: `poc4/{backend,deploy,fixtures,frontend,maven-runner,node-runner,pi-worker,python-runner,workspace-agent}` → 仓库根同名目录（共 1003 个已跟踪文件）
- Modify: `.gitattributes`（13 条 `eol=lf` 规则去 `poc4/` 前缀）
- Modify: `.gitignore`（2 条 `/poc4/frontend/...` 规则去 `/poc4` 前缀）

**Interfaces:**
- Consumes: Task 1 的 `$Base5`、`baseline-snapshot.json`、`verify-stage5.mjs`。
- Produces: `$Move5`（提交一 40 位 SHA，单父提交，父提交为 `$Base5`）。

- [ ] **Step 1: 用 `git mv` 移动 9 个目录并删除空 `poc4/` 目录**

Run:
```powershell
$modules = @('backend','deploy','fixtures','frontend','maven-runner','node-runner','pi-worker','python-runner','workspace-agent')
foreach ($m in $modules) {
  git mv "poc4/$m" $m
  if ($LASTEXITCODE -ne 0) { throw "git mv failed for $m" }
}
if ((Test-Path poc4) -and ((Get-ChildItem -Force poc4 | Measure-Object).Count -eq 0)) {
  Remove-Item poc4
}
git ls-files poc4
```

Expected: 9 次 `git mv` 全部成功；`poc4/` 目录已移除；`git ls-files poc4` 输出为空。

- [ ] **Step 2: 同步修改 `.gitattributes`（13 条）与 `.gitignore`（2 条）**

先重读 `.gitattributes` 与 `.gitignore`，仅执行精确前缀替换并保持原 CRLF 行尾与 UTF-8 无 BOM：
- `.gitattributes`：将以下 13 条规则开头的 `poc4/` 去掉（不改动注释、不新增/删减规则）：
  1. `poc4/maven-runner/** text=auto eol=lf` → `maven-runner/** text=auto eol=lf`
  2. `poc4/backend/src/main/resources/workspace-template-python/** text=auto eol=lf` → `backend/src/main/resources/workspace-template-python/** text=auto eol=lf`
  3. `poc4/backend/src/main/resources/workspace-template-python-web/** text=auto eol=lf` → `backend/src/main/resources/workspace-template-python-web/** text=auto eol=lf`
  4. `poc4/python-runner/** text=auto eol=lf` → `python-runner/** text=auto eol=lf`
  5. `poc4/workspace-agent/** text=auto eol=lf` → `workspace-agent/** text=auto eol=lf`
  6. `poc4/pi-worker/** text=auto eol=lf` → `pi-worker/** text=auto eol=lf`
  7. `poc4/frontend/tests/fixtures/ai-stage1/** text=auto eol=lf` → `frontend/tests/fixtures/ai-stage1/** text=auto eol=lf`
  8. `poc4/frontend/tests/fixtures/ai-stage2/** text=auto eol=lf` → `frontend/tests/fixtures/ai-stage2/** text=auto eol=lf`
  9. `poc4/node-runner/** text=auto eol=lf` → `node-runner/** text=auto eol=lf`
  10. `poc4/backend/src/main/resources/workspace-template-node-*/** text=auto eol=lf` → `backend/src/main/resources/workspace-template-node-*/** text=auto eol=lf`
  11. `poc4/frontend/tests/fixtures/ai-python/** text=auto eol=lf` → `frontend/tests/fixtures/ai-python/** text=auto eol=lf`
  12. `poc4/frontend/scripts/ai-python-fixture-check.py text=auto eol=lf` → `frontend/scripts/ai-python-fixture-check.py text=auto eol=lf`
  13. `poc4/fixtures/agent-project-environment/** text=auto eol=lf` → `fixtures/agent-project-environment/** text=auto eol=lf`
- `.gitignore`：
  1. `/poc4/frontend/.playwright-cli/` → `/frontend/.playwright-cli/`
  2. `/poc4/frontend/project-request.txt` → `/frontend/project-request.txt`

暂存这两份文件：
```powershell
git add .gitattributes .gitignore
```

- [ ] **Step 3: 提交前暂存校验（`move-staged`）**

Run:
```powershell
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw "git diff --cached --check failed" }
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs" $Base5 move-staged
if ($LASTEXITCODE -ne 0) { throw "verify move-staged failed" }
```

Expected: `git diff --cached --check` 无输出；`verify-stage5.mjs` 输出 `全部通过`，退出码 0。

- [ ] **Step 4: 创建提交一，记录 `$Move5` 并运行提交后校验（`move`）**

Run:
```powershell
git commit -m "refactor: 取消 poc4 目录并将九个模块提升至仓库根"
if ($LASTEXITCODE -ne 0) { throw "git commit move5 failed" }
$Move5 = (git rev-parse HEAD).Trim()
$Move5
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs" $Base5 move
if ($LASTEXITCODE -ne 0) { throw "verify move failed" }
```

Expected: `verify-stage5.mjs` 输出 `全部通过`（含 1003 个文件 100% rename 验证），退出码 0。

---

### Task 3: 修正代码、Dockerfile、测试路径与脚本/清单注释

**Files:**
- Modify（7 份代码/Dockerfile/测试）:
  - `python-runner/Dockerfile:1,4,6,21,35,44,55-59,76-80`（LF）
  - `node-runner/Dockerfile:6,12-15,28-32`（LF）
  - `frontend/tests/fixtures/ai-terminal-settlement/setup.ts:7,24,37,42`（CRLF）
  - `node-runner/runner.test.mjs:12,17`（LF）
  - `frontend/tests/e2e/ai-terminal-settlement.spec.ts:29`（CRLF）
  - `frontend/tests/visual/ai-ui.spec.ts:5`（CRLF）
  - `deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java:241`（CRLF）
- Modify（19 份脚本/清单/配置注释与提示文字）:
  - `backend/Dockerfile:2`
  - `backend/scripts/inject-stage6-fault.ps1:10`
  - `deploy/6b/config.example.env:1,58`
  - `deploy/6b/frontend.yaml:3`
  - `deploy/ai-stage1/pi-worker.yaml:6`
  - `deploy/multi-account/bind-legacy-email.ps1:30,93,100`
  - `deploy/multi-account/config.example.env:1`
  - `deploy/multi-account/repair-dependency-policy.test.ps1:17`
  - `frontend/playwright.ai-stage1.config.ts:36`
  - `frontend/scripts/ai-stage1-bootstrap.mjs:24,226`
  - `maven-runner/Dockerfile:1`
  - `maven-runner/tests/development-build.sh:5`
  - `maven-runner/tests/maven-cache.sh:5,753`
  - `maven-runner/tests/runtime-lifecycle.sh:5`
  - `pi-worker/Dockerfile:2`
  - `python-runner/tests/dependency-editor.sh:5,7`
  - `python-runner/tests/lib.sh:1,6`
  - `python-runner/tests/python-cache.sh:5`
  - `python-runner/tests/runtime-lifecycle.sh:6`

**Interfaces:**
- Consumes: Task 2 提升后的顶层目录布局。
- Produces: 工作区内全部代码、Dockerfile、测试、脚本与清单路径更新就绪（尚未提交，留待 Task 5 随提交二一并提交）。

- [ ] **Step 1: 修正 7 份代码、Dockerfile 与测试文件**

编辑前逐个重读文件并保留原有行尾（LF 文件保持 LF，CRLF 文件保持 CRLF）：
1. `python-runner/Dockerfile`：上述 16 行（12 条 `COPY` + 4 条注释）中的 `poc4/` 全部去掉前缀。
2. `node-runner/Dockerfile`：10 条 `COPY`（行 6、12–15、28–32）中的 `poc4/` 全部去掉前缀。
3. `frontend/tests/fixtures/ai-terminal-settlement/setup.ts`：
   - 行 7：`resolve(import.meta.dirname,'../../../../..')` → `resolve(import.meta.dirname,'../../../..')`
   - 行 24：3 处 `poc4/backend/target/...` → `backend/target/...`
   - 行 37：`resolve(root,'poc4/pi-worker')` → `resolve(root,'pi-worker')`
   - 行 42：`resolve(root,'poc4/pi-worker')` → `resolve(root,'pi-worker')`
4. `node-runner/runner.test.mjs`：
   - 行 12：`new URL('../../', import.meta.url)` → `new URL('../', import.meta.url)`
   - 行 17：`join(root, 'poc4/backend/src/main/resources')` → `join(root, 'backend/src/main/resources')`
5. `frontend/tests/e2e/ai-terminal-settlement.spec.ts`：
   - 行 29：`resolve(import.meta.dirname,'../../../../.superpowers/sdd/2026-10-25-ai-terminal-settlement-implementation-plan')` → `resolve(import.meta.dirname,'../../../.superpowers/sdd/2026-10-25-ai-terminal-settlement-implementation-plan')`
6. `frontend/tests/visual/ai-ui.spec.ts`：
   - 行 5：`resolve('..', '..', 'docs/topics/ai-ui/evidence/screenshots')` → `resolve('..', 'docs/topics/ai-ui/evidence/screenshots')`
7. `deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java`：
   - 行 241：`Path.of("poc4/deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java")` → `Path.of("deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java")`

- [ ] **Step 2: 修正 19 份脚本、配置与清单中的用法注释与提示文字**

按 Files 清单逐个重读并去掉指定行中的 `poc4/` 前缀（保持原行尾与 UTF-8 无 BOM）。确认不触碰 `backend/src/test/java/com/manao/poc4/config/HealthEndpointTest.java` 与 `backend/scripts/start-local-cluster.ps1`。

- [ ] **Step 3: 快速核对非 Markdown 文件已零目录形式 `poc4/` 残留并验证行尾未漂移**

Run:
```powershell
git grep -n "poc4/" -- backend deploy fixtures frontend maven-runner node-runner pi-worker python-runner workspace-agent ':!*.md' ':!*.json' | Where-Object { $_ -notmatch 'com/manao/poc4|manao\.poc4/|manao-poc4/pvc' }
git diff --stat
```

Expected: 第一条命令无任何输出；`git diff --stat` 精确显示上述 26 份文件。

---

### Task 4: 批量改写 Markdown 相对链接、更新现行说明与新增根 `README.md`

**Files:**
- Create（仓库外一次性脚本，不入库）:
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-rewrite-links.mjs`
- Create（入库）:
  - `README.md`（仓库根目录落地页，UTF-8 无 BOM，工作区 CRLF / 索引 LF）
- Modify（37 份 Markdown 相对链接自动改写，其中 10 份在移动后的 `deploy/`、`frontend/`、`maven-runner/`、`pi-worker/` 下，27 份在 `docs/` 下；其中 28 份仅改链接，与下方 17 份正文更新重叠 8 份，另加 `docs/README.md` 1 份）
- Modify（17 份现行说明正文路径更新，其中 9 份仅改正文：`deploy/ai-python-environment/operators/{README.md,compaction-observer.md}`、`deploy/multi-account/README.md`、`frontend/src/features/auth/EntryBackground.md`、`python-runner/README.md` 与 4 份 `guide.md`）:
  - 发布手册 9 份：`deploy/6b/README.md`、`deploy/ai-context/README.md`、`deploy/ai-python-environment/README.md`、`deploy/ai-python-environment/operators/README.md`、`deploy/ai-python-environment/operators/compaction-observer.md`、`deploy/ai-stage1/README.md`、`deploy/ai-stage2/README.md`、`deploy/ai-terminal-settlement/README.md`、`deploy/multi-account/README.md`
  - 模块 README 与专题使用说明 8 份：`frontend/README.md`、`frontend/src/features/auth/EntryBackground.md`、`maven-runner/README.md`、`python-runner/README.md`、`docs/topics/ai-tab-completion/guide.md`、`docs/topics/assistant-studio/guide.md`、`docs/topics/node-runtime/guide.md`、`docs/topics/run-result-sharing/guide.md`
- Modify: `docs/README.md`（第 51 行补阶段五计划链接、第 69 行路径 cell 去 `poc4/`、历史路径对照表补 `poc4/<模块>/` → `<模块>/` 映射行）

**Interfaces:**
- Consumes: Task 1 的 `stage5-common.mjs` 与 `baseline-snapshot.json`；Task 2 提升后的路径布局。
- Produces: 全仓库相对链接与现行说明更新完毕、根 `README.md` 就绪。

- [ ] **Step 1: 编写并运行仓库外链接改写脚本 `stage5-rewrite-links.mjs`**

创建 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-rewrite-links.mjs`（UTF-8 无 BOM）：
- 遍历 `$Base5` 中除 `FORBIDDEN_PREFIXES` 外的全部 `.md` 文件（读取其当前位于 `mapPath(oldFile)` 的工作区文本）。
- 对每条 `findRelativeUrlSpans(text)` 命中的相对 URL（包含 11 条基线坏链）：
  - 分离路径部分与 `#anchor`/`?query`，保留尾部 `/`（如目录链接）。
  - 以旧源文件 `oldFile` 解析旧目标 `oldTarget`，再映射为 `newTarget = mapPath(oldTarget)` 与新源文件 `newFile = mapPath(oldFile)`。
  - 计算新相对路径 `newRel = path.posix.relative(path.posix.dirname(newFile), newTarget)`（保持原尾部 `/` 与原 `#anchor`/`?query`，保留 URL 编码与尖括号包裹形态）。
  - 仅当当前 URL 在 `newFile` 下不再解析到 `newTarget` 时替换为 `newRel`。
- **内存全量预校验后再落盘**：断言总改写条数为 247 条、涉及 37 份文件（含 `deploy/ai-terminal-settlement/README.md:3` 的坏链改写为 `../../docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json`），且所有文件遮罩相对 URL 后与 `$Base5` 逐字节一致、行尾保持原样；断言通过后一次性写盘。

Run:
```powershell
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/stage5-rewrite-links.mjs" $Base5
if ($LASTEXITCODE -ne 0) { throw "stage5-rewrite-links failed" }
```

Expected: 输出改写 37 份文件、247 条相对链接，退出码 0。

- [ ] **Step 2: 按 §7 第 4 条更新 9 份发布手册与 8 份模块 README/使用说明中的现行命令路径**

逐个重读以下文件，**只改现行命令与说明路径，不改历史发布表与运行时标识**，保持原行尾（注意 `maven-runner/README.md` 与 `python-runner/README.md` 为 LF，其余为 CRLF）：

1. `deploy/6b/README.md`：更新行 1、53、54、94、119、125、214–218、223、352、375、396、553、590、591、633、801 的 `poc4/` 前缀；**保留行 672–676**（2026-09-27 已发布镜像历史记录表）不动。
2. `deploy/ai-context/README.md`：更新行 19–21、59 的 `poc4/` 前缀；**保留行 114、166**（分别属于 V14 历史发布序列与 2026-10-21 当轮发布记录）不动。
3. `deploy/ai-python-environment/README.md`：更新行 28–34、97 的 `poc4/` 前缀；**保留行 11–15**（历史已发布镜像身份表）不动。
4. `deploy/ai-python-environment/operators/README.md`：更新行 15、16、19 的 `poc4/` 前缀。
5. `deploy/ai-python-environment/operators/compaction-observer.md`：更新行 8、31 的 `poc4/` 前缀。
6. `deploy/ai-stage1/README.md`：更新行 1、34、35、40、42、47、52、57、114、121 的 `poc4/` 前缀。
7. `deploy/ai-stage2/README.md`：更新行 31–33、61、79 的 `poc4/` 前缀。
8. `deploy/ai-terminal-settlement/README.md`：更新行 59、60 的 `poc4/` 前缀。
9. `deploy/multi-account/README.md`：更新行 1、51、58、165、185、221、233、247、270 的 `poc4/` 前缀；**保留行 11、99、100、106、107** 的 K8s label `manao.poc4/*` 不动。
10. `frontend/README.md`：更新行 3、37、43、60 的 `poc4/` 前缀；**保留行 77** 的历史来源说明 `（原 poc4/frontend/README.md 完整正文）` 不动。
11. `frontend/src/features/auth/EntryBackground.md`：更新行 60 的 `poc4/frontend` → `frontend`。
12. `maven-runner/README.md`（LF）：更新行 24、25（含正斜杠 `poc4/` 与 Windows 反斜杠 `\poc4\`）与行 42 的 `poc4/` 前缀。
13. `python-runner/README.md`（LF）：更新行 1、9、66、86、89、92–94、108–110、118、128、129 的 `poc4/` 前缀；**保留行 20**（2026-10-11 模板 `uv.lock` sha256 历史记录）不动。
14. `docs/topics/ai-tab-completion/guide.md`：更新行 39–43、48 的 `poc4/` 前缀。
15. `docs/topics/assistant-studio/guide.md`：更新行 25、52 的 `poc4/frontend` → `frontend`。
16. `docs/topics/node-runtime/guide.md`：更新行 53、56、68、76 的 `poc4/` 前缀。
17. `docs/topics/run-result-sharing/guide.md`：更新行 22、27 的 `poc4/` 前缀。

- [ ] **Step 3: 新增根 `README.md` 并更新 `docs/README.md`**

1. 新建仓库根 `README.md`（UTF-8 无 BOM，工作区 CRLF / 索引 LF），只写可从仓库核实的事实，包含三节：
   - 一句话项目说明（Manao 云端编程工作台与 AI 协作开发环境，支持 Java / Python / Node.js 运行时与受控工作区执行）。
   - 顶层模块表（覆盖 §6.1 全部 10 个目录：`backend/`、`frontend/`、`pi-worker/`、`workspace-agent/`、`maven-runner/`、`python-runner/`、`node-runner/`、`deploy/`、`fixtures/`、`docs/`，链接已有模块 README：`frontend/README.md`、`pi-worker/README.md`、`maven-runner/README.md`、`python-runner/README.md`，无独立 README 的模块在此表给出一行职责说明，符合 §12）。
   - 文档入口（链接 `docs/README.md`、`docs/what-we-have-done.md`、`docs/development-guide.md`、`docs/project-goal.md`、`CONTEXT.md`、`AGENTS.md`）。
2. 重读并更新 `docs/README.md`（此时 Step 1 已将其 14 条 `../poc4/...` 相对链接改写为 `../...`）：
   - 第 51 行 `codebase-organization` 行的「设计与计划」列末尾追加：`、[阶段五计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage5.md)`。
   - 第 69 行「文档职责与维护」表：`../poc4/deploy/<topic>/` → `../deploy/<topic>/`。
   - 「历史路径对照表」末尾追加一行：
     `| \`poc4/<模块>/\`（\`backend\`、\`frontend\`、\`pi-worker\`、\`workspace-agent\`、\`maven-runner\`、\`python-runner\`、\`node-runner\`、\`deploy\`、\`fixtures\`） | 仓库根 \`<模块>/\` |`

---

### Task 5: 提交二、全量只读校验与构建/测试验证

**Files:**
- Stage & Commit: Task 3 与 Task 4 修改的全部文件 + 新增 `README.md`（提交二 `$Fix5`）
- Cleanup: 验证全部完成后删除仓库外临时目录 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/` 与临时 worktree

**Interfaces:**
- Consumes: `$Base5`、`$Move5`、`verify-stage5.mjs`、`lychee`、各模块构建与测试工具。
- Produces: `$Fix5`（提交二 40 位 SHA）、逐项实测结果表（严格区分 `PASS` / `FAILED` / `NOT_RUN`）。

- [ ] **Step 1: 暂存提交二改动并运行提交前校验（`final-staged`）**

Run:
```powershell
git add -A
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw "git diff --cached --check failed" }
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs" $Base5 final-staged $Move5
if ($LASTEXITCODE -ne 0) { throw "verify final-staged failed" }
```

Expected: `git diff --cached --check` 无输出；`verify-stage5.mjs` 输出 `全部通过`，退出码 0。

- [ ] **Step 2: 创建提交二，运行提交后全量校验（`final`）与 `lychee` 离线检查**

Run:
```powershell
git commit -m "refactor: 修正取消 poc4 目录后的代码、文档与相对链接路径并新增根 README"
if ($LASTEXITCODE -ne 0) { throw "git commit fix5 failed" }
$Fix5 = (git rev-parse HEAD).Trim()
$Fix5
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs" $Base5 final $Move5
if ($LASTEXITCODE -ne 0) { throw "verify final failed" }
```

对本次全部新增与改写的 47 份 Markdown（新增 `README.md` + 37 份链接改写 Markdown + 9 份仅改正文 Markdown）运行 `lychee --offline --include-fragments`（含锚点校验）：
```powershell
$changedMds = @(git diff --name-only "$Move5" "$Fix5" -- '*.md')
$lycheeOut = lychee --offline --include-fragments --format json @changedMds 2>&1
$lycheeCode = $LASTEXITCODE
```

Expected:
- `verify-stage5.mjs` 输出 `全部通过`，退出码 0。
- `lychee` 退出码为 `2`（因范围包含 3 处既有基线坏链：`docs/topics/ai-tab-completion/guide.md -> evidence/2026-11-15-validation.md`、`docs/topics/ai-terminal-settlement/evidence/acceptance.md -> cloud-release-20261026.json`、`deploy/ai-terminal-settlement/README.md -> ../../docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json`），解析 JSON 断言失败集合精确等于这 3 条（零新增坏链、零锚点错误）。

- [ ] **Step 3: 独立全新检出验证 `.gitattributes` 行尾规则（§8.5 验证第 2 条）**

在仓库外唯一临时目录显式以 `core.autocrlf=true` 创建 detached worktree 检出 `$Fix5`，验证 13 条 `eol=lf` 规则精确覆盖 156 个文件且全部为 `w/lf`，全树其余文件属性与工作区行尾与 `$Base5` 逐路径一致，且 39 份受保护文件三口径哈希 100% 吻合：

```powershell
$wt = Join-Path $env:TEMP ("manao-stage5-eol-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$wtCreated = $false
try {
  git -c core.autocrlf=true worktree add --detach $wt $Fix5
  if ($LASTEXITCODE -ne 0) { throw "git worktree add failed" }
  $wtCreated = $true
  Push-Location $wt
  try {
    $lfLines = @(git ls-files --eol | Select-String 'attr/text=auto eol=lf')
    if ($lfLines.Count -ne 156) { throw "expected 156 eol=lf files, got $($lfLines.Count)" }
    $badLf = @($lfLines | Where-Object { $_ -notmatch 'w/lf' })
    if ($badLf.Count -gt 0) { throw "eol=lf files checked out non-LF:`n$($badLf -join "`n")" }
    node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5/verify-stage5.mjs" $Base5 final $Move5
    if ($LASTEXITCODE -ne 0) { throw "fresh checkout verify failed" }
  } finally {
    Pop-Location
  }
} finally {
  if ($wtCreated) {
    git worktree remove --force $wt
    if ($LASTEXITCODE -ne 0) { throw "git worktree remove failed" }
  }
}
```

Expected: `eol=lf` 精确覆盖 156 个文件且 `$badLf` 为空；全新检出工作树内 `verify-stage5.mjs` 输出 `全部通过`；临时 worktree 已清理。

- [ ] **Step 4: 执行模块构建与单元测试验证（严格遵循 §8.5 与 §9 口径）**

按以下顺序运行，每条原生命令后当场检查 `$LASTEXITCODE` 并逐项记录结果（本机缺失工具链或服务时记为 `NOT_RUN` 并注明原因，不跳过记录）：

1. **前端 (`frontend/`)**：
   ```powershell
   foreach ($cmd in @(
     @('pnpm', '-C', 'frontend', 'install', '--frozen-lockfile'),
     @('pnpm', '-C', 'frontend', 'typecheck'),
     @('pnpm', '-C', 'frontend', 'typecheck:stage6'),
     @('pnpm', '-C', 'frontend', 'test'),
     @('pnpm', '-C', 'frontend', 'build'),
     @('pnpm', '-C', 'frontend', 'test:boundary'),
     @('pnpm', '-C', 'frontend', 'test:ai-stage1:scripts'),
     @('node', 'frontend/scripts/sync-node-template-fixtures.mjs', '--check')
   )) {
     & $cmd[0] $cmd[1..($cmd.Length - 1)]
     if ($LASTEXITCODE -ne 0) { throw "Command failed: $($cmd -join ' ')" }
   }
   ```
   Expected: 全部 PASS（不运行 `tests/visual/ai-ui.spec.ts` 及需云环境/真实模型的 Playwright 套件，记为 `NOT_RUN`）。
2. **`pi-worker/`**：
   ```powershell
   foreach ($cmd in @(
     @('pnpm', '-C', 'pi-worker', 'install', '--frozen-lockfile'),
     @('pnpm', '-C', 'pi-worker', 'build'),
     @('pnpm', '-C', 'pi-worker', 'test')
   )) {
     & $cmd[0] $cmd[1..($cmd.Length - 1)]
     if ($LASTEXITCODE -ne 0) { throw "Command failed: $($cmd -join ' ')" }
   }
   ```
   Expected: 全部 PASS。
3. **`node-runner/`**：
   定位本机 `pnpm@10.33.0` CLI 路径（如 `pnpm.cjs`）注入 `MANAO_TEST_PNPM`，再运行：
   ```powershell
   node --test node-runner/runner.test.mjs
   if ($LASTEXITCODE -ne 0) { throw "node-runner test failed" }
   ```
   Expected: PASS（若本机无对应 CLI 路径则记录原因并标记 `NOT_RUN`）。
4. **`deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java`**（验证行 241 路径修正）：
   ```powershell
   $gateBuild = Join-Path $env:TEMP ("manao-dependency-gate-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
   New-Item -ItemType Directory -Force -Path $gateBuild | Out-Null
   try {
     javac --add-modules jdk.jdi -g -Xlint:all -Werror -d $gateBuild deploy/ai-python-environment/operators/DependencyFaultGate.java deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java
     if ($LASTEXITCODE -ne 0) { throw "javac failed" }
     java --add-modules jdk.jdi -cp $gateBuild DependencyFaultGateSelfTest deploy/ai-python-environment/operators/DependencyFaultGateSelfTest.java
     if ($LASTEXITCODE -ne 0) { throw "DependencyFaultGateSelfTest failed" }
   } finally {
     if (Test-Path $gateBuild) { Remove-Item -Recurse -Force $gateBuild }
   }
   ```
   Expected: 输出 `SELF_TEST_PASS`，退出码 0。
5. **后端 (`backend/`) 与 `workspace-agent/`**：
   检查本机 `mvn` 与 disposable MySQL 环境变量（`MANAO_DB_URL` / `MANAO_DB_USERNAME` / `MANAO_DB_PASSWORD`）：
   - 若 `mvn` 不可用（当前 shell 未检出 `mvn`）：后端编译与测试记为 `NOT_RUN`（注明缺 `mvn`）。
   - 若 `mvn` 可用但**无本机 MySQL**：运行编译及**已确认无数据库依赖**的夹具测试类（排除依赖真实 MySQL JDBC 的 `StudioUpgradeMigrationTest` 与 `*IT`），将数据库测试与 `*IT` 记为 `NOT_RUN`：
     ```powershell
     mvn -f workspace-agent/pom.xml test-compile
     if ($LASTEXITCODE -ne 0) { throw "workspace-agent test-compile failed" }
     mvn -f backend/pom.xml test-compile
     if ($LASTEXITCODE -ne 0) { throw "backend test-compile failed" }
     mvn -f backend/pom.xml "-Dtest=AgentProjectEnvironmentTest,DevelopmentBuildExecutorTest,StudioCoreTest,DevelopmentJobResourceFactoryTest" test
     if ($LASTEXITCODE -ne 0) { throw "backend fixture unit tests failed" }
     ```
   - 若 `mvn` 与本机 disposable MySQL **均可用**（仅允许一次性 schema，禁止触碰 `manao_poc4` / `manao_poc4_6b`）：运行完整后端测试套件与显式 `*IT`：
     ```powershell
     mvn -f workspace-agent/pom.xml test-compile
     if ($LASTEXITCODE -ne 0) { throw "workspace-agent test-compile failed" }
     mvn -f backend/pom.xml test
     if ($LASTEXITCODE -ne 0) { throw "backend full test suite failed" }
     mvn -f backend/pom.xml "-Dtest=AgentPythonDependencyRealJournalIT" test
     if ($LASTEXITCODE -ne 0) { throw "AgentPythonDependencyRealJournalIT failed" }
     ```
6. **7 个 Docker 镜像构建（按单镜像依赖分别判定，不因缺 `mvn` 将其余 5 个镜像一刀切记 `NOT_RUN`）**：
   先检查 `docker info`（若 Docker daemon 未启动，7 个镜像均记为 `NOT_RUN` 并注明 daemon 未运行）。若 Docker daemon 可用：
   - **5 个无需 Maven 模板导出的镜像**（逐条检查 `$LASTEXITCODE` 并分别记录）：
     ```powershell
     docker build -t manao-stage5-backend:local backend
     docker build --build-arg VITE_ENABLE_AI=true -t manao-stage5-frontend:local frontend
     docker build -t manao-stage5-pi-worker:local pi-worker
     docker build -t manao-stage5-workspace-agent:local workspace-agent
     docker build -f node-runner/Dockerfile -t manao-stage5-node-runner:local .
     ```
   - **2 个需 Maven 导出 `seed-templates` 的镜像**（仅当 `mvn` 同时可用时执行，否则仅此 2 项记为 `NOT_RUN` 并注明缺 `mvn`）：
     ```powershell
     $mavenSeed = Join-Path (Get-Location) 'backend/target/maven-seed-templates'
     mvn -q -f backend/pom.xml -DskipTests test-compile org.codehaus.mojo:exec-maven-plugin:3.5.0:java '-Dexec.mainClass=com.manao.poc4.workspace.MavenSeedTemplateExporter' '-Dexec.classpathScope=test' "-Dmanao.seed.output=$mavenSeed"
     docker build --build-context "seed-templates=$mavenSeed" -t manao-stage5-maven-runner:local maven-runner

     $pythonSeed = Join-Path (Get-Location) 'backend/target/python-seed-templates'
     mvn -q -f backend/pom.xml -DskipTests test-compile org.codehaus.mojo:exec-maven-plugin:3.5.0:java '-Dexec.mainClass=com.manao.poc4.workspace.PythonSeedTemplateExporter' '-Dexec.classpathScope=test' "-Dmanao.seed.output=$pythonSeed"
     docker build -f python-runner/Dockerfile --build-context "seed-templates=$pythonSeed" -t manao-stage5-python-runner:local .
     ```

- [ ] **Step 5: 清理仓库外临时目录与确认工作树干净**

Run:
```powershell
Remove-Item -Recurse -Force "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage5"
git status --short
git log --oneline -4
```

Expected: `git status --short` 为空；提交历史清晰呈现 `docs(plan)` → `$Move5` → `$Fix5` 线性单父结构；整理完 PR 说明（含各项 `PASS` / `NOT_RUN` 实测证据）后等待用户确认合并。合并后再按 §8 在 `docs/what-we-have-done.md` 追加阶段五记录，并提醒用户在 IDEA 重新导入 `backend` / `workspace-agent` 与重建 CodeGraph 索引。
