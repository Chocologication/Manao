# 代码库整理：阶段四（前端 README）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有 199 行按阶段累加的 `poc4/frontend/README.md` 原文用 `git mv` 迁为 `docs/topics/ai-ui/evidence/frontend-change-record.md`（仅改写其内部失效相对链接，正文逐字节保留），另在 `poc4/frontend/README.md` 写入一份仅基于仓库可核实事实的精简模块 README，并同步改指全仓库指向原 README 的证据/启动链接及导航索引，形成一个可独立评审、回滚的 PR。

**Architecture:** 严格遵循设计文档 §7 第 6 条与 §8.4 的「两提交」拆分：
- **提交一（纯移动）**：只运行 `git mv poc4/frontend/README.md docs/topics/ai-ui/evidence/frontend-change-record.md`（零内容修改、零新增、零删除），并记录提交一 SHA 为 `$Move4`。若在同一提交里重建 `poc4/frontend/README.md`，Git 会把新 README 与移动混在一起，破坏 100% 重命名识别及 `git log --follow` / `git blame`。
- **提交二（链接改写、新 README 与导航同步）**：
  1. 用仓库外一次性脚本 `stage4-rewrite-links.mjs` 先在内存中全量预校验再写入，精确替换 4 份证据/历史文件内 9 条失效的相对 URL 字节区间（`docs/topics/ai-ui/evidence/frontend-change-record.md` 内部 6 条 + `docs/what-we-have-done.md:36`、`docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md:13`、`poc4/deploy/ai-context/README.md:157` 各 1 条），保留链接文本、锚点、引号与原有 CRLF 行尾。
  2. 在 `poc4/frontend/README.md` 写入基于仓库事实的精简模块 README（覆盖 §8.4 要求的 7 项内容并保留 §6.4 的「新测试产物」说明，不复制历史验收结论）。
  3. 更新 `docs/README.md`：第 19 行常用入口保留指向新 `../poc4/frontend/README.md` 并收窄问题表述为启动/命令/环境/测试；第 39 行 `ai-ui` 专题验收入口将 `[前端记录](../poc4/frontend/README.md)` 改指 `topics/ai-ui/evidence/frontend-change-record.md`（连同上面 9 条共 10 条链接、5 份文件，与设计 §8.4 模拟数完全吻合）；第 51 行 `codebase-organization` 专题索引补入本阶段四计划链接；「历史路径对照表」补入 `poc4/frontend/README.md`（阶段四前历史记录正文）映射行。

**Tech Stack:** Git（`git mv`、`git ls-tree`、`git cat-file`、`git ls-files --eol`、`git diff --summary -M`）、Node.js（仓库外一次性脚本 `stage4-common.mjs`、`stage4-snapshot.mjs`、`stage4-rewrite-links.mjs` 与 `verify-stage4.mjs`，不入库）、`lychee`（本机离线相对链接与锚点检查工具）。

**Spec:** `docs/topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md`（本次实施 §8.4，遵循 §2.2、§4.2 N/O、§5.4、§6.4、§7、§8、§9）

## Global Constraints

- **分支与基线**：从最新 `master` 切出的阶段四分支（当前工作树为 `Chocologication/frontend_readme`，已含阶段一 PR #9、阶段二 PR #10、阶段三 PR #11 及进度记录 PR #12）出发。开始移动前确保工作区干净并记录起始提交 SHA 为 `$Base4`；不使用固定历史 SHA 作为永久基线。
- **两提交拆分（§7 第 6 条）**：提交一只做 `git mv poc4/frontend/README.md docs/topics/ai-ui/evidence/frontend-change-record.md` 并记录为 `$Move4`，禁止混入新 `poc4/frontend/README.md` 或任何内容修改；提交二基于 `$Move4` 做链接改写、新 README 写入与 `docs/README.md` 同步。PR 以 merge commit 方式合入，不 squash。
- **文件内容不丢与零波及（§7 第 1、3 条）**：除阶段四明确涉及的 6 份 Markdown 文件外，全仓库其余所有已跟踪文件的 Git blob SHA-1、工作区原始字节 SHA-256 与行尾类型必须 100% 不变；38 个被验收记录登记摘要的文件及 C1 计划文件（`docs/topics/python-runtime/plans/2026-09-26-python-runtime-review-fix-plan.md`）必须一个字节不变。
- **证据只改链接目标（§7 第 2 条、§8.4）**：`docs/topics/ai-ui/evidence/frontend-change-record.md`、`docs/what-we-have-done.md`、`docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md`、`poc4/deploy/ai-context/README.md` 四份文件只允许改动指定相对链接 `](...)` 括号内的 URL 字节区间（保留链接文本 `[...]`、锚点 `#...`、尾部斜杠 `/` 与反引号里的历史旧路径）；遮罩相对 URL 字节区间后，四份文件的工作区字节与 Git 暂存/提交 blob 都必须与 `$Base4` 快照逐字节相同。
- **不移动 Playwright 配置、不删 spike、不改脚本名（§2.2、§5.4、§8.4）**：`poc4/frontend/playwright*.config.ts`（全部 22 份）、`poc4/frontend/stage0.html`、`poc4/frontend/src/spike/**`、`poc4/frontend/src/stage0-main.tsx`、`poc4/frontend/package.json`、`poc4/frontend/tsconfig*.json` 及 `poc4/frontend/scripts/**` 一律保持原样。
- **新 README 事实边界（§8.4、§6.4）**：新 `poc4/frontend/README.md` 只写能从当前仓库文件核实的事实（`package.json`、`pnpm-lock.yaml`、`Dockerfile`、`vite.config.ts`、环境文件示例、测试配置与产物路径），不复制任何历史阶段验收结论；保留 §6.4「新测试产物」说明，并将旧阶段说明链向 `docs/topics/ai-ui/evidence/frontend-change-record.md`。
- **编码、行尾与路径（§7 第 5、9 条）**：不修改 `.gitattributes` 与 `.gitignore`；生成和改写的文件保持 UTF-8 无 BOM，工作区行尾为 CRLF（索引内为 LF，与原 `poc4/frontend/README.md` 及 `docs/README.md` 一致）；整理后最长相对路径不超过 130 字符。
- **链接检查禁区与基线（§7 第 8 条、§9）**：全仓库链接扫描排除 `.codex/skills/`、`poc4/backend/src/main/resources/workspace-template-*`、`poc4/frontend/tests/fixtures/`；通过标准是坏链集合与阶段三基线 11 条完全一致（零新增坏链），且 6 份变更/新增文件使用 `lychee --offline --include-fragments` 零报错。
- **不触碰线上、不跑重型/破坏性套件（§7 第 10 条、§9、`docs/development-guide.md`）**：不部署、不迁移、不连接运行库、不调用模型、不运行 `poc4/frontend/tests/visual/ai-ui.spec.ts`（会覆写证据目录截图）。阶段四仅改动 6 份 Markdown 文档，无任何代码或配置变更，前端构建/单测/Playwright/后端测试/镜像构建按项目验证口径记为 `NOT_RUN` 并说明原因。
- **合并与进度页记录（§7 第 11 条、§8、§10 第 3 项）**：PR 合入前需确认无在途分支修改旧 `poc4/frontend/README.md`；合入由用户决定；合入后再按 §8 在 `docs/what-we-have-done.md`「最近一次整合与清理」下追加合并记录（不在 PR 内提前编造合并提交 SHA）。

## Review Focus

- **提交一与提交二混做、缺少纯移动父提交或引入合并提交会破坏 `git log --follow` 线性追溯**：若把 `git mv` 与新建 `poc4/frontend/README.md` 放进同一提交，或任一实施提交带有多余父提交，Git 线性重命名历史会受损。合理预期是：提交一 `$Move4` 为单父线性提交且唯一父提交为 `$Base4`（`100%` rename），提交二为单父线性提交且唯一父提交为 `$Move4`。→ Task 2 记录 `$Move4`，Task 1 Step 3 的 `verify-stage4.mjs` 用 `git rev-list --parents -n 1` 强校验完整父列表与 `$Base4..$Move4` 的 `100%` rename。
- **索引 blob 与工作区字节脱节，或迁移后旧 README 正文/行尾被改动**：原 `poc4/frontend/README.md`（199 行、25,230 字节、CRLF）内含 6 条相对链接与多处反引号旧路径；若校验脚本只读工作区文件，无法发现“索引内证据 blob 损坏但工作区正常”的假阳性。合理预期是：同时校验工作区文件与 Git 索引/提交实际 blob（`git cat-file blob`），遮罩相对 URL 后双口径均与 `$Base4` 快照逐字节一致。→ Task 1 Step 2–3 与 Task 5 Step 2 双向校验工作区与 Git blob。
- **外部指向 `poc4/frontend/README.md` 的链接漏改、错分、`docs/README.md` 混入语义过时条目或引入引用式链接**：全仓库原有 5 条外部相对链接指向 `poc4/frontend/README.md`（4 份文件），迁移后仅 `docs/README.md:19` 应保留指向新 README，其余 4 条改指 `frontend-change-record.md` 且保留中文锚点 `#ai-界面本地交付2026-10-20`。合理预期是：`docs/README.md` 逆向回退预期 4 处编辑后与基线逐字节一致，且全仓库（同时覆盖内联链接与单/跨行引用式链接 `[label]: url`）最终指向 `poc4/frontend/README.md` 的相对链接有且仅有 `docs/README.md` 1 条。→ Task 5 Step 2 用 `verify-stage4.mjs` 精确回退校验 + 全库入链归属校验 + `lychee --offline --include-fragments` 校验中文锚点。
- **新 `poc4/frontend/README.md` 的 Node 版本、测试分类与产物描述偏离仓库实际**：`package.json` 写 `node >=20` 但锁文件 `react-router@8.3.0`（`>=22.22.0`）与 `jsdom@29.1.1`（`^20.19.0 || ^22.13.0 || >=24.0.0`，不含 Node 23）交集为 `^22.22.0` 或 `>=24.0.0`（`Dockerfile` 用 `22.23.2`）；22 份 Playwright 配置涵盖 MSW mock、无 MSW 拦截/独立页面夹具、需真实 K8s 的 `STAGE6_GATE=1`、只读/可选 apply 的账本工具、配置期仅检 URL 而 spec 检凭据的云端套件、配置期全检的套件、支持 `local`/`cloud` 的 tab 补全，以及缺参 skip 的 `multi-account-cloud`；全部 22 份配置均用 `list` reporter，默认不生成 HTML 报告。合理预期是：新 README 全部描述逐项核自仓库源码与锁文件，保留 §6.4 产物规则且不复制历史验收结论。→ Task 4 与 Task 5 Step 2 校验必备要点、禁止复制项与零坏链。
- **多文件改写中途失败留下半改工作区，或误动 22 份 Playwright 配置、stage0 spike 与 39 份受保护文件**：合理预期是：`stage4-rewrite-links.mjs` 先在内存中全量校验 4 份文件均精确匹配预期条数后再落盘；除 6 份目标 Markdown 外全仓库其余文件零变化。→ Task 3 Step 1 原子预校验 + Task 5 Step 2 全量与专项断言。

---

### Task 1: 基线核对与仓库外快照/校验脚本准备

**Files:**
- Create（仓库外临时目录，不入库）:
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-common.mjs`（公共工具函数：`detectEol`、`findRelativeUrlSpans`、`findReferenceLinkUrls`、`findAllRelativeUrls`、`maskUrlSpans`、39 份受保护文件清单、11 条基线坏链清单）
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-snapshot.mjs`（移动前采集 `$Base4` 全量已跟踪文件的双口径 SHA-256、Git blob SHA-1、行尾及 Markdown 工作区/索引双口径遮罩 URL 快照，输出 `baseline-snapshot.json`）
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs`（支持 `move-staged`、`move`、`final-staged`、`final` 四模式的只读校验器，同时校验 Git 单父提交链、实际 blob 与工作区文件）

**Interfaces:**
- Produces:
  - `$Base4`：阶段四移动前的干净基线提交完整 SHA。
  - `baseline-snapshot.json`：`$Base4` 全量工作区与索引快照。
  - `stage4-common.mjs` 导出：`detectEol(buf)`、`findRelativeUrlSpans(text)`、`findReferenceLinkUrls(text)`、`findAllRelativeUrls(text)`、`maskUrlSpans(text)`、`PROTECTED_39`、`EXPECTED_BROKEN_RESOLVED`、`FORBIDDEN_PREFIXES`。

- [ ] **Step 1: 确认分支干净，按需先提交本计划文件，并记录 `$Base4`**

```powershell
git status --short -b
```

若本计划文件 `docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md` 尚未提交，先独立提交（使计划文件与 `$Base4` 一起进入基线，供 `docs/README.md` 第 51 行索引）：

```powershell
git add docs/topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md
git commit -m "docs(plan): 新增阶段四前端 README 整理实施计划"
```

确认无其他脏改动后记录 `$Base4`：

```powershell
git status --short
$Base4 = (git rev-parse HEAD).Trim()
$Base4
```

Expected: `git status --short` 无输出；`$Base4` 为 40 位提交 SHA。

- [ ] **Step 2: 创建仓库外临时目录并写入 `stage4-common.mjs` 与 `stage4-snapshot.mjs`**

创建 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-common.mjs`（UTF-8 无 BOM）：

```js
// stage4-common.mjs
export const FORBIDDEN_PREFIXES = [
  'poc4/backend/src/main/resources/workspace-template-',
  'poc4/frontend/tests/fixtures/',
  '.codex/skills/',
];

export const PROTECTED_39 = [
  'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/all-test-projects-final-storage.json',
  'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/attempt-3-independent-verification.json',
  'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/database-after.tsv',
  'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/live-ui-incomplete-proof.json',
  'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/live-ui-receipt.json',
  'poc4/backend/src/main/resources/workspace-template-python-web/uv.lock',
  'poc4/backend/src/main/resources/workspace-template-python/uv.lock',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run1.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run2.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run3.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run4.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run5.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run6.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/browser-run7.txt',
  'docs/topics/ai-stage2/evidence/archive-20261016/operator-evidence-diff-report.md',
  'docs/topics/ai-stage2/evidence/archive-20261016/operator-run7-independent-1.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/operator-run7-independent-2.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/operator-run7-independent-3.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/run1-failure.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/run2-failure.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/run3-failure.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/run6-failure.json',
  'docs/topics/ai-stage2/evidence/archive-20261016/run7-snapshots-diagnostic.jsonl',
  'docs/topics/ai-stage2/evidence/run-recovery-20261017/browser.json',
  'docs/topics/ai-stage2/evidence/run-recovery-20261017/run-authority-restored.png',
  'poc4/frontend/playwright.project-deletion.config.ts',
  'poc4/frontend/playwright.run-sharing.config.ts',
  'poc4/frontend/src/features/projects/DeleteProjectDialog.tsx',
  'poc4/frontend/src/mocks/handlers.ts',
  'poc4/frontend/tests/e2e/ai-tab-completion.spec.ts',
  'poc4/frontend/tests/e2e/run-sharing.spec.ts',
  'poc4/frontend/tests/fixtures/ai-python/console/tests/test_main.py',
  'poc4/frontend/tests/fixtures/ai-python/fastapi/app/main.py',
  'poc4/frontend/tests/fixtures/ai-python/fastapi/tests/test_api.py',
  'poc4/frontend/tests/fixtures/ai-stage1/acceptance-pom.xml',
  'poc4/frontend/tests/fixtures/ai-stage1/DemoControllerAcceptanceTest.java',
  'poc4/frontend/tests/fixtures/ai-stage2/DemoController.java',
  'poc4/frontend/tests/fixtures/ai-stage2/DemoControllerAcceptanceTest.java',
  'docs/topics/python-runtime/plans/2026-09-26-python-runtime-review-fix-plan.md',
];

export const EXPECTED_BROKEN_RESOLVED = [
  'docs/topics/ai-tab-completion/evidence/acceptance.md -> docs/topics/ai-tab-completion/evidence/2026-11-15-validation.md',
  'docs/topics/ai-tab-completion/guide.md -> docs/topics/ai-tab-completion/evidence/2026-11-15-validation.md',
  'docs/topics/ai-tab-completion/specs/2026-11-15-ai-tab-completion-design.md -> docs/topics/ai-tab-completion/evidence/2026-11-15-validation.md',
  'docs/topics/ai-terminal-settlement/evidence/acceptance.md -> docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027-safe.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-after-second-backend-restart-20261027-safe.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-artifact-check-20261027.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-browser-after-20261027.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-browser-before-ai-20261027.json',
  'docs/topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md -> docs/topics/ai-terminal-settlement/evidence/cloud-faults-final-20261027-safe.json',
  'poc4/deploy/ai-terminal-settlement/README.md -> docs/topics/ai-terminal-settlement/evidence/cloud-release-20261026.json',
].sort();

export function detectEol(buf) {
  let hasCrlf = false;
  let hasBareLf = false;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) {
      if (i > 0 && buf[i - 1] === 0x0d) hasCrlf = true;
      else hasBareLf = true;
    }
  }
  if (hasCrlf && hasBareLf) return 'MIXED';
  if (hasCrlf) return 'CRLF';
  if (hasBareLf) return 'LF';
  return 'NONE';
}

export function findRelativeUrlSpans(text) {
  const masked = text
    .replace(/```[\s\S]*?```/g, (s) => s.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (s) => ' '.repeat(s.length));
  const re = /\]\((\s*)(<[^>]+>|[^)\s]+)(\s+"[^"]*")?(\s*)\)/g;
  const spans = [];
  let m;
  while ((m = re.exec(masked))) {
    const leadWs = m[1];
    const rawUrl = m[2];
    const hasAngles = rawUrl.startsWith('<') && rawUrl.endsWith('>');
    const innerUrl = hasAngles ? rawUrl.slice(1, -1) : rawUrl;
    if (/^(https?:|mailto:|#|data:|file:|[A-Za-z]:|\/)/i.test(innerUrl)) continue;
    const urlStart = m.index + 2 + leadWs.length + (hasAngles ? 1 : 0);
    const urlEnd = urlStart + innerUrl.length;
    spans.push({ urlStart, urlEnd, innerUrl });
  }
  return spans;
}

export function findReferenceLinkUrls(text) {
  const masked = text
    .replace(/```[\s\S]*?```/g, (s) => s.replace(/[^\n]/g, ' '))
    .replace(/~~~[\s\S]*?~~~/g, (s) => s.replace(/[^\n]/g, ' '));
  const re = /^[ \t]{0,3}\[[^\[\]]+\]:[ \t]*(?:\r?\n[ \t]*)?(?:<([^>\r\n]+)>|([^\s\r\n]+))/gm;
  const urls = [];
  let m;
  while ((m = re.exec(masked))) {
    const innerUrl = m[1] ?? m[2];
    if (/^(https?:|mailto:|#|data:|file:|[A-Za-z]:|\/)/i.test(innerUrl)) continue;
    urls.push(innerUrl);
  }
  return urls;
}

export function findAllRelativeUrls(text) {
  return [...findRelativeUrlSpans(text).map((s) => s.innerUrl), ...findReferenceLinkUrls(text)];
}

export function maskUrlSpans(text) {
  const spans = findRelativeUrlSpans(text);
  let out = '';
  let last = 0;
  for (const s of spans) {
    out += text.slice(last, s.urlStart) + '__REL_URL__';
    last = s.urlEnd;
  }
  out += text.slice(last);
  return out;
}
```

创建 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-snapshot.mjs`（UTF-8 无 BOM）：

```js
// stage4-snapshot.mjs —— 用法: node stage4-snapshot.mjs <base4-sha>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectEol, maskUrlSpans, findRelativeUrlSpans } from './stage4-common.mjs';

const [base] = process.argv.slice(2);
if (!base) {
  console.error('用法: node stage4-snapshot.mjs <base4-sha>');
  process.exit(2);
}
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const gitBlob = (spec) => execFileSync('git', ['cat-file', 'blob', spec], { maxBuffer: 1 << 28 });
const head = git('rev-parse', 'HEAD').trim();
if (head !== base) {
  console.error(`当前 HEAD (${head}) 与传入基线 (${base}) 不一致，请在移动前采集快照`);
  process.exit(2);
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const files = {};
for (const rec of git('ls-tree', '-r', '--full-tree', '-z', base).split('\0')) {
  if (!rec) continue;
  const tab = rec.indexOf('\t');
  const p = rec.slice(tab + 1);
  const blobSha = rec.slice(0, tab).split(' ')[2];
  const workBuf = readFileSync(p);
  const lfBuf = Buffer.from(workBuf.toString('binary').replace(/\r\n/g, '\n'), 'binary');
  const blobBuf = gitBlob(`${base}:${p}`);
  const entry = {
    blobSha,
    blobSha256: sha256(blobBuf),
    workSha256: sha256(workBuf),
    lfSha256: sha256(lfBuf),
    eol: detectEol(workBuf),
    bytes: workBuf.length,
  };
  if (p.endsWith('.md')) {
    const rawText = workBuf.toString('utf8');
    const blobText = blobBuf.toString('utf8');
    entry.maskedWorkSha256 = sha256(Buffer.from(maskUrlSpans(rawText), 'utf8'));
    entry.maskedBlobSha256 = sha256(Buffer.from(maskUrlSpans(blobText), 'utf8'));
    entry.relUrls = findRelativeUrlSpans(rawText).map((s) => s.innerUrl);
  }
  files[p] = entry;
}

const outPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'baseline-snapshot.json');
writeFileSync(outPath, JSON.stringify({ base, capturedAt: new Date().toISOString(), files }, null, 2), 'utf8');
console.log(`已保存 ${Object.keys(files).length} 个文件的工作区/索引双口径与行尾快照 -> ${outPath}`);
```

运行快照采集：

```powershell
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-snapshot.mjs" $Base4
if ($LASTEXITCODE -ne 0) { throw "stage4-snapshot failed with exit $LASTEXITCODE" }
```

Expected: 输出 `已保存 1336 个文件的工作区/索引双口径与行尾快照`（当前分支 `627dffa` 已跟踪 1335 个文件，先提交本计划文件后为 1336 个；若此前有其他基线变动则以实测为准，退出码 0）。

- [ ] **Step 3: 编写只读校验脚本 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs`**

创建 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs`（UTF-8 无 BOM）：

```js
// verify-stage4.mjs
// 用法:
//   node verify-stage4.mjs <base4-sha> <move|move-staged>
//   node verify-stage4.mjs <base4-sha> <final|final-staged> <move4-sha>
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORBIDDEN_PREFIXES,
  PROTECTED_39,
  EXPECTED_BROKEN_RESOLVED,
  detectEol,
  findRelativeUrlSpans,
  findAllRelativeUrls,
  maskUrlSpans,
} from './stage4-common.mjs';

const [base, mode, move4Arg] = process.argv.slice(2);
if (!base || !['move', 'move-staged', 'final', 'final-staged'].includes(mode)) {
  console.error('用法: node verify-stage4.mjs <base4-sha> <move|move-staged|final|final-staged> [move4-sha]');
  process.exit(2);
}
const isStaged = mode.endsWith('-staged');
const phase = mode.replace(/-staged$/, '');
if (phase === 'final' && !move4Arg) {
  console.error('final / final-staged 模式必须传入提交一的 SHA <move4-sha>');
  process.exit(2);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const snapPath = path.join(scriptDir, 'baseline-snapshot.json');
if (!existsSync(snapPath)) {
  console.error(`缺少基线快照: ${snapPath}`);
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
if (snapshot.base !== base) {
  console.error(`快照基线 (${snapshot.base}) 与传入基线 (${base}) 不一致`);
  process.exit(2);
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const gitBlob = (spec) => execFileSync('git', ['cat-file', 'blob', spec], { maxBuffer: 1 << 28 });
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function treeFromRev(rev) {
  const out = new Map();
  for (const rec of git('ls-tree', '-r', '--full-tree', '-z', rev).split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    out.set(rec.slice(tab + 1), rec.slice(0, tab).split(' ')[2]);
  }
  return out;
}

function treeFromIndex() {
  const out = new Map();
  for (const rec of git('ls-files', '--stage', '-z').split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    out.set(rec.slice(tab + 1), rec.slice(0, tab).split(' ')[1]);
  }
  return out;
}

function readTargetBlob(p) {
  return gitBlob(isStaged ? `:${p}` : `HEAD:${p}`);
}

const fail = [];
function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  const ok = a === e;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n    实际: ${a}\n    期望: ${e}`}`);
  if (!ok) fail.push(name);
}

if (isStaged) {
  const unstaged = git('diff', '--name-only', '-z').split('\0').filter(Boolean);
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
  eq('暂存区与工作区无未暂存差异且无未跟踪文件', [...unstaged, ...untracked], []);
} else {
  eq('提交后工作区与暂存区完全干净', git('status', '--short').trim(), '');
}

const OLD_README = 'poc4/frontend/README.md';
const NEW_RECORD = 'docs/topics/ai-ui/evidence/frontend-change-record.md';

const before = treeFromRev(base);
const after = isStaged ? treeFromIndex() : treeFromRev('HEAD');

function parentsOf(rev) {
  return git('rev-list', '--parents', '-n', '1', rev).trim().split(/\s+/).slice(1);
}

function verifyPureMoveCommit(moveRev) {
  const moveTree = treeFromRev(moveRev);
  eq('提交一为单父线性提交且唯一父提交为 $Base4', parentsOf(moveRev), [base]);
  eq('提交一总跟踪文件数保持不变', moveTree.size, before.size);
  eq('提交一已移出 poc4/frontend/README.md 且存在 frontend-change-record.md', [moveTree.has(OLD_README), moveTree.has(NEW_RECORD)], [false, true]);
  if (moveTree.has(NEW_RECORD)) {
    eq('提交一移动后 Git blob SHA-1 与原 README 100% 一致', moveTree.get(NEW_RECORD), before.get(OLD_README));
  }
  const otherChanged = [];
  for (const [p, sha] of before.entries()) {
    if (p === OLD_README) continue;
    if (moveTree.get(p) !== sha) otherChanged.push(p);
  }
  eq('提交一除迁移文件外其余文件零变化', otherChanged, []);
  const summary = git('diff', '--summary', '-M', base, moveRev).trim();
  eq(
    '提交一 Git 重命名识别为 100% rename',
    summary === `rename ${OLD_README} => ${NEW_RECORD} (100%)`,
    true
  );
}

if (phase === 'move') {
  if (isStaged) {
    eq('暂存提交一时 HEAD 仍位于 $Base4', git('rev-parse', 'HEAD').trim(), base);
    eq('总跟踪文件数保持不变', after.size, before.size);
    eq('旧路径 poc4/frontend/README.md 已移出', after.has(OLD_README), false);
    eq('新路径 docs/topics/ai-ui/evidence/frontend-change-record.md 已存在', after.has(NEW_RECORD), true);
    if (after.has(NEW_RECORD)) {
      const snap = snapshot.files[OLD_README];
      const workBuf = readFileSync(NEW_RECORD);
      const blobBuf = readTargetBlob(NEW_RECORD);
      eq('移动后 Git blob SHA-1 与原 README 100% 一致', after.get(NEW_RECORD), before.get(OLD_README));
      eq('移动后暂存 blob 字节 SHA-256 与原 README 100% 一致', sha256(blobBuf), snap.blobSha256);
      eq('移动后工作区字节 SHA-256 与原 README 100% 一致', sha256(workBuf), snap.workSha256);
      eq('移动后工作区行尾与原 README 一致', detectEol(workBuf), snap.eol);
    }
    const otherChanged = [];
    for (const [p, sha] of before.entries()) {
      if (p === OLD_README) continue;
      if (after.get(p) !== sha) otherChanged.push(p);
    }
    eq('除迁移文件外其余文件零变化', otherChanged, []);
  } else {
    const headSha = git('rev-parse', 'HEAD').trim();
    verifyPureMoveCommit(headSha);
    if (after.has(NEW_RECORD)) {
      const snap = snapshot.files[OLD_README];
      const workBuf = readFileSync(NEW_RECORD);
      eq('提交一工作区字节 SHA-256 与原 README 100% 一致', sha256(workBuf), snap.workSha256);
      eq('提交一工作区行尾与原 README 一致', detectEol(workBuf), snap.eol);
    }
  }
  console.log(fail.length ? `\n${fail.length} 项未通过` : '\n全部通过');
  process.exit(fail.length ? 1 : 0);
}

// phase === 'final'
const move4 = git('rev-parse', move4Arg).trim();
const headSha = git('rev-parse', 'HEAD').trim();
if (isStaged) {
  eq('final-staged 时当前 HEAD 必须为纯移动提交 $Move4', headSha, move4);
} else {
  eq('提交二为单父线性提交且唯一父提交为纯移动提交 $Move4', parentsOf(headSha), [move4]);
}
verifyPureMoveCommit(move4);

const ALLOWED_MODIFIED_OR_ADDED = new Set([
  NEW_RECORD,
  OLD_README,
  'docs/README.md',
  'docs/what-we-have-done.md',
  'docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md',
  'poc4/deploy/ai-context/README.md',
]);

// 1. 文件集合精确检查：比基线多且仅多 NEW_RECORD 1 个文件
const expectedAfter = new Set([...before.keys(), NEW_RECORD]);
eq('无意外新增路径', [...after.keys()].filter((p) => !expectedAfter.has(p)).sort(), []);
eq('无意外缺失路径', [...expectedAfter].filter((p) => !after.has(p)).sort(), []);

// 2. 其余全部文件 100% 零变化（含 39 个受保护文件、22 个 Playwright 配置、stage0/spike、.gitattributes/.gitignore）
const collateralDiff = [];
for (const [p, oldSha] of before.entries()) {
  if (ALLOWED_MODIFIED_OR_ADDED.has(p)) continue;
  const snap = snapshot.files[p];
  const workBuf = readFileSync(p);
  if (after.get(p) !== oldSha || sha256(workBuf) !== snap.workSha256 || detectEol(workBuf) !== snap.eol) {
    collateralDiff.push(p);
  }
}
eq('除 6 份目标 Markdown 外全仓库其余文件 100% 零变化（blob/工作区字节/行尾）', collateralDiff, []);

const regDiff = [];
for (const p of PROTECTED_39) {
  const snap = snapshot.files[p];
  const workBuf = readFileSync(p);
  const lfBuf = Buffer.from(workBuf.toString('binary').replace(/\r\n/g, '\n'), 'binary');
  const blobBuf = readTargetBlob(p);
  if (
    before.get(p) !== after.get(p) ||
    sha256(workBuf) !== snap.workSha256 ||
    sha256(lfBuf) !== snap.lfSha256 ||
    sha256(blobBuf) !== snap.blobSha256 ||
    detectEol(workBuf) !== snap.eol
  ) {
    regDiff.push(p);
  }
}
eq('38 个登记摘要文件与 C1 计划文件三口径（工作区/LF/Git blob）与行尾 100% 不变', regDiff, []);

const pwConfigs = [...after.keys()].filter((p) => /^poc4\/frontend\/playwright.*\.config\.ts$/.test(p));
eq('poc4/frontend 根目录保留全部 22 份 Playwright 配置', pwConfigs.length, 22);
eq(
  'stage0 spike 文件保持存在',
  [after.has('poc4/frontend/stage0.html'), after.has('poc4/frontend/src/stage0-main.tsx')],
  [true, true]
);

// 校验 6 份目标文件的 Git blob（暂存/HEAD）与工作区 LF 归一化字节完全一致（防止索引与工作区脱节）
const indexWorkMismatch = [];
for (const p of ALLOWED_MODIFIED_OR_ADDED) {
  const workBuf = readFileSync(p);
  const workLfBuf = Buffer.from(workBuf.toString('binary').replace(/\r\n/g, '\n'), 'binary');
  const blobBuf = readTargetBlob(p);
  if (sha256(workLfBuf) !== sha256(blobBuf) || blobBuf.includes(0x0d)) {
    indexWorkMismatch.push(p);
  }
}
eq('6 份目标文件的 Git 暂存/提交 blob 与工作区 LF 归一化字节 100% 一致且 blob 无 CR', indexWorkMismatch, []);

// 3. 迁移后的历史记录：工作区与 Git blob 双口径遮罩 URL 后与原 poc4/frontend/README.md 逐字节一致，且 6 条内部 URL 精确匹配
{
  const snap = snapshot.files[OLD_README];
  const workBuf = readFileSync(NEW_RECORD);
  const workText = workBuf.toString('utf8');
  const blobText = readTargetBlob(NEW_RECORD).toString('utf8');
  const expected6 = [
    '../../ai-stage4/evidence/acceptance.md',
    '../../../README.md',
    '../../../archive/early-workbench/',
    'screenshots/',
    'diagnostics/',
    '../../../../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20',
  ];
  eq('frontend-change-record.md 工作区遮罩相对 URL 后与原 README 逐字节一致', sha256(Buffer.from(maskUrlSpans(workText), 'utf8')), snap.maskedWorkSha256);
  eq('frontend-change-record.md Git blob 遮罩相对 URL 后与原 README 逐字节一致', sha256(Buffer.from(maskUrlSpans(blobText), 'utf8')), snap.maskedBlobSha256);
  eq('frontend-change-record.md 行尾与原 README 一致', detectEol(workBuf), snap.eol);
  eq('frontend-change-record.md 6 条内部相对链接全部精确改写（工作区与 blob）', [findRelativeUrlSpans(workText).map((s) => s.innerUrl), findRelativeUrlSpans(blobText).map((s) => s.innerUrl)], [expected6, expected6]);
}

// 4. 3 份外部历史/进度/发布文件：工作区与 Git blob 双口径遮罩 URL 后与基线逐字节一致，且恰好只有 1 条 URL 改为新记录
const SINGLE_URL_REWRITES = [
  [
    'docs/what-we-have-done.md',
    '../poc4/frontend/README.md',
    'topics/ai-ui/evidence/frontend-change-record.md',
  ],
  [
    'docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md',
    '../../../../poc4/frontend/README.md#ai-界面本地交付2026-10-20',
    '../evidence/frontend-change-record.md#ai-界面本地交付2026-10-20',
  ],
  [
    'poc4/deploy/ai-context/README.md',
    '../../frontend/README.md#ai-界面本地交付2026-10-20',
    '../../../docs/topics/ai-ui/evidence/frontend-change-record.md#ai-界面本地交付2026-10-20',
  ],
];
for (const [fileP, oldUrl, newUrl] of SINGLE_URL_REWRITES) {
  const snap = snapshot.files[fileP];
  const workBuf = readFileSync(fileP);
  const workText = workBuf.toString('utf8');
  const blobText = readTargetBlob(fileP).toString('utf8');
  const expectedUrls = snap.relUrls.map((u) => (u === oldUrl ? newUrl : u));
  eq(`${fileP} 工作区遮罩相对 URL 后与基线逐字节一致`, sha256(Buffer.from(maskUrlSpans(workText), 'utf8')), snap.maskedWorkSha256);
  eq(`${fileP} Git blob 遮罩相对 URL 后与基线逐字节一致`, sha256(Buffer.from(maskUrlSpans(blobText), 'utf8')), snap.maskedBlobSha256);
  eq(`${fileP} 工作区行尾与基线一致`, detectEol(workBuf), snap.eol);
  eq(`${fileP} 恰好只改写了指向 frontend-change-record.md 的 1 条 URL（工作区与 blob）`, [findRelativeUrlSpans(workText).map((s) => s.innerUrl), findRelativeUrlSpans(blobText).map((s) => s.innerUrl)], [expectedUrls, expectedUrls]);
}

// 5. docs/README.md 精确四处正向 + 逆向回退字节校验（确保没有多余/语义过时的改动）
{
  const snap = snapshot.files['docs/README.md'];
  const workBuf = readFileSync('docs/README.md');
  const workText = workBuf.toString('utf8');
  const blobText = readTargetBlob('docs/README.md').toString('utf8');
  eq('docs/README.md 行尾与基线一致', detectEol(workBuf), snap.eol);

  const exactReplacements = [
    [
      '| 前端启动、回归与界面变更记录 | [Frontend README](../poc4/frontend/README.md) |',
      '| 前端启动、常用命令、环境文件与测试套件 | [Frontend README](../poc4/frontend/README.md) |',
    ],
    [
      '| [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](../poc4/frontend/README.md) | [发布章节](../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |',
      '| [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](topics/ai-ui/evidence/frontend-change-record.md) | [发布章节](../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |',
    ],
    [
      '[阶段三计划](topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md)',
      '[阶段三计划](topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md)、[阶段四计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md)',
    ],
  ];
  const addedRow =
    '| `poc4/frontend/README.md`（阶段四之前的历史记录正文） | [`docs/topics/ai-ui/evidence/frontend-change-record.md`](topics/ai-ui/evidence/frontend-change-record.md)（原路径现为精简模块 README） |';

  const positiveChecks = [
    ...exactReplacements.map(([, toStr]) => blobText.includes(toStr)),
    blobText.includes(addedRow),
    !blobText.includes('[前端记录](../poc4/frontend/README.md)'),
  ];
  eq('docs/README.md 四处指定更新均已正向落实', positiveChecks, positiveChecks.map(() => true));

  const revertText = (txt, eol) => {
    let r = txt;
    for (const [fromStr, toStr] of exactReplacements) {
      r = r.replace(toStr, fromStr);
    }
    return r.replace(`${eol}${addedRow}`, '');
  };
  eq('docs/README.md 工作区回退四处预期修改后与基线逐字节一致', sha256(Buffer.from(revertText(workText, '\r\n'), 'utf8')), snap.workSha256);
  eq('docs/README.md Git blob 回退四处预期修改后与基线逐字节一致', sha256(Buffer.from(revertText(blobText, '\n'), 'utf8')), snap.blobSha256);
}

// 6. 新 poc4/frontend/README.md 质量与边界检查
{
  const workBuf = readFileSync(OLD_README);
  const text = readTargetBlob(OLD_README).toString('utf8');
  const lines = text.split('\n');
  eq('新 poc4/frontend/README.md 简洁（<= 150 行）且工作区为 CRLF', [lines.length <= 150, detectEol(workBuf) === 'CRLF'], [true, true]);
  const eolInfo = git('ls-files', '--eol', OLD_README);
  eq('新 poc4/frontend/README.md Git 索引为 LF', eolInfo.includes('i/lf'), true);
  const mustHave = [
    'Node.js ^22.22.0 或 >=24.0.0',
    '22.23.2',
    'playwright install chromium',
    'pnpm',
    'pnpm dev',
    'pnpm dev:mock',
    'pnpm typecheck',
    'pnpm test',
    'pnpm test:boundary',
    'pnpm build',
    'pnpm build:mock',
    'public-mock/mockServiceWorker.js',
    'dist/mockServiceWorker.js',
    '.env.mock',
    '.env.local-cluster.example',
    'VITE_ENABLE_MOCK_API',
    'VITE_ENABLE_STAGE0_PAGE',
    'VITE_ENABLE_AI',
    'STAGE6_GATE=1',
    'STAGE6_CLEANUP_APPLY=1',
    'testInfo.outputPath',
    'test-results/',
    'list',
    '../../docs/README.md',
    '../../docs/topics/ai-ui/evidence/frontend-change-record.md',
  ];
  const missingTokens = mustHave.filter((tok) => !text.includes(tok));
  eq('新 poc4/frontend/README.md 包含全部 §8.4 / §6.4 必备要点与文档入口', missingTokens, []);
  const forbiddenTokens = [
    'EnsoAI Stage 5 Active Job Terminal',
    'PI_STAGE4_CONTROL_RECOVERY_PASS',
    '1.12.245.235',
    'sha256:',
  ];
  const leakedTokens = forbiddenTokens.filter((tok) => text.includes(tok));
  eq('新 poc4/frontend/README.md 不复制历史标题、公网地址、镜像 digest 或验收结论', leakedTokens, []);
}

// 7. 编码（无 UTF-8 BOM）、最长路径 <= 130、忽略 hygiene、全库入链归属与坏链集合（均基于实际 Git blob）
const bomFiles = [];
let maxLen = 0;
for (const p of after.keys()) {
  if (p.length > maxLen) maxLen = p.length;
  if (ALLOWED_MODIFIED_OR_ADDED.has(p) || p.endsWith('.md')) {
    const wb = readFileSync(p);
    const gb = readTargetBlob(p);
    if ((wb.length >= 3 && wb[0] === 0xef && wb[1] === 0xbb && wb[2] === 0xbf) ||
        (gb.length >= 3 && gb[0] === 0xef && gb[1] === 0xbb && gb[2] === 0xbf)) {
      bomFiles.push(p);
    }
  }
}
eq('无 UTF-8 BOM 文件（工作区与 Git blob）', bomFiles, []);
eq('最长相对路径 <= 130', maxLen <= 130, true);
eq('git ls-files -ci --exclude-standard 为空', git('ls-files', '-ci', '--exclude-standard', '-z').split('\0').filter(Boolean), []);

const dirPrefix = new Set();
for (const p of after.keys()) {
  let d = path.posix.dirname(p);
  while (d && d !== '.') {
    dirPrefix.add(d);
    d = path.posix.dirname(d);
  }
}
const actualBroken = [];
const incomingToNewReadme = [];
const incomingToChangeRecord = new Set();
for (const f of after.keys()) {
  if (!f.endsWith('.md') || FORBIDDEN_PREFIXES.some((pre) => f.startsWith(pre))) continue;
  const raw = readTargetBlob(f).toString('utf8');
  for (const innerUrl of findAllRelativeUrls(raw)) {
    let x = innerUrl.split('#')[0].split('?')[0];
    if (!x) continue;
    try { x = decodeURIComponent(x); } catch {}
    const r = path.posix.normalize(path.posix.join(path.posix.dirname(f), x)).replace(/\/$/, '');
    if (r === OLD_README) incomingToNewReadme.push(`${f} -> ${innerUrl}`);
    if (r === NEW_RECORD) incomingToChangeRecord.add(f);
    if (!after.has(r) && !dirPrefix.has(r)) {
      actualBroken.push(`${f} -> ${r}`);
    }
  }
}
eq('全仓库（含内联与引用式链接）指向 poc4/frontend/README.md 的相对链接仅有 docs/README.md 启动入口 1 条', incomingToNewReadme, [
  'docs/README.md -> ../poc4/frontend/README.md',
]);
eq('5 份预期来源文件均指向 docs/topics/ai-ui/evidence/frontend-change-record.md', [...incomingToChangeRecord].sort(), [
  'docs/README.md',
  'docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md',
  'docs/what-we-have-done.md',
  'poc4/deploy/ai-context/README.md',
  'poc4/frontend/README.md',
]);
eq('全仓库坏链集合与阶段三基线 11 条完全一致（零新增）', actualBroken.sort(), EXPECTED_BROKEN_RESOLVED);

console.log(fail.length ? `\n${fail.length} 项未通过` : '\n全部通过');
process.exit(fail.length ? 1 : 0);
```

- [ ] **Step 4: 在 `$Base4` 上试跑 `verify-stage4.mjs`（TDD 红灯）**

Run:
```powershell
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs" $Base4 move
Write-Output "RED_LIGHT_EXIT=$LASTEXITCODE"
```

Expected: FAIL —— `提交一为单父线性提交且唯一父提交为 $Base4`、`提交一已移出 poc4/frontend/README.md 且存在 frontend-change-record.md` 与 `提交一 Git 重命名识别为 100% rename` 失败，输出 `RED_LIGHT_EXIT=1`。

---

### Task 2: 提交一 —— 纯移动 `poc4/frontend/README.md`

**Files:**
- Move（仅此 1 个文件，零内容修改，零新增，零删除）:
  - `poc4/frontend/README.md` → `docs/topics/ai-ui/evidence/frontend-change-record.md`

**Interfaces:**
- Consumes: Task 1 的 `$Base4` 与 `baseline-snapshot.json`。
- Produces: 提交一 `$Move4`（纯 `git mv` 提交），`git diff --summary -M $Base4 $Move4` 显示 `100%` rename。

- [ ] **Step 1: 执行 `git mv`**

```powershell
git mv poc4/frontend/README.md docs/topics/ai-ui/evidence/frontend-change-record.md
if ($LASTEXITCODE -ne 0) { throw "git mv failed" }
```

- [ ] **Step 2: 核对暂存状态并运行 `move-staged` 校验**

```powershell
git status --short
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs" $Base4 move-staged
if ($LASTEXITCODE -ne 0) { throw "verify-stage4 move-staged failed" }
```

Expected: `git status --short` 仅输出一行 `R  poc4/frontend/README.md -> docs/topics/ai-ui/evidence/frontend-change-record.md`；`verify-stage4.mjs $Base4 move-staged` 全部 PASS，末行 `全部通过`，退出码 0。

- [ ] **Step 3: 提交纯移动（提交一）并记录 `$Move4`**

```powershell
git commit -m "docs: 将旧前端 README 整体迁为 ai-ui 历史变更记录"
if ($LASTEXITCODE -ne 0) { throw "commit 1 failed" }
$Move4 = (git rev-parse HEAD).Trim()
$Move4
```

- [ ] **Step 4: 运行提交一 `HEAD` 校验**

```powershell
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs" $Base4 move
if ($LASTEXITCODE -ne 0) { throw "verify-stage4 move failed" }
```

Expected: 全部 PASS（含 `提交一 Git 重命名识别为 100% rename`），末行 `全部通过`，退出码 0。

---

### Task 3: 提交二（前半）—— 精确改写 4 份历史/证据文件的 9 条相对链接

**Files:**
- Create（仓库外临时脚本，不入库）:
  - `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-rewrite-links.mjs`
- Modify（仅替换指定 `](...)` 内 URL 字节区间，正文与行尾零变化）:
  - `docs/topics/ai-ui/evidence/frontend-change-record.md:5,39,175,177,187`（6 条内部链接）
  - `docs/what-we-have-done.md:36`（1 条证据链接）
  - `docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md:13`（1 条证据链接，保留 `#ai-界面本地交付2026-10-20` 锚点）
  - `poc4/deploy/ai-context/README.md:157`（1 条证据链接，保留 `#ai-界面本地交付2026-10-20` 锚点）

**Interfaces:**
- Consumes: Task 2 提交一 `$Move4` 后的工作区及 `stage4-common.mjs` 的 `findRelativeUrlSpans`。
- Produces: 4 份文件共 9 条失效相对 URL 精确更新（全量内存预校验通过后才写入磁盘），遮罩相对 URL 后均与 `$Base4` 工作区/索引快照逐字节相同。

- [ ] **Step 1: 编写原子预校验链接改写脚本 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-rewrite-links.mjs`**

创建 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-rewrite-links.mjs`（UTF-8 无 BOM；两阶段执行：先在内存校验全部 4 份文件及每条映射 URL 恰好命中一次，任意异常即零写入退出）：

```js
// stage4-rewrite-links.mjs —— 在仓库根目录执行: node stage4-rewrite-links.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { findRelativeUrlSpans } from './stage4-common.mjs';

const PLAN = [
  {
    file: 'docs/topics/ai-ui/evidence/frontend-change-record.md',
    expectedCount: 6,
    map: new Map([
      ['../../docs/topics/ai-stage4/evidence/acceptance.md', '../../ai-stage4/evidence/acceptance.md'],
      ['../../docs/README.md', '../../../README.md'],
      ['../../docs/archive/early-workbench/', '../../../archive/early-workbench/'],
      ['../../docs/topics/ai-ui/evidence/screenshots/', 'screenshots/'],
      ['../../docs/topics/ai-ui/evidence/diagnostics/', 'diagnostics/'],
      [
        '../deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20',
        '../../../../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20',
      ],
    ]),
  },
  {
    file: 'docs/what-we-have-done.md',
    expectedCount: 1,
    map: new Map([
      ['../poc4/frontend/README.md', 'topics/ai-ui/evidence/frontend-change-record.md'],
    ]),
  },
  {
    file: 'docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md',
    expectedCount: 1,
    map: new Map([
      [
        '../../../../poc4/frontend/README.md#ai-界面本地交付2026-10-20',
        '../evidence/frontend-change-record.md#ai-界面本地交付2026-10-20',
      ],
    ]),
  },
  {
    file: 'poc4/deploy/ai-context/README.md',
    expectedCount: 1,
    map: new Map([
      [
        '../../frontend/README.md#ai-界面本地交付2026-10-20',
        '../../../docs/topics/ai-ui/evidence/frontend-change-record.md#ai-界面本地交付2026-10-20',
      ],
    ]),
  },
];

// 第一阶段：全部在内存预校验，任何文件或 URL 不匹配都不写入任何文件
const prepared = [];
let totalReplaced = 0;
for (const item of PLAN) {
  const raw = readFileSync(item.file, 'utf8');
  const spans = findRelativeUrlSpans(raw);
  let out = '';
  let last = 0;
  let replaced = 0;
  const seen = new Map();
  for (const span of spans) {
    const nextUrl = item.map.get(span.innerUrl);
    if (!nextUrl) continue;
    seen.set(span.innerUrl, (seen.get(span.innerUrl) ?? 0) + 1);
    out += raw.slice(last, span.urlStart) + nextUrl;
    last = span.urlEnd;
    replaced++;
  }
  const missingKeys = [...item.map.keys()].filter((k) => seen.get(k) !== 1);
  if (replaced !== item.expectedCount || missingKeys.length > 0) {
    throw new Error(
      `${item.file}: 预校验失败（预期改写 ${item.expectedCount} 条，实际 ${replaced} 条；未精确命中一次的键: ${JSON.stringify(missingKeys)}），未写入任何文件`
    );
  }
  out += raw.slice(last);
  prepared.push({ file: item.file, out });
  totalReplaced += replaced;
}

// 第二阶段：全部预校验通过后再统一写盘
for (const { file, out } of prepared) {
  writeFileSync(file, out, 'utf8');
}
console.log(`已精确改写 ${prepared.length} 份文件中的 ${totalReplaced} 条相对链接`);
```

- [ ] **Step 2: 运行链接改写脚本并抽查 diff**

```powershell
git status --short
node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/stage4-rewrite-links.mjs"
if ($LASTEXITCODE -ne 0) { throw "stage4-rewrite-links failed" }
git diff --stat
```

> 若因环境原因需要重试，先用 `git status --short` 与 `git diff --stat` 确认目标 4 份文件处于 `$Move4` 未改写状态再重跑，不要在已改写的工作区上重复执行。

Expected: 运行前 `git status --short` 无输出；脚本输出 `已精确改写 4 份文件中的 9 条相对链接`；`git diff --stat` 仅列出上述 4 个文件（9 处链接目标变化，无其他行改动）。

---

### Task 4: 提交二（中段）—— 编写精简的新 `poc4/frontend/README.md`

**Files:**
- Create: `poc4/frontend/README.md`（UTF-8 无 BOM，工作区行尾为 CRLF，提交进索引为 LF）

**Interfaces:**
- Consumes: 仓库实测事实（`poc4/frontend/package.json`、`pnpm-lock.yaml`、`vite.config.ts`、`Dockerfile`、`.env.mock`、`.env.local-cluster.example`、`.gitignore`、`vitest*.config.ts`、22 份 `playwright*.config.ts`、`scripts/check-browser-boundary.mjs`、`tests/visual/ai-ui.spec.ts`、`tests/e2e/ai-terminal-settlement.spec.ts`、`tests/e2e/stage6-real-backend.spec.ts`、`tests/tools/stage6-cleanup-resume.spec.ts`、`tests/e2e/spike.spec.ts`–`stage5.spec.ts`）。
- Produces: 覆盖 §8.4 全部 7 项内容与 §6.4「新测试产物」说明的精简模块 README（不含任何历史验收结论）。

- [ ] **Step 1: 写入新 `poc4/frontend/README.md`**

按以下定稿内容创建 `poc4/frontend/README.md`（注意：UTF-8 无 BOM，工作区保持 CRLF 行尾，无尾随空格）：

```markdown
# Manao Frontend

Manao 工作台浏览器前端应用（React 19、TypeScript、Vite 7、Tailwind CSS 4，集成 Monaco Editor、xterm 与 MSW mock 层；完整依赖见 `package.json`）。工作目录为 `poc4/frontend`。

- 本地开发通过 `vite.config.ts` 将 `/api`（HTTP 与同源 WebSocket，`ws: true`）代理到 `http://127.0.0.1:18080`。
- 生产容器镜像由 `Dockerfile` 构建静态资源并交由 `nginxinc/nginx-unprivileged` + `deploy/nginx.conf` 提供服务与 `/api/` 反向代理。
- 主要目录：`src/`（前端源码，含 `api/`、`app/`、`components/`、`contracts/`、`features/`、`mocks/`、`runtime/`、`spike/`、`styles/`、`terminal/`）、`public-mock/`（MSW service worker 源文件）、`tests/`（`e2e/`、`ui/`、`visual/`、`unit/`、`acceptance/`、`fixtures/`、`support/`、`tools/`）、`scripts/`（边界检查与专题验证脚本）、`deploy/`（`nginx.conf`）。
- 历史阶段设计实现流水、mock 合同说明及 2026-10-20/21 界面交付与发布记录已迁至[前端变更与历史交付记录](../../docs/topics/ai-ui/evidence/frontend-change-record.md)。

## 前置条件

- `Node.js ^22.22.0 或 >=24.0.0`（`package.json` `engines.node` 声明 `>=20`，但 `pnpm-lock.yaml` 中 `react-router@8.3.0` 要求 `>=22.22.0`、`jsdom@29.1.1` 要求 `^20.19.0 || ^22.13.0 || >=24.0.0`，不含 Node 23；`Dockerfile` 固定使用 `node:22.23.2-alpine3.23`）
- `pnpm 10`（`package.json` `packageManager: "pnpm@10.33.0"`；本目录一律使用 `pnpm`，禁止 `npm`）
- 运行基于 Chromium 的 Playwright 套件前需本机已安装 Playwright Chromium 浏览器（如 `pnpm exec playwright install chromium`）；运行 `pnpm test:e2e:channels` 另需本机已安装 Chrome 与 Edge（`playwright.config.ts` `chrome` / `edge` projects）
- 运行依赖真实后端、MySQL、Kubernetes 集群或云端站点的 Playwright 套件前，需按对应配置文件或专题手册准备服务与环境变量

## 常用命令

| 命令 | 实际脚本 / 作用 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 按 `pnpm-lock.yaml` 安装依赖 |
| `pnpm dev` | `vite --port 4173`，连接本机代理后端 `http://127.0.0.1:18080` |
| `pnpm dev:mock` | `vite --mode mock --port 4173`，加载 `.env.mock`，`publicDir` 切至 `public-mock`（提供 `public-mock/mockServiceWorker.js`）并启用 `stage0.html` 入口 |
| `pnpm dev:echo` | `node scripts/echo-ws.mjs`，本地 WebSocket echo 辅助服务 |
| `pnpm typecheck` | `tsc -b --pretty false`（另有 `pnpm typecheck:stage6`、`pnpm typecheck:ai-python`） |
| `pnpm test` | `vitest run`（按 `vitest.config.ts` 运行 Vitest 单测） |
| `pnpm test:boundary` | 运行浏览器边界库单测并执行 `scripts/check-browser-boundary.mjs`（扫描 `package.json`、`src/` 与已存在的 `dist/`） |
| `pnpm build` | `pnpm typecheck && vite build`（生产构建到 `dist/`，入口仅 `index.html`，`publicDir` 为 `public`） |
| `pnpm build:mock` | `pnpm typecheck && vite build --mode mock`（mock 生产构建到 `dist/`，含 `stage0.html` 入口并将 `public-mock/mockServiceWorker.js` 复制为 `dist/mockServiceWorker.js`） |
| `pnpm preview` | `vite preview --port 4173`，预览当前 `dist/` |

> 注意：部分 mock Playwright 套件（如 `playwright.config.ts`、`playwright.ai-ui.config.ts`、`playwright.multi-account.config.ts`）的 `webServer` 会执行 `pnpm build:mock` 覆盖 `dist/`。`pnpm test:boundary` 在检测到 `dist/` 存在时会一并扫描其内容，因此跑完 mock 浏览器测试后再做生产边界检查前，需重新运行一次 `pnpm build`。

## 环境文件与构建变量

- `.env.mock`：供 `--mode mock`（`pnpm dev:mock` / `pnpm build:mock`）使用，设置 `VITE_ENABLE_MOCK_API=true` 与 `VITE_ENABLE_STAGE0_PAGE=true`。注：`stage0.html` 多入口和 `public-mock/` 由 `vite.config.ts` 按 `mode === 'mock'` 决定，`VITE_ENABLE_STAGE0_PAGE` 当前仅在 `.env.mock` 和 `src/vite-env.d.ts` 中配置与声明，未被 `src/` 代码读取。
- `.env.local-cluster.example`：本地联调示例文件（本地可复制为被 `poc4/frontend/.gitignore` 忽略的 `.env.local`），当前包含 `VITE_API_BASE_URL=/api/v1` 与 `VITE_USE_MSW=false`。按当前源码与 `Dockerfile` 注释，这两个变量目前未被 `src/` 代码直接读取（MSW 由 `VITE_ENABLE_MOCK_API === 'true'` 控制）。
- `src/` 实际读取的 `VITE_*` 构建/运行期变量：
  - `VITE_ENABLE_MOCK_API`：设为 `'true'` 时在 `src/main.tsx` 启动 MSW mock worker；生产构建必须非 `'true'`。
  - `VITE_ENABLE_AI`：控制工作台 AI 入口与面板（`src/components/shell/WorkbenchShell.tsx`、`src/features/projects/ProjectRoutePage.tsx`）；`Dockerfile` 默认 `ARG VITE_ENABLE_AI=false`，按 `Dockerfile` 注释，含 AI 入口的产品镜像需传入 `--build-arg VITE_ENABLE_AI=true`。
  - `VITE_ENABLE_EXPERIMENTAL_TERMINAL`：控制实验性终端面板（`src/components/shell/WorkbenchShell.tsx`）；生产构建必须非 `'true'`。
  - `VITE_AI_UI_FIXTURE`：仅用于 `playwright.ai-ui.config.ts` 视觉回归（`src/mocks/browser.ts`）。
- `*.local` 已列入 `poc4/frontend/.gitignore`，私有环境变量勿提交入库。

## 测试套件分类

按 `package.json`、`vitest*.config.ts` 与根目录 22 份 `playwright*.config.ts` 的实际运行依赖分类（按阶段命名的脚本与 `stage0.html` / `src/spike/` 保持原样）：

| 类别 | 入口脚本 / 配置文件 | 依赖与运行行为 |
| --- | --- | --- |
| 单元测试（Vitest） | `pnpm test`（`vitest.config.ts`，排除 `scripts/**`、`tests/{e2e,tools,ui,visual}/**`）、`pnpm test:stage6:cleanup:unit`（`vitest.stage6-cleanup.config.ts`） | 纯本地，不依赖后端或浏览器 |
| Node 脚本与契约测试 | `pnpm test:boundary`、`pnpm test:ai-stage1:scripts`、`pnpm test:ai-stage2:scripts`、`pnpm test:ai-python:contract`；另见 `scripts/sync-node-template-fixtures.mjs` | 纯本地 Node.js（`node --test`） |
| 本地 Mock 浏览器套件（MSW） | `playwright.config.ts` 默认模式（`pnpm test:e2e`、`pnpm test:e2e:channels`、`pnpm test:e2e:large-files`、`pnpm test:e2e:large-writes`、`pnpm test:e2e:large-logs`、`pnpm test:e2e:terminal-stress`）；独立配置 `playwright.login-entry.config.ts`、`playwright.multi-account.config.ts`、`playwright.studio.config.ts`、`playwright.node-runtime.config.ts`、`playwright.ai-ui.config.ts` | 自启本地 mock Vite / preview，不连接真实集群或付费模型 |
| 本地独立 UI 合同 / 页面夹具（无 MSW） | `playwright.project-deletion.config.ts`（`pnpm test:e2e:project-deletion`，启用 `serviceWorkers: 'block'` 并拦截 API 路由）；`playwright.ai-image-input.config.ts`（独立 Vite 加载 `tests/ui/ai-image-input.html`） | 自启本地普通 Vite，不使用 MSW，不连接后端或集群 |
| 本地确定性服务、6A 联调与清理工具 | `playwright.ai-terminal-settlement.config.ts`（`pnpm test:e2e:ai-terminal-settlement`）、`playwright.ai-stage4.config.ts`（`pnpm test:e2e:ai-stage4`）：启动本地确定性 HTTP 后端 + scripted worker（需本机 MySQL 与后端 classpath）；`playwright.config.ts` `stage6` project（`pnpm test:e2e:stage6`、`pnpm test:e2e:stage6:stress`、`pnpm test:e2e:stage6:faults`）：`STAGE6_GATE=1` 时禁用 `webServer`，需本机已启动 Vite（4173）、后端（18080）、MySQL 与经 SSH 隧道可达的真实 Kubernetes 集群（非 gate 模式后端不可达则自动 skip）；`playwright.stage6-tools.config.ts`（`pnpm test:stage6:cleanup:resume`）：默认只读检查清理账本，仅在 `STAGE6_CLEANUP_APPLY=1` 时调用服务接口 | 详见对应配置及[前端变更记录](../../docs/topics/ai-ui/evidence/frontend-change-record.md) |
| 云端 / 真实环境与真实模型验收套件 | `playwright.stage6b.config.ts`（`pnpm test:e2e:stage6b`）、`playwright.java-runtime.config.ts`（`pnpm test:e2e:java-runtime`）、`playwright.python-runtime.config.ts`（`pnpm test:e2e:python-runtime`）、`playwright.run-sharing.config.ts`、`playwright.ai-stage1.config.ts`（`pnpm test:e2e:ai-stage1`）、`playwright.ai-stage2.config.ts`（`pnpm test:e2e:ai-stage2`）、`playwright.ai-context.config.ts`（`pnpm test:e2e:ai-context`）、`playwright.ai-output.config.ts`（`pnpm test:e2e:ai-output`）、`playwright.ai-python.config.ts`（`pnpm test:e2e:ai-python`）；`playwright.ai-tab-completion.config.ts`（经 `MANAO_TAB_PHASE` 支持 `local` 与 `cloud`）；`playwright.multi-account-cloud.config.ts` | 均不自启本地 `webServer`；`stage6b`、`java-runtime`、`python-runtime`、`ai-stage1`、`ai-stage2` 在配置加载期仅校验目标 `BASE_URL`，账号凭据/项目 ID/公网端口由对应 spec（`beforeAll` 等）显式校验失败；`run-sharing`、`ai-context`、`ai-output`、`ai-python`、`ai-tab-completion` 在配置加载期同时校验目标 URL 与凭据/授权参数；`playwright.multi-account-cloud.config.ts` 缺 `MANAO_MULTI_ACCOUNT_BASE_URL` 时在 spec 内全部显式 skip 并标注 `NOT_RUN` |

## 测试产物输出位置

- Playwright 默认测试产物输出到 `poc4/frontend/test-results/`（已在 `poc4/frontend/.gitignore` 忽略）。当前全部 22 份配置均使用 `list` reporter（`playwright.ai-stage4.config.ts` 继承 `playwright.ai-terminal-settlement.config.ts` 的 `list` reporter），默认运行不生成 HTML 报告；仅显式指定 `--reporter=html` 时输出到同样被忽略的 `poc4/frontend/playwright-report/`。
- 早期浏览器测试 `spike.spec.ts`、`stage1.spec.ts` 至 `stage5.spec.ts` 的新截图使用 `testInfo.outputPath(...)`，写入每次测试独立的 `test-results/` 子目录，不写回历史证据目录；需要长期留存时按实际场景审核后归档，不自动覆盖已有验收附件。
- 指定了独立 `outputDir` 的配置：
  - `playwright.project-deletion.config.ts` → `test-results/project-deletion-ui`
  - `playwright.run-sharing.config.ts` → `test-results/run-sharing`
  - `playwright.ai-terminal-settlement.config.ts` → `test-results/ai-terminal-settlement`
  - `playwright.ai-stage4.config.ts` → `test-results/ai-stage4`
  - `playwright.node-runtime.config.ts` → `MANAO_NODE_BROWSER_OUTPUT`（默认 `test-results/node-runtime`）
- 特殊输出路径注意：
  - `tests/visual/ai-ui.spec.ts`（`playwright.ai-ui.config.ts`）运行时会把截图写入 `docs/topics/ai-ui/evidence/screenshots/`，将直接覆盖既有历史截图，非视觉证据更新场景请勿运行。
  - `tests/e2e/ai-terminal-settlement.spec.ts` 的日志校验读取 `MANAO_AI_LOCAL_EVIDENCE_DIR`（未设置时默认回退到仓库根 `.superpowers/sdd/2026-10-25-ai-terminal-settlement-implementation-plan`，已被根 `.gitignore` 忽略）。

## 文档入口

- [项目文档导航](../../docs/README.md)（按问题查找与全专题索引）
- [项目进度](../../docs/what-we-have-done.md)（当前交付结论与证据入口）
- [协作与验证指南](../../docs/development-guide.md)（修改、测试、运行环境与清理约定）
- [前端变更与历史交付记录](../../docs/topics/ai-ui/evidence/frontend-change-record.md)（原 `poc4/frontend/README.md` 完整正文）
- [历史归档说明](../../docs/archive/README.md) 与 [早期工作台资料](../../docs/archive/early-workbench/)（阶段 0–6 历史设计、计划与证据）
- [6B 部署与维护手册](../deploy/6b/README.md)（前端生产镜像部署与维护入口）
```

- [ ] **Step 2: 核对新 README 编码为 UTF-8 无 BOM 且工作区为 CRLF**

```powershell
node -e "const fs=require('fs'),b=fs.readFileSync('poc4/frontend/README.md');console.log({bytes:b.length,lines:b.toString('utf8').split(/\r?\n/).length,bom:b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf,crlf:b.includes(Buffer.from('\r\n')),bareLf:b.toString('binary').replace(/\r\n/g,'').includes('\n')})"
```

Expected: `bom: false`, `crlf: true`, `bareLf: false`, `lines <= 150`。若 `bareLf: true`，先用 Node 统一转为 `\r\n`（UTF-8 无 BOM）再继续。

---

### Task 5: 提交二（后半）—— 更新 `docs/README.md`、全量校验与提交

**Files:**
- Modify: `docs/README.md:19,39,51,96`

**Interfaces:**
- Consumes: Task 2 的 `$Move4`、Task 3 改写后的 4 份文件与 Task 4 新建的 `poc4/frontend/README.md`。
- Produces: 提交二完整改动并通过 `verify-stage4.mjs $Base4 final-staged $Move4` / `final $Move4` 与 `lychee` 全部检查。

- [ ] **Step 1: 精确更新 `docs/README.md` 四处内容（保持 UTF-8 无 BOM 与 CRLF 行尾）**

1. **第 19 行（常用入口 —— 保留指向新 `poc4/frontend/README.md`）**：
   - 原文：
     ```markdown
     | 前端启动、回归与界面变更记录 | [Frontend README](../poc4/frontend/README.md) |
     ```
   - 改为：
     ```markdown
     | 前端启动、常用命令、环境文件与测试套件 | [Frontend README](../poc4/frontend/README.md) |
     ```
2. **第 39 行（专题索引 `ai-ui` 行 —— 证据入口改指迁移后的记录）**：
   - 原文：
     ```markdown
     | [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](../poc4/frontend/README.md) | [发布章节](../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |
     ```
   - 改为：
     ```markdown
     | [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](topics/ai-ui/evidence/frontend-change-record.md) | [发布章节](../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |
     ```
3. **第 51 行（专题索引 `codebase-organization` 行 —— 补入阶段四计划链接）**：
   - 在 `[阶段三计划](topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md)` 后追加：
     ```markdown
     、[阶段四计划](topics/codebase-organization/plans/2026-11-30-codebase-organization-stage4.md)
     ```
4. **第 96 行末尾（「历史路径对照表」新增一行）**：
   - 追加：
     ```markdown
     | `poc4/frontend/README.md`（阶段四之前的历史记录正文） | [`docs/topics/ai-ui/evidence/frontend-change-record.md`](topics/ai-ui/evidence/frontend-change-record.md)（原路径现为精简模块 README） |
     ```

- [ ] **Step 2: 显式暂存 6 份目标文件并逐条核对提交前全量校验（`final-staged` + `git diff --cached --check` + `lychee` 离线全库与锚点校验）**

```powershell
git add `
  poc4/frontend/README.md `
  docs/topics/ai-ui/evidence/frontend-change-record.md `
  docs/README.md `
  docs/what-we-have-done.md `
  docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md `
  poc4/deploy/ai-context/README.md
if ($LASTEXITCODE -ne 0) { throw "git add failed" }

git status --short

git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw "git diff --cached --check failed" }

node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs" $Base4 final-staged $Move4
if ($LASTEXITCODE -ne 0) { throw "verify-stage4 final-staged failed" }

$mdFiles = (git ls-files "*.md") | Where-Object { $_ -notmatch '^(\.codex/skills/|poc4/backend/src/main/resources/workspace-template-|poc4/frontend/tests/fixtures/)' }
lychee --offline --no-progress --exclude "shilizhengnanren@126\.com" @mdFiles
if ($LASTEXITCODE -ne 2) { throw "Expected full-repo lychee exit code 2 (11 baseline errors), got $LASTEXITCODE" }

lychee --offline --include-fragments --no-progress `
  poc4/frontend/README.md `
  docs/topics/ai-ui/evidence/frontend-change-record.md `
  docs/README.md `
  docs/what-we-have-done.md `
  docs/topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md `
  poc4/deploy/ai-context/README.md
if ($LASTEXITCODE -ne 0) { throw "6-file lychee --include-fragments failed with exit $LASTEXITCODE" }
```

Expected:
1. `git status --short` 仅列出 6 个已暂存文件：`A  poc4/frontend/README.md` 与 5 个 `M` 文件（无未暂存修改或未跟踪文件）。
2. `git diff --cached --check` 无输出且退出码 `0`。
3. `verify-stage4.mjs $Base4 final-staged $Move4` 全部项目 PASS，末行 `全部通过`，退出码 `0`。
4. 全库 `lychee --offline` 报告 `Errors` 恰好为 `11`（分布在既有的 6 个输入文件，与 `EXPECTED_BROKEN_RESOLVED` 完全一致，退出码为 `2`，零新增坏链）。
5. 6 份变更/新增文件的 `lychee --offline --include-fragments` 报告 `0 Errors`，退出码 `0`（证明全部相对路径及 `#ai-界面本地交付2026-10-20`、`#53-thinkrail-界面实际前端发布2026-10-20` 等中文锚点全部有效）。

- [ ] **Step 3: 提交（提交二）并复核 `HEAD`**

```powershell
git commit -m "docs: 重写精简前端 README 并同步迁移记录与全仓库链接"
if ($LASTEXITCODE -ne 0) { throw "commit 2 failed" }

node "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/verify-stage4.mjs" $Base4 final $Move4
if ($LASTEXITCODE -ne 0) { throw "verify-stage4 final failed" }

git status --short
git log -n 2 --oneline --stat
```

Expected: `verify-stage4.mjs $Base4 final $Move4` 全部 PASS，末行 `全部通过`，退出码 `0`；`git status --short` 无输出；最近两个提交清晰分为提交一（`$Move4`，纯 `git mv`）与提交二（链接改写、新 README 与导航同步）。

---

### Task 6: 阶段四的 PR 与收尾

**Files:** 无仓库内文件改动（PR 说明写到仓库外临时文件 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/pr-stage4-body.md`）。

**Interfaces:**
- Consumes: Task 2（`$Move4`）与 Task 5 产生的两个提交。
- Produces: 一个待用户确认合并的 PR（仅在用户授权推送/开 PR 后执行）。

- [ ] **Step 1: 合并前在途分支确认（§8、§10 第 3 项）**

推送/开 PR 前再次确认没有未合入的在途分支仍在修改旧 `poc4/frontend/README.md`。

- [ ] **Step 2: 推送分支并创建 PR（按用户授权执行，不使用 heredoc）**

将 PR 说明写入 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/pr-stage4-body.md`（UTF-8 无 BOM），然后执行：

```powershell
git push -u origin Chocologication/frontend_readme
if ($LASTEXITCODE -ne 0) { throw "git push failed" }
gh pr create --base master --head Chocologication/frontend_readme `
  --title "docs: 阶段四拆分前端 README 与历史变更记录" `
  --body-file "C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/pr-stage4-body.md"
if ($LASTEXITCODE -ne 0) { throw "gh pr create failed" }
gh pr view --json url,number --jq '"#" + (.number|tostring) + " " + .url'
```

PR 说明必须按 §9 口径逐项写明验证结果：
- 提交一 `$Move4` 纯移动与 100% rename 识别：PASS
- 提交二 `verify-stage4.mjs <BASE4> final <MOVE4>`（父提交链与 R100 完整、全仓库零波及、39 份受保护文件三口径与行尾不变、4 份历史/证据文件工作区与 Git blob 双口径遮罩 URL 逐字节一致、`docs/README.md` 精确四处变更可逆回退、全库旧 README 入链归属唯一、编码无 BOM、坏链集合维持 11 条）：PASS
- `lychee --offline` 全库 11 条既有坏链零新增（exit 2）& 6 份变更/新增文件 `--include-fragments` 0 错误（exit 0）：PASS
- 前端构建/单测/边界检查/Playwright 套件、后端测试、视觉测试 `tests/visual/ai-ui.spec.ts`、镜像构建、云端部署/数据库/真实模型：NOT_RUN（阶段四仅修改 6 份 Markdown 文档，未触碰任何源码、配置、依赖或运行环境；`ai-ui.spec.ts` 运行会覆写历史截图）。
- 合并方式提醒：按 §7 第 6 条以 **merge commit** 合入，**不 squash**，保留提交一的 100% `git mv` 历史。

- [ ] **Step 3: 收尾边界**

- **不自行合并**：PR 合并由用户决定。
- **合并后进度页记录（§8）**：待用户合并本 PR 后，再在 `docs/what-we-have-done.md`「最近一次整合与清理」下追加阶段四合入记录（记录实际 PR 编号与合并提交 SHA）。
- **清理临时脚本**：待独立复审与 PR 验证全部结束后，删除 `C:/Users/shili/AppData/Local/Temp/manao-reorg-stage4/` 临时目录，不留临时文件在仓库内。
