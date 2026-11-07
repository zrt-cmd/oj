# PaperLeet 来源与改造范围

本项目以 MIT 许可的独立离线版作为合法可再分发的基础，而非复制官网私有后端。

- 上游：<https://github.com/Hongyang-Du/PaperLeet>
- 固定提交：`d880235a9155edf76d32f6bb1be0b0c7405cfdbf`
- 引入日期：2026-11-07
- 原始许可证：根目录 `LICENSE`，保留 `Copyright (c) 2026 PaperLeet contributors`。
- 原版说明保存在 `docs/upstream/README.md`、`docs/upstream/README.zh-CN.md`。
- 官网公开前端仓库：<https://github.com/PaperLeet/paperleet.github.io>。本项目没有引入其无明确许可的新增网站代码，也不包含 `PaperLeet/backend` 私有实现。

保留内容：原版 React/TypeScript 练习界面、算法练习题包、测试和可视化、CLI、本机练习工具、题库导出与来源记录。当前导出包含 58 篇论文、78 个练习模块；原版 README 中部分计数未随题库更新，以导出内容为准。

新增内容：Django/DRF 教学后台、PostgreSQL 模型、Redis/Celery 任务、go-judge 适配器、AI 接口、教学工作台、Compose、团队文档和项目级测试。

根目录 `LICENSE` 继续适用于本仓库新增代码。第三方组件和题包引用遵守各自许可、署名与来源要求。本项目新增部分不代表 PaperLeet 官方作品，也不声称独占原始开源内容。

## 更新策略

本仓库从上述快照建立自己的开发历史。不要自动覆盖团队代码或拉取官网主仓全部内容。
上游可作为只读 remote 添加：

```bash
git remote add upstream https://github.com/Hongyang-Du/PaperLeet.git
git fetch upstream
```

由维护者比较需要的变化、核实许可后，开独立分支适配，运行全部检查，再合并。原版 GitHub 自动同步和星数统计 workflow 已停用，防止它们对团队仓库执行无关更新。
