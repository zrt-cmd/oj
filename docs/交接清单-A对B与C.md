# 交接清单：A 对 B 与 C 的待办

编写人：A（前端与做题体验）｜日期：2026-11-12｜基线：`feat/backend-mvp-b01-b05`（B 的 `7d15bfb`）
A 的工作分支：`feat/frontend-mvp-a01-a05`（4 个提交，尚未推送）
接口依据：[API.md](API.md)｜任务依据：[MVP版本项目分配（三人真实判题）.md](MVP版本项目分配（三人真实判题）.md) v1.4

本文只写**需要 B 和 C 做什么**，每条都给出证据位置、影响和验收方式。A 已完成的部分见 [前端交付-A01-A05.md](前端交付-A01-A05.md)。

---

## 一、给 B

### B-1（P0）登录限流 10 次/分钟，整班登录会失败

- **证据**：`backend/config/settings.py:80` `'login': '10/min'`；`backend/school/views.py:43` 用 `ScopedRateThrottle`，登录时还没有认证用户，限流键是**客户端 IP**。
- **实测**：A 的浏览器验收连续跑第二次时，用例卡在登录页进不了工作台，`POST /api/v1/login/` 返回 429。
- **影响**：机房 NAT 下整班共用一个出口 IP，30 人同时登录只有前 10 次能进。开学第一节课必现。
- **期望**：成功登录不计入限流；或按 `用户名 + IP` 计数；或把 `login` 放宽到 ≥60/min，错误密码仍单独计数。
- **验收**：同一 IP 连续登录 30 个不同账号全部成功；连续输错密码仍会被限流。

### B-2（P1）提交序列化缺 `owner_username`

- **证据**：`backend/school/serializers.py:272` 的 `SubmissionSerializer` 只有 `owner`（数字 id）。
- **影响**：教师「提交记录」页只能显示「学生 #6」，无法核对是谁提交的；J3 教师侧可读性受损。
- **期望**：列表与详情增加只读 `owner_username`（当前教师可见范围内返回即可）；学生接口不要因此泄露他人信息。
- **验收**：教师 `GET /api/v1/submissions/?assignment=N` 每条带用户名；学生请求仍只看到自己的提交。

### B-3（P1）两道历史题已发布，却没有公开样例和标签

- **证据**：`seed_demo` 创建的 `intro-a-plus-b`（id 1）、`intro-greeting`（id 2）：`cases` 全是私有、0 组公开样例、无标签、难度取默认 `medium`。
- **影响**：它们出现在学生题库第一页和「布置作业」候选里；学生点进去只能看到「该题暂未提供公开样例」。
- **期望**：下架（`published=False`），或补齐 2 组公开样例 + 难度 + 标签。
- **验收**：学生题库第一页只剩 10 道试点题；“布置作业”候选里不再有它们。

### B-4（P2）题目没有删除接口

- **证据**：`backend/school/views.py:160` `ProblemViewSet.http_method_names` 不含 `delete`（测试数据 `views.py:210` 是有的）。
- **影响**：自动化验收创建的临时只能收回发布、无法清理，开发库会累积未发布题。
- **期望**：给管理员（或题目拥有者）`DELETE`，或 Admin 支持删除；软删除也可以。
- **验收**：删除后 `GET /api/v1/problems/{id}/` 返回 404，已引用的作业与历史提交不受破坏。

### B-5（P2）分页固定 50 / 提交限流 20

- **证据**：`settings.py:78` `PAGE_SIZE: 50`，未开启 `page_size_query_param`；`settings.py:80` `'submit': '20/min'`。
- **影响**：题量增大后题库只能 50 条一页；一个班同时提交时仍会有人收到 429（未完成任务上限 5 只限制了并发任务数，不限制提交频率）。
- **期望**：开启 `page_size_query_param`；`submit` 放宽到 60/min 或按班级维度限制。

---

## 二、给 C

### C-1（P0）起真实服务栈，给 A 联调入口

- **需要**：PostgreSQL + Redis + Django + Celery judge worker + go-judge，API 与 worker 指向同一数据库；`JUDGE_URL`/`JUDGE_TOKEN` 可达。
- **数据**：`seed_mvp --pack <受限题包>` 导入 10 道题、2 名教师、30 名学生、2 个班级、4 份作业。题包按受限方式交接，不进 Git、不进镜像、不进前端产物。
- **回给 A 的四项信息**：① 访问地址（HTTPS 还是 HTTP）；② 账号口径（`DEMO_PASSWORD` 还是 `MVP_PASSWORD`）；③ 环境里是否已有 ≥2 道带公开样例的题；④ 前端是独立端口还是 Nginx 同源。

### C-2（P0）跑真实判题验收（J1/J2/J6/J7 的页面侧）

```powershell
$env:MVP_REAL='1'
$env:E2E_BASE_URL='http://<交付地址>'
npm.cmd --prefix web run test:e2e
```

5 条用例必须全绿，且是**精确断言**：

1. 正确解 → 「通过（AC）」；
2. 错误解 → 「答案错误（WA）」，且不是服务失败；
3. 自定义运行 → 显示真实输出、标注“不产生成绩”、不出现 AC；
4. 教师成绩页 → 该学生 `1 / 1`、分数 `100.00`；
5. 「导出 CSV」触发下载且文件名匹配 `assignment-<id>-results.csv`。

任何一条正常链路出现「服务失败」，即视为未通过。若机器无法下载 Playwright 浏览器，用 `PLAYWRIGHT_EXECUTABLE` 指向已安装的 Chromium。

### C-3（P0）故障注入时的页面表现（J4）

分别停 Redis、停 worker、停 go-judge，各提交一次，检查：

- 页面必须显示「服务失败」，并明确说明“这不代表代码错误”；
- **绝不能出现「通过」或「答案错误」**；
- 提交编号仍然可见、可再次查询到同一条记录。

这是 J4 的页面侧证据。请提供操作步骤、时间和提交 UUID，A 负责截图归档。

### C-4（P1）部署前端

- 构建：`npm.cmd --prefix web run build`（`VITE_API_MODE=school`），产物在 `web/dist/`。
- Nginx：`/school/` 指向 `dist/index.html`（hash 路由，不需要额外 rewrite）；`/api`、`/admin`、`/static` 反代 Django；Admin 样式依赖 `collectstatic` 后的静态目录。
- **必须与 API 同源**：前端只用相对路径 `/api/v1/...`，`index.html` 的 CSP 是 `default-src 'self'`、`connect-src 'self'`。把前端和 API 放到不同域名会直接失败。
- HTTPS：`DJANGO_SSL_REDIRECT=1` 时 HTTP 会被 307 跳转，联调要直接用 https 或按部署文档临时关闭。

### C-5（P1）运行与正式提交共用 judge 队列

- **证据**：`backend/config/settings.py:85`，`judge_submission` 与 `run_code` 都路由到 `judge` 队列。
- **影响**：一个班同时点「运行」会占满 worker 并发，正式提交排在后面，学生长时间看到「排队中」。
- **期望**：提高 worker `--concurrency`，或给 `run_code` 单独队列与 worker；并在部署文档写明并发上限与排队预期。

### C-6（P2）浏览器验收不要打教学库

验收会创建班级、作业、提交，还会创建一道未发布的「XSS 验收题」。请给独立数据库，或跑前备份、跑后恢复。

---

## 三、两人共同：分支与版本基线

- A 的 `feat/frontend-mvp-a01-a05` 基于 B 的 `7d15bfb`，**尚未推送**；需要明确集成方式：
  - 方案一（推荐）：B 先把 `feat/backend-mvp-b01-b05` 合进 `main`，A 再 rebase 一版；
  - 方案二：以 `feat/backend-mvp-b01-b05` 作为临时集成基线，M5 前统一合并。
- `main` 目前仍落后远端 2 个提交，且只有文档改动。
- A 的旧实现（collect 模式、“只保存不判题”）归档在 `archive/frontend-collect-v2.1`，**不要再基于它开发**。

---

## 四、A 已锁定的接口契约（B 改动前请通知）

页面按 [API.md](API.md) 写死，以下语义改动会让页面直接出错：

| 约定 | 前端依赖的行为 |
| --- | --- |
| `succeeded` | 只表示评测完成；`verdict` 为空时页面显示「评测完成但没有结论」并标黄，不能当通过 |
| `failed` | 一律显示「服务失败」，**绝不**映射成 WA 或 AC |
| `verdict` | 只接受 `AC/WA/TLE/MLE/RE/OLE`；未知值显示「状态未知，请联系教师」 |
| `report` | 只含安全摘要；页面不展示原始 stdout/stderr/私有输入 |
| `POST /runs/` | 不写历史、进度、成绩；自定义输入**不返回** `matched` |
| `assignments/{id}/results/` | `score` 是两位小数字符串；`needs_review` 为真时页面标「待核查」 |
| `problems/` | `samples` 只含公开样例；`private_test_count` 非拥有者为 `null` |
| 错误响应 | 400/403/404/429/503 尽量带中文 `detail` 或 `error`，前端原样展示给师生 |

---

## 五、A 这边还没验证、需要你们配合

| 未验证项 | 卡在哪 | 谁配合 |
| --- | --- | --- |
| 真实 AC/WA/TLE/MLE/RE/OLE 的页面呈现 | 没有 go-judge | C 提供环境 |
| 教师成绩页真实分数与 CSV 一致性 | 同上 | C 提供环境 |
| 取消提交按钮 | 开发模式没有 worker，提交瞬间即 failed，停不在 `queued` | C 提供能排队的 worker |
| 教师提交记录识别学生 | 缺 `owner_username` | B-2 |

---

## 六、A 的交付怎么验收

```powershell
# 1. 构建
npm.cmd --prefix web run build

# 2. 开发/接口模式（无 go-judge：只允许排队或服务失败）
npm.cmd --prefix web run test:e2e

# 3. 真实栈（需要 C 的环境）
$env:MVP_REAL='1'; $env:E2E_BASE_URL='http://<交付地址>'; npm.cmd --prefix web run test:e2e

# 4. 截图取证（J3/J5/J6/J7 的页面证据）
$env:MVP_EVIDENCE='1'; npm.cmd --prefix web run test:e2e e2e/evidence.spec.ts
```

- 截图落在 `web/artifacts/evidence/`，失败 trace 在 `web/test-results/`，两者都已在 `.gitignore`。
- 验收会话由 `web/e2e/global-setup.ts` 预登录后复用，不要改回逐用例登录（会撞 B-1 的限流）。
