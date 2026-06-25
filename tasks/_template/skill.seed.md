# <Task name> — MAIN skill (seed, θ₀)

This is the **MAIN / aggregator skill** for the task. It plays two roles:

1. **Base instructions** — injected into every *head* pass. Each head reads the item through its own
   *angle* (see `references/head-NN.md`) on top of these shared rules, and emits one candidate.
2. **Aggregator** — given the N head candidates, it arbitrates them into the single final answer.

In Strop terms this whole file (plus the head references) is the **weights** (θ). `infer.py` is the
fixed forward architecture; this skill + `references/*` are what the optimizer evolves.

## Task
<One line: what to produce. e.g. "Summarize the item and assign one controlled-vocabulary label.">

## Output (JSON, one per item)
```json
{ "summary": "...", "label": "<one controlled value>" }
```
> Shape is fixed in `task.md` `## Output schema` (home-of-record) — do not change it here.

## Vocab (controlled — `rubric.md` is the source of truth)
- `summary`: <open-ended; a 1–2 sentence factual summary — key facts only, no speculation>.
- `label`: exactly ONE of the controlled values. Do not invent labels — the full controlled
  vocabulary + scoring live in [`rubric.md`](./rubric.md); pick from it.

## Per-head labeling (what each head does)
- Read the **full** item. Write a faithful `summary` — <key facts only; no speculation>.
- `label` = <the single best-fitting controlled value for what this item is really about>.
- Apply your head's angle (`references/head-NN.md`) to decide what the item is *really* about.

## Aggregation (how this skill combines the head candidates)
The runtime calls each head once (head = these rules + one head reference), then calls this skill once
more to **arbitrate** the candidates. When aggregating:
- If the heads agree on a field, keep it.
- If they disagree, pick the value whose **text signals** (cited from the body) are the most decisive.
  Prefer the angle that explains the <primary / most-central> reading over an incidental one.
- `label`: choose the single most-central controlled value; resolve ties toward the more specific
  value only when the body clearly supports it, otherwise `<fallback, e.g. other>`.
- For `summary`, merge into one faithful summary; **never introduce a fact no head reported**.

> **Symmetry note**: the heads are intentionally *different lenses* (see `references/`). Aggregation
> must not collapse them into one — disagreement is the signal, not noise.

---
> This is the seed (θ₀). Strop sharpens **both** this MAIN skill *and* the head references in
> `references/` from train failures, round by round (heads update first, then this aggregator —
> like backprop).
> Rules the optimizer adds must cite **text signals**, never specific entities (names / ids / dates).
