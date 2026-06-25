<!-- 中文版见 README.zh.md · Chinese version: README.zh.md -->

# tasks/_template — copy-me scaffold for a new Strop task

A Strop **task** is everything that varies per problem; the harness (init / optimizer / judge +
`strop.workflow.mjs`) is cross-task and stays untouched. This folder is the minimal task that satisfies
the task↔harness contract (design §7.7). Two ways to start:

1. **Copy + fill:** `cp -r tasks/_template tasks/<your-task>`, then fill every `<angle-bracket>` and
   replace the example output schema.
2. **Bootstrap:** write a short `task.md` brief and let **`strop-init-agent`** generate the seed skill,
   diverse heads, a rubric draft, and the load-bearing `task.md` blocks (convention over configuration).

## What's here
| file | role |
|---|---|
| `task.md` | the contract — `## Forward` (placeholder command template) + `## Output schema` (home-of-record) + `smoke-safe` |
| `infer.py` | the forward reference impl (heads → MAIN aggregate; honors `--out`; `--no-skill`; usage). Edit the **TASK-SPECIFIC** schema bits, or swap for your own forward in any language |
| `skill.seed.md` | θ₀ — the MAIN / aggregator skill (weights the optimizer evolves) |
| `references/head-01.md`, `head-02.md` | θ₀ — two DIVERSE head "angles" (parallel weights) |
| `rubric.md` | the ruler — scoring formula + controlled vocab; **needs human sign-off before freeze** |
| `data/{train,dev,heldout}/` | items (`<entity>.jsonl`), gold inline; split **by entity** |

## The contract (what the harness requires — design §7.7)
- `task.md` MUST have a `## Forward` block (placeholder command template using
  `{skill}/{heads_dir}/{head_num}/{in}/{out}`) and a `## Output schema` block.
- The forward MUST honor `--out` (write there) and emit `{out}.heads.jsonl` when it has heads.
- The output **schema lives in `task.md`**, never in the mutable weights (so the optimizer can't drift it).
- Gold mode = **frozen-gold** (design §7.8): freeze the gold labels; the judge compares them and reads
  the frozen body only for open-ended fidelity.

## Config
`infer.py` reads `STROP_BASE_URL` / `STROP_API_KEY` / `STROP_MODEL` (any OpenAI-compatible endpoint).
See `.env.example` (default = OpenRouter).

See `tasks/news-labeling/` for a fully filled-in example.
