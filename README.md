# Manao

Manao 是浏览器内的云端编程工作台：把编辑、运行、反馈和继续修改连接为一个项目内的开发过程，支持 Java、Python、Node.js 三类运行时在受控工作区中执行，并提供 AI 协作开发能力。

## 仓库结构

| 目录 | 说明 |
| --- | --- |
| [`backend/`](backend/) | Spring Boot 后端（Maven 工程 `manao-poc4-backend`），无独立 README |
| [`frontend/`](frontend/) | 工作台浏览器前端，见 [Frontend README](frontend/README.md) |
| [`pi-worker/`](pi-worker/) | AI worker（Node / TypeScript），见 [pi-worker README](pi-worker/README.md) |
| [`workspace-agent/`](workspace-agent/) | 工作区代理（Spring Boot Maven 工程，含 Dockerfile），无独立 README |
| [`maven-runner/`](maven-runner/) | Java（Maven）运行镜像，见 [maven-runner README](maven-runner/README.md) |
| [`python-runner/`](python-runner/) | Python 运行镜像，见 [python-runner README](python-runner/README.md) |
| [`node-runner/`](node-runner/) | Node.js 运行镜像（`Dockerfile`、`runner.mjs`、`manao-node`），无独立 README |
| [`deploy/`](deploy/) | 部署清单与发布手册，按主题分子目录（如 `6b`、`ai-context`、`multi-account`） |
| [`fixtures/`](fixtures/) | 测试夹具（目前为 `agent-project-environment/` 下的 JSON） |
| [`docs/`](docs/) | 全部文档：产品、设计、计划、验收证据与归档 |

后端 Java 包名（`com.manao.poc4`）与 artifact 名（`manao-poc4-backend`）沿用历史标识，不随目录调整而改动。

## 文档入口

- [文档导航](docs/README.md)：按问题查产品、进度、设计、证据和部署入口。
- [项目进度](docs/what-we-have-done.md)：当前交付结论与待定事项。
- [协作与验证指南](docs/development-guide.md)：按操作场景查阅的长期工作约定。
- [项目目标](docs/project-goal.md)：产品范围与已交付切片。
- [领域术语](CONTEXT.md)：产品概念定义。
- [Agent 协作约定](AGENTS.md)：在本仓库中工作的通用规则。
