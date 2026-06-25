<!-- English version: README.md · 英文版见 README.md -->

# 新闻标注 —— 实验记录

Strop 第一个 case 的 **lab notebook**:演化一份 SKILL,让它给金融新闻写摘要 + 打受控词表标签,在封存的
跨行业 held-out 集上验证,再跨模型迁移。本文件按过程记录**我们做了什么、为什么这么决定**(滚动日志),并
**链接**到各个部件、不重复它们:

- Harness 设计(团队内部、local):`contexts/design.md`
- 任务定义:[`tasks/news-labeling/task.md`](../../tasks/news-labeling/task.md) · 评分:[`rubric.md`](../../tasks/news-labeling/rubric.md)
- 数据集:[`tasks/news-labeling/data/README.md`](../../tasks/news-labeling/data/README.md)

## 状态 —— 2026-07-05
- ✅ 数据集 —— 输入已抓 + 切分(train 30 / dev 16 / heldout 15,按公司切)。
- ✅ 输出 schema + rubric = **news-taxonomy-v3**(19 events + 43 topics;一次性 L1 记录
  `{id, title, abstract, summary, events, topics}`)。
- ✅ gold —— **已冻结 2026-07-02**(强参考 N-pass + reconcile + 人工 sign-off;见
  [`data/GOLD_FROZEN.md`](../../tasks/news-labeling/data/GOLD_FROZEN.md))。
- ✅ 首次干净训练 run —— **`2026-07-05-c`**,5 轮,dev 上选出 θ*(见「结果」)。
- ✅ held-out 已开(仅一次)—— 2×2 迁移(flash/pro × 基础/优化):θ* 两个模型都抬(flash 0.875→0.910、
  pro 0.958→0.982),但 flash+θ* 没追上 pro-base(模型天花板)。见「结果」。
- ⬜ 更广的跨模型迁移(gemini / kimi)—— future。

## 这个实验

**问题:** 一个 agent 监督的「文本梯度」循环,能不能演化出一份 skill,既(a)在封存的跨行业 held-out 上
站得住,又(b)迁得到别的模型?新闻标注是个好的首发 case:它是主观 / 受控词表型(没有确定性 oracle),
所以需要冻结 gold + LLM judge(**J-Score**),而不是字面精确匹配。

**流水:** `infer.py`(前向 —— **单指令、每条一次前向**;`head_num=0` mainline)→ `strop-judge-agent`
(对冻结 gold 评 J-Score)→ `strop-optimizer-agent`(一步文本梯度编辑),跑 N 轮;按 **dev**(只回标量)
选最佳轮;收尾 best-effort **baseline-lift**(bare / θ₀ / θ* 在 dev 上对比,frameHash 缓存);**held-out**
开一次;再跨模型迁移测。设计见 `contexts/design.md` §7.5–§7.8。(并行 heads 形状 `head_num>0` 已退役为可扫
A/B —— head refs 用时由 `strop-init-agent` 现 bootstrap。)

## 数据集

MAG7 + 跨行业公司的 **8-K EX-99 新闻稿**,来自 SEC EDGAR(公开记录 → 许可干净;由
[`fetch_edgar.py`](../../tasks/news-labeling/data/fetch_edgar.py) 复现,无需 key)。精简首版,61 条,
窗口 2024–2026。

| split | 公司 | 条数 |
|---|---|---|
| train | AAPL AMZN TSLA NVDA META | 30 |
| dev | MSFT GOOGL | 16 |
| heldout | MU SOFI UNH VST MCD | 15 |

**按公司切** → 测对没见过实体的泛化(完整细节见数据集 README)。

## 决策(日志)

- **2026-06-28 · 输出 schema = L2 分类器口径**(`news-taxonomy-v2`:18 events + 48 domains)。
  **2026-07-02 被 `news-taxonomy-v3` 取代**(见下)。
- **2026-07-02 · schema/词表 v2 → v3 升级。** `{id, title, abstract, summary, events(19+other 里 1–3 个),
  topics(有序 ≤4,43 选)}`,vendored 自上游 LLMQuant `news-taxonomy-v2` spec。v3 手术(合并同层子集、
  每值补「NOT →邻居」边界 prose、把 title/abstract 从 summary 拆出)把 gold N-pass 分歧率从 ~50% 降到 ~5%
  —— 分歧的病根在 **spec 不在模型**。户口:`task.md` 的 `## Output schema`;完整词表 + 评分:`rubric.md`;
  完整记录(内部):`contexts/experiments/2026-07-02-news-gold-v3.md`。
- **2026-06-28 · gold 模式 = frozen-gold(Mode B)。** 真正的轴是「**gold 标签提前冻结 vs 每轮现场重判**」,
  **不是**「读不读原文」(原文本来就冻结在每条 item 里、两种模式都读得到)。冻结 gold 给出可复现的固定尺子,
  并避免 judge 既当裁判又当标注者(循环);judge 仍读冻结正文评 summary 保真。完整理由见 design §7.8。
  Mode A(on-the-fly)留作「没 gold / 快速迭代」的 fallback。
- **2026-06-28 · 数据来源 = EDGAR 直取**(不走上游生产数据管线),让公开示例无需 key
  即可复现、且许可干净。

## 过程日志

- **2026-06-28** —— 数据集 pre-config。写了 `fetch_edgar.py`(EDGAR 8-K EX-99;按 index 的 Type 列认
  EX-99;清 iXBRL 噪声),抓了 61 条(22 篇 EX-99 新闻稿 + 39 篇 8-K 正文),事件刻意做散(财报、并购 ——
  Google→Wiz / Amazon→收购、一笔 $80B 增发、一起网络安全事件、董事会变动、股东投票)。把输出 schema +
  rubric 对齐到 L2 口径(18 事件 + 48 domain)。定了 gold 模式。
- **2026-07-02** —— gold 生成 + 冻结。`gold.workflow.mjs`(Sonnet-5-@-max,2 独立 pass + 逐 ticker
  reconcile)出 draft;v2→v3 词表手术把分歧 ~50%→~5%;人工 sign-off + `merge_gold.py` 把 gold 内联进每条
  item;写 `data/GOLD_FROZEN.md`。完整 lab notebook:`contexts/experiments/2026-07-02-news-gold-v3.md`
  (local-only,不随仓库发布)。
- **2026-07-04/05** —— 首批训练 run + harness bring-up。三次 run 暴露并修掉四个 harness 问题(并发写坏、
  runner 越权覆盖权重、报告编造因果、forward 延迟超时);并行前向 + 最小权限 + 报告纪律之后,拿到干净的
  5 轮 run `2026-07-05-c`。完整 bring-up 记录:`contexts/experiments/2026-07-04-news-training-bugfixes.md`
  (local-only,不随仓库发布)。

## 结果

### Run `2026-07-05-c`(student = deepseek-v4-flash,`head_num=0`,5 轮)

**训练轨迹:**

![train / dev 五轮曲线](figures/fig2_train_dev.png)

Dev:0.8919 → 0.8660 → 0.9063 → 0.9242 → **0.9264**(选 R5)。R2 小跌后爬升再走平(R4→R5 = +0.0022)。
R2 那个坑 **train 和 dev 都有**(所以不是过拟合):从一个已经很强的 seed 出发,早期编辑是有损的(加一条规则
修好几个 item、也可能弄坏几个),之后 optimizer 才找到通用的残差规则。全程**只改边界 prose,零词表改动**。

**Dev 三臂 baseline-lift(仅指示性)** —— θ* 有选择偏差,高估真实增益:

| 臂 | dev J-Score | Δ vs bare | Δ vs θ₀ |
|---|---|---|---|
| 裸(`--no-skill`) | 0.7310 | — | — |
| θ₀(seed) | 0.8724 | +0.1414 | — |
| θ*(选中,R5) | **0.9264** | **+0.1954** | **+0.0540** |

**Held-out —— 无偏终测**(盲测集,只开一次;n=15):*flash + 优化 prompt 能不能追上 `deepseek-v4-pro`?*

![held-out:flash vs pro,基础 vs 优化 prompt](figures/fig1_heldout_bar.png)

| held-out | θ₀ 基础 — J(成本) | θ\* 优化 — J(成本) | prompt 增益 |
|---|---|---|---|
| **flash** | 0.875($0.009) | 0.910($0.014) | **+0.034** |
| **pro** | 0.958($0.050) | 0.982($0.074) | **+0.024** |

诚实地读:
- **指令跨模型迁移、两个模型都抬** —— 而且**弱模型抬得更多**(flash +0.034 > pro +0.024,便宜模型 headroom 更大)。
- **但 flash + θ\*(0.910)没追上 pro-base(0.958)** —— 还差 0.048。这个任务上**模型能力差 > prompt 优化能补的**,
  所以强套利叙事(「便宜模型 + 训练好的 prompt ≈ 贵模型」)**在这里不成立** —— flash 撞到自己的 **apply-ability
  天花板**(design §2 台阶 5 / §7.6):训练好的指令磨的是模型**已经会**的刃,变不出 pro 的底层能力。
- **你实际买到的**:flash + θ\* 以 **~3.5× 更低成本**补上了 flash→pro 差距的 ~40% —— 是真实的质量/成本权衡,不是免费午餐。

optimizer 学到的全是实体无关的边界 prose(零词表改动):程序状态 > 主题匹配、结构触发 > 文档样式、topics
锚点/反推断检查、篇幅压力下次要事实召回 —— 数条可回灌上游 `news-taxonomy-v3`。

**Token 与成本** —— 这轮的算力都花在哪:

![按模型 tier 拆分的 token 与名义成本](figures/fig3_tokens_cumsum.png)

> 整轮约 40M token:token 上 **harness : student = 21.5 : 1**,(名义)成本上 **~350 : 1**。harness 内部:
> **Sonnet**(judge + forward-runner,cache-read 极重)在 token 和成本上都占大头;**Opus**(optimizer)token 少
> 但单价贵。harness 跑在 **Claude 订阅**上,所以这里的 $ 是**名义值**(按 API 标价折算,用于估规模);deepseek
> 学生前向是真实 API(~$0.18)。baseline 走 frameHash 缓存。三张图由
> [`figures/make_figures.py`](figures/make_figures.py)(自包含;需要 `matplotlib`,不在
> `requirements.txt` 里)生成。完整报告:`.runs/news-labeling/<run-id>/report.md`
> (local-only,gitignored,不随仓库发布)。

## 开放问题 / TODO

这份首个结果抛出两个待调查的问题(尚未回答):

1. **为什么 Flash 优化后还是比不过 Pro?** 逐字段看,θ\* 下 Flash→Pro 的差主要在 **summary**(Flash 0.883
   vs Pro 1.00)和 **topics**(0.90 vs 0.98),events/abstract 接近。这是**硬 apply-ability 天花板**(Flash
   没法可靠执行边界规则 / 写出 label-complete 的 summary),还是**长 prompt 稀释**(θ\* 系统 prompt 很大),
   抑或是**多跑几轮 / 针对 Flash 训练**能补上的?→ 做消融:对 Flash 的 miss 做逐字段错因分析;试一个更短的
   蒸馏版 θ\*;试把 Flash 当 loop 自己的 student 训练再看迁移。

2. **J-Score 逼近 1.0 是不是 benchmark 不够给力(饱和)?** Pro+θ\* 已到 0.982、`abstract` 多数臂已经 1.00;
   **n = 15** 下 eval 几乎没有区分 headroom,sub-0.02 的差都是噪声。尺子饱和会掩盖真实差异。→ 需要**更难的
   held-out 集**(更多真歧义 filing)、**更严的 rubric**、和/或**人工标注 accuracy 切片**(design 里留的
   "future" 第三列),外加更大的 n。在此之前,sub-0.02 的 J-Score 差只作指示、不作定论。

## 链接

- 设计(local/团队):`contexts/design.md` —— §7.5 训练架构 · §7.6 transfer/J-Score · §7.7 任务↔harness 契约 · §7.8 gold 模式
- 前向:[`tasks/news-labeling/infer.py`](../../tasks/news-labeling/infer.py)
- 编排:[`strop.workflow.mjs`](../../strop.workflow.mjs)(训练)· [`strop-eval.workflow.mjs`](../../strop-eval.workflow.mjs)(eval/迁移)
