# 多模态助教验收复跑

## 300 个会话及持续运行

在项目根目录的后端虚拟环境运行以下命令。命令以当前环境的 `python` 为例，Windows 也可使用 `.\.venv\Scripts\python.exe`。每个 `--out` 需要新文件。日志仅记录合成会话序号、路由、延迟、响应码和错误类型。

```powershell
python scripts/acceptance_local.py --sessions 300 --rps 10 --duration 32 --workers 8 --out "$env:TEMP\tutor-load-300.jsonl"
```

该命令在临时目录新建 SQLite 数据库，迁移、建立合成班级及作业，并启动随机回环端口的 Django HTTP 服务。模型在该环境禁用。先逐一校验 300 个独立会话归属，再轮流请求题库、作业列表、本人学习进度与助教“我的进度”。每轮每个会话轮换业务。时长与速率应覆盖全部会话，例如 300 人、10 操作/秒至少运行 30 秒。登录态身份检查发生在测量窗口前。结果同时给出已验证和实际参与的会话数、业务操作数、漏发、失败、分路由耗时及实际速率。会话数、同时在途请求数与每秒业务操作数是三个独立指标。

生产等规格复验使用独立 PostgreSQL、Redis、worker 与 API，按部署文档配置持久化、网络与监控。为负载库取 `tutor_acceptance_` 开头的专用库名。先迁移该专用库，在测试应用同一运行环境生成合成会话文件，压测客户端通过本地端口或专用隧道访问同一套服务。会话文件包含登录凭证，仅供本次验收使用，放在当前用户的临时目录，结束后删除。分别用下列命令初始化用户、执行预热和 72 小时长测；输出文件各自独立。

```powershell
python scripts/acceptance_sessions.py --database tutor_acceptance_01 --base-url http://127.0.0.1:18764 --sessions 300 --out "$env:TEMP\tutor-sessions.json"
python scripts/acceptance_load.py --environment isolated-staging-real --base-url http://127.0.0.1:18764 --sessions-file "$env:TEMP\tutor-sessions.json" --sessions 300 --duration 60 --rps 10 --out "$env:TEMP\warmup.jsonl"
python scripts/acceptance_load.py --environment isolated-staging-real --base-url http://127.0.0.1:18764 --sessions-file "$env:TEMP\tutor-sessions.json" --sessions 300 --duration 259200 --rps 10 --workers 32 --judge-every 23 --queue-probe-every 67 --out "$env:TEMP\soak.jsonl"
```

`--judge-every 23` 每 23 个时隙用一份合成 Python 求和解答正式提交，包含一条公开用例与一条隐藏用例，轮询到 AC；超时、队列失败、非 AC 均记录错误。`--queue-probe-every 67` 每 67 个时隙送入一份版本冲突材料，轮询 AI worker 返回追问，验证真实队列与确定性兜底。两者默认 0。无付费长测可以将 AI_PROVIDER 设为 deepseek，并让该隔离环境的 worker 不持有付费密钥。参数重合时依次优先付费、判题、队列探测。正式环境和模拟环境分别传 `isolated-staging-real` 和 `isolated-staging-simulated`，这一标签由测试人员根据实际依赖填写；实际调用次数另见汇总。正式 300 并发基线先逐级 100、200 人预热，随后以 300 个会话持续至少 30 分钟并记录达到的并行度，持续运行另延长至 72 小时。按项目组约定的每人行为强度和在途并发用 `--rps` 与 `--workers` 配置，不能仅凭会话存在推断同时 300 个请求在执行。

实际启用模型是独立试验。显式在 `acceptance_load.py` 命令后追加 `--paid-every 100 --max-paid-requests 3`，表示每 100 个调度时隙最多置换一次为付费助教提问，累计最多三条。默认零付费。付费请求带一小段合成代码，经真实 API、队列、worker、模型，再通过学生实际轮询接口获取结果。记录第一个至少 12 个非首尾空白字符的正文快照或最终非空正文到达的时间，以及最终成功耗时。该启发式排除排队提示，统计的仍是“可见文本”；“首条反馈确实有教学价值”需教师对带时间戳的回答独立核定。失败、达到超时、超过 3 秒及未出首文分别体现在逐条记录及汇总中。平台只读查询延迟与模型首反馈延迟分开，零付费样本无法证明模型的 3 秒指标。独立评估网站设计目标时可显式设置 `--first-text-target-ms 5000`，另存结果。

长测每个请求完成即落盘；轮到的会话还在请求、客户端并行度耗尽或调度器错过时隙都会记录漏发。日志末尾缺少 `summary` 表示中途退出。退出码 1 表示出现业务错误、漏发、未覆盖全部会话或付费首文超时。正式记录另外留存起止时间、版本、数据库和 worker 规格、CPU/内存、队列长度、服务重启与告警数据。未启用判题或队列开关的模板仅覆盖只读业务；ASR、真实模型并发、摄像头和浏览器耗时另行测量。项目书以 300 人、3 秒、72 小时验收，先与项目组签定“响应”的终点、分位数和失败处理。3000 在线与 5 秒为另一组设计目标。

## 教师盲评与分组

建议正式盲评至少 200 条独立案例（同一题目或学生的近似案例留在同一分组）。评测集管理员给每个脱敏案例分配固定 sample_id，独立保存学生看到的题面、选区、公开记录、截图或转写。两名教师只看这些输入，各标注意图、证据是否足以定位知识点、可以接受的知识点及简短理由，分歧由第三人裁定。先封存输入包和金标哈希，再运行待验收版本，独立导出模型返回的 diagnosis 原值并与 sample_id 关联。评测数据与评分结果分开保管。按语言、模态组合、证据充分程度和难易分层；报告每一分组样本数。推广前另备未见测试集，避免反复围绕同一批题调优。

仓库提供四个有意混入错误与拒答的合成案例来验算口径。分别复制金标、预测、教师复评三份模板。三者均为 UTF-8、每行一条 JSON。诊断字段按版本取 `backend/school/tutoring.py` 中 INTENTS 与 CONCEPTS 的稳定英文枚举。证据充分时给出至少一个可接受的概念，证据不足时填空列表。模型错误、记录缺失和降级都须保留在样本分母。predictions 文件允许缺少个别 ID；所有都失败时可逐行记录 `{"sample_id":"相应ID","diagnosis":null}`。

```powershell
python scripts/score_tutor.py --gold docs/templates/tutor_gold.example.jsonl --predictions docs/templates/tutor_predictions.example.jsonl --reviews docs/templates/tutor_reviews.example.jsonl --out "$env:TEMP\tutor-scores.json"
```

- 意图准确率是意图正确数除以全部案例。意图精确率只以有效输出为分母，意图覆盖率是有效输出占全部案例的比例。目标 85% 对应准确率。
- **诊断精准度 ≥80%**。分母是系统实际给出诊断的全部案例（包括证据不足时乱猜、未复核、结构错误但断言了诊断）；分子要求命中教师金标的概念，实际有引用证据，且双教师复评确认“诊断正确”与“所引用证据正确”。未复核的断言留在分母，不能计正确。
- 覆盖率是可诊断案例中系统有给出诊断的比例；另报可诊断案例漏报数与漏报率、正确诊断数/可诊断案例数、材料不足时正确追问的比例。意图识别和诊断精准度分开报告。分母为零时结果为 null。
- 复评时两位教师各看该案例的原始材料、实际回答、引用及下一步，独立填写 diagnosis_correct、evidence_correct、actionable、hint_level_correct 四个布尔值，使用不含个人信息且不同的 reviewer 编号。有不一致时由项目组复核，并填 adjudication，包含最终评判、reviewer 和 rationale。未裁决、缺复评均不进入正确分子。反馈可执行性与提示等级符合率以已完成双评/裁决数为分母，覆盖人数也应一起看。少于 200 条、未双评、使用模板结果均不能代表项目达标。
- 同一题目可放入只给文字和给匹配多模态两种条件，用同一个 pair_id，variant 分别写 text、multimodal；同一对每种条件一次，教师按各自提供的证据判断。脚本保留逐对输出，并报告整体、模态、语言和“语言 × 模态”组的分子及分母。同步记录模型版本、评测数据快照、盲评轮次和三个输入文件哈希。
- 四条合成例的意图准确率为 4/4；两次断言里有一次证据和诊断都正确，精准度 1/2；两个可诊断样本中系统只给了一次诊断，覆盖率 1/2。示例数据、模拟评委、离线演算不构成真实教学验收。
