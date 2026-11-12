# 团队开发指南

## 推荐分工

- 前端：`web/src/school/`，教师/学生流程、分页、编辑体验、状态恢复；通过 `api.ts` 调用接口。
- 业务后台：`backend/school/`，班级作业、数据隔离、校内登录接入、成绩汇总。
- 判题：`judging.py`、`tasks.py`、`deploy/judge.Dockerfile`，运行时、编译器、可信评测协议与资源限制。
- AI：`ai.py`、提示日志、知识库、分级提示质量评测；密钥和私有题目数据不能进入前端。
- 测试/部署：Compose、备份恢复、权限回归、故障与并发测试。

这只是协作建议，不预设成果署名、专利发明人或贡献排序。实际研发与申报贡献应另行记录。

## 分支与接口协作

从 `main` 建 `feat/描述`、`fix/描述` 分支，Gitee 提交合并请求。变更 API 时同步更新 `docs/API.md`，先确定请求/响应和权限边界，避免前后端各写一套字段。

一个数据库模型变更配一个迁移。不要修改已经共享执行的迁移；新建迁移。不要把自己的 db.sqlite3、演示密码或作业提交推入仓库。

根许可证与上游来源记录必须保留。PaperLeet 来源题库不应作为团队独立发明申报；创新成果聚焦自主研发的可信评测、认知诊断、助教策略和教学验证。

## 本地检查

在虚拟环境安装 `backend/requirements.lock`，前端执行 `npm --prefix web ci` 后：

```bash
python scripts/check_project.py
```

检查包含 Django 系统检查/权限与任务回归、迁移漂移、原版前端检查、学校模式前端构建。无需启动 Redis 或沙箱：这些单元/接口测试使用模拟服务。真正评测必须按 [v1.4 判题文档](MVP版本项目分配（三人真实判题）.md) 的 J1–J8 在同一真实 PostgreSQL/Redis/Celery/go-judge 服务栈完成，不能把模拟结果宣传成实际沙箱验收。

只跑后端时：

```bash
DJANGO_SETTINGS_MODULE=config.test_settings python backend/manage.py test school.tests --noinput
```

新增题型时至少验证：正确解通过、错误解失败、死循环超时、内存限制、隐藏测试不泄露、重试和取消状态。新增角色功能时验证越权读取和越权修改。

## 试点数据与判题验证

```bash
# 需在忽略提交的 .env 中设置至少 12 位 MVP_PASSWORD
python backend/manage.py seed_mvp --pack /受限路径/pilot_pack.json
# 可在真实 go-judge 环境逐题验证参考程序 AC、代表性错解不通过
python backend/manage.py verify_mvp_problems --pack /受限路径/pilot_pack.json
```

题包放在仓库外，由 B/C 受限交接，结构如下（每题至少 5 组私有测试）：

```json
{
  "version": 1,
  "problems": {
    "p01-a-plus-b": {
      "private_cases": [["<stdin>", "<expected_stdout>"]],
      "reference": "<参考程序源码，不提交>",
      "wrong": "<代表性错解源码，不提交>"
    }
  }
}
```

`pilot_pack*.json` 已在 `.gitignore`，不得提交。`seed_mvp` 幂等创建 10 道题（每题 2 组公开样例、5 组私有测试）、2 名教师、30 名学生、2 个班级和 4 份多题作业；`--reset-cases` 可替换测试数据，已有提交快照不受影响。仓库只保留题面、模板和公开样例；参考程序、私有测试、错解和账号密码只在受限环境/本机环境变量中。前端静态资源同样不得包含题包。

个人进度、作业成绩和 CSV 的统计规则以 [API 文档](API.md) 为准。运行/提交未完成额度由 `MAX_UNFINISHED_RUNS`（默认 3）和 `MAX_UNFINISHED_SUBMISSIONS`（默认 5）控制；修改后需同步部署文档和前端提示。

B 后端的完整交接说明（交付清单、A/C 待接入动作、验证边界）见 [BACKEND_HANDOFF.md](BACKEND_HANDOFF.md)。

## 下一阶段任务

1. 由试点教师复核 `seed_mvp` 的 10 道题，确认题面、公开样例、私有测试、限时与来源记录。
2. 完善题目/测试编辑 UI、题库检索分页、运行面板、教师成绩汇总与导出；后端接口已提供，前端在 `web/src/school/` 接入。
3. 设计 PaperLeet 函数题的可信在线评测边界，独立评审后再接入原版编辑器。
4. 配置模型服务，以真实错误样本评估分级提示；默认关闭时后端已直接返回 503，页面应隐藏 AI 入口。
5. 按实际课程数据接入知识库，之后逐步加入语音、操作轨迹与多模态研究。
6. 在目标 Linux 服务器验证隔离和备份，完成负载、故障恢复与教学对照实验。

## 数据与部署

PostgreSQL 是正式记录来源，Redis 是任务 broker，不能只备份 Redis。参考 `docs/DEPLOYMENT.md` 做数据库备份和恢复演练。worker 与 API 使用同一个数据库；SQLite UI 开发模式不能接到使用另一套 PostgreSQL 的 worker。
