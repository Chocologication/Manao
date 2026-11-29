# 代码库整理：阶段一、阶段二实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 先取消跟踪仓库里误入库的本地文件并补齐 `.editorconfig`，再删除 `poc1/`、`poc2/`、`frontend/`、`open_design/`、`xmind/` 五个遗留目录，各成一个 PR。

**Architecture:** 两个阶段互不相干（改动的文件集不相交），因此各自从基线提交 `b728149` 开独立分支，可分别评审、按任意顺序合并。每个阶段先用一个仓库外的校验脚本表达“改完应该是什么样”，看到它失败，再做改动，再看它通过。阶段二在删除之前先在基线打一个 tag 作为找回入口。

**Tech Stack:** Git（`git rm --cached`、`git rm -r`、annotated tag）、`.gitignore` 模式、Node.js 脚本只读地比对 Git 树与工作区文件。

**Spec:** `docs/superpowers/specs/2026-11-28-codebase-organization-design.md`（本次只实施其中的 §8.1 和 §8.2）

## Global Constraints

- 基线提交 `b728149`（`master` 与分支 `Chocologication/codebase_organization` 当前同为此提交）。不使用其他 SHA 作为永久基线。
- 不改写 Git 历史；不做 rebase、filter-branch、强制推送。
- 只操作索引和这次明确列出的文件；不清理其他未跟踪文件。
- 生成或改写的文件保持 UTF-8 无 BOM。`.gitignore` 与 `.editorconfig` 提交进索引的内容必须是 LF（`core.autocrlf=true` 会自动把工作区的 CRLF 转成索引里的 LF）；阶段一有一步用 `git ls-files --eol` 确认这一点，不要手工把行尾改成 CRLF 或删掉行尾。
- 不新增或修改 `.gitattributes` 的行尾规则。本计划不移动任何文件，因此不存在行尾变化风险；校验脚本用 blob 哈希比对来证明这一点。
- 不部署、不迁移数据库、不连接运行库、不调用模型。本计划只涉及 Git 索引和本地文件。
- 结论用语沿用项目约定：实际运行并通过的写 PASS，没运行的写 NOT_RUN 并说明原因。不把未执行的事项写成通过。
- 每个 PR 的合并、以及任何推送以外的远端操作，都由用户确认。
- 工作语言：说明文字用简体中文，命令、路径、标识符用英文原文。

## Review Focus

- 拉取阶段一的提交后，他人工作区里的 `.claude/settings.local.json` 和 `.codex/skills/` 会消失。合理预期是：这 31 个文件只退出跟踪，本地副本仍在磁盘上，且之后再拉取不会报错。→ Task 2 校验“31 个文件仍在工作区”和“`git ls-files -ci --exclude-standard` 为空”。
- 本地对某个待取消跟踪的文件有未提交改动时，`git rm --cached` 仍会成功；真正的风险是有人误以为“文件被删了”而去恢复提交。合理预期是：`--cached` 只动索引。→ Task 2 用 `git ls-files` 与磁盘存在性两条独立证据证明。
- 删除 `poc1/`、`poc2/` 后，仍有文档在正文里以文字形式提到它们。合理预期是：没有任何相对链接因此失效，读归档说明能知道代码已删除及找回方式。→ Task 5 校验“指向遗留目录的链接为 0”和“坏链总数仍为 11”。
- 行尾或内容在取消跟踪、删除周围被顺带改动。合理预期是：未列出的每个已跟踪文件 blob 哈希完全不变。→ Task 2 与 Task 5 都断言 `changed` 为空。
- tag 打了但没推上去，或指错了提交，导致“找回入口”实际不存在。合理预期是：远端能查到该 tag，且它解引用到基线提交。→ Task 4 校验 `git ls-remote` 与 `rev-parse`。

---

### Task 1: 设计与计划入库

**Files:**
- Create: `docs/superpowers/specs/2026-11-28-codebase-organization-design.md`（已写好在工作区，尚未跟踪）
- Create: `docs/superpowers/plans/2026-11-28-codebase-organization.md`（本文件）
- Modify: `AGENTS.md`（新增「多代理编排（Orca）」一节）
- Branch: `reorg/stage-1-cleanup`，从 `b728149` 起

**Interfaces:**
- Produces: 分支 `reorg/stage-1-cleanup`，其第一个提交含上面两份文档。后两个任务在这个分支上继续提交。

- [ ] **Step 1: 从基线建分支**

```bash
git switch -c reorg/stage-1-cleanup b728149
git rev-parse --short HEAD   # 期望输出 b728149
```

- [ ] **Step 2: 确认待提交的文件状态**

Run: `git status --short`
Expected: 列出 `?? docs/superpowers/specs/2026-11-28-codebase-organization-design.md` 和 `?? docs/superpowers/plans/2026-11-28-codebase-organization.md`；`AGENTS.md` 在 Step 3 编辑之后才会出现 ` M`。没有其他条目。

- [ ] **Step 3: 在 `AGENTS.md` 中新增编排规范**

在 `## 操作边界` 一节之后、`<!-- CODEGRAPH_START -->` 之前插入下面一节，其余内容不动（用户要求把这条规范写进本文件）。注意保持 UTF-8 无 BOM 与原有行尾。

```markdown
## 多代理编排（Orca）

仅在同时满足两个条件时按本规范编排：Orca 系列 skill（`orca-cli`、`orca-computer-use`、`orchestration` 等）出现在可用 skill 列表中；且 `orca --version`（Windows 上为 `orca.exe --version`）能打印版本号。

- 用户明确要求跨 agent 协作并指名 agent（例如让 Codex 审查代码、Claude 起草计划、Grok 实现改动、Antigravity 处理任务）时，使用 Orca 原生编排，不改用本地 subagent 顶替。
- 需要时加载与版本匹配的指南：`orca skills get orca-cli`、`orca skills get orchestration`。
- Orca 不可用、或上面两个条件不满足时，说明实际错误或缺失的条件，不静默换成别的编排方式。
```

- [ ] **Step 4: 提交**

```bash
git add docs/superpowers/specs/2026-11-28-codebase-organization-design.md \
        docs/superpowers/plans/2026-11-28-codebase-organization.md \
        AGENTS.md
git commit -m "docs: 代码库整理设计与实施计划，补充 Orca 编排规范"
```

- [ ] **Step 5: 记录阶段一的校验基线**

```bash
git rev-parse HEAD
```
Expected: 输出一个完整 SHA，下文记作 `BASE1`。阶段一以它为校验基线，因为设计与计划文档、`AGENTS.md` 都已在这个提交里。

- [ ] **Step 6: 确认提交内容**

Run: `git show --stat --oneline HEAD`
Expected: `3 files changed`，只有 `AGENTS.md` 和那两份文档。

---

### Task 2: 阶段一 —— 取消跟踪误入库文件

**Files:**
- Branch: `reorg/stage-1-cleanup`（Task 1 已建）
- Modify: `.gitignore`
- Create: `.editorconfig`
- Untrack（只动索引，保留工作区文件）:
  - `.claude/settings.local.json`
  - `.codex/skills/**`（28 个文件）
  - `.firecrawl/search-us-president-china.json`
  - `demo-test/k8s/nginx-probe-exec.yaml`
- Test: `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify.mjs`（仓库外，不入库）

**Interfaces:**
- Consumes: Task 1 建立的分支与提交。
- Produces: 阶段一的提交（`.editorconfig` 新增、`.gitignore` 修改、31 个路径退出索引）。Task 3 用它开 PR。
- 约束：`docs/**/*.log` 与 `poc4/docs/**/*.log` 两条否定规则必须留在 `.gitignore` 里，供阶段三、五搬动目录后继续生效。

- [ ] **Step 1: 写出校验脚本（先失败）**

写到仓库外的临时目录，避免进入提交。脚本从 Git 树比对，不信任工作区状态。

```js
// verify.mjs  —— 用法: node verify.mjs <base-sha> <1|2>   （在仓库根目录运行）
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const [base, stage] = process.argv.slice(2);
if (!base || !['1', '2'].includes(stage)) {
  console.error('用法: node verify.mjs <base-sha> <1|2>');
  process.exit(2);
}
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const tree = (rev) => {
  // -z：避免 Git 对非 ASCII 路径（如 xmind/码瑙…md）加引号转义
  const out = new Map();
  for (const rec of git('ls-tree', '-r', '--full-tree', '-z', rev).split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    out.set(rec.slice(tab + 1), rec.slice(0, tab).split(' ')[2]);
  }
  return out;
};
const fail = [];
const eq = (name, actual, expected) => {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  const ok = a === e;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n    实际: ${a}\n    期望: ${e}`}`);
  if (!ok) fail.push(name);
};

const LOGS = [
  'docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/live-ui-resume4-run.log',
  'poc4/docs/evidence/stage-6b/recheck-20260920/lifecycle.log',
];
const LEGACY = /^(frontend|open_design|xmind|poc1|poc2)\//;

const before = tree(base);
const after = tree('HEAD');
const removed = [...before.keys()].filter((p) => !after.has(p)).sort();
const added = [...after.keys()].filter((p) => !before.has(p)).sort();
const changed = [...after.keys()].filter((p) => before.has(p) && before.get(p) !== after.get(p)).sort();

const EDITORCONFIG = 'root = true\n\n[*]\ncharset = utf-8\n';

if (stage === '1') {
  const expectedRemoved = [...before.keys()]
    .filter((p) =>
      p === '.claude/settings.local.json' ||
      p === '.firecrawl/search-us-president-china.json' ||
      p === 'demo-test/k8s/nginx-probe-exec.yaml' ||
      p.startsWith('.codex/skills/'))
    .sort();
  eq('基线中待取消跟踪的路径数为 31', expectedRemoved.length, 31);
  eq('被移除的路径', removed, expectedRemoved);
  eq('新增的路径', added, ['.editorconfig']);
  eq('内容变化的既有路径', changed, ['.gitignore']);
  const missingOnDisk = expectedRemoved.filter((p) => !existsSync(p));
  eq('31 个文件仍在本工作区磁盘上', missingOnDisk, []);
  eq('两份验收日志未受影响', removed.filter((p) => LOGS.includes(p)), []);
  const stillIgnored = git('ls-files', '-ci', '--exclude-standard', '-z').split('\0').filter(Boolean);
  eq('仍被跟踪的已忽略文件', stillIgnored, []);
  // 文件不存在时也报 FAIL，而不是抛异常中断后面的检查
  const ec = existsSync('.editorconfig') ? readFileSync('.editorconfig').toString('utf8') : null;
  eq('.editorconfig 内容符合约定且无 BOM', ec, EDITORCONFIG); // BOM 会成为前导 ﻿，比较即失败
  eq('.editorconfig 含 CR', ec === null ? null : ec.includes('\r'), false);
  const gi = existsSync('.gitignore') ? readFileSync('.gitignore').toString('utf8') : '';
  for (const line of ['!docs/**/*.log', '!poc4/docs/**/*.log', '/.claude/settings.local.json']) {
    eq(`.gitignore 新增行 ${line}`, gi.split(/\r?\n/).includes(line), true);
  }
}

if (stage === '2') {
  const expectedRemoved = [...before.keys()].filter((p) => LEGACY.test(p)).sort();
  eq('基线中待删除的路径数为 52', expectedRemoved.length, 52);
  eq('被移除的路径', removed, expectedRemoved);
  eq('新增的路径', added, []);
  eq('内容变化的既有路径', changed, []);
  for (const d of ['frontend', 'open_design', 'xmind', 'poc1', 'poc2']) {
    eq(`${d}/ 已从磁盘移除`, existsSync(d), false);
  }
  eq('仍有跟踪文件的遗留目录', [...after.keys()].filter((p) => LEGACY.test(p)), []);
  // 链接：不得有相对链接指向遗留目录，坏链总数保持基线 11
  const into = [];
  let broken = 0;
  const dirPrefix = new Set();
  for (const p of after.keys()) {          // Map 只能用 keys()；Object.keys(Map) 永远是空数组
    let d = path.posix.dirname(p);
    while (d && d !== '.') { dirPrefix.add(d); d = path.posix.dirname(d); }
  }
  for (const f of after.keys()) {
    if (!f.endsWith('.md') || f.startsWith('.codex/skills/')) continue;
    let t = readFileSync(f, 'utf8')
      .replace(/```[\s\S]*?```/g, (s) => s.replace(/[^\n]/g, ' '))
      .replace(/`[^`\n]*`/g, (s) => ' '.repeat(s.length));
    const re = /\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
    let m;
    while ((m = re.exec(t))) {
      let x = m[1].replace(/^<|>$/g, '');
      if (/^(https?:|mailto:|#|data:|file:|[A-Za-z]:|\/)/i.test(x)) continue;
      x = x.split('#')[0].split('?')[0];
      if (!x) continue;
      try { x = decodeURIComponent(x); } catch { /* 保留原文 */ }
      const r = path.posix.normalize(path.posix.join(path.posix.dirname(f), x)).replace(/\/$/, '');
      if (LEGACY.test(r)) into.push(`${f} -> ${m[1]}`);
      if (!after.has(r) && !dirPrefix.has(r)) broken++;
    }
  }
  eq('指向遗留目录的相对链接', into, []);
  eq('全仓库坏链总数（基线）', broken, 11);
}

console.log(fail.length ? `\n${fail.length} 项未通过` : '\n全部通过');
process.exit(fail.length ? 1 : 0);
```

- [ ] **Step 2: 运行校验，确认失败**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify.mjs" <BASE1> 1`
（把 `<BASE1>` 换成 Task 1 Step 5 输出的 SHA。）
Expected: FAIL ——「被移除的路径」实际为 `[]`（HEAD 仍等于基线，尚未做任何改动），退出码 1。

- [ ] **Step 3: 把 31 个路径移出索引（只动索引）**

```bash
git rm --cached --quiet .claude/settings.local.json \
  .firecrawl/search-us-president-china.json \
  demo-test/k8s/nginx-probe-exec.yaml
git rm --cached -r --quiet .codex/skills
```

若任一命令因“本地有改动”被拒绝，停止并报告，不要加 `-f`。

- [ ] **Step 4: 确认文件仍在磁盘**

Run: `ls -l .claude/settings.local.json .codex/skills/ui-ux-pro-max/SKILL.md demo-test/k8s/nginx-probe-exec.yaml`
Expected: 三个文件都存在且非零大小。

- [ ] **Step 5: 改 `.gitignore`**

在文件末尾追加（`*.log` 在第 26 行，否定规则必须在其后）：

```gitignore
# 验收证据里的日志是有效证据，不能被上面的 *.log 规则吞掉；阶段三、五搬动目录后仍然覆盖
!docs/**/*.log
!poc4/docs/**/*.log

# 本机私有的工具配置（含凭据）不随仓库分发
/.claude/settings.local.json
```

- [ ] **Step 6: 新增 `.editorconfig`**

内容逐字如下（LF 行尾，无 BOM）：

```ini
root = true

[*]
charset = utf-8
```

- [ ] **Step 7: 确认忽略规则生效**

Run: `git check-ignore --no-index -v .claude/settings.local.json .firecrawl/search-us-president-china.json demo-test/k8s/nginx-probe-exec.yaml`
Expected: 三行都命中规则。

Run: `git check-ignore --no-index -v docs/old_docs/poc4/evidence/stage-6/2026-09-17-project-deletion/live-ui-resume4-run.log poc4/docs/evidence/stage-6b/recheck-20260920/lifecycle.log`
Expected: 退出码 0，两行输出，规则分别以 `!docs/**/*.log` 与 `!poc4/docs/**/*.log` 开头 —— `check-ignore -v` 对被否定规则命中的路径同样打印该规则（不带 `!` 前缀的 `*.log` 才是「未被豁免」）。

- [ ] **Step 8: 提交**

```bash
git add .gitignore .editorconfig
git commit -m "chore: 取消跟踪误入库的本地文件并补 .editorconfig"
```

- [ ] **Step 9: 运行校验，确认通过**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify.mjs" <BASE1> 1`
Expected: 全部项目 PASS，末行「全部通过」，退出码 0。

- [ ] **Step 10: 确认工作区干净**

Run: `git status --short`
Expected: 无输出。

---

### Task 3: 阶段一的 PR

**Files:** 无文件改动。

**Interfaces:**
- Consumes: 分支 `reorg/stage-1-cleanup`（两个提交）。
- Produces: 一个 open 的 PR，等待用户合并。

- [ ] **Step 1: 推送分支**

```bash
git push -u origin reorg/stage-1-cleanup
```

- [ ] **Step 2: 开 PR**

```bash
gh pr create --base master --head reorg/stage-1-cleanup \
  --title "chore: 取消跟踪误入库的本地文件" --body-file - <<'PRBODY'
## 内容

- 取消跟踪 31 个已被 `.gitignore` 命中却仍在索引里的路径，只动索引，本地文件保留：
  `.claude/settings.local.json`（含明文凭据，取消跟踪不改历史）、`.codex/skills/**`（28）、`.firecrawl/search-us-president-china.json`、`demo-test/k8s/nginx-probe-exec.yaml`
- `.gitignore`：补 `/.claude/settings.local.json`；为 `docs/` 与 `poc4/docs/` 下的 `*.log` 加否定规则，避免两份验收日志在后续搬动中被静默漏掉
- 新增极简 `.editorconfig`（只声明 `charset = utf-8`），`AGENTS.md` 早已引用该文件
- 附代码库整理设计与阶段一、二实施计划

## 验证

- `git ls-files -ci --exclude-standard` 输出为空：PASS
- 与基线 `BASE1` 比对 Git 树：移除恰为 31 个路径、新增恰为 `.editorconfig`、既有文件中只有 `.gitignore` 发生变化（其余 blob 哈希不变）：PASS
- 31 个文件仍在本工作区磁盘上：PASS
- 未部署、未迁移、未连接运行库：不适用

## 合并后须知

拉取本提交时，上述 31 个文件会从各自工作区被删除（本地有未提交改动时 Git 会拒绝）。主 checkout 更新前请先备份 `.claude/settings.local.json` 与 `.codex/skills/`，更新后还原；还原后它们处于被忽略状态，不会再被跟踪。

C1（仓库基线明文凭据）的处置仍按用户 2026-10-31 的决定保持原状。
PRBODY
```

- [ ] **Step 3: 记录 PR 链接**

Run: `gh pr view --json url,number --jq '"#" + (.number|tostring) + " " + .url'`
Expected: 输出形如 `#9 https://github.com/...`，把它写进最终汇报。

---

### Task 4: 打并推送找回 tag

**Files:** 无文件改动。在基线提交上创建一个 annotated tag。

**Interfaces:**
- Consumes: 基线提交 `b728149`。
- Produces: 远端 tag `pre-reorg-2026-11`，供 Task 5 删除遗留代码后找回。

- [ ] **Step 1: 确认 tag 尚不存在**

Run: `git tag -l pre-reorg-2026-11`
Expected: 无输出。

- [ ] **Step 2: 创建 tag**

```bash
git tag -a pre-reorg-2026-11 b728149 -m "整理前的完整快照：poc4 目录、poc1/poc2、早期视觉稿与全部文档"
git rev-parse 'pre-reorg-2026-11^{commit}'
```
Expected: 输出 `b728149` 的完整 SHA。

- [ ] **Step 3: 推送 tag**

```bash
git push origin pre-reorg-2026-11
```

- [ ] **Step 4: 确认远端可见**

Run: `git ls-remote --tags origin 'refs/tags/pre-reorg-2026-11*'`
Expected: 至少一行含 `refs/tags/pre-reorg-2026-11`。若失败（网络或权限），记为 NOT_RUN 并报告，不重试超过一次。

---

### Task 5: 阶段二 —— 删除遗留目录

**Files:**
- Branch: `reorg/stage-2-legacy-removal`，从 `b728149` 起
- Delete: `frontend/`（2）、`open_design/`（1）、`xmind/`（1）、`poc1/`（18）、`poc2/`（30），共 52 个文件
- Test: 与 Task 2 同一个 `verify.mjs`，以 `2` 为阶段参数

**Interfaces:**
- Consumes: 基线提交 `b728149`；Task 4 的 tag 作为找回入口。
- Produces: 阶段二的提交（52 个路径删除）。Task 6 用它开 PR。

- [ ] **Step 1: 在基线建独立分支**

```bash
git switch -c reorg/stage-2-legacy-removal b728149
git rev-parse --short HEAD   # 期望 b728149
git status --short           # 期望无输出
```

注意：切到该分支后，Task 1 提交的两份文档不在工作区（它们在 `reorg/stage-1-cleanup` 上）。本计划在执行前已在仓库外留了一份副本：`C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/plan.md`。需要查阅时读那份；不要在阶段二的分支上重新加入这两份文档。

- [ ] **Step 2: 运行校验，确认失败**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify.mjs" b728149 2`
Expected: FAIL ——「被移除的路径」为 `[]`、「`frontend/` 已从磁盘移除」为 `true`，退出码 1。

- [ ] **Step 3: 删除五个目录**

```bash
git rm -r --quiet frontend open_design xmind poc1 poc2
```

- [ ] **Step 4: 确认工作区已无这些目录**

Run: `ls -d frontend open_design xmind poc1 poc2 2>&1`
Expected: 每一项都报 `No such file or directory`。

- [ ] **Step 5: 提交**

```bash
git commit -m "chore: 删除 poc1、poc2 与早期视觉稿等遗留目录"
```

- [ ] **Step 6: 运行校验，确认通过**

Run: `node "C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/verify.mjs" b728149 2`
Expected: 全部 PASS，末行「全部通过」，退出码 0。其中三条是关键：被移除路径恰为 52、既有文件 blob 哈希无一变化、指向遗留目录的相对链接为 0 且坏链总数仍为 11。

- [ ] **Step 7: 确认工作区干净**

Run: `git status --short`
Expected: 无输出。

---

### Task 6: 阶段二的 PR

**Files:** 无文件改动。

**Interfaces:**
- Consumes: 分支 `reorg/stage-2-legacy-removal`（一个提交）。
- Produces: 一个 open 的 PR，等待用户合并。

- [ ] **Step 1: 推送分支**

```bash
git push -u origin reorg/stage-2-legacy-removal
```

- [ ] **Step 2: 开 PR**

```bash
gh pr create --base master --head reorg/stage-2-legacy-removal \
  --title "chore: 删除 poc1、poc2 与早期视觉稿等遗留目录" --body-file - <<'PRBODY'
## 内容

删除 5 个遗留目录，共 52 个文件：

| 目录 | 文件数 | 说明 |
| --- | --- | --- |
| `frontend/` | 2 | 早期静态视觉稿，全仓库无引用 |
| `open_design/` | 1 | 早期工作台静态原型，无引用 |
| `xmind/` | 1 | PRD v3.0 思维导图大纲，已被 PRD v4.0 取代 |
| `poc1/` | 18 | 验证阶段代码；其中的 PRD 与建议文档是 `docs/` 下同名文件的旧版本 |
| `poc2/` | 30 | 验证阶段代码 |

找回方式：tag `pre-reorg-2026-11`（指向整理前基线 `b728149`）保存了完整快照。两份 POC2 设计与计划仍作为历史资料留在 `docs/old_docs/` 中。

## 验证

- 与基线 `b728149` 比对 Git 树：移除恰为 52 个路径、无新增、既有文件 blob 哈希无一变化：PASS
- 指向这五个目录的相对链接为 0；全仓库坏链总数仍为基线的 11 条：PASS
- 五个目录已从磁盘移除：PASS
- 未部署、未迁移、未连接运行库：不适用

## 与其他分支的关系

本 PR 与阶段一（取消跟踪误入库文件）改动的文件集不相交，可按任意顺序合并。
PRBODY
```

- [ ] **Step 3: 记录 PR 链接**

Run: `gh pr view --json url,number --jq '"#" + (.number|tostring) + " " + .url'`
Expected: 输出 PR 编号与链接，写进最终汇报。

---

## 收尾

- [ ] **清理**：本步骤由协调者（Claude）在 Codex 复审结束后执行。工作进程**不要删除** `C:/Users/shili/AppData/Local/Temp/claude/manao-reorg/` 下的任何文件——`verify.mjs` 与 `plan.md` 复审时还要用。
- [ ] **汇报**：两个 PR 的编号与链接、每个校验项实际结果、tag 是否推送成功、以及未执行项的 NOT_RUN 说明。
- [ ] **不自行合并**：两个 PR 的合并由用户决定。阶段三开始前需要再确认一次没有在途分支。
