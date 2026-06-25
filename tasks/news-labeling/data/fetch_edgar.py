#!/usr/bin/env python3
"""
Fetch MAG7 + cross-sector 8-K **EX-99 press releases** from SEC EDGAR (public, no key)
and lay them out as the Strop news-labeling EXAMPLE dataset (train / dev / heldout).

Why EDGAR-direct (not the upstream production ingestion pipeline):
  - EX-99 exhibits are PUBLIC SEC records -> license-clean to redistribute in a public repo
    (scraping a news wire would be a copyright problem; EX-99 is the company's own filed text).
  - No API key needed, and anyone can re-run THIS script to regenerate the dataset byte-for-byte
    (reproducibility — we expose both the dataset and how it was built).

Split design (by COMPANY, so dev/heldout test generalization to UNSEEN entities, which is what
the "skill may cite text signals, never entities" regularization demands):
  train   = 5 MAG7  (AAPL AMZN TSLA NVDA META)  -- optimizer sees input + gold + failure reasons
  dev     = 2 MAG7  (MSFT GOOGL)                -- scalar-only, round selection
  heldout = 5 cross-sector (MU SOFI UNH VST MCD)-- out-of-distribution, opened once

Output: tasks/news-labeling/data/<split>/<TICKER>.jsonl, one item per line:
  {id, ticker, company, filed_at, accession, item_codes, exhibit, source_url, title, body}
GOLD labels ({title, abstract, summary, events, topics}; news-taxonomy-v3) are added in a LATER step
(strong-reference-model pass + human sign-off, per the Strop rubric discipline). `item_codes`
is kept so that step can bootstrap silver labels from the 8-K Item->event mapping
(2.02->earnings, 5.02->leadership_change, ...).

Stdlib only. Polite to EDGAR (descriptive User-Agent + throttle, well under the 10 req/s limit).

    python fetch_edgar.py            # fetch all splits
    python fetch_edgar.py --dry-run  # list what WOULD be fetched, no writes
"""
import argparse
import json
import re
import sys
import time
import urllib.request
import html as htmllib
from collections import Counter, OrderedDict
from pathlib import Path

UA = "Strop news-labeling example (set-your-contact@example.com)"  # SEC fair-access: put YOUR contact here before running
DATE_FLOOR = "2024-01-01"                              # lean window; EDGAR returns newest-first
HERE = Path(__file__).resolve().parent                 # .../tasks/news-labeling/data

# ticker -> (CIK, split, legal name). 5 MAG7 train / 2 MAG7 dev / 5 cross-sector heldout.
COMPANIES = OrderedDict([
    ("AAPL",  ("0000320193", "train",   "Apple Inc.")),
    ("AMZN",  ("0001018724", "train",   "Amazon.com, Inc.")),
    ("TSLA",  ("0001318605", "train",   "Tesla, Inc.")),
    ("NVDA",  ("0001045810", "train",   "NVIDIA Corporation")),
    ("META",  ("0001326801", "train",   "Meta Platforms, Inc.")),
    ("MSFT",  ("0000789019", "dev",     "Microsoft Corporation")),
    ("GOOGL", ("0001652044", "dev",     "Alphabet Inc.")),
    ("MU",    ("0000723125", "heldout", "Micron Technology, Inc.")),
    ("SOFI",  ("0001818874", "heldout", "SoFi Technologies, Inc.")),
    ("UNH",   ("0000731766", "heldout", "UnitedHealth Group Incorporated")),
    ("VST",   ("0001692819", "heldout", "Vistra Corp.")),
    ("MCD",   ("0000063908", "heldout", "McDonald's Corporation")),
])
TARGET_PER_COMPANY = {"train": 6, "dev": 8, "heldout": 3}   # -> ~30 / ~16 / ~15 items

# EX-99 exhibit detection: read the Type column of the filing index page. Filename matching is
# unreliable (e.g. VST names its press release "vistra-...earningsre.htm" — no "ex99" in it); the
# index.json "type" field is just a UI icon. The index.htm Document-Format-Files table is the
# authoritative Document->Type map.
EX99_ROW_RE = re.compile(
    r'href="([^"]+\.(?:htm|html|txt))"[^>]*>[^<]*</a>\s*</td>\s*<td[^>]*>\s*(EX-99[.\d]*)\s*</td>', re.I)
# Leading EDGAR/iXBRL chrome lines to drop so the body starts at the real headline.
PREAMBLE_JUNK_RE = re.compile(r"^(?:document|ex-?99(?:\.\d+)?|exhibit\s*99(?:\.\d+)?|\d+)$", re.I)
# Clean silver event from the 8-K item code (only the unambiguous ones; the rest -> gold step).
ITEM_EVENT = {"2.02": "earnings", "5.02": "leadership_change"}


def get(url, raw=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    time.sleep(0.2)                                    # ~5 req/s, half the SEC ceiling
    return data if raw else data.decode("utf-8", "replace")


def clean_html(raw):
    """Lightweight HTML -> readable text (stdlib only). Press releases are mostly prose, so this
    is adequate for the example; the prod pipeline does richer markdown/table cleaning."""
    s = re.sub(r"(?is)<(script|style).*?</\1>", " ", raw)
    s = re.sub(r"(?i)<(br|/p|/div|/tr|/h[1-6]|/li)\s*>", "\n", s)
    s = re.sub(r"(?s)<[^>]+>", " ", s)
    s = htmllib.unescape(s)
    s = re.sub(r"[ \t ]+", " ", s)
    s = re.sub(r"\n[ \t]+", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def strip_preamble(text):
    """Drop leading EDGAR/iXBRL chrome (filename lines, 'Document', 'Exhibit 99.x', seq/page
    numbers, inline-XBRL fact dumps) so the body starts at the real headline."""
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        t = lines[i].strip()
        low = t.lower()
        if (not t or len(t) < 3
                or low.endswith((".htm", ".html"))
                or PREAMBLE_JUNK_RE.match(low)
                or re.match(r"^[\w.\-]+\s+(?:FALSE|TRUE)\b", t)):   # iXBRL cover fact line
            i += 1
            continue
        break
    return "\n".join(lines[i:]).strip()


def pick_title(text, fallback):
    """First substantive line of a press release; fall back to a synthesized title."""
    for line in text.splitlines():
        t = line.strip()
        if len(t) >= 12 and not t.lower().startswith(("for immediate", "page ", "united states")):
            return t[:200]
    return fallback


def list_8ks(cik):
    d = json.loads(get(f"https://data.sec.gov/submissions/CIK{cik}.json"))
    r = d["filings"]["recent"]
    out = []
    for form, date, items, doc, acc in zip(
        r["form"], r["filingDate"], r["items"], r["primaryDocument"], r["accessionNumber"]
    ):
        if form == "8-K" and date >= DATE_FLOOR:
            out.append({"date": date, "items": re.findall(r"\d+\.\d+", items), "doc": doc, "acc": acc})
    return out                                         # already newest-first


def select_diverse(filings, n):
    """Round-robin across primary 8-K item codes so we get a SPREAD of event types
    (not just earnings), newest-first within each bucket."""
    buckets = OrderedDict()
    for f in filings:
        key = f["items"][0] if f["items"] else "?"
        buckets.setdefault(key, []).append(f)
    picked = []
    while len(picked) < n and any(buckets.values()):
        for key in list(buckets):
            if buckets[key]:
                picked.append(buckets[key].pop(0))
                if len(picked) >= n:
                    break
    return picked


def find_ex99(cik, acc):
    """Authoritative EX-99 detection via the filing index page's Type column. Returns the absolute
    URL of the lowest-numbered EX-99 (EX-99.1 = the press release; EX-99.2 = financial tables), or None."""
    accnd = acc.replace("-", "")
    base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accnd}"
    try:
        pairs = EX99_ROW_RE.findall(get(f"{base}/{acc}-index.html"))
    except Exception:
        return None
    if not pairs:
        return None

    def num(t):
        m = re.search(r"99\.(\d+)", t)
        return int(m.group(1)) if m else 0

    href = sorted(pairs, key=lambda p: num(p[1]))[0][0]
    return ("https://www.sec.gov" + href) if href.startswith("/") else href


def exhibit_or_body(cik, acc, primary_doc):
    """Prefer the EX-99 press release; fall back to the 8-K body itself (e.g. 5.02 with no EX-99)."""
    ex = find_ex99(cik, acc)
    if ex:
        return ex, "ex99"
    accnd = acc.replace("-", "")
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accnd}/{primary_doc}", "8k_body"


def main():
    ap = argparse.ArgumentParser(description="Fetch 8-K EX-99 press releases -> Strop example dataset")
    ap.add_argument("--dry-run", action="store_true", help="list what would be fetched; no writes / no doc fetches")
    args = ap.parse_args()

    tally = Counter()
    events = Counter()
    for tk, (cik, split, name) in COMPANIES.items():
        try:
            filings = list_8ks(cik)
        except Exception as e:
            print(f"[{tk}] submissions FAIL: {e}", file=sys.stderr)
            continue
        sel = select_diverse(filings, TARGET_PER_COMPANY[split])
        if args.dry_run:
            print(f"[{tk}] {split}: would fetch {len(sel)} of {len(filings)} 8-Ks "
                  f"(items: {Counter(f['items'][0] if f['items'] else '?' for f in sel)})")
            continue
        rows = []
        for f in sel:
            try:
                url, kind = exhibit_or_body(cik, f["acc"], f["doc"])
                text = clean_html(get(url, raw=True).decode("utf-8", "replace"))
                if kind == "8k_body":
                    # The 8-K primaryDocument is an inline-XBRL cover: skip the leading fact dump
                    # (CIKs / dates / "TICKER:...Member") by starting at the canonical SEC header.
                    m = re.search(r"securities and exchange commission", text, re.I)
                    if m:
                        text = text[m.start():]
                body = strip_preamble(text)
            except Exception as e:
                print(f"[{tk}] {f['acc']} fetch FAIL: {e}", file=sys.stderr)
                continue
            if len(body) < 200:                        # skip empty/near-empty
                continue
            body = body[:20000]
            primary = f["items"][0] if f["items"] else ""
            title = (pick_title(body, f"{name} 8-K {f['date']}") if kind == "ex99"
                     else f"{name} — 8-K {f['date']} (item {primary})")
            rows.append(OrderedDict([
                ("id", f"{tk}-{f['date']}-{f['acc'][-6:]}"),
                ("ticker", tk), ("company", name), ("filed_at", f["date"]),
                ("accession", f["acc"]), ("item_codes", f["items"]), ("exhibit", kind),
                ("source_url", url), ("title", title), ("body", body),
            ]))
            events[ITEM_EVENT.get(primary, primary or "?")] += 1
        outdir = HERE / split
        outdir.mkdir(parents=True, exist_ok=True)
        (outdir / f"{tk}.jsonl").write_text(
            "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
        tally[split] += len(rows)
        print(f"[{tk}] {split}: {len(rows)} items -> {outdir.relative_to(HERE.parent.parent.parent)}/{tk}.jsonl")

    if not args.dry_run:
        print(f"\nTOTALS by split: {dict(tally)}")
        print(f"item-code / silver-event spread: {dict(events)}")


if __name__ == "__main__":
    main()
