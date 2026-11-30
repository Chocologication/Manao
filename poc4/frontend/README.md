# Manao Frontend

Manao 工作台浏览器前端应用（React 19、TypeScript、Vite 7、Tailwind CSS 4，集成 Monaco Editor、xterm 与 MSW mock 层；完整依赖见 `package.json`）。工作目录为 `poc4/frontend`。

- 本地开发通过 `vite.config.ts` 将 `/api`（HTTP 与同源 WebSocket，`ws: true`）代理到 `http://127.0.0.1:18080`。
- 生产容器镜像由 `Dockerfile` 构建静态资源并交由 `nginxinc/nginx-unprivileged` + `deploy/nginx.conf` 提供服务与 `/api/` 反向代理。
- 主要目录：`src/`（前端源码，含 `api/`、`app/`、`components/`、`contracts/`、`features/`、`mocks/`、`runtime/`、`spike/`、`styles/`、`terminal/`）、`public-mock/`（MSW service worker 源文件）、`tests/`（`e2e/`、`ui/`、`visual/`、`unit/`、`acceptance/`、`fixtures/`、`support/`、`tools/`）、`scripts/`（边界检查与专题验证脚本）、`deploy/`（`nginx.conf`）。
- 历史阶段设计实现流水、mock 合同说明及 2026-10-20/21 界面交付与发布记录已迁至[前端变更与历史交付记录](../../docs/topics/ai-ui/evidence/frontend-change-record.md)。

## 前置条件

- `Node.js ^22.22.0 或 >=24.0.0`（`package.json` `engines.node` 声明 `>=20`，但 `pnpm-lock.yaml` 中 `react-router@8.3.0` 要求 `>=22.22.0`、`jsdom@29.1.1` 要求 `^20.19.0 || ^22.13.0 || >=24.0.0`，不含 Node 23；`Dockerfile` 固定使用 `node:22.23.2-alpine3.23`）
- `pnpm 10`（`package.json` `packageManager: "pnpm@10.33.0"`；本目录一律使用 `pnpm`，禁止 `npm`）
- 运行基于 Chromium 的 Playwright 套件前需本机已安装 Playwright Chromium 浏览器（如 `pnpm exec playwright install chromium`）；运行 `playwright.config.ts` 的 `chrome` / `edge` projects（如 `pnpm test:e2e:channels` 或显式指定 spec 文件）另需本机已安装 Chrome 与 Edge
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
| 本地 Mock 浏览器套件（MSW） | `playwright.config.ts` 显式单文件脚本（`pnpm test:e2e:large-files`、`pnpm test:e2e:large-writes`、`pnpm test:e2e:large-logs`、`pnpm test:e2e:terminal-stress`）；独立配置 `playwright.login-entry.config.ts`、`playwright.multi-account.config.ts`、`playwright.studio.config.ts`、`playwright.node-runtime.config.ts`、`playwright.ai-ui.config.ts`（注意：既有 `pnpm test:e2e` 与 `pnpm test:e2e:channels` 仅排除 4 份大文件/压测 spec，仍会收集 `tests/e2e/` 下其余全部 spec，含在空环境下模块加载即抛错的 `ai-context.spec.ts` 与 `ai-stage2.spec.ts`） | 自启本地 mock Vite / preview，不连接真实集群或付费模型；用 `playwright.config.ts` 仅跑早期本地 mock 回归时需显式指定 spec，例如 `pnpm exec playwright test tests/e2e/spike.spec.ts tests/e2e/stage1.spec.ts tests/e2e/stage2.spec.ts tests/e2e/stage3.spec.ts tests/e2e/stage4.spec.ts tests/e2e/stage5.spec.ts --project=chromium`（测 Chrome/Edge 通道同理改用 `--project=chrome --project=edge`） |
| 本地独立 UI 合同 / 页面夹具（无 MSW） | `playwright.project-deletion.config.ts`（`pnpm test:e2e:project-deletion`，启用 `serviceWorkers: 'block'` 并拦截 API 路由）；`playwright.ai-image-input.config.ts`（独立 Vite 加载 `tests/ui/ai-image-input.html`） | 自启本地普通 Vite，不使用 MSW，不连接后端或集群 |
| 本地确定性服务、6A 联调与清理工具 | `playwright.ai-terminal-settlement.config.ts`（`pnpm test:e2e:ai-terminal-settlement`）、`playwright.ai-stage4.config.ts`（`pnpm test:e2e:ai-stage4`）：启动本地确定性 HTTP 后端 + scripted worker（需本机 MySQL 与后端 classpath）；`playwright.config.ts` `stage6` project（`pnpm test:e2e:stage6`、`pnpm test:e2e:stage6:stress`、`pnpm test:e2e:stage6:faults`）：`STAGE6_GATE=1` 时禁用 `webServer`，需本机已启动 Vite（4173）、后端（18080）、MySQL 与经 SSH 隧道可达的真实 Kubernetes 集群（非 gate 模式后端不可达则自动 skip）；`playwright.stage6-tools.config.ts`（`pnpm test:stage6:cleanup:resume`）：默认只读检查清理账本，仅在 `STAGE6_CLEANUP_APPLY=1` 时调用服务接口 | 详见对应配置及[前端变更记录](../../docs/topics/ai-ui/evidence/frontend-change-record.md) |
| 云端 / 真实环境与真实模型验收套件 | `playwright.stage6b.config.ts`（`pnpm test:e2e:stage6b`）、`playwright.java-runtime.config.ts`（`pnpm test:e2e:java-runtime`）、`playwright.python-runtime.config.ts`（`pnpm test:e2e:python-runtime`）、`playwright.run-sharing.config.ts`、`playwright.ai-stage1.config.ts`（`pnpm test:e2e:ai-stage1`）、`playwright.ai-stage2.config.ts`（`pnpm test:e2e:ai-stage2`）、`playwright.ai-context.config.ts`（`pnpm test:e2e:ai-context`）、`playwright.ai-output.config.ts`（`pnpm test:e2e:ai-output`）、`playwright.ai-python.config.ts`（`pnpm test:e2e:ai-python`）；`playwright.ai-tab-completion.config.ts`（经 `MANAO_TAB_PHASE` 支持 `local` 与 `cloud`）；`playwright.multi-account-cloud.config.ts` | 均不自启本地 `webServer`；`stage6b`、`java-runtime`、`python-runtime`、`ai-stage1`、`ai-stage2` 在配置加载期仅校验目标 `BASE_URL`，账号凭据/项目 ID/公网端口由对应 spec（模块加载或 `beforeAll`）显式校验失败；`run-sharing`、`ai-context`、`ai-output`、`ai-python`、`ai-tab-completion` 在配置加载期同时校验目标 URL 与凭据/授权参数；`playwright.multi-account-cloud.config.ts` 缺 `MANAO_MULTI_ACCOUNT_BASE_URL` 时在 spec 内全部显式 skip 并标注 `NOT_RUN` |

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
