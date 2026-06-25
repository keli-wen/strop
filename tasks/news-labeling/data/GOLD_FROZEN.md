# GOLD FROZEN — news-labeling

**Status: FROZEN.** Frozen 2026-07-02. This is the fixed yardstick train/dev/heldout are scored
against (design §7.8, Mode B — frozen-gold). Do not edit gold during a run — see **Rule** below.

## What is frozen

- **Schema / vocabulary:** `news-taxonomy-v3` (vendored from the upstream LLMQuant
  `news-taxonomy-v2` spec) — 19 controlled `events` (+ `other`) and 43 controlled `topics`, one-shot L1 record
  `{title, abstract, summary, events, topics}`. Full vocab + boundary rules: `../rubric.md`.
  Value sets are frozen contract; only the instruction's boundary prose may still evolve.
- **Labeling method:** Sonnet 5 @ max effort, two independent labeling passes per item +
  a reconciliation pass per ticker (entity-blind rubric application), per `../gold.workflow.mjs`.
- **Where it lives:** inline, per item, under each row's `gold` field in
  `train/<TICKER>.jsonl`, `dev/<TICKER>.jsonl`, `heldout/<TICKER>.jsonl` (merged from the now-deleted
  `<TICKER>.gold.draft.jsonl` staging files by `../merge_gold.py`).

## Sign-off references (both required before this freeze; both satisfied 2026-07-02)

- Rubric scoring weights `0.35 events / 0.30 topics / 0.25 summary / 0.10 abstract` — HUMAN-SIGNED
  2026-07-02 (`../rubric.md`, "Aggregate score" section).
- Full-set gold review tables, human-reviewed and signed off:
  - `../../../docs/news-labeling/gold-review.AAPL-GOOGL.md` (AAPL — 6 rows, GOOGL — 8 rows; 14 total)
  - `../../../docs/news-labeling/gold-review.remaining-10.md` (AMZN 6, META 6, NVDA 6, TSLA 6,
    MSFT 8, MCD 3, MU 3, SOFI 3, UNH 3, VST 3; 47 total)
  - Both tables cover all 61 items; every row is either `✓` (2 passes agreed) or `⚠️` with the
    disagreement noted and a resolution recorded (which pass's label was kept, and why, per the
    rubric's boundary rules). No open ⚠️ remained at freeze time.

## Per-split item counts (61 total)

| split | tickers | items |
|---|---|---|
| train | AAPL, AMZN, META, NVDA, TSLA (6 each) | 30 |
| dev | GOOGL, MSFT (8 each) | 16 |
| heldout | MCD, MU, SOFI, UNH, VST (3 each) | 15 |
| **total** | 12 tickers | **61** |

Mechanical shape check (not the sign-off gate — see `../validate_gold.py` docstring): run
`python3 ../validate_gold.py 'train/*.jsonl' 'dev/*.jsonl' 'heldout/*.jsonl'`; must report
`OK: 61 row(s) in 12 file(s) conform to the controlled vocabulary`.

## Rule: frozen gold must never be edited during a run

Gold is the fixed yardstick. If it moves mid-run, scores stop being comparable across rounds and
dev/heldout selection becomes meaningless — this is the whole reason dev/heldout are sealed. Any
change to a `gold` field (or to the controlled vocabulary it draws from) after this freeze:

1. is **not** a routine edit — treat the current gold as read-only for the remainder of any run
   in progress;
2. requires **re-sign-off** (a fresh human review pass over the changed rows, at minimum — a
   vocabulary change requires re-review of every row that could use the new/changed values), and
3. should bump this file's freeze date and re-record the sign-off references above once done.

`*.jsonl.premerge.bak` files sit alongside each item file as the pre-merge (pre-gold) snapshot —
a quick local undo for the merge step (these `.bak` files are gitignored and stay local).
