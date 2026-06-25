<div align="center">
  <img src="docs/strop-logo.png" alt="Strop logo" width="130">
  <h1>Strop</h1>
  <p><strong><em>Put an edge on your prompts. —— 给你的 prompt 开刃。</em></strong></p>
  <p>像训练模型一样训练一个 context 包——今天是一份 prompt 文件，将来是一整个 skill。梯度是<em>文本</em>。</p>
  <p>
    <img alt="built on Claude Code" src="https://img.shields.io/badge/built%20on-Claude%20Code-23232B">
    <img alt="gradient: text" src="https://img.shields.io/badge/gradient-text-C9703C">
    <img alt="status" src="https://img.shields.io/badge/status-first%20run%20complete-6E6963">
    <img alt="license: MIT" src="https://img.shields.io/badge/license-MIT-6E6963">
  </p>
  <p><a href="./README.md">English →</a></p>
</div>

---

**Strop 是一个跑在 Claude Code 上的 learning harness（自动学习装置）。** 给它一个任务——
哪怕只是一句模糊的描述。它会先问你几个只有你能定的问题（auto 模式下它自己拿主意），然后
一轮一轮地改进你的 context——**今天是一份 instruction 文件**，路线图上是完整的 skill 包——
每轮走一遍 forward → judge → optimize → validate，直到结果在一份它从没见过的测试集上验证
通过。全程不做微调：strop 本义是荡刀布，给已经开过刃的剃刀抛光——这个循环干的就是这件事，
把模型本来就会的东西整理出来，不碰权重。

> [!NOTE]
> **目前只能在 Claude Code 里跑。** 这套装置由几部分组成——命令入口（skills）、几个
> subagent 大脑（judge / optimizer / init）、任务合同约定，以及之后会加的各类检查和
> lint。其中负责编排的核心是一段 Claude Code
> [Workflow](https://code.claude.com/docs/en/workflows#when-to-use-a-workflow)（Workflow
> 是什么、和 subagent 有什么区别，看这个链接）——正是这个原语把 Strop 暂时绑在了
> Claude Code 上；等别的运行时也有了，就能支持。但训练产物没有这个限制：θ\* 就是纯文本，
> `infer.py` 能对接任何 OpenAI 兼容 API——在 Claude Code 里训练，去哪儿都能部署。

## 目录

- [目录](#目录)
- [为什么是 Strop](#为什么是-strop)
- [快速开始](#快速开始)
  - [🤖 最快路径](#-最快路径)
  - [稳妥路径](#稳妥路径)
- [命令](#命令)
- [news-labeling 示例](#news-labeling-示例)
- [Loop 长什么样](#loop-长什么样)
- [防泄漏](#防泄漏)
- [目录结构](#目录结构)
- [状态与路线图](#状态与路线图)
- [许可证](#许可证)

## 为什么是 Strop

- **Prompt 就是权重。** θ 就是一份分了小节的 instruction 文件。optimizer 改它的方式和
  梯度下降改权重是一个道理：找到该为这个错误负责的最小小节，只改那一小块。（路线图：θ 从
  一份文件长成完整的 skill 包——`SKILL.md` 加若干参考文件——定位错误的粒度也升到文件级。）
- **梯度是文本。** judge 拿预测和标准答案（gold）对照打分，并给每条写清"错在哪、为什么错"
  ——这份批评就是梯度。
- **交互多少，由你定。** 从一句模糊描述开始：交互模式下它一次问一个问题、每个都带推荐答案，
  只问推断不出来的；拧到 `/strop-auto` 就全自动，它自己采纳推荐答案一路跑完。两种模式走的
  是同一套流程，变的只是"谁来回答、谁来签字"。
- **机器学习的老规矩，用结构锁死。** 标准答案（gold）冻结且要签字、评分标准（rubric）要
  签字、数据分成 train/dev/heldout 三份、验证密封：dev 的分数只准返回一个数字，heldout
  整个实验只允许打开一次。
- **人只需要碰三件事**——给数据、签 rubric、签 gold，剩下全是敲命令。（auto 模式下两个
  签字也可以交给机器——但会打上水印，让数字保持诚实。）
- **用 Claude 订阅调优，用便宜模型上线。** 贵的推理（judge / optimizer / init）全跑在你
  已经在付的 Claude Code 订阅上，老师这边不另烧 API 钱；学生随便选个便宜的 OpenAI 兼容
  API。训练做的事，是把老师的判断力写成学生带得动的文本（in-context learning，不动权重）；
  上线时的调用方式和训练时一模一样，**没有训练/上线偏差**。

## 快速开始

**用法：clone 这个仓库即可本地试跑；如果你想保存并推送自己的任务，就 fork 或点 *Use this
template*。** 这个 repo 既是训练装置本身，也是你的工作区。每个任务的所有东西都装在
`tasks/<name>/` 一个目录里；装置层的代码永远不会写死你的任务，所以只要你把自己的改动放在
`tasks/`（密钥放 `.env`），以后合并上游更新就干净：

```bash
git clone https://github.com/keli-wen/strop.git
cd strop
cp .env.example .env
```

如果你用的是 fork 或 template 仓库，让 `origin` 指向你自己的仓库，再把这里加成 `upstream`：

```bash
git remote add upstream https://github.com/keli-wen/strop.git
# 之后：git fetch upstream && git merge upstream/master
```

> [!TIP]
> 最小三件套——**uv + OpenRouter + Claude Code**，装完就能开训：
>
> ```bash
> npm install -g @anthropic-ai/claude-code            # 装置的运行时
> curl -LsSf https://astral.sh/uv/install.sh | sh     # 跑 infer.py（学生这一侧）
> ```
>
> 然后编辑 `.env`，填一个 [OpenRouter](https://openrouter.ai) key 当学生模型的 API——所有
> 便宜的 OpenAI 兼容模型都走这三个变量：
>
> ```dotenv
> STROP_BASE_URL=https://openrouter.ai/api/v1
> STROP_API_KEY=sk-or-...
> STROP_MODEL=deepseek/deepseek-v4-flash  # 用你生产环境真正要用的学生模型
> ```
>
> 从仓库根目录打开 Claude Code（运行 `claude`），再输入下面的 slash command。

### 🤖 最快路径

先准备数据；Strop 不会替你编：

```bash
TASK=my-task
mkdir -p "tasks/$TASK/data"/{train,dev,heldout}
# 把有代表性的 train/dev/heldout 文件分别放进去
```

然后在 Claude Code 里运行：

```text
/strop-auto my-task "一句话描述任务" rounds=3
```

Strop 会从描述 + 数据里推断 schema 和 rubric；只有仍然缺关键信息时，才集中问一轮问题。之后
它自己闭环：init → gold → check → smoke → 短训练 → report。默认会让机器代签 rubric 和
gold；如果你要保留人工签字关卡，加 `sign=human`。

### 稳妥路径

1. `/strop-init <name> <描述>` —— 它先问清几个关键决策（只问推断不出来的），然后建好任务
   目录、起草 θ₀ 和评分标准，每个决策都记录在 `tasks/<name>/design.md` 里。
2. 数据放进 `tasks/<name>/data/{train,dev,heldout}/`（按公司/实体切分；heldout 挑和 train
   最不像的，才考验真本事）。
3. `/strop-gold` —— 之后**把标了 ⚠️ 的分歧条目看一遍，签字**。分歧率高说明任务定义本身有
   歧义：先改定义，再重跑。
4. 签 rubric；配 `.env`（上面配过就跳过）。
5. `/strop-train tasks/<name> smoke` → `/strop-train tasks/<name> rounds=5` → 看
   `.runs/<task>/<run-id>/report.md`。

> [!IMPORTANT]
> **谁签的字，决定分数是什么意思。** gold 由人签，J-Score 度量的就是*正确性*；
> `/strop-auto` 默认让机器代签——这时 J-Score 度量的是*学生和老师（打标模型）的一致程度*，
> 报告会打水印写明。想保留人工把关就传 `sign=human`：跑到签字那一步它会停下来等你。

一次训练下来，你能留下四样长期有用的东西：**冻结的 gold + rubric（一套永久可复用的评测）、
训练好的 instruction（能直接部署、也能换模型用）、一份实验报告、若干值得写回你原始需求文档
的通用规则**。

## 命令

重活（gold / train / eval）都是命令做入口、后台
[Workflow](https://code.claude.com/docs/en/workflows#when-to-use-a-workflow) 干活——正是这个
原语让 Strop 目前只支持 Claude Code（见上方说明）；init 和 check-loop 则直接在你的会话里
交互着跑。

| 命令 | 作用 |
|---|---|
| `/strop-auto <name> <brief>` | **新增**——一条命令跑完全程：先补齐信息 → init → gold（默认机器代签；`sign=human` 停下等人签）→ check → smoke → train → report |
| `/strop-init <name> <brief>` | 建任务目录 + 问清决策 + 起草 θ₀（种子指令）和 rubric 草稿 + 决策记录进 `design.md` |
| `/strop-gold` | 让强模型独立标注 N 遍再合并对齐，产出 gold 草稿 → **停下来等人审核签字**（`sign=machine` 则自动冻结并打水印） |
| `/strop-check-loop` | 只读体检：这个任务齐活没有、能不能开训 |
| `/strop-train [rounds=N] [smoke] [heldout]` | 训练循环 + 与基线比提升 + 实验报告 |
| `/strop-eval arms=…` | 拿固定的 judge 给任意预测文件打分 → J-Score 对比表 |

用户旅程全景（菱形是人工签字的位置）：

```mermaid
flowchart LR
  AUTO["/strop-auto<br/>一条命令"] -.包一层.-> A
  A["/strop-init<br/>描述 + 问清决策"] --> B["你的数据 →<br/>data/{train,dev,heldout}"]
  B --> C["/strop-gold"]
  C --> G{"签字<br/>rubric + gold<br/>(auto: 机器代签)"}
  G --> D["/strop-check-loop"]
  D --> E["/strop-train"]
  E --> F["report + θ*"]
  F --> H["/strop-eval<br/>换模型 & 对比"]
  AUTO -.-> F
```

## news-labeling 示例

任务：给一篇 SEC 8-K 新闻稿，产出 `{title, abstract, summary, events[], topics[]}`。分数是
J-Score：和一份冻结的、人工签字的标准答案的一致程度。任务定义、数据和跑法见
[`tasks/news-labeling/`](tasks/news-labeling/README.zh.md)；实验细节见
[`docs/news-labeling/README.zh.md`](docs/news-labeling/README.zh.md)。

**训练曲线** —— 5 轮训练（run `2026-07-05-c`，学生 `deepseek-v4-flash`）里，dev 上的
J-Score 从 0.872（初始指令 θ₀）涨到 0.926（θ\*）；不带任何指令的裸模型只有 0.731：

![train / dev 五轮曲线](docs/news-labeling/figures/fig2_train_dev.png)

**held-out 上的提升** —— 只评一次（15 条），训练出的 instruction 对两个学生模型都有效：
flash 0.875 → 0.910，pro 0.958 → 0.982。flash 加 θ\* 没有追上 pro 的裸分，但填平了两者差距
的约 40%——而 flash 的价格只有 pro 的 1/3.5：

![held-out：flash vs pro，裸模型 vs 加训练后指令](docs/news-labeling/figures/fig1_heldout_bar.png)

**钱花在哪了** —— 全程约 4000 万 token，装置 : 学生的用量是 21.5 : 1，按 API 牌价折算的
成本比约 350 : 1。贵的一侧全跑在 Claude 订阅里，学生始终便宜——"订阅调优、便宜上线"说的
就是这个不对称：

![tokens 与折算成本（按模型档位）](docs/news-labeling/figures/fig3_tokens_cumsum.png)

训练得到的 instruction：[`tasks/news-labeling/skill.trained.md`](tasks/news-labeling/skill.trained.md)；
拿它和 [`skill.seed.md`](tasks/news-labeling/skill.seed.md) 做个 diff，就能看到训练到底改了什么。

## Loop 长什么样

```
forward    infer.py(item, θ)       -> 预测            # 一次调用出一条，temp=0
loss       judge(预测, gold)        -> 分数 + 为什么错  # 和冻结的标准答案比
gradient   optimizer(反馈, θ)       -> 改过的 θ        # 小步改、只改该负责的小节
```

每个环节谁在跑、用的什么模型（以上面的示例 run `2026-07-05-c` 为准）：

| 环节 | 跑在哪 | 示例 run 用的模型 |
|---|---|---|
| forward（学生） | 任意 OpenAI 兼容 API，经 `infer.py` | `deepseek-v4-flash` |
| judge（打分） | Claude Code subagent，走订阅 | Sonnet 5 |
| optimizer（改 θ） | Claude Code subagent，走订阅 | Opus |
| init / gold 打标 | Claude Code subagent，走订阅 | Opus / Sonnet 5（max 思考档） |

在 **train** 上跑 N 轮；用 **dev** 的分数挑出最好的一轮（纯代码比大小，没有模型参与）；
**heldout** 只在最后报一次分。任何一步失败，整个 run 立即停：不悄悄重试、不跳过，重跑与否
由人决定。

![Strop 架构](docs/architecture.svg)

> 名词对照：`train` = 训练集；`dev` = 验证集（用来挑最优轮，只回一个分数——optimizer 是能
> 读文本的 agent，逐条细节流回去就等于泄题）；`heldout` = 测试集（整个实验只打开一次）。

## 防泄漏

optimizer 是一个会读文本的 agent。如果 dev/heldout 里逐条的答案细节流到它手里，它会把这些
细节直接写进 instruction——分数涨了，能力没涨，验证就白做了。Strop 靠结构挡住这件事，而不是
靠在提示词里写"请你别看"：

1. **dev/heldout 只回一个数字。** 给密封数据打分的 judge 被输出格式强制锁死，只能返回一个
   分数，细节想流也流不出去。
2. **两个 agent 各干各的。** 看密封数据的 judge 和改 θ 的 optimizer 是两个独立 subagent，
   不共享任何记忆。
3. **目录分开。** 训练产物在 `round*/`，密封评测在 `_sealed/`；递给 optimizer 的路径里只有
   训练区。
4. **工具卡死。** optimizer 只有读和改两个工具，没有 `Bash`/`Grep`/`Glob`，想在文件系统里
   找密封数据也找不到。
5. **heldout 只评一次。** 全程密封，最后由一个全新的 agent 打分，结果不回流。

这套防的是无意间的泄漏——现实里最常见的失败方式。要防一个故意绕过隔离的 agent，得靠操作
系统级的沙箱，不在当前范围内。

> [!WARNING]
> **自己任务的 held-out 集请保持私有**——答案公开过的考卷，永远没法再当盲测卷用。
> （上面示例的数字测于本仓库公开之前，所以依然有效。）

## 目录结构

```
tasks/<name>/           # 任务层——归任务作者管、完全自包含，学生模型随便换
  README.md             #   任务门面——是什么、怎么跑、结果如何
  task.md               #   合同（forward 命令模板、输出 schema、数据切分）
  design.md             #   init 访谈的决策记录（提交进仓库）
  skill.seed.md         #   θ₀ —— 那份 instruction，唯一在学习的东西
  skill.trained.md      #   θ* —— 随库发布的训练结果示例（run 2026-07-05-c）
  rubric.md             #   judge 的评分标准（需要签字）
  infer.py              #   固定的 forward（θ 作为 system prompt 注入）
  gold.workflow.mjs     #   gold 流水线：N 遍独立标注 + 合并对齐 + 签字关卡
  data/{train,dev,heldout}/
.claude/skills/         # 命令入口——包括 /strop-auto 总编排
.claude/agents/         # 装置的大脑——init / optimizer / judge（另有 gold / dev 两个帮手）
strop.workflow.mjs      # 训练编排器（Claude Code Workflow）
strop-eval.workflow.mjs # 独立评测 / 换模型入口
CLAUDE.md               # 给 Claude Code 看的仓库约定
docs/                   # 公开图表和示例实验文档
contexts/               # 本地 context / design 草稿；gitignored，不发布
.runs/<task>/<run-id>/  # 输出：round*/（训练区）+ _sealed/（密封区）；不进 git
```

```
.runs/<task>/<run-id>/
  report.md           # 实验报告
  skill.best.md       # θ* —— 训练出的 instruction
  skill.v0..vN.md     # 每轮的版本（diff 一下就知道每轮学了什么）
  jscores.json        # 分数台账
  round*/feedback.md  # judge 的逐条诊断（训练区）
  _sealed/            # dev/heldout 密封区——optimizer 和报告都读不到
```

## 状态与路线图

练手项目；已经完整跑通一次（news-labeling，2026-07）。

- **继续打磨 `/strop-auto`。** 编排器已经作为最快路径存在；下一步是在真实的非示例任务上多跑
  几次无人值守流程，把任务无关性里的粗糙处磨平。
- **θ 从一份文件长成 skill 包。** 今天学的是一份 instruction；下一步学整个 skill——
  `SKILL.md` 加若干参考文件——`infer.py` 学会消费整个包（最终让 agent 来当 forward，
  也就是今天只有设计稿的 mode B）。
- **第二个任务，装置层零改动。** 做到这一点，"框架"两个字才名副其实。候选不限于金融：
  GitHub issue 分诊、客服工单分类（跨领域），或 10-K 风险因子标注（更难的尺子）。
- **运行时。** 目前只支持 Claude Code；等别的 agent 运行时有了 Workflow 这类原语，编排器
  就可以移植过去。
- **下一步方向。** 会用工具的老师——judge 和 optimizer 不再是单次模型调用，而是能自己查
  资料、跑代码的 agent。（v1 的多头并行推理方案保持退役，只留作可开关的对比实验。）

## 许可证

[MIT](LICENSE)
