# 团队功能验收记录

Issue #16 分支为 `Chocologication/issue-16`，本地验收起始于 2026-12-09，Phase 1 真实集群发布与全栈验收完成于 2026-12-09 至 2026-12-10，Phase 2 本地实现与局部自动化验证完成于 2026-12-10。交付覆盖 Phase 1（Task 1–8，D-1 至 D-7 决策基线；D-1 建团数、单团成员数与单团项目数默认上限均为 5，每人每任务限 1 个团队项目）以及 Phase 2（Task 9–10 / Req #5，四格式站内预览与 AI Studio 团队资料导入、`read_attachment`、`V24` 与 `pi-worker` v2 契约）。当前结论：Phase 1 的**本地实现、局部自动化验证、云端 V23 迁移、真实集群发布与双账号全栈浏览器 E2E 均为 `PASS`**；Phase 2（M4/M5）的**本地实现、局部自动化验证、生产构建、Mock 双会话浏览器闭环、云端三镜像发布与 `V24` 迁移、以及真实集群双账号验收均为 `PASS`**（2026-12-11 真实 Chromium 双账号的四格式预览、Studio 团队资料导入、D-6、账号切换、队长真实 LLM `read_attachment`、真实 FastAPI `RUNNING` Run 与公网 `30141 /health/ready` `200`、队长只读运行监控/日志/跨账号访问隔离及解散级联零残留清理均为 `PASS`）。勘误说明：本地 `.xlsx` 上传（`POST /api/v1/projects/{projectId}/assistant/attachments`）实测返回 `200` 且草稿与提取文本均通过，首轮验收因清单误按 `201` 口径核对曾记为 `FAILED`；经源码核查 `StudioController.java:61`（既有 V21 契约 `upload` 返回 `200 OK`，仅 Issue #16 新增 `from-team-material` 返回 `201`），该项及 Phase 2 真实集群整体验收均勘误为 `PASS`。队员账号真实 LLM 调用、`<50ms` 延迟/并发压测与用户人工验收仍为 `NOT_RUN`。决策和任务拆分见[团队功能设计](../specs/2026-12-09-team-management-design.md)和[实施计划](../plans/2026-12-09-team-management.md)。

## 源码与已执行验证

| 阶段 | 本地提交 | 已执行命令 | 实际输出与状态 |
| --- | --- | --- | --- |
| 设计与实施计划 | `8631d0f` | — | D-1 至 D-7 的设计和 Task 1–8 的实施基线 |
| M1 迁移、团队与任务项目（Task 1–3） | `d505ea5` | 下方 M1 三组 Maven 命令 | 29、14、59 项，共 102 项，0 失败、0 错误、0 跳过，三组均输出 `BUILD SUCCESS`，`PASS` |
| M2 资料、队长监控与解散（Task 4–6） | `ec8b392` | 下方 M2 四组 Maven 命令 | 50、25、135、123 项，共 333 项，0 失败、0 错误、0 跳过，四组均输出 `BUILD SUCCESS`，`PASS` |
| M3 前端回归（Task 7–8） | `5ae75b2` | `pnpm --dir frontend test` | 121 个测试文件、1,986 项测试通过，`PASS` |
| M3 浏览器边界 | `5ae75b2` | `pnpm --dir frontend test:boundary` | 构建后复跑 36/36 通过，输出 `Browser boundary check passed.`，`PASS` |
| M3 生产构建 | `5ae75b2` | `pnpm --dir frontend build` | TypeScript（`tsc -b`）与 Vite 构建成功，`PASS` |
| M3 本地 Mock 浏览器闭环 | `5ae75b2` | `pnpm --dir frontend exec playwright test -c playwright.team-management.config.ts` | Chromium 独立双会话，Stateful Mock API 与 Mock WebSocket，1/1 通过，`PASS` 仅适用于该 Mock 闭环 |
| 云端首轮构建、V23 迁移与发布 | `3267e0f` | GH Actions `48319983383`、`kubectl -n manao-stage6b set image` | `backend`/`frontend` 不可变 digest 上线；`manao_poc4_6b` 先全量备份并在 disposable schema 预演 `V23` 零错误后正式升级 `23/23`；`deploy/backend` 39 项环境变量字节一致保留，`PASS` |
| Run/Build Job 资源上限收紧与发布 | `3c55407` | GH Actions `48477748075`、`kubectl -n manao-stage6b set image deploy/backend` | Run/Build Job 固定上限由 `8C/16Gi` 收紧至 `2C/4Gi/10Gi`；`backend` 不可变 digest 滚动上线，39 项环境变量校验一致，`PASS` |
| 真实集群全栈双账号验收（Round 2） | `3c55407` | 真实 Chromium 双隔离上下文（无 MSW）+ 真实 HTTP/WS + `kubectl` + `manao_poc4_6b` 只读核查 | 不缩容 `manao-pi-worker`、不 `cordon` 节点；建团、邀请、锁定模板、双团队项目、四格式资料与伪造拒收、真实 `RUNNING` Run（`2C/4Gi` 上限与公网 NodePort `200`）、队长只读监控实时日志、6/6 越权 `404`、`run_share` 发布与解散撤权、WS `4403` 断流及 K8s/MySQL 零残留全部 `PASS` |
| Phase 2 M4 资料四格式站内预览（Task 9） | `13e3783` | 下方 M4 Maven 命令（4 组资料/预览套件） | 14 项（`DocumentParserSupportTest` 3、`TeamMaterialServiceTest` 4、`TeamMaterialHttpContractTest` 3、`TeamMaterialPreviewTest` 4），0 失败、0 错误、0 跳过，`PASS` |
| Phase 2 M5 Studio 导入、read_attachment 与 V24（Task 10） | `531d4ba` | 下方 M5 Maven 命令（12 组套件，含 `AccountSchemaTest`） | 141 项（0 失败、0 错误、0 跳过），覆盖 `V24` 升级、`.xlsx` 解析与 `429 AI_BUSY` 映射、`from-team-material` 严苛 JSON HTTP 契约、CHAT/TASK `read_attachment` 分页与 v1/v2 兼容，`PASS` |
| Phase 2 M5 pi-worker v2 契约与构建（Task 10） | `531d4ba` | `pnpm --dir pi-worker test`、`pnpm --dir pi-worker build` | 306 通过、1 跳过（既有环境跳过项），TypeScript 构建成功，v2 黄金夹具 SHA-256 跨端一致，`PASS` |
| Phase 2 前端回归、边界与生产构建（Task 9–10） | `531d4ba` | `pnpm --dir frontend test`、`pnpm --dir frontend test:boundary`、`pnpm --dir frontend build` | 前端单测 2,027 项通过；`test:boundary` 36/36 通过（`Browser boundary check passed.`）；`tsc -b` 与 Vite 生产构建通过，`PASS` |
| Phase 2 本地 Mock 浏览器闭环（Task 9–10） | `531d4ba` | `pnpm --dir frontend exec playwright test -c playwright.team-management.config.ts` | Chromium 独立双会话，Stateful Mock API 与 Mock WebSocket（含四格式站内预览、全团与任务资料导入 Studio、个人项目零泄漏、队长监控与解散），1/1 通过，`PASS` 仅适用于该 Mock 闭环 |

M1、M2 与 Phase 2（M4/M5）后端集成测试均使用隔离的本机 MySQL 8.0.43 与 UUID disposable schema，运行库 `manao_poc4` 和 `manao_poc4_6b` 均未触碰。M2 的 333 项取自上述四组定向命令各自的最终 Maven 输出。留存的 Surefire XML 报告目录包含各阶段定向运行结果，有重叠，不跨组重复相加。

以下为已执行命令的测试选择器。使用 Maven 3.9.11 的 `mvn.cmd` 和批处理模式，日志输出选项 `-l` 的本机路径省略。

### M1 命令

```powershell
mvn.cmd -B -f backend/pom.xml -Dtest=TeamUpgradeMigrationTest,JdbcTeamStoreTest,RunShareUpgradeMigrationTest,StudioUpgradeMigrationTest,FlywaySchemaTest,AccountSchemaTest,ProjectDeletionStateMigrationTest test
mvn.cmd -B -f backend/pom.xml -Dtest=TeamServiceTest,TeamInvitationServiceTest,TeamHttpContractTest,JwtAuthenticationFilterTest test
mvn.cmd -B -f backend/pom.xml -Dtest=TeamTaskAndProjectServiceTest,TeamTaskHttpContractTest,ProjectLimitTest,ProjectAuthorizationTest,ProjectCreateHttpContractTest,ProjectDeleteHttpContractTest,ProjectRuntimeSpecTest test
```

### M2 命令

```powershell
mvn.cmd -B -f backend/pom.xml -Dtest=DocumentParserSupportTest,TeamMaterialServiceTest,TeamMaterialHttpContractTest,StudioCoreTest,StudioReadToolsTest test
mvn.cmd -B -f backend/pom.xml -Dtest=TeamMonitoringServiceTest,TeamMonitoringSecurityTest,RunLogWebSocketTest,LogTicketServiceTest test
mvn.cmd -B -f backend/pom.xml -Dtest=TeamDisbandmentSagaTest,RuntimeMaintenanceLoopTest,RunStateReducerTest,RunObservationServiceTest,RunRecoveryServiceTest,ProjectRecoveryServiceTest,ProjectCleanupServiceTest,ProjectProvisioningServiceTest,RunShareLifecycleTest,WorkspaceJdbcStoreTest,WorkspaceControllerTest,StudioSseHttpTest test
mvn.cmd -B -f backend/pom.xml -Dtest=TeamHttpContractTest,AgentConversationCompactionTest,AgentLiveOutputTest,TerminalWebSocketTest,JdbcRunStoreTest,RunControllerTest,ProjectCreateHttpContractTest,CreationEndpointRecoveryServiceTest test
```

### Phase 2（M4 / M5）命令

```powershell
# M4（Task 9）后端 4 套件（14/14 PASS）
mvn.cmd -B -f backend/pom.xml -Dtest=DocumentParserSupportTest,TeamMaterialServiceTest,TeamMaterialHttpContractTest,TeamMaterialPreviewTest test

# M5（Task 10）后端 12 套件（141/141 PASS，含 AccountSchemaTest 与 V24 升级迁移）
mvn.cmd -B -f backend/pom.xml -Dtest=AgentProjectEnvironmentTest,AgentProjectToolsTest,StudioCoreTest,StudioReadToolsTest,StudioSseHttpTest,StudioTeamMaterialAttachmentTest,AccountSchemaTest,FlywaySchemaTest,RunShareUpgradeMigrationTest,StudioUpgradeMigrationTest,TeamUpgradeMigrationTest,ProjectDeletionStateMigrationTest test

# pi-worker 与 frontend 验证
pnpm --dir pi-worker test
pnpm --dir pi-worker build
pnpm --dir frontend test
pnpm --dir frontend test:boundary
pnpm --dir frontend build
pnpm --dir frontend exec playwright test -c playwright.team-management.config.ts
```

## Phase 1 真实集群发布与全栈验收证据（`manao-stage6b`）

### 1. 部署镜像、环境变量保留与 V23 运行库迁移

- **线上不可变镜像（`manao-stage6b`）**：
  - `deploy/backend`：`chocologic/manao_images_repository@sha256:f609d25a659cee0bf80c0c8fb18df8ab6098532ef890a432174129aac01a9def`（GH Actions Run `48477748075`，commit `3c55407`，含 Run/Build Job `2C/4Gi/10Gi` 上限收紧）
  - `deploy/frontend`：`chocologic/manao_images_repository@sha256:f80c9e62b8bd318e72b022b6d2c6fddc43ab654eddffae79c0a244dd5d2a4ca8`（GH Actions Run `48319983383`，commit `3267e0f`，`VITE_ENABLE_AI=true`）
  - `deploy/backend` 通过 `kubectl set image` 滚动更新，发布前后 39 项环境变量（含 AI 与 Node runner 变量）JSON 规范化 SHA-256 逐字节一致（`4cc91f0fc96ab978cb603d821b21a85fe7b8fadc646bf19f54b85ed654c70de1`）。
- **数据库迁移（`manao_poc4_6b`）**：先导出完整迁移前备份并在临时库 `manao_v23_dryrun_tmp` 演练 `V23__team_management.sql` 零错误后，线上 Flyway 执行 `V23 - team management` 成功（`23/23` `success=1`，耗时 `899ms`），6 张 `team*` 表均为 `utf8mb4_0900_ai_ci`，既有 `app_user`、`project`、`run_share` 与平台 PVC `data-mysql-0` 完好。
- **首轮集群容量记录（2026-12-09 Round 1，历史归档）**：集群优化前在 `node1` 仅余 `1468Mi` 内存时，首个新工作区 Pod 落于 `node1` 致其剩余 `956Mi < 1Gi`，触发 `FailedScheduling`（`1 Insufficient memory, 1 Insufficient cpu`），使 Round 1 仅闭合了 Scenario 1–4、队长只读 DOM 与越权 `404`、WS `4403` 及解散清理，未能验证真实 `RUNNING` Run。经用户完成集群清理与 `3c55407` 上线后，`node1` 释放至 `6870m / 12.57Gi`、`node2` 为 `2675m / 12.14Gi`，Round 2 在不缩容 `manao-pi-worker` 且不 `cordon` 节点的前提下完成全部全栈闭环。

### 2. 2026-12-10 Round 2 全栈双账号实测结果

在 `http://1.12.245.235:30080` 以两套隔离的真实 Chromium 会话（无 MSW）分别登录队长账号与队员账号，并结合直连 HTTP/WebSocket、`kubectl` 与只读 MySQL 查询完成以下核验：

1. **个人项目隔离基线**：双方各建 1 个 `python-console` 个人项目并达 `READY`（`8c8c934a-7965-4137-9286-551bf9e1b59f`、`b600d44f-0420-4615-9b89-7cbe52ad86a7`），`GET /api/v1/projects` 均返回 `personalCount=1`。
2. **建团与邀请（Req #1/#2）**：队长建团 `acc-p1-team-015362`（`8a401cca-ac98-4772-8024-f2c48d65386f`，`CAPTAIN`）；邀请不存在用户被拒 `404 TEAM_INVITEE_NOT_FOUND` 且待处理邀请数保持 `0`；邀请已注册队员后，队员在 `AppChrome` 顶栏角标 `待处理团队邀请 1` 接受邀请成为 `MEMBER`。
3. **锁定模板任务与双项目隔离（Req #3/#7）**：队长发布锁定 `python-fastapi-web` 的任务（`49cd0013-ffdf-4f84-92eb-a4d9419e8c7c`）；队员 API 传错模板 `python-console` 被拒 `409 TEAM_TEMPLATE_LOCKED`；UI 下拉禁用并显示“由队长指定，不可修改”；队员（`2166ca72-c0a3-4dc2-9ad3-79fe848dd08f`，NodePort `30141`）与队长（`35acb131-b46e-4269-a62c-ded0e356adf1`，NodePort `30142`）均经 UI 创建并达 `READY`；队员同任务二次建项目被拒 `409 TEAM_TASK_PROJECT_ALREADY_EXISTS`；双方个人列表仍仅含各自个人项目（`personalCount=1`）。
4. **四格式资料上传、伪造拦截、鉴权下载与工作台抽屉（Req #4）**：缺 `xl/workbook.xml` 的伪造 ZIP 与纯文本 `.xlsx` 均被拒 `422 TEAM_MATERIAL_UNSUPPORTED`；队长经 UI `multipart/form-data` 上传真实 `acc-diagram.jpg`、`acc-guide.pdf`、`acc-spec.docx`、`acc-metrics.xlsx` 均 `201` 且元数据与 SHA-256 一致；队员尝试上传/删除均按零泄漏契约被拒 `404 TEAM_NOT_FOUND`；队员浏览器事件下载与 HTTP 下载 `4/4` 通过，响应头均含 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Content-Disposition: attachment` 且 SHA-256 逐字节相等；队员在 `WorkbenchShell` 打开只读 `TeamTaskDrawer`，可见任务要求与 4 份可下载资料，无上传/删除控件。
5. **真实 `RUNNING` Run、`2C/4Gi` 上限、公网预览、队长只读监控与 `run_share`（Req #6）**：
   - 队员启动 Run #1（`c3486b83-879f-4460-a786-7e94a48c5761`）并达 `RUNNING`，K8s Pod `manao-run-c3486b83-879f-4460-a786-7e94a48c5761-f2frh` 容器资源核验为 `limits: {cpu: "2", memory: "4Gi", ephemeral-storage: "10Gi"}`、`requests: {cpu: "1", memory: "1Gi", ephemeral-storage: "1Gi"}`；公网地址 `http://1.12.245.235:30141` 实测 `/health/ready` 返回 `200 {"status":"ready"}`、`/api/demo` 返回 `200 {"message":"Hello from Manao"}`。
   - 队长在真实 Chromium 打开 `/teams/:teamId/tasks/:taskId/projects/:memberTeamProjectId/status`：展示 `当前运行 · 正在执行`、公网地址 `http://1.12.245.235:30141` 与经真实 `WS /api/v1/ws/run-logs` 推送的启动日志，DOM 核验 `0` 个 Monaco 编辑器、`0` 个 xterm 终端、`0` 个写/启停/删除/分享/AI 按钮、`0` 个文件输入；6 项跨账号/越权 API 负向核查（含访问队员个人项目、`/api/v1/projects/{memberTeamProjectId}` 读写删、监控接口访问个人项目及队员访问队长监控接口）全部返回 `404`。
   - 队员停止 Run #1 收敛至终态 `CANCELLED` 后发布公开分享（`shareId=53f1f685-e197-4962-b1e3-27b2c1afac91`），解散前匿名访问 `GET /api/v1/public/run-shares/{token}` 返回 `200` 且包含非空日志（`1475` 字符）与终态快照；随后启动 Run #2（`fb7f38db-f2ed-4253-9b00-87b6b820c3e9`）达 `RUNNING`（预览 `200`），并建立保持打开的队长独立日志 WebSocket（收到 `log.replay`）。
6. **活跃态异步解散与 K8s/MySQL 零残留（Req #8）**：
   - 在 Run #2 仍为 `RUNNING`、队长日志 WS 保持打开、公开 `run_share` 仍可访问、4 份资料与 2 个团队项目均存活的状态下，队长于 UI 弹窗输入错误大小写时按钮禁用，输入精确团名确认解散返回 `202 DISBANDING`（`remainingProjects=2, remainingMaterials=4`）。
   - 打开的队长日志 WS 在 `86ms` 内收到关闭码 **`4403`**（`project access revoked`）；立即重新申请 log-ticket 返回 **`404`**；公开分享接口在 `120ms` 内转为 **`410 RUN_SHARE_REVOKED`**；`GET /api/v1/teams/{teamId}` 在 `59.7s` 内收敛至 **`404 TEAM_NOT_FOUND`**，浏览器自动跳转 `/teams` 且解散团队移出列表。
   - **独立 K8s 核验**：两个团队项目及两次 Run 的 Pod、Job、Service（NodePort `30141`/`30142`）、PVC 与 PV 全部为 **`0`**；两个个人项目工作区 Pod 与 PVC 仍为 `Running`/`Bound`。
   - **独立 MySQL 核验（`manao_poc4_6b`）**：6 张 `team*` 表及测试团队项目对应的 `project`、`workspace_operation`、`run`、`run_log_chunk`、`log_ticket`、`project_storage_binding` 均为 **`0`** 行；测试 `run_share` 记录 `revoked_at IS NOT NULL` 且 `description`、`log_text`、`run_snapshot_json` 均为 `NULL`；双方个人项目均为 `READY`。
7. **验收后恢复**：删除 2 个临时个人项目（均 `204` 收敛至 `404`）并清理全部本地临时脚本与凭据文件；复查 `manao-stage6b` 仅保留 `backend`、`frontend`、`manao-pi-worker`、`mysql-0`（全 `1/1 Running`）、基础 Service 与 `data-mysql-0` PVC，MySQL 恢复为 `project=0`、`team=0`、`run=0`、`app_user=6`、`flyway_schema_history=23/23`。

## Phase 2 真实集群发布与双账号验收（2026-12-11）

### 镜像滚动与数据库迁移

- 源码 `85fb2c860f26445ce26be3f59d776718313d1c52`。[GitHub Actions Run 48722322316](https://github.com/Chocologication/Manao/actions/runs/48722322316) 的准备任务和三个 `linux/amd64` 镜像构建推送任务全部成功。

| Deployment | 上线镜像 | 发版前镜像 |
| --- | --- | --- |
| `manao-pi-worker` | `chocologic/manao_images_repository@sha256:4fd2df38b92c550568f691b408dfd6bc3cc32c28457b3fef95b627e4aacb3e40` | `chocologic/manao_images_repository@sha256:84ff2ed7b916fb32df96a4f78d80ef9b99de6187ad9048c546e891f19f605997` |
| `backend` | `chocologic/manao_images_repository@sha256:04356343c88c7571c425e9347ca9ce0a7afb01f6f5c24918a6d7e8029852cca2` | `chocologic/manao_images_repository@sha256:f609d25a659cee0bf80c0c8fb18df8ab6098532ef890a432174129aac01a9def` |
| `frontend` | `chocologic/manao_images_repository@sha256:5fe0413d5f8fef77ee833bccdc1363bf5f020919509e73169ac34b94a48f2f89` | `chocologic/manao_images_repository@sha256:f80c9e62b8bd318e72b022b6d2c6fddc43ab654eddffae79c0a244dd5d2a4ca8` |

- 备份 `manao_poc4_6b` 共 56,262 字节。将备份导入 `manao_v24_dryrun_tmp` 后执行 `V24__studio_team_material_attachments.sql`，确认 `source_team_material_id VARCHAR(64) NULL`、`ix_assistant_attachment_source_material` 和该列无外键，随后删除干跑库。
- 用 `kubectl set image` 依次更新 `manao-pi-worker`、`backend`、`frontend`，每步等待 `1/1 Ready`。后端 `/actuator/health/readiness` 返回 `UP`。线上 Flyway 24 条迁移全部成功，`V24 success=1`。后端 39 项 `env` JSON SHA-256 前后一致（`4cc91f0fc96ab978cb603d821b21a85fe7b8fadc646bf19f54b85ed654c70de1`）。公网首页 `GET /` 返回 `200`，worker 鉴权状态接口返回 `200`。

### 真实 Chromium 与独立核验

通过公开 HTTP 入口使用 Chromium `151.0.7922.34` 两个隔离会话，结合实际 HTTP、Kubernetes 和只读 MySQL 核验。浏览器未启用 MSW。

1. **个人、团队与锁定任务**。双方各创建一个 `python-console` 个人项目并达到 `READY`。队长建团、队员接受邀请成为 `MEMBER`。任务绑定 `python-fastapi-web`，传错模板返回 `409 TEAM_TEMPLATE_LOCKED`，队员 UI 创建团队项目并达到 `READY`，NodePort 为 `30141`。
2. **四格式预览（Req #5a）**。团队详情及 `TeamTaskDrawer` 分别通过 JPG、PDF、DOCX、XLSX 四项。JPG 实测宽度 480 像素，缩放和重置生效。PDF `blob:` iframe 两处均实测 735px，新窗口打开与下载均通过，下载 SHA-256 与原文件一致。DOCX 渲染段落与表格，XLSX 两个工作表可切换。DOCX/XLSX 预览接口返回 `200` 结构和 `no-store`、`nosniff`。JPG/PDF 请求结构化接口返回 `422 TEAM_MATERIAL_PREVIEW_UNSUPPORTED`，非成员返回 `404`。
3. **Studio（Req #5b）**。个人工作台的资料选择器和加载文案各为 0。团队选择器同时列出全团共享和本任务资料，排除其他任务。队员导入共享 XLSX、任务 DOCX 和 JPG 共三次，均以仅含 `materialId` 的 JSON 请求写入草稿，HTTP `201`，三条数据库行均记录 `source_team_material_id`。未知字段返回 `422`，个人项目、跨团队及其他所有者调用均为 `404`。
4. **本地 XLSX 状态码（契约口径勘误为 `PASS`）**。浏览器上传产生可见草稿附件，MySQL `extracted_text` 非空；`POST /api/v1/projects/{projectId}/assistant/attachments` 实测返回 `200`。首轮验收清单误套用 `201` 预期（与新增导入接口混淆）曾记为 `FAILED`；经核查 `backend/src/main/java/com/manao/poc4/ai/studio/StudioController.java:61`，既有 V21 契约 `StudioController.upload` 直接返回 `Attachment`（`200 OK`），仅 Issue #16 新增接口 `POST .../attachments/from-team-material`（`StudioController.importTeamMaterial`，第 62–71 行）显式返回 `201`。按既有 V21 契约口径，本项勘误为 `PASS`。
5. **D-6 与账号隔离**。团队保持 `ACTIVE` 时队长删共享资料返回 `204`，原资料下载转为 `404`；已导入附件行保留，队员下载仍返回 `200`，字节一致。预览关闭时校验 ObjectURL 撤销。同一 Chromium 上下文切换账号后，队长读队员附件返回 `404`，队员重登读回 `200`，复测期间 `TypeError` 为 0。
6. **真实 LLM 与 v2 环境**。队长账号有一个工具可用模型，队员未配置模型。用队长的团队项目向真实模型通过 Studio 提交带已导入 DOCX 的 `TASK`，结果 `COMPLETED`。MySQL `agent_task.environment_json` 为 `schemaVersion=2` 且包含 `read_attachment`，`agent_tool_call` 有一次 `COMPLETED` 的 `read_attachment`。队员账号的真实 LLM 调用为 `NOT_RUN`。
7. **Phase 1 回归与 Req #8**。真实 FastAPI Run 达到 `RUNNING`。公网 `30141 /health/ready` 返回 `200`（`PASS`）。队长只读运行监控、日志与跨账号访问隔离为 `PASS`。通过浏览器解散含正在运行项目和已导入附件的团队，HTTP `202 → 404`；附件下载为 `404`。独立核对关联 Pod、Job、Service、PVC、PV 均为 0，六张团队表及对应 `project`、`workspace_operation`、`assistant_attachment` 等归零。解散后双方个人项目仍为 `READY`。
8. **现场恢复**。经应用 API 清理验收创建的个人项目并核对集群资源，运行库 `project=0`、`team=0`、`assistant_attachment=0`、`app_user=6`、Flyway `24/24`。`backend`、`frontend`、`manao-pi-worker` 和 `mysql-0` 均为 `1/1 Running`，平台 MySQL PVC 保持 `Bound`。

## 验收矩阵

| 验收项 | 证据范围 | 状态 |
| --- | --- | --- |
| V22 → V23 迁移与旧数据兼容 | 本地 disposable schema 与 `manao_poc4_6b` 正式运行库（先备份并干跑）验证加法迁移、既有数据与个人项目范围 | `PASS` |
| 建队、邀请与成员权限（Req #1/#2） | 本地服务/HTTP 回归、Mock 双会话与 `manao-stage6b` 真实双账号 Chromium E2E 均覆盖角色、邀请、不存在用户拦截与接受 | `PASS` |
| 任务模板锁定与项目隔离（Req #3/#6/#7） | 本地回归与 `manao-stage6b` 真实集群 E2E 覆盖模板锁定、每人每任务一项目、双成员各建真实项目及个人项目隔离 | `PASS` |
| 团队资料上传与鉴权下载（Req #4） | 本地回归与 `manao-stage6b` 真实集群 E2E 覆盖伪造 `.xlsx` 拒收、四种真实格式上传、队员权限隔离、安全响应头与逐字节下载、工作台只读抽屉 | `PASS` |
| 队长只读监控（Req #6） | 本地回归与 `manao-stage6b` 真实集群 E2E 覆盖真实 `RUNNING` Run、公网预览 `200`、实时 WS 日志流、零写/IDE 控件 DOM 校验及 6/6 越权 `404` | `PASS` |
| 异步解散（Req #8） | 本地回归与 `manao-stage6b` 真实集群 E2E 覆盖活跃 `RUNNING` Run + 打开 WS（`4403`）+ 公开 `run_share`（`410` 且载荷置空）+ 资料/团队项目级联清理，且个人项目完好 | `PASS` |
| 前端构建与浏览器边界 | 本地 TypeScript、Vite 及浏览器边界检查；GH Actions 生产镜像构建与线上运行 | `PASS` |
| 真实集群部署与云端 V23 运行库迁移 | GH Actions 不可变镜像滚动发布（保留 39 项环境变量）、`manao_poc4_6b` `V23` 正式迁移及 Run Job `2C/4Gi/10Gi` 上限实测生效 | `PASS` |
| 真实 Kubernetes NodePort、PVC 和存储类清理实测 | `manao-stage6b` 独立 `kubectl` 核验解散后 Pod/Job/Service（含 `30141`/`30142`）/PVC/PV 全部 `0` 残留，且 `data-mysql-0` 与个人项目不受影响 | `PASS` |
| 真实后端与前端全栈双账号浏览器 E2E（Phase 1） | `http://1.12.245.235:30080` 双隔离 Chromium 会话（无 MSW）串联真实 HTTP/WS/K8s/MySQL 全流程闭合 | `PASS` |
| Phase 2：资料四格式站内预览（Task 9 / Req #5，本地实现与自动化验证） | 提交 `13e3783`；Maven 4 套件 14/14、前端单测、生产构建、`test:boundary` 36/36 与 Mock 双会话 E2E 覆盖 JPG/PDF/DOCX/XLSX 预览及工作台抽屉，0 新增依赖 | `PASS` |
| Phase 2：Studio 团队资料导入、`read_attachment` 与 `pi-worker` v2（Task 10 / Req #5，本地实现与自动化验证） | 提交 `531d4ba`；Maven 12 套件 141/141（含 `AccountSchemaTest`、`V24`、HTTP 严苛 JSON 契约与 CHAT/TASK `read_attachment`）、`pi-worker` 306 通过/1 跳过 + 构建、前端 2,027 项 + `test:boundary` 36/36 + 构建 + Mock 双会话 E2E 1/1，0 新增依赖 | `PASS` |
| Phase 2 真实集群部署与 V24 | [GitHub Actions Run 48722322316](https://github.com/Chocologication/Manao/actions/runs/48722322316)，三镜像滚动、后端 readiness、Flyway `24/24` 及公网首页 | `PASS` |
| Phase 2 四格式预览、Studio 团队资料导入、D-6、会话隔离与级联清理 | 真实双账号 Chromium、HTTP、K8s、MySQL | `PASS` |
| Phase 2 真实 LLM `read_attachment` 与 v2 | 队长团队项目 `TASK COMPLETED`，`schemaVersion=2`，工具调用完成 1 次；队员无模型 | `PASS`（队员 `NOT_RUN`） |
| Phase 2 Studio 本地 XLSX 上传状态码 | UI 附件和 MySQL `extracted_text` 已验证，实测 `200`；首轮曾误按 `201` 口径记 `FAILED`，经核查既有 V21 `StudioController.upload`（`StudioController.java:61`）契约本就返回 `200 OK`（仅新增 `from-team-material` 返回 `201`），勘误为 `PASS` | `PASS` |
| Phase 2 真实集群整体 | 三镜像部署、`V24`、四格式预览、Studio 导入、本地 `.xlsx` 上传（V21 `200 OK` 口径勘误）、D-6、账号隔离、队长真实 LLM `read_attachment`、FastAPI Run/监控与解散零残留均通过；队员真实 LLM、`<50ms` 压测与用户人工验收仍为 `NOT_RUN` | `PASS` |
| `<50ms` 延迟与并发压测 | 定向回归含并发场景，延迟目标和压力负载尚无实测 | `NOT_RUN` |
| 用户人工验收 | 尚无用户人工验收记录 | `NOT_RUN` |
