# InsightPilot

InsightPilot 是一个面向中小企业销售经营场景的 AI Enterprise Agent Platform。项目以 CRM 数据为底座，把客户风险识别、RAG 证据检索、自然语言问数、Agent 执行、人工审批、任务闭环、通知投递和运行审计串成一套可落地的经营辅助系统。

## 核心能力

- 经营驾驶舱：汇总客户风险、审批、任务、日报和系统健康状态。
- 客户工作台：围绕客户恢复跟进记录、风险摘要和 Agent 对话上下文。
- 统一 Agent 对话：从一个入口路由风险分析、经营问数、执行建议等 Agent 能力。
- 智能问数 NL2SQL：用中文生成只读 SQL，查询 CRM / 风险 / 审批 / 任务数据，并保留审计链路。
- RAG 知识库：接入文档切分、向量检索、重排、引用证据和评测指标。
- 人工审批与销售任务：AI 建议先进入审批，再转为可执行任务。
- 通知中心：记录通知投递状态，支持失败追踪和重试。
- Agent 追踪：展示 Agent Run、Step、RAG Trace、Action Chain、慢操作 TopN 和恢复事件。
- 系统管理：维护角色权限、用户角色、发布门禁、部署就绪、备份恢复和企业硬化信息。

## 技术栈

- 后端：FastAPI、SQLAlchemy、Alembic、Pydantic、MySQL。
- Agent：LangGraph、自研 MCP Gateway、内部工具注册表。
- RAG：Milvus、DashScope Embedding、DeepSeek、双字组重排。
- 异步与调度：Redis、RQ、APScheduler。
- 前端：Next.js、React、TypeScript。

## 本地演示

安装带 Compose v2 的 Docker，在仓库根目录运行以下命令。构建阶段需要访问镜像仓库、PyPI 和 npm。

```sh
docker compose build migrate web
docker compose up -d --wait --wait-timeout 180
docker compose ps -a
```

打开 [登录页](http://127.0.0.1:3000/login)，选择主管席位查看驾驶舱、审批建议和销售任务。切换到系统管理席位，在系统健康页查看任务投递和模型消耗。[后端健康检查](http://127.0.0.1:8088/health) 可单独访问。演示账号仅供本机使用。

`migrate` 执行成功后退出属于正常现象。MySQL 和 Redis 使用独立命名卷。`docker compose down` 停止服务并保留数据。排障时运行 `docker compose logs --tail 100 migrate api dispatcher worker`。

默认演示不开启外部模型、邮件和向量检索。需要测试 Milvus 连通性时，在根目录 `.env` 设置 `DEMO_RAG=true`，再执行 `docker compose --profile rag up -d`。等待 Milvus 就绪并导入知识文档。演示使用确定性向量，仅用于验证流程。

## 原生启动

使用 Python 3.12、MySQL 8.4、Redis 7 和 Node.js 22 或 24。先创建空库 `pilot_demo` 并授予专用账号该库的建表和读写权限。复制 `.env.example` 为根目录 `.env`，填写连接参数和随机 `AUTH_SECRET_KEY`。已有 `backend/.env` 时请核对同名配置。以下命令在已激活的虚拟环境执行。

```sh
cd backend
python -m pip install -r requirements.txt
python -m scripts.bootstrap --demo
python -m uvicorn app.main:app --host 127.0.0.1 --port 8088
```

在 `backend` 下另开两个终端，分别运行 `python worker.py` 和 `python outbox_worker.py`。需要每天自动生成风险和日报时，单独运行一个 `python scheduler_worker.py` 实例。

在 `frontend/.env.local` 设置 `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8088` 和 `NEXT_PUBLIC_DEMO=true`。进入 `frontend` 执行 `npm ci` 和 `npm run build`，再执行 `npm start -- --hostname 127.0.0.1`。

## 数据升级和生产部署

已有数据库先备份，并在副本验证 `python -m scripts.bootstrap`。Alembic 是统一建表和升级入口。历史 `init_schema.sql` 仅供查阅。`--demo` 只适用于指定前缀的独立演示库或测试库，禁止对业务库导入种子数据。

复制 `.env.production.example` 为 `.env.production`，配置外部 MySQL、独立只读账号、Redis、Milvus、模型凭据、调度身份及浏览器可访问的 API 地址。生产模板关闭演示入口，首次部署需自行配置租户和用户。先验证配置再构建，服务默认仅绑定本机，由反向代理提供 HTTPS。

```sh
docker compose --env-file .env.production -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml build migrate web
docker compose --env-file .env.production -f compose.production.yaml up -d --wait
```

详见[工程化与验收](docs/工程化与验收.md)，包含架构图、异常恢复、测试隔离、评测口径和性能复现步骤。
