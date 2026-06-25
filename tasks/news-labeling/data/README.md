<!-- 中文版见 README.zh.md · Chinese version: README.zh.md -->

# News Labeling — Example Dataset

The example dataset Strop trains/evaluates on: **MAG7 + cross-sector 8-K press releases (EX-99)**
pulled straight from **SEC EDGAR**. Each item is one filing's text; the harness learns a skill that
summarizes it and assigns controlled-vocabulary labels.

## Provenance & license

- **Source:** SEC EDGAR — 8-K filings and their **EX-99 exhibits** (the company's own press release),
  or the 8-K body itself when a filing has no EX-99 (e.g. a leadership-change 8-K).
- **License:** EX-99 exhibits are **public SEC records**, so they are clean to redistribute in this
  public repo. (This is *why* we use EX-99/EDGAR rather than scraping a news wire — that would be a
  copyright problem.)
- **Reproducible:** everything here is regenerated from scratch by [`fetch_edgar.py`](./fetch_edgar.py)
  (Python stdlib only, no API key — EDGAR is public). The upstream production pipeline ingests
  from a commercial feed; this script is the public-example path.

```bash
python fetch_edgar.py            # regenerate train/ dev/ heldout/
python fetch_edgar.py --dry-run  # show what would be fetched, no writes
```

## Splits (by company)

The split is **by company**, not by random item — so dev/heldout test whether the learned skill
**generalizes to unseen entities** (which is exactly what Strop's "rules may cite text signals,
never entities" regularization demands).

| split | companies | role | items |
|---|---|---|---|
| **train** | AAPL, AMZN, TSLA, NVDA, META (5 MAG7) | optimizer sees input + gold + per-item failure reasons | 30 |
| **dev** | MSFT, GOOGL (2 MAG7) | in-distribution, **scalar-only**, picks the round | 16 |
| **heldout** | MU, SOFI, UNH, VST, MCD (cross-sector) | out-of-distribution, opened **once** for the final number | 15 |

- **train** deliberately includes **TSLA / AAPL / AMZN** — the documented "text-signal" hard cases
  the optimizer should learn from (see `../task.md`).
- **heldout** is cross-sector on purpose — semiconductors/memory (MU), fintech (SOFI), healthcare
  (UNH), utilities/power (VST), restaurants (MCD) — the least MAG7-like test of generalization.
- This is a **lean first pass** (~61 items, window 2024–2026). Small N → lean on **repeated judging
  + k-fold** to denoise round selection (see the design), rather than just enlarging the splits.

## Layout

```
data/
  fetch_edgar.py        # reproducible fetcher (stdlib, no key)
  train/<TICKER>.jsonl   dev/<TICKER>.jsonl   heldout/<TICKER>.jsonl
```
One JSON object per line. The forward runner globs `<split>/*.jsonl` and concatenates.

## Item schema (input — present now)

```json
{
  "id": "AAPL-2026-04-30-000011",
  "ticker": "AAPL",
  "company": "Apple Inc.",
  "filed_at": "2026-04-30",
  "accession": "0000320193-26-000011",
  "item_codes": ["2.02", "9.01"],
  "exhibit": "ex99",                 // "ex99" = clean press release · "8k_body" = 8-K body fallback
  "source_url": "https://www.sec.gov/Archives/edgar/data/320193/.../a8-kex991....htm",
  "title": "Apple reports second quarter results",
  "body": "...cleaned press-release text..."
}
```

The forward pass reads only `title` + `body`. The rest is **provenance** (re-fetch / audit) and the
split-by-company key.

## Gold schema (labels — added next, L2-classifier parity)

Gold is **FROZEN** (2026-07-02; see **Status** below). It mirrors the LLMQuant **one-shot L1**
record (`news-taxonomy-v3`) and is stored inline per item under `gold`:

```json
{
  "gold": {
    "title": "cleaned headline of what happened",
    "abstract": "1–2 sentences stating the lead fact; derivable from the summary",
    "summary": "faithful, information-dense; grounded only in the body — no inference.",
    "events": ["earnings", "capital_action"],          // ORDERED, 1–3 of 19 (or `other`), most-central first
    "topics": ["semiconductors", "artificial_intelligence"]  // ORDERED, ≤ 4 of 43 (may be [])
  }
}
```

**Controlled vocabulary** — `news-taxonomy-v3` (vendored from the upstream LLMQuant `news-taxonomy-v2` spec;
the full list + per-value boundary prose + scoring lives in [`../rubric.md`](../rubric.md)):

- **`events` (19 + `other`, ordered 1–3):** `earnings`, `guidance`, `m_and_a`, `partnership`, `product`,
  `regulatory_approval`, `regulatory`, `legal`, `leadership_change`, `workforce`, `restructuring`,
  `bankruptcy`, `capital_action`, `credit_rating`, `analyst_rating`, `accounting_audit`,
  `operational_incident`, `strategic_update`, `shareholder_meeting`, + `other`.
- **`topics` (43, ordered ≤4):** grouped as Technology/Communications, Healthcare, Financials,
  Consumer, Industrials, Energy/Materials/Utilities, Emerging, and Macro — full list in `../rubric.md`.

**Silver hint for gold-building:** the `item_codes` field carries the 8-K item codes, which map
cleanly to a starting `events` value for some filings — `2.02 → earnings`, `5.02 → leadership_change`,
`5.07 → shareholder_meeting`. The gold step bootstrapped from these, then a strong reference model
filled `title` / `abstract` / `summary` / `topics` / ambiguous events.

## Status

- ✅ **Inputs fetched + split** (this file documents them).
- ✅ **Gold frozen 2026-07-02** — all 61 items signed off and merged into each item's `gold`; see
  `GOLD_FROZEN.md`. (Discipline: dev/heldout are **sealed** and the **rubric + gold needed human
  sign-off before freezing** — a wrong ruler can't be caught after the fact.)
- The event spread across the fetched filings (earnings, M&A, capital raises, a cybersecurity
  incident, board changes, agreements, votes) is intentional, to exercise the full taxonomy rather
  than earnings-only.
