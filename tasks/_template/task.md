# Task: <your task name>

<One line: what the task does, input → output. e.g. "Summarize a document and assign a controlled label.">

- **Input**: <one item = title + body, or your input fields>.
- **Output**: one prediction row per item (see `## Output schema`).
- **Success**: predictions **agree with the frozen reference gold** + any open-ended quality (`rubric.md`).

> Copy this folder to `tasks/<your-task>/` and fill every `<angle-bracket>`, OR let `strop-init-agent`
> bootstrap the blanks from a short brief. The two **load-bearing** blocks below — `## Forward` and
> `## Output schema` — are what the harness reads; keep their headers EXACT (design §7.7).

## Two layers
- **Task layer (this folder):** the forward executable, the MAIN skill (`skill.seed.md`) + head angles
  (`references/head-NN.md`), `rubric.md`, `data/`.
- **Harness-core (Strop, cross-task):** init / optimizer / judge agents + `strop.workflow.mjs`. It
  evolves the weights below; it is not part of this task.

## Forward
The harness's forward-runner reads THIS block, substitutes the slots, and runs the result (python /
node / anything). It is a **template, not a fixed example** — never hard-code a concrete path into a slot:

```bash
python infer.py --skill {skill} --heads-dir {heads_dir} --head-num {head_num} --in {in} --out {out}
```

- `{skill}` → MAIN / aggregator skill · `{heads_dir}` → dir of `head-*.md` angle refs · `{head_num}` →
  heads to fan out (`0` = single-skill degenerate) · `{in}` → jsonl of items · `{out}` → jsonl of preds.
- Per-head candidates auto-write to `{out}.heads.jsonl`; token/cost to `{out}.usage.json` (harness
  sidecar-suffix rule — keep these names).

**Setup (recommended):** `STROP_BASE_URL` / `STROP_API_KEY` / `STROP_MODEL` in the env (or `./.env`).
Run the model at **temp=0** for determinism so rounds are reproducible.

**Pre-flight:** add the marker below ONLY if the forward is idempotent (writes only to `--out` + its
derived sidecars, stateless API, no other side effects) — then the harness Setup may smoke-run 1 item
(design §7.7 Tier 2). Omit it if you can't vouch for idempotency.

smoke-safe: yes

## Output schema
One prediction row per input item (jsonl). **Replace these fields with your task's output.** This block
is the home-of-record for the output SHAPE: `infer.py` + the skill/heads must conform to it, and the
**optimizer must NOT change it** (it lives here, not in the mutable weights, so θ can't drift the
contract out from under the judge — design §7.7).

```json
{ "id": "...", "summary": "...", "label": "..." }
```

- `id` — carried over from the input item.
- `summary` — <an open-ended field; the judge checks fidelity against the frozen body. Drop if unneeded.>
- `label` — <a controlled-vocabulary field; define the allowed values in `rubric.md`.>

(Add fields as needed — a list field, a secondary label, etc. The full controlled vocabulary + the
scoring formula live in `rubric.md`.)

## Weights = heads (parallel), `head_num = 2`
- `references/head-01.md` — <lens #1>. `references/head-02.md` — <lens #2, a DISTINCT angle>.
- Each head = MAIN skill + one head reference → one candidate. The MAIN skill then **aggregates** the
  candidates into the final prediction (`N+1` calls/item). Heads MUST stay diverse / symmetry-broken,
  or the fan-out collapses to one head.
- `head_num` is a sweepable hyperparameter (watch held-out for over-fit); `head_num = 0` degenerates to
  a single MAIN-skill call.

## Metric
Agreement with the frozen reference gold + open-ended quality, scored by `strop-judge-agent` (**J-Score**).
Formula + per-field rules: `rubric.md`. Name it **agreement**, not accuracy (MVP gold = a strong
reference model's labels, not human ground truth).

## Data split (held-out hygiene) — split by ENTITY, not random rows
- `train/`   — optimizer sees input + gold + per-item failure reasons.
- `dev/`     — scalar-only, for round selection.
- `heldout/` — opened **once**; pick the LEAST train-like slice (cross-domain) to test generalization.

Run artifacts land in `.runs/<task>/<run-id>/`: `round*/` (train) + `_sealed/` (dev + heldout).
