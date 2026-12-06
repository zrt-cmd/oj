# 团队开发指南

## 当前阶段：基础 OJ MVP

本期按 [MVP版本项目分配（软开）](MVP版本项目分配（软开）.md) 执行：A 负责前端与做题体验，B 负责业务后端并兼任集成负责人，C 负责判题与部署。该文档包含具体任务、接口约定和必验项目，排期与完成期限由项目负责人另行确定。

题库资料人员 D/E 按 [MVP版本项目分配（题库）](MVP版本项目分配（题库）.md) 各整理 150 份、合计 300 份有效题目资料，使用 Excel 总表（.xlsx）与题目文件夹交付。B 开发批量校验/导入工具，负责接收、去重、适配并组织技术补齐及入库；内部需要 JSONL 时由 B 转换生成。C 真实验证，A 校对展示。至少 10 道仅为核心功能回归样本，题库按 300 道建设；资料总量与已上线数量分别记录。

本期交付题库、Python 输入输出题工作台、样例/自定义运行、真实隔离判题、提交历史与个人进度、班级作业和成绩。AI 接入及多模态功能延后；前端入口关闭，后端明确拒绝 AI 任务创建，交付部署无需 ai-worker 和模型密钥。以上为待执行目标，当前验证情况仍以 `docs/VALIDATION.md` 为准。

## 推荐分工

以下是完整项目的模块归属参考，当前三人任务以本期 MVP 文档为准。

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

## 知环双空间（mati）

双空间页面在 `web/src/mati/`，通过学校 API 客户端接入真实会话与教学数据。Compose 构建默认展示知环，旧 `/school/` 工作台保留。

```bash
# 开发（公开预览层优先；/api 代理与 school 相同指向 Django 8000）
VITE_API_MODE=mati npm --prefix web run dev
# 生产构建
VITE_API_MODE=mati npm --prefix web run build
```

`VITE_API_MODE` 三态：`school`（旧门户）、`mati`（知环双空间）、`offline`（原版本机学习）。

知环入口为 `#/`（首页）、`#/campus`（高校空间）和 `#/code`（云码空间）。`#/code/{题目ID}?assignment={作业ID}` 保留作业归属，题库自由练习省略 `assignment`。访客可浏览介绍，登录后按角色访问教务数据。知环助手提供本地页面导览。

云码空间和旧工作台支持十门单文件标准输入输出语言，编辑器按账号、题目、语言保存草稿。工具链定义在 `backend/school/judge_languages.py`，语言 ID 同步维护在前端 `web/src/school/languages.ts` 和 [API 文档](API.md)。增改工具链后重建 judge 镜像，并验证样例、自定义运行和正式提交。

## 批量导入在线题库

超级管理员在「管理后台 → 在线教学 → Problems → 导入题目」上传 UTF-8 JSON，入口为 `/admin/school/problem/import/`。页面提供可直接使用的两题示例模板。每份文件最多 900 KiB、100 道题，每题最多 50 组用例。

文件顶层只有 `problems` 数组。每道题填写唯一的 `slug`、`title`、`statement`，其余题面字段和限制沿用 [题库 API](API.md#题库)。用 `test_cases` 数组填写用例，每组必须提供字符串 `stdin` 和 `expected_stdout`。省略 `position` 时按文件顺序排列，省略 `is_public` 时作为私有测试。所有导入题均为标准输入输出题，拥有者是上传者。

题目默认保存为草稿。只有设置 `published: true` 且存在至少一组私有测试时才会直接发布。格式错误、校验失败和重复题目标识都会拒绝整批，其余题不会先写入。含实际私有测试的文件保存在仓库外。试点题包和 Excel 资料总表使用各自的交接流程。

导入草稿后，可在 Problems 列表里直接点对应行的「发布」。该操作只对有权修改这道题的账号开放，发布前检查私有测试。右侧的 published 选项只用来筛选列表。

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
2. 在同一真实判题服务栈验证题库、题目工作台、样例和自定义运行、提交历史、个人进度与教师成绩导出，按 v1.4 记录验收结果。
3. 接收并分类去重 300 份题库资料，逐题补齐并验证后发布。资料总量和已发布数量分别记录，至少 10 道代表题用于核心流程回归。
4. 在目标 Linux 环境完成权限、判题隔离、故障恢复、试点容量和数据库备份恢复验证。本期隐藏 AI 入口，保持模型服务及 AI worker 关闭。
5. 基础 OJ MVP 验收后再评审 PaperLeet 函数题的可信评测方案及 AI 分级提示。
6. 结合实际课程数据另行安排知识库、语音、操作轨迹、多模态、学校规模负载和教学对照实验。

## 数据与部署

PostgreSQL 是正式记录来源，Redis 是任务 broker，不能只备份 Redis。参考 `docs/DEPLOYMENT.md` 做数据库备份和恢复演练。worker 与 API 使用同一个数据库；SQLite UI 开发模式不能接到使用另一套 PostgreSQL 的 worker。
