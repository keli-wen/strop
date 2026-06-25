<!-- English version: README.md · 英文版见 README.md -->

# 新闻标注 —— 示例数据集

Strop 训练/评测用的示例数据集:**MAG7 + 跨行业公司的 8-K 新闻稿(EX-99)**,直接从 **SEC EDGAR** 拉取。
每条 = 一份 filing 的正文;harness 学一份 skill 去给它写摘要 + 打受控词表标签。

## 来源与许可

- **来源:** SEC EDGAR —— 8-K filing 及其 **EX-99 附件**(公司自己发的新闻稿);若某份 filing 没有 EX-99
  (如人事变动类 8-K),则退而取 8-K 正文本身。
- **许可:** EX-99 附件是**公开的 SEC 记录**,所以可以干净地放进这个公开 repo 重新分发。(这正是我们用
  EX-99/EDGAR 而不是去爬新闻网站的原因 —— 爬新闻稿会有版权问题。)
- **可复现:** 这里的一切都由 [`fetch_edgar.py`](./fetch_edgar.py) 从零重新生成(纯 Python 标准库、不需要
  API key —— EDGAR 是公开的)。上游生产管线走商业数据源;这个脚本是「公开示例」路径。

```bash
python fetch_edgar.py            # 重新生成 train/ dev/ heldout/
python fetch_edgar.py --dry-run  # 只列出会抓哪些,不写盘
```

## 数据切分(按公司切)

切分是**按公司**、不是按随机条目 —— 这样 dev/heldout 才能测出学到的 skill 是否**泛化到没见过的实体**
(这正是 Strop「规则只能引正文信号、禁止出现实体」这条正则要求的)。

| 切分 | 公司 | 角色 | 条数 |
|---|---|---|---|
| **train** | AAPL, AMZN, TSLA, NVDA, META(5 个 MAG7) | optimizer 看输入 + gold + 每条失败原因 | 30 |
| **dev** | MSFT, GOOGL(2 个 MAG7) | 同分布,**只回标量**,用于选轮 | 16 |
| **heldout** | MU, SOFI, UNH, VST, MCD(跨行业) | 跨分布,**只开一次**出终评数 | 15 |

- **train** 故意放 **TSLA / AAPL / AMZN** —— 它们是文档里记录的「正文信号型」硬骨头,正是 optimizer 该
  学会的(见 `../task.md`)。
- **heldout** 故意跨行业 —— 半导体/存储(MU)、fintech(SOFI)、医疗(UNH)、公用事业/电力(VST)、
  餐饮(MCD)—— 是最不像 MAG7 的泛化测试。
- 这是**精简首版**(~61 条,窗口 2024–2026)。小 N → 靠**重复判分 + k-fold** 给选轮降噪(见 design),
  而不是单纯把切分堆大。

## 目录结构

```
data/
  fetch_edgar.py        # 可复现抓取脚本(标准库、无 key)
  train/<TICKER>.jsonl   dev/<TICKER>.jsonl   heldout/<TICKER>.jsonl
```
每行一个 JSON 对象。forward runner 用 `<split>/*.jsonl` glob 后拼接。

## 条目 schema(输入 —— 现已具备)

```json
{
  "id": "AAPL-2026-04-30-000011",
  "ticker": "AAPL",
  "company": "Apple Inc.",
  "filed_at": "2026-04-30",
  "accession": "0000320193-26-000011",
  "item_codes": ["2.02", "9.01"],
  "exhibit": "ex99",                 // "ex99" = 干净新闻稿 · "8k_body" = 退而取的 8-K 正文
  "source_url": "https://www.sec.gov/Archives/edgar/data/320193/.../a8-kex991....htm",
  "title": "Apple reports second quarter results",
  "body": "...清洗后的新闻稿正文..."
}
```

forward 只读 `title` + `body`。其余是**溯源信息**(重抓 / 审计)和按公司切分的 key。

## Gold schema(标签 —— 已冻结,news-taxonomy-v3)

gold **已冻结**(2026-07-02;见下方**状态**)。它对齐 LLMQuant 的 **一次性 L1** 记录(`news-taxonomy-v3`),
按条内联存在每条的 `gold` 下:

```json
{
  "gold": {
    "title": "清洗后的标题:到底发生了什么",
    "abstract": "1–2 句点出核心事实;可由 summary 推得",
    "summary": "忠实、信息密集;只基于正文、不做推断。",
    "events": ["earnings", "capital_action"],          // 有序,19 选 1–3(或 `other`),最核心在前
    "topics": ["semiconductors", "artificial_intelligence"]  // 有序,43 选 ≤4(可为 [])
  }
}
```

**受控词表** —— `news-taxonomy-v3`(vendored 自上游 LLMQuant `news-taxonomy-v2` spec;完整列表 +
每值边界 prose + 评分口径见 [`../rubric.md`](../rubric.md)):

- **`events`(19 个 + `other`,有序 1–3):** `earnings`、`guidance`、`m_and_a`、`partnership`、`product`、
  `regulatory_approval`、`regulatory`、`legal`、`leadership_change`、`workforce`、`restructuring`、
  `bankruptcy`、`capital_action`、`credit_rating`、`analyst_rating`、`accounting_audit`、
  `operational_incident`、`strategic_update`、`shareholder_meeting`,外加 `other`。
- **`topics`(43 个,有序 ≤4):** 分为 科技/通信、医疗、金融、消费、工业、能源/材料/公用事业、新兴、宏观
  几大类 —— 完整列表见 `../rubric.md`。

**建 gold 的 silver 提示:** `item_codes` 里带着 8-K item 码,部分 filing 能干净地映射出起始 `events` 值 ——
`2.02 → earnings`、`5.02 → leadership_change`、`5.07 → shareholder_meeting`。gold 步骤先用这些起头,再由强
参考模型补 `title` / `abstract` / `summary` / `topics` / 模糊事件。

## 状态

- ✅ **输入已抓取 + 切分**(本文件即其文档)。
- ✅ **gold 已冻结 2026-07-02** —— 61 条全部人工 sign-off 并 merge 进各 item 的 `gold`;见 `GOLD_FROZEN.md`。
  (纪律:dev/heldout 封存,rubric + gold 必须人工 sign-off 后才冻结 —— 尺子错了事后发现不了。)
- 抓到的 filing 事件分布(财报、并购、增发、一起网络安全事件、董事会变动、协议、股东投票)是刻意做散的,
  为的是把整套词表都练到,而不是只有财报。
