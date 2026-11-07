# 启动与部署

## 完整开发环境

使用支持 Linux 容器与 cgroup 的 Docker Engine / Docker Desktop（Windows 需要正常的 WSL2 Linux 引擎）。在仓库根目录：

```bash
python scripts/init_env.py
docker compose up --build -d
docker compose exec -e DEMO_PASSWORD="本机.env里的DEMO_PASSWORD" api python manage.py seed_demo
docker compose exec api python manage.py import_paperleet --owner teacher
```

Windows PowerShell 也可按根 README 的安全读取方法传入演示密码，不要把真实密码写进共享终端记录。

访问 <http://127.0.0.1:8080/school/>，管理后台 <http://127.0.0.1:8080/admin/>。演示账号 admin、teacher、student；初始密码取本机 `.env`，反复运行 seed 不重置已有账号密码。只有开发模式允许 seed。

`init` 自动迁移并收集后台静态资源。Compose 中 API 与两个 worker 共用 PostgreSQL；Redis 使用 AOF。judge 没有主机公开端口，仅 judge-worker 访问。

## 实际流程验证

1. teacher 登录，确认试点班级和第一份作业存在。
2. student 登录，选择 A+B，提交 `print(sum(map(int, input().split())))`，应最终 AC。
3. 提交 `print(0)`，应 WA；提交死循环，应 TLE。
4. 用第二个学生账号尝试读取前者的提交，应该 404/无权限。
5. 请求 AI 提示：默认明确显示未配置；配置后返回真实模型响应。

沙箱镜像只提供 Python 标准库。若添加 PyTorch 算法题，先建立可信调用/评分协议，再在运行时镜像安装锁定 CPU 依赖。不能把 Django 或模型密钥环境带进沙箱。

## 模型配置

在不入库的 `.env` 中设置 `AI_PROVIDER=compatible`、`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`。`AI_BASE_URL` 应为兼容接口的版本根路径，例如包含 `/v1` 的地址，适配器会附加 `/chat/completions`。只使用你们有权调用的模型服务。

修改后重建相关服务环境：

```bash
docker compose up -d --force-recreate api ai-worker
```

首版没有 RAG、模型微调、语音识别或表情分析，不会用提示词接口冒充完整多模态功能。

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

公网入口还需补边缘限流、日志告警、任务队列/worker 监控、数据库备份与恢复演练。DRF 默认单机缓存限流只是开发基线，不是分布式防刷保证。

数据库备份示例（应由运维保存到受限位置；不进入 Git）：

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backup.sql
```

在独立测试数据库验证恢复，确认后再把该备份流程纳入学校运维。
