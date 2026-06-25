# <Task name> — Dataset

The dataset Strop trains/evaluates on. Each item is one unit of work; the harness learns a skill that
produces `{ summary, label }` for it. Fill in your own source / provenance / license below.

## Provenance & license
- **Source:** <where the items come from>.
- **License:** <why it is clean to redistribute here, or note it is local-only>.
- **Reproducible:** <how to regenerate — a fetch script, an export, etc.>.

## Layout
```
data/
  train/<entity>.jsonl     dev/<entity>.jsonl     heldout/<entity>.jsonl
```
One JSON object per line, gold inline per item. The forward runner globs `<split>/*.jsonl` and
concatenates — so **one `<entity>.jsonl` file per entity**.

## Splits — split by ENTITY, not random rows
The split is **by entity**, not by random item — so dev/heldout test whether the learned skill
**generalizes to unseen entities** (which is exactly what Strop's "rules may cite text signals, never
entities" regularization demands).

| split | entities | role |
|---|---|---|
| **train** | <entities A, B, ...> | optimizer sees input + gold + per-item failure reasons |
| **dev** | <entities C, D> | in-distribution, **scalar-only**, picks the round |
| **heldout** | <entities E, F — pick the LEAST train-like / cross-domain> | out-of-distribution, opened **once** for the final number |

## Item schema (input)
```json
{
  "id": "<entity>-<seq>",
  "title": "<short title / headline>",
  "body": "<the full text the forward reads>"
}
```
- The forward pass reads only `<input fields, e.g. title + body>`. Any other fields are **provenance**
  (re-fetch / audit) and the split-by-entity key.

## Gold schema (labels) — mirrors `{ summary, label }`
Gold is stored inline per item under `gold`:
```json
{
  "gold": {
    "summary": "<faithful reference summary, grounded only in the body — no inference>",
    "label": "<one controlled value — see ../rubric.md>"
  }
}
```
Controlled vocabulary for `label` + the scoring formula live in [`../rubric.md`](../rubric.md).

## Gold is frozen + needs human sign-off
Per Strop's discipline (design §7.8), **gold is frozen for all splits** and dev/heldout are **sealed**.
The **rubric + gold need human sign-off before they are frozen** — a wrong ruler can't be caught after
the fact. Workflow: a strong-reference-model pass produces draft `gold` for all items → human sign-off →
freeze. Keep the entity spread diverse on purpose, to exercise the full vocabulary rather than one label.
