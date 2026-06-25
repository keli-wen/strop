#!/usr/bin/env python3
"""Harness-level baseline cache for Strop (task-agnostic).

WHY THIS EXISTS
    The {bare, theta0}-on-<split> J-Scores are a DETERMINISTIC function of the experiment
    "frame" — student model + judge model + forward code + seed (theta0) + split data(+gold) +
    rubric — WHENEVER the task's forward is deterministic (temp=0) and the judge scores against
    FROZEN gold. When that holds, the baseline is INVARIANT across training runs, so recomputing
    it every run is wasted API. We compute it ONCE and cache it, keyed by a hash of the frame.

WHY A SCRIPT (not agent bash, not the workflow JS, not infer.py)
    The reuse decision must be a DETERMINISTIC hash match, not an agent's fuzzy judgment (that is
    the exact class of bug Strop keeps hardening against). This module OWNS the one definition of
    frameHash and the cache format so they can't drift between runs. The workflow JS has no fs;
    infer.py is per-task forward and never sees the JUDGE score this caches. So: mechanism here,
    orchestration in the workflow, scoring in the judge agent.

This module does NOT judge. The caller (workflow) supplies the two scores on a cache miss.

Commands (all print one JSON/line to stdout):
    hash  --task <dir> --split <s> --model <m> --judge <j>          -> prints the frame hash
    get   --task <dir> --split <s> --model <m> --judge <j>          -> {"hit":bool,"frameHash":..,"bare":..,"theta0":..,"n":..}
    put   --task <dir> --split <s> --model <m> --judge <j> \
          --bare <f> --theta0 <f> --n <int> [--frame <hash>]        -> writes cache JSON + appends contexts/baselines.md denote
"""
import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _file_sha(p: Path) -> str:
    try:
        return _sha(p.read_bytes())
    except OSError:
        return "MISSING"


def frame_hash(task_dir: str, split: str, model: str, judge: str) -> str:
    """Hash everything a bare/theta0 baseline score depends on. Any change -> new hash -> recompute."""
    td = Path(task_dir)
    parts = [f"model={model}", f"judge={judge}", f"split={split}"]
    parts.append("infer=" + _file_sha(td / "infer.py"))        # forward code (contains the bare prompt)
    parts.append("seed=" + _file_sha(td / "skill.seed.md"))    # theta0 weight
    parts.append("rubric=" + _file_sha(td / "rubric.md"))      # the judge's ruler
    data_dir = td / "data" / split
    files = sorted(data_dir.glob("*.jsonl")) if data_dir.exists() else []
    for f in files:                                            # split items + inline gold
        parts.append(f"{f.name}=" + _file_sha(f))
    return _sha("\n".join(parts).encode("utf-8"))[:16]


def cache_path(task_dir: str, split: str, fh: str) -> Path:
    task_name = Path(task_dir).name
    return Path(".runs") / task_name / "_baselines" / f"{split}.{fh}.json"


def cmd_hash(a) -> None:
    print(frame_hash(a.task, a.split, a.model, a.judge))


def cmd_get(a) -> None:
    fh = frame_hash(a.task, a.split, a.model, a.judge)
    cp = cache_path(a.task, a.split, fh)
    if cp.exists():
        try:
            d = json.loads(cp.read_text(encoding="utf-8"))
            print(json.dumps({"hit": True, "frameHash": fh,
                              "bare": d.get("bare"), "theta0": d.get("theta0"), "n": d.get("n")}))
            return
        except (OSError, json.JSONDecodeError):
            pass  # corrupt cache -> treat as miss
    print(json.dumps({"hit": False, "frameHash": fh}))


def cmd_put(a) -> None:
    fh = a.frame or frame_hash(a.task, a.split, a.model, a.judge)
    cp = cache_path(a.task, a.split, fh)
    cp.parent.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    entry = {"frameHash": fh, "split": a.split, "model": a.model, "judge": a.judge,
             "bare": a.bare, "theta0": a.theta0, "n": a.n, "computedAt": stamp}
    cp.write_text(json.dumps(entry, indent=2) + "\n", encoding="utf-8")

    denote = Path("contexts") / "baselines.md"
    denote.parent.mkdir(parents=True, exist_ok=True)
    if not denote.exists():
        denote.write_text(
            "# Strop baseline cache — denote (human-readable mirror of `.runs/<task>/_baselines/`)\n\n"
            "> Auto-appended by `baseline_cache.py put`. The AUTHORITATIVE cache is the per-frame JSON;\n"
            "> this file is a breadcrumb for humans/future sessions. One row = one computed baseline for a\n"
            "> frozen frame. A changed frame (student model / dev / rubric / seed / forward) gets a new\n"
            "> hash and a new row — never silently overwrites an old one.\n\n",
            encoding="utf-8")
    task_name = Path(a.task).name
    with denote.open("a", encoding="utf-8") as f:
        f.write(f"- `{task_name}` · {a.split} · student=`{a.model}` · judge=`{a.judge}` · "
                f"frame=`{fh}` · {stamp[:10]} · bare J={a.bare} / θ₀ J={a.theta0} (n={a.n})\n")
    print(json.dumps({"ok": True, "cache": str(cp), "denote": str(denote), "frameHash": fh}))


def main() -> None:
    ap = argparse.ArgumentParser(description="Strop baseline frame-hash cache")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("hash", "get", "put"):
        p = sub.add_parser(name)
        p.add_argument("--task", required=True, help="task dir, e.g. tasks/news-labeling")
        p.add_argument("--split", default="dev")
        p.add_argument("--model", required=True, help="student model id (STROP_MODEL)")
        p.add_argument("--judge", required=True, help="judge model id (e.g. sonnet)")
        if name == "put":
            p.add_argument("--bare", type=float, required=True)
            p.add_argument("--theta0", type=float, required=True)
            p.add_argument("--n", type=int, required=True)
            p.add_argument("--frame", default=None, help="use this exact frameHash (from the prior get)")
    a = ap.parse_args()
    {"hash": cmd_hash, "get": cmd_get, "put": cmd_put}[a.cmd](a)


if __name__ == "__main__":
    main()
