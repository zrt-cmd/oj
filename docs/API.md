# 首版 API

所有接口同源，正式数据接口要求登录。`GET /api/v1/session/` 获取用户与 CSRF token；非 GET 请求携带 `X-CSRFToken`。Django cookie 处理会话，禁止把密码、session 或模型 key 放进 localStorage。

## 会话

- `GET /api/health`：服务存活与模式。不是完整判题可用性或容量证明。
- `GET /api/v1/session/`：`user`（可为 null）与 `csrfToken`。
- `POST /api/v1/login/`：`username`、`password`；成功后返回新的 CSRF token。
- `POST /api/v1/logout/`：退出。

## 教学

- `/api/v1/classrooms/`：GET 列表、POST 教师创建；`/{id}/` GET/PATCH。
- `/api/v1/classrooms/join/`：学生 POST `join_code`。
- `/api/v1/classrooms/{id}/enroll/`：班级教师 POST 学生 `username`。
- `/api/v1/problems/`：可见题目 GET；教师 POST 创建 stdio 题，PATCH 仅可改自己题目。
- `/api/v1/test-cases/`：题目拥有者/管理员管理私有 `stdin`、`expected_stdout`。
- `/api/v1/assignments/`：可见作业 GET；教师 POST/PATCH 自己班级作业。

示例作业字段：`title`、`classroom`、`problems`（题目主键数组）、`published`、可选 `due_at`。

## 提交

`POST /api/v1/submissions/` 接收：

```json
{"id":"客户端生成的 UUID", "problem":1, "assignment":1, "language":"python", "code":"print(sum(map(int,input().split())))"}
```

`assignment` 可为 null，`id` 可省略但建议客户端生成以支持请求重连后的去重。同一 UUID 不可用来提交不同代码。当前上限 128 KB、每题 50 个用例；只支持 Python stdio。

`GET /api/v1/submissions/{uuid}/` 读取状态。`status` 为 queued/running/succeeded/failed/cancelled；succeeded 表示评测完成，不保证 AC；答案是否正确看 `verdict`。`report` 不包含私有测试输入或预期输出。

`GET /api/v1/submissions/?assignment={id}` 查询可见提交；`POST .../{uuid}/cancel/` 取消尚未运行的自己的任务。

列表均返回 `count`、`next`、`previous`、`results`，每页 50 条。首版工作台显示最近一页，后续 UI 可按 `next` 完成分页。

## 助教

- `POST /api/v1/hints/`：自己的 `submission`、`question`、`level`（1/2/3）。
- `GET /api/v1/hints/{uuid}/`：查看自己的提示任务与结果。

模型未配置会返回明确失败状态。不存在演示答案兜底。仅将题面、学生代码、公开结论和提问传给模型。

## 原版兼容

`/api/judge/jobs` 及其状态查询保留为兼容扩展入口，已改为 Django 会话授权。PaperLeet 题型没有可信在线适配器时会明确拒绝，学校模式中的原版测试按钮默认关闭。若要使用原版个人本机判题，请按根 README 的 offline 模式独立启动。
