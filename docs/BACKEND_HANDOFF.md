# B 后端交接说明

版本：2026-11-12（对应 v1.4 判题文档与迁移 `0002`、`0003`）
范围：MVP 分工文档中 B-01 至 B-05 的业务后端与集成部分。前端页面、真实 go-judge 验收仍由 A/C 完成。

接口字段的唯一依据是 [API 文档](API.md)；本文只说明交付内容、交接动作和当前验证边界。

## 1. 已交付

### B-01 接口与权限

- 新增 `POST /api/v1/password/`：本人改密，保留会话。
- 新增 `/api/v1/users/`：仅超级管理员建号、修改角色/停用、重置密码；不能通过接口提升为 staff/superuser，不能停用自己。
- 新增 `GET /api/v1/progress/`：服务端聚合个人已通过/已尝试题数。
- 沿用 session + CSRF；学生只能读本人提交/运行，教师只能读自己班级作业内的学生提交；跨教师题目/测试、跨班级作业、伪造 owner/verdict 等请求被拒绝。
- Django Admin 收紧：提交、运行、提示、班级、作业只对超级管理员开放；普通教师若获授权，Admin 中只能看到并修改自己的题目和测试。

### B-02 题库、样例与测试

- `Problem` 新增：`difficulty`、`input_description`、`output_description`、`constraints`、`source`、`tags`（多对多）。
- `TestCase` 新增 `is_public`：公开样例只通过题目 `samples` 字段和 `/problems/{id}/samples/` 下发；私有测试只在教师测试接口出现。
- 题目列表支持 `q`、`difficulty`、`tag`、`status=solved|attempted|untried` 和分页；学生默认只看到已发布 stdio 题。
- 发布门禁：已发布题目必须保留至少一组私有测试；删除/公开最后一组私有测试返回 400；Admin 会自动下架违规题目。
- `version` 在题面字段或任一测试增删改时自动加 1；正式提交快照不随之后的修改变化。
- 迁移：`0002_tag_problem_constraints_problem_difficulty_and_more.py`、`0003_problem_source.py`。

### B-03 正式提交链路

- 提交保存 `language`，快照包含题面、限制、测试与语言。
- 已有路径保持不变：`POST /api/v1/submissions/` → 落库 queued → 事务提交后投递 `judge` → worker 隔离评测 → 写回结果。
- 新增每用户未完成任务额度：`MAX_UNFINISHED_SUBMISSIONS`（默认 5）、`MAX_UNFINISHED_RUNS`（默认 3）；频率仍由 DRF 限流控制。
- 同一 UUID 同内容重试优先返回原记录，即使作业已截止；不同内容返回 400。
- 沙箱状态统一映射：`Accepted` 后比较输出得到 AC/WA；TLE/MLE/OLE/RE 按状态映射；未知状态、Internal Error、File Error、格式异常、HTTP 故障统一记为 `failed`，不伪造成 WA/AC。
- `report` 只包含安全摘要：逐例通过状态、结论、耗时/内存、题目版本和限制，不含私有输入、期望输出或原始运行内容。
- 按 `Submission/Run/Hint` UUID 记录接收、入队、领取、结束日志；日志不包含源码、stdin 或私有测试内容，可用于 J1/J4 证据串联。

### B-04 独立运行、进度与成绩

- 新增 `/api/v1/runs/`：公开样例或自定义输入；异步走同一 `judge` 队列和隔离适配器；结果只写 `Run` 表，不进正式历史、进度或成绩。
- 公开样例结果带 `matched`；自定义输入只有真实 stdout/stderr/沙箱状态/资源数据。
- 历史支持 `problem`、`assignment`、`status`、`verdict`、`student`（教师）筛选和分页。
- 新增 `GET /api/v1/assignments/{id}/results/`：学生 × 题目成绩，`?export=csv` 下载 CSV。
- 成绩口径：属于该作业的任一 `succeeded + AC` 计通过 1 题；分数 = 通过题数 / 题目数 × 100，两位小数；排队/评测中或服务失败标记待核查；自由练习、其他作业、重复 AC、运行、失败和未评记录不计通过。
- CSV 与 JSON 复用同一行数据；以 `=`、`+`、`-`、`@`、Tab、回车开头的单元格加单引号防公式注入。

### B-05 试点数据与 AI 关闭

- `backend/school/management/commands/seed_mvp.py`：
  - 10 道题，每题完整题面、输入输出说明、约束、模板、来源、2 组公开样例；
  - 私有测试、参考程序和代表性错解从 `--pack` 指定的仓库外受限题包读取，不进入 Git；
  - `teacher1`/`teacher2`、`student01`–`student30`、2 个班级、4 份多题作业；
  - 密码来自 `MVP_PASSWORD`，不打印、不写库明文；重复执行不重置已有密码。
- `backend/school/management/commands/verify_mvp_problems.py --pack ...`：需在可访问 go-judge 的环境运行，逐题验证参考程序 AC、代表性错解至少被一组测试拒绝。
- AI 默认 `disabled`：`POST /api/v1/hints/` 立即返回 503，不创建 HintRequest、不入队、不调用模型。
- `recover_tasks` 现在也恢复陈旧的 `Run` 任务。

## 1.1 与 v1.4 文档的闸门对应

| 闸门 | B 的交付状态 |
| --- | --- |
| M1 接口与题目基线 | `docs/API.md` 已定稿；受限题包含 10 题、私有测试和参考/错解，C 可用 `p01-a-plus-b` 先联调 |
| M2 真实判题贯通 | C 负责打通；B 按 UUID 对照 API、worker 日志与 PostgreSQL |
| M3 业务与页面闭环 | 权限、题库、运行、进度、成绩/CSV、10 题导入代码完成；真实证据待 C，页面待 A |
| M4 运行保障 | B 配合核对数据；`recover_tasks` 覆盖 Submission/Run/Hint 陈旧任务 |
| M5 版本签收 | B 统筹归档 J1–J8 证据、迁移版本、镜像版本和未解决问题 |

J1–J8 的真实服务栈验收尚未完成，当前只能提供模拟回归和接口实现。各项状态见 [VALIDATION.md](VALIDATION.md)。

## 1.2 10 道题的导入方式与来源记录

- 公开元数据（题面、输入输出说明、约束、模板、难度、标签、公开样例）在 `backend/school/management/commands/_mvp_problems.py`。
- 每题的 `source` 由 `seed_mvp` 写入 `广州理工 OJ 原创练习题`；题目、模板和公开样例可以留在仓库。
- 私有测试、参考程序、代表性错解由仓库外受限题包提供，每题至少 5 组私有测试；不得提交到 Git 或前端。
- 导入命令：`python backend/manage.py seed_mvp --pack /受限路径/pilot_pack.json`。
- 数据核对：题目数 10、每题公开样例 2 组、私有测试 5 组、2 名教师、30 名学生、2 个班级、4 份多题作业。
- 真实逐题 AC/非 AC：`verify_mvp_problems --pack ...`，需在 go-judge 可达环境运行。

## 2. 文件索引

```text
backend/school/models.py                          Tag / Problem 字段 / TestCase.is_public / Run / Submission.language
backend/school/serializers.py                     题库、测试、运行、账号、提交序列化与发布门禁
backend/school/services.py                        访问范围、提交/运行校验、额度、快照、进度
backend/school/judging.py                         verdict 映射、未知状态、资源统计
backend/school/tasks.py                           judge_submission / run_code / generate_hint
backend/school/reports.py                         作业成绩聚合与 CSV
backend/school/views.py                           全部接口与权限
backend/school/admin.py                           Admin 对象级权限与发布门禁
backend/school/signals.py                         测试变更自动升版本
backend/school/management/commands/seed_mvp.py    10 题试点数据（--pack 读取受限题包）
backend/school/management/commands/_mvp_problems.py  仅题面、模板和公开样例
backend/school/management/commands/_pilot_pack.py   受限题包加载与校验
backend/school/management/commands/verify_mvp_problems.py  真实沙箱验收工具（--pack）
backend/school/migrations/0002_*.py, 0003_*.py    本轮结构变化
docs/API.md                                      前端/后端/判题唯一接口契约
```

## 3. A（前端）交接清单

后端已提供接口，页面尚未接入。A 需要：

1. 题库页：调用 `/api/v1/problems/`，接入 `q`、`difficulty`、`tag`、`status` 和分页；展示 `samples`、`difficulty`、`tags`、`user_status`。
2. 做题页：增加独立的“运行”按钮，调用 `POST /api/v1/runs/` 并轮询 `GET /api/v1/runs/{uuid}/`；自定义运行不要展示官方 AC，只展示真实输出和限制。
3. 进度页：调用 `GET /api/v1/progress/`。
4. 教师成绩页：调用 `GET /api/v1/assignments/{id}/results/`，展示 `rows/results/needs_review/score`，用 `?export=csv` 下载。
5. 账号：学生调用 `POST /api/v1/password/`；管理员页面调用 `/api/v1/users/` 与 `reset-password`。
6. 隐藏 AI 入口：当前 [SchoolShell.tsx:131](../web/src/school/SchoolShell.tsx#L131) 仍无条件渲染“AI 助教”。MVP 期间应删除/隐藏，或读取 `/api/health` 的 `ai.configured` 后再渲染。后端在 disabled 时返回 503 且不入队。
7. 发布作业表单：只能选择已发布的 stdio 题；未发布/PaperLeet 题会被后端拒绝（400）。

## 4. C（判题/部署）交接清单

1. 执行新迁移后重启 api/worker：`python manage.py migrate`。
2. `run_code` 与 `judge_submission` 复用 `judge` 队列；Compose 的 judge-worker 已能消费，但运行与正式提交会竞争并发槽位，需按真实负载调 `--concurrency`。
3. M1 联调可先用受限题包中的 `p01-a-plus-b` 验证参考/错解；正式 J1/J2 仍必须经 API → Celery → go-judge，不能用 `verify_mvp_problems` 代替。
4. 把受限题包复制到 worker 后执行：
   ```bash
   docker compose cp /受限路径/pilot_pack.json judge-worker:/tmp/pilot_pack.json
   docker compose exec judge-worker python manage.py verify_mvp_problems --pack /tmp/pilot_pack.json
   ```
   该命令要求 `JUDGE_URL`/`JUDGE_TOKEN` 可达，不能用 SQLite 模拟结果代替。
5. 真实验收至少覆盖：正确解 AC、错误解 WA、死循环 TLE、超内存 MLE、异常退出 RE、超输出 OLE、未知沙箱状态 `failed`、重复投递不重复执行、陈旧任务恢复。
6. 新环境变量：`MAX_UNFINISHED_SUBMISSIONS`、`MAX_UNFINISHED_RUNS`、`MVP_PASSWORD`；Compose 已透传前两个（有默认值），`MVP_PASSWORD` 只在执行 seed 时通过 `-e` 传入。
7. 备份/恢复时注意新增 `Run` 表和历史未评记录的统计口径：成绩只认正式 `Submission`。

## 5. 本机运行与检查

```bash
# 后端依赖（本机已创建 .venv）
.venv/Scripts/python.exe -m pip install -r backend/requirements.lock

# .env 至少设置 MVP_PASSWORD（scripts/init_env.py 会随机生成）
.venv/Scripts/python.exe backend/manage.py migrate
.venv/Scripts/python.exe backend/manage.py seed_mvp --pack /受限路径/pilot_pack.json

# 后端测试
DJANGO_SETTINGS_MODULE=config.test_settings .venv/Scripts/python.exe backend/manage.py test school.tests --noinput

# 全项目检查（含前端 check/build）
.venv/Scripts/python.exe scripts/check_project.py
```

## 6. 验证状态与已知限制

已执行：

- 63 项后端回归全部通过；Django check、迁移漂移检查通过；前端 `check` 与学校模式构建通过。
- 10 道题的参考解在本机普通 Python 子进程中逐组通过；代表性错解至少被一组测试拒绝。
- `seed_mvp --pack` 幂等创建 10 题、2 教师、30 学生、2 班级、4 份作业。

未执行/未完成：

- 本机没有可用 go-judge，`verify_mvp_problems` 未运行；J1/J2/J6/J7 的真实服务栈验收未完成，J3/J4/J5 只有模拟回归，J8 未验证。真实 AC/WA/TLE/MLE/RE/OLE、隔离、Compose E2E 仍需 C 验收。
- 300 人并发、72 小时稳定性、备份恢复、HTTPS 和教学效果研究不在本 MVP 验证范围。
- 前端尚未接入新增接口；AI 页面入口尚未隐藏。
- 试点题面、模板和公开样例可以留在仓库；私有测试、参考/错解和账号密码通过仓库外受限题包/环境变量交接，不进入 Git、镜像或前端静态资源。`pilot_pack*.json` 已在 `.gitignore` 中。
- 远程分支已重写为不含受限题包的提交，但旧提交 `b829780` 仍可能通过 Gitee commit hash 访问；正式公开前必须将仓库设为私有或联系 Gitee 清理不可达旧对象。

## 7. 回滚与迁移注意

- 新增迁移只加表和字段，不回写旧提交快照；回滚会删除 `Run`、`Tag`、`Problem` 新字段和 `Submission.language`，旧正式提交无法恢复这些列，需先备份。
- 已发布题目在发布门禁上线后不会自动下架；如需清理历史无私有测试的题，由管理员核对后处理，不要批量删除测试数据。
- `seed_mvp --reset-cases` 会替换测试数据并提升题目版本，已提交快照不受影响；正式库执行前先备份。
