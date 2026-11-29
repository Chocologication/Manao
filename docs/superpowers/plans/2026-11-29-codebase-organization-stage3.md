# 代码库整理：阶段三（文档合并为一棵树）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将分散在 `docs/`、`poc4/docs/` 和 `.superpowers/sdd/` 的全部文档合并为 `docs/` 下一棵按「现行 / 专题（`topics/`）/ 归档（`archive/`）」分层的文档树，并在独立提交中完成全仓库相对链接、导航页、忽略规则与 3 处代码/清单路径的同步改写，形成一个可独立评审、回滚的 PR。

**Architecture:** 严格遵循设计文档 §7 第 6 条与 §8.3 的「两提交」拆分：
- **提交一（纯移动）**：只运行 `git mv` 将全部待迁移文档移入目标位置（`poc4/docs/README.md` 不在此提交删除，也不修改任何文件内容），使 Git Rename Detection 对所有移动文件保持 100% 相似度，`git log --follow` 与 `git blame` 不中断。
- **提交二（改写与并入）**：将 `poc4/docs/README.md` 内容并入 `docs/README.md` 与 `docs/archive/README.md` 后执行 `git rm poc4/docs/README.md`；用仓库外一次性脚本自动改写其余 95 份 Markdown 中的 447 条失效相对链接（仅当原链接在新位置解析不再指向目标时才改写；连同手工改写的 `docs/README.md` 36 条，共 96 份文件、483 条链接）；更新 `docs/what-we-have-done.md`、`AGENTS.md`、`.gitignore`、现行说明文字中的文档路径，以及 1 处视觉测试截图目录与 2 处部署清单注释。

**Tech Stack:** Git（`git mv`、`git rm`、`git ls-tree`、`git ls-files --eol`）、Node.js（仓库外一次性快照脚本 `stage3-snapshot.mjs`、迁移脚本 `stage3-move.mjs`、`stage3-rewrite-links.mjs` 与校验脚本 `verify-stage3.mjs`，不入库）、`lychee`（本机离线相对链接检查工具，仅传入已跟踪且非禁区的 Markdown 文件列表）。

**Spec:** `docs/superpowers/specs/2026-11-28-codebase-organization-design.md`（本次只实施其中的 §8.3，遵循 §6.2–§6.4 与 §7）

## Global Constraints

- 分支策略：从当前最新基线（已合入阶段一 PR #9、阶段二 PR #10 及本地忽略配置更新的当前分支 `Chocologication/docs-organization`，或按执行时约定的阶段三分支 `reorg/stage-3-docs-tree`）出发，在开始移动前记录起始提交 SHA 为 `BASE3`。
- 移动与改写必须分两个提交（§7 第 6 条）：提交一只做 `git mv`（零内容修改、零删除）；提交二做内容改写、新增 `docs/archive/README.md` 与删除 `poc4/docs/README.md`。PR 最终以 merge commit 方式合入，不 squash。
- 文件内容不丢（§7 第 1 条）：非 Markdown 文件的移动必须是 100% 相同的重命名（blob SHA 完全不变）。
- 证据只改链接目标（§7 第 2 条）：除手工重构的 `docs/README.md` 以及按 §8.3 点名改文字的 `docs/what-we-have-done.md`、`AGENTS.md` 和 5 份现行说明（不含 `poc4/frontend/README.md`，因其按 §8.4 在阶段四迁为历史证据记录，必须满足遮掉链接目标后与原文件逐字节相同）外，其余被改写的 Markdown 只允许改动 `[...](url)` 括号内 URL 自身的字节区间，**而且只在移动使原 URL 从新位置解析不再命中目标时才改**（例如 `poc4/docs/evidence/ai-stage3/acceptance.md` 第 11、13 行形如 `../../../../docs/research/...` 的跨层相对路径在新位置 `docs/topics/ai-stage3/evidence/acceptance.md` 仍解析到同一目标文件，保持原样不改）；将括号内 URL 字节遮罩后，改写前后的工作区文件必须逐字节相同（包括链接文本 `[...]`、括号内可选 title、内部换行及 CRLF/LF 行尾）。正文与反引号里的历史旧路径、JSON、日志、图片等附件一个字节都不动。
- 38 个内容被登记的文件一个字节都不能变（§7 第 3 条）：包括 23 个证据附件（含唯一被登记的 Markdown `operator-evidence-diff-report.md`）和 15 个代码与夹具文件，以及 C1 涉及的 `2026-09-26-python-runtime-review-fix-plan.md`。迁移前先采集这 39 个文件（及全量已跟踪文件）的工作区原始字节 SHA-256、工作区行尾类型（CRLF/LF/NONE）与入库 Git blob SHA-1 快照；迁移后两种口径及行尾类型必须 100% 保持原值。
- 现存 11 条坏链保持同集合（§7 第 2 条、§9）：不修复也不新增坏链；其中 3 条因源/目标相对位置变化而跟随改写链接目标，使它们仍指向新树中同一个缺失附件位置。
- 编码与行尾（§7 第 5、9 条）：生成或改写的文件保持 UTF-8 无 BOM，保留原有行尾（`poc4/maven-runner/README.md` 等原本是 LF 的保持 LF，其余 CRLF 的保持 CRLF）；不修改 `.gitattributes`。整理后最长相对路径不超过 130 字符（实测最长 126 字符）。
- 链接改写禁区（§7 第 8 条）：覆盖全仓库已跟踪 Markdown，但严禁触碰 `poc4/backend/src/main/resources/workspace-template-*`、`poc4/frontend/tests/fixtures/` 和 `.codex/skills/`。
- 两份验收日志保护（§7 第 7 条）：`docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/live-ui-resume4-run.log` 与 `docs/topics/stage-6b/evidence/recheck-20260920/lifecycle.log` 必须全程留在 Git 索引中，不被 `*.log` 忽略规则吞掉。
- 不运行 `poc4/frontend/tests/visual/ai-ui.spec.ts`（§8.3）：只核对它拼接的新截图目录在磁盘上存在，不运行该套件，以免重写证据目录里的截图。
- 不触碰线上（§7 第 10 条）：不部署、不迁移数据库、不连接运行库、不调用模型。

## Review Focus

- 提交一若混入 `poc4/docs/README.md` 的删除或任何文件改写，Git 可能把删除的文件误判为某个新建/改写文件的 rename 来源。合理预期是：提交一与 `BASE3` 比对时，所有变化路径的 blob SHA 100% 一致，新增为 0，删除为 0。→ Task 2 Step 4 断言提交一全部移动路径的 `before.get(oldPath) === after.get(newPath)`。
- 链接改写脚本若破坏了 Markdown 锚点（`#section`）、目录尾部斜杠（`/`）、链接标题、括号内 title 或行尾换行符（CRLF vs LF），或改写了在新位置依然能解析到同一目标的相对链接（如 `ai-stage3/acceptance.md:11,13`），会违反 §7 第 2 条。合理预期是：先判断原 URL 从新位置解析是否仍命中新目标，仍命中则不改；替换与遮罩都只作用在 `](...)` 内的 URL 字节区间（保留 `](`、可选 `"title"` 与 `)`），且遮掉 URL 后工作区原始字节（含 CRLF/LF 行尾）与移动前快照逐字节相等。→ Task 3 Step 1 与 Task 1 Step 3 在 `stage3-rewrite-links.mjs` 和 `verify-stage3.mjs` 中强制校验。
- 38 个被验收记录登记摘要的文件（尤其是 `operator-evidence-diff-report.md`）或 C1 计划文件 `2026-09-26-python-runtime-review-fix-plan.md` 在 `core.autocrlf=true` 下若只比对 Git blob SHA，无法证明工作区 CRLF 字节未漂移。合理预期是：在 Task 1 移动前先用 `stage3-snapshot.mjs` 保存全量已跟踪文件的工作区字节 SHA-256、行尾类型（CRLF/LF）与 Git blob SHA-1 快照；迁移后双口径及行尾快照 100% 一致，且白名单正文的修改逐行精确匹配预期差异。→ Task 1 Step 3 与 Task 4 Step 7 逐一校验。
- `.gitignore` 更新时删掉了 `!docs/**/*.log` 或未正确豁免迁入 `docs/topics/` 与 `docs/archive/` 的两份 `.log` 证据，或漏加 `/.superpowers/`。合理预期是：`git ls-files -ci --exclude-standard` 仍为空，`git check-ignore -v` 显示两份日志命中 `!docs/**/*.log` 否定规则，且 `.superpowers/` 被忽略。→ Task 4 Step 5 专项校验。
- `poc4/frontend/tests/visual/ai-ui.spec.ts:5` 此时仍在 `poc4/frontend/` 下（阶段五才提升到顶层），若误写成阶段五的 `resolve('..', 'docs/topics/ai-ui/evidence/screenshots')` 会指向不存在的 `poc4/docs/topics/...`。合理预期是：阶段三相对于 `poc4/frontend` 向上两级 `resolve('..', '..', 'docs/topics/ai-ui/evidence/screenshots')`，解析出的目录在磁盘上真实存在且包含既有 8 张截图。→ Task 4 Step 6 用 Node 单行命令实测解析路径存在。

---

### Task 1: 基线核对与仓库外迁移/校验脚本准备

**Files:**
- Create（仓库外临时目录，不入库）:
  - `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-map.mjs`（路径映射纯函数与常量表）
  - `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-snapshot.mjs`（移动前采集全量跟踪文件的工作区原始字节 SHA-256、行尾类型、遮罩 URL 后的工作区字节 SHA-256 及入库 Git blob SHA-1 快照，输出 `baseline-snapshot.json`）
  - `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-move.mjs`（提交一的 `git mv` 执行器）
  - `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-rewrite-links.mjs`（提交二的 Markdown 链接自动改写器）
  - `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs`（提交一、提交二双阶段只读校验器，同时校验 Git 树与工作区快照）
- Create（入库，若在独立计划提交中保存）:
  - `docs/superpowers/plans/2026-11-29-codebase-organization-stage3.md`（本计划文件；随 `codebase-organization` 专题在 Task 2 一起迁往 `docs/topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md`）

**Interfaces:**
- Produces:
  - `stage3-map.mjs` 导出：
    - `mapPath(oldPath: string): string` —— 将阶段三之前的仓库相对路径映射为阶段三之后的目标相对路径（`poc4/docs/README.md` 映射为 `'docs/README.md'` 供链接改指使用；不移动的路径原样返回）。
    - `mapDir(oldDir: string, trackedFiles: string[]): string | undefined` —— 若目录下全部文件在阶段三迁往同一目标目录前缀，返回该新目录前缀；若目录被拆散（如 `docs/superpowers/plans`），返回 `undefined`。
    - `MOVES(trackedFiles: string[]): Array<[oldPath: string, newPath: string]>` —— 返回除 `poc4/docs/README.md` 外所有 `mapPath(p) !== p` 的有序二元组列表。
    - `maskUrlSpans(text: string): string` —— 仅将 Markdown 中非代码块、非行内反引号内的相对链接 URL 字节区间替换为固定占位符 `__REL_URL__`，完整保留 `[...]` 链接标题、`](./` 外的括号、` "title"` 以及链接内部的所有换行符。

- [ ] **Step 1: 确认工作区干净并记录起始基线 `$Base3`**

```powershell
git status --short -b
$Base3 = (git rev-parse HEAD).Trim()
$Base3
```

Expected: `git status --short` 无未提交脏改动（若本计划文件 `docs/superpowers/plans/2026-11-29-codebase-organization-stage3.md` 刚写好，先提交：`git add docs/superpowers/plans/2026-11-29-codebase-organization-stage3.md; git commit -m "docs(plan): 新增阶段三文档整理实施计划"`，再运行 `$Base3 = (git rev-parse HEAD).Trim()` 记录完整 SHA）。若需切出专门的 PR 分支 `reorg/stage-3-docs-tree`，在 `$Base3` 上执行 `git switch -c reorg/stage-3-docs-tree`。

- [ ] **Step 2: 编写路径映射模块 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-map.mjs`**

完全覆盖设计文档 §6.2–§6.4 的归属对照表（包括 `codebase-organization` 专题下的设计文档与全部计划文档）：

```js
// stage3-map.mjs
export const TOPICS = [
  ['pi-stage1', 'ai-stage1'],
  ['ai-revision-availability', 'ai-stage1'],
  ['pi-stage2', 'ai-stage2'],
  ['run-recovery-contract', 'ai-stage2'],
  ['pi-stage4', 'ai-stage4'],
  ['ai-conversation-context', 'ai-context'],
  ['ai-tool-result-display', 'ai-context'],
  ['ai-streaming-reasoning', 'ai-output'],
  ['ai-thinkrail', 'ai-ui'],
  ['ai-terminal-settlement', 'ai-terminal-settlement'],
  ['ai-image-input', 'ai-image-input'],
  ['ai-python', 'ai-python-environment'],
  ['ai-tab-completion', 'ai-tab-completion'],
  ['run-result-sharing', 'run-result-sharing'],
  ['multi-account', 'multi-account'],
  ['java-', 'java-runtime'],
  ['python-', 'python-runtime'],
  ['stage6b', 'stage-6b'],
  ['stage6-reliable', 'stage-6a'],
  ['poc4-mvp', 'stage-6a'],
  ['codebase-organization', 'codebase-organization'],
];

export const SINGLE = {
  'docs/Manao-Projects-goal.md': 'docs/project-goal.md',
  'docs/Manao_PRD_V4-0.md': 'docs/product/prd-v4.0.md',
  'docs/Manao_PRD_V4-0-diagrams.md': 'docs/product/prd-v4.0-diagrams.md',
  'docs/Claude-Advices.md': 'docs/archive/poc-advice/Claude-Advices.md',
  'docs/Codex-Advices.md': 'docs/archive/poc-advice/Codex-Advices.md',
  'docs/Stage6-Infrastructure-Status.md': 'docs/topics/stage-6b/infrastructure.md',
  'docs/Stage6A-Evolution-Timeline.md': 'docs/topics/stage-6a/evolution-timeline.md',
  'docs/Stage6A-Current-Facts.md': 'docs/topics/stage-6a/evidence/current-facts.md',
};

export const GUIDES = [
  'ai-tab-completion',
  'assistant-studio',
  'node-runtime',
  'run-result-sharing',
];

const SP = /superpowers\/(specs|plans)\/(.*)$/;

export function topicOfName(name) {
  const found = TOPICS.find(([k]) => name.includes(k));
  return found ? found[1] : null;
}

export function mapPath(p) {
  if (p.startsWith('poc4/docs/evidence/')) {
    const rest = p.slice('poc4/docs/evidence/'.length);
    const i = rest.indexOf('/');
    if (i > 0) return `docs/topics/${rest.slice(0, i)}/evidence/${rest.slice(i + 1)}`;
  }
  for (const g of GUIDES) {
    if (p === `poc4/docs/${g}.md`) return `docs/topics/${g}/guide.md`;
  }
  if (p === 'poc4/docs/README.md') return 'docs/README.md';
  if (p.startsWith('docs/old_docs/poc4/')) {
    return `docs/archive/early-workbench/${p.slice('docs/old_docs/poc4/'.length)}`;
  }
  if (p.startsWith('.superpowers/sdd/')) {
    return `docs/archive/sdd-reports/${p.slice('.superpowers/sdd/'.length)}`;
  }
  const m = SP.exec(p);
  if (m && (p.startsWith('docs/superpowers/') || p.startsWith('docs/old_docs/superpowers/'))) {
    const [, kind, name] = m;
    if (name.includes('poc2')) return `docs/archive/poc2/${name}`;
    const t = topicOfName(name);
    if (!t) throw new Error(`未映射的 superpowers 文档: ${p}`);
    return `docs/topics/${t}/${kind}/${name}`;
  }
  if (SINGLE[p]) return SINGLE[p];
  return p;
}

export function mapDir(d, trackedFiles) {
  let prefix = null;
  for (const f of trackedFiles) {
    if (!f.startsWith(`${d}/`)) continue;
    const n = mapPath(f);
    const rest = f.slice(d.length + 1);
    if (!n.endsWith(`/${rest}`)) return undefined;
    const p = n.slice(0, n.length - rest.length - 1);
    if (prefix === null) prefix = p;
    else if (prefix !== p) return undefined;
  }
  return prefix ?? undefined;
}

export function MOVES(trackedFiles) {
  const out = [];
  for (const f of trackedFiles) {
    if (f === 'poc4/docs/README.md') continue;
    const n = mapPath(f);
    if (n !== f) out.push([f, n]);
  }
  return out;
}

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

// 仅定位并遮罩 ](...) 中 URL 自身的字节区间，不遮罩链接文本 [...]、括号内可选 title 或换行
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

- [ ] **Step 2b: 编写并运行移动前工作区快照脚本 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-snapshot.mjs`**

在任何文件移动前，采集 `$Base3` 工作区全部已跟踪文件的原始字节 SHA-256、LF 归一化字节 SHA-256、Git blob SHA-1、工作区行尾类型（CRLF/LF/NONE）以及 Markdown 遮罩 URL 后的工作区字节 SHA-256，写入 `baseline-snapshot.json`：

```js
// stage3-snapshot.mjs —— 用法: node stage3-snapshot.mjs <base3-sha>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { detectEol, maskUrlSpans, findRelativeUrlSpans } from './stage3-map.mjs';

const [base] = process.argv.slice(2);
if (!base) {
  console.error('用法: node stage3-snapshot.mjs <base3-sha>');
  process.exit(2);
}
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const head = git('rev-parse', 'HEAD').trim();
if (head !== base) {
  console.error(`当前 HEAD (${head}) 与传入的基线 (${base}) 不一致，请在移动前采集快照`);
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
  const entry = {
    blobSha,
    workSha256: sha256(workBuf),
    lfSha256: sha256(lfBuf),
    eol: detectEol(workBuf),
    bytes: workBuf.length,
  };
  if (p.endsWith('.md')) {
    const rawText = workBuf.toString('utf8');
    const maskedText = maskUrlSpans(rawText);
    entry.maskedWorkSha256 = sha256(Buffer.from(maskedText, 'utf8'));
    entry.relUrls = findRelativeUrlSpans(rawText).map((s) => s.innerUrl);
  }
  files[p] = entry;
}

const outPath = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'baseline-snapshot.json');
writeFileSync(outPath, JSON.stringify({ base, capturedAt: new Date().toISOString(), files }, null, 2), 'utf8');
console.log(`已保存 ${Object.keys(files).length} 个文件的工作区双口径与行尾快照 -> ${outPath}`);
```

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-snapshot.mjs" $Base3`
Expected: 输出 `已保存 1334 个文件的工作区双口径与行尾快照`（或含本计划文件为 `1335 个文件`）。

- [ ] **Step 3: 编写校验脚本 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs`**

该脚本读取 `baseline-snapshot.json` 并支持四种模式（提交前与提交后均可运行）：
- `node verify-stage3.mjs $Base3 move-staged` / `node verify-stage3.mjs $Base3 move` —— 分别在提交一 `git commit` 前（读暂存区 `git ls-files --stage`）和提交后（读 `HEAD`）校验纯移动：移动文件数 >= 316、零新增、零删除、所有路径的 Git blob SHA、工作区字节 SHA-256 及工作区行尾与快照 100% 一致、`poc4/docs/README.md` 仍在原位。
- `node verify-stage3.mjs $Base3 final-staged` / `node verify-stage3.mjs $Base3 final` —— 分别在提交二 `git commit` 前（读暂存区）和提交后（读 `HEAD`）校验最终状态（§7 第 1、2、3、7、8、9 条及 §8.3 全部验收条件，包括：工作区与暂存区零未暂存差异、39 个受保护文件双口径 SHA-256 与行尾保留、白名单与两处部署清单预期修改的**正向存在断言 + 回退后字节比对**、以及**全仓库每条相对链接的实际解析目标/查询参数/锚点与基线映射后的预期目标逐条精确一致**）。

```js
// verify-stage3.mjs —— 用法: node verify-stage3.mjs <base3-sha> <move|move-staged|final|final-staged>
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { mapPath, mapDir, MOVES, detectEol, maskUrlSpans, findRelativeUrlSpans } from './stage3-map.mjs';

const [base, mode] = process.argv.slice(2);
if (!base || !['move', 'move-staged', 'final', 'final-staged'].includes(mode)) {
  console.error('用法: node verify-stage3.mjs <base3-sha> <move|move-staged|final|final-staged>');
  process.exit(2);
}
const isStaged = mode.endsWith('-staged');
const phase = mode.replace(/-staged$/, '');

const scriptDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const snapPath = path.join(scriptDir, 'baseline-snapshot.json');
if (!existsSync(snapPath)) {
  console.error(`缺少移动前工作区快照: ${snapPath}`);
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
if (snapshot.base !== base) {
  console.error(`快照基线 (${snapshot.base}) 与传入基线 (${base}) 不一致`);
  process.exit(2);
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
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

const fail = [];
function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  const ok = a === e;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n    实际: ${a}\n    期望: ${e}`}`);
  if (!ok) fail.push(name);
}

// Staged 模式下强制校验工作区与暂存区无未暂存差异、无未跟踪文件；非 Staged 模式下强制校验 git status --short 为空
if (isStaged) {
  const unstaged = git('diff', '--name-only', '-z').split('\0').filter(Boolean);
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
  eq('暂存区与工作区无未暂存差异且无未跟踪文件', [...unstaged, ...untracked], []);
} else {
  const statusOut = git('status', '--short').trim();
  eq('提交后工作区与暂存区完全干净', statusOut, '');
}

const before = treeFromRev(base);
const after = isStaged ? treeFromIndex() : treeFromRev('HEAD');
const baseFiles = [...before.keys()].sort();
const baseFileSet = new Set(baseFiles);
const baseDirSet = new Set();
for (const f of baseFiles) {
  let d = path.posix.dirname(f);
  while (d && d !== '.') {
    baseDirSet.add(d);
    d = path.posix.dirname(d);
  }
}
const moves = MOVES(baseFiles);
const moveMap = new Map(moves);

if (phase === 'move') {
  eq('待移动文件数 (>=316)', moves.length >= 316, true);
  eq('总跟踪文件数保持不变', after.size, before.size);
  const wrongMoved = [];
  for (const [oldP, newP] of moves) {
    const snap = snapshot.files[oldP];
    if (after.has(oldP)) wrongMoved.push(`旧路径仍在: ${oldP}`);
    if (!after.has(newP)) wrongMoved.push(`新路径缺失: ${newP}`);
    else {
      if (before.get(oldP) !== after.get(newP)) wrongMoved.push(`blob 变化: ${oldP} -> ${newP}`);
      const workBuf = readFileSync(newP);
      if (sha256(workBuf) !== snap.workSha256) wrongMoved.push(`工作区字节变化: ${oldP} -> ${newP}`);
      if (detectEol(workBuf) !== snap.eol) wrongMoved.push(`工作区行尾变化: ${oldP} -> ${newP}`);
    }
  }
  eq('全部移动文件 100% blob、工作区字节与行尾一致且旧路径清空', wrongMoved, []);
  const untouchedDiff = [];
  for (const [oldP, sha] of before.entries()) {
    if (moveMap.has(oldP)) continue;
    if (after.get(oldP) !== sha) untouchedDiff.push(oldP);
  }
  eq('未移动文件（含 poc4/docs/README.md）零变化', untouchedDiff, []);
  console.log(fail.length ? `\n${fail.length} 项未通过` : '\n全部通过');
  process.exit(fail.length ? 1 : 0);
}

// phase === 'final'
// 1. 检查旧目录已无任何跟踪文件
const oldPrefixes = ['docs/superpowers/', 'docs/old_docs/', 'poc4/docs/', '.superpowers/'];
const lingering = [...after.keys()].filter((p) => oldPrefixes.some((pre) => p.startsWith(pre)));
eq('docs/superpowers/、docs/old_docs/、poc4/docs/、.superpowers/ 已无跟踪文件', lingering, []);

// 2. 新增与删除核对：除移动外，只允许删除 poc4/docs/README.md，只允许新增 docs/archive/README.md
const expectedAfterPaths = new Set();
for (const oldP of baseFiles) {
  if (oldP === 'poc4/docs/README.md') continue;
  expectedAfterPaths.add(moveMap.get(oldP) ?? oldP);
}
expectedAfterPaths.add('docs/archive/README.md');
const unexpectedAdded = [...after.keys()].filter((p) => !expectedAfterPaths.has(p)).sort();
const unexpectedMissing = [...expectedAfterPaths].filter((p) => !after.has(p)).sort();
eq('最终文件集合无意外新增路径', unexpectedAdded, []);
eq('最终文件集合无意外缺失路径', unexpectedMissing, []);

// 3. 非 Markdown 文件及禁区文件必须 100% 保持原 blob、工作区字节与行尾；被修改的 4 个非 Markdown 文件做精确替换正向 + 回退校验
const ALLOWED_NON_MD_MODIFIED = new Set([
  '.gitignore',
  'poc4/frontend/tests/visual/ai-ui.spec.ts',
  'poc4/deploy/6b/configmap.yaml',
  'poc4/deploy/ai-stage1/development-network-policy.yaml',
]);
const nonMdChanged = [];
const forbiddenZoneTouched = [];
for (const oldP of baseFiles) {
  if (oldP === 'poc4/docs/README.md') continue;
  const newP = moveMap.get(oldP) ?? oldP;
  const snap = snapshot.files[oldP];
  const oldSha = before.get(oldP);
  const newSha = after.get(newP);
  const workBuf = readFileSync(newP);
  const workChanged = sha256(workBuf) !== snap.workSha256 || detectEol(workBuf) !== snap.eol;
  if (
    newP.startsWith('poc4/backend/src/main/resources/workspace-template-') ||
    newP.startsWith('poc4/frontend/tests/fixtures/') ||
    newP.startsWith('.codex/skills/')
  ) {
    if (oldSha !== newSha || workChanged) forbiddenZoneTouched.push(newP);
  }
  if (!newP.endsWith('.md') && !ALLOWED_NON_MD_MODIFIED.has(newP)) {
    if (oldSha !== newSha || workChanged) nonMdChanged.push(newP);
  }
}
eq('禁区目录（模板、前端 fixtures、.codex/skills）零改动', forbiddenZoneTouched, []);
eq('除点名的 4 个非 Markdown 文件外其余非 Markdown 100% 零改动（含工作区字节）', nonMdChanged, []);

// 对 3 个代码/部署清单文件做正向存在断言 + 逆向替换后工作区字节与快照 100% 相等校验
const EXACT_NON_MD_EDITS = [
  [
    'poc4/frontend/tests/visual/ai-ui.spec.ts',
    "const screenshots = resolve('..', 'docs/evidence/ai-ui/screenshots');",
    "const screenshots = resolve('..', '..', 'docs/topics/ai-ui/evidence/screenshots');",
  ],
  [
    'poc4/deploy/6b/configmap.yaml',
    '#   poc4/docs/evidence/stage-6b/acceptance.md). This manifest ships the accepted',
    '#   docs/topics/stage-6b/evidence/acceptance.md). This manifest ships the accepted',
  ],
  [
    'poc4/deploy/ai-stage1/development-network-policy.yaml',
    '#      poc4/docs/evidence/ai-stage1/acceptance.md and is NOT_RUN until the cluster',
    '#      docs/topics/ai-stage1/evidence/acceptance.md and is NOT_RUN until the cluster',
  ],
];
const nonMdEditErrors = [];
for (const [fileP, oldStr, newStr] of EXACT_NON_MD_EDITS) {
  const text = readFileSync(fileP, 'utf8');
  if (!text.includes(newStr) || text.includes(oldStr)) {
    nonMdEditErrors.push(`${fileP}: 未包含新路径或仍残留旧路径`);
    continue;
  }
  const reverted = text.replace(newStr, oldStr);
  if (sha256(Buffer.from(reverted, 'utf8')) !== snapshot.files[fileP].workSha256) {
    nonMdEditErrors.push(`${fileP}: 回退预期单行修改后与基线工作区字节不一致`);
  }
}
eq('ai-ui.spec.ts、configmap.yaml 与 development-network-policy.yaml 均已精确完成修改且无多余差异', nonMdEditErrors, []);

// 4. 点名允许修改正文的 Markdown 白名单正向断言 + 回退后遮罩字节校验；其余 Markdown 仅遮罩 URL 字节后必须与快照逐字节一致且行尾不变
const ALLOWED_PROSE_MD = new Set([
  'AGENTS.md',
  'docs/README.md',
  'docs/what-we-have-done.md',
  'docs/topics/stage-6a/evolution-timeline.md',
  'docs/product/prd-v4.0-diagrams.md',
  'poc4/deploy/6b/README.md',
  'poc4/deploy/ai-stage1/README.md',
  'poc4/maven-runner/README.md',
]);

const EXPECTED_PROSE_REPLACEMENTS = {
  'docs/what-we-have-done.md': [
    [
      '从文档导航的“基础云环境与历史阶段”按需查阅。',
      '从文档导航的“专题索引”（`stage-6a` / `stage-6b`）与[历史归档说明](archive/README.md)按需查阅。',
    ],
  ],
  'docs/product/prd-v4.0-diagrams.md': [
    ['本文根据 `Manao_PRD_V4-0.md` 整理', '本文根据 `prd-v4.0.md` 整理'],
  ],
  'docs/topics/stage-6a/evolution-timeline.md': [
    ['[Stage6A-Current-Facts.md]', '[evidence/current-facts.md]'],
  ],
  'poc4/deploy/6b/README.md': [
    ['[poc4/docs/evidence/java-runtime/acceptance.md]', '[docs/topics/java-runtime/evidence/acceptance.md]'],
    ['[poc4/docs/evidence/python-runtime/acceptance.md]', '[docs/topics/python-runtime/evidence/acceptance.md]'],
  ],
  'poc4/deploy/ai-stage1/README.md': [
    ['[poc4/docs/evidence/ai-stage1/acceptance.md]', '[docs/topics/ai-stage1/evidence/acceptance.md]'],
  ],
  'poc4/maven-runner/README.md': [
    ['[poc4/docs/evidence/java-runtime/acceptance.md]', '[docs/topics/java-runtime/evidence/acceptance.md]'],
  ],
};

// 正向检查白名单中的每一项文字修改都确实已经执行
const missingProseEdits = [];
const agentsText = readFileSync('AGENTS.md', 'utf8');
const AGENTS_ADDED_LINE = '- 新设计写入 docs/topics/<专题>/specs/，新计划写入 docs/topics/<专题>/plans/。';
if (!agentsText.includes(AGENTS_ADDED_LINE)) {
  missingProseEdits.push('AGENTS.md 缺少新设计/新计划落位说明');
}
for (const [newP, pairs] of Object.entries(EXPECTED_PROSE_REPLACEMENTS)) {
  const t = readFileSync(newP, 'utf8');
  for (const [fromStr, toStr] of pairs) {
    if (!t.includes(toStr) || t.includes(fromStr)) {
      missingProseEdits.push(`${newP} 未完成替换: ${fromStr} -> ${toStr}`);
    }
  }
}
eq('AGENTS.md、what-we-have-done.md 及 5 份现行说明的指定文字替换全部正向落实', missingProseEdits, []);

const illegalMdProseDiff = [];
const eolChangedFiles = [];
for (const oldP of baseFiles) {
  if (oldP === 'poc4/docs/README.md') continue;
  const newP = moveMap.get(oldP) ?? oldP;
  const snap = snapshot.files[oldP];
  const workBuf = readFileSync(newP);
  if (detectEol(workBuf) !== snap.eol) {
    eolChangedFiles.push(`${newP} (${snap.eol} -> ${detectEol(workBuf)})`);
  }
  if (!oldP.endsWith('.md')) continue;
  if (sha256(workBuf) === snap.workSha256 && before.get(oldP) === after.get(newP)) continue;
  if (newP === 'docs/README.md') continue;

  let currentText = workBuf.toString('utf8');
  if (ALLOWED_PROSE_MD.has(newP)) {
    if (newP === 'AGENTS.md') {
      currentText = currentText.replace(/\r?\n- 新设计写入 docs\/topics\/<专题>\/specs\/，新计划写入 docs\/topics\/<专题>\/plans\/。/, '');
    } else {
      for (const [fromStr, toStr] of EXPECTED_PROSE_REPLACEMENTS[newP] ?? []) {
        currentText = currentText.split(toStr).join(fromStr);
      }
    }
  }
  const maskedHash = sha256(Buffer.from(maskUrlSpans(currentText), 'utf8'));
  if (maskedHash !== snap.maskedWorkSha256) {
    illegalMdProseDiff.push(newP);
  }
}
eq('全部存续文件的工作区行尾（CRLF/LF）与移动前快照 100% 一致', eolChangedFiles, []);
eq('Markdown 文件（含白名单回退预期替换后）仅遮罩 URL 字节区间后与工作区快照逐字节不变', illegalMdProseDiff, []);

// 5. 校验 38 个被登记摘要的文件 + C1 计划文件的双口径（工作区字节 SHA-256、LF SHA-256、Git blob SHA-1）及行尾 100% 不变
const REGISTERED_AND_C1 = [
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/all-test-projects-final-storage.json',
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/attempt-3-independent-verification.json',
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/database-after.tsv',
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/live-ui-incomplete-proof.json',
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/live-ui-receipt.json',
  'poc4/backend/src/main/resources/workspace-template-python-web/uv.lock',
  'poc4/backend/src/main/resources/workspace-template-python/uv.lock',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run1.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run2.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run3.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run4.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run5.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run6.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/browser-run7.txt',
  'poc4/docs/evidence/ai-stage2/archive-20261016/operator-evidence-diff-report.md',
  'poc4/docs/evidence/ai-stage2/archive-20261016/operator-run7-independent-1.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/operator-run7-independent-2.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/operator-run7-independent-3.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/run1-failure.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/run2-failure.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/run3-failure.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/run6-failure.json',
  'poc4/docs/evidence/ai-stage2/archive-20261016/run7-snapshots-diagnostic.jsonl',
  'poc4/docs/evidence/ai-stage2/run-recovery-20261017/browser.json',
  'poc4/docs/evidence/ai-stage2/run-recovery-20261017/run-authority-restored.png',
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
  'docs/old_docs/superpowers/plans/2026-09-26-python-runtime-review-fix-plan.md',
];
const regDiff = [];
for (const oldP of REGISTERED_AND_C1) {
  const newP = moveMap.get(oldP) ?? oldP;
  const snap = snapshot.files[oldP];
  const workBuf = readFileSync(newP);
  const lfBuf = Buffer.from(workBuf.toString('binary').replace(/\r\n/g, '\n'), 'binary');
  if (
    before.get(oldP) !== after.get(newP) ||
    sha256(workBuf) !== snap.workSha256 ||
    sha256(lfBuf) !== snap.lfSha256 ||
    detectEol(workBuf) !== snap.eol
  ) {
    regDiff.push(`${oldP} -> ${newP}`);
  }
}
eq('38 个登记摘要文件与 C1 计划文件的 Git blob、工作区 SHA-256、LF SHA-256 及行尾 100% 不变', regDiff, []);

// 6. 校验 ai-stage3/acceptance.md 第 11、13 行仍有效的原链接未被无谓改写
const stage3AccText = readFileSync('docs/topics/ai-stage3/evidence/acceptance.md', 'utf8');
eq(
  'ai-stage3/evidence/acceptance.md 中仍有效的 ../../../../docs/research/... 链接保持原样未改',
  [
    stage3AccText.includes('](../../../../docs/research/2026-10-13-pi-minimal-integration-implementation-slicing.md)'),
    stage3AccText.includes('](../../../../docs/research/2026-10-13-ai-integration-framework-evaluation.md)'),
  ],
  [true, true]
);

// 7. 校验两份验收日志与 .gitignore
const LOG1 = 'docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/live-ui-resume4-run.log';
const LOG2 = 'docs/topics/stage-6b/evidence/recheck-20260920/lifecycle.log';
eq('两份验收日志均在新位置被跟踪', [after.has(LOG1), after.has(LOG2)], [true, true]);
const stillIgnored = git('ls-files', '-ci', '--exclude-standard', '-z').split('\0').filter(Boolean);
eq('git ls-files -ci --exclude-standard 为空', stillIgnored, []);
const gi = readFileSync('.gitignore', 'utf8').split(/\r?\n/);
eq('.gitignore 含 /.superpowers/ 且含 !docs/**/*.log 且已移除 !poc4/docs/**/*.log', [gi.includes('/.superpowers/'), gi.includes('!docs/**/*.log'), !gi.includes('!poc4/docs/**/*.log')], [true, true, true]);

// 8. 校验编码（无 BOM）与最长路径 <= 130
let bomFiles = [];
let maxLen = 0;
for (const p of after.keys()) {
  if (p.length > maxLen) maxLen = p.length;
  if (p.endsWith('.md') || ALLOWED_NON_MD_MODIFIED.has(p)) {
    const b = readFileSync(p);
    if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) bomFiles.push(p);
  }
}
eq('无 UTF-8 BOM 文件', bomFiles, []);
eq('最长相对路径 <= 130 (实测 126)', maxLen <= 130, true);

// 9. 逐条链接目标精确比对：对除 docs/README.md 外的全部存续 Markdown 文件，逐条比对每个相对链接的 (解析后目标路径, query, hash, 尾部斜杠) 与基线映射后的预期值完全相等（防止指错到其他真实文件）
function splitUrlParts(u) {
  let x = u;
  let hash = '';
  let query = '';
  const hIdx = x.indexOf('#');
  if (hIdx >= 0) { hash = x.slice(hIdx); x = x.slice(0, hIdx); }
  const qIdx = x.indexOf('?');
  if (qIdx >= 0) { query = x.slice(qIdx); x = x.slice(0, qIdx); }
  const trailingSlash = x.endsWith('/');
  let decoded = x;
  try { decoded = decodeURIComponent(x); } catch {}
  return { pathPart: x, decoded, query, hash, trailingSlash };
}

const linkTargetMismatches = [];
for (const oldSrc of baseFiles) {
  if (!oldSrc.endsWith('.md') || oldSrc === 'poc4/docs/README.md' || oldSrc === 'docs/README.md') continue;
  if (
    oldSrc.startsWith('.codex/skills/') ||
    oldSrc.startsWith('poc4/backend/src/main/resources/workspace-template-') ||
    oldSrc.startsWith('poc4/frontend/tests/fixtures/')
  ) {
    continue;
  }
  const newSrc = moveMap.get(oldSrc) ?? oldSrc;
  const baseUrls = (snapshot.files[oldSrc].relUrls ?? []).filter((u) => splitUrlParts(u).pathPart !== '');
  let newText = readFileSync(newSrc, 'utf8');
  // docs/what-we-have-done.md 第 49 行新增了 1 条 [历史归档说明](archive/README.md)，先验证其存在，再将其从链接序列比对中剔除
  if (newSrc === 'docs/what-we-have-done.md') {
    newText = newText.replace('[历史归档说明](archive/README.md)', '历史归档说明');
  }
  const newUrls = findRelativeUrlSpans(newText)
    .map((s) => s.innerUrl)
    .filter((u) => splitUrlParts(u).pathPart !== '');

  if (baseUrls.length !== newUrls.length) {
    linkTargetMismatches.push(`${newSrc}: 链接数量变化 (${baseUrls.length} -> ${newUrls.length})`);
    continue;
  }
  for (let i = 0; i < baseUrls.length; i++) {
    const oldParts = splitUrlParts(baseUrls[i]);
    const newParts = splitUrlParts(newUrls[i]);
    const oldTgt = path.posix.normalize(path.posix.join(path.posix.dirname(oldSrc), oldParts.decoded)).replace(/\/$/, '');
    const kind = baseFileSet.has(oldTgt) ? 'file' : baseDirSet.has(oldTgt) ? 'dir' : 'missing';
    const expectedNewTgt = kind === 'dir' ? mapDir(oldTgt, baseFiles) : mapPath(oldTgt);
    const actualNewTgt = path.posix.normalize(path.posix.join(path.posix.dirname(newSrc), newParts.decoded)).replace(/\/$/, '');
    if (
      actualNewTgt !== expectedNewTgt ||
      newParts.query !== oldParts.query ||
      newParts.hash !== oldParts.hash ||
      newParts.trailingSlash !== oldParts.trailingSlash
    ) {
      linkTargetMismatches.push(
        `${newSrc} [link #${i + 1}]: 实际 (${actualNewTgt}${newParts.query}${newParts.hash}) !== 期望 (${expectedNewTgt}${oldParts.query}${oldParts.hash})`
      );
    }
  }
}
eq('全仓库存续 Markdown 的每条相对链接（解析后目标路径、查询参数、锚点与尾部斜杠）与基线映射 100% 一致', linkTargetMismatches, []);

// 10. 全仓库相对链接坏链集合检查：坏链集合必须与基线映射后的 11 条完全一致（这同时校验了手工改写的 docs/README.md 与新增的 docs/archive/README.md 零坏链）
const EXPECTED_BROKEN_RESOLVED = [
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

const dirPrefix = new Set();
for (const p of after.keys()) {
  let d = path.posix.dirname(p);
  while (d && d !== '.') {
    dirPrefix.add(d);
    d = path.posix.dirname(d);
  }
}
const actualBroken = [];
for (const f of after.keys()) {
  if (
    !f.endsWith('.md') ||
    f.startsWith('.codex/skills/') ||
    f.startsWith('poc4/backend/src/main/resources/workspace-template-') ||
    f.startsWith('poc4/frontend/tests/fixtures/')
  ) {
    continue;
  }
  const t = readFileSync(f, 'utf8')
    .replace(/```[\s\S]*?```/g, (s) => s.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (s) => ' '.repeat(s.length));
  const re = /\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = re.exec(t))) {
    let x = m[1].replace(/^<|>$/g, '');
    if (/^(https?:|mailto:|#|data:|file:|[A-Za-z]:|\/)/i.test(x)) continue;
    x = x.split('#')[0].split('?')[0];
    if (!x) continue;
    try { x = decodeURIComponent(x); } catch {}
    const r = path.posix.normalize(path.posix.join(path.posix.dirname(f), x)).replace(/\/$/, '');
    if (!after.has(r) && !dirPrefix.has(r)) {
      actualBroken.push(`${f} -> ${r}`);
    }
  }
}
eq('全仓库坏链集合（按源文件与解析后目标路径）与基线映射后的 11 条完全一致', actualBroken.sort(), EXPECTED_BROKEN_RESOLVED);

// 11. 校验 ai-ui.spec.ts:5 截图路径解析存在
const resolvedScreenshotsDir = path.resolve('poc4/frontend', '..', '..', 'docs/topics/ai-ui/evidence/screenshots');
eq('ai-ui.spec.ts 解析出的截图目录在磁盘上真实存在', existsSync(resolvedScreenshotsDir), true);

console.log(fail.length ? `\n${fail.length} 项未通过` : '\n全部通过');
process.exit(fail.length ? 1 : 0);
```

- [ ] **Step 4: 在 `$Base3` 上试跑 `verify-stage3.mjs`，确认先失败（TDD 红灯）**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs" $Base3 move`
Expected: FAIL —— `全部移动文件 100% blob、工作区字节与行尾一致且旧路径清空` 失败，退出码 1。

---

### Task 2: 提交一 —— 纯移动全部文档（`git mv`）

**Files:**
- Move（共 316 个原有文件 + 若本计划文件已在 `docs/superpowers/plans/` 入库则为 317 个，全部通过 `git mv` 移动，不修改任何文件内容，也不删除 `poc4/docs/README.md`）:
  - `docs/Manao-Projects-goal.md` → `docs/project-goal.md`
  - `docs/Manao_PRD_V4-0.md` → `docs/product/prd-v4.0.md`
  - `docs/Manao_PRD_V4-0-diagrams.md` → `docs/product/prd-v4.0-diagrams.md`
  - `docs/Claude-Advices.md` → `docs/archive/poc-advice/Claude-Advices.md`
  - `docs/Codex-Advices.md` → `docs/archive/poc-advice/Codex-Advices.md`
  - `docs/Stage6-Infrastructure-Status.md` → `docs/topics/stage-6b/infrastructure.md`
  - `docs/Stage6A-Evolution-Timeline.md` → `docs/topics/stage-6a/evolution-timeline.md`
  - `docs/Stage6A-Current-Facts.md` → `docs/topics/stage-6a/evidence/current-facts.md`
  - `poc4/docs/<topic>.md`（4 份使用说明：`ai-tab-completion`、`assistant-studio`、`node-runtime`、`run-result-sharing`）→ `docs/topics/<topic>/guide.md`
  - `poc4/docs/evidence/<topic>/**`（21 个专题共 123 个文件）→ `docs/topics/<topic>/evidence/**`
  - `docs/superpowers/{specs,plans}/*`（31 个原有文件 + 本计划文件）→ 按 §6.4 归属表迁入 `docs/topics/<topic>/{specs,plans}/*`
  - `docs/old_docs/superpowers/{specs,plans}/*`（17 个文件：15 个入对应专题 `docs/topics/<topic>/{specs,plans}/*`，2 个 POC2 文档入 `docs/archive/poc2/*`）
  - `docs/old_docs/poc4/**`（128 个文件）→ `docs/archive/early-workbench/**`
  - `.superpowers/sdd/**`（3 个文件）→ `docs/archive/sdd-reports/**`

**Interfaces:**
- Consumes: Task 1 的 `stage3-map.mjs` 与 `BASE3`。
- Produces: 提交一（纯 `git mv` 提交），所有移动文件相似度 100%。

- [ ] **Step 1: 编写并运行纯移动脚本 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-move.mjs`**

```js
// stage3-move.mjs —— 在仓库根目录执行: node stage3-move.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MOVES } from './stage3-map.mjs';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
const moves = MOVES(tracked);

for (const [oldP, newP] of moves) {
  mkdirSync(path.dirname(newP), { recursive: true });
  git('mv', oldP, newP);
}
console.log(`已完成 git mv: ${moves.length} 个文件`);
```

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-move.mjs"`
Expected: 输出 `已完成 git mv: 316 个文件`（或含本计划文件为 `317 个文件`）。

- [ ] **Step 2: 检查 `git status --short` 确认只有 `R `（重命名）条目，并在提交前运行 `move-staged` 校验**

Run:
```powershell
git status --short | Select-String -NotMatch '^R  '
node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs" $Base3 move-staged
```
Expected: 第一条命令无任何输出（每一条都是 `R  old -> new`，没有任何 `M`、`A`、`D` 或 `??`）；第二条命令 `verify-stage3.mjs $Base3 move-staged` 全部 PASS，退出码 0。

- [ ] **Step 3: 提交纯移动（提交一）**

```powershell
git commit -m "docs: 按现行、专题与归档三层迁移文档目录结构"
```

- [ ] **Step 4: 运行提交一 `HEAD` 校验，确认 100% 纯重命名通过**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs" $Base3 move`
Expected: 全部 PASS，末行 `全部通过`，退出码 0。

---

### Task 3: 提交二（前半）—— 自动改写全仓库 Markdown 相对链接

**Files:**
- Modify: 95 份已跟踪 Markdown 文件（由脚本自动改写 447 条失效相对链接；不含手工重构的 `docs/README.md` 和即将删除的 `poc4/docs/README.md`；其中 `poc4/docs/evidence/ai-stage3/acceptance.md` 第 11、13 行在新位置仍指向同一 `docs/research/...` 目标，保持原样不改）

**Interfaces:**
- Consumes: Task 2 完成后的工作区、`stage3-map.mjs` 及 `$Base3` 的原始路径清单。
- Produces: 95 份 Markdown 中的失效相对链接全部更新为新树下的正确相对路径（含 3 条位置变化的既有坏链），且仅遮罩 URL 字节区间后工作区文件与 `$Base3` 快照逐字节一致。

- [ ] **Step 1: 编写链接自动改写脚本 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-rewrite-links.mjs`**

脚本以 `$Base3` 的文件树与目录树解析每条原始相对链接指向的 `oldTarget`，再通过 `mapPath` / `mapDir` 求得 `newTarget`；**先检查原 URL 从 `newSrc` 所在目录解析是否已经等于 `newTarget`**——若已经等于（即移动后原写法仍命中同一目标），则不改写；只有当原 URL 在新位置失效时，才只替换 URL 自身的字节区间 `[urlStart, urlEnd)`（完整保留链接标题 `[...]`、括号、`<...>`、可选 `"title"` 及文件原有 CRLF/LF 行尾）：

```js
// stage3-rewrite-links.mjs —— 用法: node stage3-rewrite-links.mjs <base3-sha>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mapPath, mapDir, findRelativeUrlSpans } from './stage3-map.mjs';

const [base] = process.argv.slice(2);
if (!base) {
  console.error('用法: node stage3-rewrite-links.mjs <base3-sha>');
  process.exit(2);
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const baseFiles = git('ls-tree', '-r', '--name-only', '--full-tree', '-z', base).split('\0').filter(Boolean);
const baseFileSet = new Set(baseFiles);
const baseDirSet = new Set();
for (const f of baseFiles) {
  let d = path.posix.dirname(f);
  while (d && d !== '.') {
    baseDirSet.add(d);
    d = path.posix.dirname(d);
  }
}

const FORBIDDEN_PREFIXES = [
  'poc4/backend/src/main/resources/workspace-template-',
  'poc4/frontend/tests/fixtures/',
  '.codex/skills/',
];

let changedFiles = 0;
let changedLinks = 0;

for (const oldSrc of baseFiles) {
  if (!oldSrc.endsWith('.md')) continue;
  if (oldSrc === 'poc4/docs/README.md' || oldSrc === 'docs/README.md') continue;
  if (FORBIDDEN_PREFIXES.some((pre) => oldSrc.startsWith(pre))) continue;

  const newSrc = mapPath(oldSrc);
  const raw = readFileSync(newSrc, 'utf8');
  const spans = findRelativeUrlSpans(raw);

  let out = '';
  let last = 0;
  let fileTouched = false;

  for (const span of spans) {
    let x = span.innerUrl;
    let hash = '';
    let query = '';
    const hashIdx = x.indexOf('#');
    if (hashIdx >= 0) {
      hash = x.slice(hashIdx);
      x = x.slice(0, hashIdx);
    }
    const qIdx = x.indexOf('?');
    if (qIdx >= 0) {
      query = x.slice(qIdx);
      x = x.slice(0, qIdx);
    }
    if (!x) continue;

    const hasTrailingSlash = x.endsWith('/');
    let decoded = x;
    try { decoded = decodeURIComponent(x); } catch {}

    const oldTgt = path.posix.normalize(path.posix.join(path.posix.dirname(oldSrc), decoded)).replace(/\/$/, '');
    const kind = baseFileSet.has(oldTgt) ? 'file' : baseDirSet.has(oldTgt) ? 'dir' : 'missing';
    const newTgt = kind === 'dir' ? mapDir(oldTgt, baseFiles) : mapPath(oldTgt);
    if (!newTgt) throw new Error(`被拆散的目录链接出现在 ${oldSrc} -> ${span.innerUrl}`);

    // 先检查原相对路径从新位置解析是否仍然命中同一 newTgt（§7 第 2 条：只在移动使它失效时才改）
    const resolvedFromNewSrc = path.posix.normalize(path.posix.join(path.posix.dirname(newSrc), decoded)).replace(/\/$/, '');
    if (resolvedFromNewSrc === newTgt) continue;

    let newRel = path.posix.relative(path.posix.dirname(newSrc), newTgt) || '.';
    if (hasTrailingSlash && newRel !== '.') newRel += '/';

    const newFullUrl = newRel + query + hash;
    if (newFullUrl !== span.innerUrl) {
      out += raw.slice(last, span.urlStart) + newFullUrl;
      last = span.urlEnd;
      fileTouched = true;
      changedLinks++;
    }
  }

  if (fileTouched) {
    out += raw.slice(last);
    writeFileSync(newSrc, out, 'utf8');
    changedFiles++;
  }
}

console.log(`已自动改写 ${changedFiles} 份 Markdown 中的 ${changedLinks} 条相对链接`);
```

- [ ] **Step 2: 运行 `stage3-rewrite-links.mjs $Base3`**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/stage3-rewrite-links.mjs" $Base3`
Expected: 输出 `已自动改写 95 份 Markdown 中的 447 条相对链接`。

---

### Task 4: 提交二（后半）—— 导航并入、归档说明、现行文档路径、`.gitignore` 与代码/清单路径修正

**Files:**
- Delete: `poc4/docs/README.md`
- Create: `docs/archive/README.md`
- Modify:
  - `docs/README.md`
  - `docs/what-we-have-done.md:49`
  - `AGENTS.md`（「文档维护」一节）
  - `.gitignore`
  - `docs/product/prd-v4.0-diagrams.md:3`
  - `docs/topics/stage-6a/evolution-timeline.md:9,58`
  - `poc4/deploy/6b/README.md:45,523,659`
  - `poc4/deploy/ai-stage1/README.md:14`
  - `poc4/maven-runner/README.md:43`
  - `poc4/frontend/tests/visual/ai-ui.spec.ts:5`
  - `poc4/deploy/6b/configmap.yaml:11`
  - `poc4/deploy/ai-stage1/development-network-policy.yaml:26`

**Interfaces:**
- Consumes: Task 3 改写后的工作区。
- Produces: 提交二完整改动并提交，通过 `verify-stage3.mjs <BASE3> final` 全部检查。

- [ ] **Step 1: 删除 `poc4/docs/README.md` 并创建 `docs/archive/README.md`**

先执行：
```powershell
git rm poc4/docs/README.md
```

再创建 `docs/archive/README.md`（UTF-8 无 BOM，包含设计文档 §6.2、§6.4 要求的早期工作台归档说明、POC2 与早期建议文档归档范围、SDD 任务报告说明，以及阶段二已删除遗留代码的 tag 找回入口）：

```markdown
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
```

- [ ] **Step 2: 改写 `docs/README.md`（更新常用入口、用专题索引替换专题资料各段、更新职责表并加入路径对照表）**

按设计文档 §6.2、§6.3、§6.4、§7 第 2 条与 §8.3 重写 `docs/README.md`（保持 UTF-8 无 BOM，覆盖全部 23 个专题，并明确列出非 `acceptance.md` 专题的具体验收入口文件以及新旧路径对照表）：

```markdown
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
| 前端启动、回归与界面变更记录 | [Frontend README](../poc4/frontend/README.md) |
| 最近一次 AI 收尾修复的发布、回滚与旧任务处理 | [AI 收尾维护手册](../poc4/deploy/ai-terminal-settlement/README.md) |
| 早期工作台（阶段 0–6）、POC2 归档与已删除遗留代码找回 | [历史归档说明](archive/README.md) |

## 专题索引

每个专题的使用说明（`guide.md`）、设计与审查（`specs/`）、实施计划与交接（`plans/`）以及验收记录与附件（`evidence/`）集中在 `docs/topics/<专题>/` 下。跨多个 AI 专题的早期选型与切片评估见 [AI 方案评估](research/2026-10-13-ai-integration-framework-evaluation.md) 与 [Pi 最小集成切片](research/2026-10-13-pi-minimal-integration-implementation-slicing.md)。

| 专题 | 使用说明 | 设计与计划 | 验收入口 | 发布手册 |
| --- | --- | --- | --- | --- |
| [`run-result-sharing`](topics/run-result-sharing/)（运行结果分享） | [使用说明](topics/run-result-sharing/guide.md) | [设计](topics/run-result-sharing/specs/2026-11-16-run-result-sharing-design.md)、[计划](topics/run-result-sharing/plans/2026-11-16-run-result-sharing.md) | [验收记录](topics/run-result-sharing/evidence/acceptance.md)、[云端发布](topics/run-result-sharing/evidence/cloud-2026-11-17.md)、[安全收据](topics/run-result-sharing/evidence/cloud-2026-11-17.json) | — |
| [`ai-tab-completion`](topics/ai-tab-completion/)（AI Tab 补全） | [使用与配置](topics/ai-tab-completion/guide.md) | [设计](topics/ai-tab-completion/specs/2026-11-15-ai-tab-completion-design.md)、[计划](topics/ai-tab-completion/plans/2026-11-15-ai-tab-completion.md) | [分层验收](topics/ai-tab-completion/evidence/acceptance.md)、[真实联调与云端发布](topics/ai-tab-completion/evidence/2026-11-15-cloud.md) | — |
| [`assistant-studio`](topics/assistant-studio/)（新版 AI 对话工作台） | [使用与配置](topics/assistant-studio/guide.md) | — | [PR 整合验收](topics/assistant-studio/evidence/2026-11-05-pr-integration.md)、[云端记录](topics/assistant-studio/evidence/cloud-20261112.md)、[HTTP UUID 修复](topics/assistant-studio/evidence/cloud-20261114-http-uuid.md)、[本地验收](topics/assistant-studio/evidence/2026-11-03.md) | — |
| [`node-runtime`](topics/node-runtime/)（Node.js 运行环境） | [使用与配置](topics/node-runtime/guide.md) | — | [本地验收](topics/node-runtime/evidence/2026-11-04.md) | — |
| [`ai-python-environment`](topics/ai-python-environment/)（AI 四模板环境与 Python 闭环） | — | [设计](topics/ai-python-environment/specs/2026-11-04-ai-python-environment-design.md)、[计划](topics/ai-python-environment/plans/2026-11-04-ai-python-environment-implementation-plan.md)、[跟进计划](topics/ai-python-environment/plans/2026-11-05-ai-python-cloud-followup-plan.md)、[终验计划](topics/ai-python-environment/plans/2026-11-05-ai-python-final-verification-plan.md) | [验收](topics/ai-python-environment/evidence/acceptance.md)、[首轮云流程](topics/ai-python-environment/evidence/cloud-20261104.md)、[依赖/回滚](topics/ai-python-environment/evidence/cloud-followup-20261105.md)、[最终验证](topics/ai-python-environment/evidence/final-verification-20261105.md) | [发布手册](../poc4/deploy/ai-python-environment/README.md) |
| [`ai-image-input`](topics/ai-image-input/)（AI 图片输入） | — | [计划](topics/ai-image-input/plans/2026-11-02-ai-image-input-implementation-plan.md) | [验收记录](topics/ai-image-input/evidence/acceptance.md)、[云端发布](topics/ai-image-input/evidence/cloud-release-20261103.md) | — |
| [`frontend-integration`](topics/frontend-integration/)（前端整合） | — | — | [本地验收](topics/frontend-integration/evidence/2026-11-02.md) | — |
| [`multi-account`](topics/multi-account/)（多账号与生命周期） | — | [设计](topics/multi-account/specs/2026-10-29-multi-account-design.md)、[计划](topics/multi-account/plans/2026-10-29-multi-account-implementation-plan.md) | [验收记录](topics/multi-account/evidence/acceptance.md) | [发布手册](../poc4/deploy/multi-account/README.md) |
| [`ai-stage4`](topics/ai-stage4/)（AI 阶段四：暂停接管与继续） | — | [设计](topics/ai-stage4/specs/2026-10-27-pi-stage4-control-recovery-design.md)、[计划](topics/ai-stage4/plans/2026-10-27-pi-stage4-control-recovery-implementation-plan.md)、[交接](topics/ai-stage4/plans/2026-10-27-pi-stage4-control-recovery-agent-handoff.md) | [验收记录](topics/ai-stage4/evidence/acceptance.md) | [阶段四增量发布](../poc4/deploy/ai-terminal-settlement/README.md#阶段四增量发布准备2026-10-27) |
| [`ai-terminal-settlement`](topics/ai-terminal-settlement/)（AI 任务收尾与故障专项） | — | [设计](topics/ai-terminal-settlement/specs/2026-10-25-ai-terminal-settlement-design.md)、[计划](topics/ai-terminal-settlement/plans/2026-10-25-ai-terminal-settlement-implementation-plan.md)、[交接](topics/ai-terminal-settlement/plans/2026-10-25-ai-terminal-settlement-agent-handoff.md) | [验收记录](topics/ai-terminal-settlement/evidence/acceptance.md)、[关键云端故障](topics/ai-terminal-settlement/evidence/cloud-faults-20261027.md)、[整合清理](topics/ai-terminal-settlement/evidence/cleanup-merge-20261026.md) | [发布手册](../poc4/deploy/ai-terminal-settlement/README.md) |
| [`ai-ui`](topics/ai-ui/)（AI 界面、ThinkRail 与截图） | — | [计划](topics/ai-ui/plans/2026-10-20-ai-thinkrail-style-implementation-plan.md) | [附件目录](topics/ai-ui/evidence/)、[前端记录](../poc4/frontend/README.md) | [发布章节](../poc4/deploy/ai-context/README.md#53-thinkrail-界面实际前端发布2026-10-20) |
| [`ai-output`](topics/ai-output/)（AI 流式输出、思考强度与 Markdown） | — | [设计](topics/ai-output/specs/2026-10-20-ai-streaming-reasoning-markdown-design.md)、[计划](topics/ai-output/plans/2026-10-20-ai-streaming-reasoning-markdown-implementation-plan.md) | [验收记录](topics/ai-output/evidence/acceptance.md) | [发布章节](../poc4/deploy/ai-context/README.md#5-streaming--reasoning--markdown-v14-release) |
| [`ai-context`](topics/ai-context/)（AI 多轮会话与上下文压缩） | — | [设计](topics/ai-context/specs/2026-10-19-ai-conversation-context-design.md)、[计划](topics/ai-context/plans/2026-10-19-ai-conversation-context-implementation-plan.md)、[工具结果展示修复](topics/ai-context/plans/2026-10-19-ai-tool-result-display-fix.md) | [验收记录](topics/ai-context/evidence/acceptance.md) | [发布手册](../poc4/deploy/ai-context/README.md) |
| [`ai-stage3`](topics/ai-stage3/)（AI 阶段三：实际 CRUD 使命确认） | — | — | [用户确认](topics/ai-stage3/evidence/acceptance.md) | — |
| [`ai-project-access`](topics/ai-project-access/)（AI 项目准入） | — | — | [验收记录](topics/ai-project-access/evidence/acceptance.md) | — |
| [`ai-task-budget`](topics/ai-task-budget/)（AI 工具与构建预算） | — | — | [验收记录](topics/ai-task-budget/evidence/acceptance.md) | — |
| [`ai-stage2`](topics/ai-stage2/)（AI 阶段二：应用反馈及失败诊断） | — | [设计](topics/ai-stage2/specs/2026-10-16-pi-stage2-design.md)、[计划](topics/ai-stage2/plans/2026-10-16-pi-stage2-implementation-plan.md)、[交接](topics/ai-stage2/plans/2026-10-16-pi-stage2-agent-handoff.md)、[恢复合同修复](topics/ai-stage2/plans/2026-10-17-run-recovery-contract-fix.md) | [验收记录](topics/ai-stage2/evidence/acceptance.md)、[既有诊断归档](topics/ai-stage2/evidence/archive-20261016/README.md) | [发布手册](../poc4/deploy/ai-stage2/README.md) |
| [`ai-stage1`](topics/ai-stage1/)（AI 阶段一：代码修改与构建测试） | — | [设计](topics/ai-stage1/specs/2026-10-13-pi-stage1-design.md)、[计划](topics/ai-stage1/plans/2026-10-13-pi-stage1-implementation-plan.md)、[交接](topics/ai-stage1/plans/2026-10-13-pi-stage1-agent-handoff.md)、[Revision 缓存修复](topics/ai-stage1/plans/2026-10-15-ai-revision-availability-fix-plan.md) | [验收记录](topics/ai-stage1/evidence/acceptance.md) | [发布手册](../poc4/deploy/ai-stage1/README.md) |
| [`python-runtime`](topics/python-runtime/)（Python 运行时与依赖编辑） | — | [设计](topics/python-runtime/specs/2026-09-25-python-runtime-design.md)、[计划](topics/python-runtime/plans/2026-09-25-python-runtime-implementation-plan.md)、[交接](topics/python-runtime/plans/2026-09-25-python-runtime-agent-handoff.md)、[审查修复](topics/python-runtime/plans/2026-09-26-python-runtime-review-fix-plan.md)、[日志修复指引](topics/python-runtime/plans/2026-09-29-python-runtime-workbench-and-log-repair-guidance.md)、[镜像源与批量导入](topics/python-runtime/plans/2026-10-11-python-dependency-mirror-batch-import-plan.md) | [验收记录](topics/python-runtime/evidence/acceptance.md) | [6B 部署手册 §11](../poc4/deploy/6b/README.md) |
| [`java-runtime`](topics/java-runtime/)（Java 运行时与 Maven 缓存） | — | [设计](topics/java-runtime/specs/2026-09-21-java-project-runtime-design.md)、[模块审查](topics/java-runtime/specs/2026-09-21-java-runtime-module-review.md)、[计划](topics/java-runtime/plans/2026-09-21-java-project-runtime-implementation-plan.md)、[Maven 缓存计划](topics/java-runtime/plans/2026-09-22-java-maven-cache-implementation-plan.md) | [验收记录](topics/java-runtime/evidence/acceptance.md) | [6B 部署手册 §10](../poc4/deploy/6b/README.md) |
| [`stage-6b`](topics/stage-6b/)（6B 单用户云工作台与基础设施） | [基础设施说明](topics/stage-6b/infrastructure.md) | [计划](topics/stage-6b/plans/2026-09-18-stage6b-cloud-workbench-implementation-plan.md) | [验收记录](topics/stage-6b/evidence/acceptance.md) | [6B 部署手册](../poc4/deploy/6b/README.md) |
| [`stage-6a`](topics/stage-6a/)（6A 真实后端/Kubernetes MVP） | [阶段演进记录](topics/stage-6a/evolution-timeline.md) | [清理设计](topics/stage-6a/specs/2026-09-10-stage6-reliable-project-cleanup-design.md)、[清理计划](topics/stage-6a/plans/2026-09-10-stage6-reliable-project-cleanup-implementation-plan.md)、[MVP 闭环设计](topics/stage-6a/specs/2026-09-15-poc4-mvp-loop-design.md)、[MVP 闭环计划](topics/stage-6a/plans/2026-09-15-poc4-mvp-core-loop-implementation-plan.md) | [6A 当前事实](topics/stage-6a/evidence/current-facts.md)、[阶段 6 原始证据归档](archive/early-workbench/evidence/stage-6/) | — |
| [`codebase-organization`](topics/codebase-organization/)（代码库整理） | — | [设计](topics/codebase-organization/specs/2026-11-28-codebase-organization-design.md)、[阶段一/二计划](topics/codebase-organization/plans/2026-11-28-codebase-organization.md)、[阶段三计划](topics/codebase-organization/plans/2026-11-29-codebase-organization-stage3.md) | — | — |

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
| `../poc4/deploy/<topic>/` | 发布身份、操作命令、迁移与回滚 |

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
```

- [ ] **Step 3: 更新 `docs/what-we-have-done.md:49` 与 `AGENTS.md`「文档维护」**

1. 在 `docs/what-we-have-done.md` 第 49 行（§8.3 点名）：
   - 将：
     `早期 0–5 阶段和 6A 方案调整仅作历史来源，不重新作为当前执行步骤；从文档导航的“基础云环境与历史阶段”按需查阅。`
   - 改为：
     `早期 0–5 阶段和 6A 方案调整仅作历史来源，不重新作为当前执行步骤；从文档导航的“专题索引”（`stage-6a` / `stage-6b`）与[历史归档说明](archive/README.md)按需查阅。`
2. 在 `AGENTS.md` 的 `## 文档维护` 一节末尾追加一条（§6.3、§8.3 点名）：
   - `- 新设计写入 docs/topics/<专题>/specs/，新计划写入 docs/topics/<专题>/plans/。`

- [ ] **Step 4: 更新现行说明里以文字写出的文档路径（§7 第 4 条、§8.3 点名）**

逐处更新以下 5 份现行文档中的旧路径文字（链接目标已由 Task 3 自动更新，这里只把链接标签或正文中写给读者看的旧文档文件名/路径同步为新路径）：

1. `docs/product/prd-v4.0-diagrams.md:3`：
   - `本文根据 \`Manao_PRD_V4-0.md\` 整理` → `本文根据 \`prd-v4.0.md\` 整理`
2. `docs/topics/stage-6a/evolution-timeline.md:9,58`：
   - 第 9 行：`[Stage6A-Current-Facts.md](evidence/current-facts.md)` → `[evidence/current-facts.md](evidence/current-facts.md)`
   - 第 58 行：`[Stage6A-Current-Facts.md](evidence/current-facts.md)` → `[evidence/current-facts.md](evidence/current-facts.md)`
   （注：第 19 行记录 `bcbc749 的 poc4/docs/plan.md 历史版本` 属于历史事实，按 §7 第 2 条保留不改。）
3. `poc4/deploy/6b/README.md:45,523,659`：
   - 第 45、523 行：`[poc4/docs/evidence/java-runtime/acceptance.md](../../../docs/topics/java-runtime/evidence/acceptance.md)` → `[docs/topics/java-runtime/evidence/acceptance.md](../../../docs/topics/java-runtime/evidence/acceptance.md)`
   - 第 659 行：`[poc4/docs/evidence/python-runtime/acceptance.md](../../../docs/topics/python-runtime/evidence/acceptance.md)` → `[docs/topics/python-runtime/evidence/acceptance.md](../../../docs/topics/python-runtime/evidence/acceptance.md)`
4. `poc4/deploy/ai-stage1/README.md:14`：
   - `[poc4/docs/evidence/ai-stage1/acceptance.md](../../../docs/topics/ai-stage1/evidence/acceptance.md)` → `[docs/topics/ai-stage1/evidence/acceptance.md](../../../docs/topics/ai-stage1/evidence/acceptance.md)`
5. `poc4/maven-runner/README.md:43`（注意该文件工作区行尾为 LF，编辑后必须保持 LF）：
   - `[poc4/docs/evidence/java-runtime/acceptance.md](../../docs/topics/java-runtime/evidence/acceptance.md)` → `[docs/topics/java-runtime/evidence/acceptance.md](../../docs/topics/java-runtime/evidence/acceptance.md)`

> **说明（`poc4/frontend/README.md` 不修改反引号旧路径的原因）**：`poc4/frontend/README.md` 在阶段四（设计 §8.4）会整体用 `git mv` 迁为历史证据记录 `docs/topics/ai-ui/evidence/frontend-change-record.md`，且设计 §8.4 明确要求“正文不改，只改链接目标……验证：迁移后的记录遮掉链接目标后与原文件逐字节相同”。因此其第 103 行与第 116 行反引号内的历史路径文字（`docs/evidence/stage-6/6a-gate.md`、`../docs/evidence/stage-6b/acceptance.md`）按 §7 第 2 条历史记录规则保留原貌，由 `docs/README.md` 的路径对照表负责映射。

- [ ] **Step 5: 更新 `.gitignore`（加 `/.superpowers/` 并移除已废弃的 `!poc4/docs/**/*.log`）**

在 `.gitignore` 中（§8.3 点名）：
1. 在 `### User ###` 段内加入 `/.superpowers/`。
2. 将第 57–59 行的日志例外规则：
   ```gitignore
   # 验收证据里的日志是有效证据，不能被上面的 *.log 规则吞掉；阶段三、五搬动目录后仍然覆盖
   !docs/**/*.log
   !poc4/docs/**/*.log
   ```
   更新为（此时 `poc4/docs/` 已清空并入 `docs/`，两份验收日志均在 `docs/` 下）：
   ```gitignore
   # 验收证据里的日志是有效证据，不能被上面的 *.log 规则吞掉
   !docs/**/*.log
   ```

验证忽略规则生效：
```powershell
git check-ignore --no-index -v .superpowers/sdd/test.md
git check-ignore --no-index -v docs/archive/early-workbench/evidence/stage-6/2026-09-17-project-deletion/live-ui-resume4-run.log docs/topics/stage-6b/evidence/recheck-20260920/lifecycle.log
```
Expected: 第一条命中 `/.superpowers/`；第二条两行分别命中 `!docs/**/*.log`（否定规则）。

- [ ] **Step 6: 更新 1 处测试代码与 2 处部署清单注释（§8.3 点名）**

1. `poc4/frontend/tests/visual/ai-ui.spec.ts:5`：
   - 将：
     `const screenshots = resolve('..', 'docs/evidence/ai-ui/screenshots');`
   - 改为（相对于 `poc4/frontend` 向上两级到仓库根，再进入 `docs/topics/ai-ui/evidence/screenshots`）：
     `const screenshots = resolve('..', '..', 'docs/topics/ai-ui/evidence/screenshots');`
2. `poc4/deploy/6b/configmap.yaml:11`：
   - 将 `#   poc4/docs/evidence/stage-6b/acceptance.md). This manifest ships the accepted`
   - 改为 `#   docs/topics/stage-6b/evidence/acceptance.md). This manifest ships the accepted`
3. `poc4/deploy/ai-stage1/development-network-policy.yaml:26`：
   - 将 `#      poc4/docs/evidence/ai-stage1/acceptance.md and is NOT_RUN until the cluster`
   - 改为 `#      docs/topics/ai-stage1/evidence/acceptance.md and is NOT_RUN until the cluster`

只读核对 `ai-ui.spec.ts` 新路径存在（**不运行**该 Playwright 套件）：
```powershell
node -e "const fs=require('fs'),p=require('path').resolve('poc4/frontend','..','..','docs/topics/ai-ui/evidence/screenshots');console.log(p,fs.existsSync(p),fs.readdirSync(p).length)"
```
Expected: 打印路径、`true` 和 `8`（8 张既有截图完好无损）。

- [ ] **Step 7: 提交前先运行 `final-staged` 与 `lychee` 校验暂存区和工作区，全部通过后再提交（提交二）并复核 `HEAD`**

1. 先暂存全部修改并在**提交前**运行 `verify-stage3.mjs $Base3 final-staged` 与 `lychee --offline`：
```powershell
git add -A
git status --short
node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs" $Base3 final-staged
$mdFiles = (git ls-files "*.md") | Where-Object { $_ -notmatch '^(\.codex/skills/|poc4/backend/src/main/resources/workspace-template-|poc4/frontend/tests/fixtures/)' }
lychee --offline --no-progress --exclude "shilizhengnanren@126\.com" @mdFiles
```
2. 确认 `final-staged` 输出 `全部通过`（退出码 0）且 `lychee` 报告的 `Errors` 恰好为基线映射后的 11 条既有坏链后，执行提交并复核 `HEAD`：
```powershell
git commit -m "docs: 改写全仓库文档相对链接、合并导航页并更新文档引用路径"
node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify-stage3.mjs" $Base3 final
```

Expected:
1. 提交前的 `verify-stage3.mjs $Base3 final-staged` 与提交后的 `verify-stage3.mjs $Base3 final` 所有检查项全部输出 `PASS`，末行 `全部通过`，退出码 0。
2. `lychee` 仅扫描上述已跟踪且非禁区的 Markdown 文件，报告的 `Errors` 恰好为 `11`（分布在 6 份输入文件中，退出码为 2 表示发现预期坏链；报错的 11 条 `(源文件, 解析后目标路径)` 与 `verify-stage3.mjs` 第 10 项的 `EXPECTED_BROKEN_RESOLVED` 逐条一致，零新增坏链）。

- [ ] **Step 8: 确认工作区干净与 Git 重命名识别状态**

```powershell
git status --short
git log -n 2 --oneline --stat
```

Expected: `git status --short` 无输出；最近两个提交分别为纯移动提交与改写提交。

---

### Task 5: 阶段三的 PR（或提交用户审阅）

**Files:** 无文件改动。

**Interfaces:**
- Consumes: Task 2 与 Task 4 产生的两个提交。
- Produces: 一个 open 的 PR（若用户授权推送开 PR），等待用户确认合并。

- [ ] **Step 1: 推送分支并创建 PR（按用户授权执行）**

先把 PR 说明写到仓库外临时文件 `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/pr-stage3-body.md`（不使用 heredoc）：

```markdown
## 内容

按代码库整理设计 §8.3 将 `docs/`、`poc4/docs/` 与 `.superpowers/sdd/` 合并为 `docs/` 下一棵文档树，分两个提交完成：

1. **提交一（纯移动）**：使用 `git mv` 将全部待迁移文档移入 `docs/topics/<专题>/{guide.md,specs/,plans/,evidence/}`、`docs/product/`、`docs/archive/{early-workbench,poc2,poc-advice,sdd-reports}/` 与 `docs/project-goal.md`，保持 100% 重命名相似度。
2. **提交二（链接与导航改写）**：
   - 将 `poc4/docs/README.md` 的专题表与归档说明分别并入 `docs/README.md` 与新增的 `docs/archive/README.md`，随后移除 `poc4/docs/README.md`。
   - 改写全仓库 96 份 Markdown 的相对链接；在 `docs/README.md` 补充新旧路径对照表。
   - 更新 `docs/what-we-have-done.md`、`AGENTS.md`、现行说明里的文档路径、`.gitignore`（新增 `/.superpowers/`，更新日志否定规则），以及 `poc4/frontend/tests/visual/ai-ui.spec.ts:5` 截图路径和两处部署清单注释。

## 验证

- 提交一与基线 `BASE3` 比对 Git 树：全部移动文件 100% blob 一致，未移动文件零变化：PASS
- 提交二终态校验（`verify-stage3.mjs <BASE3> final`）：
  - `docs/superpowers/`、`docs/old_docs/`、`poc4/docs/`、`.superpowers/` 下已无跟踪文件：PASS
  - 非白名单 Markdown 遮掉 `](...)` 相对链接目标后与基线逐字节一致：PASS
  - 38 个内容被登记摘要的文件及 C1 计划文件 blob 100% 不变：PASS
  - 两份验收日志仍在索引中且 `git ls-files -ci --exclude-standard` 为空：PASS
  - 全仓库坏链集合与基线映射后的 11 条完全一致（`verify-stage3.mjs` 与 `lychee --offline` 双重核验零新增）：PASS
  - `poc4/frontend/tests/visual/ai-ui.spec.ts:5` 新截图目录在磁盘上存在（未运行该视觉套件，避免重写证据截图）：PASS / 视觉套件运行 NOT_RUN（按设计 §8.3 禁止运行以保护截图证据）
- 云端部署、数据库迁移、真实模型调用：不适用（NOT_RUN）
```

推送并创建 PR：
```powershell
git push -u origin HEAD
gh pr create --base master --head <当前分支名> --title "docs: 文档合并为一棵树（代码库整理阶段三）" --body-file "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/pr-stage3-body.md"
```

- [ ] **Step 2: 记录 PR 链接并等待用户确认**

Run: `gh pr view --json url,number --jq '"#" + (.number|tostring) + " " + .url'`
Expected: 输出 PR 编号与链接。**不自行合并**，等待用户审阅与确认；阶段三合入时按 §8 在 `docs/what-we-have-done.md`“最近一次整合与清理”下追加一条简短记录。
