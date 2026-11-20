# 知环 · 前端重做设计基线 v0.2

状态：mock 评审中（design/mock.html），未定稿。旧教务式规范作废。

## 命名
- 产品名：知环（莫比乌斯环延申；临时 logo 为环标+字标栅格图，定稿前补矢量 SVG）；全称：广州理工 · 知环编程教学平台
- 主标语：知行一面，学无止境。高校空间页头拟用「教与学，同环而行。」、云码空间拟用「没有起点，只有下一步。」（待拍板）
- 寓意：代码之梯、拾级而上（难度分级 / 进度 / 阶梯式引导）
- 定名前待办：商标 9/42 类、域名、公众号名检索（科研处）

## 参考分工
- 交互/布局：LeetCode（题库筛选、题面+代码分栏、提交历史）
- 视觉/平台感：Coursera（卡片层级、进度可视化、留白）
- 工作台实验分栏：蓝桥云课
- 英雄区科技感：华为云（仅表达，不取营销站结构）
- 色相来源：gzist.edu.cn（仅取色）

## Design tokens
| token | 值 | 用途 |
|---|---|---|
| --mt-blue-900 | #0E3477 | 顶栏/品牌/英雄区深端 |
| --mt-blue-700 | #16467C | 主按钮/激活态/英雄区中段 |
| --mt-blue-500 | #0F4B8E | 链接/hover/英雄区亮端 |
| --mt-blue-300 | #5B82A8 | 次要图标/禁用蓝 |
| --mt-blue-100 | #E4E9EF | 描边/分隔/浅底 |
| --mt-bg | #F5F7FA | 页面底色（冷灰白） |
| --mt-surface | #FFFFFF | 卡片/面板 |
| --mt-ink | #1F2937 | 正文（不用蓝写正文） |
| --mt-muted | #5B6B7A | 次级文字 |
| --mt-ok / --mt-bad / --mt-warn | #1A7F4B / #B3261E / #B26A00 | AC / WA·RE / 待核查·TLE·MLE（语义色独立于品牌蓝） |
| --mt-editor | #0B1526 | 工作台编辑器深色块（全页唯一深色记忆点） |
| --mt-radius | 8px | 卡片/按钮圆角（数据表 4px） |
| 字体 | system-ui, "PingFang SC", "Microsoft YaHei" | 正文；数字/代码 ui-monospace, Consolas |
| 间距 | 4 的倍数；页边距 32，卡片内 20 | 留白节奏反旧教务式密集 |

原则：蓝做结构与动作，不做底色；一处 bold（编辑器深色块+登录英雄区），其余安静；
数据表保持密集+tabular-nums；状态=语义色圆点+文字，不用彩色药丸堆砌。

## 动效规范
- 唯一动效点：登录页左 55% 品牌区（#0E3477→#16467C→#0F4B8E 渐变 + 上浮代码字符/微光粒子）
- 实现：纯 CSS/SVG，自托管（CSP default-src 'self'），无 GIF/视频/Lottie CDN
- 懒加载不挡首屏；prefers-reduced-motion: reduce 时静态渐变兜底
- 登录后全站无入场动效；仅反馈型微交互（hover/focus/展开）

## IA（角色 × 页面）
学生：登录 / 题库 / 工作台 / 进度（个人进度+作业完成度双 tab）/ 提交记录 / 班级（入班）/ 账号 / AI 助教（预留，"未启用"态）
教师：题库管理（本人题）/ 班级+成员 / 布置作业 / 成绩矩阵+CSV / 提交记录（本班作业范围）/ AI 管理（预留）
管理员：Django admin 入口（仅 is_staff 可见）
论文学习：独立入口（原 PaperLeet），标注"本机学习记录，不计入正式成绩"，不混入进度完成率

## 状态矩阵（每页必画）
loading（骨架）/ empty（引导行动）/ error（中文原因+重试）/ 403（无权限说明）/
服务失败（≠WA，明确"不代表你的代码错了"）/ 截止过期 / AI 未启用（503 显式态）

## 需反推的后端契约（先写 docs/API.md 再实现）
1. GET /api/v1/progress/assignments/ → [{assignment_id,title,due_at,passed,total,state}]（学生端聚合，替代前端 N×M 拼装）
2. 题库/进度列表服务端分页参数统一（page_size 可配）
3. AI 助教入口健康态：health.ai.configured 已有，前端据此渲染"未启用"
4. 题库公开预览需 display_code（展示编号 P01…）字段：现行 API.md 只有 slug，mock 已按增量字段命名，待契约评审后写入 API.md

## 保留红线（不随 UI 重做改变）
succeeded≠AC；failed=服务失败≠WA；私有测试/参考解不进前端与 mock；
浏览器本地通过≠正式成绩；权限以后端 queryset 为准；筛选状态进 hash。
