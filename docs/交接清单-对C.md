# 交接清单（C）：前端对判题与部署的需求

> **给**：C（判题、部署与运行保障）　**由**：A（前端与做题体验）　**日期**：2026-11-12
> **基线**：A 的分支 `feat/frontend-mvp-a01-a05` **已 rebase 到你的 `feat/judge-c-integration`（`5497701`）之上**，所以拉这一支就能同时拿到前端页面和你最新的判题适配器
> **依据**：v1.4 任务书 J1–J8、`docs/DEPLOYMENT.md`

## 0. 怎么用这份清单

每项都以「A 能拿到什么证据」为标准：**没有你能给的地址和日志，A 的页面证据就是空的**。逐项勾选，跑完把第 8 节回执发我。

一句话背景：A 的页面已按 `docs/API.md` 接完，开发模式（无 go-judge）浏览器验收 8/8 通过。真实 AC/WA 的 5 条用例已经写好但一次没跑过，全部卡在 C-1。

## 1. 速览

| 编号 | 事项 | 卡住什么 | 状态 |
| --- | --- | --- | --- |
| C-1 | 起真实服务栈并交接入口 | J1/J2 联调、A 的所有真实证据 | ☐ |
| C-2 | 跑真实判题验收 5 条 | J1、J2、J6、J7 页面证据 | ☐ |
| C-3 | 故障注入 | J4 页面证据 | ☐ |
| C-4 | 部署前端（同源 + 构建开关） | 交付、演示 | ☐ |
| C-5 | 运行与正式提交的队列隔离 | 课堂并发 | ☐ |
| C-6 | 独立验收库与口令管理 | 数据安全 | ☐ |

---

## 2. C-1（P0）起真实服务栈，把入口交给 A

请逐项确认：

- [ ] PostgreSQL、Redis、Django、Celery judge worker、go-judge 全部起来；
- [ ] API 与 worker 指向**同一个**数据库；
- [ ] `JUDGE_URL` / `JUDGE_TOKEN` 从 api 与 worker 两侧都可达；
- [ ] `python backend/manage.py seed_mvp --pack <受限题包>` 已执行：10 道题、2 名教师、30 名学生、2 个班级、4 份作业；
- [ ] 题干至少 2 道有公开样例（`p01-a-plus-b`、`p02-max-of-three` 本来就有）；
- [ ] 题包只在受限环境，不在镜像、不在 Git、不在前端产物里。

**回给 A 的四项**（缺一项都没法跑验收）：
1. 访问地址（http 还是 https）；
2. 账号口径：用 `DEMO_PASSWORD`（teacher/student）还是 `MVP_PASSWORD`（teacher1/student01）；
3. 环境里是否已有 ≥2 道带公开样例的题；
4. 前端与 API 是否同源（同一域名同一端口）。

---

## 3. C-2（P0）跑真实判题验收（J1/J2/J6/J7 的页面侧）

```powershell
$env:MVP_REAL='1'
$env:E2E_BASE_URL='http://127.0.0.1:8080'   # 你的 Compose 栈；其他环境换成实际地址
$env:PLAYWRIGHT_EXECUTABLE='<本机 Chromium 路径，可选>'   # 无法下载浏览器时用
npm.cmd --prefix web run test:e2e
```

用例会自动在「布置作业」里找 `A + B 问题`（`seed_mvp`）或 `A + B：读取并输出`（`seed_demo`），找不到会直接报“环境里找不到题目”，不会随便挑一道。

**6 条必须全绿，且是精确断言：**

| # | 用例 | 通过标准 |
| --- | --- | --- |
| 1 | 学生提交正确解 | 结论显示「通过（AC）」，并出现「通过测试 n / n」 |
| 2 | 学生提交错误解 | 结论显示「答案错误（WA）」；**不能**是「服务失败」 |
| 3 | 死循环 / 异常退出 | 分别显示「运行超时（TLE）」「运行错误（RE）」 |
| 4 | 自定义输入运行 | 显示真实输出（输入 `2 3` 应输出 `5`）、标注“不产生成绩”、**不出现**「通过（AC）」和「与样例输出一致」 |
| 5 | 教师成绩页 | 该学生 `1 / 1`、分数 `100.00`（WA/TLE/RE 都不计分） |
| 6 | 导出 CSV | 触发下载，文件名匹配 `assignment-<id>-results.csv` |

正常链路只要出现「服务失败」，这一项就算未通过，不能放宽断言。

**失败时请给 A**：`web/test-results/` 整个目录（含 trace 与截图），以及对应提交 UUID 的 worker 日志。

---

## 4. C-3（P0）故障注入，验证页面不会伪装成判题结论（J4）

分别做三次，每次提交一道题并记录：

- [ ] **停 Redis** → 提交 → 页面显示「服务失败」，并写明“这不代表代码错误”；**不出现通过或答案错误**；提交编号仍可查询；
- [ ] **停 judge worker** → 提交 → 状态停在「排队中 / 评测中」，**不能**显示通过；恢复 worker 后能正常出结论；
- [ ] **停 go-judge** → 提交 → 页面显示「服务失败」；恢复后重新提交能 AC。

每条请记录：时间、提交 UUID、你的操作步骤。A 负责截图，这些就是 J4 的页面侧证据。

---

## 5. C-4（P1）部署前端

### 构建

```powershell
# 方式一（推荐）：走 Compose，web 镜像里已固定 VITE_API_MODE=school
docker compose up --build -d web

# 方式二：本机手build
npm.cmd --prefix web ci --ignore-scripts   # esbuild 的 postinstall 在受限环境会失败
npm.cmd --prefix web run build             # 产物：web/dist/
```

> **本机手build要注意**：`web/vite.config.ts` 的 `envDir` 指向仓库根目录，`VITE_API_MODE` 是**构建期**变量。
> 必须在仓库根 `.env` 里写 `VITE_API_MODE=school`（或构建时注入），否则打出来的是**原版 PaperLeet 界面**，不是学校工作台。
> `deploy/web.Dockerfile` 里已经有 `ENV VITE_API_MODE=school`，走 Compose 不会踩这个坑。
>
> 构建后自检：`Select-String -Path web/dist/assets/index-*.js -Pattern "教学工作台"` 必须命中。

### Nginx

| 路径 | 指向 |
| --- | --- |
| `/school/` | `web/dist/index.html`（hash 路由，不需要额外 rewrite） |
| `/api` | Django（同源反代） |
| `/admin/`、`/static/` | Django（`collectstatic` 后的静态目录由 Nginx 提供，否则 Admin 没样式） |
| `/assets/`、`/favicon.svg` | `web/dist/` 下的静态文件，文件名带 hash 可长缓存 |

### 硬约束

- **必须同源**：前端只用相对路径 `/api/v1/...`，`index.html` 的 CSP 是 `default-src 'self'`、`connect-src 'self'`。把前端和 API 放到不同域名会直接失效（请求被 CSP 拦、cookie 也不带）。
- **HTTPS**：`DJANGO_SSL_REDIRECT=1` 时 HTTP 会被 307 跳走，联调用 https 或按部署文档临时关闭。
- **index.html 不要长缓存**，否则发布新版本后学生拿到旧页面。

---

## 6. C-5（P1）运行与正式提交共用 judge 队列

**证据**：`backend/config/settings.py:85`，`judge_submission` 与 `run_code` 都路由到 `judge` 队列。

**影响**：一个班同时点「用自定义输入运行」会占满 worker 并发，正式提交排在后面，学生长时间看到「排队中」。

**期望（二选一）**
1. `run_code` 单独队列 + 单独 worker；
2. 或提高 `--concurrency`，并在部署文档写明「运行会挤占评测」，页面上 A 也会相应加提示。

**验收**：30 人同时点运行，正式提交仍在可接受时间内出结论（给出实测数字）。

---

## 7. C-6（P2）独立验收库与口令管理

- [ ] 浏览器验收会创建班级、作业、提交，还会建一道未发布的「XSS 验收题」；**请给独立数据库**，或跑前备份、跑后恢复；
- [ ] `MVP_PASSWORD` / `DEMO_PASSWORD` 只在环境变量里，不进镜像、不进前端产物、不进日志；
- [ ] 验收产生的截图与 trace 在 `web/artifacts/`、`web/test-results/`，两者已在 `.gitignore`。

---

## 8. 回执模板（直接复制给 A）

```
C 回执 / 2026-11-__：
[ ] C-1 环境：地址 ___，协议 ___，账号口径 ___，带样例的题 ___ 道，同源 是/否
[ ] C-2 真实验收：AC 通过 / WA 通过 / TLE 通过 / RE 通过 / 运行 通过 / 成绩+CSV 通过（失败项：___）
[ ] C-3 故障注入：Redis ___ / worker ___ / go-judge ___，UUID 分别是 ___
[ ] C-4 部署：地址 ___；构建含学校工作台 是/否；index.html 缓存策略 ___
[ ] C-5 队列：方案 ___，30 人并发实测 ___
[ ] C-6 独立库：是/否
镜像与版本：___　代码 commit：___
```

---

相关文档：[前端交付-A01-A05.md](前端交付-A01-A05.md)、[交接清单（B）](交接清单-对B.md)、[DEPLOYMENT.md](DEPLOYMENT.md)
