#!/usr/bin/env python3
"""
Strop — news-labeling GOLD merge (draft -> item rows), the design's post-sign-off step.

Human sign-off on the draft `gold` blocks happens in review docs, not in code (design §7.8,
docs/news-labeling/gold-review.*.md). Once every row is signed off, THIS script does the
purely mechanical part: fold each `<TICKER>.gold.draft.jsonl` row's `gold` object into the
matching row of the real `<TICKER>.jsonl` item file, by `id`. It does not judge content —
that was the review docs' job; this only checks shape (ids line up 1:1) before touching disk.

Pure stdlib, no deps. Companion to validate_gold.py (which should be run on the *merged*
item files afterward — it reads `row["gold"]` from any row, draft or merged, so it works
unchanged as the post-merge check).

Matching + safety:
  - Draft rows are matched to items STRICTLY by `id`. Any mismatch is a HARD FAIL:
      * a draft id with no matching item
      * an item with no matching draft row
      * item count != draft count for a ticker
      * a duplicate id within either file (would make matching ambiguous)
    On any failure, the WHOLE RUN aborts (nonzero exit) with NO files written — this is a
    two-phase run (plan everything, validate everything, only then write anything) precisely
    so a bad ticker can't leave other tickers half-merged.
  - Idempotent: re-running overwrites each item's `gold` field cleanly (safe to re-run after
    a draft correction, before the drafts are deleted).
  - Every other item field + the original item-file line order is preserved untouched.
  - Before rewriting a file in place, the pre-merge original is backed up to
    `<file>.premerge.bak` — but only if that backup does not already exist, so re-running the
    merge never clobbers the ONE true pre-merge snapshot. Most of this repo is not git-tracked,
    so this backup is the only undo.

Usage:
    python merge_gold.py data/train/AAPL.jsonl ...
    python merge_gold.py 'data/{train,dev,heldout}/*.jsonl'   # brace+glob expanded here too
                                                                # (draft files are auto-excluded
                                                                #  even if a glob would match them)
Each `<TICKER>.jsonl` given must have a sibling `<TICKER>.gold.draft.jsonl` in the same directory.

Exit code: 0 if every listed ticker merged cleanly, 1 if any error (errors printed as
<file>:<id>: <reason>, nothing written in that case).
"""

import glob
import json
import re
import sys
from collections import Counter
from pathlib import Path

_BRACE = re.compile(r"\{([^{}]*)\}")


def expand(args):
    """Expand shell-style {a,b} braces then globs (mirrors validate_gold.py's `expand`), then
    drop any `*.gold.draft.jsonl` matches — the merge target list is always item files; the
    matching draft is located next to each one, never passed in directly."""
    out = []
    for arg in args:
        m = _BRACE.search(arg)
        if m:
            opts = m.group(1).split(",")
            candidates = [arg[: m.start()] + o + arg[m.end():] for o in opts]
        else:
            candidates = [arg]
        for c in candidates:
            hits = glob.glob(c)
            out.extend(hits if hits else ([c] if not any(ch in c for ch in "*?[") else []))
    out = [f for f in out if not f.endswith(".gold.draft.jsonl")]
    return list(dict.fromkeys(out))  # de-dup, keep order


def read_jsonl(path):
    """Parse a JSONL file into a list of dicts (blank lines skipped). Raises SystemExit with a
    file:line-tagged message on malformed JSON, rather than letting a raw traceback out."""
    rows = []
    text = Path(path).read_text(encoding="utf-8")
    for lineno, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError as e:
            raise SystemExit(f"{path}:L{lineno}: invalid JSON ({e})")
    return rows


def draft_path_for(item_path):
    """`<dir>/<TICKER>.jsonl` -> `<dir>/<TICKER>.gold.draft.jsonl` (sibling, by convention)."""
    p = Path(item_path)
    return p.with_name(p.stem + ".gold.draft.jsonl")


def plan_merge(item_fp, draft_fp):
    """Compute the merged rows for one ticker. Returns (merged_rows, errors); merged_rows is
    None if errors is non-empty. Pure computation — no filesystem writes here."""
    errors = []
    items = read_jsonl(item_fp)
    drafts = read_jsonl(draft_fp)

    item_ids = [it.get("id") for it in items]
    draft_ids = [d.get("id") for d in drafts]

    for i, c in Counter(item_ids).items():
        if c > 1:
            errors.append(f"{item_fp}:{i}: duplicate id ({c}x) in item file")
    for i, c in Counter(draft_ids).items():
        if c > 1:
            errors.append(f"{draft_fp}:{i}: duplicate id ({c}x) in draft file")

    item_id_set = set(item_ids)
    draft_id_set = set(draft_ids)

    for d in drafts:
        if "gold" not in d:
            errors.append(f"{draft_fp}:{d.get('id', '?')}: draft row has no `gold` block")
        if d.get("id") not in item_id_set:
            errors.append(f"{draft_fp}:{d.get('id', '?')}: draft id has no matching item in {item_fp}")
    for it in items:
        if it.get("id") not in draft_id_set:
            errors.append(f"{item_fp}:{it.get('id', '?')}: item has no matching draft row in {draft_fp}")

    if len(items) != len(drafts):
        errors.append(
            f"{item_fp}: item count {len(items)} != draft count {len(drafts)} ({draft_fp})"
        )

    if errors:
        return None, errors

    gold_by_id = {d["id"]: d["gold"] for d in drafts}
    merged = []
    for it in items:
        row = dict(it)  # shallow copy: preserves existing key order; `gold` set/replaced below
        row["gold"] = gold_by_id[row["id"]]
        merged.append(row)
    return merged, []


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(
            "usage: python merge_gold.py <item.jsonl ...>  (globs / {a,b} braces ok)\n"
            "       each <TICKER>.jsonl needs a sibling <TICKER>.gold.draft.jsonl"
        )

    files = expand(args)
    if not files:
        sys.exit(f"no files matched: {' '.join(args)}")

    # --- phase 1: plan + validate everything; write NOTHING yet ---
    all_errors = []
    plans = {}  # item_fp -> merged rows
    for fp in files:
        if not Path(fp).exists():
            all_errors.append(f"{fp}: item file not found")
            continue
        draft_fp = draft_path_for(fp)
        if not draft_fp.exists():
            all_errors.append(f"{fp}: no matching draft file ({draft_fp})")
            continue
        merged, errs = plan_merge(fp, str(draft_fp))
        if errs:
            all_errors.extend(errs)
            continue
        plans[fp] = merged

    if all_errors:
        for e in all_errors:
            print(e)
        print(f"\nABORT: {len(all_errors)} error(s); no files were written", file=sys.stderr)
        sys.exit(1)

    # --- phase 2: everything validated clean; now back up + write, file by file ---
    total = 0
    for fp in files:
        merged = plans[fp]
        path = Path(fp)
        bak = Path(str(path) + ".premerge.bak")
        if not bak.exists():
            bak.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
            bak_note = f"backup -> {bak.name}"
        else:
            bak_note = "backup already present, kept"
        out_text = "\n".join(json.dumps(row, ensure_ascii=False) for row in merged) + "\n"
        path.write_text(out_text, encoding="utf-8")
        print(f"{fp}: merged {len(merged)} row(s) ({bak_note})")
        total += len(merged)

    print(f"\nOK: merged {total} row(s) across {len(plans)} file(s)")


if __name__ == "__main__":
    main()
