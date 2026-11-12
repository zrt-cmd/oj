# C 判题集成计划（基于 B 分支）

目标：保留 B 的题库、运行接口、资源统计和成绩协议，完成 C 的沙箱结果校验、整份提交时长边界、状态日志和真实栈验证。

边界：只修改 C 的判题适配器、judge/run 任务、Compose、相关回归及 C 专用文档；不改 B 的模型、迁移、服务、接口、成绩和共享部署文档。

## 1. 沙箱结果与任务边界

- [x] 在 `backend/school/tests/test_judge.py` 增加回归：Accepted 缺 stdout/exitStatus、非法资源值、未知状态必须是服务失败；整份提交超时不能留下假 verdict。
- [x] 先运行并确认失败，再修改 `backend/school/judging.py`，保留 B 的 `time_ms`、`memory_kb` 和 report 字段。
- [x] 在 C 专用任务回归中覆盖 run_code 的异常响应和条件写回；修改 `backend/school/tasks.py` 的 judge/run 部分，不碰 AI 任务。

## 2. 本地真实栈与 B 数据联调

- [x] 运行 `python scripts/check_project.py`，确认迁移、后端和前端检查通过。
- [x] 在 Docker Linux 环境重建 API/worker/judge，应用 B 的 `0002/0003` 迁移；用本地演示题验证正式 AC/WA/TLE/MLE/RE/OLE 与独立运行。
- [x] B 受限题包已交接；本地运行 `verify_mvp_problems`，并通过 API 逐题提交参考程序与错解；UUID 和脱敏结果见 `JUDGE_VALIDATION_C.md`。
- [ ] 做 Redis/worker/judge 故障、沙箱隔离、备份恢复和目标 Linux/HTTPS 验收；仅把实际通过项记录为通过。
