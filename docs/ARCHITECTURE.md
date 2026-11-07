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
  Judge --> Sandbox[go-judge / Python 隔离运行]
  Judge --> PG
  AI --> Model[模型 API]
  AI --> PG
```

## 模块边界

- `backend/config/`：环境、路由、Celery 和部署入口。
- `backend/school/models.py`：用户角色、班级/成员、题目/私有测试、作业、提交及提示记录。
- `services.py`：访问范围、提交校验、冻结快照、事务提交后发布任务。
- `judging.py`：受信任侧比较 stdout，学生代码只发给沙箱。
- `ai.py`：模型接口适配，仅发送允许的上下文。
- `tasks.py`：状态转移与结果落库。
- `web/src/school/`：教学工作台及同源、带 CSRF 的 API 客户端。
- 原版 `paperleet/`、`problems/`：保留本地论文练习，正式在线评分另走 Django。

## 首版可用范围

教学工作台支持登录、角色区分、班级创建/加入、作业发布与查询、提交与历史、状态轮询、三档 AI 提示接口。

正式服务端判题当前只支持 Python 标准输入输出题，内置 A+B 示例。测试数据保存在服务端并冻结进提交快照；浏览器无法直接修改正式判题结果。

PaperLeet 论文练习依赖函数式 pytest/PyTorch 检查，首版仅保留原版本机学习模式。学校模式不把它们伪装成正式在线可评分题。不能直接把原版学习测试移上服务器当成可信成绩：参考解、测试代码和学生模块同进程时存在答案读取与测试篡改风险。后续需要设计受信任调用器、函数结果协议和可验证评分边界，再启用这类在线题。

## 任务与结果

1. API 校验权限、作业截止、题型、代码长度。
2. PostgreSQL 保存提交 UUID、源码 hash、版本、运行限制与私有测试快照。
3. 数据库提交成功后发布 Celery 任务。Redis 不可用时提交标记为服务失败，不显示成功判题。
4. Worker 以条件更新领取 `queued` 任务，防止正常重复投递再次执行。
5. go-judge 执行程序；Worker 在外部比较输出，只公开逐例通过状态与 AC/WA/TLE 等结论。
6. 结果落库，前端轮询。服务失败和答案错误是不同状态。

数据库提交与 broker 投递目前不是一个分布式事务。该骨架显式记录投递失败；在提交已提交、进程却尚未投递时意外退出，任务可能停在 queued。`recover_tasks` 可标记陈旧任务失败；更高可靠性要求应增加事务 outbox、定期补投与执行租约，不能声称已有 exactly-once 保证。

Worker 被强制杀死时可能保留 running；管理员确认状态后运行 `recover_tasks`，用户再新建提交。自动任务重试尚未开启，避免重复执行；AI 计费请求也不自动重试。

## 权限与安全边界

学生只能读取自己的提交。教师只能读取自己班级作业的学生提交，不能读取同一学生的私有自由练习。题目测试接口只对拥有该题的教师及管理员开放。

登录采用 Django session、HttpOnly cookie、CSRF；无公开注册/自助升为教师功能。浏览器 client ID 只保留为旧界面兼容字段，不参与授权。

go-judge 服务不公开端口，在私有网络运行，不注入数据库和 AI 密钥。其容器需要较高系统权限以创建 namespace/cgroup，正式部署建议放在独立 Linux 判题主机；不要把业务数据或宿主 Docker socket 挂进去。必须在目标 Linux 环境验证 cgroup 内存/进程限制、网络与文件隔离。普通 Docker 容器本身不等于完成上述隔离。

学生代码、题面与提问作为不可信数据给模型。提示规则用于引导，不能保证模型绝不输出完整解；上线前需评测并补充输出策略。API 密钥仅在 AI Worker 环境。默认 `AI_PROVIDER=disabled`，不生成占位答案。

## 扩展接口

后续可增加 C/C++ 编译适配器、PaperLeet 可信函数评测、课程知识库检索、语音识别、操作事件采集和多模态分析。录屏/语音应采用带权限的对象存储，业务表存对象 ID、用途、保留时间与授权，不把大文件塞进关系表。采集开启前完成告知、授权和退出机制。

300 人在线不等于 300 个同时运行的程序。当前没有通过学校规模压测；评测时延、模型首响应与完整回复时延需要分别定义和测量。
