# C 判题本地验证记录

日期：2026-11-12。版本：基于 B 分支 `7d15bfb` 的 C 改动。本记录是本地开发栈验证，不能代替目标 Linux 环境的正式验收。

环境：Windows Docker Desktop Linux 引擎 29.6.2，Compose PostgreSQL 17、Redis 7.4、Celery judge worker、go-judge v1.14.0、Python 3.12，本地 HTTP、DEBUG 开启、`seed_demo` 演示题。`docker compose up --build -d` 成功，API/db 健康，judge/worker/redis 运行；默认服务列表没有 `ai-worker`。B 的 `0002`、`0003` 迁移由 `init` 执行。

## 正式提交与独立运行

以下结果来自当前 B+C 代码的本地 HTTP API；正式提交 UUID 在 worker 日志出现领取与完成记录，并在 PostgreSQL 中核对 AC/WA：

| 测试 | UUID | 实际结果 |
| --- | --- | --- |
| 正确程序 | `2bcde3fc-9564-4a78-b882-ae0ca212ce86` | `succeeded + AC` |
| 错误程序 | `11a59298-bdd7-44f6-9e8e-ac53e34cfbc6` | `succeeded + WA` |
| 死循环 | `b74d41f1-ca53-4b02-9cca-a016ab5fcd51` | `succeeded + TLE` |
| 运行异常 | `81a6ada3-e515-429e-9ef7-288f8dce7aa1` | `succeeded + RE` |
| 超内存 | `ac3f5c9c-2c5e-4ca3-ac2f-2b04d2be4957` | `succeeded + MLE` |
| 超输出 | `2c6db719-77df-47fc-b076-7898b276229c` | `succeeded + OLE` |
| 自定义运行 | `88241fcd-cac9-4d8f-9663-7acb72b8c848` | `succeeded`，stdout 为 `9\n`，无正式 verdict |

独立运行前正式提交数为 7；执行两次正式提交及一次独立运行后为 9。个人进度在独立运行前后均为 `total=1, solved=1, attempted=1, unsolved=0`。该运行只写入 `Run` 表；API、worker 日志和 PostgreSQL 可按上述 UUID 对照。

## 故障与回归

- 停止本地 go-judge 后提交正确程序 `0aa2e23e-4de3-4c83-8bbd-494ae78c2512`，得到 `failed`、空 verdict；随后已启动 go-judge，`docker compose ps` 显示其运行。
- 停止本地 Redis 后提交正确程序 `3a093b50-b08e-4ba3-8f3d-dcf8420f971a`，得到 `failed`、空 verdict；Redis 已恢复健康，API/worker/db/judge 均处于运行状态。
- 停止 judge worker 后，经 API 接收提交 `ca20b127-bbe9-4284-89f6-5914e88361b5` 时状态为 `queued`、空 verdict；重新启动 worker 后同一 UUID 收敛为 `succeeded + AC`，没有另建提交。
- 以独立运行接口尝试读取业务容器路径 `/app/backend/config/settings.py`，运行 `5c21785a-dc14-4f03-8057-d8158ccea3dd` 的沙箱状态为 `Nonzero Exit Status`，stdout 为空。尝试连接外部地址的运行 `fb26d2c5-069c-48bb-b002-9341f6ebda83` 同样非零退出、stdout 为空。这仅是本地文件和外网探测，尚未覆盖数据库/Redis、进程及目标主机隔离。
- judge worker 已改为 UID/GID `10001:10001`；容器内 `id` 与 Celery 连接日志已核对。降权后正式提交 `59957fcc-8790-42b0-8982-c3765cfd3cbd` 仍返回 `succeeded + AC`。
- `python scripts/check_project.py` 通过：Django check、迁移漂移、70 项后端回归、前端检查和构建。新增回归先在旧行为上失败，再验证缺 stdout、缺退出状态、非法资源值、整份提交超时、运行样例异常响应及过期任务日志修复。

## 本地复验与运行环境恢复

2026-11-12 再次运行 `python scripts/check_project.py`，Django check、迁移漂移、70 项后端测试、前端检查和构建均通过。Compose 的 API/db 健康，Redis、judge、judge-worker 和 web 正在运行，worker UID/GID 为 `10001:10001`。匿名 `GET /api/health` 返回 `judge.ready=false`；检查 `HealthView` 后确认该字段取自 `request.user.is_authenticated`，不是沙箱可用性探测。

第一次新提交 `fd1367c6-414d-48c8-a2b0-16f38690512c` 返回 `failed`、空 verdict。worker 日志显示 go-judge 返回 `Internal Error`，具体为 cgroup `memory.swap.max` 路径不存在；从 worker 直接运行最小程序复现。执行 `docker compose restart judge` 后最小程序返回 `Accepted`，再经本地 HTTP API 复验：

| 测试 | UUID | 实际结果 |
| --- | --- | --- |
| 正确正式提交 | `8eac95ea-1d10-4b58-b665-0d92778b84cc` | `succeeded + AC` |
| 错误正式提交 | `bae246b4-80e6-4dd5-918d-67fd1ecfbf71` | `succeeded + WA` |
| 自定义运行 `4 5` | `0b3666ea-c46b-4af8-af68-0696232bdf15` | `succeeded`，stdout 为 `9\n`，无正式 verdict |

此次恢复没有改写原失败记录；本地复验只使用 `seed_demo` 演示题，不能代替 10 题试点和目标环境验收。

补齐剩余总时长约束及恢复竞争下的失败日志后，新增延迟响应回归先失败、修复后通过。`python scripts/check_project.py` 再次通过，后端测试增至 75 项。执行 `docker compose up --build -d` 重建 API、worker、judge 和 web 后，经新的 HTTP API 请求得到：正式 AC `6a8d72ba-cce4-4495-85ec-56888d8f4c74`，正式 WA `5b92c7a2-0bc7-47d2-9ffe-7f87acd2ca5e`，自定义运行 `285393f9-4d7f-4a6e-992a-e2ec5f84a745` 成功输出 `9\n` 且无正式 verdict。此轮结果证明重建后的异步 HTTP 沙箱调用可在本地实际工作。

## 尚未通过

当前只有演示题和本地开发库。B 的 10 题受限私有题包未在此环境交接；尚未逐题真实复判，也未完成 worker 在执行中被中断后的恢复、数据库/Redis/进程隔离、目标 Linux 主机、HTTPS 与 PostgreSQL 备份恢复。A 的完整浏览器流程、B 的成绩/CSV 真实环境核对也不在本记录的通过范围。C 任务尚未签收。
