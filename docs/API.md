# 首版 API（B 后端契约）

本文件是前端、后端与判题联调的唯一字段依据。所有接口同源；正式数据接口要求登录。`GET /api/v1/session/` 获取用户与 CSRF token；非 GET 请求携带 `X-CSRFToken`。Django cookie 处理会话，禁止把密码、session 或模型 key 放进 localStorage。

列表接口统一返回 `count`、`next`、`previous`、`results`，每页 50 条。字段错误返回 400，未登录/越权返回 403/404，限流与超额返回 429，服务不可用返回 503。不要把 `succeeded` 当成 AC：`succeeded` 只表示评测完成，正确性看 `verdict`。

## 会话与账号

- `GET /api/health`：服务存活与模式。不是完整判题可用性或容量证明。
- `GET /api/v1/session/`：`user`（可为 null）与 `csrfToken`。
- `POST /api/v1/login/`：`username`、`password`；成功后返回新的 CSRF token。
- `POST /api/v1/logout/`：退出。
- `POST /api/v1/password/`：本人修改密码，body `current_password`、`new_password`。当前密码错误或新密码未通过 Django 密码校验返回 400；成功后会话保持。

管理员账号接口（仅 `is_superuser`）：

- `GET /api/v1/users/`：列表；支持 `role=student|teacher`、`is_active=true|false`、`q=用户名或姓名` 与分页。
- `POST /api/v1/users/`：`username`、`password`、`role`、可选 `first_name`。`role` 只能是 `student` 或 `teacher`；`is_staff`/`is_superuser` 不能通过本接口设置。
- `PATCH /api/v1/users/{id}/`：修改 `first_name`、`role`、`is_active`。管理员不能停用自己的账号；不能用本接口改密码。
- `POST /api/v1/users/{id}/reset-password/`：`new_password`，管理员重置密码。
- 教师角色只由管理员在账号接口或 Django Admin 授权；没有公开注册或自助升级入口。

## 班级成员

- `GET /api/v1/classrooms/{id}/members/`：本班教师或管理员查看成员列表，返回 `id`、`username`、`first_name`、`is_active`、`joined_at`；学生无权查看名单。
- `POST /api/v1/classrooms/{id}/enroll/`：本班教师或管理员按 `username` 加入学生。
- `POST /api/v1/classrooms/{id}/remove-member/`：本班教师或管理员按 `username` 移出学生，仅删除班级关系，不删除账号和历史提交。

## 题库

- `GET /api/v1/problems/`：可见题目列表。
  - 学生只看到 `published=true` 且 `kind=stdio` 的正式在线题；
  - 教师看到自己创建的全部题目以及所有已发布的题；
  - 查询参数：`q`（题名/题面/slug 模糊搜索）、`difficulty=easy|medium|hard`、`tag=标签名`、`status=solved|attempted|untried`、`page`。
- `GET /api/v1/problems/{id}/`：题目详情。
- `GET /api/v1/problems/{id}/samples/`：只返回公开样例（`is_public=true`）。
- `POST /api/v1/problems/`：教师创建 stdio 题，`owner` 由服务端写入。新题必须先保存为未发布，再添加私有测试后发布。
- `PATCH /api/v1/problems/{id}/`：题目拥有者或管理员修改；不能修改 `kind`、`version`、`owner`、`upstream_id`。

题目字段：

```json
{
  "id": 1, "slug": "p01-a-plus-b", "title": "A + B 问题",
  "statement": "...", "input_description": "...", "output_description": "...", "constraints": "...",
  "starter": "a, b = map(int, input().split())",
  "kind": "stdio", "difficulty": "easy", "tags": ["输入输出", "数学"], "source": "广州理工 OJ 原创练习题",
  "version": 7, "time_limit_ms": 1000, "memory_limit_mb": 128,
  "published": true, "owner": 2, "online_judge_available": true,
  "samples": [{"id": 1, "stdin": "1 2\n", "expected_stdout": "3\n", "position": 0}],
  "sample_count": 2, "private_test_count": null, "user_status": "untried"
}
```

- `tags` 为字符串数组，最多 10 个，每个 1–30 字符；服务端按不区分大小写去重。
- `samples`/`sample_count` 只包含公开样例；`private_test_count` 仅题目拥有者或管理员可见，其他用户为 `null`。
- `user_status` 由服务端根据本人正式提交聚合：`solved`（存在 `succeeded + AC`）、`attempted`（有正式提交但未 AC）、`untried`。样例运行、自由运行和历史未评记录不计入。
- 创建/修改题面、输入输出说明、约束、模板、难度、限制、来源、公开状态或任一测试数据时，`version` 自动加 1；已有正式提交的快照与历史结果不变。
- 发布校验：已发布题目至少保留一组私有测试（`is_public=false`）。删除或改为公开最后一组私有测试会被拒绝（400）。没有可用私有测试的题不能发布。

### 测试数据（教师）

- `/api/v1/test-cases/`：GET 列表、POST 创建；`PATCH/DELETE /api/v1/test-cases/{id}/`。
- 只有题目拥有者或管理员可读写；学生列表恒为空且详情 404。支持 `?problem={id}` 过滤。
- 字段：`id`、`problem`、`stdin`、`expected_stdout`、`position`、`is_public`。
- 公开样例与私有测试严格分离；公开样例通过题目 `samples` 字段或 samples 路由下发，私有输入/期望输出绝不下发学生 API。
- 不能把测试数据移动到其他题目；每次增删改都会提升所属题目的 `version`。
- `stdin`/`expected_stdout` 各不超过 64 KB。

## 作业与成绩

- `GET /api/v1/assignments/`：学生只看本班已发布作业；教师看自己班级的作业。
- `POST /api/v1/assignments/`、`PATCH /api/v1/assignments/{id}/`：仅本班教师或管理员。
  - 字段：`id`、`classroom`、`classroom_name`、`title`、`description`、`problems`（题目主键数组）、`problem_count`、`due_at`、`published`。
  - 已发布作业至少包含一道已发布、`kind=stdio` 的题；作业包含不可访问题目返回 403，包含草稿或非 stdio 题返回 400。
- `GET /api/v1/assignments/{id}/results/`：本班教师或管理员查看学生 × 题目成绩汇总。
  - `?export=csv` 返回同源 CSV 文件，列与学生顺序和 JSON 一致；数值一致。
  - 学生访问返回 403，其他教师返回 404。

成绩口径：

- 每名学生每道作业题至少有一次属于该作业的 `succeeded + AC` 正式提交，计 1 题通过。
- 作业分数 = 通过题数 / 作业题目数 × 100，保留两位小数（如 `"50.00"`）。
- 自由练习、其他作业、样例/自由运行、重复 AC、服务失败、未完成任务和旧未评记录都不冒充本作业通过。
- 每个学生×题目单元状态：`ac`、`wrong`（附 `verdict`）、`pending`（排队/评测中）、`failed`（服务失败）、`cancelled`、`ungraded`（历史未评，不计分）、`none`（未提交）。
- 存在 `pending` 或 `failed` 的学生 `needs_review=true`，成绩仍需教师核查。

JSON 形状：

```json
{
  "assignment": {"id": 1, "title": "第一次实验", "classroom_id": 1, "classroom_name": "试点班", "problem_count": 2},
  "problems": [{"id": 1, "title": "A + B 问题"}, {"id": 2, "title": "三个数的最大值"}],
  "rows": [{
    "student_id": 3, "username": "student01", "first_name": "学生01",
    "score": "50.00", "passed": 1, "total": 2, "needs_review": false,
    "results": [
      {"problem_id": 1, "status": "ac", "verdict": "AC", "passed": true, "needs_review": false},
      {"problem_id": 2, "status": "wrong", "verdict": "WA", "passed": false, "needs_review": false}
    ]
  }],
  "generated_at": "2026-11-12T10:00:00+08:00"
}
```

CSV 首列为用户名、姓名为第二列，随后每题一列，最后三列为通过题数、总分、待核查。所有单元格做公式注入中和：以 `=`、`+`、`-`、`@`、Tab 或回车开头的文本前加单引号，Excel 中文可用 BOM 打开。

## 独立运行（不计成绩）

`POST /api/v1/runs/`：

```json
{"problem": 1, "language": "python", "code": "print(3)", "stdin": "1 2\n"}
```

或使用公开样例（不能同时提供 `stdin` 和 `sample`）：

```json
{"problem": 1, "language": "python", "code": "print(3)", "sample": 1}
```

- 运行不写入正式提交历史、个人进度或作业成绩；没有正式 `verdict`，不产生 AC。编译错误返回 `status=succeeded`、`result.sandbox_status=Compile Error`，诊断在 `result.stderr`。公开样例仅在执行正常退出且输出一致时返回 `matched=true`。
- 公开样例运行结果的 `result.matched` 表示输出与公开期望输出一致；自定义输入不返回 `matched`，只返回真实输出、沙箱状态与资源数据。
- `GET /api/v1/runs/{uuid}/`：仅本人可见。状态 `queued/running/succeeded/failed`。
- `result` 可能包含：`sandbox_status`、`stdout`、`stderr`、`exit_status`、`time_ms`、`memory_kb`，样例运行另有 `matched`。不包含私有测试数据或内部路径。
- 私有样例、PaperLeet 题型、超过 64 KB 的输入或 128 KB 的代码返回 400/404；未完成运行超过上限返回 429。
- 运行与正式提交共用判题隔离适配器和题目时限/内存/输出上限。

## 正式提交

`POST /api/v1/submissions/`：

```json
{"id": "客户端生成的 UUID", "problem": 1, "assignment": 1, "language": "python", "code": "print(sum(map(int,input().split())))"}
```

- `assignment` 可为 null；`id` 可省略但建议客户端生成以支持请求重连后的去重。
- 同一 UUID 同题目、同代码、同语言、同作业重试返回原记录（200），即使作业随后截止；同 UUID 不同内容返回 400。主动再次提交应生成新 UUID。
- 已确认接收的记录先持久化，再在事务提交后投递 Celery `judge` 队列；Redis 不可用时记录标记为 `failed`，不会伪造 AC/WA。
- 运行和提交的 `language` 都接受 `python`、`c`、`cpp`、`java`、`javascript`、`typescript`、`go`、`rust`、`csharp`、`kotlin`，省略时默认 `python`。源码不超过 128 KB，仅支持单文件 stdio。关联作业需可见、包含该题、未截止且提交者属于本班；每题最多 50 组测试。
- 限流：默认每用户 20 次提交/分钟；未完成（`queued`/`running`）正式提交默认最多 5 个（`MAX_UNFINISHED_SUBMISSIONS`），超过返回 429。重试同一 UUID 不受额度阻断。

`GET /api/v1/submissions/{uuid}/` 读取状态：

- `status`：`queued`、`running`、`succeeded`、`failed`、`cancelled`。
- `succeeded` 时 `verdict` 为 `AC`、`WA`、`TLE`、`MLE`、`RE`、`OLE` 或 `CE`（编译错误）。`CE` 的正式报告没有逐例结果，编译诊断可用运行接口查看。
- `failed` 是服务故障/沙箱未知状态，不伪装为 WA 或 AC；未知沙箱状态、内部错误、格式异常都归为 `failed`。
- `report` 只含安全摘要：题目 slug、语言、源码 hash、题目版本、限制、逐例通过状态/结论/耗时/内存，不含私有输入、期望输出、原始 stdout/stderr、内部路径。

历史与筛选：

- `GET /api/v1/submissions/`：本人历史；教师可看自己班级作业内的学生提交。
- 查询参数：`assignment`、`problem`、`status`、`verdict`、`student`（教师按用户名）、`page`。
- `POST /api/v1/submissions/{uuid}/cancel/`：仅能取消本人尚未开始的任务。

## 个人进度

`GET /api/v1/progress/`：

```json
{"total": 10, "solved": 3, "attempted": 5, "unsolved": 5}
```

- 只统计已发布、`kind=stdio` 的题。
- `solved` 为存在本人 `succeeded + AC` 正式提交的不同题目数；重复 AC 只算一次。
- `attempted` 为本人有正式提交的不同题目数；样例运行、自由运行不计入。
- 服务失败、未完成、历史未评记录不计入 `solved`。

## 双空间题库与统计接口

双空间使用以下只读接口，均需 Django 会话。云码题库列表、详情和标签统计可传 `catalog=1`，包含已发布的可练习题和仅展示题面的待复核题。进度传 `catalog=1` 时额外返回 `preview` 数量，正式进度按可练习题统计。题库列表和详情传 `online=1` 时只返回已发布的标准输入输出题。界面以题目 slug 的 P 编号为优先显示编号，否则显示数据库 ID；链接和提交均使用数据库 ID。搜索支持题名、slug、题面和数字 ID。

- `GET /api/v1/problems/random/` 使用题库相同的搜索、难度、标签和本人状态筛选，从全部匹配题中选一题。无匹配时返回 `null`。
- `GET /api/v1/problems/recommendation/` 优先返回本人尚未提交的在线题。无题时返回 `null`。`GET /api/v1/problems/tag-counts/` 返回标签名到题数的映射。
- `GET /api/v1/submissions/?mine=1&problem={id}&page={n}` 只返回当前账号的正式提交。
- `GET /api/v1/assignments/completion/` 是学生本人的已发布作业分页。每条包括 `assignment_id`、`passed`、`total`、`state`（`none/doing/done/late`）和 `problems: [{id,title,passed}]`。只统计同一份作业中正式 `succeeded + AC` 的不同题目。全部通过优先于截止状态。
- `GET /api/v1/assignments/overview/` 是教师本人教学概览，包含 `classroom_count`、去重的在用 `student_count`、`published_count`、`needs_review_count`。待核查数是已发布作业的成绩矩阵中待核查的“作业×学生”行数。
- `GET /api/v1/practice-calendar/?month=YYYY-MM` 按 `Asia/Shanghai` 汇总本人正式提交。缺省为当前月，返回 `month`、`today`、`days_in_month`、`timezone` 和 `dates: [{date,count}]`。

## 助教

- `POST /api/v1/hints/`：自己的 `submission`、`question`、`level`（1/2/3）。
- `GET /api/v1/hints/{uuid}/`：查看自己的提示任务与结果。
- 默认 `AI_PROVIDER=disabled`：创建提示立即返回 503，**不创建任务、不入队、不调用模型**。配置真实服务后才可能返回结果；不存在演示答案兜底。仅将题面、学生代码、公开结论和提问传给模型。

## 原版兼容

`/api/judge/jobs` 及其状态查询保留为兼容扩展入口，已改为 Django 会话授权。PaperLeet 题型没有可信在线适配器时会明确拒绝，学校模式中的原版测试按钮默认关闭。若要使用原版个人本机判题，请按根 README 的 offline 模式独立启动。

## 环境变量（B 相关）

- `MAX_UNFINISHED_SUBMISSIONS`：每用户未完成正式提交上限，默认 5。
- `MAX_UNFINISHED_RUNS`：每用户未完成运行任务上限，默认 3。
- 正式教育数据（账号、私有题包、参考程序）按受限方式交接，不进入前端资源或公开仓库。

## 知环助手接口增补

登录用户向 `POST /api/v1/assistant/messages/` 发送 `id`（客户端 UUID）、`question` 和 `page`（首页、高校空间或云码空间）。可选字段有本人上一条成功消息 `parent`、可见题目 `problem`、`language`、手动选中的 `selection`、本人运行 `run`、本人正式提交 `submission` 以及浏览器转换的 PNG 数据 `image`。截图限 750000 字符，两边分别限制 1600 像素，不接受远程图片地址。正式提交只读取语言、状态、题面版本和评测结论。 可选的 `assignment` 用于绑定当前作业。作业须对当前用户可见且含本题。作业不可用时，助教按当前可见题目处理，课堂知识卡和班级统计不使用该作业。题目不可用时返回 404 和中文提示。

即时查询返回 200，包含 `status/source/answer/link`；模型任务返回 202 和消息 UUID。使用 `GET /api/v1/assistant/messages/{uuid}/` 读取本人结果，运行中可显示已有部分回答。相同 UUID 和内容复用任务，冲突内容返回 400。由模型选择的教务工具也使用服务端会话授权；再次读取按当前成员关系重新查询。站内动作只支持高校或云码入口。未登录用户在浏览器使用公开导航。

登录用户向 `POST /api/v1/assistant/transcribe/` 提交 multipart `file` 字段（16 位 PCM WAV、最多 30 秒及 1,000,000 字节），成功排队返回 202 和 `{id,status:"queued"}`。使用 `GET /api/v1/assistant/transcribe/{uuid}/` 轮询本人转写，返回 `queued`、`running` 或 `succeeded`，成功时含 `text`。不可读或过期的任务返回 404，排队超时为 504，识别服务不可用为 503，额度不足为 429。最终结果临时保留 45 秒，允许网络中断后重试。
