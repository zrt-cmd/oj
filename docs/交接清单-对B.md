# 交接清单（B）：前端对业务后端的需求

> **给**：B（业务后端与集成）　**由**：A（前端与做题体验）　**日期**：2026-11-12
> **基线**：A 的分支 `feat/frontend-mvp-a01-a05`，基于你的 `feat/backend-mvp-b01-b05`（`7d15bfb`）
> **依据**：`docs/API.md`、v1.4 任务书

## 0. 怎么用这份清单

逐条过，改完把「状态」勾上。每条都有**可执行的验收方式**——验收不过就当没改。第 4 节的接口约定不要擅自动，动了页面会出错。

一句话背景：A 已按 `docs/API.md` 接完 A-01～A-05 全部页面，开发模式浏览器验收 8/8 通过（`web/e2e/school.spec.ts`）。下面 5 条是联调中**实测**出来的问题，不是建议清单。

## 1. 速览

| 编号 | 事项 | 阻塞谁 | 预计改动 | 状态 |
| --- | --- | --- | --- | --- |
| B-1 | 登录限流 10 次/分钟 | 全部师生（开学第一课必现） | 配置或视图，半天 | ☐ |
| B-2 | 提交接口缺 `owner_username` | 教师核对提交 | 序列化器加只读字段，1 小时 | ☐ |
| B-3 | 两道历史题无样例仍已发布 | 学生题库、布置作业 | 数据整改，10 分钟 | ☐ |
| B-4 | 题目没有删除接口 | 验收数据清理 | 视图加 DELETE 或 Admin，半天 | ☐ |
| B-5 | 分页写死 50、提交 20 次/分钟 | 题量增长、整班提交 | 配置，1 小时 | ☐ |

---

## 2. B-1（P0）登录限流 10 次/分钟，整班登录会失败

**现状**
- `backend/config/settings.py:80`：`'login': '10/min'`
- `backend/school/views.py:43`：`LoginView` 用 `ScopedRateThrottle`，登录时还没有认证用户，限流键是**客户端 IP**。

**实测**：A 连续跑两次浏览器验收，第二次卡在登录页进不了工作台，`POST /api/v1/login/` 返回 429。

**影响**：机房 NAT 下整班共用一个出口 IP，30 人同时登录只有前 10 次能进。这不是压测场景，是开学第一节课。

**期望（三选一）**
1. 成功登录不计数，只对失败尝试限流（推荐）；
2. 限流键改成 `用户名 + IP`；
3. 至少把 `login` 放宽到 ≥60/min，失败次数单独限制。

**验收**
```powershell
# 同一 IP 连续登录 30 个不同账号，应全部成功
1..30 | ForEach-Object {
  $s = Invoke-RestMethod http://127.0.0.1:8000/api/v1/session/ -SessionVariable web
  Invoke-RestMethod http://127.0.0.1:8000/api/v1/login/ -Method Post -WebSession $web `
    -Headers @{ 'X-CSRFToken' = $s.csrfToken } -ContentType 'application/json' `
    -Body (@{ username = "student$('{0:d2}' -f $_)"; password = $env:MVP_PASSWORD } | ConvertTo-Json)
}
```
- 30 次全部 200；
- 连续输错密码仍会被限流拦住（防爆破不能丢）。

**回执**：改完告诉 A「同一 IP 30 个账号全部登录成功」，A 会连续跑两次验收确认。

---

## 3. B-2（P1）提交序列化缺 `owner_username`

**现状**：`backend/school/serializers.py:272` 的 `SubmissionSerializer` 只有 `owner`（数字 id）。

**影响**：教师「提交记录」页只能显示「学生 #6」，无法核对是谁交的。J3 要求教师只能看本班学生提交，现在能看但认不出人。

**期望**：`Submission` 的列表与详情增加只读 `owner_username`（顺带 `owner_first_name` 更好）。只在你现在的可见范围内返回，学生接口不要因此泄露他人。

**验收**
```powershell
$s = Invoke-RestMethod http://127.0.0.1:8000/api/v1/session/ -SessionVariable web
Invoke-RestMethod http://127.0.0.1:8000/api/v1/login/ -Method Post -WebSession $web `
  -Headers @{ 'X-CSRFToken' = $s.csrfToken } -ContentType 'application/json' `
  -Body (@{ username = 'teacher1'; password = $env:MVP_PASSWORD } | ConvertTo-Json)
(Invoke-RestMethod http://127.0.0.1:8000/api/v1/submissions/ -WebSession $web).results |
  Select-Object -First 3 owner, owner_username
```
- 教师视角每条都有用户名；
- 学生视角只看到自己的提交，且不出现其他学生信息。

**回执**：给出改后的字段名（A 会同步 Display）。

---

## 4. B-3（P1）两道历史题已发布却没有公开样例和标签

**现状**：`seed_demo` 创建的 `intro-a-plus-b`（id 1）、`intro-greeting`（id 2）：测试数据全是私有、0 组公开样例、无标签、难度取默认 `medium`，但 `published=true`。

**影响**：
- 学生题库第一页最前面就是这两道，点进去只看到「该题暂未提供公开样例」；
- 「布置作业」候选里也有它们，教师容易误选。

**期望（二选一）**
1. 下架：`published=False`（最简单）；
2. 或补齐 2 组公开样例 + 难度 + 标签，让它符合 B-02 的发布标准。

顺带建议：给 `seed_demo` 补一条说明，别和 `seed_mvp` 的 10 道试点题混在一起。

**验收**
```powershell
$s = Invoke-RestMethod http://127.0.0.1:8000/api/v1/session/ -SessionVariable web
Invoke-RestMethod http://127.0.0.1:8000/api/v1/login/ -Method Post -WebSession $web `
  -Headers @{ 'X-CSRFToken' = $s.csrfToken } -ContentType 'application/json' `
  -Body (@{ username = 'student01'; password = $env:MVP_PASSWORD } | ConvertTo-Json)
(Invoke-RestMethod http://127.0.0.1:8000/api/v1/problems/ -WebSession $web).results |
  Where-Object { $_.sample_count -lt 2 } | Select-Object id, slug, sample_count
```
- 这个查询结果应为空（或只剩你有意保留的题）。

---

## 5. B-4（P2）题目没有删除接口

**现状**：`backend/school/views.py:160` `ProblemViewSet.http_method_names` 不含 `delete`（测试数据的 `views.py:210` 是有的）。

**影响**：浏览器验收会创建一道「XSS 验收题」并收回发布，但**删不掉**，开发库里会一直累积。（A 现在已经累积了 3 道。）

**期望**：给管理员（或题目拥有者）`DELETE /api/v1/problems/{id}/`；软删除也行，只要列表不再返回。或者在 Admin 里支持删除，并给一条清理命令。

**验收**：删除后 `GET /api/v1/problems/{id}/` 返回 404；引用它的作业和历史提交不受破坏（引用用软删除快照处理即可）。

---

## 6. B-5（P2）分页固定 50、提交 20 次/分钟

**现状**
- `settings.py:78` `PAGE_SIZE: 50`，未开启 `page_size_query_param`；
- `settings.py:80` `'submit': '20/min'`。

**影响**
- 题库页只能 50 条一页，10 道题够用，题量上去后体验差；
- 一个班同时提交时仍会有人收到 429（`MAX_UNFINISHED_SUBMISSIONS=5` 只限制并发任务数，不限制提交频率）。

**期望**：开启 `page_size_query_param`（前端会传 20）；`submit` 放宽到 60/min 或按班级维度限制。

**验收**：`GET /api/v1/problems/?page_size=2` 返回 2 条；同班 30 人同时提交，429 比例可接受。

---

## 7. 不要改的接口约定

页面按 `docs/API.md` 写死，这些语义改动会让页面出错，改前请通知 A：

| 约定 | 前端依赖 |
| --- | --- |
| `succeeded` | 只表示评测完成；`verdict` 为空时页面显示「评测完成但没有结论」并标黄 |
| `failed` | 一律显示「服务失败」，**绝不**映射为 WA 或 AC |
| `verdict` | 只接受 `AC/WA/TLE/MLE/RE/OLE`，未知值显示「状态未知」 |
| `report` | 只含安全摘要，页面不展示原始输出 |
| `POST /runs/` | 不写历史、进度、成绩；自定义输入不返回 `matched` |
| `assignments/{id}/results/` | `score` 是两位小数字符串；`needs_review` 决定是否标「待核查」 |
| `problems/` | `samples` 只含公开样例；`private_test_count` 非拥有者为 `null` |
| 错误响应 | 400/403/404/429/503 尽量带中文 `detail` 或 `error`，页面原样展示 |

## 8. 需要你决定：集成基线

A 的分支现在压在本地（未推送），基于你的 `7d15bfb`。两选一：

- **方案一（推荐）**：你先把 `feat/backend-mvp-b01-b05` 合进 `main`，A rebase 后推上去；
- **方案二**：以你的 feature 分支为临时集成基线，M5 前统一合并。

不定这件事，M5 的「三人对应同一版本」签不了。

## 9. 回执模板（直接复制给 A）

```
B 回执 / 2026-11-__：
[ ] B-1 登录限流：改为 ___，同一 IP 30 账号登录实测 __/30 成功
[ ] B-2 owner_username：字段名 ___，教师查询可见 / 学生不可见
[ ] B-3 历史题：已下架 / 已补样例
[ ] B-4 删除接口：DELETE /api/v1/problems/{id}/ 已可用 / 改用 ___
[ ] B-5 page_size / submit：___
集成基线：合入 main / 以 feature 分支为准
已完成 commit：___
```

---

相关文档：[API.md](API.md)、[前端交付-A01-A05.md](前端交付-A01-A05.md)、[交接清单（C）](交接清单-对C.md)
