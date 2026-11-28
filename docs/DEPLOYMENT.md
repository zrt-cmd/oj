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
docker compose --profile ai up -d --build init api ai-worker web
```

打开首页、高校空间或云码空间右下角的知环折环。访客可以问站点用法，登录后可查询本人的班级、作业及进度，发送选中代码、运行结果、正式评测结论或截图。回复会随模型输出逐步更新。模型配置关闭时业务查询依然可用。一次最多排队两条付费消息，每账号滚动 24 小时最多 100 条。新对话清空当前窗口，服务端保存问题、文本证据与回答；截图暂存至 Worker 领取时即清除。旧的排队任务可由管理员运行 `python manage.py recover_tasks` 处理。语音、课程知识检索与规模压测属于后续阶段。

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
