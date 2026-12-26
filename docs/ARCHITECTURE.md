# 广州理工 OJ 架构

第一版采用一个模块化业务后台和两种独立任务进程。Django 与 DRF 属于同一应用，不按用户、班级、作业拆成多个微服务。

```mermaid
flowchart LR
  React[React / PaperLeet + 学校工作台] --> Nginx[Nginx 同源入口]
  Nginx --> Django[Django + DRF]
  Django --> PG[(PostgreSQL)]
  Django --> Redis[(Redis broker)]
  Redis --> Judge[Judge Celery worker]
  Redis --> AI[AI Celery worker]
  Judge --> Sandbox[go-judge / 多语言隔离编译与运行]
  Judge --> PG
  AI --> Model[模型 API]
  AI --> PG
```

## 模块边界

- `backend/config/`：环境、路由、Celery 和部署入口。
- `backend/school/models.py`：用户角色、班级/成员、题目/标签/公开样例与私有测试、作业、正式提交、独立运行及提示记录。
- `services.py`：访问范围、提交/运行校验、未完成任务额度、冻结快照、事务提交后发布任务、个人进度。
- `judge_languages.py` 和 `judging.py`：固定语言工具链，在沙箱内编译和执行，由 Worker 比较 stdout；未知或内部沙箱状态归服务失败。
- `reports.py`：作业成绩聚合与防公式注入 CSV，JSON 与 CSV 共用同一份行数据。
- `ai.py`：模型接口适配，仅发送允许的上下文。
- `tasks.py`：状态转移与结果落库；正式提交与运行共用 `judge` 队列和隔离适配器。
- `management/commands/seed_mvp.py`：10 题试点题包、2 名教师、30 名学生、2 个班级与多题作业。
- `management/commands/verify_mvp_problems.py`：在真实沙箱中逐题验证参考程序 AC、代表性错解不通过。
- `web/src/school/`：教学工作台及同源、带 CSRF 的 API 客户端。
- 原版 `paperleet/`、`problems/`：保留本地论文练习，正式在线评分另走 Django。

## 首版可用范围

教学工作台支持登录、角色区分、班级创建/加入、作业发布与查询、题库搜索/难度/标签/个人状态筛选、公开样例、自定义运行、正式提交与历史、个人进度、教师成绩汇总与 CSV、状态轮询，以及默认关闭的 AI 提示接口。

正式服务端判题支持 Python 3、C、C++、Java、JavaScript（Node.js）、TypeScript、Go、Rust、C# 和 Kotlin 的单文件标准输入输出题，以及可信函数式评测模式（`judge_mode=functional`，参考解与断言留在受信任 Worker 侧，沙箱仅运行最小化函数调用器）。各语言按 `judge_languages.py` 中的时限/内存倍率折算实际限制，支持 `exact`（精确文本）、`float`（浮点误差）、`spj`（独立沙箱 Special Judge）和子任务部分分（`subtask`/`score`）以及 `fail_fast`。公开样例与私有测试分离，已发布题目必须保留至少一组私有测试。测试数据与校验器代码保存在服务端并冻结进提交快照；浏览器无法直接修改正式判题结果。

独立运行使用 `Run` 记录和同一隔离沙箱：公开样例可显示是否匹配，自定义输入只显示真实输出与资源信息，不写正式提交历史、个人进度或作业成绩。

`seed_mvp --pack` 从仓库外受限题包读取私有测试和参考程序，提供 10 道完整练习题（每题 2 组公开样例、5 组私有测试）、2 名教师、30 名学生、2 个班级和多题作业；`verify_mvp_problems --pack` 需在可访问 go-judge 的环境执行，模拟测试不能替代真实 AC/WA 验收。

PaperLeet 论文练习依赖函数式 pytest/PyTorch 检查，首版仅保留原版本机学习模式。学校模式不把它们伪装成正式在线可评分题。不能直接把原版学习测试移上服务器当成可信成绩：参考解、测试代码和学生模块同进程时存在答案读取与测试篡改风险。后续需要设计受信任调用器、函数结果协议和可验证评分边界，再启用这类在线题。

## 任务与结果

1. API 校验权限、作业截止、题型、语言、代码长度、未完成任务额度。
2. PostgreSQL 保存提交 UUID、语言、源码 hash、版本、运行限制与私有测试快照。
3. 数据库提交成功后发布 Celery 任务。Redis 不可用时提交标记为服务失败，不显示成功判题。同 UUID 同内容的重试在截止检查之前返回原记录。
4. Worker 以条件更新领取 `queued` 任务，防止正常重复投递再次执行。
5. 编译型语言在 go-judge 沙箱内编译一次，编译阶段没有题目输入。Worker 用短期缓存产物逐例启动程序，在沙箱外比较输出，并在任务结束时清理产物。编译失败为 CE，执行结果为 AC/WA/TLE/MLE/RE/OLE，未知或内部沙箱错误为 `failed`。正式报告只公开逐例摘要，自定义和样例运行可以返回编译诊断。判题时限涵盖编译及所有用例，编译有独立的资源上限。
6. 结果落库，前端轮询。服务失败和答案错误是不同状态。接收、入队、领取和结束均按 submission/run UUID 记录安全日志，不记录源码、stdin 或私有测试内容。
7. 独立运行走 `Run` 表和 `run_code` 任务，复用同一沙箱与限制；不写 `Submission`，因此不进入成绩和进度。

## 进度与成绩

个人进度只聚合已发布 stdio 题上的正式 `Submission`：`solved` 要求 `succeeded + AC`，重复 AC 去重；运行、失败、未完成和未评记录不能增加通过数。

作业成绩按学生 × 题目聚合：属于该作业的任意一次 `succeeded + AC` 计通过 1 题，分数为通过题数 / 题目数 × 100（两位小数）。出现排队/评测中或服务失败时标记待核查。教师汇总只读正式提交记录；CSV 与 JSON 复用同一行数据，并对以公式字符开头的单元格做中和。

事务提交同时写入 `TaskOutbox` 表；API 进程在提交后投递前崩溃时，可由 `recover_tasks` 或周期任务 `maintain_judge_reliability` 补投待发记录。Worker 领取任务时写入执行租约（`lease_owner`/`lease_expires_at`）并在多用例评测间隙续租；进程被强杀导致租约过期后，`recover_tasks` / `maintain_judge_reliability` 自动将其标记为失败，避免静默重复执行。自动任务重试与 AI 计费重试仍保持关闭。

目标 Linux 环境的沙箱隔离复验和并发压测分别使用 `scripts/verify_judge_isolation.py` 与 `scripts/load_test_judge.py`。

## 权限与安全边界

学生只能读取自己的提交和运行记录。教师只能读取自己班级作业的学生提交，不能读取同一学生的私有自由练习。题目测试接口只对拥有该题的教师及管理员开放；学生 API 的题目序列化只包含公开样例。管理员账号接口仅超级管理员可用，教师角色不能由普通接口自行提升。

登录采用 Django session、HttpOnly cookie、CSRF；无公开注册/自助升为教师功能。浏览器 client ID 只保留为旧界面兼容字段，不参与授权。

go-judge 服务不公开端口，在私有网络运行，不注入数据库和 AI 密钥。其容器需要较高系统权限以创建 namespace/cgroup，正式部署建议放在独立 Linux 判题主机；不要把业务数据或宿主 Docker socket 挂进去。必须在目标 Linux 环境验证 cgroup 内存/进程限制、网络与文件隔离。普通 Docker 容器本身不等于完成上述隔离。

学生代码、题面与提问作为不可信数据给模型。提示规则用于引导，不能保证模型绝不输出完整解；上线前需评测并补充输出策略。API 密钥仅在 AI Worker 环境。默认 `AI_PROVIDER=disabled`，不生成占位答案。

## 扩展接口

后续可增加 PaperLeet 可信函数评测、课程知识库检索、语音识别、操作事件采集和多模态分析。录屏/语音应采用带权限的对象存储，业务表存对象 ID、用途、保留时间与授权，不把大文件塞进关系表。采集开启前完成告知、授权和退出机制。

300 人在线不等于 300 个同时运行的程序。当前没有通过学校规模压测；评测时延、模型首响应与完整回复时延需要分别定义和测量。
