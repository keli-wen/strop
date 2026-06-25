# CLAUDE.md

Repo-root conventions for any Claude Code instance working in Strop. Read this first; it points at
deeper docs rather than repeating them.

## What Strop is
Strop is a Claude Code harness that "trains" a TEXT instruction (θ) the way you'd train model
weights — except the gradient is text. A user gives a fuzzy one-line brief; the harness runs a loop
— forward (a cheap student model produces predictions) → judge (scores vs frozen gold, writes rich
"why it's wrong" feedback) → optimize (an agentic teacher edits θ) → validate (a sealed dev/heldout
score) — for N rounds, then reports. Interaction is a dial: fully interactive at one end
(`/strop-init` + `/strop-gold` + `/strop-train`; a human answers and signs), fully unattended at the
other (`/strop-auto`; the harness adopts its own recommendations and machine-signs). Both ends run
the exact same disciplined loop.

## Repo layout
- **Harness layer** (task-agnostic, reused across every task): `.claude/agents/` (init / optimizer
  / judge / gold-labeler / dev brains), `.claude/skills/` (the six command launchers below),
  `strop.workflow.mjs` (the training-loop orchestrator), `strop-eval.workflow.mjs` (standalone
  eval/transfer). Nothing here may name a specific task.
- **Task layer** (author-owned, fully self-contained per task): `tasks/<name>/` — `task.md` (the
  contract: `## Forward` command template + `## Output schema`), `design.md` (the init interview's
  decision record, committed), `skill.seed.md` / `skill.trained.md` (θ₀ / θ*), `rubric.md` (scoring,
  needs a sign-off record — `HUMAN-SIGNED`, or `MACHINE-SIGNED` + watermark under `/strop-auto`'s
  default), `infer.py` (fixed forward architecture), optionally a task-local `gold.workflow.mjs` +
  merge script (e.g. `merge_gold.py`), `data/{train,dev,heldout}/`.
  `tasks/_template/` is the blank scaffold; `tasks/news-labeling/` is the shipped worked example —
  read it for structural precedent only, never hardcode it into harness files.
- **`.runs/<task>/<run-id>/`** — all run output (round artifacts, `_sealed/` dev+heldout, reports).
  Gitignored, not durable.
- **`contexts/`** — private local design/thinking scratch, **gitignored, never committed or
  published**. Several existing skill files cite "design §7.x" — that is `contexts/design.md`,
  exactly this private scratch. If you don't have it (e.g. a fresh clone/fork/template-use), those
  citations are historical and won't resolve — treat them as informative, not load-bearing, and
  don't chase a dangling reference. Durable, shareable per-task decisions belong in
  `tasks/<name>/design.md` instead (committed, not gitignored).

## Structural invariants (do not violate these when touching anything here)
a. **Harness never references a specific task.** No skill/agent/workflow file hardcodes a task
   path or content. `/strop-init` and `/strop-auto` take an explicit NEW task name; the other four
   take an optional `taskDir` and DETECT it (the one non-`_template` dir under `tasks/`) when
   absent. Either way, task-specific behavior is read only from `task.md`'s contract blocks —
   convention over configuration.
b. **Sealed-split discipline.** Never let per-item `dev/` / `heldout/` / `_sealed/` detail reach the
   optimizer. Judges scoring sealed splits return a bare `{score, n}` scalar only — no reasons, no
   examples, no ids.
c. **Frozen gold is immutable.** Once `<taskDir>/data/GOLD_FROZEN.md` exists, never regenerate gold
   mid-experiment — scores stop being comparable across rounds. Re-labeling is a deliberate,
   human-confirmed campaign, never a routine action.
d. **Fail-fast, no silent retries.** Any step (forward / judge / optimizer / dev-eval / gold-gen)
   failing stops the whole run with a diagnostic. Rerunning is always a human decision, never
   automatic.
e. **No-clobber drafting.** `/strop-init` (and `strop-init-agent`) only fill in what's MISSING;
   pre-existing task files are never overwritten.
f. **The harness never invents data.** If a task has no data and none is promised, stop and say so
   — never fabricate example rows.
g. **`contexts/` vs `design.md`.** Private scratch (`contexts/`) is for your own thinking. Durable,
   shareable per-task records (what was asked / recommended / chosen / why) go in
   `tasks/<name>/design.md`, which IS committed.

## Commands
| command | one line |
|---|---|
| `/strop-init <name> <brief>` | guided interview (infers first, asks only genuine decisions) → scaffolds the task → drafts θ₀ + rubric + `design.md` |
| `/strop-gold` | N independent strong-reference labeling passes + reconcile → DRAFT gold; stops for human sign-off (`sign=machine` auto-freezes, watermarked) |
| `/strop-check-loop` | read-only audit: is the task's loop closed and trainable? |
| `/strop-train` | the training loop itself: forward → judge → optimize → sealed dev-validate, N rounds → report |
| `/strop-eval` | score arbitrary prediction files against frozen gold with the fixed judge → J-Score comparison table |
| `/strop-auto <name> <brief>` | one command, whole pipeline, minimum cost: collect → init (rubric machine-signed by default) → gold → freeze (gold machine-signed by default) → check-loop → smoke → train → report |

## Language conventions
- **Human-facing** (interview questions, `design.md`, rubric prose, reports) mirrors the user's own
  language.
- **Machine-facing** (`## Forward` command templates, `## Output schema` JSON, field/vocabulary
  names) is always English, regardless of conversation language.
- **θ's language** follows the task DATA's language (inferred from samples), never the conversation
  language.

## Further reading
- `docs/design/strop-auto.md` — the design spec for the guided interview + `/strop-auto` (§0–§7).
- Each `.claude/skills/*/SKILL.md` is self-contained — read the one you're about to run or modify
  rather than relying on this summary.
