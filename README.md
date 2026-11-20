# 广州理工 OJ 与 AI 助教开发骨架

供团队继续开发的在线教学项目：保留 PaperLeet 的 React 练习界面与题库，新增 Django/DRF 教学后台、正式提交记录、Redis/Celery 任务、独立判题沙箱和分级 AI 助教接口。

这是第一版开发骨架，不是已经通过全校规模验收的完整多模态平台。原版来源与 MIT 许可见 [上游记录](docs/UPSTREAM.md)，原许可证保留在根目录 `LICENSE`。

## 当前功能

- 学生/教师/管理员登录，session + CSRF，账号与班级访问隔离；学生改密、管理员建号/停用/重置密码。
- 班级创建/加入、作业发布与查询，教师查看自己班级作业的提交。
- 在线题库：难度、标签、输入输出说明、约束、模板、来源、搜索筛选分页、个人已尝试/已通过状态、公开样例与私有测试严格分离、发布前私有测试校验、题面/测试变更自动升版本。
- 独立运行接口：公开样例或自定义输入，复用隔离沙箱，不写正式历史、进度或成绩。
- Python 输入输出题正式提交、代码与测试快照、未完成任务额度、历史筛选、异步状态和隔离判题适配器；未知沙箱状态归服务失败。
- 个人进度聚合、作业成绩（通过题数/题目数×100，两位小数）、待核查标记和防公式注入 CSV。
- `seed_mvp --pack` 从仓库外受限题包读取私有测试与参考程序，提供 10 道完整练习题（每题 2 组公开样例、5 组私有测试）、2 名教师、30 名学生、2 个班级和多题作业；`verify_mvp_problems --pack` 在真实沙箱验证参考解/错解。
- AI 三档提示 API 与独立队列；默认关闭，直接请求返回 503 且不入队，不返回虚构演示答案。
- 当前导出 58 篇论文、78 个原版算法练习及可视化，保留本地学习工具。
- 数据库迁移、示例数据、Compose、项目检查和团队文档。

正式在线判题首版只支持 Python 输入输出题。`seed_demo` 内置 A+B 示例，`seed_mvp --pack` 提供 10 道试点题。PaperLeet 函数式 PyTorch 练习保留为本机学习模式，学校模式不将其学习测试当作正式成绩；团队后续需补可信在线适配器。尚未实现语音、录屏分析、RAG、微调和教学效果研究。

## 新成员从零启动完整判题服务（Windows PowerShell）

需要 Git、已启动的 Docker Desktop（使用 WSL2 Linux 容器），并确保本机的 8080、5432、6379 端口未被占用。以下命令在 PowerShell 执行；Docker 镜像会安装后端和前端依赖，不必在本机安装项目依赖或 Node.js。生成 `.env` 可使用本机 Python 3，也可在没有 Python 时使用一次性容器。

### 1. 拉取 C 分支、生成本机配置并启动

```powershell
git clone --branch feat/judge-c-integration https://gitee.com/zrt-cmd/guangzhouligongxueyuanojxi.git
cd guangzhouligongxueyuanojxi
python scripts/init_env.py
docker compose up --build -d
docker compose ps
```

如果电脑没有 `python` 命令，只需把上面生成 `.env` 的那一行换成下面这条；它运行同一个脚本，把文件写回当前项目目录，容器退出后不会保留 `.env` 副本：

```powershell
docker run --rm -v "${PWD}:/repo" -w /repo python:3.12-slim-bookworm python scripts/init_env.py
```

`init_env.py` 仅在没有 `.env` 时生成本机随机密码和密钥；已有 `.env` 不会被覆盖。`docker compose up` 会启动 PostgreSQL、Redis、API、Celery judge worker、go-judge 和网页，并自动执行数据库迁移。`ai-worker` 默认不启动。网页地址为 <http://127.0.0.1:8080/school/>；`docker compose ps` 中 API、db、redis 应显示 healthy，其余服务应为 Up。

### 2. 首次创建演示题和账号

```powershell
$demoEntry = Get-Content -LiteralPath .env | Where-Object { $_ -like 'DEMO_PASSWORD=*' } | Select-Object -First 1
$env:DEMO_PASSWORD = $demoEntry.Substring('DEMO_PASSWORD='.Length)
docker compose exec -T -e DEMO_PASSWORD api python manage.py seed_demo
Remove-Item Env:DEMO_PASSWORD
```

可用 `student` 登录教学工作台，密码查看**自己电脑** `.env` 中的 `DEMO_PASSWORD`。演示题 A+B 可提交 `print(sum(map(int, input().split())))`，应得到 AC；提交 `print(0)` 应得到 WA。此步骤足以验证一套从页面、API、队列到沙箱和数据库的本地判题链路。

### 3. 导入 B 单独交接的 10 题（需要受限题包）

从 B 取得 `pilot_pack_handover.zip`，解压到**仓库外的受限目录**。不要把 `pilot_pack.json`、私有测试或参考程序提交到 Git 或放进镜像。把下面的 `$packPath` 改为解压后的实际路径：

```powershell
$packPath = 'C:\受限目录\pilot_pack.json'
docker compose cp $packPath judge-worker:/tmp/pilot_pack.json
docker compose exec -T judge-worker python manage.py verify_mvp_problems --pack /tmp/pilot_pack.json
docker compose cp $packPath api:/tmp/pilot_pack.json
$mvpEntry = Get-Content -LiteralPath .env | Where-Object { $_ -like 'MVP_PASSWORD=*' } | Select-Object -First 1
$env:MVP_PASSWORD = $mvpEntry.Substring('MVP_PASSWORD='.Length)
docker compose exec -T -e MVP_PASSWORD api python manage.py seed_mvp --pack /tmp/pilot_pack.json
Remove-Item Env:MVP_PASSWORD
```

验证命令应报告 70 组参考程序运行通过、10 个代表性错解被拒；`seed_mvp` 会创建 10 道题、2 名教师、30 名学生、2 个班级和多题作业。用 `student01` 登录，密码是本机 `.env` 中的 `MVP_PASSWORD`。本机数据库和账号不会随 Git 克隆，换电脑必须重新初始化；重复执行 seed 不重置已有账号密码。公开页面不显示私有测试和参考程序。此命令只验证题包本身，完整验收还要像演示题一样通过页面或正式提交 API 测 AC/WA。

如需把原 PaperLeet 论文练习也导入教学后台，可另运行 `docker compose exec -T api python manage.py import_paperleet --owner teacher`；这不是在线判题启动的必需步骤。

### 4. 日常启动与排查

```powershell
docker compose up -d
docker compose ps
docker compose logs --tail=100 api judge-worker
```

在代码更新后改用 `docker compose up --build -d` 重建。停止服务用 `docker compose down`；不要加 `-v`，否则会删除本地数据库卷。提交显示 `failed` 时按提交 UUID 查 `judge-worker` 日志，不能把 `/api/health` 当作真实判题测试；详细排查见 [C 判题交接](docs/JUDGE_HANDOFF.md)。

模型密钥只放本机 `.env`，按 [部署说明](docs/DEPLOYMENT.md) 配置；默认不启用 AI 助教。

## 仅运行前端和后台（不含真实判题）

适合 Windows 成员先看界面、开发业务、跑测试，不要求 Docker 启动。需要 Python 3.12、Node.js 22/24 和 Git。根目录 PowerShell 执行：

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.lock
npm.cmd --prefix web ci
.\.venv\Scripts\python.exe scripts/init_env.py
.\.venv\Scripts\python.exe scripts/export_catalog.py
.\.venv\Scripts\python.exe backend/manage.py migrate
.\.venv\Scripts\python.exe backend/manage.py seed_demo
.\.venv\Scripts\python.exe backend/manage.py import_paperleet --owner teacher
.\.venv\Scripts\python.exe scripts/dev_school.py
```

如只需预览 10 题页面，可在拿到仓库外受限题包后额外运行 `seed_mvp --pack`；此 SQLite 开发模式仍不能真实判题。打开 <http://127.0.0.1:5173/school/>；管理员后台 <http://127.0.0.1:8000/admin/>。

演示账号为 `admin`、`teacher`、`student`，密码由初始化脚本随机生成，**在自己电脑的 `.env` 查看 `DEMO_PASSWORD`**。初始化不会覆盖现有 `.env`，seed 不重置已有密码。

此模式默认 SQLite，仅供 UI/API 开发。没有 Redis、worker 和 Linux 沙箱时，提交会显示队列/服务失败；不会在本机后台直接执行学生代码。完整判题使用 Compose。不要将 SQLite API 接到使用另一套 PostgreSQL 数据库的 worker。

macOS/Linux 在虚拟环境中使用 `python`、`npm`；虚拟环境解释器为 `.venv/bin/python`。

## 团队代码入口

```text
backend/config/             Django 配置、路由与 Celery 入口
backend/school/             教学模型、权限、接口、任务、判题/AI 适配器
backend/school/tests/       权限、提交快照、队列与判题回归
web/src/school/             教学工作台与带会话/CSRF的 API 客户端
web/src/                   保留的 PaperLeet 学习界面
paperleet/                 原版本地 CLI 和学习工具
problems/ + papers.yaml     论文练习题包和课程编排
deploy/ + compose.yaml      服务镜像、Nginx 与容器编排
scripts/                   初始化、导出、开发启动与检查
docs/                      架构、API、部署、团队协作、上游来源
docs/BACKEND_HANDOFF.md    B 后端交接：交付内容、A/C 接入动作、验证边界
```

先读 [架构](docs/ARCHITECTURE.md)、[接口](docs/API.md)、[团队开发](docs/TEAM_DEVELOPMENT.md)、[部署](docs/DEPLOYMENT.md)。B 后端交接和待接入事项见 [BACKEND_HANDOFF.md](docs/BACKEND_HANDOFF.md)。

本期按 [MVP版本项目分配（软开）](docs/MVP版本项目分配（软开）.md) 开发：先完成题库、做题工作台、真实判题与班级作业，AI 接入延后。任务书中的能力和验收指标为下一阶段目标，当前已验证范围仍见 `docs/VALIDATION.md`。

## 检查与回归

以下是开发者的额外检查，需要先按上面的“仅运行前端和后台”步骤安装本机依赖；启动 Compose 服务不需要执行本命令。

```powershell
.\.venv\Scripts\python.exe scripts/check_project.py
```

检查包含后台测试、迁移漂移、原版前端检查和学校模式构建。接口测试模拟队列和沙箱，真实 PostgreSQL/Redis/go-judge 链路需要另做 Compose E2E。完整服务栈中的判题机不公开主机端口，题包验证应在 `judge-worker` 容器内运行：

```powershell
$packPath = 'C:\受限目录\pilot_pack.json'
docker compose cp $packPath judge-worker:/tmp/pilot_pack.json
docker compose exec -T judge-worker python manage.py verify_mvp_problems --pack /tmp/pilot_pack.json
```

逐题验证参考程序 AC、代表性错解不通过；模拟测试不能替代该验收。题包格式与交接方式见 [BACKEND_HANDOFF.md](docs/BACKEND_HANDOFF.md)。

启动开发服务器、安装 Chrome 后，可执行 `npm.cmd --prefix web run test:e2e` 验证教师和学生流程。该测试会在开发数据库创建回归班级/作业，勿对正式教学库运行。当前已验证范围与未覆盖项目见 [验证记录](docs/VALIDATION.md)。

## 原版个人本机练习

运行原版函数式算法测试需单独安装原版 PyTorch 依赖并切换 offline 前端：

```powershell
.\.venv\Scripts\python.exe -m pip install -e .
# 终端一
.\.venv\Scripts\python.exe -m paperleet.cli serve
# 终端二
$env:VITE_API_MODE = 'offline'
npm.cmd --prefix web run dev
```

访问 <http://127.0.0.1:5173/>。切回学校模式时移除临时环境变量或设为 `school`。原版说明保存在 `docs/upstream/`。

## 交付边界

正式数据、成果署名和知识产权按学校项目约定管理；开源来源与自主贡献分开记录。不要提交 `.env`、学生数据、数据库或模型密钥。上线前需要 HTTPS、独立判题隔离验证、监控备份和真实负载测试。
