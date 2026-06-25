# news-labeling —— Strop 的第一个任务

[English →](./README.md)

一篇原始 SEC 8-K 新闻稿进 → 完整标注记录出，**一次调用**：

```json
{ "title": "...", "abstract": "...", "summary": "...", "events": ["..."], "topics": ["..."] }
```

受控词表——19 个 `events`（+ `other`）、43 个 `topics`，vendored 自上游 LLMQuant news-taxonomy
spec。完整词表、每个值的边界规则、评分权重见 [`rubric.md`](./rubric.md)（人工签字——judge 的
唯一事实来源）。

**指标 = J-Score：与冻结参考 gold 的一致度，刻意不叫 accuracy。** gold 是强参考模型的标注——
两次独立 pass 交叉 + reconcile + 人工签字（taxonomy v3 手术后分歧率 4.9%；见
[`data/GOLD_FROZEN.md`](./data/GOLD_FROZEN.md)）。人工标注的 accuracy 切片是 future work。

## 数据 —— 61 篇，按公司切分

| split | 条数 | 公司 |
|---|---|---|
| train | 30 | AAPL、AMZN、TSLA、NVDA、META |
| dev | 16 | MSFT、GOOGL |
| held-out | 15 | MU、SOFI、UNH、VST、MCD（跨行业） |

按**公司**切分，dev/held-out 全是没见过的实体——这正是"只许引用文本信号、禁引用实体"正则律
所要求的。EX-99 附件是公开 SEC 记录（许可干净），整个数据集可由
[`data/fetch_edgar.py`](./data/fetch_edgar.py) 逐字节重新生成。详见
[`data/README.zh.md`](./data/README.zh.md)。

## 权重

| 文件 | 角色 |
|---|---|
| [`skill.seed.md`](./skill.seed.md) | θ₀ —— bootstrap 出的种子指令（命名小节 S1–S5） |
| [`skill.trained.md`](./skill.trained.md) | θ\* —— 5 轮训练后（run `2026-07-05-c`）。**和种子 diff 一下就知道训练学了什么。** |

## 怎么跑

```bash
pip install openai                    # 唯一依赖
cp ../../.env.example ../../.env      # 填 STROP_BASE_URL / STROP_API_KEY / STROP_MODEL

# 用训练后的 instruction 跑一个 split（任意 OpenAI 兼容学生模型）
python infer.py --skill skill.trained.md --in data/dev/MSFT.jsonl --out preds.MSFT.jsonl

# 裸跑基线（无 instruction）
python infer.py --no-skill --in data/dev/MSFT.jsonl --out preds.bare.jsonl
```

在 Claude Code 里（harness 侧，见[根 README](../../README.zh-cn.md)）：

```
/strop-check-loop tasks/news-labeling        # 闭环了吗、能开训吗
/strop-train tasks/news-labeling rounds=5    # 完整训练 loop
/strop-eval arms="seed=... trained=..."      # 对冻结 gold 的 J-Score 对比表
```

## 结果（run `2026-07-05-c`，学生 `deepseek-v4-flash`，5 轮）

| dev（指示性） | J-Score |
|---|---|
| bare | 0.731 |
| θ₀（种子） | 0.872 |
| **θ\*（训练后）** | **0.926** |

| held-out（无偏，只开一次，n=15） | θ₀ | θ\* | 增益 |
|---|---|---|---|
| deepseek-v4-flash | 0.875 | 0.910 | +0.034 |
| deepseek-v4-pro | 0.958 | 0.982 | +0.024 |

训练后的 instruction 跨模型迁移、对两个模型都有提升，弱模型提升更多。它没有抹平模型能力差
（flash+θ\* 0.910 < pro-base 0.958）；这次提升补上了 flash→pro 差距的约 40%，成本约为 pro 的 1/3.5。

**成本** —— 整轮约 40M token，**harness : student ≈ 21.5 : 1**：贵的大脑跑在 Claude 订阅侧，
deepseek 前向只占 ~4% token（真实 API 成本 ~$0.18）。

![按模型 tier 的累计 token](../../docs/news-labeling/figures/fig3_tokens_cumsum.png)

开放问题（flash+θ\* 为什么还差 pro-base 一截；0.982 / n=15 是否 benchmark 饱和）与完整搭建史
（gold v2→v3 手术、harness bug 复盘）见实验记录：
[`docs/news-labeling/README.zh.md`](../../docs/news-labeling/README.zh.md)。

## 文件

```
task.md                 # 任务↔harness 合同（## Forward 命令 + ## Output schema）
rubric.md               # judge 唯一事实来源——词表 + 评分（人工签字）
infer.py                # 固定 forward：one-shot、temp=0、θ 作为 system prompt 注入
skill.seed.md           # θ₀ · skill.trained.md —— θ*
gold.workflow.mjs       # gold 流水线：N pass + reconcile + 人工签字闸口
merge_gold.py           # 把签字后的 gold 草稿合并进 data/（validate_gold.py = 安全网）
run_baselines.sh        # {bare, θ₀} 基线臂
data/                   # items + 冻结 gold（见 data/README.zh.md）
```
