# C 判题联调交接

本文件只记录 C 的判题 worker、go-judge 与队列接入。B 的模型、迁移、题目、接口及共享部署文档以 `docs/BACKEND_HANDOFF.md`、`docs/API.md` 为准；C 不改 B 的业务文件。

## 当前接入点

- B 的 `0002`、`0003` 迁移已在本地 Compose PostgreSQL 中应用；API 与 `judge-worker` 使用同一数据库和 Redis broker。
- 正式提交：`POST /api/v1/submissions/` → `school.tasks.judge_submission` → `school.judging.grade_submission` → PostgreSQL 结果。
- 独立运行：`POST /api/v1/runs/` → 同一个 `judge` 队列的 `school.tasks.run_code` → go-judge；不写正式历史或成绩。
- C 的适配器对 Accepted 缺失 stdout、未知状态及非法资源数据返回服务失败；正式提交还要求有效 exitStatus。整份正式提交有 120 秒时长边界，每次沙箱 HTTP 请求受剩余总时长约束，避免在 Celery 160 秒软超时前无界执行。
- 默认 Compose 不启动 `ai-worker`；若未来启用 AI，需显式 `--profile ai`。B 的共享部署文档如需同步，由 B 更新。

## 本地启动与复验

在仓库根目录按 `README.md` 初始化本机 `.env`，然后运行 `docker compose up --build -d`。开发库执行一次 `seed_demo` 后，打开 <http://127.0.0.1:8080/school/>，使用本机 `.env` 中的 `DEMO_PASSWORD` 登录演示学生账号。正式提交 A+B 正确程序应为 `succeeded + AC`，提交错误程序应为 `succeeded + WA`；自定义运行应返回 stdout，且没有正式 verdict。API、worker 和 PostgreSQL 应使用同一 Compose 数据库；不要把本机 SQLite API 接到此 worker。

`GET /api/health` 只证明 API 存活；未登录时 `judge.ready=false` 是现有接口的登录状态字段，不能代替真实判题探测。复验以 API 收到的提交 UUID、`docker compose logs judge-worker` 中同一 UUID 的领取/完成记录，以及提交查询结果为准。

若容器显示运行，但正常程序返回 `failed`，先查该 UUID 的 worker 日志。2026-11-12 本地 Docker Desktop 曾出现 go-judge `Internal Error`，原因是其 cgroup 下的 `memory.swap.max` 文件消失；执行 `docker compose restart judge` 后，最小沙箱程序和新的 API AC/WA/独立运行均恢复。此步骤只处理该类本地 cgroup 故障，不能把其他 `failed` 一律当作可重启解决，也不能把之前失败的提交改写为 AC。

## B 提供受限题包后

1. 在同一代码提交与数据库上应用 B 的迁移；受限题包按 B 的交接方式提供给 API/worker，不能放入 Git、镜像或前端静态资源。
2. 先运行 B 的 `verify_mvp_problems --pack ...`，逐题核对参考程序和错解；它直接调用沙箱，**不能代替** API→Celery→数据库的正式验收。
3. 用 B 的测试账号经正式 API 对 10 题分别提交参考程序和错解，按 UUID 对照 API、worker 日志和 PostgreSQL。公开样例与自定义运行另验 `Run` 表、正式提交数和成绩不变。
4. 继续注入 Redis/worker/judge 故障，验证状态可追溯与恢复；在目标 Linux 环境检查文件、网络、进程、时间、内存与输出隔离，并完成 HTTPS 和 PostgreSQL 备份恢复。

本地 `seed_demo` 数据只用于 C 联调，不复制进 B 的试点数据库。当前实测范围见 `docs/JUDGE_VALIDATION_C.md`。
