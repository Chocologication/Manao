# 团队功能 Phase 1 验收记录

Issue #16 分支为 `Chocologication/issue-16`，本地验收日期为 2026-12-09。交付覆盖 Phase 1 Task 1–8，采用已确认的 D-1 至 D-7 决策基线。D-1 的建团数、单团成员数和单团项目数默认上限均为 5，每人每任务限 1 个团队项目。可选 Phase 2 Task 9–10 未启动。当前结论为**本地实现与局部自动化验证 `PASS`**，真实集群发布和用户验收均为 `NOT_RUN`。决策和任务拆分见[团队功能设计](../specs/2026-12-09-team-management-design.md)和[实施计划](../plans/2026-12-09-team-management.md)。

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

M1 和 M2 均使用隔离的本机 MySQL 8.0.43，集成测试使用 UUID disposable schema，运行库 `manao_poc4` 和 `manao_poc4_6b` 均未触碰。M2 的 333 项取自上述四组定向命令各自的最终 Maven 输出。留存的 Surefire XML 报告目录汇总为 356 项、0 失败、0 错误、0 跳过，包含四组定向运行和此前留存报告，有重叠，两数不相加。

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

## 验收矩阵

| 验收项 | 证据范围 | 状态 |
| --- | --- | --- |
| V22 → V23 迁移与旧数据兼容 | 本地 disposable schema 验证加法迁移、既有数据与个人项目范围 | `PASS` |
| 建队、邀请与成员权限（Req #1/#2） | 本地服务及 HTTP 回归覆盖角色、邀请与额度。Mock 双会话覆盖创建、邀请、接受 | `PASS` |
| 任务模板锁定与项目隔离（Req #3/#6/#7） | 本地服务、HTTP 与前端回归覆盖模板锁定、每人每任务一项目及个人和团队范围。Mock 双会话创建各自项目并保留个人项目 | `PASS` |
| 团队资料上传与鉴权下载（Req #4） | 本地服务和 HTTP 测试覆盖格式校验、配额、权限与下载响应。Mock Chromium 验证四种格式合成文件上传与逐字节下载 | `PASS` |
| 队长只读监控（Req #6） | 本地监控、票据及日志 WebSocket 回归覆盖授权与撤权。Mock Chromium 读取成员运行日志，并检查只读页控件 | `PASS` |
| 异步解散（Req #8） | 本地 MySQL 与 Mock Kubernetes Gateway 验证 Saga、副作用停机、断流及清理。Mock Chromium 验证解散、团队资源不可访问和个人项目保留 | `PASS` |
| 前端构建与浏览器边界 | 本地 TypeScript、Vite 及浏览器边界检查 | `PASS` |
| 真实集群部署与云端 V23 运行库迁移 | 本地迁移证据仅覆盖 disposable schema | `NOT_RUN` |
| 真实 Kubernetes NodePort、PVC 和存储类清理实测 | 本地资源清理由 Mock Kubernetes Gateway 覆盖 | `NOT_RUN` |
| 真实后端与前端全栈双账号浏览器 E2E | 已执行的双会话 Chromium 场景使用 Mock API 与 Mock WebSocket | `NOT_RUN` |
| 真实 LLM 调用与团队上下文 AI 联调 | 本地 Studio 相关证据来自回归测试 | `NOT_RUN` |
| `<50ms` 延迟与并发压测 | 定向回归含并发场景，延迟目标和压力负载尚无实测 | `NOT_RUN` |
| 用户人工验收 | 尚无用户人工验收记录 | `NOT_RUN` |
| 可选 Phase 2（Task 9–10 / Req #5） | 资料在线预览与导入 AI Studio 未启动 | `NOT_RUN` |
