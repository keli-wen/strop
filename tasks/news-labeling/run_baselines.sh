#!/usr/bin/env bash
# ============================================================================
# Strop — news-labeling PRE-TRAINING BASELINE matrix (a RUNBOOK, not CI).
#
# This is NOT wired into any workflow and nothing calls it automatically. It is
# meant to be READ, then run BY HAND once STROP_*/DEEPSEEK_*_MODEL are filled in
# (see ../../.env.example). Nothing in here executes automatically at repo build
# time or from a Claude Code Workflow — this file is a plain shell script the
# human operator invokes directly:
#
#   cd tasks/news-labeling && ./run_baselines.sh
#
# ---- What this produces -----------------------------------------------------
# The 4-arm PRE-TRAINING baseline matrix from task.md's "## Cross-model
# comparison": {deepseek flash, deepseek pro} x {bare (--no-skill), +theta_0
# (--skill skill.seed.md)}. This is the "before" picture -- run it BEFORE any
# training round exists, so the eventual +theta* arm has something to beat.
# Each arm is one `infer.py` forward pass (task.md's `## Forward` command
# template, filled in by hand here instead of by the harness's forward-runner).
#
# ---- Split: dev ONLY --------------------------------------------------------
#
#   #########################################################################
#   ##  LOUD WARNING: this script reads data/dev/*.jsonl ONLY.             ##
#   ##  data/heldout/ STAYS SEALED until training is done. It is opened    ##
#   ##  EXACTLY ONCE, LAST, for the final bare / +theta_0 / +theta* table. ##
#   ##  Running baselines against heldout now would burn that once-only   ##
#   ##  read for nothing -- do NOT point DEV_DIR below at data/heldout.    ##
#   #########################################################################
#
# ---- gold leakage check (VERIFIED, see infer.py) ----------------------------
# dev/train/heldout item rows carry an inline `gold` field (task.md / data/
# merge). That is fine ONLY IF infer.py never sends `gold` to the model --
# CONFIRMED: `infer_one()` reads only `item.get("title", "")` / `item.get("body",
# "")` to build the model messages (see `_article()` / `build_solo_messages()`
# in infer.py); no other item key, including `gold`, is ever read or forwarded.
# Concatenating dev/*.jsonl as-is below is therefore safe.
#
# ---- Output ------------------------------------------------------------------
# preds -> .runs/news-labeling/transfer/<model-tag>.<arm>.preds.jsonl
#          (+ infer.py's own <out>.usage.json cost sidecar and <out>.heads.jsonl
#          candidate sidecar, written automatically -- see infer.py's docstring)
#
# Scoring is a SEPARATE, MANUAL step: this script only produces predictions. At
# the end it ECHOES (does not run) the strop-eval.workflow.mjs invocation to
# paste into a Claude Code session once you're ready to score the 4 arms.
# ============================================================================

set -euo pipefail

# ---- 0. paths ---------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TASK_DIR="$SCRIPT_DIR"                              # this script lives in tasks/news-labeling/
REPO_ROOT="$(cd "$TASK_DIR/../.." && pwd)"
OUT_DIR_REL=".runs/news-labeling/transfer"          # relative form, for the echoed snippet at the end
OUT_DIR="$REPO_ROOT/$OUT_DIR_REL"
DEV_DIR="$TASK_DIR/data/dev"                        # <-- dev ONLY; see the loud warning above
DEV_ITEMS="$OUT_DIR/_dev_items.concat.jsonl"        # concatenated dev items, rebuilt each run

# ---- 1. optional: load ../../.env if present (same idiom strop.workflow.mjs
#         documents for the harness: `set -a; . ./.env; set +a`) -------------
if [ -f "$REPO_ROOT/.env" ]; then
  echo "loading $REPO_ROOT/.env" >&2
  set -a
  # shellcheck disable=SC1091
  . "$REPO_ROOT/.env"
  set +a
fi

# ---- 2. required env vars (clear error, no silent fallback) -----------------
require_env() {
  local name="$1" hint="$2"
  if [ -z "${!name:-}" ]; then
    echo "error: required env var $name is not set. $hint" >&2
    exit 1
  fi
}

require_env STROP_BASE_URL       "OpenAI-compatible endpoint for the student model(s) -- see ../../.env.example."
require_env STROP_API_KEY        "API key for STROP_BASE_URL -- see ../../.env.example."
require_env DEEPSEEK_FLASH_MODEL "the DeepSeek 'flash'-tier model id from your provider's docs (placeholder -- this script does not invent one) -- see ../../.env.example."
require_env DEEPSEEK_PRO_MODEL   "the DeepSeek 'pro'-tier model id from your provider's docs (placeholder -- this script does not invent one) -- see ../../.env.example."

command -v python3 >/dev/null 2>&1 || { echo "error: python3 not found on PATH" >&2; exit 1; }

# ---- 3. build the dev-only items file ---------------------------------------
mkdir -p "$OUT_DIR"
: > "$DEV_ITEMS"
n_files=0
for f in "$DEV_DIR"/*.jsonl; do
  # Defensive: skip a gold-only sidecar file if one is ever reintroduced next to
  # the (now gold-inline) item files -- such a row has no title/body and would
  # otherwise be fed to infer.py as a bogus item. Currently a no-op: dev/*.jsonl
  # already carries gold inline and no such sidecar file exists.
  case "$f" in
    *.gold.draft.jsonl) continue ;;
  esac
  { cat "$f"; printf '\n'; } >> "$DEV_ITEMS"   # trailing newline guard between files
  n_files=$((n_files + 1))
done
n_items=$(grep -c '.' "$DEV_ITEMS" || true)
if [ "$n_files" -eq 0 ] || [ "$n_items" -eq 0 ]; then
  echo "error: no dev items found under $DEV_DIR (expected <TICKER>.jsonl files)" >&2
  exit 1
fi
echo "dev items: $n_items line(s) from $n_files file(s) -> $DEV_ITEMS" >&2

# ---- 4. the 4 arms: {flash, pro} x {bare, +theta_0} -------------------------
# Each arm is exactly task.md's `## Forward` command template, filled in:
#   python infer.py --skill {skill} --heads-dir {heads_dir} --head-num {head_num} --in {in} --out {out}
# head_num defaults to 0 (the mainline one-shot forward) in both arms below, so
# it is left out here; --no-skill overrides --skill/--heads-dir/--head-num for
# the bare arm (see infer.py --help).
run_arm() {
  local model_tag="$1" model_id="$2" arm_label="$3"; shift 3
  local out="$OUT_DIR/${model_tag}.${arm_label}.preds.jsonl"
  echo "== arm: model_tag=$model_tag arm=$arm_label model=$model_id ==" >&2
  STROP_MODEL="$model_id" python3 "$TASK_DIR/infer.py" \
    --in "$DEV_ITEMS" --out "$out" "$@"
}

run_arm "deepseek-flash" "$DEEPSEEK_FLASH_MODEL" "bare" --no-skill
run_arm "deepseek-flash" "$DEEPSEEK_FLASH_MODEL" "seed" --skill "$TASK_DIR/skill.seed.md"
run_arm "deepseek-pro"   "$DEEPSEEK_PRO_MODEL"   "bare" --no-skill
run_arm "deepseek-pro"   "$DEEPSEEK_PRO_MODEL"   "seed" --skill "$TASK_DIR/skill.seed.md"

# ---- 5. echo (NOT run) the scoring invocation -------------------------------
# Scoring is a separate manual step, from a Claude Code session (this script
# has no access to Claude Code agents/workflows). Paste the block below as-is.
cat <<EOF

============================================================================
DONE. 4 baseline arms written under: $OUT_DIR_REL/

  ${OUT_DIR_REL}/deepseek-flash.bare.preds.jsonl
  ${OUT_DIR_REL}/deepseek-flash.seed.preds.jsonl
  ${OUT_DIR_REL}/deepseek-pro.bare.preds.jsonl
  ${OUT_DIR_REL}/deepseek-pro.seed.preds.jsonl

(+ each one's <out>.usage.json cost sidecar and <out>.heads.jsonl candidate
sidecar, written automatically by infer.py)

NEXT (manual, from a Claude Code session) -- score these 4 arms against dev
(NOT heldout -- see the LOUD warning at the top of this file). Paste:

Workflow({ scriptPath: "strop-eval.workflow.mjs", args: {
  taskDir: "tasks/news-labeling",
  split: "dev",
  arms: [
    { label: "deepseek-flash.bare", preds: "${OUT_DIR_REL}/deepseek-flash.bare.preds.jsonl", usage: "${OUT_DIR_REL}/deepseek-flash.bare.preds.jsonl.usage.json" },
    { label: "deepseek-flash.seed", preds: "${OUT_DIR_REL}/deepseek-flash.seed.preds.jsonl", usage: "${OUT_DIR_REL}/deepseek-flash.seed.preds.jsonl.usage.json" },
    { label: "deepseek-pro.bare",   preds: "${OUT_DIR_REL}/deepseek-pro.bare.preds.jsonl",   usage: "${OUT_DIR_REL}/deepseek-pro.bare.preds.jsonl.usage.json" },
    { label: "deepseek-pro.seed",   preds: "${OUT_DIR_REL}/deepseek-pro.seed.preds.jsonl",   usage: "${OUT_DIR_REL}/deepseek-pro.seed.preds.jsonl.usage.json" },
  ],
}})
============================================================================
EOF
