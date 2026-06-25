# Task: News Labeling

Turn one raw financial news article into the full L1 record: a cleaned title, a 1–2 sentence
abstract, a faithful information-dense summary, and controlled-vocabulary labels (`events`, `topics`).
This mirrors the LLMQuant **one-shot L1** production forward (news-taxonomy-v3).

- **Input**: one news article (title + body) per item.
- **Output**: one prediction row per item (schema declared in **`## Output schema`** below — the
  home-of-record, not the skill).
- **Success**: labels **agree with the frozen reference gold** + faithful, label-complete text tiers
  (see `rubric.md`).

## Two layers
- **Task layer (this folder)**: `infer.py` (fixed forward architecture), the **instruction**
  (`skill.seed.md` — the single learnable weight θ), `rubric.md`, and `data/`.
  (the parallel-heads experiment is retired; `head_num>0` re-bootstraps heads via strop-init-agent.)
- **Harness-core (Strop itself, cross-task)**: `strop-init-agent` / `strop-optimizer-agent` /
  `strop-judge-agent` in `.claude/agents/`, orchestrated by `strop.workflow.mjs`. It evolves the
  weight below; it is not part of this task.

## Forward
`infer.py` is the **fixed architecture** (forward = mode A); the instruction is the **learnable
weight** (θ), injected as the system prompt. One call per item (one-shot), temp=0 — deterministic
and reproducible, and the SAME shape the production L1 runs (no train/serve skew).

**Command template** — the canonical thing the harness's forward-runner fills in. The runner reads
this block, substitutes each `{slot}`, then runs the result. It is a **template, not a fixed
example** — never hard-code a concrete path into the slots:

```bash
python infer.py --skill {skill} --heads-dir {heads_dir} --head-num {head_num} --in {in} --out {out}
```

- `{skill}` → the instruction (seed = `skill.seed.md`); `{head_num}` → **0** (single-instruction
  one-shot, the default and the mainline); `{heads_dir}` → ignored at head_num 0 (legacy slot, kept
  for the retired heads experiment); `{in}` → jsonl of items; `{out}` → jsonl of predictions.
  A candidate sidecar auto-writes to `{out}.heads.jsonl` (one solo row per item at head_num 0) and
  token/cost to `{out}.usage.json` (harness sidecar-suffix rule).

**Setup (recommended):** `STROP_BASE_URL` / `STROP_API_KEY` / `STROP_MODEL` must be in the environment
(exported, or loaded from `./.env`). The script calls the API at **temp=0** for determinism — keep it
there so rounds are reproducible. Train with the PRODUCTION student model (e.g. deepseek) — the
weight is optimized where it will be deployed.

**Pre-flight:** the harness Setup may smoke-run 1 item to a throwaway `--out` (design §7.7 Tier 2).
The mode-A forward is idempotent — it writes only to `--out` (+ the derived `.heads.jsonl` /
`.usage.json` sidecars), calls a stateless API at temp=0, and has no other external side effects — so
this is safe:

smoke-safe: yes

**Human ad-hoc example** (NOT the runner's path — concrete paths, single item via `--title/--body`):
```bash
python infer.py --skill skill.seed.md --title "Tesla Q1 deliveries" --body "..."
```

## Output schema
One prediction row per input item (jsonl). Mirrors the LLMQuant **one-shot L1** record
(news-taxonomy-v3; `tickers`/`keywords` are deliberately NOT part of this trainable task — tickers
are resolved deterministically in production, keywords have no objective gold):

```json
{
  "id": "...",
  "title": "cleaned, substantive headline of what happened",
  "abstract": "1-2 sentences stating the lead fact; derivable from the summary",
  "summary": "faithful, information-dense abstract; content-driven length (ceiling ~1-2k tokens); numbers exact; label-complete",
  "events": ["earnings", "capital_action"],
  "topics": ["consumer_electronics", "internet_services"]
}
```

- `id` — carried over from the input item.
- `title` — cleaned headline (raw 8-K titles are boilerplate; rewrite to WHAT HAPPENED).
- `abstract` — 1–2 sentences; the scan surface. Containment chain: title ⊆ abstract ⊆ summary ⊆ body.
- `summary` — grounded only in the body; numbers/dates/amounts preserved exactly; **label-complete**
  (evidence for every assigned event/topic must appear in the summary).
- `events` — flat ORDERED list (1..3, prefer 1, most central first) from the 19 controlled events
  (or `other`); only genuinely independent facts earn an entry.
- `topics` — ordered list, most-central first, ≤ 4 of the 43 controlled topics; precision-first.
  MAY be empty (`[]`) for subject-less administrative filings (e.g. routine AGM results) — never
  manufacture a tag from the issuer's industry.

The full controlled vocabulary (19+other events, 43 topics, both with boundary descriptions) and the
scoring formula live in [`rubric.md`](./rubric.md). **This block is the home-of-record for the output
SHAPE.** The judge reads which fields to score from here; `infer.py` and the instruction must
**conform** to it; the **optimizer must NOT change it**. The schema lives in `task.md`, not in the
weight, precisely so the mutable θ (which the optimizer rewrites every round) can't drift the
contract out from under the judge (design §7.7).

## Weight = ONE instruction (`head_num = 0`)
- `skill.seed.md` is the entire θ₀: one one-shot instruction, organized into **named sections**
  (S1 title, S2 abstract, S3 summary, S4 events, S5 topics) so the optimizer can do **rule-level
  credit assignment** — edit the smallest section that owns a failure pattern.
- The controlled **vocabulary VALUE SET inside the instruction is frozen contract** (mirrors
  rubric.md): the optimizer may sharpen value DESCRIPTIONS/boundaries but never add/remove/rename a
  value.
- The parallel-heads shape (`head_num > 0`) is a retired experiment (its seed refs were removed;
  strop-init-agent re-bootstraps heads on demand), kept only as a sweepable A/B option: for this
  closed-spec classification task its errors are
  correlated across heads (ensemble treats variance, our failures are bias) and production runs
  one-shot — training N+1 calls/item would optimize an architecture that never ships.

## Metric = agreement with the reference gold (NOT accuracy)
MVP gold = a **strong reference model's** labels (zero human labeling). The metric is **agreement**
(how often predictions match that reference) — we deliberately do **not** call it accuracy. A small
human-labeled test slice (real accuracy) is **future** (see `data/README.md`). The result table
reports three columns: **cost / alignment (agreement) / accuracy (placeholder, not done)**.

## Data split (held-out hygiene)
- `train/`   — MAG7 tickers (optimizer sees everything: input + gold + per-item reasons)
- `dev/`     — remaining MAG7 (scalar-only, for round selection)
- `heldout/` — non-MAG7, cross-sector (opened **once** for the final number)

Run artifacts land in `.runs/news-labeling/<run-id>/`: `round*/` (train) and `_sealed/` (dev + heldout).

## What training is FOR here (residual discovery)
taxonomy-v3 already institutionalized the previously-known failure modes (delivery-report vs
earnings, routine annual meeting → `shareholder_meeting`, subject-not-issuer topics) into the
vocabulary's boundary descriptions — the student gets those for free, so expect a HIGH baseline and
a THIN training delta. The optimizer's job is the **next** layer of residuals beyond the spec; any
general rule it finds is a candidate to harvest back into the upstream taxonomy (the Strop→spec
loop). If dev gain ≈ 0 for consecutive rounds, the spec is complete — declare
the task GRADUATED and keep gold+rubric as a permanent regression eval.

## Cross-model comparison
Train the instruction WITH the production student (e.g. deepseek v4 flash), then eval the matrix
{flash, pro} × {bare, +θ₀, +θ*} via the same `infer.py` + `strop-eval.workflow.mjs`. Headline
question: does **flash + trained instruction ≈ pro bare**? (cost-arbitrage). A model that plateaus
below others *with the same weight* is hitting its own apply-ability ceiling.
