# 团队功能设计（Issue #16）

日期：2026-12-09。关联需求：GitHub Issue #16（增加团队功能）。当前状态：设计已由用户确认定稿（D-1 配额调整为 5 / 5 / 5，D-2 ~ D-7 按推荐方案确认），所有代码实现、数据库迁移、自动化测试、端到端闭环与环境部署均为 `NOT_RUN`。

调研快照：分支 `Chocologication/issue-16` / `0d519c6`（仅作为本次设计核对源码的时点快照，不作为永久基线）。后续实施必须以实际 checkout 为准，重新核对 Flyway 最新迁移序号与周边接口签名。早期愿景文档 [PRD v4.0](../../../product/prd-v4.0.md) 不自动构成当前范围，一切边界以本文档记录的 Issue #16 需求与已确认决策为准。

## 1. 目标、领域术语与需求追溯

码瑙平台目前面向单用户个人项目工作流。本功能在**不破坏既有个人项目隔离、配额、安全边界和删除语义**的前提下，引入以“队长 / 队员”为核心的轻量团队协作能力：创建团队与邀请已注册用户、发布绑定固定模板的团队任务、共享团队资料、队长只读查看队员任务运行情况、队长自行创建团队项目，以及解散团队后的完整级联清理；并将站内资料预览与 Studio AI 附件直接挂载规划为独立可选二期增强。

### 1.1 领域术语与避撞约定

参照 [领域术语](../../../../CONTEXT.md)，现有核心术语已占用 `Project`（用户项目）、`Workspace`（工作区）、`AgentTask`（编程任务）、`Conversation`（AI 会话）与 `Run`（应用运行）。本专题统一采用以下新术语，避免概念混用：

| 中文术语 | 英文标识 | 语义定义 | 明确避撞 |
| --- | --- | --- | --- |
| 团队 | `Team` | 由一名队长创建、容纳多名已注册成员的协作容器，状态仅 `ACTIVE` / `DISBANDING` | 不与集群 `namespace` 绑定 |
| 团队成员 | `TeamMember` | 用户与团队的归属关系，角色为 `CAPTAIN`（队长）或 `MEMBER`（队员），成员状态为 `ACTIVE` / `REMOVING` | 不引入全局 RBAC 角色体系 |
| 团队邀请 | `TeamInvitation` | 队长向已注册且启用账号发出的显式加入邀请，状态 `PENDING` / `ACCEPTED` / `DECLINED` / `CANCELLED` | 不支持静默强拉进团 |
| 团队任务 | `TeamTask` | 队长在团队内发布的任务要求，创建时永久锁定一个平台内置 `RuntimeTemplate` ID | 不命名为 `AgentTask` 或 `Task` |
| 团队资料 | `TeamMaterial` | 队长上传供团队共享的二进制文件（首版 `.jpg`/`.pdf`/`.docx`/`.xlsx`），可归属整个团队或关联某个 `TeamTask` | 不称为工作区文件或 Run 产物 |
| 团队项目 | 归属团队的 `Project` | `project` 表中 `team_id` 与 `team_task_id` 非空的普通 `Project`，`owner_id` 仍为实际创建者（队员或队长本人） | 不另造第二套项目/容器体系 |

### 1.2 Issue #16 需求追溯矩阵

| 需求编号 | Issue #16 原文 | 阶段归属 | 核心设计映射 | 关键数据/接口/页面 |
| --- | --- | --- | --- | --- |
| Req #1 | 用户可以创建团队并邀请其他已经在码瑙平台注册的用户加入团队 | Phase 1（核心 MVP） | 任意已登录用户可创建团队；按 `username`（主）或规范化 `email`（辅，兼容历史 `email=NULL` 账号）邀请 `enabled=TRUE` 用户，受邀人显式接受/拒绝 | `team`、`team_invitation`、`POST /api/v1/teams`、`POST /api/v1/teams/{teamId}/invitations`、`POST /api/v1/team-invitations/{id}/accept` |
| Req #2 | 创建团队的用户自动成为团队管理员（队长），受邀加入团队的用户为团队成员（队员） | Phase 1（核心 MVP） | 创建团队同事务写入 `CAPTAIN` 成员记录并由数据库唯一索引保证单团队唯一队长；受邀接受写入 `MEMBER`；成员可退出或被队长移出，队长退出须解散 | `team_member`（`uq_team_single_captain`）、`DELETE /api/v1/teams/{teamId}/members/{userId}`、`POST /api/v1/teams/{teamId}/leave` |
| Req #3 | 队长可以发布任务要求，并选择相应的项目模板，队员在完成团队任务的时候只能使用队长选定的项目模板 | Phase 1（核心 MVP） | `team_task` 持久化不可变 `template_id`；专用建项目端点在服务端锁 `team FOR UPDATE` 并强制校验模板一致（不匹配返回 `409 TEAM_TEMPLATE_LOCKED`）；Web 模板仍允许创建者自选集群空闲 `publicPorts` | `team_task`、`POST /api/v1/teams/{teamId}/tasks`、`POST /api/v1/teams/{teamId}/tasks/{taskId}/projects`、`CreateProjectForm`（`lockedTemplateId`） |
| Req #4 | 同时队长可以上传资料（首版暂定 `.jpg` `.pdf` `.docx` `.xlsx` 格式），队员可以下载资料查看 | Phase 1（核心 MVP） | `multipart/form-data` 上传；复用 `pdfbox` + `poi-ooxml` 做魔数/ZIP 结构/安全上限校验并预提取文本；元数据与 `MEDIUMBLOB` 分表存储（抽象 `TeamMaterialBlobStore`）；鉴权下载返回安全响应头 | `team_material`、`team_material_blob`、`POST /api/v1/teams/{teamId}/materials`、`GET /api/v1/teams/{teamId}/materials/{materialId}/download` |
| Req #5 | （可选）队员可以直接在码瑙里查看上传的资料，也可以直接在 agent 的附件添加团队的资料 | Phase 2（可选增强） | **5a 站内预览**：`.jpg` Blob 图片、`.pdf` Blob `<iframe>`/新窗、`.docx`/`.xlsx` 后端 POI 有界 JSON + 纯 React 只读渲染；**5b Studio 附件挂载**：受控服务端按引用导入 `assistant_attachment` + `read_attachment` 分页只读工具突破 `TASK` 1,800 字符截断 | `GET .../materials/{materialId}/preview`、`POST /api/v1/projects/{projectId}/assistant/attachments/from-team-material`、`StudioReadTools`、`AgentProjectTools`、`pi-worker/src/project-tools.ts` |
| Req #6 | 成为团队成员以及队长的用户本身的用户项目不受影响，队长只能查看团队成员的团队任务的运行情况 | Phase 1（核心 MVP） | 个人项目 `team_id IS NULL` 独立享有 `8` 项目配额、独立重名作用域与默认列表；既有 `/api/v1/projects/{projectId}/**` 保持 100% 仅限 `owner_id`；队长监控走独立只读前缀与 `TeamProjectAccessService` 原子守卫，禁止调用 `ensureWorkspaceAvailable()`，前端使用独立只读页 | `GET /api/v1/projects?scope=personal\|team\|all`、`GET /api/v1/teams/{teamId}/tasks/{taskId}/projects*`、队长 `log-ticket`、`TeamMemberProjectStatusPage` |
| Req #7 | 队长本身也可以创建团队项目 | Phase 1（核心 MVP） | 团队任务建项目接口与前端“创建我的团队项目”流程对 `CAPTAIN` 和 `MEMBER` 完全一视同仁，队长创建的团队项目同样绑定 `(team_id, team_task_id)` 并纳入解散清理范围 | `POST /api/v1/teams/{teamId}/tasks/{taskId}/projects`、`TeamTaskDetailPage` |
| Req #8 | 队长可以解散团队，解散之后团队的资料、任务以及成员创建的团队项目都会被清除 | Phase 1（核心 MVP） | `POST /api/v1/teams/{teamId}/disband` 同步置 `team.state='DISBANDING'`（`202 Accepted`）并立即阻断一切新操作；`TeamCleanupReconciler` 后台可重入 Saga 清除资料、撤销并清空关联 `run_share`、围栏 `CREATING`、停止活跃 Run/AgentTask/Studio CHAT、按项目级清理 K8s 资源与 DB 行，最后核验归零后清除团队元数据 | `TeamCleanupReconciler`、`RuntimeMaintenanceLoop`、`ProjectProvisioningService` 围栏、`WorkspaceJdbcStore.deleteProjectForTeamCleanup` |

### 1.3 首版明确非目标

- 不支持多人实时协同编辑同一份代码工作区，不放开队长编辑、终端交互、启停运行或读取队员工作区源码/AI 模型凭据。
- 不支持自定义容器镜像、自定义模板文件，也不引入多级管理员/副队长/自定义 RBAC 权限系统。
- 首版不引入独立对象存储服务（MinIO/S3）或给无状态 Backend 挂载共享 PVC，但保留 `TeamMaterialBlobStore` 抽象接口。
- 不通过邮件发送团队邀请（沿用站内邀请流，兼容历史 `email=NULL` 账号）。
- Phase 2b 仅扩展默认启用的 **Studio Assistant**（`CHAT` + `TASK`），不扩展已退居历史入口的旧版 `AgentConversationPanel`。

## 2. 从第一性原理推导最小架构

团队功能的本质约束有四条：**（1）复用既有单项目运行时隔离模型**（避免复制 Pod/PVC/Run/AI 基础设施）；**（2）个人项目与团队项目硬隔离**（配额、命名、列表、权限互不污染）；**（3）队长只读监控零越权、零写副作用**；**（4）解散团队是跨多用户、跨 K8s 资源的不可逆级联清理，必须异步可重入且永不误伤平台或个人资源**。

### 2.1 关键架构取舍

| 维度 | 备选方案 | 推荐方案 | 决策依据 |
| --- | --- | --- | --- |
| 团队项目建模 | 另建 `team_project` 平行表与独立运行链路 | 在 `project` 表增量添加可空 `team_id`、`team_task_id` | 团队项目本质仍是归属于 `owner_id` 的完整开发单元；复用 `Workspace` / `Run` / `Dependency` / `Studio` / `K8s` 全链路且不破坏个人项目（`NULL`） |
| 配额与重名约束 | 团队项目挤占个人 8 项目配额与全局重名索引 | 个人配额（8 个）仅统计 `team_id IS NULL`；团队项目每 `(team_task_id, owner_id)` 限 1 个 + 单团队总上限（默认 5）；用 `VIRTUAL` 作用域列隔离重名并拆分错误码 | 直接满足 Req #6“个人项目不受影响”，同时修复 `ProjectService` 将重名 `DuplicateKeyException` 误报为 `PROJECT_LIMIT_REACHED` 的既有缺陷 |
| 队长只读监控 | 放宽 `/api/v1/projects/{id}/**` 允许队长读并复用 `WorkbenchShell` | 既有 `/api/v1/projects/**` 保持 100% `owner_id` 校验；新增 `/api/v1/teams/{teamId}/...` 专用只读端点 + 独立前端监控页 | 杜绝误调 `ensureWorkspaceAvailable()` 产生 K8s 写副作用，结构性阻断个人项目探测、文件写、终端、AI Key 与分享接口泄漏 |
| 资料存储介质 | 立即引入 MinIO/S3 或为 Backend 挂 RWX PVC | 抽象 `TeamMaterialBlobStore`，首版以 `JdbcTeamMaterialBlobStore` 落地于独立 `team_material_blob` 表 | 零新增基础设施（适配现有单实例 1Gi 无状态 Backend + MySQL 8），拆分元数据与 `MEDIUMBLOB` 避免列表全表扫描，且保留未来平滑切 S3 的接缝 |
| 资料上传协议 | 沿用 Studio 的 JSON Base64 上传 | `multipart/form-data` 上传（单文件 `<= 8 MiB`） | 8 MiB 文件经 Base64 膨胀至 `~11.18 MB`，会直接撞穿 [nginx.conf](../../../../frontend/deploy/nginx.conf) 硬编码的 `client_max_body_size 11000000` |
| 解散团队清理 | 同步 HTTP 循环调用 `ProjectCleanupService.delete()` | `DISBANDING` 持久化状态 + `RuntimeMaintenanceLoop` 驱动 `TeamCleanupReconciler` 异步可重入 Saga | 单项目 K8s 清理预算长达 90s，且普通删除遇 `CREATING` / 活跃 `Run` / 活跃 `AgentTask` 直接 409 拒绝并遗漏无外键的 `run_share` 与内存 `Studio` 聊天流 |
| Optional Req #5 | 前端引入 SheetJS / PDF.js；将文档全文塞入 `TASK` prompt | 5a 用 Blob `<img>`/`<iframe>` + 后端 POI 有界 JSON 渲染 `.docx`/`.xlsx`；5b 受控导入 `assistant_attachment` + `read_attachment` 分页工具 | 前端零新依赖且规避 SheetJS CVE；`read_attachment` 严格遵守 `pi-worker` 无 PVC、64 KiB 启动载荷与 2 MiB 历史条目合同，根治 `StudioService` 1,800 字符截断 |

### 2.2 系统架构与权限隔离流

```mermaid
flowchart LR
    subgraph Client["前端 SPA（React / Router / TanStack Query）"]
        PPage["/projects · 个人与团队项目视图"]
        TPage["/teams 与 /teams/:teamId · 团队、邀请、资料与任务"]
        MonPage["/teams/:teamId/tasks/:taskId/projects/:projectId/status · 队长独立只读运行监控页"]
        WB["WorkbenchShell · 仅 owner 进入（个人或团队项目）"]
    end

    subgraph Backend["Spring Boot 后端（com.manao.poc4）"]
        ProjAPI["/api/v1/projects/** · 100% owner_id == currentUser"]
        TeamAPI["/api/v1/teams/** 与 /api/v1/team-invitations/** · 成员与队长角色守卫"]
        MonAPI["/api/v1/teams/{teamId}/tasks/{taskId}/projects/** · TeamProjectAccessService 只读守卫"]
        WS["WS /api/v1/ws/run-logs · 复用单次 Ticket（绑定 auth_version）"]
        Saga["TeamCleanupReconciler · RuntimeMaintenanceLoop 周期与启动驱动"]
        MatStore["TeamMaterialBlobStore · v1 JdbcTeamMaterialBlobStore"]
    end

    subgraph DataInfra["持久化与运行时边界"]
        DB[("MySQL 8 · team* / project / run / run_share / assistant_*")]
        K8s["Kubernetes 项目级资源 · manao.poc4/project-id 严格隔离"]
        Worker["pi-worker（Phase 2b）· 无 PVC，经 /internal 调 read_attachment"]
    end

    PPage --> ProjAPI
    WB --> ProjAPI
    TPage --> TeamAPI
    MonPage --> MonAPI
    MonPage --> WS
    WB --> WS
    TeamAPI --> DB
    TeamAPI --> MatStore --> DB
    MonAPI --> DB
    ProjAPI --> DB
    ProjAPI --> K8s
    Saga --> DB
    Saga --> MatStore
    Saga --> K8s
    Worker --> ProjAPI
```

### 2.3 核心生命周期状态机

```mermaid
stateDiagram-v2
    state "团队生命周期 (team.state)" as TeamSM {
        [*] --> ACTIVE : 创建团队（同事务写入 CAPTAIN）
        ACTIVE --> DISBANDING : 队长确认解散 (202)，撤回 PENDING 邀请并阻断变更
        DISBANDING --> [*] : Reconciler 确认 0 项目、0 资料且 run_share 已撤销后清除团队记录
    }

    state "邀请生命周期 (team_invitation.state)" as InviteSM {
        [*] --> PENDING : 队长邀请 enabled 用户 (uq_team_invitation_pending)
        PENDING --> ACCEPTED : 受邀人接受并写入 MEMBER(ACTIVE)
        PENDING --> DECLINED : 受邀人拒绝
        PENDING --> CANCELLED : 队长撤回 / 团队解散 / 成员移出
    }

    state "成员生命周期 (team_member.state)" as MemberSM {
        [*] --> MEMBER_ACTIVE : 创建 (CAPTAIN) 或接受邀请 (MEMBER)
        MEMBER_ACTIVE --> [*] : MEMBER 无团队项目时退出或移出 (204)
        MEMBER_ACTIVE --> REMOVING : MEMBER 仍有团队项目时退出或移出 (202)
        REMOVING --> [*] : Reconciler 清理该成员本团队全部项目与 run_share
    }
```

## 3. 现有代码可复用与改造映射

以下路径与符号均已基于当前工作树直接核对，不是部署验证结论：

| 仓库位置 | 已核对事实 | 本专题复用或改造方式 |
| --- | --- | --- |
| [UserStore.java](../../../../backend/src/main/java/com/manao/poc4/auth/UserStore.java) | 提供 `findById`/`findByUsername`/`findByEmail`；历史用户 `email` 与 `email_verified_at` 可为 `NULL` | 邀请检索优先 `username`，含 `@` 时辅以规范化 `email` 精确匹配，且严格过滤 `enabled = TRUE` |
| [RuntimeTemplate.java](../../../../backend/src/main/java/com/manao/poc4/project/RuntimeTemplate.java)、[ProjectRuntimeSpec.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectRuntimeSpec.java) | 8 个固定模板 ID；`validate()` 校验 Web/Console 约束与 `30000-31000` NodePort；`creationDigest()` 仅覆盖 spec JSON | 团队任务引用 `RuntimeTemplate.fromId`；团队项目将 `teamId` 与 `teamTaskId` 纳入 `creationDigest` |
| [ProjectLimits.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectLimits.java)、[ProjectService.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectService.java)、[ProjectController.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectController.java) | `MAX_PROJECTS_PER_OWNER = 8` 统计全部项目；`ProjectService` 吞掉重名 `DuplicateKeyException` 导致误报 `PROJECT_LIMIT_REACHED`；`GET /projects/{id}` 会调用 `ensureWorkspaceAvailable()` | 个人配额改为仅计 `team_id IS NULL`；拆分 `PROJECT_NAME_TAKEN` / `TEAM_TASK_PROJECT_ALREADY_EXISTS`；`GET /api/v1/projects` 支持 `?scope=personal\|team\|all`（默认 `personal`）；新增团队项目视图元信息；队长监控不走 `ProjectController.get` |
| [ProjectProvisioningService.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectProvisioningService.java)、[ProjectRecoveryService.java](../../../../backend/src/main/java/com/manao/poc4/recovery/ProjectRecoveryService.java) | 单线程 `project-provisioning` 执行器，轮询后调 `store.markProjectReady()`；`ensureWorkspaceAvailable()` 重建工作区 Pod；`ProjectRecoveryService` 恢复超时 `CREATING` 项目 | 增加 `CREATING` 与 `ensureWorkspaceAvailable()` 团队活性围栏；`markProjectReady` 改为条件更新返回 `boolean`，`ProjectRecoveryService` 适配该返回值，防止解散/移出期间复活为 `READY` |
| [ProjectCleanupService.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectCleanupService.java)、[ProjectDeletionRepository.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectDeletionRepository.java)、[ProjectRuntimeCleaner.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectRuntimeCleaner.java)、[WorkspaceJdbcStore.java](../../../../backend/src/main/java/com/manao/poc4/workspace/WorkspaceJdbcStore.java) | 单项目删除按 `owner_id` 校验，遇 `CREATING`/活跃 `Run`/活跃 `AgentTask`/`PENDING` 操作抛 409；K8s 清理按 `project-id` 标签与 PVC 登记安全删除 | 保留个人项目同步删除语义不变；`beginPendingOperation` 增加统一团队活性守卫；新增按 `team_id` 授权的系统入口 `beginForTeamCleanup` / `deleteProjectForTeamCleanup` 供 `TeamCleanupReconciler` 复用同一套 K8s 安全清理器 |
| [RunService.java](../../../../backend/src/main/java/com/manao/poc4/run/RunService.java)、[RunObservationService.java](../../../../backend/src/main/java/com/manao/poc4/run/RunObservationService.java)、[RunRecoveryService.java](../../../../backend/src/main/java/com/manao/poc4/run/RunRecoveryService.java)、[RunStateReducer.java](../../../../backend/src/main/java/com/manao/poc4/run/RunStateReducer.java)、[LogTicketService.java](../../../../backend/src/main/java/com/manao/poc4/log/LogTicketService.java)、[RunLogWebSocketHandler.java](../../../../backend/src/main/java/com/manao/poc4/log/RunLogWebSocketHandler.java)、[TerminalSessionService.java](../../../../backend/src/main/java/com/manao/poc4/terminal/TerminalSessionService.java) | `log_ticket` 绑定请求者 `user_id` + `auth_version`；WS 天然只读但 `closeRun` 用 `1001` 会被前端重连；`RunObservationService`、`RunRecoveryService` 与 `RunStateReducer`（含 `TRANSITIONS` 与 `MISSING` 直接结算分支）现仅识别/硬编码 `USER_STOPPED` | 新增队长只读运行查询与 `log-ticket` 签发入口；`LogTicketService.issue` 与 `issueForAuthorizedViewer` 均接入 `TeamActivityGuard`；WS 握手复核团队与成员 `ACTIVE` 态，新增 `closeProject(projectId)` 使用终态关闭码 **`4403`**（禁止复用 `1001`）；`RunService.start/startForAgent` 与 `TerminalSessionService.reserve` 接入 `TeamActivityGuard`；`RunStateReducer` 新增 `isStopIntent` / `resolveStopTerminationReason`（默认/`null` 回退 `USER_STOPPED`）及 `reduce`/`settleOutcome` 重载，与 `RunObservationService`/`RunRecoveryService`（含 `MISSING` 分支）端到端贯通 `TEAM_DISBANDED` 停机意图 |
| [JdbcRunShareStore.java](../../../../backend/src/main/java/com/manao/poc4/share/JdbcRunShareStore.java)、[V22__run_shares.sql](../../../../backend/src/main/resources/db/migration/V22__run_shares.sql) | `run_share` 刻意不建 `project` 外键且无 `source_project_id` 索引，删项目不会清理分享 | V23 补加 `ix_run_share_source_project(source_project_id)` 索引；新增按 `source_project_id` 批量撤销并清空正文的方法；发布分享时以非加锁查询核验团队与成员 `ACTIVE` 态 |
| [RuntimeMaintenanceLoop.java](../../../../backend/src/main/java/com/manao/poc4/config/RuntimeMaintenanceLoop.java)、[WorkspaceConfig.java](../../../../backend/src/main/java/com/manao/poc4/config/WorkspaceConfig.java)、[SecurityConfig.java](../../../../backend/src/main/java/com/manao/poc4/config/SecurityConfig.java)、[ApiError.java](../../../../backend/src/main/java/com/manao/poc4/api/ApiError.java) | `@EnableScheduling` 默认单线程调度池，7 个定时任务串行执行；无 `@ConfigurationPropertiesScan`；`ApiError` 含 `CODES` 白名单与 `safeMessage(code)` switch | `RuntimeMaintenanceLoop` 注册 `TeamCleanupReconciler` 调度触发，但将阻塞的 K8s 清理卸载到独立执行器 `team-cleanup`（防阻塞 `observeRuns`/`recoverRuns`）；`TeamConfig` 显式 `@EnableConfigurationProperties(TeamProperties.class)`（前缀 `manao.poc4.team`）；`ApiError` 同步补齐 `CODES` 与 `safeMessage` 分支 |
| [StudioAttachments.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioAttachments.java)、[StudioService.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioService.java)、[StudioController.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioController.java)、[StudioReadTools.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioReadTools.java)、[StudioOpenAi.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioOpenAi.java)、[AgentProjectTools.java](../../../../backend/src/main/java/com/manao/poc4/ai/AgentProjectTools.java)、[AgentProjectEnvironment.java](../../../../backend/src/main/java/com/manao/poc4/ai/AgentProjectEnvironment.java)、[AgentLiveOutput.java](../../../../backend/src/main/java/com/manao/poc4/ai/AgentLiveOutput.java)、[project-environment.ts](../../../../pi-worker/src/project-environment.ts)、[project-tools.ts](../../../../pi-worker/src/project-tools.ts) | `StudioAttachments` 含 `Semaphore(2)` 与 `ZipSecureFile`；`StudioService` 维护内存 `active` 聊天流且 `TASK` 上下文截断在 1,800 字符；`StudioController` 尚无按 `projectId` 索引的 SSE 注册表；`pi-worker` 严格按 `environment.tools` 与 `environment_sha256` 暴露工具 | 抽离公共 `DocumentParserSupport`；解散时增加 `StudioService.cancelProjectChats`、`StudioController.closeProjectStreams`、`AgentLiveOutput.detachProject` 与 `AgentTaskStore.createTask`/`AgentConversationStore.beginCompaction` 活性守卫；Phase 2b 补 `.xlsx` 解析、受控导入、`read_attachment` 分页工具与 `AgentProjectEnvironment` v2 兼容演进 |
| [httpClient.ts](../../../../frontend/src/api/httpClient.ts)、[api.ts](../../../../frontend/src/contracts/api.ts)、[run.ts](../../../../frontend/src/contracts/run.ts)、[logProtocol.ts](../../../../frontend/src/features/logs/logProtocol.ts)、[downloadFile.ts](../../../../frontend/src/components/files/downloadFile.ts)、[authSession.ts](../../../../frontend/src/features/auth/authSession.ts)、[appRuntime.ts](../../../../frontend/src/app/appRuntime.ts) | `httpClient.ts` 的 `API_ERROR_CODES` 为运行时白名单、`api.ts` 的 `ApiErrorCode` 为编译期联合类型；`run.ts` 严格白名单校验 `RunTerminationReason`；`logProtocol.ts` 仅将 `4401`/`4403` 与终态 `1000` 判为停止 | 同步注册新增错误码至 `httpClient.ts`（运行时）与 `api.ts`（类型）；在 `run.ts` 登记 `TEAM_DISBANDED` 终止原因；复用 `4403` 终态断链与 `requestBlob` 下载/预览；在 `clearSessionState` 统一清理团队预览 ObjectURL |
| [AppRouter.tsx](../../../../frontend/src/app/AppRouter.tsx)、[ProjectsPage.tsx](../../../../frontend/src/features/projects/ProjectsPage.tsx)、[CreateProjectForm.tsx](../../../../frontend/src/features/projects/CreateProjectForm.tsx)、[ProjectOverview.tsx](../../../../frontend/src/features/projects/ProjectOverview.tsx)、[RunLogTransport.ts](../../../../frontend/src/features/logs/RunLogTransport.ts)、[WorkbenchShell.tsx](../../../../frontend/src/components/shell/WorkbenchShell.tsx)、[StudioConversationPanel.tsx](../../../../frontend/src/features/ai/studio/StudioConversationPanel.tsx) | `AppChrome` 现内联于 `ProjectsPage`；`CreateProjectForm` 已有模板/依赖/端口完整状态机；`RunLogTransport` 已支持注入自定义 `createTicket` 回调 | 抽离共享 `AppChrome` 增加“我的项目 / 我的团队”导航与待处理邀请角标；扩展 `CreateProjectForm` 支持 `lockedTemplateId` 与 `teamTaskContext`；独立实现 `TeamMemberProjectStatusPage` 并注入队长 `createTicket`；Phase 2 在工作台接入资料抽屉与 Studio 资料导入按钮 |

## 4. 数据模型与增量迁移合同

### 4.1 迁移与约束总原则

1. **纯增量演进**：严禁修改历史 `V1`–`V22` 迁移文件。Phase 1 新增 `V23__team_management.sql`；Phase 2b 新增独立最小迁移 `V24__team_material_studio_attachments.sql`。
2. **显式应用时钟（V4 约定）**：所有新增表的 `TIMESTAMP(6)` 列均不设置 `DEFAULT CURRENT_TIMESTAMP(6)` 或 `ON UPDATE CURRENT_TIMESTAMP(6)`，由后端统一通过注入的 `Clock`（UTC）显式写入。
3. **`VIRTUAL` 生成列规则（V11 约定）**：MySQL 8 禁止在 `STORED` 生成列的基列上建立外键（errno 1215）。凡用于唯一约束的生成列一律声明为 `VIRTUAL`，既保留外键完整性又由唯一索引物化约束。
4. **字符集与外键一致性**：所有新增带外键表统一仅声明 `ENGINE=InnoDB`（与 `V1`/`V9`/`V11`/`V17`/`V19`/`V21` 一致，继承数据库默认字符集与排序规则），避免在非默认排序规则数据库上因硬编码 `CHARACTER SET utf8mb4` 触发 MySQL 8.0 外键排序规则冲突（errno 3780）。
5. **结构性安全底线**：`project.team_id` / `(team_id, team_task_id)` 外键刻意使用 `RESTRICT`（非 `ON DELETE CASCADE`），从数据库层阻止在任何团队项目尚未完成 K8s 资源清理前误删 `team` 或 `team_task`；同时用复合外键 `(team_id, team_task_id)` 保证 `team_task_id` 非空时的同团完整性（注：MySQL 复合外键在 `team_task_id IS NULL` 时跳过检查，因此 `team_material` 的全团资料与任务归属仍由 `TeamMaterialService` 写前强校验）；并在 `run_share` 补加 `source_project_id` 索引支撑解散期间的高效批量撤销。

### 4.2 Phase 1 增量迁移：`V23__team_management.sql`

```sql
-- V23: team management (Issue #16 Phase 1).
-- Additive migration; follows V4 explicit-clock, V11 VIRTUAL generated-column,
-- and V1-V21 schema-default collation inheritance rules.

CREATE TABLE team (
    id VARCHAR(64) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT NULL,
    captain_id VARCHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL,
    disband_requested_at TIMESTAMP(6) NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_captain FOREIGN KEY (captain_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_state CHECK (state IN ('ACTIVE', 'DISBANDING')),
    KEY ix_team_captain (captain_id, created_at, id),
    KEY ix_team_state (state, disband_requested_at)
) ENGINE=InnoDB;

CREATE TABLE team_member (
    team_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    role VARCHAR(16) NOT NULL,
    state VARCHAR(16) NOT NULL,
    joined_at TIMESTAMP(6) NOT NULL,
    removal_requested_at TIMESTAMP(6) NULL,
    captain_slot VARCHAR(64) GENERATED ALWAYS AS (
        CASE WHEN role = 'CAPTAIN' THEN team_id ELSE NULL END
    ) VIRTUAL,
    PRIMARY KEY (team_id, user_id),
    CONSTRAINT fk_team_member_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_member_user FOREIGN KEY (user_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_member_role CHECK (role IN ('CAPTAIN', 'MEMBER')),
    CONSTRAINT ck_team_member_state CHECK (state IN ('ACTIVE', 'REMOVING')),
    CONSTRAINT ck_team_member_captain_active CHECK (NOT (role = 'CAPTAIN' AND state = 'REMOVING')),
    UNIQUE KEY uq_team_single_captain (captain_slot),
    KEY ix_team_member_user (user_id, state, joined_at, team_id),
    KEY ix_team_member_removing (state, removal_requested_at)
) ENGINE=InnoDB;

CREATE TABLE team_invitation (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    inviter_id VARCHAR(64) NOT NULL,
    invitee_id VARCHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    responded_at TIMESTAMP(6) NULL,
    pending_marker TINYINT GENERATED ALWAYS AS (
        CASE WHEN state = 'PENDING' THEN 1 ELSE NULL END
    ) VIRTUAL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_invitation_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_invitation_inviter FOREIGN KEY (inviter_id) REFERENCES app_user(id),
    CONSTRAINT fk_team_invitation_invitee FOREIGN KEY (invitee_id) REFERENCES app_user(id),
    CONSTRAINT ck_team_invitation_state CHECK (state IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED')),
    UNIQUE KEY uq_team_invitation_pending (team_id, invitee_id, pending_marker),
    KEY ix_team_invitation_team_state (team_id, state, created_at, id),
    KEY ix_team_invitation_invitee_state (invitee_id, state, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_task (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    title VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    template_id VARCHAR(64) NOT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_task_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_task_creator FOREIGN KEY (created_by) REFERENCES app_user(id),
    UNIQUE KEY uq_team_task_team_id (team_id, id),
    KEY ix_team_task_team_created (team_id, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_material (
    id VARCHAR(64) NOT NULL,
    team_id VARCHAR(64) NOT NULL,
    team_task_id VARCHAR(64) NULL,
    uploaded_by VARCHAR(64) NOT NULL,
    filename VARCHAR(255) NOT NULL,
    media_type VARCHAR(120) NOT NULL,
    size_bytes BIGINT NOT NULL,
    sha256 CHAR(64) NOT NULL,
    extracted_text MEDIUMTEXT NOT NULL,
    extracted_truncated BOOLEAN NOT NULL DEFAULT FALSE,
    preview_json MEDIUMTEXT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_team_material_team FOREIGN KEY (team_id) REFERENCES team(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_material_task FOREIGN KEY (team_id, team_task_id) REFERENCES team_task(team_id, id),
    CONSTRAINT fk_team_material_uploader FOREIGN KEY (uploaded_by) REFERENCES app_user(id),
    CONSTRAINT ck_team_material_size CHECK (size_bytes > 0 AND size_bytes <= 8388608),
    CONSTRAINT ck_team_material_sha256 CHECK (REGEXP_LIKE(sha256, '^[0-9a-f]{64}$', 'c')),
    KEY ix_team_material_team_created (team_id, created_at, id),
    KEY ix_team_material_task (team_task_id, created_at, id)
) ENGINE=InnoDB;

CREATE TABLE team_material_blob (
    material_id VARCHAR(64) NOT NULL,
    body MEDIUMBLOB NOT NULL,
    PRIMARY KEY (material_id),
    CONSTRAINT fk_team_material_blob_material FOREIGN KEY (material_id) REFERENCES team_material(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Project namespace isolation and team task binding (existing rows keep team_id/team_task_id NULL).
-- Split into two ALTER TABLE statements so VIRTUAL generated column name_scope references an already-existing
-- team_task_id column (aligning with V2/V11 precedent and avoiding MySQL 8.0 minor-version differences).
ALTER TABLE project
    ADD COLUMN team_id VARCHAR(64) NULL,
    ADD COLUMN team_task_id VARCHAR(64) NULL,
    ADD CONSTRAINT ck_project_team_scope CHECK (
        (team_id IS NULL AND team_task_id IS NULL)
        OR (team_id IS NOT NULL AND team_task_id IS NOT NULL)
    ),
    ADD CONSTRAINT fk_project_team FOREIGN KEY (team_id) REFERENCES team(id),
    ADD CONSTRAINT fk_project_team_task FOREIGN KEY (team_id, team_task_id) REFERENCES team_task(team_id, id);

-- MySQL UNIQUE(team_task_id, owner_id) allows unlimited (NULL, owner_id) personal rows while enforcing
-- at most one project per (team_task_id, owner_id), matching V9's uq_project_creation convention.
ALTER TABLE project
    ADD COLUMN name_scope VARCHAR(72) GENERATED ALWAYS AS (
        CASE WHEN team_task_id IS NULL THEN 'P' ELSE CONCAT('T:', team_task_id) END
    ) VIRTUAL,
    DROP INDEX uq_project_owner_name,
    ADD UNIQUE INDEX uq_project_owner_scope_name (owner_id, name_scope, name),
    ADD UNIQUE INDEX uq_project_task_owner (team_task_id, owner_id),
    ADD INDEX ix_project_team_task (team_id, team_task_id, owner_id),
    ADD INDEX ix_project_owner_team (owner_id, team_id, created_at, id);

-- Support indexed run_share revocation by source_project_id during team disbandment / member removal.
ALTER TABLE run_share
    ADD INDEX ix_run_share_source_project (source_project_id);
```

### 4.3 可选 Phase 2b 增量迁移：`V24__team_material_studio_attachments.sql`

```sql
-- V24: optional source traceability for Studio attachments imported from team materials (Phase 2b).
ALTER TABLE assistant_attachment
    ADD COLUMN source_team_material_id VARCHAR(64) NULL,
    ADD INDEX ix_assistant_attachment_team_material (source_team_material_id);
```

说明：校验 [V21__assistant_studio.sql](../../../../backend/src/main/resources/db/migration/V21__assistant_studio.sql) 与 [StudioAttachments.java](../../../../backend/src/main/java/com/manao/poc4/ai/studio/StudioAttachments.java) 可知，`assistant_turn` 与 `assistant_attachment` 之间没有关系外键，而是在 `assistant_turn.data_json` 的 `$.attachmentIds` 数组中按 ID 引用，并在 `assistant_attachment` 表设有 `fk_assistant_attachment_project ON DELETE CASCADE`。`source_team_material_id` 仅作来源标识，不加 `team_material` 外键，以免单删资料触发意外级联；团队解散时团队项目被彻底删除，关联的 `assistant_attachment` 会随 `fk_assistant_attachment_project` 原子级联清除。

### 4.4 对既有迁移测试的兼容说明

源码全量核对共发现 **5 个既有测试文件** 受 V23 增量迁移直接影响，须在 Task 1 同步闭环：

1. **硬编码最新版本 `"21"` 断言（3 个文件共 5 处）**：
   - [FlywaySchemaTest.java](../../../../backend/src/test/java/com/manao/poc4/persistence/FlywaySchemaTest.java)（`:52`、`:288`、`:320`）；
   - [AccountSchemaTest.java](../../../../backend/src/test/java/com/manao/poc4/auth/AccountSchemaTest.java)（`:38`，注：`:34` 的 `"16"` 为迁移前断言不变）；
   - [ProjectDeletionStateMigrationTest.java](../../../../backend/src/test/java/com/manao/poc4/project/ProjectDeletionStateMigrationTest.java)（`:61`，注：`:55` 的 `"7"` 为迁移前断言不变）。
   推荐统一将上述“最新版本”断言改造为：**比对 `flyway_schema_history` 最大成功版本号与 `classpath:db/migration` 目录中最大迁移版本号**，避免 V24 或后续迁移再次全线改写字面量。
2. **升级前后 `SELECT * FROM project` 全列相等断言（2 个文件，须按各自冻结点独立投影）**：
   - [StudioUpgradeMigrationTest.java](../../../../backend/src/test/java/com/manao/poc4/persistence/StudioUpgradeMigrationTest.java)（`:40-47`）：按 **V20 冻结点** 原有列显式投影比对（注：`:50` 的历史版本 `"21"` 断言保持不变）；
   - [RunShareUpgradeMigrationTest.java](../../../../backend/src/test/java/com/manao/poc4/persistence/RunShareUpgradeMigrationTest.java)（`:23-30`）：按 **V21 冻结点** 原有列显式投影比对（二者不可共用同一列清单；注：`:15,34` 的 `"21"`/`"22"` 历史断言保持不变）。
3. 新增 `TeamUpgradeMigrationTest`（从 V22 升级至最新），真实 MySQL 下验证旧行零漂移、历史 `project` 行 `team_id/team_task_id` 为 `NULL` 且 `name_scope='P'`、新团队项目行 `name_scope='T:<taskId>'`，以及 `run_share` 存在 `ix_run_share_source_project` 索引。

## 5. REST API 合同、错误码与权限矩阵

所有接口均位于 `/api/v1/` 前缀下，走现有 JWT 认证链（无新增匿名路由）；请求 DTO 统一声明 `@JsonIgnoreProperties(ignoreUnknown = false)`；所有含私有业务正文或二进制数据的响应头均携带 `Cache-Control: no-store`。

### 5.1 团队、成员与邀请接口（Phase 1）

| 方法与路径 | 调用方权限 | 关键请求/响应合同 |
| --- | --- | --- |
| `POST /api/v1/teams` | 已登录用户 | 请求 `{ name (1..100), description? (<=2000) }`；校验每用户创建团队上限（默认 5）；同事务建 `team(ACTIVE)` + `team_member(CAPTAIN, ACTIVE)`；返回 `201 Created` 与 `TeamSummary` |
| `GET /api/v1/teams` | 已登录用户 | 返回当前用户为 `ACTIVE` 成员的所有团队（含 `role`、成员数、任务数、资料数、状态 `ACTIVE`/`DISBANDING`） |
| `GET /api/v1/teams/{teamId}` | `ACTIVE` 成员（`DISBANDING` 仅队长可读进度） | 返回 `TeamDetail`（团队信息、成员列表、待处理邀请数、`disbandProgress` 若解散中）；非成员返回 `404 TEAM_NOT_FOUND` |
| `PATCH /api/v1/teams/{teamId}` | `CAPTAIN`（`ACTIVE`） | 更新团队 `name` / `description`；返回 `200` |
| `POST /api/v1/teams/{teamId}/disband` | `CAPTAIN` | 请求 `{ confirmName }`（须精确匹配 `team.name`）；幂等置 `DISBANDING` 并撤回 `PENDING` 邀请；返回 `202 Accepted` 与 `{ teamId, state: 'DISBANDING', remainingProjects, remainingMaterials }` |
| `POST /api/v1/teams/{teamId}/invitations` | `CAPTAIN`（`ACTIVE`） | 请求 `{ identifier }`（用户名主匹配，含 `@` 辅匹配规范化邮箱，仅限 `enabled=TRUE`）；返回 `201 Created` 与 `TeamInvitationView` |
| `GET /api/v1/teams/{teamId}/invitations` | `CAPTAIN`（`ACTIVE`） | 列出该团队的邀请记录（默认 `PENDING`） |
| `DELETE /api/v1/teams/{teamId}/invitations/{invitationId}` | `CAPTAIN`（`ACTIVE`） | 撤销 `PENDING` 邀请（`CANCELLED`）；返回 `204` |
| `GET /api/v1/team-invitations` | 已登录用户（受邀人） | 列出发给当前用户的 `PENDING` 邀请（含团队名、队长用户名、邀请时间）；供顶栏角标与 `/teams` 页面消费 |
| `POST /api/v1/team-invitations/{invitationId}/accept` | 受邀人 | 校验团队 `ACTIVE`、成员上限（默认 5）、非 `REMOVING`；置 `ACCEPTED` 并写入 `MEMBER(ACTIVE)`；返回 `200` 与 `TeamSummary` |
| `POST /api/v1/team-invitations/{invitationId}/decline` | 受邀人 | 置 `DECLINED`；返回 `204` |
| `DELETE /api/v1/teams/{teamId}/members/{userId}` | `CAPTAIN`（`ACTIVE`） | 移出 `MEMBER`（不可移出队长）；无本团项目直接删除返回 `204`，有本团项目置 `REMOVING` 返回 `202 Accepted` 交后台清理 |
| `POST /api/v1/teams/{teamId}/leave` | `MEMBER`（`ACTIVE`） | 队长调用返回 `409 TEAM_CAPTAIN_CANNOT_LEAVE`；队员无本团项目返回 `204`，有本团项目置 `REMOVING` 返回 `202 Accepted` |

### 5.2 团队任务、模板锁定建项目与项目列表兼容合同（Phase 1）

| 方法与路径 | 调用方权限 | 关键请求/响应合同 |
| --- | --- | --- |
| `POST /api/v1/teams/{teamId}/tasks` | `CAPTAIN`（`ACTIVE`） | 请求 `{ title (1..160), description (1..16000), templateId }`；`templateId` 经 `RuntimeTemplate.fromId` 校验且发布后不可变更；返回 `201 Created` 与 `TeamTaskView` |
| `GET /api/v1/teams/{teamId}/tasks` | `ACTIVE` 成员 | 列出团队全部任务（含 `templateId`、已创建项目数、当前用户是否已创建自己的任务项目及 `myProjectId`） |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}` | `ACTIVE` 成员 | 任务详情、模板元信息、关联资料列表、当前用户自己的任务项目摘要（若已创建） |
| `PATCH /api/v1/teams/{teamId}/tasks/{taskId}` | `CAPTAIN`（`ACTIVE`） | 仅允许修改 `title` / `description`；请求体不包含 `templateId`（因 `@JsonIgnoreProperties(ignoreUnknown = false)` 传入即 422） |
| `POST /api/v1/teams/{teamId}/tasks/{taskId}/projects` | `CAPTAIN` 或 `MEMBER`（`ACTIVE`，覆盖 Req #7） | 请求 `{ name, creationKey, templateId?, mysql?, redis?, publicPorts? }`。服务端锁 `team FOR UPDATE`，校验成员态与模板一致（传入不匹配 `templateId` 返回 `409 TEAM_TEMPLATE_LOCKED`；省略则由服务端填充 `task.templateId`）；`creationDigest` 覆盖 `{ teamId, teamTaskId, runtime }`；遵循与 `POST /api/v1/projects` 相同的 NodePort 预检、幂等重放与异步 `provisionAsync` 流程；返回 `201 Created` 与含 `teamContext` 的 `ProjectView` |
| `GET /api/v1/projects?scope=personal\|team\|all` | 已登录用户 | 向后兼容扩展：缺省或 `scope=personal` 仅返回 `team_id IS NULL` 且 `limit = 8`；`scope=team` 返回本人团队项目；`scope=all` 返回本人全部项目（含 `personalCount`、`limit: 8` 及每项可选 `teamContext`）；非法 `scope` 返回 `422 VALIDATION_ERROR` |

### 5.3 团队资料接口（Phase 1）

| 方法与路径 | 调用方权限 | 关键请求/响应合同 |
| --- | --- | --- |
| `POST /api/v1/teams/{teamId}/materials` | `CAPTAIN`（`ACTIVE`） | `multipart/form-data`：`file`（1 B .. 8 MiB，仅 `.jpg`/`.jpeg`/`.pdf`/`.docx`/`.xlsx`）+ 可选 `teamTaskId`（须属同一 `teamId`）。在事务外受共享 `Semaphore(2)` 保护完成魔数/结构校验与有界解析，事务内锁 `team FOR UPDATE` 核算 `64 MiB` / `30` 文件配额并原子写入 `team_material` + `team_material_blob`；返回 `201 Created` 与 `TeamMaterialView`（不含 `body`/`extractedText`/`previewJson`） |
| `GET /api/v1/teams/{teamId}/materials?taskId=...` | `ACTIVE` 成员 | 仅投影元数据列返回列表，严禁扫描 `team_material_blob` 或返回大文本 |
| `GET /api/v1/teams/{teamId}/materials/{materialId}/download` | `ACTIVE` 成员 | 鉴权返回原始二进制流，响应头强制：`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Content-Disposition: attachment; filename*=UTF-8''...`、`Content-Type`（服务端检测值，非上传者声明值） |
| `DELETE /api/v1/teams/{teamId}/materials/{materialId}` | `CAPTAIN`（`ACTIVE`） | 锁 `team FOR UPDATE`，经 `TeamMaterialBlobStore.delete` 与 DB 删除释放配额；返回 `204` |

### 5.4 队长只读运行监控接口（Phase 1）

所有接口均经单一 `TeamProjectAccessService` 守卫（校验 `team.state='ACTIVE'`、`team.captain_id == currentUser`、`project.team_id == team.id`、`project.team_task_id == task.id`，不满足统一返回 `404 ENTRY_NOT_FOUND`），且**严禁调用 `ProjectProvisioningService.ensureWorkspaceAvailable()`**。

| 方法与路径 | 调用方权限 | 合同与复用方式 |
| --- | --- | --- |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}/projects` | `CAPTAIN`（`ACTIVE`） | 返回任务监控看板：列出全部 `ACTIVE` 成员（含队长本人）的完成情况，含成员用户名/角色、项目基础状态（或 `NOT_CREATED`）、依赖状态、公开端点与最近一次 `RunSummary` 摘要 |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}` | `CAPTAIN`（`ACTIVE`） | 返回只读 `TeamMemberProjectView`（项目 `state`、`failureReason`、`runtime`、`endpointState`、`dependencies`、`endpoints`、归属成员信息）；**绝不**触发工作区 Pod 重建或恢复写操作 |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}/runs?cursor=...&limit=20` | `CAPTAIN`（`ACTIVE`） | 复用 `RunService` 游标分页（与 `RunController.java` 一致使用 `cursor` 与 `limit` 参数）与 `RunSummary` 脱敏视图（不含镜像、环境变量、Pod 名） |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}/runs/active` | `CAPTAIN`（`ACTIVE`） | 复用 `RunController.ActiveRunResponse` 合同，返回 `200 OK` 与 `{ run: RunSummary \| null }` |
| `GET /api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}/runs/{runId}` | `CAPTAIN`（`ACTIVE`） | 返回指定 `RunSummary` |
| `POST /api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}/runs/{runId}/log-ticket` | `CAPTAIN`（`ACTIVE`） | 复用 `LogTicketService` 签发 30s 一次性 ticket（`user_id` 与 `auth_version` 绑定**队长自身账号**），前端复用既有 `WS /api/v1/ws/run-logs?ticket=...` 与 `RunLogTransport` 进行只读日志回放与实时追踪；团队进入 `DISBANDING` 时同其余监控接口统一返回 `404 ENTRY_NOT_FOUND`，使 `RunLogTransport` 的 `isNonRetryableTicketError` 立即停止重连 |

### 5.5 可选 Phase 2 接口与工具合同

| 编号与接口 / 工具 | 权限与合同 |
| --- | --- |
| **5a** `GET /api/v1/teams/{teamId}/materials/{materialId}/preview` | `ACTIVE` 成员；仅支持 `.docx` 与 `.xlsx`（其余返回 `422 TEAM_MATERIAL_PREVIEW_UNSUPPORTED`），直接读取上传时持久化的 `preview_json`（无运行期重复解析），返回 `Cache-Control: no-store` 与有界结构化 JSON（`DOCX`: 段落/表格块列表 + `truncated`；`XLSX`: 最多 10 Sheet × 200 行 × 50 列 + `truncated`）。`.jpg` 与 `.pdf` 直接复用 5.3 下载端点 + 前端 `requestBlob` ObjectURL |
| **5b** `POST /api/v1/projects/{projectId}/assistant/attachments/from-team-material` | 请求 `{ materialId }`。校验：`currentUser == project.owner_id`、`project.state == 'READY'`、`project.team_id != null`、`team.state == 'ACTIVE'`、当前用户为 `ACTIVE` 成员、`material.team_id == project.team_id`。从 `TeamMaterialBlobStore` 复制二进制并复用 `extracted_text` 写入 `assistant_attachment`（标记 `source_team_material_id`），计入该用户既有 128 MiB Studio 附件配额，返回标准 `StudioContracts.Attachment` |
| **5b** 只读工具 `read_attachment(attachmentId, offset?, limit?)` 与环境快照 v2 兼容 | 同时注册到 `StudioReadTools`（`CHAT`）、`StudioOpenAi.tools()`、`AgentProjectTools`（`TASK`，非副作用只读工具）与 `pi-worker/src/project-tools.ts`。因 `pi-worker/src/project-tools.ts` 仅暴露 `environment.tools` 中声明的工具且 [AgentProjectEnvironment.java](../../../../backend/src/main/java/com/manao/poc4/ai/AgentProjectEnvironment.java) / [project-environment.ts](../../../../pi-worker/src/project-environment.ts) 严格校验 `tools` 顺序与 `environment_sha256`：**保留 `schemaVersion = 1` 完整只读兼容**（不破坏库中历史 `agent_task.environment_json` 行及 `fixtures/agent-project-environment/*.json` / `StudioUpgradeMigrationTest`），**新建任务升级生成 `schemaVersion = 2`** 并在 `tools` 列表的 `read_image` 后追加 `"read_attachment"`。工具按 `(owner_id, project_id)` 鉴权（缺失或越权统一返回 `404 ENTRY_NOT_FOUND`），`offset >= 0`（默认 `0`），`limit` 范围 `1..16000`（默认 `8000` 字符），返回 `{ attachmentId, name, mediaType, totalChars, offset, limit, content, hasMore, truncated }`（单页远低于 192 KiB 结果上限与 2 MiB 历史上限）；`StudioService.context()` 在 `TASK` 模式下输出紧凑附件清单引导模型按需分页读取 |

### 5.6 固定错误码同步表

以下新增错误码必须同步注册至三处：后端 [ApiError.java](../../../../backend/src/main/java/com/manao/poc4/api/ApiError.java)（**必须同时**加入 `CODES` 集合与 `safeMessage(code)` `switch` 分支，避免消息退化为 `"Request failed"`）、前端 [api.ts](../../../../frontend/src/contracts/api.ts)（编译期 `ApiErrorCode` 联合类型）与 [httpClient.ts](../../../../frontend/src/api/httpClient.ts)（运行时 `API_ERROR_CODES` `ReadonlySet` 白名单）：

| 错误码 | HTTP | 安全消息 | 触发条件 |
| --- | --- | --- | --- |
| `TEAM_NOT_FOUND` | 404 | `Team not found` | 团队不存在、非成员访问或非队长执行队长专属操作 |
| `TEAM_DISBANDING` | 409 | `Team is being disbanded` | 团队处于 `DISBANDING`，拒绝团队管理、邀请、任务发布、资料操作与新团队项目创建（队长监控接口统一返回 `404 ENTRY_NOT_FOUND`） |
| `TEAM_LIMIT_REACHED` | 409 | `Team limit reached` | 超过每用户创建团队上限（默认 5） |
| `TEAM_MEMBER_LIMIT_REACHED` | 409 | `Team member limit reached` | 超过单团队成员上限（默认 5） |
| `TEAM_INVITEE_NOT_FOUND` | 404 | `Target user was not found` | 用户名或邮箱未匹配到 `enabled=TRUE` 的已注册用户 |
| `TEAM_ALREADY_MEMBER` | 409 | `User is already a member of this team` | 邀请对象已是团队 `ACTIVE` 成员（含队长本人） |
| `TEAM_MEMBER_REMOVING` | 409 | `Member removal cleanup is still in progress` | 目标用户正在执行退出/移出清理，暂不可重新邀请或加入 |
| `TEAM_INVITATION_ALREADY_PENDING` | 409 | `An invitation is already pending for this user` | 同团队对同用户已有 `PENDING` 邀请 |
| `TEAM_INVITATION_NOT_FOUND` | 404 | `Team invitation not found` | 邀请不存在或无权操作 |
| `TEAM_INVITATION_NOT_PENDING` | 409 | `Team invitation is no longer pending` | 对已接受/拒绝/撤回的邀请执行状态流转 |
| `TEAM_CAPTAIN_CANNOT_LEAVE` | 409 | `Team captain cannot leave without disbanding` | 队长尝试调用退出团队接口 |
| `TEAM_TASK_NOT_FOUND` | 404 | `Team task not found` | 团队任务不存在或不属于该团队 |
| `TEAM_TEMPLATE_LOCKED` | 409 | `Project template must match the team task template` | 创建团队任务项目时客户端传入的 `templateId` 与任务模板不一致 |
| `TEAM_TASK_PROJECT_ALREADY_EXISTS` | 409 | `You already have a project for this team task` | 同一用户在同一团队任务下重复创建项目 |
| `TEAM_PROJECT_LIMIT_REACHED` | 409 | `Team project limit reached` | 超过单团队总项目上限（默认 5） |
| `PROJECT_NAME_TAKEN` | 409 | `Project name is already used in this scope` | 同作用域（个人或同一团队任务）下项目重名 |
| `TEAM_MATERIAL_NOT_FOUND` | 404 | `Team material not found` | 团队资料不存在或不属于该团队 |
| `TEAM_MATERIAL_UNSUPPORTED` | 422 | `Only JPG, PDF, DOCX and XLSX files are supported` | 文件扩展名、魔数或 OOXML ZIP 内部结构不合法 |
| `TEAM_MATERIAL_TOO_LARGE` | 422 | `Team material exceeds the 8 MiB file size limit` | 资料为空文件或超过 8 MiB |
| `TEAM_MATERIAL_QUOTA_EXCEEDED` | 409 | `Team material storage quota exceeded` | 超过单团队 64 MiB 总容量或 30 个文件上限 |
| `TEAM_MATERIAL_PARSE_FAILED` | 422 | `Team material could not be parsed` | 资料损坏、图片像素超限或触发 ZipSecureFile 安全限制 |
| `TEAM_MATERIAL_PARSER_BUSY` | 429 | `Material parser is busy; try again shortly` | 共享 `Semaphore(2)` 解析槽位已满 |
| `TEAM_MATERIAL_PREVIEW_UNSUPPORTED` | 422 | `Structured preview is only available for DOCX and XLSX materials` | Phase 2a：对非 `.docx`/`.xlsx` 请求结构化预览 |

### 5.7 角色与资源访问权限矩阵

| 能力 / 资源面 | 非成员 | `MEMBER`（队员） | `CAPTAIN`（队长） | 团队 `DISBANDING` 期间 |
| --- | --- | --- | --- | --- |
| 个人项目全量操作（`/api/v1/projects/**`） | 仅本人 | 仅本人（不受团队影响） | 仅本人（不受团队影响） | 不受影响 |
| 管理团队 / 邀请 / 移出成员 / 发任务 / 传删资料 | 404 | 404 | 允许 | 拒绝（`409 TEAM_DISBANDING`） |
| 退出团队 | 404 | 允许（有项目走异步 `REMOVING`） | 拒绝（`409 TEAM_CAPTAIN_CANNOT_LEAVE`） | 拒绝（`409 TEAM_DISBANDING`） |
| 查看团队详情、任务与下载/预览资料 | 404 | 允许 | 允许 | 仅队长可读解散进度，其余拒绝 |
| 创建并操作**自己**的团队任务项目 | 404 | 允许（锁定任务模板） | 允许（锁定任务模板，Req #7） | 拒绝新创建与新写/运行 |
| 查看**他人**团队项目运行情况（状态/依赖/Run/日志 WS） | 404 | 404 | 只读允许（独立 `/teams/...` 路由） | 拒绝新访问并关闭活跃 WS |
| 查看/编辑**他人**团队项目源码、终端、Run 启停、分享、AI/Studio 模型 | 404 | 404 | **严禁（404）** | **严禁（404）** |
| 解散团队（`POST /api/v1/teams/{teamId}/disband`） | 404 | 404 | 允许（需 `confirmName`） | 幂等返回 `202` 进度 |

## 6. 并发、故障边界与解散异步清理 Saga 不变量

### 6.1 锁顺序与防死锁契约

1. **严格父到子锁序**：所有跨表事务统一遵循 `team FOR UPDATE` → `team_member / team_invitation / team_task / team_material` → `project FOR UPDATE`。禁止任何事务先锁 `project` 再反向对 `team` 或 `team_member` 执行 `FOR UPDATE` / `FOR SHARE`。
2. **`app_user` 锁域互不交叉**：`createTeam`（核算每用户建团上限 `maxTeamsPerCaptain`）与个人 `ProjectService.create`（核算 `team_id IS NULL` 的 8 项目上限）锁 `app_user FOR UPDATE` 后仅插入新行，不锁定任何既有 `team` 行；团队项目创建与团队管理仅锁 `team FOR UPDATE`（配合 `uq_project_task_owner` 与 `uq_project_creation`），不锁 `app_user` 行。两组锁域严格不相交，无死锁可能。
3. **按入口分类执行团队活性复核（`TeamActivityGuard`）**：
   - **已持 `project FOR UPDATE` 事务入口**（`WorkspaceJdbcStore.beginPendingOperation`、`JdbcRunStore.insertRun`【经 `RunService.start/startForAgent`】、`AgentTaskStore.createTask`、`JdbcRunShareStore.inProjectTransaction`）：必须使用**非加锁普通 `SELECT`（`ISOLATION_READ_COMMITTED`）**校验 `team.state = 'ACTIVE' AND team_member.state = 'ACTIVE'`，严禁反向加行锁；若与解散事务存在毫秒级交错，后续由 `TeamCleanupReconciler` Phase B 与删除项目前二次 `run_share` 幂等清理兜底。
   - **无 `project` 行锁入口**（`TerminalSessionService.reserve`、`AgentConversationStore.beginCompaction`、`StudioStore.requireProject/start`、`LogTicketService.issue`、`ProjectProvisioningService.ensureWorkspaceAvailable`）：直接执行普通只读 `SELECT` 复核，不得为其额外引入 `project` 或 `team` 行锁。
4. **无锁外 I/O**：严禁在持有任何数据库行锁期间执行 K8s API 请求、PDF/POI 文件解析或网络调用。

### 6.2 项目创建错误拆分与幂等重放

- 修复 [ProjectService.java](../../../../backend/src/main/java/com/manao/poc4/project/ProjectService.java) 吞掉 `DuplicateKeyException` 的既有问题：事务内按明确原因区分 `PROJECT_LIMIT_REACHED`（仅个人 `team_id IS NULL` 达到 8）、`PROJECT_NAME_TAKEN`（命中 `uq_project_owner_scope_name`）、`TEAM_TASK_PROJECT_ALREADY_EXISTS`（命中 `uq_project_task_owner`）与 `CREATE_REQUEST_MISMATCH`（同 `creation_key` 异 `creation_digest`）。
- 团队项目 `creationDigest` 计算输入为规范化 JSON `{ teamId, teamTaskId, runtime }`，防止同一 `creationKey` 在不同任务或个人/团队之间错配重放。

### 6.3 队长只读监控零副作用与实时断链

- 队长只读监控路径绝不调用 `ProjectProvisioningService.ensureWorkspaceAvailable()`，只读数据库状态与 `ProjectDependencies.status()` 只读查询。
- 日志票据与 WebSocket 护栏（`LogTicketService` + `RunLogWebSocketHandler`）：
  1. `LogTicketService.issue`（既有个人/队员签发入口）与 `issueForAuthorizedViewer`（队长入口）均接入 `TeamActivityGuard`，团队处于 `DISBANDING` 或成员处于 `REMOVING` 时直接拒绝签发并返回 `404`（使前端 [RunLogTransport.ts](../../../../frontend/src/features/logs/RunLogTransport.ts) 的 `isNonRetryableTicketError` 立即停止重试，消除 Step 0 至 Phase B 之间的重连复活窗口）。
  2. `RunLogWebSocketHandler.afterConnectionEstablished` 在 `ProjectLifecycleGate` 锁内除校验 `project.state != 'DELETING'` 外，若 `project.team_id != null`，额外核验 `team.state == 'ACTIVE'` 且票据 `user_id` 仍为该项目的 `owner_id`（且 `ACTIVE` 成员）或 `team.captain_id`，封堵 30s ticket 签发与解散/移出之间的时间窗。
  3. `BoundSession` 记录 `projectId`，新增 `closeProject(String projectId)` 方法，**必须使用终态关闭码 `CloseStatus(4403, "project access revoked")`**（对应 [logProtocol.ts](../../../../frontend/src/features/logs/logProtocol.ts) 的 `LOG_WS_CLOSE_CODE.FORBIDDEN = 4403`，前端 `interpretCloseCode` 立即返回 `'forbidden'` 停止重连；**严禁复用 `closeRun` 的 `1001 GOING_AWAY`** 导致前端自动重连）。

### 6.4 团队解散与成员移出可重入异步 Saga（Req #8）

`TeamCleanupReconciler` 由 [RuntimeMaintenanceLoop.java](../../../../backend/src/main/java/com/manao/poc4/config/RuntimeMaintenanceLoop.java)（`@Scheduled(fixedDelay = 10000)`，复用 `safe(...)` 隔离异常，并在启动后首次周期自动续清崩溃残留）触发扫描。因 [WorkspaceConfig.java](../../../../backend/src/main/java/com/manao/poc4/config/WorkspaceConfig.java) 的 `@EnableScheduling` 默认使用单线程调度池，而单项目 `ProjectResourceCleaner.clean` 同步等待长达 90s：**调度线程只负责轻量扫描并将阻塞的 K8s 清理（Phase B）投递至独立的单线程/有界执行器 `team-cleanup`（配合 `inFlight` 集合按团队/项目去重）**，严禁阻塞 `observeRuns`（3s）与 `recoverRuns`（15s）等全平台维护心跳。同时处理 `team.state = 'DISBANDING'` 与 `team_member.state = 'REMOVING'`：

1. **Step 0（HTTP 同步封口与即时断流，`< 50ms`，零 K8s I/O）**：
   - 事务锁 `team FOR UPDATE` → 置 `team.state = 'DISBANDING'`、`disband_requested_at = now` → 批量置该团所有 `PENDING` 邀请为 `CANCELLED` → 提交（成员退出/移出有项目时同理在单事务内置 `team_member.state = 'REMOVING'`）。
   - **提交后立即执行进程内断流（不等下一轮 10s 周期）**：按目标团队项目集即时调用 `RunLogWebSocketHandler.closeProject(projectId)`（发送终态关闭码 **`4403`**）、`TerminalWebSocketHandler.closeRun(runId)`（按活跃/关联 runId 断开）、`StudioService.cancelProjectChats(projectId)`、`StudioController.closeProjectStreams(projectId)` 与 `AgentLiveOutput.detachProject(projectId)`，再向 `team-cleanup` 执行器异步投递任务并返回 `202 Accepted`。
   - **全入口统一团队活性守卫（同时覆盖 `DISBANDING` 与 `REMOVING`）**：抽离统一 `TeamActivityGuard`（`team_id IS NULL OR (team.state = 'ACTIVE' AND team_member.state = 'ACTIVE')`，按 §6.1 两类锁语义执行），覆盖全部项目写/执行/签票/恢复入口：`WorkspaceJdbcStore.beginPendingOperation`（涵盖文件写与 `PythonDependencyService`）、`RunService.start` 与 `startForAgent`、`TerminalSessionService.reserve`、`LogTicketService.issue` 与 `issueForAuthorizedViewer`、`AgentTaskStore.createTask`（涵盖 Studio `TASK` 与旧版 `/agent-tasks`）、`AgentConversationStore.beginCompaction`、`StudioService.start`、`RunShareService.publish` 以及 `ProjectProvisioningService.ensureWorkspaceAvailable`（阻止解散中 `GET /projects/{id}` 重建 Pod）。不满足时写入口返回 `409 PROJECT_LOCKED`，`LogTicketService` 与队长监控端点统一返回 `404`。
2. **Phase A（即时撤回共享数据、公开快照与幂等断链）**：
   - 幂等重放上述进程内断流（确保后端崩溃重启后首轮仍彻底清流）。
   - 解散流程调用 `TeamMaterialBlobStore.deleteAllForTeam(teamId)`（执行 `DELETE b FROM team_material_blob b JOIN team_material m ON m.id = b.material_id WHERE m.team_id = ?`）与 `DELETE FROM team_material WHERE team_id = ?`。
   - 依托 V23 新增索引 `ix_run_share_source_project`，调用 `JdbcRunShareStore.revokeAndPurgeByProjects(projectIds)`，将关联团队项目的全部 `run_share` 立即置 `revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(6))` 并清空 `log_text = NULL, description = NULL, run_snapshot_json = NULL`（公开链接立即返回 `410 RUN_SHARE_REVOKED` 且不留快照正文）。
   - 同时在 `RunShareService.publish()` 持 `project FOR UPDATE` 时执行非加锁团队+成员活性校验，并在 Phase B 删除每个 `project` 行前再次执行一次幂等 `revokeAndPurgeByProjects(List.of(projectId))`，消除并发发布漏网窗口。
3. **Phase B（`team-cleanup` 独立执行器逐项目容错清理——覆盖所有队员及队长本人的团队项目）**：
   - 查询目标项目集（解散查 `WHERE team_id = ?`，成员移出查 `WHERE team_id = ? AND owner_id = ?`），每个项目独立 `try/catch`，单项目临时 K8s 故障绝不阻断同团其余项目。
   - **围栏 `CREATING` 复活**：改造 `ProjectProvisioningService` 轮询循环（`awaitInitializer` / `awaitWorkspacePod`）检查项目是否已进入解散/移出流程，并将 `WorkspaceJdbcStore.markProjectReady(projectId)` 改为条件更新返回 `boolean`（要求 `state = 'CREATING'` 且 `team_id IS NULL OR (team.state = 'ACTIVE' AND team_member.state = 'ACTIVE')`）；[ProjectRecoveryService.java](../../../../backend/src/main/java/com/manao/poc4/recovery/ProjectRecoveryService.java) 同步适配该 `boolean` 返回值，返回 `false` 时绝不标记 `READY`，立刻中止引导/恢复并清理标签资源、释放 `ProjectLifecycleGate`。
   - **停止活跃工作负载（含重启安全与端到端 `TEAM_DISBANDED` 结算）**：
     - 若存在活跃 `Run`（`active_run_marker = 1`）：调用系统入口 `RunService.stopForTeamCleanup(projectId, runId)`（持久化 `STOPPING` 与 `termination_intent = 'TEAM_DISBANDED'`、撤回 NodePort、停止 Job）。同步更新 [RunObservationService.java](../../../../backend/src/main/java/com/manao/poc4/run/RunObservationService.java)、[RunRecoveryService.java](../../../../backend/src/main/java/com/manao/poc4/run/RunRecoveryService.java) 与 [RunStateReducer.java](../../../../backend/src/main/java/com/manao/poc4/run/RunStateReducer.java)：
       - `RunStateReducer` 定义统一停机意图归约方法：`isStopIntent(String terminationIntent)`（同等识别 `"USER_STOPPED"` 与 `"TEAM_DISBANDED"`）与 `resolveStopTerminationReason(String terminationIntent)`（`"TEAM_DISBANDED"` 返回 `"TEAM_DISBANDED"`，其余包括 `"USER_STOPPED"` 与 `null` 均回退 `"USER_STOPPED"`，确保既有未显式写 `terminationIntent` 的 `STOPPING` 单测零回归）；
       - `RunStateReducer.reduce` 新增三参重载 `reduce(RunState state, Event event, String stopIntent)`（覆盖 `TRANSITIONS` `:39` `STOPPING` 与 `:46` `RECOVERING` 的 `STOP_CONFIRMED` 分支，输出 `resolveStopTerminationReason(stopIntent)`；保留既有两参 `reduce(state, event)` 委托传 `null` 回退 `"USER_STOPPED"` 保持向后兼容）；`RunStateReducer.settleOutcome` 新增带 `String stopIntent` 重载（保留既有五参重载委托传 `stopRequested ? "USER_STOPPED" : null`）：在 `RunExecutionReceipt.STATE_EXITED` 分支保持既有条件，**仅当 `"USER_STOPPED".equals(receipt.reason())` 时**按 `resolveStopTerminationReason(stopIntent)` 结算为 `CANCELLED`，否则维持 `FAILED/APPLICATION_EXITED`（因 `WebRunSupervisor` 的 SIGTERM shutdown hook 统一写入 `STATE_EXITED/USER_STOPPED`，此举既修正解散停机 Web `SERVICE` Run 的终止原因标签，又保持个人项目应用异常退出结算语义不变）；在 `facts == null`、`STATE_CLAIMED/STATE_READY` 与无 receipt 的 `applicationTerminated` 分支统一在 `stopRequested` 为真时输出 `resolveStopTerminationReason(stopIntent)` 而非硬编码 `"USER_STOPPED"`；
       - `RunObservationService`（`RECOVERING/MISSING` `:87-90`、`observeStopping/MISSING` `:162-164`、`observe` 与 `observeStopping` 调用 `settleOutcome` `:150,170`、`stopRequested` `:204`）与 `RunRecoveryService`（`recoverOne` `:132,136,149-150`）全部改用 `RunStateReducer.isStopIntent` 与 `RunStateReducer.resolveStopTerminationReason(run.terminationIntent())`，消除所有 `MISSING` 直接结算分支的 `"USER_STOPPED"` 硬编码；
       - 同步在前端 [run.ts](../../../../frontend/src/contracts/run.ts) 的 `RunTerminationReason`、`TERMINAL_REASONS.CANCELLED`、`parseTerminationReason` 及文案/测试中登记 `'TEAM_DISBANDED'`，避免监控页或运行列表拒收合法响应。
       - 若 Run 尚未终态，本轮跳过，下一 10s 周期续作。
     - 若存在活跃 `AgentTask`（`active_project = projectId`）：调用 `AgentTaskService.close(taskId, "AI_CLOSED", "team disbanded")` 并调用 `AgentLiveOutput.detachProject(projectId)` 关闭 SSE；若任务尚未完成收尾，下一周期续作。
     - 主动调用 `StudioService.cancelProjectChats(projectId)` 取消内存 `active` OpenAI SSE 流、调用 `StudioController.closeProjectStreams(projectId)`（通过 `StudioController` 新增的按 `projectId` 索引的 SSE 注册表并在 250ms 循环内复核团队活性）关闭活跃事件流，并终止处于 `compact_state = 'RUNNING'` 的会话压缩。
   - **进入 `DELETING` 并处理残余 `PENDING` 操作**：在获取 `ProjectLifecycleGate` 锁后的短事务中锁 `project FOR UPDATE`，将因团队强清残留的 `PENDING workspace_operation` 标记为 `FAILED`（其工作区 PVC 即将整体销毁），并经 `ProjectDeletionRepository.beginForTeamCleanup(teamId, projectId)` 原子置 `project.state = 'DELETING'`。
   - **释放本地句柄与安全清理 K8s**：执行 `ProjectRuntimeCleaner.closeProject(projectId, runIds)`（含关闭全部日志/终端 WS 与 6A port-forward）→ 执行既有 `KubernetesGateway.deleteProjectResources(projectId)`（严格限定 `app.kubernetes.io/managed-by=manao-poc4-backend` + `manao.poc4/project-id=<projectId>` 与 PVC 白名单校验，**严禁触碰平台 MySQL PVC 或任何个人项目资源**）。若返回 `503 PROJECT_CLEANUP_INCOMPLETE`，保持 `DELETING` 态并在后续周期幂等重试。
   - **清理数据库行（显式子表清单，杜绝 `workspace_operation` 孤儿/外键报错）**：仅在 K8s 资源与 PV/PVC 核验清空后，调用 `WorkspaceJdbcStore.deleteProjectForTeamCleanup(teamId, projectId)`，严格复用 [WorkspaceJdbcStore.java](../../../../backend/src/main/java/com/manao/poc4/workspace/WorkspaceJdbcStore.java)（`:55-67`）的完整显式子表删除清单，按序删除：`terminal_audit`、`terminal_session`、`log_ticket`、`run_log_chunk`、`run`、**`workspace_operation`（`fk_workspace_operation_project` 为 `ON DELETE RESTRICT`、非级联，且每个项目引导写模板均会落行，删除 `project` 前必须显式删除）**、`agent_tool_call`、`agent_task`、`project_storage_binding`，最后删除 `project` 行（由外键 `ON DELETE CASCADE` 级联清理 `agent_conversation*`、`agent_attachment` 与 `assistant_*`）。
4. **Phase C（归零核验与终结清除）**：
   - 解散终结：锁 `team FOR UPDATE`，核验 `project(team_id=?) == 0` 且 `team_material(team_id=?) == 0` 后，按序删除 `team_task`、`team_invitation`、`team_member`、`team`（`fk_project_team RESTRICT` 作为最终数据库护栏）。
   - 成员移出终结：锁 `team FOR UPDATE`，核验 `project(team_id=?, owner_id=?) == 0` 后，删除 `team_member(state='REMOVING')`。

## 7. 资料校验、存储接缝与容量运维说明

### 7.1 四格式安全校验与共享解析限流

- 抽离公共组件 `DocumentParserSupport`，统一封装 `ZipSecureFile` 安全阈值（`maxEntrySize = 16 MiB`、`maxTextSize = 2 MiB`、`maxFileCount = 1000`）与全局共享 `Semaphore(2)`，避免 `StudioAttachments` 与 `TeamMaterialParser` 各自持有独立信号量导致 1Gi Backend 并发解析翻倍 OOM。
- 严格校验矩阵（拒绝信任客户端 `Content-Type`）：

| 格式 | 扩展名 | 魔数与结构校验 | 有界提取上限（`extracted_text` / `preview_json`） |
| --- | --- | --- | --- |
| JPG | `.jpg` / `.jpeg` | 前 3 字节 `FF D8 FF` + `ImageIO` 校验宽高 `1..8192` 且总像素 `<= 16,000,000` | `extracted_text = ""`，`preview_json = NULL` |
| PDF | `.pdf` | 前 5 字节 `%PDF-` + `PDFBox Loader.loadPDF` 合法解析 | 最多前 `100` 页、`60,000` 字符（超限置 `extracted_truncated = TRUE`）；`preview_json = NULL` |
| DOCX | `.docx` | 前 2 字节 `PK` + ZIP 扫描确认含 `word/document.xml`（防 `.zip`/`.xlsx` 伪造）+ `XWPFDocument` | 文本 `<= 60,000` 字符；`preview_json` 最多 `500` 个段落/表格块且 `<= 256 KiB` |
| XLSX | `.xlsx` | 前 2 字节 `PK` + ZIP 扫描确认含 `xl/workbook.xml`（防 `.zip`/`.docx` 伪造）+ `XSSFWorkbook` / `DataFormatter` | 最多 `10` Sheet × `200` 行 × `50` 列 × `500` 字符/格；`extracted_text <= 60,000` 字符；`preview_json <= 512 KiB` |

### 7.2 `TeamMaterialBlobStore` 与连接池保护

- 定义 `TeamMaterialBlobStore` 接口（`put` / `load` / `delete` / `deleteAllForTeam`），首版提供 `JdbcTeamMaterialBlobStore` 实现。因 `team_material_blob` 仅存 `material_id` 主键列，批量清团实现须经 `team_material` 关联删除：`DELETE b FROM team_material_blob b JOIN team_material m ON m.id = b.material_id WHERE m.team_id = ?`。
- **反连接池饥饿原则**：在单文件硬限 `<= 8 MiB` 的首版约束下，下载接口先通过短 JDBC 读取将单文件读入有界字节数组并**立即归还数据库连接**，再向客户端响应并附带精确 `Content-Length`，避免慢速客户端长时间占用有限的 HikariCP 连接。未来若扩容至 `> 8 MiB` 并切换至 MinIO/S3 实现 `TeamMaterialBlobStore`，再平滑切换为对象存储流式转发。

### 7.3 基础设施容量与运维边界

基于 [backend.yaml](../../../../deploy/6b/backend.yaml)（`memory: 1Gi`，无 PVC）、[mysql.yaml](../../../../deploy/6b/mysql.yaml)（MySQL 8.0.40，`memory: 1Gi`，`5Gi` `nfs-storage` PVC）、[nginx.conf](../../../../frontend/deploy/nginx.conf)（`client_max_body_size 11000000`）与 [BackendProperties.java](../../../../backend/src/main/java/com/manao/poc4/config/BackendProperties.java)：

1. **MySQL 5Gi PVC 容量预算与配置命名**：默认每团队资料配额 `64 MiB` / `30` 文件，由独立配置前缀 `manao.poc4.team`（`TeamProperties`，`ignoreUnknownFields = false`，须由 `TeamConfig` 显式 `@EnableConfigurationProperties(TeamProperties.class)`，不挂载于 `manao.poc4.backend` 以免触发 `BackendProperties` 的未知字段启动失败）下的 `manao.poc4.team.material.*` 嵌套键控制。注意 `ck_team_material_size` 仅约束原始文件 `size_bytes <= 8 MiB`，派生列 `extracted_text`（`MEDIUMTEXT`）与 `preview_json`（`MEDIUMTEXT`）的容量预算依赖 `DocumentParserSupport` 的应用层截断（60,000 字符、DOCX `<= 256 KiB` / XLSX `<= 512 KiB`）并在写库前做 UTF-8 字节长度断言兜底。20 个满载团队约占 `1.28 GiB`（叠加派生文本与 InnoDB redo/undo 开销需预留余量）。生产教学班规模上线前建议将 `mysql.yaml` PVC 扩容至 `20Gi`，并设置 PVC `>= 70%` 告警；确认 MySQL `max_allowed_packet >= 16M`（MySQL 8.0 默认 64M）。
2. **上传体积链**：`multipart/form-data` 8 MiB 原始文件加上少量边界头约 `8.4 MB`，安全落在 Spring `max-file-size: 10000000B` 与 Nginx `11000000` 字节以内，无需放宽代理上限。
3. **并发建项目与 6A 端口池限制**：`ProjectProvisioningService` 当前使用单线程 `project-provisioning` 执行器，课堂场景多人同时点击“创建团队项目”会串行排队（浏览器轮询 `CREATING` 态正常工作，但应向用户明确提示排队状态）；6A `local-cluster` 模式 `18100–18199` 桥接端口池上限为 100 个并发工作区，6B 集群内无此限制。
4. **Nginx PDF 预览头确认**：经核对 [nginx.conf](../../../../frontend/deploy/nginx.conf) 未设置阻断 `blob:` iframe 的 `Content-Security-Policy` 或 `X-Frame-Options`，但 Phase 2a 仍须在真实浏览器 E2E 中验证并始终保留“新窗口打开”兜底按钮。

## 8. 前端架构、路由与状态清理边界

### 8.1 路由与共享顶栏（Phase 1）

- 从 [ProjectsPage.tsx](../../../../frontend/src/features/projects/ProjectsPage.tsx) 抽离共享 `components/shell/AppChrome.tsx`，顶栏提供 `我的项目 (/projects)` 与 `我的团队 (/teams)` 主导航，右侧 `AccountPanel` 旁新增待处理团队邀请徽标（拉取 `GET /api/v1/team-invitations`）。
- 在 [AppRouter.tsx](../../../../frontend/src/app/AppRouter.tsx) 的 `RequireAuth` 保护下新增路由：
  - `/teams`：我的团队列表、待处理邀请（接受/拒绝）、创建团队。
  - `/teams/:teamId`：团队详情（成员列表与邀请/移出/退出、团队资料库、任务列表、解散团队确认弹窗与 `DISBANDING` 进度态）。
  - `/teams/:teamId/tasks/:taskId`：任务要求、锁定模板说明、关联资料、我的团队项目入口/创建表单（队员与队长本人共用，Req #7）、队长专属“成员运行情况看板”。
  - `/teams/:teamId/tasks/:taskId/projects/:projectId/status`：**队长独立只读运行监控页**（绝不复用 `WorkbenchShell`）。

### 8.2 关键组件复用与隔离边界

1. **`ProjectsPage` 与 `ProjectCard`**：默认视图保持个人项目（`scope=personal`），顶部新增“个人项目 / 团队项目 / 全部项目”切换器；团队项目卡片展示“团队名 · 任务名”徽标，且配额统计条明确区分“个人项目数 / 8”，防止误解团队项目挤占个人配额。
2. **`CreateProjectForm` 模板锁定**：新增可选属性 `lockedTemplateId?: RuntimeTemplateId` 与 `teamTaskContext?: { teamId: string; taskId: string; taskTitle: string }`。传入时固定模板选择并禁用下拉/模板卡片，标注“由队长指定，不可修改”；Web 模板下仍开放可选依赖与 `publicPorts` 输入；提交改走 `createTeamTaskProject()` 并沿用同一 `creationKey` 幂等重试机制。
3. **队长只读运行监控页（`TeamMemberProjectStatusPage`）**：
   - 仅消费 `/api/v1/teams/{teamId}/tasks/{taskId}/projects/{projectId}/...` 端点，不展示代码树、编辑器、终端、Run 启停、依赖编辑、分享结果或 AI 面板。
   - 复用 [RunLogTransport.ts](../../../../frontend/src/features/logs/RunLogTransport.ts) 的可注入 `createTicket` 回调（注入队长专用 `createTeamProjectLogTicket`），复用 `RunLogStore` 与既有日志只读渲染视图，实现实时/历史日志零重复协议实现。
4. **会话切换零残留与契约边界**：
   - 所有团队 React Query 缓存键纳入现有 `queryClient.clear()`；团队资料 Blob 预览 ObjectURL 通过 `appRuntime.ts` 的 `clearSessionState`（`authSession.onBeforeClear`）及组件卸载钩子统一 `URL.revokeObjectURL()`，防止跨账号泄露。
   - 所有 `frontend/src/contracts/team.ts` 类型严禁包含 `pvcName` / `podName` / `jobName` / `namespace` / `serviceAccount` 等内部字段，确保 `pnpm test:boundary` 持续通过。

### 8.3 Phase 2 前端增量接入点

- **Phase 2a**：资料列表新增“预览”按钮打开 `TeamMaterialPreviewDialog`（`.jpg` 缩放图、`.pdf` Blob `<iframe>` + 新窗兜底、`.docx` 段落/表格只读视图、`.xlsx` 多 Sheet Tab + 只读表格 + 截断提示）；[WorkbenchShell.tsx](../../../../frontend/src/components/shell/WorkbenchShell.tsx) 在当前项目具有 `teamContext` 时于顶栏提供只读“任务要求与团队资料”抽屉。
- **Phase 2b**：[StudioConversationPanel.tsx](../../../../frontend/src/features/ai/studio/StudioConversationPanel.tsx) 在当前项目具有 `teamContext` 时，于现有附件按钮旁新增“从团队资料添加”选择器，调用受控导入接口后将返回的 `Attachment` 直接加入 `draft.attachments`（同步支持 `CHAT` 与 `TASK`），并在本地文件选择器 `accept` 中补充 `.xlsx`。

## 9. 已确认决策表

以下 7 项设计决策已由用户确认定稿（其中 D-1 调整为每用户建团 `5`、单团成员 `5`、单团项目 `5`，D-2 ~ D-7 按推荐方案保持不变），作为当前实施基线（实现与验证状态仍为 `NOT_RUN`）：

| 编号 | 决策项 | 已确认方案 | 状态 | 备选方案及演进影响 |
| --- | --- | --- | --- | --- |
| D-1 | 团队配额参数：每用户建团上限 / 单团成员上限 / 单任务每人项目数 / 单团项目上限 | 每用户建团上限 `5`、单团成员上限 `5`、单团团队项目上限 `5`（均通过 `manao.poc4.team.*` 配置项可调）；**单任务每人 `1` 个项目由 `uq_project_task_owner` 唯一索引结构性强制**（非运行期配置项） | 已确认（调整为 5 / 5 / 5） | 若未来需允许单任务每人建多个项目，须新增 Flyway 迁移移除 `uq_project_task_owner` 并改用应用层计数 |
| D-2 | Web 模板的依赖（MySQL/Redis）是否由队长锁定，还是允许队员自行勾选 | 仅强制锁定 `templateId`；Web 模板下 `mysql`/`redis` 与 `publicPorts` 由创建者按需配置（`publicPorts` 因集群唯一绝不可锁死） | 已确认（按推荐） | 可扩展 `team_task` 增加 `require_mysql` / `require_redis` 布尔字段锁定依赖 |
| D-3 | 团队资料单文件与每团队总配额 | 单文件 `<= 8 MiB`，每团总计 `<= 64 MiB` 且 `<= 30` 文件 | 已确认（按推荐） | 若需支持 `> 10 MB` 资料，须同步放宽 `nginx.conf`、Spring multipart，并评估切换到对象存储 |
| D-4 | 团队任务发布后是否允许删除 | 首版仅支持修改标题与描述，不支持删除任务（仅随解散清除）；若需要可放开 **0 项目且 0 关联资料** 时删除（受 `fk_team_material_task` 外键约束） | 已确认（按推荐） | 允许删除已有项目或资料的任务需复用任务级异步清理 Saga |
| D-5 | Req #6“运行情况”是否包含查看队员工作区源码 | **不包含**（仅项目/依赖/端点状态、Run 历史/详情与实时/历史运行日志），严格遵循 Issue #16 原文 | 已确认（按推荐） | 若后续教学场景需批改代码，再作为独立二期需求新增只读源码浏览接口 |
| D-6 | 团队未解散时，队长单删某份团队资料对队员已导入 Studio 历史附件副本的影响（Phase 2b） | 保留队员会话中已导入的历史快照副本（直到团队解散随项目一并清除），避免破坏已有对话记录 | 已确认（按推荐） | 若要求强同步撤销，删资料时按 `source_team_material_id` 清理 `assistant_attachment` 并在前端显示“原资料已删除” |
| D-7 | Optional Req #5（站内预览 + Agent 挂载资料）交付节奏 | 拆分为 Phase 2（Task 9–10），在 Phase 1 核心闭环验收通过后增量合入 | 已确认（按推荐） | 亦可同分支连续交付，但须保持 Phase 1 与 Phase 2 的接口与迁移边界独立 |

## 10. 验收标准与当前状态

当前所有实现与验证状态均为 **`NOT_RUN`**，不可由本设计文档推定任何项已通过。后续实施验收必须按 Phase 逐项提供真实可复现证据：

| 验收维度 | 必须证明的结果 | 当前状态 |
| --- | --- | --- |
| 迁移与旧数据兼容 | V22 → V23 在 disposable schema 迁移后，既有用户/项目/Run/分享全部保留，`project.team_id/team_task_id` 为 `NULL` 且 `name_scope='P'`，新团队项目 `name_scope='T:<taskId>'`；`TeamUpgradeMigrationTest`、`StudioUpgradeMigrationTest`、`RunShareUpgradeMigrationTest`、`FlywaySchemaTest`、`AccountSchemaTest` 与 `ProjectDeletionStateMigrationTest` 全量通过 | `NOT_RUN` |
| 团队与邀请（Req #1/#2） | 创建团队自动成 `CAPTAIN`；按 `username` 与规范化 `email` 邀请 `enabled=TRUE` 用户（含历史 `email=NULL` 账号）；重复 `PENDING` 邀请拒绝；受邀人接受成 `MEMBER`；队长无法离开，队员退出/移出正确清理项目 | `NOT_RUN` |
| 任务与模板锁定（Req #3/#7） | 队长发布任务锁定 8 模板之一；队员与队长本人均可在该任务下创建团队项目；篡改 `templateId` 返回 `409 TEAM_TEMPLATE_LOCKED`；Web 模板支持各自选空闲 NodePort；每任务每人限 1 个项目 | `NOT_RUN` |
| 个人隔离（Req #6） | 创建团队项目不扣减个人 8 项目配额；个人与团队任务下允许同名项目；重名返回 `409 PROJECT_NAME_TAKEN` 而非 `PROJECT_LIMIT_REACHED`；`GET /api/v1/projects` 默认仅返回个人项目 | `NOT_RUN` |
| 队长只读监控（Req #6） | 队长可查看任务看板、成员项目状态/依赖/端点、Run 列表/详情及实时日志 WS；绝不触发 `ensureWorkspaceAvailable()`；非队长/非成员/个人项目返回 `404`；队长无法调用队员任何写/终端/Run 控制/分享/AI 接口 | `NOT_RUN` |
| 团队资料（Req #4） | 队长经 `multipart/form-data` 上传合法 `.jpg`/`.pdf`/`.docx`/`.xlsx` 成功，伪造扩展名/魔数/ZIP 结构、超 8 MiB、超 64 MiB/30 文件配额均拒绝；队员鉴权下载响应含安全头且内容一致 | `NOT_RUN` |
| 解散异步清理（Req #8） | 团队含 `CREATING`、运行中 Web `SERVICE` Run、活跃 `AgentTask`、活跃 Studio `CHAT`、待确认写操作、已生成 `run_share`、资料及队长自建团队项目时，触发解散后 `202` 立即以 `4403` 断日志 WS 并拒绝新票据/写操作，被停 Run 结算为 `CANCELLED/TEAM_DISBANDED`（前端可解析且重启不复活），后台独立执行器 Saga 最终确认所有关联 K8s 资源/PVC、DB 行（含非级联 `workspace_operation`）、资料、`run_share` 正文均归零，且成员个人项目与平台 MySQL PVC 毫发无损 | `NOT_RUN` |
| 可选 Phase 2（Req #5） | 5a 四格式站内预览在浏览器可正常展示且不泄露 Blob/敏感头；5b 团队项目可在 Studio 导入同团资料（个人项目与跨团资料 404/拒绝），`CHAT` 与 `TASK` 模式均可通过 `read_attachment` 分页完整读取超 1,800 字符 `.pdf`/`.docx`/`.xlsx` 资料 | `NOT_RUN` |

实施任务拆分、精确文件清单、接口定义与 TDD 验证命令见 [团队功能实施计划](../plans/2026-12-09-team-management.md)。
