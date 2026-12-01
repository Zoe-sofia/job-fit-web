# 分析契约 `job-fit@1.4.0`

本文是 OfferFit 的**唯一口径来源**。`engine.js`（本地引擎）与 `app.js`（AI 模式结果归一化）都必须遵守它；改口径必须同时改本文与 UI 文案。

> 为什么要有这份文档：同一份简历，不同工具给出 68、72、85 三个分，用户无法判断该信谁。把规则写死并公开，分数才可复核、可争论、可改进。

> 1.4.0 相对 1.3.0 有两处变化：① 新增 `scoreRange`（匹配区间）与 `confidenceMeta`（置信度档位与原因），`confidence` 的含义从「维度权重覆盖」升级为「证据置信度」（见第六节）——这是**口径变化**，故升 minor；② 新增同义词 / 技能层级与 `overrides`（手动修正解析结果），只影响技术维度的判定精度，不改加权与封顶公式。旧字段一个未删，`scoreRange` / `confidenceMeta` 缺失时按旧结果降级渲染。

---

## 一、输入

| 字段 | 必填 | 说明 |
|---|---|---|
| `job.title` | ✓ | 岗位名称，用于职业方向维度与头衔相似度 |
| `job.company` | ✓ | 公司名称，仅用于展示与风险提示 |
| `job.location` | ✓ | 工作地点，与期望城市比对 |
| `job.salary` | ✓ | 薪资范围，与期望月薪比对 |
| `job.description` | ✓ | JD 原文，要求项拆解的主要来源 |
| `job.companySize` `expRequirement` `eduRequirement` `skillsRequired` `benefits` `industry` `sourceUrl` `legalEntity` | — | 选填，显著提升判定精度 |
| `resume.text` | ✓ | 简历纯文本（PDF/DOCX 已在浏览器端提取） |
| `prefs.city` `prefs.salary` | — | 求职偏好，缺失时对应硬性条件为 `unknown` |
| `options.dims[]` | — | 维度权重与启用状态，默认见下 |
| `options.thresholds` | — | 结论阈值，默认 75 / 60 / 45，必须严格递减 |
| `options.hard{}` | — | 五项硬性条件的开关，默认全开 |
| `options.masked` | — | 简历是否已脱敏（仅影响 `meta`，不影响分数） |
| `perspective` | — | 分析视角：`candidate`（默认，求职者）/ `interviewer`（面试官）。**只影响建议的组织方式，绝不参与打分** |
| `overrides` | — | 手动修正的简历解析字段：`years`（年限）、`edu`（学历，"未识别" 表示清空）、`city`（城市）、`skills`（确认具备）、`skillsOff`（确认不具备）。**只覆盖解析结论，不改简历原文**，见第十节 |

## 二、四个维度与默认权重

| key | 名称 | 权重 | 衡量什么 |
|---|---|---|---|
| `technical` | 技术技能 | 30 | JD 要求项在简历中是否有**实践证据**（区分「实做 / 只有名词 / 缺失」） |
| `experience` | 经验匹配 | 25 | 年限、职责深度、行业与业务场景相似度 |
| `behavior` | 协作特质 | 15 | JD 中的软性要求（跨部门协作、主动性、抗压等）是否有对应证据 |
| `career` | 职业方向 | 30 | 岗位头衔与简历轨迹的相似度 + 行业一致性 |

权重可在界面上修改，但**总和应为 100**；不修改则使用上表默认值。

## 三、加权与归一化

```
已知权重 = Σ 权重(该维度分数 ≠ null)
加权分  = Σ(维度分 × 权重) / 已知权重
```

**按已知权重归一化**，而不是固定除以 100：当某维度因证据不足而无法评分时，它不进入分母，避免「没写软技能 → 总分被无端拉低」。代价是置信度会下降，见第六节。

技术维度的原始覆盖率 `coverage = (matched + partial × 0.5) / total`，其中 `matched` 的判定包含三层：关键词是否出现 → 是否带使用场景 → **技能层级是否达到 JD 要求**（差 ≥2 级降为 `partial`，见第十节）。同义词与等价写法在比对前先归并，避免「写了 Data Analytics 但 JD 写数据分析」被判缺失。

若所有维度都无法评分（`已知权重 = 0`），`overallScore = 0`，`unconstrainedScore = null`。

## 四、硬性条件（闸门，不参与加权）

| key | 判定依据 | 可能状态 |
|---|---|---|
| `location` | 岗位地点 vs 期望城市 | pass / flag / fail / unknown |
| `experience` | 简历年限 vs JD 年限要求 | pass / flag / fail / unknown |
| `education` | 简历学历 vs JD 学历门槛 | pass / flag / fail / unknown |
| `skills` | 核心技能覆盖率 | pass / flag / fail / unknown |
| `salary` | 岗位薪资 vs 期望月薪 | pass / flag / fail / unknown |

- `pass` 满足；`flag` 存疑（需人工确认，如年限临界、地点跨城）；`fail` 明确不满足；`unknown` 信息不足。
- **只有 `fail` 触发封顶**，`flag` 与 `unknown` 不封顶（但会进入风险提示）。

## 五、封顶规则（核心）

```
匹配度 overallScore = min(round(加权分), 44)    当任一硬性条件 fail
匹配度 overallScore = round(加权分)             否则
```

三条必须同时成立：

1. 上限为 **44**，不是 0——简历可能在其他维度很强，不该被判「毫无希望」。
2. **只降不升**：加权分 27 时保持 27，不会被抬到 44。这一点极易写错（早期版本曾用固定值替换，导致低分被抬高）。
3. **不采信模型自报的分数**：AI 模式下模型可能返回 `overallScore`，一律丢弃，用本地维度分重算封顶。硬性条件的 `pass / flag / fail` 同样以本地规则为准（`engine.resolveHardConstraints`，本地为空时才回退模型结果）——模型漏判 `fail` 不得让封顶失效，否则会出现「分数未封顶、文案却写着已封顶」的自相矛盾。

### 副评分 `unconstrainedScore`

同一套全维度加权，**不施加封顶**：

```
unconstrainedScore = round(加权分)
```

用途：回答「如果不卡硬门槛，实际水平如何」。两个分数并列展示，让用户看到「能力够但门槛不符」与「能力本身就不够」的区别。

`scoreMeta` 记录本次计算的全部中间量：

```json
{
  "contract": "job-fit@1.4.0",
  "capMode": "min",
  "hardCapApplied": true,
  "hardCap": 44,
  "hardFail": ["工作地点"],
  "unconstrained": {
    "basis": "all-dims",
    "score": 58,
    "includedKeys": ["technical", "experience", "behavior", "career"],
    "includedLabels": ["技术技能", "经验匹配", "协作特质", "职业方向"],
    "excludedKeys": [],
    "effectiveWeight": 100
  }
}
```

## 六、结论、置信度与匹配区间

| 分数区间 | `verdict` | 中文 |
|---|---|---|
| ≥ 75 | `strong` | 强匹配 |
| ≥ 60 | `good` | 良好 |
| ≥ 45 | `moderate` | 一般 |
| ≥ `max(30, 一般阈值 − 15)` | `weak` | 偏弱 |
| < 上述值 | `poor` | 不匹配 |

默认阈值下即 30。该下限随「一般」阈值联动，且不会低于 30。

### 6.1 置信度 `confidence`（0–100）

**置信度不是「AI 有多自信」，而是「这个分数有多少证据支撑」**。三项来源，权重合计 100：

| 来源 | 份额 | 触发条件（不满足即扣分） |
|---|---|---|
| 维度权重覆盖 | 26 | 已知权重 100（16）+ 至少 3 个维度可评分（10） |
| 规则命中面 | 30 | JD 可拆解要求 ≥ 6 项（16）+ 带实践证据 ≥ 2 项且覆盖率 ≥ 60%（14） |
| JD 完整度 | 28 | 含任职要求段落（10）+ 写明年限（8）+ 标注学历（6）+ 填了技能筛选（4） |
| 简历完整度 | 16 | 识别到年限（8）+ 学历（4）+ 城市（4） |

`confidence = Σ 满足项的份额`，缺失项逐条写入 `confidenceMeta.reasons`。四个维度全部可评分、字段齐全、命中充分 → 100；只有一句话的简历 + 一句话的 JD → 30 上下。

档位：

| `confidenceMeta.level` | 条件 | 文案 |
|---|---|---|
| `high` | ≥ 82 | 高置信度 |
| `medium` | ≥ 58 | 中置信度 |
| `low` | < 58 | 低置信度 |

低置信度必须在求职者视角的「投递建议」与面试官视角的「风险点」里各出现一条，指出「先补信息再看分」，不允许只降低数字、不做解释。

### 6.2 匹配区间 `scoreRange`

```
不确定度 width = clamp(round(4 + (100 − confidence) × 0.19), 4, 22)
low  = max(0, overallScore − width)
high = min(100, overallScore + width)
若硬性条件封顶：high = min(high, 44)
```

- 区间**必须包含**单点分：`low ≤ overallScore ≤ high`。
- 证据齐全时约 ±4，证据稀薄时可达 ±22；区间过宽本身就是「别太当真」的信号。
- 封顶时上界不超过 44，与第五节口径一致；具体值见 `unconstrainedScore`。

### 6.3 表述红线

任何展示分数的地方（结果区、记录详情、Markdown 报告、Excel 导出、页脚）都必须能看出：**这是基于规则的匹配提示，不是录用概率，也不预测面试结果**（`scoreNote` 字段 + 页脚固定说明 + 结果区常驻一行）。

### 6.4 结果区的信息层级（渲染契约）

分数、区间、置信度、封顶这四件事各有归属，**同一事实只在一个位置出现**。渲染层按四层排布：

| 层 | 回答的问题 | 承载元素 | 数据来源 |
|---|---|---|---|
| L1 结论 | 能不能投 | 档位徽章 + `recommendation` 一句话 | `verdict` / `recommendation` |
| L2 读数 | 多少分、有多准 | 环形单点分；「匹配区间」与「综合评分（不封顶）」两张等宽读数卡 | `overallScore` / `scoreRange` / `unconstrainedScore` |
| L3 依据 | 为什么这样、差在哪 | 「区间与置信度的依据」列表（`confidenceMeta.reasons`）+「主要差距」标签（硬性未通过项在前，缺技能补齐，最多 4 个） | `confidenceMeta` / `hardConstraints` / `skills` |
| L4 口径 | 这些数的性质与来源 | 一行脚注：`scoreNote` + 引擎/脱敏 | `scoreNote` / `meta.engine` |

由此产生的硬约束：

1. `summary` **不复述**分数、匹配区间、置信度百分比、封顶值与免责句，只写 1–2 句判断依据；上述数字一律由 L2 渲染。
2. 免责句只出现在 L4 与页脚，不得在 `summary`、`recommendation`、`confidenceMeta.desc` 中重复。
3. `unconstrainedScore` 与 `overallScore` 相等（未触发封顶）时，第二张读数卡收起，不重复展示同一个数字；只剩一张卡时改为一行式读数条。
4. 徽章只留一枚置信度标签，形如「中置信度 · 58%」；不再并列「置信度 58%」与「中置信度」两个徽章。
5. AI 模式拿到模型返回的 `summary` 后按上述规则做确定性收口（丢复述句、最多两句、超长截断），不使用模型的分数自评。

这些是**渲染约束**，不改变任何评分。

## 七、输出结构

```json
{
  "overallScore": 44,
  "unconstrainedScore": 58,
  "scoreMeta": { "...": "见上" },
  "confidence": 72,
  "confidenceMeta": { "level": "low", "label": "低置信度", "tone": "bad", "weightCoverage": 85, "reasons": ["JD 未写明经验年限", "简历未识别到学历"], "rangeWidth": 9 },
  "scoreRange": { "low": 35, "high": 53, "width": 9 },
  "scoreNote": "分数是「基于规则的匹配提示」，不是录用概率，也不预测面试结果。",
  "verdict": "moderate",
  "recommendation": "一句话结论",
  "summary": "1–2 句判断依据（不含分数 / 区间 / 置信度 / 封顶值）",
  "dimensions": [{ "key": "technical", "label": "技术技能", "score": 62, "weight": 30, "note": "…", "evidence": ["…"] }],
  "hardConstraints": [{ "key": "location", "label": "工作地点", "status": "fail", "detail": "…" }],
  "strengths": ["…"],
  "gaps": ["…"],
  "risks": ["…"],
  "fitPoints": [{ "req": "JD 要求", "ev": "简历证据" }],
  "skills": [{ "name": "Vue", "status": "matched|partial|missing", "jdLevel": 4, "resLevel": 2, "level": "熟悉 / 要求精通", "evidence": "…", "note": "…", "manual": false }],
  "advice": ["…"],
  "perspective": {
    "role": "candidate",
    "roleLabel": "求职者视角",
    "badge": { "tone": "good", "label": "补强后投递" },
    "headline": "一句话定位（含核心矛盾）",
    "summary": "1 句：先做什么（不复述分数）",
    "sections": [
      { "key": "advantages", "title": "匹配优势", "hint": "…", "items": [{ "text": "…", "tag": "强证据", "note": "…" }] }
    ]
  },
  "meta": { "skillCoverage": 62, "years": 3, "edu": "本科", "engine": "local", "masked": true, "perspective": "candidate", "thresholds": {} },
  "evidence": ["…"],
  "generatedAt": "2026-11-21T09:00:00.000Z",
  "skillVersion": "job-fit@1.4.0"
}
```

AI 模式额外要求：模型只负责 `summary` / `strengths` / `gaps` / `risks` / `advice` / `perspective` 里的**措辞**，维度分、封顶与 `perspective.badge` 由本地重算或本地规则给定（见第八节）。模型返回的 JSON 会经过括号配平切片、弯引号修正、尾随逗号清理、截断补全等修复流程，失败则追加严格提示重试一次。

## 八、分析视角 `perspective`

同一份简历、同一套分数，按使用者身份组织结论。**视角是输出层的重排，不是第二套评分**：

| 视角 | `role` | 决策问题 | 固定小节（`sections[].key`，顺序不可变） |
|---|---|---|---|
| 求职者 | `candidate` | 投不投、怎么改简历、面试怎么准备 | `advantages` 匹配优势 → `gaps` 能力差距 → `resume` 简历优化方向 → `apply` 投递建议 → `prep` 面试准备建议 |
| 面试官 | `interviewer` | 要不要面、证据够不够、风险在哪、问什么 | `evidence` 岗位匹配证据 → `risks` 风险点 → `questions` 面试提问建议 |

结构与字段：

| 字段 | 说明 |
|---|---|
| `role` / `roleLabel` | 视角标识与中文名；缺省按 `candidate` 处理 |
| `badge.tone` / `badge.label` | 一句话档位。求职者：优先投递 / 补强后投递 / 谨慎投递 / 暂缓投递 / 先解决门槛；面试官：推荐进入面试 / 可以进入面试 / 需重点验证 / 不建议推进 / 门槛不符，慎推进 |
| `headline` | 一句话点明核心矛盾或结论 |
| `summary` | 1 句说明「先做什么」，与分数、硬性条件一致；不复述分数与门槛名称（`headline` 已给出） |
| `sections[].items[]` | `text` 结论或问题，`tag` 短标签，`note` 观察点 / 可执行动作 |

硬约束：

1. **分数不变**：`overallScore`、`unconstrainedScore`、`dimensions`、`hardConstraints`、`verdict`、`confidence` 与视角完全无关。同一输入切换视角，上述字段必须逐一相等。切换时若就地重算措辞，必须把既有结果的分数事实（`scoreFacts`：主分 / 区间 / 置信度档位 / 结论）传给引擎，**视角文案只能引用这些值**，不得出现与读数区不一致的第二个数字。
2. **证据不新增**：视角不能引入简历或 JD 之外的事实。
3. **不越权**：求职者视角不承诺录用概率、不评判性格；面试官视角不做录用决定、不给薪资谈判建议。
4. **小节 key 固定**，标题用中文；`items` 建议 ≤ 6 条，`tag` ≤ 6 字。
5. `perspective` 缺失时视为 1.2.0 旧结果：校验不报错，前端隐藏视角面板，其余字段照常使用。

`recommendation` 也随视角换措辞（面试官读「建议进入面试 / 谨慎推进」，求职者读「建议优先投递 / 暂不建议投递」），但档位由同一个 `verdict` 与硬性条件推出，不额外打分。

## 九、分析记录 `offerfit.records/1`

记录是 `result` 的**容器**，不属于评分口径，但属于输出契约的一部分：写进记录的字段必须和当次结果一致，不能事后重算。实现在 `assets/js/store.js`（纯函数，无 DOM / 无存储）。

单条记录结构：

| 字段 | 说明 |
|---|---|
| `id` | 记录唯一标识，格式 `r<时间36进制>-<随机>`；去重只看它 |
| `schema` | 固定 `offerfit.records/1` |
| `at` / `atMs` | 生成时间（ISO 与毫秒），列表排序依据 |
| `role` / `roleLabel` / `badge` | 分析视角及当次档位文案，来自 `result.perspective` |
| `jobKey` | 岗位归组键：`公司 + \u0001 + 岗位名`，忽略空白、大小写与全半角括号 |
| `jobTitle` / `company` | 便于列表直接渲染，与 `job` 冗余但只读 |
| `job` | 岗位快照，含 13 个字段与 **JD 原文** |
| `prefs` | 当次求职偏好（城市、薪资） |
| `result` | 完整分析结果，字段与第七节一致（含 `perspective`） |
| `meta` | `source`（`local` / `repo`）、`engine`、`model`、`contract` |

硬约束：

1. **追加式**：每次分析、每次切换视角都新增一条；只有 `id` 相同才视为同一条。**禁止按岗位覆盖、合并或只保留最新一条**。
2. **自包含**：每条记录必须能独立阅读，不得依赖「上一条」或「最新一次」补齐岗位、视角或结果。
3. **完整性**：`job.description`（JD 原文）、`result.dimensions`、`result.hardConstraints`、`result.perspective.sections` 必须与当次输出一致；不含简历原文，证据已脱敏。
4. **序号是算出来的**：列表里的「第 N 次分析」按同 `jobKey` 记录的 `atMs` 正序计算，不写入记录本身，避免删除后序号错乱。
5. **导出可回读**：`toStore()` 产出 `{schema, updatedAt, count, records, deleted}`，`parseStore()` 必须能原样读回；`deleted` 是删除墓碑，用于阻止仓库基线把已删记录带回来。
6. **导出载体是 Excel，口径不变**：`assets/js/record-export.js` 把同一个 `toStore()` 结果映射为多张工作表——「分析记录」表的列顺序必须等于 record 的键顺序（对象按点号展开），数组字段各自成表且行序等于数组顺序，「记录JSON」表必须是 `JSON.stringify(payload, null, 2)` 的逐行原文。字段、顺序、内容不得因换载体而变化；数值字段必须写成数字而非文本。**勾选导出走同一条 `toStore()`**：只传勾选的记录、`deleted` 传空数组（局部导出不带整库墓碑），因此同样可回读；删除是批量的删除动作，仍按第 5 条把 id 记入 `deleted`。
7. 存储：一个键 `offerfit.records.v1`，开启保存写 `localStorage`，关闭只写 `sessionStorage`；两处按 `id` 合并，不互相覆盖。上限 200 条，超出只丢最旧。

## 十、同义词、技能层级与手动修正

### 10.1 同义词 / 技能等价（`EQUIV`）

只归并**同一能力的不同写法**，不做上下位包含：

| 类型 | 例子 |
|---|---|
| 中英互写 | 数据分析 ≈ Data Analytics / data analysis；项目管理 ≈ project management；跨部门协作 ≈ cross-functional |
| 行业缩写 | S&OP / MRP / WMS / TMS / KPI / OKR / PMP / EDI |
| 版本与别名 | Vue3 / vue.js、ES6 / ECMAScript、.NET Core / dotnet、K8s / Kubernetes |

两条硬约束：

1. **不做上下位**：写了「数据仓库」不代表会「数据分析」，写了「SQL」不代表会「MySQL」——这类只能靠简历原文另给证据。
2. **英文按词边界匹配**，且短缩写不吃带点号的技术名：`Java` 永不命中 `JavaScript`，`js` 不会命中 `Node.js`，`SQL` 不会命中 `MySQL`。

歧义缩写（`PM`）不写进词表，按句内上下文消解：出现项目 / 交付 / 排期 / 里程碑 → 项目管理；出现需求 / PRD / 产品 / 用户 → 需求分析；都没有 → **不计分**（宁可不给分，也不乱给分）。

### 10.2 技能层级

| 层级 | 中文 | 英文 |
|---|---|---|
| 4 | 精通 | expert / master / advanced |
| 3 | 熟练 | proficient / strong |
| 2 | 熟悉 | familiar / solid |
| 1 | 了解 | basic / beginner |

- 只在**简历与 JD 都写了等级**时比较；任一侧没写就不比较，避免把「没写等级」误判为「等级不够」。
- 差 ≥2 级：`status` 降为 `partial`，`note` 明确写「层级差 N 级」。
- 差 1 级：保持原判定，`note` 提示「层级略低」。
- 等级词只在同一行内生效：下一行的「精通 SQL」不会被算作上一行技能的等级。

### 10.3 手动修正 `overrides`

简历解析结果（技能 / 年限 / 学历 / 城市）允许在页面上直接改，点「应用并重新计算」后作为 `overrides` 传入：

| 字段 | 语义 |
|---|---|
| `years` | 直接用该年限替换解析值，`meta.yearsNote` 标注「按你修正的值」 |
| `edu` | 学历名（大专 / 本科 / 硕士 / 博士）；`"未识别"` 表示清空学历判定 |
| `city` | 现居 / 期望城市，替换简历解析结果 |
| `skills` | 确认具备的技能：命中 JD 要求时按 `matched` 计入，`note` 标注「手动补充」 |
| `skillsOff` | 确认不具备的技能：按 `missing` 处理，`note` 标注「手动移除」 |

约束：

1. **不改原文**：修正只作用于判定，简历文本一个字都不动，导出与记录都不含改写后的文本。
2. **留痕**：`meta.overrides` 记录当次用了哪些修正，记录导出后仍可复现同一口径。
3. **不编造证据**：`skills` 补进来的是「用户确认」，`evidence` 写「你手动确认具备该技能」，不得伪造简历原句。

## 十一、改动这份契约

任何影响分数的改动，PR 必须包含：

1. 本文件的同步修改
2. 至少一组「同一输入的前后分数对比」
3. UI 文案同步（配置区说明、页脚、报告导出）
4. 若改动 `perspective` 结构，需同步 `skills/job-fit` 与页面渲染
5. 若改动置信度 / 区间算法或同义词表，需同步 `tests/scoring.test.mjs` 与页面上的置信度说明
6. 若改动记录结构，需同步 `assets/js/store.js`、`tests/records.test.mjs` 与 `data/records.json` 的 `schema`，以及 `assets/js/record-export.js` 的列定义与 `tests/xlsx.test.mjs` 的顺序断言

版本号递增规则：口径不兼容（分数含义变化）→ 升 minor；仅新增输出字段或措辞修复 → 升 patch；新增字段但不改分数语义时，需在文首写明「兼容性扩展」。当前版本 `1.4.0`。
