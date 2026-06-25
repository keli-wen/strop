#!/usr/bin/env python3
"""
Strop — news-labeling GOLD validator (a cheap mechanical safety net, NOT the gate).

The real gate on gold is human sign-off (design §7.8). This script just catches
vocab/shape violations BEFORE human eyes, so review time is spent on judgment calls
(the ⚠️ disagreements in docs/news-labeling/gold-review.md), not on typos.

It is the TASK's own validator (per design §7.7: the controlled vocabulary is
task-owned, so the check that enforces it lives in the task, like infer.py — the
harness's strop-gold.workflow.mjs just RUNS it over the drafts). Pure stdlib, no deps.

Checks each draft row {"id": ..., "gold": {title, abstract, summary, events, topics}}
(schema = news-taxonomy-v3, one-shot L1 record):
  - id present; gold is an object with all five fields
  - title      : non-empty string (cleaned substantive headline)
  - abstract   : non-empty string (1-2 sentence lead-fact scan surface)
  - summary    : non-empty string (label-complete faithful abstract)
  - events     : ordered list, 1..3, each in the 19 controlled events (or `other`), no duplicates
  - topics     : ordered list, 0..4, each in the 43 controlled topics, no duplicates
                 (0 is VALID: a subject-less administrative filing — e.g. routine AGM results —
                  has no sector subject; forcing >=1 would re-import the issuer-industry bug)
Membership in the controlled sets below also enforces snake_case (every allowed value
is snake_case), so a stray Capitalized / hyphenated value fails as "not in vocab".

Usage:
    python validate_gold.py data/train/AAPL.gold.draft.jsonl ...
    python validate_gold.py 'data/{train,dev,heldout}/*.gold.draft.jsonl'   # brace+glob expanded here too
Exit code: 0 if every row conforms, 1 if any violation (violations printed as
<file>:<id>: <reason>).

NOTE: keep EVENTS / TOPICS in sync with rubric.md — that file is the source of truth
(itself vendored from LLMQuant `news-taxonomy-v3`). If the rubric's vocab changes, update both.
"""

import glob
import json
import re
import sys
from pathlib import Path

# --- controlled vocabulary (news-taxonomy-v3; mirror of rubric.md, the source of truth) ---
EVENTS = {
    "earnings", "guidance", "m_and_a", "partnership", "product",
    "regulatory_approval", "regulatory", "legal", "leadership_change", "workforce",
    "restructuring", "bankruptcy", "capital_action", "credit_rating", "analyst_rating",
    "accounting_audit", "operational_incident", "shareholder_meeting", "strategic_update",
    "other",
}  # 19 + `other`

TOPICS = {
    # Technology & Communications (10)
    "semiconductors", "software", "cloud_computing", "cybersecurity",
    "artificial_intelligence", "consumer_electronics", "it_hardware_networking",
    "telecommunications", "media_entertainment", "internet_services",
    # Healthcare (4)
    "biotech_pharma", "medical_devices", "life_sciences_tools", "healthcare_services",
    # Financials (6)
    "banking", "capital_markets", "insurance", "fintech", "crypto_digital_assets", "real_estate",
    # Consumer (5)
    "automotive", "retail", "consumer_packaged_goods", "apparel_luxury", "restaurants_leisure",
    # Industrials (5)
    "aerospace_defense", "industrial_machinery", "transportation_logistics",
    "construction_engineering", "business_services",
    # Energy / Materials / Utilities (8)
    "oil_gas", "renewable_energy", "utilities", "metals_mining", "chemicals",
    "agriculture_food_production", "paper_packaging_forestry", "environmental_services",
    # Emerging (3)
    "space_economy", "quantum_computing", "data_centers",
    # Macro & Cross-asset (2)
    "macroeconomics_policy", "geopolitics_trade",
}  # 43

MAX_TOPICS = 4
MAX_EVENTS = 3
_BRACE = re.compile(r"\{([^{}]*)\}")


def expand(args):
    """Expand shell-style {a,b} braces then globs, so unexpanded patterns still work."""
    out = []
    for arg in args:
        m = _BRACE.search(arg)
        candidates = []
        if m:
            opts = m.group(1).split(",")
            candidates = [arg[: m.start()] + o + arg[m.end():] for o in opts]
        else:
            candidates = [arg]
        for c in candidates:
            hits = glob.glob(c)
            out.extend(hits if hits else ([c] if not any(ch in c for ch in "*?[") else []))
    # de-dup, keep order
    return list(dict.fromkeys(out))


def check_gold(gold):
    """Return a list of violation reasons for one `gold` object (empty = clean)."""
    errs = []
    if not isinstance(gold, dict):
        return ["`gold` is not an object"]

    # text tiers: title / abstract / summary (containment chain — content checks are the judge's job)
    for field in ("title", "abstract", "summary"):
        v = gold.get(field)
        if not isinstance(v, str) or not v.strip():
            errs.append(f"{field} missing/empty")

    # events (flat ordered list, 1..3, most central first)
    events = gold.get("events", [])
    if not isinstance(events, list):
        errs.append("events is not a list")
        events = []
    if not (1 <= len(events) <= MAX_EVENTS):
        errs.append(f"events has {len(events)} (expected 1..{MAX_EVENTS}, ordered, prefer 1)")
    if len(events) != len(set(events)):
        errs.append("events has duplicates")
    for e in events:
        if e not in EVENTS:
            errs.append(f"event {e!r} not in the 19+other controlled events")

    # topics (flat ordered list, 0..4, most central first; 0 valid for subject-less filings)
    if "topics" not in gold:
        errs.append("topics field missing")
    topics = gold.get("topics", [])
    if not isinstance(topics, list):
        errs.append("topics is not a list")
        topics = []
    if len(topics) > MAX_TOPICS:
        errs.append(f"topics has {len(topics)} (expected 0..{MAX_TOPICS}, ordered)")
    if len(topics) != len(set(topics)):
        errs.append("topics has duplicates")
    for t in topics:
        if t not in TOPICS:
            errs.append(f"topic {t!r} not in the 43 controlled topics (check snake_case / typo)")

    return errs


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit("usage: python validate_gold.py <draft.jsonl ...>  (globs / {a,b} braces ok)")

    files = expand(args)
    if not files:
        sys.exit(f"no files matched: {' '.join(args)}")

    rows = 0
    violations = []  # "<file>:<id>: <reason>"
    for fp in files:
        text = Path(fp).read_text(encoding="utf-8")
        for lineno, line in enumerate(text.splitlines(), 1):
            line = line.strip()
            if not line:
                continue
            rows += 1
            try:
                row = json.loads(line)
            except json.JSONDecodeError as e:
                violations.append(f"{fp}:L{lineno}: invalid JSON ({e})")
                continue
            rid = row.get("id", f"L{lineno}")
            if "gold" not in row:
                violations.append(f"{fp}:{rid}: row has no `gold` block")
                continue
            for reason in check_gold(row["gold"]):
                violations.append(f"{fp}:{rid}: {reason}")

    for v in violations:
        print(v)
    if violations:
        print(f"\nFAIL: {len(violations)} violation(s) across {rows} row(s) in {len(files)} file(s)")
        sys.exit(1)
    print(f"OK: {rows} row(s) in {len(files)} file(s) conform to the controlled vocabulary")


if __name__ == "__main__":
    main()
