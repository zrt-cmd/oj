# 团队开发指南

## 热门英文题翻译审核

在独立审核台的批次下拉框选择 [热门英译中第一批](http://127.0.0.1:8787/?batch=cf-hot-3000) 或 [热门英译中第二批](http://127.0.0.1:8787/?batch=hot-2000)。列表接口 `GET /api/problems` 的 `batch` 参数分别为 `cf-hot-3000` 和 `hot-2000`，可与审核状态、来源、难度和关键词组合使用。批次内按选题时的通过人数降序排列。第一批来自 Codeforces，第二批根据 Codeforces 和 AtCoder Problems 的通过人数合并排序。题目详情的 `translation` 字段保存原题链接、英文标题、英文正文、通过人数及批次排名。

中文稿沿用原审核记录的题号和测试数据。审核时请对照右侧英文原文核实变量、上下标、数据范围、输出字面量及样例。审核保存只修改中文稿，独立审核库的 `review_translations` 表保留只读原文。通过后导出使用核定的中文题面。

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

## 知环 Live 实时音视频助教（云端、本机、混合模式）

独立实时音视频通话服务位于 `tools/local_voice/server.py`，默认监听 [http://127.0.0.1:8791/](http://127.0.0.1:8791/)（本机打开知环面板时带有快捷入口）。采用**全双工实时通话交互**：点击「开始实时通话」后常驻免提收音，支持**随时开口插话打断**、流式低延迟语音播报，以及一键开启 **「共享屏幕（看代码/报错）」** 或 **「摄像头」** 画面（说话时自动压缩抽帧随问题发给视觉模型，不持续上传高码率视频流）。服务不写业务数据库，也不记录录音、视频帧和聊天明文日志。

支持通过根目录 `.env` 中的 `VOICE_PROVIDER` 切换运行模式（未配置有效密钥或权重时显式返回 503，不返回伪造回复）：

**混合语音模式（适合本机识别与朗读，复用 DeepSeek）**。设置 `VOICE_PROVIDER=hybrid`，并在服务端 `.env` 配置 `DEEPSEEK_API_KEY`。直连官方接口默认 `deepseek-flash`，也可通过 `DEEPSEEK_MODEL` 指定账号支持的模型。已有兼容文本模型配置时，可以复用完整的 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`，或者配置完整的 `VOICE_LLM_BASE_URL`、`VOICE_LLM_API_KEY`、`VOICE_LLM_MODEL`。以上三种来源分别作为一组使用，独立的 VOICE_LLM 配置优先。官方 DeepSeek 通话采用非深度思考模式以控制接话延迟。运行 `workspace/local-voice/runtime/bin/python tools/local_voice/server.py`，只需要下面的 Vosk 和 Piper 权重，无需加载本地 Qwen。远程对话服务只接收对话文字、用户输入的代码片段；录音和摄像头、屏幕画面不发送给远程文字模型。未配置密钥时混合模式明确停用。密钥仅存服务端，不提交 Git。

1. **云端省钱多模态模式（推荐无显卡服务器，如 `2C2G` 节点）**：设置 `VOICE_PROVIDER=cloud`、`VOICE_API_BASE`（默认 `https://api.siliconflow.cn/v1`）、`VOICE_API_KEY`，默认调用 `FunAudioLLM/SenseVoiceSmall`（中英混合编程术语识别）与 `Qwen/Qwen2.5-Coder-7B-Instruct`；视觉画面支持通过 `VOICE_VLM_BASE_URL`、`VOICE_VLM_API_KEY`、`VOICE_VLM_MODEL`（默认 `Qwen/Qwen2.5-VL-7B-Instruct`，也可单独填智谱免费 `glm-4v-flash`）接入实时看屏/看摄像头能力。云端模式仅使用 Python 3.12 标准库，无需安装离线推理包，常驻内存小于 50 MB；内置本地静音零成本过滤、单句 15 秒上限、单 IP 每分钟限流（`VOICE_RPM_LIMIT`，默认 30）与每日配额硬熔断（`VOICE_DAILY_ASR_LIMIT=200`、`VOICE_DAILY_LLM_LIMIT=300`），服务端不调用付费 TTS（改用浏览器原生免费语音）。启动命令：`python tools/local_voice/server.py`。
2. **本机离线 CPU 模式**：设置 `VOICE_PROVIDER=local`（或 `auto` 且未配置云端密钥时自动回退），运行 `workspace/local-voice/runtime/bin/python tools/local_voice/server.py`。离线模式自带实时语音通话与打断能力（本地纯文本模型不识别画面像素，开启画面时会明确提示）。首次准备 Python 3.12 独立环境时按 `tools/local_voice/requirements.txt` 安装依赖，并下载以下权重到 `workspace/local-voice/models/`（将 Vosk 解压到同名目录）：

- [Vosk 中文小模型](https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip)
- [Qwen2.5-1.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF)，采用 q4_k_m 量化文件。
- [Piper 中文 Huayan medium](https://huggingface.co/rhasspy/piper-voices/tree/main/zh/zh_CN/huayan/medium)，下载同名 ONNX 权重与 JSON 配置。Huayan 模型卡将训练数据许可列为 Unknown，本机试验权重放在忽略目录，不随项目分发。
