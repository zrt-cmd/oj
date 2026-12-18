# 启动与部署

## 完整开发环境

使用支持 Linux 容器与 cgroup 的 Docker Engine / Docker Desktop（Windows 需要正常的 WSL2 Linux 引擎）。在仓库根目录：

```bash
python scripts/init_env.py
docker compose up --build -d
docker compose exec -e DEMO_PASSWORD="本机.env里的DEMO_PASSWORD" api python manage.py seed_demo
docker compose cp /受限路径/pilot_pack.json api:/tmp/pilot_pack.json
docker compose exec -e MVP_PASSWORD="本机.env里的MVP_PASSWORD" api python manage.py seed_mvp --pack /tmp/pilot_pack.json
docker compose exec api python manage.py import_paperleet --owner teacher
```

`seed_mvp` 创建 10 道试点题、2 名教师、30 名学生和 2 个班级，可重复执行且不重置已有密码。私有测试/参考程序通过受限题包 `--pack` 传入，不写入镜像或仓库。真实验收需把题包复制到 judge-worker 后执行：

```bash
docker compose cp /受限路径/pilot_pack.json judge-worker:/tmp/pilot_pack.json
docker compose exec judge-worker python manage.py verify_mvp_problems --pack /tmp/pilot_pack.json
```

Windows PowerShell 也可按根 README 的安全读取方法传入演示密码，不要把真实密码写进共享终端记录。

访问 <http://127.0.0.1:8080/> 进入知环双空间，旧工作台在 <http://127.0.0.1:8080/school/>，管理后台在 <http://127.0.0.1:8080/admin/>。本机开发账号为 admin、teacher、student，初始密码取本机 `.env` 的 `DEMO_PASSWORD`，反复运行 seed 不重置已有账号密码。只有开发模式允许 seed。

双空间的真实浏览器回归使用本机 Compose 和上述开发账号，以及内置 A+B 样题。在 PowerShell 中运行：

```powershell
$env:SPACES_REAL = '1'
$env:E2E_BASE_URL = 'http://127.0.0.1:8080'
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd --prefix web run test:e2e -- spaces-real.spec.ts
```

该用例会在本地开发库创建带“双空间”前缀的班级和作业，并生成若干正式提交。请使用开发数据库。

`init` 自动迁移并收集后台静态资源。Compose 中 API 与两个 worker 共用 PostgreSQL；Redis 使用 AOF。judge 没有主机公开端口，仅 judge-worker 访问。

升级多语言评测时使用 `docker compose up -d --build judge judge-worker api web`，同时更新工具链镜像与调用端。judge 镜像构建需要访问 Debian、npm、Maven Central 和基础镜像仓库。网络受限时，可先单独构建 judge，用 `--build-arg DEBIAN_MIRROR=https://mirrors.huaweicloud.com` 和 `--build-arg MAVEN_REPOSITORY=https://mirrors.huaweicloud.com/repository/maven` 选用镜像源。编译产物缓存在 judge 自身的共享内存中，Compose 为其配置 256 MB，遗留文件十分钟后过期。

语言基线为 Python 3.12、C17、C++20、Java 17、Node.js 22、TypeScript 5.7、Go 1.19、Rust 1.63（2021 版）、C# 12（.NET 8）及 Kotlin 2.1。所有语言读取标准输入并输出到标准输出。Java 入口为 `Main`，Kotlin 使用 `Main.kt` 顶层 `main`，JavaScript 使用 CommonJS，TypeScript 编译为 CommonJS。运行阶段使用题目给定的资源限制，编译阶段单独计时和限制内存。

## 实际流程验证

1. teacher 登录，确认试点班级和多题作业存在；用 `seed_mvp` 的 `teacher1`/`teacher2` 可核对 10 道题。
2. student 登录，选择 A+B，提交 `print(sum(map(int, input().split())))`，应最终 AC。
3. 提交 `print(0)`，应 WA；提交死循环，应 TLE；运行公开样例或自定义输入应返回真实输出，但不增加进度/成绩。
4. 用第二个学生账号尝试读取前者的提交/运行，应该 404/无权限；学生访问成绩汇总应 403。
5. teacher 打开作业成绩汇总，核对通过题数、两位小数分数和待核查标记，下载 CSV 与页面数值一致。
6. 请求 AI 提示：默认返回 503，且不创建任务；配置后返回真实模型响应。

使用内置 A+B 题和开发账号重复执行十语言验收。用例会向开发库写入运行及提交记录。

```powershell
$env:JUDGE_LANGUAGES_REAL = '1'
$env:E2E_BASE_URL = 'http://127.0.0.1:8080'
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd --prefix web run test:e2e -- judge-languages.spec.ts
```

以上流程按 [v1.4 判题文档](MVP版本项目分配（三人真实判题）.md) 的 J1–J8 记录责任人、执行日期、代码提交号、环境、步骤、提交 UUID 和证据位置；未真实执行的项目只能记“未验证”。

沙箱镜像提供上述语言工具链及其标准库，运行期间不安装第三方依赖。若添加 PyTorch 算法题，先建立可信调用与评分协议。不能把 Django 或模型密钥环境带进沙箱。

## 模型配置

在不入库的 `.env` 中设置 `AI_PROVIDER=deepseek`、`AI_BASE_URL=https://api.deepseek.com`、`AI_MODEL=deepseek-flash` 与管理员自己的 `AI_API_KEY`。Worker 只允许这个官方模型和地址。Compose 将密钥只注入 AI Worker。更换密钥后重新创建此进程，前端无需重新构建。

修改后重建相关服务环境：

```bash
docker compose --profile ai up -d --build init media-cache api ai-worker web
```

打开首页、高校空间或云码空间右下角的知环折环。访客可以问站点用法，登录后可查询本人的班级、作业及进度，发送选中代码、运行结果、正式评测结论或截图。回复会随模型输出逐步更新。模型配置关闭时业务查询依然可用。一次最多排队两条付费消息，每账号滚动 24 小时最多 100 条。新对话清空当前窗口，服务端保存问题、文本证据与回答；截图暂存至 Worker 领取时即清除。旧的排队任务可由管理员运行 `python manage.py recover_tasks` 处理。语音转写配置见下节，规模与长稳测试可按[助教验收复跑](TUTOR_ACCEPTANCE.md)执行。

### 教师审核课程知识卡

运行数据库迁移至 `school.0007_course_knowledge` 后，平台管理员可为任课教师启用后台登录，并授予草稿查看、添加、修改权限。负责审核的教师还需要 `school.publish_courseknowledgecard` 权限。查看历史版本使用 `school.view_courseknowledgeedition`。

1. 任课教师在 Django 管理后台进入「课程知识卡草稿」，选择自己教授的班级，填写标题、检索词和教学内容。检索词可写成「下标、边界、越界」。保存后仍为草稿。
2. 审核教师核对正文和适用班级，在列表勾选卡片，执行「审核并发布所选草稿」。首次发布生成 v1。修改草稿后重新审核生成 v2，旧版本保留；内容相同的重复发布沿用现有版本。
3. 学生从该班作业进入练习后提问。助教在本班已审核卡片的最新版本中按关键词检索，最多传入两张。模型采纳有效候选时，回答末尾附上冻结的标题、版本和卡片正文，历史回答继续引用当时的版本。个人自由练习可获得通用知识点提示。教师看板只展示最近 30 天、仍在本班的成员围绕本班作业产生的汇总。

提示深度可选「自动」。学生问「下一行怎么写」时，只要材料清楚，各级均可先给出局部写法。对已有诊断追问时，同一题目、作业和代码版本内的解释可从概念点拨逐级加深到验证方法和局部定位，最高三级。手选等级优先。共享画面随问发送的运行记录须与当前编辑器的代码、题目和语言一致。手动附上历史记录时仍会检查版本。遇到有明确差异的代码版本，助手向模型标记历史版本并省略旧的诊断细节，提示等级重新起算；没有版本信息的历史仅供理解对话。

### 语音与 50 元共享额度

已登录用户向 `POST /api/v1/assistant/transcribe/` 上传 multipart 字段 `file`（16 位 PCM WAV，最长 30 秒，最多 1,000,000 字节）。API 入队后立即返回 HTTP 202、`{"id":"…","status":"queued"}`。前端约每 800 毫秒查询 `GET /api/v1/assistant/transcribe/<uuid>/`。排队或处理中返回 queued 或 running，成功返回 succeeded 及 text。只有发起账号能查询，跨账号和过期均返回 404。用户可先校订转写再发送。失败或超时时可重新录音或输入文字。

Compose 的 AI profile 启动独立 `media-cache`，仅通过内部网络向 API 与 AI Worker 提供服务，/data 使用 tmpfs，无端口映射，关闭快照和 AOF。独立启动 Django 时需配置专用的 `ASSISTANT_MEDIA_REDIS_URL`；未配置、连接失败、快照或 AOF 开启时媒体接口返回 503，普通页面、文本及判题仍可使用。已有部署使用 `docker compose --profile ai up -d --build` 创建此服务、更新 API、worker 和网页。此前已写入持久化 Redis AOF、快照、备份或 PostgreSQL WAL 的旧媒体，应按学校保留与备份到期策略管理；更新代码不会追溯清理历史介质。

任务消息仅含随机编号。专用内存库里的原始 WAV 最长保存 20 秒，由 AI Worker 原子领取并删除；仅处理期间经 HTTPS 送往官方 ASR 服务。结果和归属在完成后最多保留 45 秒以支持轮询重试，失去 worker 的状态记录最长 90 秒后过期。默认 nginx 将受限的 1 MiB 上传体置于内存缓冲；如另设代理、调试抓包或备份系统，应确认其录制策略。用户主动确认并发送的转写文字属于聊天记录。历史版本将截图在业务库排队，即使当前行已经清除，数据库日志、WAL、快照与备份也可能包含此前图像，需单独关注其保留期限。

同一业务库的新版 Worker 共享 50 元累计上限。Flash（含图片、旧提示）在 HTTP 调用前保留一次最坏成本的金额，并按接口返回的终态 token 用量、峰时未命中价（输入 2 元/百万、输出 8 元/百万）保守结算。未取得终态用量或调用中断时保留全部预留。ASR 按刊例价 0.78 元/小时、向上取整的秒数预扣。余额不足拒绝新调用。账本不会随刷新、重启或日期变更清零。检查额度：

```bash
docker compose exec api python manage.py shell -c "from school.models import AIBudget; print('已占用（元）', AIBudget.objects.get(pk=1).reserved_or_spent / 1_000_000)"
```

该上限从迁移建账后计算，适用于所有连接同一数据库并经新版网关发送的请求。既往账单、其他程序或其他独立数据库复用同一密钥的费用需在 DeepSeek 控制台单独核对。重建或恢复到旧数据库会回退账本。验收期间保持数据库及价格基线稳定，使用独立密钥，并核对官方用量记录。项目组变更模型、价格或 max_tokens 后需要重新评估预留上界。[模型价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [语音识别](https://api-docs.deepseek.com/zh-cn/guides/asr/)

## 故障检查

```bash
docker compose ps
docker compose logs --tail=100 api judge-worker judge ai-worker
docker compose exec api python manage.py recover_tasks --minutes 15
```

recover_tasks 仅在确认服务状态后标记陈旧任务失败，不直接重新执行未知状态的代码。不要对仍正常运行的长任务滥用恢复命令。

## 正式上线前

配置正式域名、HTTPS、`DJANGO_DEBUG=0`、允许的 Host 和 CSRF Origin、仅受控反向代理可达 API、更换演示账号并关闭演示数据。当前 nginx 配置用于本机 HTTP 开发；需要自行配置 TLS 入口并正确传递受信任的 HTTPS 协议信息。DEBUG 关闭后安全 cookie 需要 HTTPS。

判题机应放在独立 Linux 主机/虚拟机；验证 namespace、cgroup、无外网、文件系统与运行时限制。根据真实程序资源消耗设置 worker 数、沙箱并行数和主机配额，压测后才能承诺容量。

业务侧每用户未完成额度：`MAX_UNFINISHED_SUBMISSIONS`（默认 5）与 `MAX_UNFINISHED_RUNS`（默认 3）；提交/运行频率另有 DRF 限流。API 与 worker 共用 `judge` 队列，运行与正式提交会互相竞争并发槽位，正式交付前按实际负载调整 worker 并发和额度。

公网入口还需补边缘限流、日志告警、任务队列/worker 监控、数据库备份与恢复演练。DRF 默认单机缓存限流只是开发基线，不是分布式防刷保证。

数据库备份示例（应由运维保存到受限位置；不进入 Git）：

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup.sql
```

在独立测试数据库验证恢复，确认后再把该备份流程纳入学校运维。
