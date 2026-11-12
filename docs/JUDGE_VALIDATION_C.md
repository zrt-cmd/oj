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

## 10 题受限题包本地验收

B 交接的仓库外 JSON 与压缩包内 `pilot_pack.json` SHA256 相同，均为 `f32686b64fbfd3cc6d394ff98f096dd0dd448e6b50676ff24e773e65bda68137`，与 `SHA256SUMS.txt` 相符。题包有 10 题、每题 5 组私有测试和参考/错解各一份。题包只复制到本地 API 和 judge-worker 的 `/tmp/pilot_pack.json`，未放入仓库或镜像。试点账号密码单独生成并保存在本机被 Git 忽略的 `.env`，不进入本记录。

先用 `verify_mvp_problems --problem p01-a-plus-b` 验证第一题 7 组参考程序和 1 个错解，再运行全题包：70 组参考程序测试通过，10 个错解均被拒绝。随后在本地 Compose PostgreSQL 中执行 `seed_mvp --pack`，导入 10 道已发布题、2 名教师、30 名学生、2 个班级及 4 份多题作业。数据库核对每题均有 2 组公开和 5 组私有测试。

正式 API 由试点测试账号逐题提交，结果如下。每个 UUID 均在 worker 日志中出现领取和完成，PostgreSQL 中 `student01` 有 10 个 `succeeded + AC`，`student02` 有 10 个 `succeeded + WA`。本次 10 题的题目版本与正式提交快照版本均为 8；判题代码提交为 `024cc2f`。下表不含源码、私有输入或期望输出。

| 题目 | 参考程序 UUID（AC） | 错解 UUID（WA） |
| --- | --- | --- |
| `p01-a-plus-b` | `fc4269b6-8994-4246-943e-376b3ad05ca3` | `a6743568-600c-47a3-8279-d9b903eb5ed4` |
| `p02-max-of-three` | `d570ef22-cf30-467b-88a2-d3ef832303ad` | `6cf0b0c2-97fc-4cb2-92f0-b82476f7a620` |
| `p03-sum-to-n` | `1a9b51e9-215c-4ce8-8d5f-a30a8d1fb0c6` | `14a77037-5e2b-48e3-99f7-5c9d73c12d68` |
| `p04-factorial` | `14cb55fd-100f-45cd-a2bb-be1b976ec072` | `09f82ed8-747e-4460-b656-16126b37ac17` |
| `p05-palindrome` | `b43269a6-0e5a-406a-b970-555a48e89d59` | `47b6123f-27c4-4b4f-8fc3-8a415031f641` |
| `p06-prime-count` | `6fb03f17-10e1-4e6d-b40c-ca4a2b5e0ee5` | `da257d3c-8405-4d8c-8b9e-6d52cd8888b8` |
| `p07-fibonacci` | `180f39ac-3b3c-4104-9925-c27ab12f90c0` | `1f42e99e-1d8a-4f13-841e-896bdb8d0fb2` |
| `p08-reverse-string` | `b8689deb-22ab-4201-80b6-f0a56146bb53` | `9b05f803-3939-4136-80d6-3c8ee38e7b4e` |
| `p09-gcd` | `d87f02c7-b634-4cac-ad9e-fc72acda8cbb` | `5acca14b-e60a-44fd-95a3-91a4d5fa1c3a` |
| `p10-vowel-count` | `dfc83c76-222c-4b88-a365-c0e1ff228bf5` | `e19ff3c3-7897-4dc9-b69e-a2b025e515a0` |

公开样例独立运行 UUID `5e904f4f-600e-460c-87b9-fb7cf1ecbc67` 返回 `succeeded`、`matched=true`、无正式 verdict；运行前后该学生正式提交数均为 10，个人进度相同。首次把 `sample=1` 当作序号发起运行得到“公开样例不存在”；按 API 契约改用题目列表返回的真实公开样例 ID 后成功，未产生运行记录或成绩变动。

## 尚未通过

本地开发库已接入 B 的 10 题题包，并完成逐题正式 API AC/WA 核对。仍未完成 worker 执行中断后的恢复、数据库/Redis/进程隔离及 A 的完整浏览器流程、B 的成绩/CSV 真实环境核对。目标 Linux 主机、HTTPS 与 PostgreSQL 备份恢复按当前本地优先的安排暂缓；这些项目不能因本地通过而标记为通过，C 的最终任务仍未签收。
