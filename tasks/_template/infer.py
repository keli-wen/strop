#!/usr/bin/env python3
"""
Strop — TEMPLATE inference primitive (the "forward pass" / student).

This is a COPY-ME forward reference implementation. The ARCHITECTURE here is
generic (heads -> MAIN aggregate); only THREE spots are task-specific (look for
the `# === TASK-SPECIFIC: edit for your schema ===` banners): the output rule,
the prediction parser, and the bare-arm prompt. Fill them for your own output
schema, then you have a working forward.

  Home-of-record for the output SHAPE = `task.md` `## Output schema` (NOT here).
  This file + the skill/heads must conform to it; the optimizer must not change it.
  Filled example to copy from: `tasks/news-labeling/infer.py`.

Forward = mode A (design §7.5): this Python file is the FIXED architecture; the
learnable WEIGHTS are pure text injected into the prompts —

    skill.seed.md          = the MAIN skill (shared rules + output schema + aggregator)
    references/head-*.md    = per-head "angle" files (each a different lens / view)

Weight shape (i) — HEADS, in PARALLEL (not NN depth):

      item ────┬─ head_1 (MAIN skill + head-01 ref) ─► candidate_1 ─┐
               ├─ head_2 (MAIN skill + head-02 ref) ─► candidate_2 ─┤
               ├─ ...                                               ├─► MAIN skill
               └─ head_N (MAIN skill + head-NN ref) ─► candidate_N ─┘   AGGREGATES
                                                                         ► {summary, label}

      N independent head labelers, then ONE MAIN-skill aggregation/arbitration call
      = N+1 model calls per item. Credit is clean: each head's candidate is recorded
      so a later optimizer can do per-head credit assignment.

Degenerate cases (no aggregation step):
    * effective head_num == 1  -> the single head's output IS the result.
    * effective head_num == 0  -> single-skill: one call with ONLY the MAIN skill
                                  (also when --head-num 0 or references/ is missing/empty).

This is a STANDALONE script (provider-agnostic, OpenAI-compatible API) so you can
iterate FAST and run ANY student model. The harness reuses this exact primitive as
its "student"/forward step. It owns only the IO contract (obey --out and write
there as-is; sidecar names are derived from <out>). The bare arm (--no-skill) and
the cost column (<out>.usage.json) are this reference impl's RECOMMENDED features —
NOT harness hard requirements (design §7.7). Determinism: temp=0, and batch mode
writes ONLY to --out (+ its derived sidecars) → idempotent / smoke-safe.

Setup:
    pip install -r ../../requirements.txt        # just `openai`
    export STROP_BASE_URL=...   # e.g. https://openrouter.ai/api/v1
    export STROP_API_KEY=...
    export STROP_MODEL=...      # e.g. your chosen model id

Run (single, ad-hoc):
    python infer.py --title "<title>" --body "<body>"
    echo "<item text>" | python infer.py --title "..."        # body from stdin

Run (batch: jsonl of items -> jsonl of predictions):
    python infer.py --in data/dev/items.jsonl --out preds.jsonl
    # also writes per-head candidates next to --out: preds.jsonl.heads.jsonl
    # and (recommended) a token-usage / cost sidecar next to --out: preds.jsonl.usage.json

Run (bare arm — this reference impl's RECOMMENDED "without-skill" baseline; minimal built-in prompt):
    python infer.py --no-skill --in data/dev/items.jsonl --out bare.preds.jsonl

Item (input):        {"id", "title", "body", ...}              # input fields are your task's
Prediction (output): {"id", "summary", "label"}                # see task.md `## Output schema`
Sidecar (per item):  {"id", "candidates": [{"head", "summary", "label"}, ...]}
Usage sidecar (recommended): {"model", "calls", "prompt_tokens", "completion_tokens", "total_tokens"}
"""

import argparse
import json
import os
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DEFAULT_SKILL = Path(__file__).parent / "skill.seed.md"
DEFAULT_HEADS_DIR = Path(__file__).parent / "references"

# The output keys this script reads/writes, in one place. Edit alongside the three
# TASK-SPECIFIC banners below so the schema stays consistent (home-of-record =
# task.md `## Output schema`).
PRED_KEYS = ("summary", "label")

# === TASK-SPECIFIC: edit for your schema ===
# Every call must return the same JSON shape — heads, aggregator, and degenerate alike.
OUTPUT_RULE = (
    "Return ONLY a JSON object with keys: summary, label. No prose."
)

# === TASK-SPECIFIC: edit for your schema ===
# Bare baseline arm (--no-skill): a minimal system prompt with NO task knowledge,
# NO controlled vocabulary, NO heads — only the output contract. This is the
# "without" arm in the with/without-skill transfer comparison (design §7.6). It is
# a RECOMMENDED feature of this reference implementation, NOT a harness requirement
# (design §7.7): each task defines its own "bare" (a task-local fixed prompt), which
# only needs to stay consistent across models for the SAME task.
BARE_SYSTEM = (
    "You are reading one item (a title and a body). Write a short, faithful summary, "
    "then assign the single label that best fits it. No task-specific instructions or "
    "controlled vocabulary are provided — use your own judgment."
)


# ---------------------------------------------------------------------------
# weights: load the per-head "angle" reference files
# ---------------------------------------------------------------------------
def load_heads(heads_dir: Path, head_num: int):
    """Return [(name, text), ...] for the head 'angle' reference files.

    Read in sorted filename order (head-01-*.md, head-02-*.md, ...) and truncated
    to at most `head_num`. Tolerant: a missing/empty dir, or head_num <= 0, yields
    [] -> the single-skill degenerate forward.
    """
    if head_num <= 0 or not heads_dir.is_dir():
        return []
    files = sorted(p for p in heads_dir.glob("head-*.md") if p.is_file())
    files = files[:head_num]
    return [(p.name, p.read_text(encoding="utf-8")) for p in files]


# ---------------------------------------------------------------------------
# prompt builders (the architecture; weights get injected here)
# ---------------------------------------------------------------------------
def _article(title: str, body: str) -> str:
    return f"TITLE: {title}\n\nBODY:\n{body}"


def build_solo_messages(main_skill: str, title: str, body: str):
    """Degenerate single-skill forward: MAIN skill only (no head angle)."""
    return [
        {"role": "system", "content": main_skill + "\n\n" + OUTPUT_RULE},
        {"role": "user", "content": _article(title, body)},
    ]


def build_head_messages(main_skill: str, head_ref: str, title: str, body: str):
    """One head = MAIN skill (shared rules + schema) + this head's angle reference."""
    system = (
        main_skill
        + "\n\n## Your angle (apply this lens to the item)\n"
        + head_ref
        + "\n\n" + OUTPUT_RULE
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": _article(title, body)},
    ]


def build_aggregate_messages(main_skill: str, candidates: list, title: str, body: str):
    """MAIN skill as the aggregator/arbiter over the per-head candidate labelings.

    The candidate JSONs are the new input; the item is also passed so the
    aggregator can ground its summary fidelity and break ties on the source text.
    """
    system = (
        main_skill
        + "\n\n## Your role: aggregator\n"
        "Independent labelers ('heads') each judged the item from a different\n"
        "angle. Reconcile their candidate labels into ONE final, best labeling.\n"
        "Resolve disagreements using the rules above and the item text — do not\n"
        "blindly copy a single head.\n\n"
        + OUTPUT_RULE
    )
    cand_block = "\n".join(
        f"Head {i + 1} ({c.get('head') or 'main'}): "
        + json.dumps(
            {k: c.get(k, "") for k in PRED_KEYS},
            ensure_ascii=False,
        )
        for i, c in enumerate(candidates)
    )
    user = _article(title, body) + "\n\nCANDIDATE LABELINGS (one per head):\n" + cand_block
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": user},
    ]


# ---------------------------------------------------------------------------
# usage / cost accounting
# ---------------------------------------------------------------------------
class UsageTracker:
    """Accumulate token usage across every model call in one infer.py run.

    Forward is N+1 calls/item (N heads + 1 aggregate), so cost is the SUM over all
    calls. Persisted to <out>.usage.json (the design §7.6 'cost' column) plus a
    one-line stderr summary. This cost column is a RECOMMENDED feature of this
    reference implementation, NOT a harness hard requirement (design §7.7); the
    harness owns only the IO contract (the <out>.usage.json sidecar name follows its
    recommended suffix-derivation rule).
    """

    def __init__(self, model):
        self.model = model
        self.calls = 0
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self.total_tokens = 0
        self._lock = threading.Lock()   # batch runs items concurrently -> guard the counters

    def add(self, usage):
        """Fold in one response's usage object (provider-tolerant; may be None). Thread-safe."""
        with self._lock:
            self.calls += 1
            if usage is None:
                return
            p = getattr(usage, "prompt_tokens", 0) or 0
            c = getattr(usage, "completion_tokens", 0) or 0
            t = getattr(usage, "total_tokens", 0) or (p + c)
            self.prompt_tokens += p
            self.completion_tokens += c
            self.total_tokens += t

    def to_dict(self):
        return {
            "model": self.model,
            "calls": self.calls,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
        }

    def report(self, path=None):
        where = f" -> {path}" if path else ""
        print(
            f"usage: model={self.model} calls={self.calls} "
            f"tokens={self.total_tokens} (prompt {self.prompt_tokens}, "
            f"completion {self.completion_tokens}){where}",
            file=sys.stderr,
        )


# ---------------------------------------------------------------------------
# model call + forgiving parse
# ---------------------------------------------------------------------------
def call_model(messages, usage=None):
    from openai import OpenAI  # lazy import so --help works without the dep installed

    model = os.environ.get("STROP_MODEL")
    if not model:
        sys.exit("error: set STROP_MODEL (and STROP_BASE_URL / STROP_API_KEY)")
    client = OpenAI(
        base_url=os.environ.get("STROP_BASE_URL"),
        api_key=os.environ.get("STROP_API_KEY"),
    )
    resp = client.chat.completions.create(
        model=model,
        messages=messages,
        temperature=0,
        response_format={"type": "json_object"},  # drop this line if your provider lacks JSON mode
    )
    if usage is not None:                       # accumulate token usage (cost), if tracking
        usage.add(getattr(resp, "usage", None))
    return resp.choices[0].message.content


# === TASK-SPECIFIC: edit for your schema ===
def parse_pred(raw: str):
    """Forgivingly parse one model response into the output schema {summary, label}.

    If your schema adds a LIST field (e.g. tags), mirror news-labeling/infer.py's
    `_as_list` helper: missing/empty -> []; a bare string -> 1-element list; pass
    lists through. Keep parsing forgiving so a stray wrapper or prose can't crash a run.
    """
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError:
        start, end = raw.find("{"), raw.rfind("}")  # be forgiving: grab the first {...}
        obj = json.loads(raw[start:end + 1]) if start >= 0 else {}

    return {
        "summary": obj.get("summary", ""),   # open-ended str
        "label": obj.get("label", ""),       # controlled-vocab str (values in rubric.md)
    }


# ---------------------------------------------------------------------------
# forward: heads -> aggregate
# ---------------------------------------------------------------------------
def infer_one(main_skill: str, heads, item: dict, usage=None):
    """Run the heads forward for one item.

    Returns (pred, candidates):
      pred       = final {id?, summary, label}
      candidates = [{head, summary, label}, ...] one row per head call
                   (for per-head credit assignment by the optimizer; `head` is the
                   reference filename, or None for the degenerate single-skill call).

    `usage`, if given, is a UsageTracker that accumulates every model call's tokens.
    """
    title, body = item.get("title", ""), item.get("body", "")
    candidates = []

    if not heads:
        # Degenerate (0 heads): one call with the MAIN skill only (also the --no-skill bare arm).
        pred = parse_pred(call_model(build_solo_messages(main_skill, title, body), usage))
        candidates = [{"head": None, **pred}]
        final = pred
    else:
        # One forward call per head -> a candidate labeling from each angle.
        for name, ref in heads:
            cand = parse_pred(call_model(build_head_messages(main_skill, ref, title, body), usage))
            candidates.append({"head": name, **cand})

        if len(heads) == 1:
            # Degenerate (1 head): its output IS the result; skip aggregation.
            final = {k: candidates[0][k] for k in PRED_KEYS}
        else:
            # MAIN skill aggregates / arbitrates the N candidates into one answer.
            final = parse_pred(
                call_model(build_aggregate_messages(main_skill, candidates, title, body), usage)
            )

    pred = {"id": item["id"], **final} if "id" in item else final
    return pred, candidates


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(
        description="Strop template inference (heads forward -> summary + label)"
    )
    ap.add_argument("--skill", default=str(DEFAULT_SKILL),
                    help="MAIN / aggregator skill (the seed θ₀)")
    ap.add_argument("--heads-dir", default=str(DEFAULT_HEADS_DIR),
                    help="dir of per-head angle references (head-*.md, sorted)")
    ap.add_argument("--head-num", type=int, default=2,
                    help="max # of head files to use; 0 -> single-skill degenerate")
    ap.add_argument("--no-skill", action="store_true",
                    help="bare baseline arm: ignore --skill/--heads-dir/--head-num and use a "
                         "minimal built-in prompt (no task knowledge, no heads). This reference impl's "
                         "RECOMMENDED §7.6 'without' arm — not a harness requirement (§7.7).")
    ap.add_argument("--in", dest="infile", help="jsonl of items (batch mode)")
    ap.add_argument("--out",
                    help="jsonl for predictions (batch; default stdout). "
                         "Per-head candidates -> <out>.heads.jsonl")
    ap.add_argument("--title", default="")
    ap.add_argument("--body", default="")
    args = ap.parse_args()

    if args.no_skill:                         # bare baseline arm (this reference impl's recommended §7.6 "without"; not a harness req, §7.7)
        main_skill = BARE_SYSTEM              # minimal built-in prompt; no task knowledge, no heads
        heads = []                            # -> one degenerate call per item
    else:
        main_skill = Path(args.skill).read_text(encoding="utf-8")
        heads = load_heads(Path(args.heads_dir), args.head_num)

    usage = UsageTracker(os.environ.get("STROP_MODEL"))   # accumulate cost across all calls

    if args.infile:  # batch
        lines = [l for l in Path(args.infile).read_text(encoding="utf-8").splitlines() if l.strip()]
        items = [json.loads(l) for l in lines]
        # Concurrency-safe, atomic, IDEMPOTENT output. A harness forward-runner (a cheap model like
        # Haiku) has been observed to relaunch a SECOND infer.py against the same --out while a first
        # was still in flight — it wrongly judged the slow run to have stalled. Two processes writing
        # the file line-by-line interleave their bytes (one record cut mid-string by another, ids
        # duplicated) and a mid-run kill truncates it. Rather than merely refuse, we make the mistake
        # HARMLESS and self-correcting (harness engineering at the inference layer — assume the
        # driving agent may be dumb and steer it back on course):
        #   (1) exclusive lock on <out>.lock. Free -> run. HELD -> another forward is already
        #       producing this exact <out>: WAIT for it (poll up to LOCK_WAIT_S) instead of writing a
        #       corrupting parallel copy, and SAY SO on stderr so the agent stops flailing.
        #   (2) after waiting, if that run already produced a COMPLETE <out>, adopt it as a successful
        #       no-op — don't re-spend the API on an identical (temp=0) result.
        #   (3) otherwise write each stream to a private temp file, then os.replace() (atomic) at the
        #       end -> <out> is only ever ABSENT or a COMPLETE single-run file, never partial/
        #       interleaved, even if this process is killed part-way.
        lock_fh = None
        if args.out:
            import fcntl, tempfile, time
            LOCK_WAIT_S = 20 * 60   # a full split is one API call per item; wait generously
            lock_fh = open(args.out + ".lock", "w")
            contended = False
            try:
                fcntl.flock(lock_fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                contended = True
                sys.stderr.write(
                    f"note: a forward is ALREADY running for {args.out} (its .lock is held). This "
                    f"process will WAIT for it, not run a corrupting parallel copy. One model call per "
                    f"item just takes minutes — do NOT kill or relaunch anything.\n")
                deadline = time.time() + LOCK_WAIT_S
                while True:
                    try:
                        fcntl.flock(lock_fh, fcntl.LOCK_EX | fcntl.LOCK_NB); break
                    except BlockingIOError:
                        if time.time() >= deadline:
                            sys.exit(f"error: waited {LOCK_WAIT_S}s but another forward still holds "
                                     f"{args.out}.lock — it may be genuinely stuck. Do NOT blindly "
                                     f"relaunch/kill; inspect the running process, then retry once it exits.")
                        time.sleep(3)
            if contended:   # the run we waited on may have already produced <out>; adopt it as a no-op
                rows = Path(args.out).read_text(encoding="utf-8").splitlines() if os.path.exists(args.out) else []
                rows = [l for l in rows if l.strip()]
                done = len(rows) == len(items)
                for l in rows:
                    try: json.loads(l)
                    except Exception: done = False; break
                if done:
                    sys.stderr.write(f"note: the concurrent forward already produced {args.out} "
                                     f"({len(items)} rows) — this relaunch is a successful no-op.\n")
                    fcntl.flock(lock_fh, fcntl.LOCK_UN); lock_fh.close()
                    return
            _outdir = os.path.dirname(os.path.abspath(args.out)) or "."
            out = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=_outdir, prefix=".preds.", suffix=".tmp", delete=False)
            side = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=_outdir, prefix=".heads.", suffix=".tmp", delete=False)
        else:
            out, side = sys.stdout, None
        # Items are INDEPENDENT (one forward each), so run them CONCURRENTLY — a 30-item split was
        # ~30 sequential API calls (minutes) and overran the harness runner's wall-clock budget; a
        # thread pool cuts that to ~items/WORKERS waves. temp=0 per call is unchanged and results are
        # collected BY INDEX, so output stays deterministic and in input order. STROP_FORWARD_WORKERS
        # tunes concurrency (lower it if the provider rate-limits).
        workers = max(1, int(os.environ.get("STROP_FORWARD_WORKERS", "8")))

        def _do(idx_item):
            idx, it = idx_item
            pred, candidates = infer_one(main_skill, heads, it, usage)
            return idx, it, pred, candidates

        computed = [None] * len(items)
        if workers > 1 and len(items) > 1:
            with ThreadPoolExecutor(max_workers=workers) as ex:
                for idx, it, pred, candidates in ex.map(_do, list(enumerate(items))):
                    computed[idx] = (it, pred, candidates)
        else:
            for idx_item in enumerate(items):
                idx, it, pred, candidates = _do(idx_item)
                computed[idx] = (it, pred, candidates)

        for i, (it, pred, candidates) in enumerate(computed):
            out.write(json.dumps(pred, ensure_ascii=False) + "\n")
            if side is not None:
                row = {"id": it.get("id", i), "candidates": candidates}
                side.write(json.dumps(row, ensure_ascii=False) + "\n")
        usage_path = None
        if args.out:
            out.close()
            side.close()
            os.replace(out.name, args.out)                    # atomic publish: predictions
            os.replace(side.name, args.out + ".heads.jsonl")  # atomic publish: candidate sidecar
            usage_path = args.out + ".usage.json"   # cost sidecar (design §7.6; recommended, not a harness req — §7.7)
            _usage_tmp = usage_path + ".tmp"
            Path(_usage_tmp).write_text(
                json.dumps(usage.to_dict(), ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            os.replace(_usage_tmp, usage_path)
            fcntl.flock(lock_fh, fcntl.LOCK_UN)
            lock_fh.close()
            print(f"wrote {len(items)} predictions -> {args.out} "
                  f"(+ per-head candidates -> {args.out}.heads.jsonl); "
                  f"heads={len(heads)}", file=sys.stderr)
        elif heads:
            print("note: batch to stdout — per-head candidate sidecar skipped "
                  "(give --out to capture it)", file=sys.stderr)
        usage.report(usage_path)
    else:  # single, ad-hoc
        body = args.body or sys.stdin.read()
        pred, _ = infer_one(main_skill, heads, {"title": args.title, "body": body}, usage)
        print(json.dumps(pred, ensure_ascii=False, indent=2))
        usage.report()


if __name__ == "__main__":
    main()
