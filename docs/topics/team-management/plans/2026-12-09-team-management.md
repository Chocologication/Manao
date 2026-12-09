# Team Management Implementation Plan (Issue #16)

> **For agentic workers:** 按任务顺序执行以下可检验步骤，使用复选框（`- [ ]`）追踪进度；每完成一个任务须通过对应测试与边界校验，所有实施工作必须在独立工作树中完成并保留无关本地改动。

**Goal:** 为码瑙平台完整交付 GitHub Issue #16（增加团队功能）：用户创建团队（自动为队长）并邀请已注册用户加入（队员）；队长发布锁定模板的团队任务与上传资料（`.jpg` / `.pdf` / `.docx` / `.xlsx`）；队员与队长本人创建团队项目并互不干扰各自个人项目；队长仅只读查看队员团队任务的运行情况；队长解散团队后异步可重入清除全部资料、任务、关联分享与团队项目；并将站内资料预览与 Studio AI 附件挂载拆分为独立可选 Phase 2。

**Architecture:** 在现有 Spring Boot 后端新增 `com.manao.poc4.team` 模块与 Flyway 增量迁移 `V23__team_management.sql`（可选 Phase 2b 增量 `V24`），在 `project` 表扩展可空 `(team_id, team_task_id)` 并隔离个人/团队配额与重名作用域；保留既有 `/api/v1/projects/**` 100% 仅限 `owner_id`，新增 `/api/v1/teams/**` 队长只读监控端点与 `TeamProjectAccessService` 守卫，复用 `LogTicketService` 与 `WS /api/v1/ws/run-logs`；抽象 `TeamMaterialBlobStore`（首版 MySQL 分表 `team_material_blob`）并共享 `DocumentParserSupport`；通过挂载在 `RuntimeMaintenanceLoop` 的 `TeamCleanupReconciler` 异步可重入 Saga 驱动解散与成员移出清理。前端抽离共享 `AppChrome`，复用 `CreateProjectForm` 模板锁定与 `RunLogTransport` 队长票据注入，新增独立只读运行监控页。

**Tech Stack:** Java 17、Spring Boot 3.5.9、JdbcTemplate / TransactionTemplate、MySQL 8 / Flyway、已装 `org.apache.pdfbox:pdfbox:3.0.5` 与 `org.apache.poi:poi-ooxml:5.4.1`（零新增后端依赖）、React 19、TypeScript 5.9、React Router 8、TanStack Query 5、Vitest / Playwright、pnpm 10（零新增前端依赖）；Phase 2b 同步涉及 `pi-worker`（TypeScript / Vitest / pnpm）。

**Spec:** [团队功能设计（Issue #16）](../specs/2026-12-09-team-management-design.md)。执行者必须先通读设计文档再按本计划推进。

## Global Constraints

- **状态声明**：当前规划阶段所有任务、测试、迁移与部署状态均为 `NOT_RUN`；实施后须如实记录 `PASS / FAILED / SKIPPED / WAIVED_BY_USER / NOT_RUN / NOT_REVERIFIED`。
- **需求全覆盖**：Phase 1（Task 1–8）完整交付 Req #1–#4、#6–#8；Phase 2（Task 9–10）可选交付 Req #5a（站内查看资料）与 Req #5b（Studio Agent 直接挂载团队资料）。
- **零个人项目污染**：个人项目配额（`MAX_PROJECTS_PER_OWNER = 8`）只计 `team_id IS NULL`；`GET /api/v1/projects` 默认只返回个人项目；既有 `/api/v1/projects/{projectId}/**` 保持 100% 仅限 `owner_id`。
- **零写副作用监控**：队长只读接口严禁调用 `ProjectProvisioningService.ensureWorkspaceAvailable()`，前端严禁将队长导向 `WorkbenchShell`。
- **冻结标识与安全红线**：保留 `com.manao.poc4`、`manao-poc4-backend`、`manao.poc4/*`、`app.kubernetes.io/managed-by=manao-poc4-backend`、`manao-poc4-delete`；Flyway 仅增量迁移（不改 `V1`–`V22`）；MySQL 集成测试只能使用 disposable schema，严禁重置 `manao_poc4` / `manao_poc4_6b`；K8s 清理严格限定 `project` 作用域，严禁触碰平台 MySQL PVC。
- **工程边界**：UTF-8 无 BOM；前端只用 `pnpm`（禁止 `npm`）；所有新增后端错误码必须三端同步：`ApiError.java`（同时加入 `CODES` 白名单与 `safeMessage(code)` `switch` 分支）、`frontend/src/contracts/api.ts`（编译期 `ApiErrorCode` 联合类型）、`frontend/src/api/httpClient.ts`（运行时 `API_ERROR_CODES` 白名单）；`frontend/src/contracts/` 必须通过 `pnpm --dir frontend test:boundary`。
- **文档规则**：忽略 `.superpowers/`；仓库内所有文档链接使用相对路径，不依赖绝对或 `.worktree` 路径；不把本次快照 SHA（`0d519c6`）作为永久基线。

---

## 执行说明、分期里程碑与模块文件边界

本计划基于分支 `Chocologication/issue-16` 时点快照 `0d519c6` 编制（所有路径均对应取消 `poc4/` 嵌套后的当前仓库根目录）。

### 分期里程碑

| 里程碑 | 覆盖任务 | 覆盖需求 | 交付出口标准 |
| --- | --- | --- | --- |
| **Phase 1：核心 MVP** | Task 1 – Task 8 | Req #1、#2、#3、#4、#6、#7、#8 | 后端 V23 迁移、全部团队/任务/资料/只读监控/异步解散 Saga 集成测试 PASS；前端 Vitest + `test:boundary` + `build` PASS；Playwright 真实闭环 E2E 与清理核验 PASS |
| **Phase 2：可选增强** | Task 9 – Task 10 | Req #5a（站内预览）、Req #5b（Studio Agent 资料挂载） | 四格式站内预览浏览器验收 PASS；Studio `CHAT` + `TASK`（含 `pi-worker` `read_attachment` 分页读取超 1,800 字符文档）集成测试 PASS |

### 模块与文件归属表

| 边界 | 负责目录 / 文件与核心职责 |
| --- | --- |
| 数据库迁移 | `backend/src/main/resources/db/migration/V23__team_management.sql`（Phase 1）、`V24__team_material_studio_attachments.sql`（Phase 2b） |
| 团队核心领域 | `backend/src/main/java/com/manao/poc4/team/`：`TeamContracts`、`TeamProperties`、`JdbcTeamStore`、`TeamService`、`TeamInvitationService`、`TeamTaskService`、`TeamProjectService`、`TeamController`、`TeamInvitationController`、`TeamTaskController` |
| 团队资料与共享解析 | `backend/src/main/java/com/manao/poc4/team/`：`DocumentParserSupport`、`TeamMaterialBlobStore`、`JdbcTeamMaterialBlobStore`、`TeamMaterialParser`、`TeamMaterialService`、`TeamMaterialController`；同步复用至 `ai/studio/StudioAttachments.java` |
| 队长只读监控 | `backend/src/main/java/com/manao/poc4/team/`：`TeamProjectAccessService`、`TeamMonitoringService`、`TeamMonitoringController`；配合 `run/RunService`、`log/LogTicketService`、`log/RunLogWebSocketHandler` |
| 异步解散清理 Saga | `backend/src/main/java/com/manao/poc4/team/TeamCleanupReconciler.java`、`TeamActivityGuard.java`；配合 `project/ProjectProvisioningService`、`recovery/ProjectRecoveryService`、`project/ProjectDeletionRepository`、`workspace/WorkspaceJdbcStore`、`run/RunService`、`run/RunObservationService`、`run/RunRecoveryService`、`run/RunStateReducer`、`log/LogTicketService`、`log/RunLogWebSocketHandler`、`terminal/TerminalSessionService`、`share/JdbcRunShareStore`、`ai/AgentTaskStore`、`ai/AgentConversationStore`、`ai/studio/StudioService`、`ai/studio/StudioController`、`ai/AgentLiveOutput`、`config/RuntimeMaintenanceLoop` |
| 既有项目服务隔离 | `project/ProjectService.java`、`project/ProjectController.java`、`project/ProjectRuntimeSpec.java`、`api/ApiError.java`、`config/TeamConfig.java` |
| 前端核心（Phase 1） | `frontend/src/contracts/team.ts`、`contracts/project.ts`、`contracts/run.ts`、`contracts/api.ts`、`api/httpClient.ts`、`api/teamApi.ts`、`api/projectApi.ts`、`components/shell/AppChrome.tsx`、`features/teams/*`、`features/projects/*`、`app/AppRouter.tsx`、`app/appRuntime.ts` |
| 前端与 Worker（Phase 2） | `frontend/src/features/teams/TeamMaterialPreviewDialog.tsx`、`components/shell/WorkbenchShell.tsx`、`features/ai/studio/StudioConversationPanel.tsx`、`backend/.../ai/studio/*`、`backend/.../ai/AgentProjectTools.java`、`backend/.../ai/AgentProjectEnvironment.java`、`pi-worker/src/project-environment.ts`、`pi-worker/src/project-tools.ts` |

---

## Phase 1：核心 MVP（Req #1–#4、#6–#8）

## Task 1：Flyway V23 增量迁移、配置绑定与基础存储合同

**Files**

- Create: `backend/src/main/resources/db/migration/V23__team_management.sql`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamContracts.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamProperties.java`
- Create: `backend/src/main/java/com/manao/poc4/team/JdbcTeamStore.java`
- Modify: `backend/src/main/resources/application.yml`（新增独立顶级前缀 `manao.poc4.team` 及其嵌套 `material` 默认配额配置，避免触发 `BackendProperties` 的 `ignoreUnknownFields = false` 启动报错）
- Test: `backend/src/test/java/com/manao/poc4/persistence/TeamUpgradeMigrationTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/JdbcTeamStoreTest.java`
- Modify: `backend/src/test/java/com/manao/poc4/persistence/RunShareUpgradeMigrationTest.java`（`:23-30` 调整升级前后 `project` 表比对为显式 **V21 冻结点** 原有列投影）
- Modify: `backend/src/test/java/com/manao/poc4/persistence/StudioUpgradeMigrationTest.java`（`:40-47` 调整升级前后 `project` 表比对为显式 **V20 冻结点** 原有列投影，与 V21 独立维护）
- Modify: `backend/src/test/java/com/manao/poc4/persistence/FlywaySchemaTest.java`（`:52,288,320` 共 3 处硬编码 `"21"` 断言改为动态比对 `flyway_schema_history` 最大成功版本与迁移目录最大版本号）
- Modify: `backend/src/test/java/com/manao/poc4/auth/AccountSchemaTest.java`（`:38` 硬编码 `"21"` 断言改为动态比对最新迁移版本号；保留 `:34` 的 `"16"` 迁移前断言）
- Modify: `backend/src/test/java/com/manao/poc4/project/ProjectDeletionStateMigrationTest.java`（`:61` 硬编码 `"21"` 断言改为动态比对最新迁移版本号；保留 `:55` 的 `"7"` 迁移前断言）

**Interfaces**

`TeamContracts` 内声明只读不可变 `record`（全部时间用 `Instant` UTC，API DTO 统一带 `@JsonIgnoreProperties(ignoreUnknown = false)`）：

```java
public record TeamSummary(String id, String name, String description, String captainId,
    String role, String state, int memberCount, int taskCount, int materialCount,
    Instant createdAt, Instant updatedAt) {}
public record TeamMemberView(String userId, String username, String role, String state, Instant joinedAt) {}
public record TeamInvitationView(String id, String teamId, String teamName, String inviterUsername,
    String inviteeId, String inviteeUsername, String state, Instant createdAt, Instant respondedAt) {}
public record TeamTaskView(String id, String teamId, String title, String description,
    String templateId, String createdBy, int projectCount, String myProjectId,
    Instant createdAt, Instant updatedAt) {}
public record TeamMaterialView(String id, String teamId, String teamTaskId, String uploadedBy,
    String filename, String mediaType, long sizeBytes, String sha256,
    boolean extractedTruncated, boolean previewAvailable, Instant createdAt) {}
public record ProjectTeamContext(String teamId, String teamName, String teamTaskId, String teamTaskTitle) {}
```

`TeamProperties` 使用独立前缀 `@ConfigurationProperties(prefix = "manao.poc4.team", ignoreUnknownFields = false)`（对齐 `AuthProperties` 的 `manao.poc4.auth` 与 `AiConfig` 的 `manao.poc4.ai`；因仓库无 `@ConfigurationPropertiesScan`，在 Task 2 由 `TeamConfig` 显式 `@EnableConfigurationProperties(TeamProperties.class)` 登记生效），声明嵌套结构：`maxTeamsPerCaptain`（默认 `5`）、`maxMembersPerTeam`（默认 `5`）、`maxProjectsPerTeam`（默认 `5`）以及 `Material(int maxBytes, int maxFilesPerTeam, long maxTotalBytesPerTeam)` 绑定 `manao.poc4.team.material.{max-bytes, max-files-per-team, max-total-bytes-per-team}`（默认 `8388608` / `30` / `67108864`）。

- [ ] **1.1 先写迁移升级与表约束失败测试。** 使用 `JdbcStoreTestSupport.createAtVersion("22")` 在 `TeamUpgradeMigrationTest` 中预置 `app_user`、`project`、`run`、`run_share` 记录，调用 `migrateToLatest()` 在真实 MySQL 下断言：旧数据零变化、旧 `project` 的 `team_id/team_task_id` 均为 `NULL`、`name_scope` 生成列存在且历史行值为 `'P'`、新建团队任务项目行的 `name_scope` 值为 `'T:<taskId>'`、`run_share` 存在 `ix_run_share_source_project` 索引、新表均为空；在 `JdbcTeamStoreTest` 验证单团唯一 `CAPTAIN`（`uq_team_single_captain`）、单用户同团唯一 `PENDING` 邀请（`uq_team_invitation_pending`，拒绝/撤回后可再邀）、`project` 个人与团队同名共存但同作用域重名报错、`(team_task_id, owner_id)` 唯一（且多个 `(NULL, owner_id)` 个人项目合法共存）、`fk_project_team` 阻止未清项目直接删 `team`、复合外键阻止非空跨团队 `team_task_id` 错绑。

```powershell
mvn -f backend/pom.xml -Dtest=TeamUpgradeMigrationTest,JdbcTeamStoreTest test
```

- [ ] **1.2 编写 `V23__team_management.sql`、`TeamContracts`、`TeamProperties` 与 `JdbcTeamStore`。** 严格按设计第 4.2 节建表、以两条独立 `ALTER TABLE project` 语句依次新增基础列与 `VIRTUAL` 生成列 `name_scope`、并补加 `run_share` 索引；所有新增表统一仅声明 `ENGINE=InnoDB`（继承库默认排序规则，防 MySQL 8.0 外键 errno 3780），遵循 V4 显式时钟（无 DB 默认时间戳）与 V11 `VIRTUAL` 生成列规则；所有 `JdbcTeamStore` 写操作通过同一 `DataSource` 的 `TransactionTemplate`（`ISOLATION_READ_COMMITTED`）执行，列表查询严禁 `SELECT *` 读取大字段。
- [ ] **1.3 全量修复 5 个既有迁移测试并运行迁移套件回归。** 将 `FlywaySchemaTest.java:52,288,320`、`AccountSchemaTest.java:38`、`ProjectDeletionStateMigrationTest.java:61` 的全部 5 处硬编码 `"21"` 断言改为动态比对 `flyway_schema_history` 最大成功版本与 `classpath:db/migration` 目录中最大迁移版本号（与 `JdbcStoreTestSupport` 的 `.locations("classpath:db/migration")` 严格对齐，避免 V24 再次全线改字面量；**严禁改动历史定版断言**：`AccountSchemaTest.java:34` `"16"`、`ProjectDeletionStateMigrationTest.java:55` `"7"`、`StudioUpgradeMigrationTest.java:50` `"21"`、`RunShareUpgradeMigrationTest.java:15,34` `"21"`/`"22"` 均保持不变）；将 `StudioUpgradeMigrationTest.java:40-47` 按 V20 冻结点列投影、`RunShareUpgradeMigrationTest.java:23-30` 按 V21 冻结点列投影分别修复 `project` 比对。

```powershell
mvn -f backend/pom.xml -Dtest=TeamUpgradeMigrationTest,JdbcTeamStoreTest,RunShareUpgradeMigrationTest,StudioUpgradeMigrationTest,FlywaySchemaTest,AccountSchemaTest,ProjectDeletionStateMigrationTest test
git diff --check
```

- [ ] **1.4 独立提交本任务。** 仅提交本任务 Files：`feat: add team management schema V23 and base store`。

---

## Task 2：团队、成员生命周期与邀请流（Req #1 / #2）

**Files**

- Create: `backend/src/main/java/com/manao/poc4/team/TeamService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamInvitationService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamController.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamInvitationController.java`
- Create: `backend/src/main/java/com/manao/poc4/config/TeamConfig.java`（显式声明 `@EnableConfigurationProperties(TeamProperties.class)` 并遵循 `SecurityConfig.BackendAuthCondition`）
- Modify: `backend/src/main/java/com/manao/poc4/api/ApiError.java`（**必须同时**在 `CODES` 集合与 `safeMessage(code)` `switch` 中登记全部 23 个新增固定错误码与对应安全消息）
- Test: `backend/src/test/java/com/manao/poc4/team/TeamServiceTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamInvitationServiceTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamHttpContractTest.java`

**Interfaces**

```java
// TeamService
TeamSummary createTeam(String captainId, CreateTeamRequest request);
List<TeamSummary> listMyTeams(String userId);
TeamDetail getTeam(String userId, String teamId);
TeamSummary updateTeam(String captainId, String teamId, UpdateTeamRequest request);
MemberRemovalOutcome removeMember(String captainId, String teamId, String memberUserId); // REMOVED(204) | REMOVING(202)
MemberRemovalOutcome leaveTeam(String userId, String teamId);                           // 队长抛 TEAM_CAPTAIN_CANNOT_LEAVE

// TeamInvitationService
TeamInvitationView invite(String captainId, String teamId, InviteMemberRequest request);
List<TeamInvitationView> listTeamInvitations(String captainId, String teamId);
void cancelInvitation(String captainId, String teamId, String invitationId);
List<TeamInvitationView> listMyPendingInvitations(String userId);
TeamSummary acceptInvitation(String userId, String invitationId);
void declineInvitation(String userId, String invitationId);
```

- [ ] **2.1 先写服务与 HTTP 安全链失败测试。** 覆盖：建团自动成为 `CAPTAIN`、达 `maxTeamsPerCaptain` 返回 `409 TEAM_LIMIT_REACHED`；按 `username` 邀请历史 `email=NULL` 账号成功、按规范化 `email` 邀请注册账号成功、被禁用账号（`enabled=FALSE`）或不存在账号返回 `404 TEAM_INVITEE_NOT_FOUND`；自邀/已在团返回 `409 TEAM_ALREADY_MEMBER`；重复 `PENDING` 返回 `409 TEAM_INVITATION_ALREADY_PENDING`；拒绝/撤回后允许再邀；受邀人接受成为 `MEMBER`；非受邀人接受返回 `404 TEAM_INVITATION_NOT_FOUND`；非成员查团队返回 `404 TEAM_NOT_FOUND`；非队长执行邀请/移出/更新返回 `404 TEAM_NOT_FOUND`；队长调用退出返回 `409 TEAM_CAPTAIN_CANNOT_LEAVE`；队员无项目退出/移出返回 `204`，有项目置 `REMOVING` 返回 `202` 且期间拒绝再邀（`409 TEAM_MEMBER_REMOVING`）。

```powershell
mvn -f backend/pom.xml -Dtest=TeamServiceTest,TeamInvitationServiceTest,TeamHttpContractTest test
```

- [ ] **2.2 实现 `TeamService`、`TeamInvitationService`、Controller、`TeamConfig` 与 `ApiError` 错误码。** 严格执行 `team FOR UPDATE` 锁序（`createTeam` 锁 `app_user FOR UPDATE` 核算 `maxTeamsPerCaptain`）；`TeamConfig` 显式声明 `@EnableConfigurationProperties(TeamProperties.class)` 且遵循 `SecurityConfig.BackendAuthCondition`；`ApiError` 须同步补齐 `CODES` 与 `safeMessage(code)` 分支并在 `TeamHttpContractTest` 断言返回消息非默认 `"Request failed"`；所有 DTO 强制 `@JsonIgnoreProperties(ignoreUnknown = false)`；对邀请接口增加单团队待处理邀请上限防枚举滥用。
- [ ] **2.3 运行目标测试并验证安全链。**

```powershell
mvn -f backend/pom.xml -Dtest=TeamServiceTest,TeamInvitationServiceTest,TeamHttpContractTest,JwtAuthenticationFilterTest test
git diff --check
```

- [ ] **2.4 独立提交本任务。** 提交 `feat: add team lifecycle and member invitation workflow`。

---

## Task 3：团队任务、模板锁定、配额/重名隔离与团队项目创建（Req #3 / #6 / #7）

**Files**

- Create: `backend/src/main/java/com/manao/poc4/team/TeamTaskService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamProjectService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamTaskController.java`
- Modify: `backend/src/main/java/com/manao/poc4/project/ProjectService.java`（个人配额过滤 `team_id IS NULL`；拆分 `PROJECT_NAME_TAKEN` 与 `PROJECT_LIMIT_REACHED`；支持 `scope=personal|team|all` 与团队项目创建存储入口）
- Modify: `backend/src/main/java/com/manao/poc4/project/ProjectController.java`（`GET /api/v1/projects?scope=personal|team|all` 默认 `personal`；`ProjectListResponse` 扩展为 `(List<ProjectView> items, int limit, int personalCount)`；`ProjectView` 增加可选 `teamContext`；提取共享 NodePort 预检/回滚/异步启动协作逻辑供 `TeamProjectService` 复用）
- Modify: `backend/src/main/java/com/manao/poc4/project/ProjectRuntimeSpec.java`（增加 `creationDigest(String teamId, String teamTaskId)` 重载）
- Modify: `backend/src/main/java/com/manao/poc4/config/TeamConfig.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamTaskAndProjectServiceTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamTaskHttpContractTest.java`
- Modify/Test: `backend/src/test/java/com/manao/poc4/project/ProjectLimitTest.java`、`ProjectCreateHttpContractTest.java`（核对重名错误码分离、`personalCount` 返回值与个人配额不受团队项目影响）

**Interfaces**

```java
// TeamTaskService
TeamTaskView createTask(String captainId, String teamId, CreateTeamTaskRequest request);
List<TeamTaskView> listTasks(String userId, String teamId);
TeamTaskDetail getTask(String userId, String teamId, String taskId);
TeamTaskView updateTask(String captainId, String teamId, String taskId, UpdateTeamTaskRequest request); // 无 templateId 字段

// TeamProjectService
ProjectController.ProjectView createTaskProject(String userId, String teamId, String taskId,
    CreateTeamProjectRequest request); // CAPTAIN 与 MEMBER 均可调用（Req #7）
```

- [ ] **3.1 先写模板锁定、配额隔离与重名拆分失败测试。** 覆盖：队长发布 8 种有效模板任一任务成功、非法 `templateId` 返回 `422`；`PATCH` 传入 `templateId` 遭 `@JsonIgnoreProperties` 拒绝；队员与队长本人均可在任务下建项目（Req #7）；篡改 `templateId` 返回 `409 TEAM_TEMPLATE_LOCKED`；Web 模板支持队员/队长分别选不同空闲 NodePort，端口冲突返回 `409 PUBLIC_PORT_IN_USE` 且取消临时行；同一用户同任务重复创建返回 `409 TEAM_TASK_PROJECT_ALREADY_EXISTS`；同一用户已建 8 个个人项目后仍可建团队项目，反之创建团队项目后个人仍保有完整 8 个配额；个人项目与团队任务项目允许同名，同作用域重名返回 `409 PROJECT_NAME_TAKEN`（不再误报 `PROJECT_LIMIT_REACHED`）；`creationKey` 跨任务复用触发 `409 CREATE_REQUEST_MISMATCH`；`GET /api/v1/projects` 默认只返个人项目，`scope=team` / `scope=all` 正确返回 `teamContext`。

```powershell
mvn -f backend/pom.xml -Dtest=TeamTaskAndProjectServiceTest,TeamTaskHttpContractTest,ProjectLimitTest,ProjectCreateHttpContractTest test
```

- [ ] **3.2 实现 `ProjectService` 隔离修复与 `TeamTaskService` / `TeamProjectService` / `TeamTaskController`。** 确保 `TeamProjectService` 在 `team FOR UPDATE` 事务内完成团队活性、成员活性、任务归属、模板一致性与单团项目上限校验，复用既有 `PublicEndpointGateway` 预检/应用/冲突回滚与 `ProjectProvisioningService.provisionAsync`。
- [ ] **3.3 运行项目与团队任务全量回归测试。**

```powershell
mvn -f backend/pom.xml -Dtest=TeamTaskAndProjectServiceTest,TeamTaskHttpContractTest,ProjectLimitTest,ProjectAuthorizationTest,ProjectCreateHttpContractTest,ProjectDeleteHttpContractTest,ProjectRuntimeSpecTest test
git diff --check
```

- [ ] **3.4 独立提交本任务。** 提交 `feat: add team tasks with server-locked templates and isolated project quotas`。

---

## Task 4：团队资料存储、四格式解析校验与鉴权下载（Req #4）

**Files**

- Create: `backend/src/main/java/com/manao/poc4/team/DocumentParserSupport.java`（共享 `ZipSecureFile` 阈值、全局 `Semaphore(2)`、`.jpg`/`.pdf`/`.docx`/`.xlsx` 魔数/ZIP 结构/有界文本与结构化预览 JSON 提取）
- Create: `backend/src/main/java/com/manao/poc4/team/TeamMaterialBlobStore.java`（对象存储可替换接口）
- Create: `backend/src/main/java/com/manao/poc4/team/JdbcTeamMaterialBlobStore.java`（v1 `team_material_blob` 实现）
- Create: `backend/src/main/java/com/manao/poc4/team/TeamMaterialService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamMaterialController.java`
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioAttachments.java`（复用 `DocumentParserSupport` 共享 `Semaphore(2)` 与 `ZipSecureFile` 安全限额，不改现有接口行为）
- Modify: `backend/src/main/java/com/manao/poc4/config/TeamConfig.java`
- Test: `backend/src/test/java/com/manao/poc4/team/DocumentParserSupportTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamMaterialServiceTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamMaterialHttpContractTest.java`

**Interfaces**

```java
public interface TeamMaterialBlobStore {
    void put(String materialId, byte[] body);
    Optional<byte[]> load(String materialId);
    void delete(String materialId);
    /** JdbcTeamMaterialBlobStore 实现：DELETE b FROM team_material_blob b JOIN team_material m ON m.id = b.material_id WHERE m.team_id = ? */
    void deleteAllForTeam(String teamId);
}

// TeamMaterialService
TeamMaterialView upload(String captainId, String teamId, String teamTaskId, String originalFilename, byte[] bytes);
List<TeamMaterialView> list(String userId, String teamId, String teamTaskId);
DownloadedMaterial download(String userId, String teamId, String materialId);
void delete(String captainId, String teamId, String materialId);
```

- [ ] **4.1 先写四格式解析、防伪造、派生文本字节上限、配额并发与下载头失败测试。** 在测试中用代码动态构造真实合法的最小 `.jpg`（`ImageIO`）、`.pdf`（`PDDocument`）、`.docx`（`XWPFDocument`）、`.xlsx`（`XSSFWorkbook`）字节流，并构造：改后缀的普通 `.zip` 冒充 `.docx`/`.xlsx`、`.docx` 改名冒充 `.xlsx`、非 JPEG 魔数冒充 `.jpg`、超 8 MiB、0 字节、超大像素图片、超大正文/多表验证 `extracted_text <= 60,000` 字符且 `preview_json` UTF-8 字节数受限（DOCX `<= 256 KiB` / XLSX `<= 512 KiB` 并置 `truncated = true`）、超 64 MiB / 30 文件团队配额、`teamTaskId` 跨团队拒绝、队员越权上传/删除（404）、非成员下载（404）、合法成员下载校验字节一致及 `Cache-Control: no-store` / `X-Content-Type-Options: nosniff` / `Content-Disposition: attachment; filename*=UTF-8''...`。

```powershell
mvn -f backend/pom.xml -Dtest=DocumentParserSupportTest,TeamMaterialServiceTest,TeamMaterialHttpContractTest test
```

- [ ] **4.2 实现 `DocumentParserSupport`、`JdbcTeamMaterialBlobStore`、`TeamMaterialService` 与 `TeamMaterialController`。** 上传接口使用 `@PostMapping(value = "/{teamId}/materials", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)`；先在事务外受 `Semaphore(2)` 保护完成解析并对 `preview_json` 做 UTF-8 字节长度写入校验，再在事务内锁 `team FOR UPDATE`、校验 `teamTaskId`（为空或确属当前 `teamId`）、核算配额并同事务写入 `team_material` 与 `team_material_blob`；`deleteAllForTeam` 经 `JOIN team_material` 关联删除；列表查询严禁触碰 `team_material_blob`；下载读取完成后立即释放 DB 连接再写 HTTP 响应。
- [ ] **4.3 运行资料与 Studio 附件回归测试。**

```powershell
mvn -f backend/pom.xml -Dtest=DocumentParserSupportTest,TeamMaterialServiceTest,TeamMaterialHttpContractTest,StudioCoreTest,StudioReadToolsTest test
git diff --check
```

- [ ] **4.4 独立提交本任务。** 提交 `feat: add team materials multipart upload, validation and authenticated download`。

---

## Task 5：队长只读运行监控与实时日志安全复用（Req #6）

**Files**

- Create: `backend/src/main/java/com/manao/poc4/team/TeamProjectAccessService.java`（唯一原子鉴权守卫）
- Create: `backend/src/main/java/com/manao/poc4/team/TeamMonitoringService.java`
- Create: `backend/src/main/java/com/manao/poc4/team/TeamMonitoringController.java`
- Modify: `backend/src/main/java/com/manao/poc4/run/RunService.java`（增加仅包/内部调用的只读查询方法 `getByProjectId` / `activeByProjectId` / `listByProjectId`，不放开既有 HTTP Controller）
- Modify: `backend/src/main/java/com/manao/poc4/log/LogTicketService.java`（既有 `issue(...)` 与新增 `issueForAuthorizedViewer(String viewerUserId, long authVersion, String projectId, String runId)` **均**接入团队活性复核：项目属 `DISBANDING` 团队或 `REMOVING` 成员时直接拒绝签发返回 `404`，封堵 Step 0 至 Phase B 重连复活窗口）
- Modify: `backend/src/main/java/com/manao/poc4/log/RunLogWebSocketHandler.java`（`BoundSession` 记录 `projectId`，新增 `closeProject(String projectId)` **必须使用终态关闭码 `CloseStatus(4403, "project access revoked")`**，严禁复用 `closeRun` 的 `1001`；握手阶段若为团队项目额外复核团队/成员活性）
- Modify: `backend/src/main/java/com/manao/poc4/config/TeamConfig.java`、`backend/src/main/java/com/manao/poc4/config/WebSocketConfig.java`（注入团队活性检查回调）
- Test: `backend/src/test/java/com/manao/poc4/team/TeamMonitoringServiceTest.java`
- Test: `backend/src/test/java/com/manao/poc4/team/TeamMonitoringSecurityTest.java`

**Interfaces**

```java
// TeamProjectAccessService
TeamAuthorizedProject requireCaptainProjectAccess(String captainId, String teamId, String taskId, String projectId);
boolean canStreamProjectLogs(String viewerUserId, String projectId); // 供 RunLogWebSocketHandler 握手复核

// TeamMonitoringService（ActiveRunResponse 与 RunListResponse 复用 RunController 同名合同）
List<TaskMemberBoardItem> taskBoard(String captainId, String teamId, String taskId);
TeamMemberProjectView getMemberProject(String captainId, String teamId, String taskId, String projectId);
RunService.RunList listMemberRuns(String captainId, String teamId, String taskId, String projectId, String cursor, int limit);
RunController.ActiveRunResponse activeMemberRun(String captainId, String teamId, String taskId, String projectId);
RunSummary getMemberRun(String captainId, String teamId, String taskId, String projectId, String runId);
LogTicketService.IssuedTicket issueCaptainLogTicket(String captainId, long authVersion, String teamId, String taskId, String projectId, String runId);
```

- [ ] **5.1 先写零泄漏与零写副作用失败测试。** 验证：队长拉取任务看板可见全体活跃成员状态（含未建项目成员 `NOT_CREATED` 与最近 Run）；队长读取队员项目详情时 `ProjectProvisioningService.ensureWorkspaceAvailable()` **调用次数严格为 0**；`/runs` 使用 `cursor` 分页、`/runs/active` 返回 `200 { run: ... | null }`；队长对队员的**个人项目**请求监控返回 `404`；普通队员请求监控接口返回 `404`；团队进入 `DISBANDING` 或成员 `REMOVING` 后监控端点、队长 `issueForAuthorizedViewer` 与既有 `LogTicketService.issue` 均统一返回 `404`（配合前端 `RunLogTransport` 停止重连）；队长对队员项目调用原有 `/api/v1/projects/{id}`（含文件/Run 启停/终端/分享/Studio 模型）全部返回 `404`；队长签发的 `log_ticket` 绑定队长 `user_id`/`auth_version`，通过 `RunLogWebSocketHandler` 消费回放日志，且调用 `closeProject(projectId)` 发送终态关闭码 **`4403`**（绝非 `1001`）、团队解散后未消费票据握手被 `4410` 拒绝。

```powershell
mvn -f backend/pom.xml -Dtest=TeamMonitoringServiceTest,TeamMonitoringSecurityTest test
```

- [ ] **5.2 实现 `TeamProjectAccessService`、`TeamMonitoringService`、`TeamMonitoringController` 及 `RunLogWebSocketHandler` 活性复核与 `closeProject`。**
- [ ] **5.3 运行监控与日志 WebSocket 回归测试。**

```powershell
mvn -f backend/pom.xml -Dtest=TeamMonitoringServiceTest,TeamMonitoringSecurityTest,RunLogWebSocketTest,LogTicketServiceTest test
git diff --check
```

- [ ] **5.4 独立提交本任务。** 提交 `feat: add zero-leakage captain read-only run monitoring`。

---

## Task 6：团队解散与成员移出可重入异步 Saga（Req #8）

**Files**

- Create: `backend/src/main/java/com/manao/poc4/team/TeamActivityGuard.java`（普通非加锁 `READ COMMITTED SELECT` 校验 `team_id IS NULL OR (team.state='ACTIVE' AND team_member.state='ACTIVE')`，清晰区分两类入口：① 已持 `project FOR UPDATE` 入口【`WorkspaceJdbcStore.beginPendingOperation`、`JdbcRunStore.insertRun`、`AgentTaskStore.createTask`、`JdbcRunShareStore.inProjectTransaction`】严禁反向锁 `team`；② 无 `project` 锁入口【`TerminalSessionService.reserve`、`AgentConversationStore.beginCompaction`、`StudioStore.requireProject/start`、`LogTicketService.issue`、`ProjectProvisioningService.ensureWorkspaceAvailable`】直接普通读，不额外加锁）
- Create: `backend/src/main/java/com/manao/poc4/team/TeamCleanupReconciler.java`（挂载调度只做轻量扫描，将阻塞 90s 级的 K8s Phase B 清理卸载至独立单线程/有界执行器 `team-cleanup` + `inFlight` 去重，绝不阻塞 `RuntimeMaintenanceLoop` 单线程调度池的 `observeRuns`/`recoverRuns`）
- Modify: `backend/src/main/java/com/manao/poc4/team/TeamService.java`、`TeamController.java`（增加 `POST /api/v1/teams/{teamId}/disband` 返回 `202 Accepted` 与进度查询；Step 0 事务提交后立即执行进程内 WS【`4403`】/SSE/Chat 断流并异步投递 `TeamCleanupReconciler`；`removeMember`/`leaveTeam` 进入 `REMOVING` 时同理立即断流）
- Modify: `backend/src/main/java/com/manao/poc4/project/ProjectProvisioningService.java`（轮询循环增加团队/成员活性围栏，条件 `markProjectReady` 返回 `false` 时中止并释放资源；`ensureWorkspaceAvailable` 校验 `TeamActivityGuard` 防止解散/移出中重建 Pod）
- Modify: `backend/src/main/java/com/manao/poc4/recovery/ProjectRecoveryService.java`（适配 `markProjectReady` 返回 `boolean`，返回 `false` 时不标 `READY` 并清理资源）
- Modify: `backend/src/main/java/com/manao/poc4/workspace/WorkspaceStore.java`、`WorkspaceJdbcStore.java`（`beginPendingOperation` 校验 `TeamActivityGuard` 阻断文件写与 `PythonDependencyService`；`markProjectReady` 改为条件更新返回 `boolean`；新增 `deleteProjectForTeamCleanup(String teamId, String projectId)`——**必须复用 `deleteProject` 完整显式子表删除清单：`terminal_audit`、`terminal_session`、`log_ticket`、`run_log_chunk`、`run`、`workspace_operation`（V1 外键为 `RESTRICT` 非级联，必须显式删除）、`agent_tool_call`、`agent_task`、`project_storage_binding`，再删 `project`**；新增 `failPendingOperationsForTeamCleanup(String projectId)`）
- Modify: `backend/src/main/java/com/manao/poc4/project/ProjectDeletionRepository.java`（新增 `beginForTeamCleanup(String teamId, String projectId)` 与 `runIdsForTeamCleanup(String teamId, String projectId)`）
- Modify: `backend/src/main/java/com/manao/poc4/run/RunService.java`（新增 `stopForTeamCleanup(String projectId, String runId)`；`start` 与 `startForAgent` 经 `insertRun` 校验 `TeamActivityGuard`）
- Modify: `backend/src/main/java/com/manao/poc4/run/RunObservationService.java`、`RunRecoveryService.java`、`RunStateReducer.java`（`RunStateReducer` 新增 `isStopIntent`、`resolveStopTerminationReason`【`"TEAM_DISBANDED"` 返回 `"TEAM_DISBANDED"`，其余含 `"USER_STOPPED"`/`null` 回退 `"USER_STOPPED"`】、`reduce(RunState, Event, String stopIntent)`【覆盖 `TRANSITIONS` `:39,46` 的 `STOP_CONFIRMED`，保留两参委托兼容】与 `settleOutcome(..., String stopIntent, ...)`【保留五参委托兼容；`STATE_EXITED` 保持仅当 `"USER_STOPPED".equals(receipt.reason())` 时按 `resolveStopTerminationReason(stopIntent)` 结算为 `CANCELLED`、否则维持 `FAILED/APPLICATION_EXITED` 以不改变个人项目异常退出语义；`facts==null`/`STATE_CLAIMED`/`STATE_READY`/无 receipt 终止分支在 `stopRequested` 时输出 `resolveStopTerminationReason(stopIntent)`】；`RunObservationService` `:87-90,150,162-164,170,204` 与 `RunRecoveryService` `:132,136,149-150` 全部改用 `isStopIntent` 与 `resolveStopTerminationReason(run.terminationIntent())`，消除 `MISSING` 直接结算分支硬编码 `"USER_STOPPED"`）
- Modify: `backend/src/main/java/com/manao/poc4/terminal/TerminalSessionService.java`、`TerminalWebSocketHandler.java`（`reserve` 校验 `TeamActivityGuard`；解散/移出即时断链）
- Modify: `backend/src/main/java/com/manao/poc4/share/JdbcRunShareStore.java`、`RunShareService.java`（新增按 `ix_run_share_source_project` 索引执行的 `revokeAndPurgeByProjects(Collection<String> projectIds)`；`publish` 持 `project` 锁内用非加锁 `TeamActivityGuard` 校验团队与成员双 `ACTIVE` 态）
- Modify: `backend/src/main/java/com/manao/poc4/ai/AgentTaskStore.java`、`AgentConversationStore.java`、`AgentLiveOutput.java`（`createTask` 与 `beginCompaction` 校验 `TeamActivityGuard`；新增 `AgentLiveOutput.detachProject(String projectId)` 与中止 `compact_state='RUNNING'` 方法）
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioService.java`、`StudioStore.java`、`StudioController.java`（`StudioStore.requireProject/start` 校验 `TeamActivityGuard`；`StudioService.cancelProjectChats(String projectId)`；`StudioController` 增加按 `projectId` 索引的 SSE 注册表、`closeProjectStreams(String projectId)` 并在 250ms 推送循环中复核团队活性）
- Modify: `backend/src/main/java/com/manao/poc4/config/RuntimeMaintenanceLoop.java`（构造函数新增第 9 参 `ObjectProvider<TeamCleanupReconciler>` 与 `@Scheduled(fixedDelay = 10000)` 定时触发轻量扫描与卸载派发）
- Test: `backend/src/test/java/com/manao/poc4/team/TeamDisbandmentSagaTest.java`
- Modify/Test: `backend/src/test/java/com/manao/poc4/config/RuntimeMaintenanceLoopTest.java`（**必须同步适配 `:27-32` 与 `:90-97` 两处 8 参 `new RuntimeMaintenanceLoop(...)` 构造调用为 9 参**并补充 `TeamCleanupReconciler` 调度异常隔离用例）、`backend/src/test/java/com/manao/poc4/workspace/WorkspaceControllerTest.java`（适配 `FakeStore.markProjectReady` 返回 `boolean`）、`backend/src/test/java/com/manao/poc4/run/RunStateReducerTest.java`（保持既有 `:37-39,46-56,93-108` 断言全绿，新增 `reduce(..., STOP_CONFIRMED, "TEAM_DISBANDED")` 与 `settleOutcome` `"TEAM_DISBANDED"` 用例）、`backend/src/test/java/com/manao/poc4/run/RunObservationServiceTest.java`（保持既有 `:296,453` 断言全绿，新增 `terminationIntent="TEAM_DISBANDED"` 的 `STOPPING`/`RECOVERING` 在 `MISSING` 与 `FOUND(EXITED)` 下均结算为 `CANCELLED/TEAM_DISBANDED` 用例）、`backend/src/test/java/com/manao/poc4/run/RunRecoveryServiceTest.java`（保持既有 `:276` 断言全绿，新增 `terminationIntent="TEAM_DISBANDED"` 在 `MISSING` 与 `FOUND(EXITED)` 下均结算为 `CANCELLED/TEAM_DISBANDED` 用例）

**Interfaces**

```java
// TeamActivityGuard（按两类入口执行非加锁 READ COMMITTED 复核）
boolean isProjectTeamActive(String projectId); // team_id IS NULL OR (team.state='ACTIVE' AND team_member.state='ACTIVE')
void requireProjectTeamActive(String projectId); // 不满足抛 409 PROJECT_LOCKED

// RunStateReducer 新增停机意图归约与向后兼容重载
static boolean isStopIntent(String terminationIntent); // "USER_STOPPED" || "TEAM_DISBANDED"
static String resolveStopTerminationReason(String terminationIntent); // "TEAM_DISBANDED" -> "TEAM_DISBANDED", 其余/null -> "USER_STOPPED"
static Optional<Outcome> reduce(RunState state, Event event, String stopIntent); // 原 2 参委托 stopIntent=null
static Optional<Outcome> settleOutcome(boolean serviceRun, boolean stopRequested, String stopIntent,
    boolean readyRecorded, JobCoordinator.JobFacts facts, RunExecutionReceipt receipt); // 原 5 参委托 stopIntent=stopRequested?"USER_STOPPED":null

// TeamService
DisbandProgress disbandTeam(String captainId, String teamId, DisbandTeamRequest request); // 校验 confirmName，202 幂等，提交后即时断流（WS 4403）

// TeamCleanupReconciler
void triggerAsync(String teamId);
void reconcileAll(); // 调度线程轻量扫描 -> 卸载 Phase B 至独立 executor `team-cleanup`（带 inFlight 去重），不阻塞维护心跳
```

- [ ] **6.1 先写解散复杂并发、重启停机意图、4403 断链与 `workspace_operation` 归零失败测试。** 在 disposable schema + Mock K8s Gateway 中构造包含以下全部要素的团队：队员的 `CREATING` 项目、运行中的 Web `SERVICE` Run（含已落模板的 `COMMITTED` `workspace_operation` 行）、活跃 `AgentTask`、活跃 Studio `CHAT` 流与 `StudioController` SSE 流、`PENDING workspace_operation`、已公开发布的 `run_share`、多份团队资料、待处理邀请、**队长本人创建的团队项目**，以及成员的**个人项目**。验证：
  1. `disbandTeam` 需精确 `confirmName`，提交后瞬间置 `DISBANDING`、撤回 `PENDING` 邀请、**立即以 `4403` 关闭活跃日志 WS 并断开终端 WS 与 Studio SSE 流**，且在 `project` 尚未进入 `DELETING` 时所有写入口与 `LogTicketService.issue`（返回 `404`）对 `DISBANDING` 与 `REMOVING` 均立即拒绝；
  2. 资料与 `run_share` 立即清除/撤销（公开读取返回 `410 RUN_SHARE_REVOKED` 且 `log_text IS NULL`）；
  3. 并发中的 `ProjectProvisioningService` 与 `ProjectRecoveryService` 均无法把 `CREATING` 项目复活为 `READY`；
  4. 验证 `RunStateReducer.reduce(STOPPING/RECOVERING, STOP_CONFIRMED, "TEAM_DISBANDED")` 与 `RunStateReducer.settleOutcome`（含 `EXITED(reason="USER_STOPPED")`/stale `READY`/`facts==null`）结算为 `CANCELLED/TEAM_DISBANDED`（修正终止原因标签；且 `EXITED` 非 `"USER_STOPPED"` 原因即使 `stopRequested=true` 仍保持既有 `FAILED/APPLICATION_EXITED` 语义、既有 `USER_STOPPED`/`null` 用例保持原样结算 `"USER_STOPPED"`）；在 `RunObservationServiceTest` 与 `RunRecoveryServiceTest` 覆盖 `STOPPING`/`RECOVERING` 持有 `terminationIntent="TEAM_DISBANDED"` 在 `ObservationKind.MISSING` 与 `FOUND(EXITED/USER_STOPPED)` 下均结算为 `CANCELLED/TEAM_DISBANDED`，且模拟停机中后端重启绝不复活为 `RUNNING`；
  5. 验证 `reconcileAll()` 调度线程不被耗时 K8s 清理阻塞（Phase B 卸载至 `team-cleanup` 执行器且同团并发去重）；注入单个项目的 `deleteProjectResources` 抛出 `503 PROJECT_CLEANUP_INCOMPLETE` 时，其余项目继续清理完成，`team` 保持 `DISBANDING` 不提前删库；
  6. 解除故障再次执行清理后，全部团队项目（含队长自建项目）、**`workspace_operation`（含模板 `COMMITTED` 行与失败 `PENDING` 行均归零）**、`team_material`/`team_material_blob`、`team_task`、`team_invitation`、`team_member`、`team` 全部归零，调用 `deleteProjectResources` 仅传入团队项目 ID（零次触及个人项目或非项目资源），成员个人项目毫发无损；
  7. 单独测试成员移出/退出 `REMOVING` 同样立即 `4403` 断流、阻断其写/签票/分享/对话、完整清理其本团项目及 `workspace_operation` 并移除 `team_member` 行。

```powershell
mvn -f backend/pom.xml -Dtest=TeamDisbandmentSagaTest,RunStateReducerTest,RunObservationServiceTest,RunRecoveryServiceTest,RuntimeMaintenanceLoopTest test
```

- [ ] **6.2 实现 `TeamActivityGuard`、`TeamCleanupReconciler`（含 `team-cleanup` 独立执行器）与各子系统围栏/4403 断流/显式子表清理/`TEAM_DISBANDED` 全分支结算适配，并接入 `RuntimeMaintenanceLoop`（同步将 `RuntimeMaintenanceLoopTest.java:27-32` 与 `:90-97` 两处 8 参构造适配为 9 参）。** 确保删除 `project` 行前先显式删完 `workspace_operation` 等 9 张非级联子表并再次执行幂等 `revokeAndPurgeByProjects`，绝不绕过 `KubernetesGateway.deleteProjectResources` 校验链。
- [ ] **6.3 运行解散、清理、运行状态机与恢复、分享、维护循环与项目删除全量回归测试。**

```powershell
mvn -f backend/pom.xml -Dtest=TeamDisbandmentSagaTest,RuntimeMaintenanceLoopTest,RunStateReducerTest,RunObservationServiceTest,RunRecoveryServiceTest,ProjectRecoveryServiceTest,ProjectCleanupServiceTest,ProjectProvisioningServiceTest,RunShareLifecycleTest,WorkspaceJdbcStoreTest,WorkspaceControllerTest,StudioSseHttpTest test
git diff --check
```

- [ ] **6.4 独立提交本任务。** 提交 `feat: add durable async team disbandment and member cleanup saga`。

---

## Task 7：前端团队核心工作流、导航抽离与队长只读监控页（Req #1–#4、#6–#8）

**Files**

- Modify: `frontend/src/contracts/api.ts`（编译期 `ApiErrorCode` 联合类型）、`frontend/src/api/httpClient.ts`（运行时 `API_ERROR_CODES` 白名单，同步注册全部 23 个新增固定错误码）
- Modify: `frontend/src/contracts/run.ts`、`frontend/src/contracts/run.test.ts`（在 `RunTerminationReason`、`TERMINAL_REASONS.CANCELLED`、`parseTerminationReason` 中登记 `'TEAM_DISBANDED'` 并补充文案与单测，避免前端拒绝团队解散终止的 Run 响应）
- Create: `frontend/src/contracts/team.ts`、`frontend/src/contracts/team.test.ts`
- Modify: `frontend/src/contracts/project.ts`、`frontend/src/api/projectApi.ts`（增加 `ProjectScope = 'personal' | 'team' | 'all'`、`ProjectListResponse.personalCount?: number` 与可选 `teamContext`）
- Create: `frontend/src/api/teamApi.ts`、`frontend/src/api/teamApi.test.ts`
- Create: `frontend/src/features/teams/teamQueries.ts`
- Create: `frontend/src/components/shell/AppChrome.tsx`（从 `ProjectsPage.tsx` 抽离，新增 `我的项目` / `我的团队` 导航与待处理邀请徽标）
- Create: `frontend/src/features/teams/TeamsPage.tsx`（我的团队列表、待处理邀请接受/拒绝、创建团队弹窗）
- Create: `frontend/src/features/teams/TeamDetailPage.tsx`（成员列表/邀请/移出/退出、团队资料上传/下载/删除、任务列表与发布、解散团队二次输入团名确认与 `DISBANDING` 进度条）
- Create: `frontend/src/features/teams/TeamTaskDetailPage.tsx`（任务要求、锁定模板徽章、关联资料、复用 `CreateProjectForm` 创建我的团队项目、队长专属成员运行情况看板）
- Create: `frontend/src/features/teams/TeamMemberProjectStatusPage.tsx`（队长独立只读运行监控页：状态/依赖/端点/Run 历史/Run 详情 + 复用 `RunLogTransport` 注入队长 `createTeamProjectLogTicket`）
- Modify: `frontend/src/features/projects/ProjectsPage.tsx`、`ProjectOverview.tsx`、`ProjectCard.tsx`、`CreateProjectForm.tsx`、`projectQueries.ts`（复用共享 `AppChrome`；项目列表作用域切换；`ProjectsPage` 的 `atLimit` 改为按 `query.data.personalCount ?? items.length >= limit` 计算，避免切到 `scope=team/all` 误锁新建个人项目；`CreateProjectForm` 增加 `lockedTemplateId` 与 `teamTaskContext`）
- Modify: `frontend/src/app/AppRouter.tsx`、`frontend/src/app/appRuntime.ts`（新增 `/teams*` 保护路由；在 `clearSessionState` 注册团队预览资源清理钩子）
- Modify: `frontend/src/mocks/handlers.ts`（补充 MSW mock 便于本地开发与单测）
- Test: `frontend/src/features/teams/TeamsPage.test.tsx`、`TeamDetailPage.test.tsx`、`TeamTaskDetailPage.test.tsx`、`TeamMemberProjectStatusPage.test.tsx`、`frontend/src/features/projects/CreateProjectForm.test.tsx`

**Interfaces**

```typescript
// CreateProjectForm 新增可选 props（向后兼容所有既有调用）
export type TeamTaskCreateContext = {
  teamId: string;
  taskId: string;
  taskTitle: string;
};
// CreateProjectFormProps += { lockedTemplateId?: RuntimeTemplateId; teamTaskContext?: TeamTaskCreateContext; onCreated?: (project: ProjectSummary) => void }

// teamApi.ts 核心函数
listTeams(): Promise<TeamSummary[]>
createTeam(req: CreateTeamRequest): Promise<TeamSummary>
getTeam(teamId: string): Promise<TeamDetail>
disbandTeam(teamId: string, confirmName: string): Promise<DisbandProgress>
inviteTeamMember(teamId: string, identifier: string): Promise<TeamInvitationView>
listMyPendingInvitations(): Promise<TeamInvitationView[]>
acceptTeamInvitation(invitationId: string): Promise<TeamSummary>
declineTeamInvitation(invitationId: string): Promise<void>
removeTeamMember(teamId: string, userId: string): Promise<void>
leaveTeam(teamId: string): Promise<void>
createTeamTask(teamId: string, req: CreateTeamTaskRequest): Promise<TeamTaskView>
createTeamTaskProject(teamId: string, taskId: string, req: CreateProjectRequest): Promise<ProjectSummary>
uploadTeamMaterial(teamId: string, file: File, teamTaskId?: string): Promise<TeamMaterialView>
downloadTeamMaterial(teamId: string, materialId: string, fallbackName: string): Promise<void>
getTeamTaskBoard(teamId: string, taskId: string): Promise<TaskMemberBoardItem[]>
getCaptainMemberProject(teamId: string, taskId: string, projectId: string): Promise<TeamMemberProjectView>
listCaptainMemberRuns(teamId: string, taskId: string, projectId: string, cursor?: string): Promise<RunListResponse>
createTeamProjectLogTicket(teamId: string, taskId: string, projectId: string, runId: RunId, signal?: AbortSignal): Promise<LogTicketResponse>
```

- [ ] **7.1 先写契约、API、模板锁定与只读监控页失败测试。** 验证：所有新增错误码被 `HttpClient` 正确解析而非吞为 `null`；`contracts/run.ts` 合法解析 `state='CANCELLED', terminationReason='TEAM_DISBANDED'`（而非法终止原因仍拒绝）；`CreateProjectForm` 传入 `lockedTemplateId` 后禁用模板选择并提交至 `/api/v1/teams/{teamId}/tasks/{taskId}/projects`，且允许 Web 模板填写 `publicPorts`；队长与队员在 `TeamTaskDetailPage` 均可创建团队项目；`TeamMemberProjectStatusPage` 不渲染任何编辑/运行启停/终端/分享/AI 按钮，且日志流调用队长 `createTeamProjectLogTicket`；登出/切号通过 `authSession.onBeforeClear` 清空团队查询缓存与活跃 WS；`TeamDetailPage` 解散弹窗未输入正确团名时禁用确认按钮。

```powershell
pnpm --dir frontend exec vitest run src/contracts/team.test.ts src/contracts/run.test.ts src/api/teamApi.test.ts src/features/teams src/features/projects/CreateProjectForm.test.tsx
```

- [ ] **7.2 实现共享 `AppChrome`、全部团队页面、只读监控页与 `ProjectsPage`/`CreateProjectForm`/`contracts/run.ts` 扩展。** 资料上传使用 `FormData`（走 `httpClient.request` 既有 `FormData` 分支）；资料下载复用 `downloadFile.ts` 的 `requestBlob` + `createObjectURL` + `revokeObjectURL` 模式。
- [ ] **7.3 运行前端单测、契约边界检查与生产构建。**

```powershell
pnpm --dir frontend exec vitest run src/contracts/team.test.ts src/contracts/run.test.ts src/api/teamApi.test.ts src/features/teams src/features/projects/CreateProjectForm.test.tsx
pnpm --dir frontend test:boundary
pnpm --dir frontend build
git diff --check
```

- [ ] **7.4 独立提交本任务。** 提交 `feat: add team management UI, template-locked creation and captain read-only monitor`。

---

## Task 8：Phase 1 真实闭环 E2E、容量核对与验收记录

**Files**

- Create: `frontend/playwright.team-management.config.ts`
- Create: `frontend/tests/e2e/team-management.spec.ts`
- Create: `docs/topics/team-management/guide.md`
- Create: `docs/topics/team-management/evidence/acceptance.md`
- Modify: `docs/README.md`（仅在实际实现验收完成后补齐 `guide.md` 与 `acceptance.md` 链接）
- Modify: `docs/what-we-have-done.md`（仅在实际实现及验证完成后登记摘要）

**Interfaces**

E2E 通过环境变量注入 `MANAO_BASE_URL` 及两个独立测试账号（队长账号、队员账号），不写入任何密码或凭据到源码；单个 Chromium 项目，`workers: 1`，`retries: 0`，不影响既有 Stage 6 门禁配置。

- [ ] **8.1 编写双账号真实服务闭环 E2E。** 使用两个隔离浏览器 Context（队长、队员）：
  1. 队长登录创建团队，按队员 `username` 发出邀请；
  2. 队员登录看到顶栏邀请角标，接受邀请成为队员，并确认既有个人项目不受影响；
  3. 队长发布绑定 `python-console`（或指定模板）的团队任务，并经 `multipart/form-data` 上传测试 `.jpg`/`.pdf`/`.docx`/`.xlsx` 资料；
  4. 队员下载资料验证文件完整；在任务页确认模板被锁定并创建团队项目，进入工作台运行一次任务；队长本人亦创建自己的团队项目（Req #7）；
  5. 队长打开任务看板进入队员只读监控页，验证看到项目状态、运行记录与日志输出，且页面无编辑器/写按钮，API 越权探测队员个人项目返回 `404`；
  6. 队长确认输入团名解散团队，轮询至团队消失，确认队员与队长的团队项目、团队资料与任务均已清除，而双方个人项目完好无损。
  7. 在 `finally` 中严格按本测试专属测试账号/团队/项目精准清理残留。

```powershell
mvn -f backend/pom.xml -Dtest=TeamUpgradeMigrationTest,JdbcTeamStoreTest,TeamServiceTest,TeamInvitationServiceTest,TeamTaskAndProjectServiceTest,TeamMaterialServiceTest,TeamMonitoringServiceTest,TeamMonitoringSecurityTest,TeamDisbandmentSagaTest test
pnpm --dir frontend test:boundary
pnpm --dir frontend build
pnpm --dir frontend exec playwright test --config playwright.team-management.config.ts
```

- [ ] **8.2 核对容量与运维基线并填写 `acceptance.md`。** 记录真实测试环境中的 MySQL `max_allowed_packet`、PVC 使用率、源码 SHA、命令输出与每项 `PASS / FAILED / NOT_RUN` 结论；若真实环境未就绪须如实标为 `NOT_RUN`，不得用 Mock 测试替代真实闭环。
- [ ] **8.3 独立提交本任务。** 提交 `test: verify Phase 1 team management end-to-end lifecycle`。

---

## Phase 2：可选增强（Req #5a / #5b）

> Phase 2 在 Phase 1 核心闭环验收通过后按需实施，每项均具备独立可验证契约与最小变更面。

## Task 9：可选 Req #5a — 团队资料站内预览与工作台只读资料抽屉

**Files**

- Modify: `backend/src/main/java/com/manao/poc4/team/TeamMaterialService.java`、`TeamMaterialController.java`（新增 `GET /api/v1/teams/{teamId}/materials/{materialId}/preview`，读取上传时生成的 `preview_json`）
- Create: `frontend/src/features/teams/TeamMaterialPreviewDialog.tsx`（`.jpg` 缩放图、`.pdf` Blob `<iframe>` + 新窗打开兜底、`.docx` 段落/表格只读视图、`.xlsx` 多 Sheet Tab + 只读表格 + 截断提示；严禁 `dangerouslySetInnerHTML`）
- Create: `frontend/src/features/teams/TeamWorkspaceDrawer.tsx`（工作台侧边/顶栏只读“任务要求与团队资料”抽屉）
- Modify: `frontend/src/features/teams/TeamDetailPage.tsx`、`TeamTaskDetailPage.tsx`（资料行增加“预览”按钮）
- Modify: `frontend/src/components/shell/WorkbenchShell.tsx`（仅在 `project.teamContext` 存在时展示只读任务/资料抽屉入口）
- Modify: `frontend/src/app/appRuntime.ts`（确保登出/401 时吊销所有活跃预览 ObjectURL）
- Test: `backend/src/test/java/com/manao/poc4/team/TeamMaterialPreviewTest.java`
- Test: `frontend/src/features/teams/TeamMaterialPreviewDialog.test.tsx`

**Interfaces**

```typescript
export type TeamMaterialStructuredPreview =
  | { kind: 'DOCX'; blocks: Array<{ type: 'paragraph'; text: string } | { type: 'table'; rows: string[][] }>; truncated: boolean }
  | { kind: 'XLSX'; sheets: Array<{ name: string; rows: string[][]; truncated: boolean }>; truncated: boolean };
```

- [ ] **9.1 先写后端预览接口与前端四格式渲染失败测试。** 验证 `.docx`/`.xlsx` 返回结构化 JSON 与 `Cache-Control: no-store`、`.jpg`/`.pdf` 调 `/preview` 返回 `422 TEAM_MATERIAL_PREVIEW_UNSUPPORTED`；前端验证 4 格式均按安全只读方式渲染（无 `dangerouslySetInnerHTML`）、关闭弹窗或触发 `authSession.clear` 时调用 `URL.revokeObjectURL()`、个人项目在 `WorkbenchShell` 中不显示团队资料抽屉。

```powershell
mvn -f backend/pom.xml -Dtest=TeamMaterialPreviewTest test
pnpm --dir frontend exec vitest run src/features/teams/TeamMaterialPreviewDialog.test.tsx
```

- [ ] **9.2 实现后端 `/preview` 端点、前端 `TeamMaterialPreviewDialog` 与 `TeamWorkspaceDrawer`。**
- [ ] **9.3 运行前后端回归、边界检查与浏览器验证并提交。** 真实浏览器下核验 Nginx 代理响应头不阻断 PDF `blob:` iframe，并确认“新窗口打开”兜底可用。

```powershell
mvn -f backend/pom.xml -Dtest=TeamMaterialPreviewTest,TeamMaterialHttpContractTest test
pnpm --dir frontend exec vitest run src/features/teams src/components/shell/WorkbenchShell.test.tsx
pnpm --dir frontend test:boundary
pnpm --dir frontend build
git diff --check
```

- [ ] **9.4 独立提交本任务。** 提交 `feat: add in-app team material preview and workbench drawer`。

---

## Task 10：可选 Req #5b — Studio Agent 挂载团队资料与 `read_attachment` 分页工具

**Files**

- Create: `backend/src/main/resources/db/migration/V24__team_material_studio_attachments.sql`
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioAttachments.java`（扩展支持 `.xlsx` 解析；新增 `importFromTeamMaterial(String owner, String projectId, String materialId)` 受控导入并写 `source_team_material_id`；新增分页读取 `readExtractedText(String owner, String projectId, String attachmentId, int offset, int limit)`）
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioController.java`（新增 `POST /api/v1/projects/{project}/assistant/attachments/from-team-material`）
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioReadTools.java`、`StudioOpenAi.java`（在 `CHAT` 模式注册 `read_attachment` 只读工具与 OpenAI function schema）
- Modify: `backend/src/main/java/com/manao/poc4/ai/studio/StudioService.java`（`TASK` 模式 `context()` 输出紧凑附件清单含 `attachmentId` 与总字符数，引导 Agent 使用 `read_attachment` 读取完整内容）
- Modify: `backend/src/main/java/com/manao/poc4/ai/AgentProjectTools.java`（将 `read_attachment` 加入 `KNOWN_TOOLS` 只读非副作用分支，通过 `StudioAttachments.readExtractedText` 按 `(owner_id, project_id)` 鉴权分页读取，严格遵守 192 KiB 结果上限）
- Modify: `backend/src/main/java/com/manao/poc4/ai/AgentProjectEnvironment.java`、`AgentProjectEnvironmentService.java`（保留 `schemaVersion = 1` 完整只读兼容以保护历史 `agent_task.environment_json` 行与既有 `StudioUpgradeMigrationTest`；新建任务升级输出 `schemaVersion = 2`，在 `tools` 列表的 `read_image` 后追加 `"read_attachment"` 并计算确定性 `environment_sha256`）
- Modify: `pi-worker/src/project-environment.ts`、`pi-worker/src/project-tools.ts`（支持校验 `schemaVersion = 1` 与 `2`，注册 `read_attachment` `ToolDefinition` 并在 `environment.tools` 包含时暴露，透传至后端 `/internal/ai/tasks/{taskId}/calls/{toolCallId}`，保持无 PVC 合同）
- Create: `fixtures/agent-project-environment/python-fastapi-web-v2.json`（保留现有 v1 夹具不变，新增 v2 夹具覆盖含 `read_attachment` 的确定性摘要）
- Modify: `frontend/src/features/ai/studio/api.ts`、`StudioConversationPanel.tsx`（团队项目在附件按钮旁新增“从团队资料添加”选择器；本地文件 `accept` 补充 `.xlsx`）
- Test: `backend/src/test/java/com/manao/poc4/ai/studio/StudioTeamMaterialAttachmentTest.java`
- Modify/Test: `backend/src/test/java/com/manao/poc4/ai/AgentProjectEnvironmentTest.java`、`pi-worker/test/project-environment.test.ts`、`pi-worker/test/project-tools.test.ts`（验证 v1 历史环境继续通过校验、v2 环境携带 `read_attachment` 且 `pi-worker` 正确暴露并校验参数）
- Test: `frontend/src/features/ai/studio/StudioTeamMaterialPicker.test.tsx`

**Interfaces**

```java
// StudioController
@PostMapping("/projects/{project}/assistant/attachments/from-team-material")
public Attachment importTeamMaterial(Authentication auth, @PathVariable String project,
    @RequestBody ImportTeamMaterialInput input); // { materialId }

// read_attachment 工具返回 JSON（CHAT 与 TASK 统一契约）
// Args: { attachmentId: string, offset?: int (>=0, default 0), limit?: int (1..16000, default 8000) }
// Result: { attachmentId, name, mediaType, totalChars, offset, limit, content, hasMore, truncated }
// Error: 缺失或越权（非当前 owner/project 附件）统一返回 404 ENTRY_NOT_FOUND（工具层 data.error = "ENTRY_NOT_FOUND"）
```

- [ ] **10.1 先写导入隔离、`.xlsx` 解析、`AgentProjectEnvironment` v1/v2 兼容与 `read_attachment` 分页失败测试。** 验证：个人项目导入团队资料返回 `404`；跨团队资料导入返回 `404`；团队 `DISBANDING` 或成员 `REMOVING` 期间导入返回 `409`；合法同团资料零二次解析导入 `assistant_attachment` 且受个人 128 MiB 配额保护；直接上传与导入 `.xlsx` 均能提取表格文本；历史 `schemaVersion = 1` 的 `environment_json` 行与既有 `StudioUpgradeMigrationTest` 继续通过；新任务生成 `schemaVersion = 2`（含 `read_attachment`），超 1,800 字符的 `.pdf`/`.docx`/`.xlsx` 在 `TASK` 模式下经 `read_attachment(id, 0, 8000)` + `read_attachment(id, 8000, 8000)` 分页读完且不触发 64 KiB 启动载荷/2 MiB 历史条目超限，缺失或越权 `attachmentId` 统一返回 `ENTRY_NOT_FOUND`；`.jpg` 团队资料导入后复用既有 `CHAT` `image_url` 与 `TASK` `workerImages` 视觉链路；`pi-worker` 工具注册与参数校验通过；前端仅在团队项目展示“从团队资料添加”按钮。

```powershell
mvn -f backend/pom.xml -Dtest=StudioTeamMaterialAttachmentTest,AgentProjectEnvironmentTest test
pnpm --dir pi-worker test
pnpm --dir frontend exec vitest run src/features/ai/studio/StudioTeamMaterialPicker.test.tsx
```

- [ ] **10.2 实现 V24 迁移、后端受控导入、`AgentProjectEnvironment` v1/v2 与 `read_attachment`、`pi-worker` 环境与工具定义及 Studio 前端选择器。**
- [ ] **10.3 运行跨三端（Backend + `pi-worker` + Frontend）全量针对性回归并提交。**

```powershell
mvn -f backend/pom.xml -Dtest=StudioTeamMaterialAttachmentTest,StudioCoreTest,StudioReadToolsTest,StudioSseHttpTest,AgentProjectToolsTest,AgentProjectEnvironmentTest,StudioUpgradeMigrationTest,TeamUpgradeMigrationTest test
pnpm --dir pi-worker test
pnpm --dir pi-worker build
pnpm --dir frontend exec vitest run src/features/ai/studio
pnpm --dir frontend test:boundary
pnpm --dir frontend build
git diff --check
```

- [ ] **10.4 独立提交本任务。** 提交 `feat: allow Studio assistant to attach and paginate team materials`。

---

## 本次计划交付的自检

- Issue #16 全部 8 条需求均已显式映射到 Phase 1（Task 1–8）与可选 Phase 2（Task 9–10），无遗漏或暗渡陈仓。
- 既有个人项目隔离（8 项目配额、`GET /api/v1/projects` 默认行为、重名作用域与错误码修复、`/api/v1/projects/**` 100% owner 校验）在 Task 1 / Task 3 / Task 5 中被结构性保护。
- 解散团队的跨用户/多项目/活跃态/K8s PVC/`run_share`/Studio 流清理缺口全部收敛至 Task 6 的可重入异步 Saga。
- 既有 `StudioUpgradeMigrationTest` 与 `RunShareUpgradeMigrationTest` 对 `project` 表 `SELECT *` 的迁移假设已在 Task 1 提前显式处理。
- 当前处于设计与规划阶段，全部实现与测试均为 `NOT_RUN`；上线发布顺序遵循“增量迁移（V23 / 可选 V24）→ 后端（及 Phase 2b `pi-worker`）→ 前端”，回滚不删表。
