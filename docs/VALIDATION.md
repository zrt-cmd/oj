# 骨架验证记录

验证日期：2026-11-07。此记录只描述已执行的检查，不等同于项目结题或上线验收。

## 已验证

- Python 3.12 环境成功安装锁定的后台依赖。
- Django 系统检查、初始迁移和迁移漂移检查通过。
- 16 项后台回归通过，覆盖会话/CSRF、角色与班级访问隔离、私有测试保护、提交快照/去重、作业截止、异常输入、队列故障、AI 禁用状态、沙箱请求限制与重复任务领取。
- 原版前端的题库、导航、随机练习、本地草稿与任务状态检查通过。检查进程使用独立 Vite 缓存，避免影响开发服务器。
- 学校模式 TypeScript/Vite 构建通过。
- npm audit 未报告已知漏洞。依赖已在当前 lockfile 中固定，后续升级后需重新检查。
- Playwright 在本机 Chrome 验证教师登录、建班、发布作业，学生登录、通过班级码加入、提交、结果查询与测试数据权限；桌面和 390px 移动宽度未发现横向溢出。
- 浏览器实测使用 API-only / SQLite 模式；提交后正确显示队列不可用，未将该路径伪装为真实沙箱 AC。
- `docker compose config --quiet` 配置校验通过。

## 尚未验证

本机 Docker Desktop 在初始化 `dockerInference` 时崩溃，Linux 引擎未就绪。因此未实际构建/启动完整 Compose，也未进行真实 PostgreSQL/Redis/go-judge 的 AC、WA、TLE、内存、网络隔离或进程限制验收。

AI 默认禁用，未配置/调用收费模型，未验证真实模型生成质量。

没有进行 300 人负载、72 小时稳定性、3 秒响应、备份恢复、正式 HTTPS 或教学对照实验。项目书的这些指标仍是后续研发/验收任务。

## 团队复现

按 README 初始化开发环境，运行 `python scripts/check_project.py`。启动开发服务器后，安装 Chrome 并运行：

```bash
npm --prefix web run test:e2e
```

浏览器回归会在开发数据库创建带回归前缀的班级/作业和示例提交。不要针对正式教学数据库运行。截图与失败 trace 保存在被 Git 忽略的 artifacts / test-results 目录。

完整服务链按 `docs/DEPLOYMENT.md` 在可用 Linux Docker 环境实测，成功后追加新记录，不能删除未覆盖范围来制造通过结论。
