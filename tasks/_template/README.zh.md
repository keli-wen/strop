<!-- English version: README.md · 英文版见 README.md -->

# tasks/_template —— 新建 Strop 任务的「复制我」脚手架

一个 Strop **任务** = 每个问题里会变的全部东西;harness(init / optimizer / judge +
`strop.workflow.mjs`)跨任务复用、不动。本文件夹是满足「任务↔harness 契约」(design §7.7)的最小任务。
两种起手方式:

1. **复制 + 填空:** `cp -r tasks/_template tasks/<你的任务>`,把所有 `<尖括号>` 填掉、替换示例输出 schema。
2. **Bootstrap:** 写一小段 `task.md` brief,让 **`strop-init-agent`** 生成种子 skill、多样 heads、rubric
   草稿,以及 `task.md` 的承重块(convention over configuration)。

## 这里有什么
| 文件 | 角色 |
|---|---|
| `task.md` | 契约 —— `## Forward`(占位符命令模板)+ `## Output schema`(schema 户口)+ `smoke-safe` |
| `infer.py` | 前向参考实现(heads → MAIN 聚合;听 `--out`;`--no-skill`;usage)。改 **TASK-SPECIFIC** 的 schema 部分,或换成你自己的(任意语言) |
| `skill.seed.md` | θ₀ —— MAIN / 聚合 skill(optimizer 演化的权重) |
| `references/head-01.md`、`head-02.md` | θ₀ —— 两个**不同视角**的 head(并行权重) |
| `rubric.md` | 尺子 —— 评分公式 + 受控词表;**冻结前需人工 sign-off** |
| `data/{train,dev,heldout}/` | 数据条目(`<实体>.jsonl`),gold 内联;**按实体切分** |

## 契约(harness 的硬要求 —— design §7.7)
- `task.md` 必须有 `## Forward` 块(占位符命令模板,用 `{skill}/{heads_dir}/{head_num}/{in}/{out}`)和
  `## Output schema` 块。
- 前向必须听 `--out`(写到那),有 head 时输出 `{out}.heads.jsonl`。
- 输出 **schema 住在 `task.md`**,绝不放进会变的权重(否则 optimizer 会把它漂走)。
- gold 模式 = **frozen-gold**(design §7.8):冻结 gold 标签;judge 比对,并只在评开放式保真时读冻结正文。

## 配置
`infer.py` 读 `STROP_BASE_URL` / `STROP_API_KEY` / `STROP_MODEL`(任意 OpenAI 兼容端点)。
见 `.env.example`(默认 = OpenRouter)。

完整填好的例子见 `tasks/news-labeling/`。
