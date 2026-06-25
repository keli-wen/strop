// ============================================================================
// Strop — the HYBRID orchestrator (a Claude Code Workflow).
//
// Strop is a training loop where the GRADIENT IS TEXT. We never touch model
// weights; we "train" a SKILL (the MAIN aggregation skill.seed.md + parallel
// head references) against frozen strong-reference gold, with strict
// train / dev / held-out discipline.
//
// ---- The two layers (shared contract) --------------------------------------
//   TASK layer  (tasks/<name>/):   task.md (`## Forward` command template + `## Output schema`)
//                                   the forward executable it names (infer.py / node / …)
//                                   skill.seed.md       = MAIN aggregation weight
//                                   references/head-NN-*.md = parallel head weights
//                                   rubric.md, data/{train,dev,heldout}/ (gold inline)
//   HARNESS-CORE layer:            the harness agents + THIS orchestrator.
//
// Forward = mode A: the TASK ships its own forward command in task.md's `## Forward`
// block (python / node / whatever) with abstract placeholders; the skill + head refs
// are the learnable WEIGHTS injected into the prompt. Default θ shape = ONE instruction
// file (head_num=0 — matches the one-shot production forward); head_num>0 re-enables the
// experimental parallel-heads shape (N head labelers + a MAIN aggregator) for A/B runs.
//
// ---- Why "hybrid" runtime --------------------------------------------------
// Three execution surfaces, each on the cheapest correct substrate:
//   * forward / student  = the TASK'S OWN forward command (from task.md's `## Forward`
//                          block) calling a cheap, high-frequency model API. A subagent
//                          WITH BASH builds the command from the runbook and runs it.
//   * harness brains      = Claude Code subagents on the subscription, invoked
//                          via opts.agentType:
//                            - strop-init-agent      (bootstrap θ₀ weights)
//                            - strop-optimizer-agent (tool-restricted: NO Bash/Grep/Glob)
//                            - strop-judge-agent     (scores preds vs gold)
//   * orchestrator        = THIS Workflow (sequencing only).
//
// ---- CRITICAL: this JS has NO filesystem access ----------------------------
// The orchestrator never reads or writes files. Every file operation (run the
// task's forward, read gold/preds, edit skills, write feedback/reports, copy
// artifacts) happens INSIDE the spawned agents via their own tools. The JS only
// sequences agents and passes tiny scalars/paths around. This is itself a
// leakage control: the only thing the JS can carry out of a sealed eval is the
// bare number an agent chooses to return.
//
// ---- Leakage / sealed-zone enforcement (5 stacked layers) ------------------
//   1. Bare-scalar return: dev/held-out judges return ONLY {score,n} via a
//      schema with additionalProperties:false — no free-text field can smuggle
//      dev/held-out detail back toward the optimizer.
//   2. Separate agents, fresh context: the agent that SEES dev/held-out (judge)
//      is never the agent that EDITS the skill (optimizer); no shared memory.
//   3. Two physical zones: train artifacts live in <runDir>/round*/ (the
//      optimization zone); dev/held-out evals live in <runDir>/_sealed/. The
//      optimizer is pointed ONLY at train paths, NEVER at _sealed/.
//   4. Tool-restricted optimizer: strop-optimizer-agent has Read/Edit/Write but
//      NO Bash/Grep/Glob, so it physically cannot wander the fs to find sealed
//      data.
//   5. Held-out opened once: sealed during ALL rounds; evaluated last by a fresh
//      agent + fresh judge; the number never flows back into optimization.
// This stops ACCIDENTAL leakage (the v0 goal). Hard guarantees vs an adversarial
// agent would need OS-level isolation (separate process/container) — out of scope.
//
// The judge NEVER runs the student. forward produces preds; the judge only scores
// preds vs gold. Forward and scoring are always separate steps.
//
// ---- Task↔harness contract + three-tier pre-flight (§7.7) ------------------
// The harness is TASK-AGNOSTIC: it owns the θ shape, the IO landing contract,
// sealing, and the J-Score ruler; the TASK owns its executable, output schema,
// rubric, and HOW the forward runs. So the orchestrator NEVER bakes in
// `python infer.py …`. It hands the forward-runner abstract slots (skill /
// heads_dir / head_num / in / out / split) plus task.md; the runner reads
// task.md's `## Forward` command TEMPLATE, substitutes the slots, and runs the
// result (python OR node OR whatever the task declares). Two task.md blocks are
// load-bearing: `## Forward` (the command template) and `## Output schema` (the
// preds row fields — kept in task.md, NEVER in the weights, so the optimizer
// cannot "optimize" the schema away and desync the judge).
// Before training, the Setup probe runs a three-tier pre-flight (one agent; the
// JS has no fs):
//   Tier 0 (static, always)   : task.md has `## Forward` + `## Output schema`; setup declared.
//   Tier 1 (liveness, always) : the forward executable answers --help / arg-parse (NO real pass).
//   Tier 2 (smoke, GATED)     : ONLY if task.md says `smoke-safe: yes` — run 1 item to a throwaway
//                               path to catch broken env/keys/API/schema; else SKIP (default =
//                               treat as NOT idempotent → no smoke).
// The JS then applies deterministic severity (no agent decides): no `## Forward`
// → HARD STOP (can't build a command); missing `## Output schema` / undeclared
// setup → WARNING + continue; smoke ran AND failed → HARD STOP (don't burn a
// multi-round run on a broken forward).
//
// Run from a Claude Code session, e.g.:
//   Workflow({ scriptPath: "strop.workflow.mjs",
//              args: { taskDir: "tasks/news-labeling", rounds: 5, headNum: 0,
//                      runId: "2026-06-26-a" } })   // headNum 0 = single-instruction (default)
// or just type /strop-train in a Claude Code session (the skill does pre-flight + launch).
// heldout:true opens the blind set — FINAL run only (once per experiment lifetime, §7.8).
// smoke:true = pipeline-connectivity run: the SAME loop end-to-end, minimized (1 round,
// first-2-items slices, '-smoke' runId). Never combinable with heldout.
// (Pass runId in — Date.now()/new Date()/Math.random() are unavailable here.)
// ============================================================================

export const meta = {
  name: 'strop',
  description: 'Hybrid agent-supervised text-gradient training of a heads-shaped SKILL with sealed held-out validation',
  phases: [
    { title: 'Setup' },    // three-tier pre-flight + ensure θ₀ exists, copy seed weights -> v0
    { title: 'Train' },    // N rounds: forward -> judge(train J-Score + rich feedback) -> optimize -> dev(scalar)
    { title: 'Select' },   // pick best round by dev scalar (deterministic, in JS)
    { title: 'Baseline' }, // BEST-EFFORT: {bare, θ₀} on dev via frame-hash cache -> 3-arm lift in report
    { title: 'Heldout' },  // GATED (args.heldout) — opened once, on the FINAL run only
    { title: 'Report' },   // experiment report: J-Score ledger + per-round deltas -> <runDir>/report.md
  ],
}

// ---- config (override via Workflow args) ------------------------------------
// Normalize args: the harness may deliver `args` as a JSON-encoded STRING rather than an
// object (Workflow's "pass actual JSON, not a stringified value" caveat). Parse it so A.*
// works either way; A defaults to {} when nothing was passed.
const A = (typeof args === 'string' ? JSON.parse(args) : args) || {}
// Harness-core is TASK-AGNOSTIC: no default task is baked in — the launcher (the /strop-train
// skill) detects/asks and passes taskDir explicitly.
if (!A.taskDir) throw new Error('args.taskDir is required (e.g. "tasks/news-labeling") — harness-core has no default task.')
const taskDir  = A.taskDir
const taskName = taskDir.split('/').filter(Boolean).pop()   // 'tasks/news-labeling' -> 'news-labeling'
// SMOKE GATE: smoke:true = pipeline-connectivity run — the SAME loop end-to-end (forward ->
// judge -> optimize -> dev -> select -> report), minimized: 1 round, each split's forward
// sliced to the first SMOKE_N items, artifacts under a '-smoke' runId. Scores are meaningless
// at this n — the deliverable is "every pipe joint works" before burning a real run.
// (The slicing lives HERE, not in the task's forward: the task↔harness contract is "read {in},
// write {out}", so the harness slices the input FILE and any task's forward obeys unmodified.)
const SMOKE   = !!A.smoke
const SMOKE_N = SMOKE ? Math.max(1, A.smokeItems || 2) : null

const ROUNDS   = SMOKE ? 1 : (A.rounds || 5)
// θ shape: 0 (DEFAULT) = SINGLE-INSTRUCTION mode — θ is ONE file, credit assignment is RULE-level
// (matches the one-shot production forward). >0 re-enables the experimental parallel-heads shape
// (kept as a sweepable A/B option; it costs N+1 calls/item and trains an architecture production won't run).
const HEAD_NUM = Math.max(0, A.headNum ?? 0)
const baseRunId = A.runId  || 'run'            // pass a stamp in (no clock here)
const runId     = SMOKE && !baseRunId.endsWith('-smoke') ? `${baseRunId}-smoke` : baseRunId
const runDir   = `.runs/${taskName}/${runId}`               // .runs/<task>/<run-id>

// HELDOUT GATE: default SEALED. The blind set is opened ONCE per experiment lifetime (§7.8),
// not once per training run — pass heldout:true ONLY on the run you declare final.
const EVAL_HELDOUT = !!A.heldout
if (SMOKE && EVAL_HELDOUT) {
  throw new Error('smoke + heldout is FORBIDDEN — the blind set is opened once per experiment lifetime (§7.8), never on a smoke run.')
}

// Uniform FAIL-FAST (loop contract): any step failing/returning nothing STOPS the whole run —
// no rerun, no skipping; never iterate on a broken artifact. The thrown message is exactly what
// the outer orchestrator (the invoking Claude Code agent) sees, so make it diagnostic.
function must(x, what) {
  if (!x) throw new Error(`FAIL-FAST: ${what} returned nothing (agent skip/death) — run stopped, NOT rerun. Inspect that phase's transcript for the cause.`)
  return x
}

// ---- model assignment (subscription brains) --------------------------------
// RUN agents are pure glue: they build+run the task's forward / copy files, so a
// cheap model is fine. JUDGE is the fixed scorer; OPT/INIT are the agentic teachers.
const M_RUN   = 'haiku'    // trivial file-copy glue ONLY (seed->v0, select copy) — no judgment, low blast radius
const M_FWD   = 'sonnet'   // FORWARD RUNNER: reads the task's `## Forward` template, substitutes slots, runs a
                           // possibly-slow command, and must show RESTRAINT under friction (never relaunch/kill,
                           // never touch the weights). A run-2 haiku runner panicked here and `cp`-ed the seed
                           // over the optimizer's skill.v2.md — sonnet is the floor for "glue that must not improvise".
const M_JUDGE = 'sonnet'   // fixed judge — scores preds vs FROZEN gold
const M_OPT   = 'opus'     // agentic optimizer / teacher (text-gradient step)
const M_INIT  = 'opus'     // agentic bootstrap of θ₀ weights

// ---- per-version artifact paths --------------------------------------------
const skillV = (r) => `${runDir}/skill.v${r}.md`   // MAIN aggregation skill, version r
const headsV = (r) => `${runDir}/heads.v${r}`      // dir of head-NN.md refs, version r

// Deterministic head filenames (zero-padded). The optimizer is tool-restricted
// (no Bash/Grep/Glob) so it CANNOT enumerate a dir — it must be handed EXACT
// paths. The forward gets the heads dir + head_num and loads these names, so the
// optimizer's writes line up with what the forward pass reads.
const headFiles = Array.from({ length: HEAD_NUM }, (_, i) => `head-${String(i + 1).padStart(2, '0')}.md`)

// Forward-runner return: the fail-fast handshake. The runner reports ok/n honestly;
// the JS throws on ok=false — the `error` field is surfaced verbatim to the orchestrator.
const FORWARD_DONE = {
  type: 'object',
  required: ['ok', 'n'],
  additionalProperties: false,
  properties: {
    ok:    { type: 'boolean', description: 'true ONLY if preds + sidecar were written AND the prediction row count equals the item count' },
    n:     { type: 'number',  description: 'prediction rows written (0 on failure)' },
    error: { type: 'string',  description: 'on ok=false: diagnostic — the command run, exit code, stderr tail. Surfaced verbatim to the orchestrator; do NOT retry yourself.' },
  },
}

// Train-judge return: the aggregate train J-Score for the run ledger. The RICH per-item
// feedback (the optimizer's gradient) goes to the feedback FILE, never through this schema.
const TRAIN_SCORE = {
  type: 'object',
  required: ['score', 'n'],
  additionalProperties: false,
  properties: {
    score: { type: 'number', description: 'aggregate train J-Score per the rubric formula, 0..1' },
    n:     { type: 'number', description: 'items scored' },
  },
}

// Sealed eval return schema: a BARE scalar. additionalProperties:false means no
// rich field can ride back through the orchestrator into the optimizer; and the
// JS has no fs, so the number is genuinely all that can leave the sealed zone.
const SEALED_SCORE = {
  type: 'object',
  required: ['score'],
  additionalProperties: false,
  properties: {
    score: { type: 'number', description: 'AGREEMENT with strong-reference gold, 0..1 — the ONLY thing that leaves the sealed zone' },
    n:     { type: 'number', description: 'number of items scored' },
  },
}

// Baseline-eval return: cache-aware. hit=true carries the cached {bare,theta0}; hit=false carries the
// frameHash + the two just-written preds paths (bare, θ₀ on dev) for the judge to score. BEST-EFFORT:
// on any failure it returns hit=false with an `error` and null preds, and the JS degrades gracefully.
const BASELINE_EVAL = {
  type: 'object',
  required: ['hit'],
  additionalProperties: false,
  properties: {
    hit:        { type: 'boolean', description: 'true = a valid cached baseline exists for this frame (no forward run)' },
    frameHash:  { type: 'string',  description: 'the deterministic frame hash from baseline_cache.py' },
    bare:       { type: ['number', 'null'], description: 'on hit: cached bare (--no-skill) dev J-Score' },
    theta0:     { type: ['number', 'null'], description: 'on hit: cached θ₀ (seed) dev J-Score' },
    n:          { type: ['number', 'null'], description: 'items the cached scores covered' },
    barePreds:  { type: ['string', 'null'], description: 'on miss: path to the freshly written bare dev preds (for the judge)' },
    theta0Preds:{ type: ['string', 'null'], description: 'on miss: path to the freshly written θ₀ dev preds (for the judge)' },
    error:      { type: 'string',  description: 'on failure (e.g. forward lacks --no-skill): diagnostic; JS then skips baseline gracefully' },
  },
}

// Setup probe return = θ₀ existence + the three-tier pre-flight (§7.7). ONE agent
// performs all of it (the JS has no fs); the JS then applies deterministic severity.
const SETUP_PROBE = {
  type: 'object',
  required: ['hasSeed', 'hasForwardBlock', 'hasOutputSchema', 'forwardLive', 'smokeRan', 'smokeOk'],
  additionalProperties: false,
  properties: {
    // θ₀ existence (unchanged)
    hasSeed:         { type: 'boolean', description: 'true ONLY if both the MAIN seed skill and >= HEAD_NUM head refs exist' },
    heads:           { type: 'number',  description: 'how many head ref files were found' },
    // Tier 0 — STATIC (always): the two load-bearing task.md blocks + declared setup
    hasForwardBlock: { type: 'boolean', description: 'Tier 0: task.md contains a `## Forward` block (a command TEMPLATE using {skill}/{heads_dir}/{head_num}/{in}/{out} placeholders)' },
    hasOutputSchema: { type: 'boolean', description: 'Tier 0: task.md contains a `## Output schema` block (the fields of one preds row)' },
    setupDeclared:   { type: 'boolean', description: 'Tier 0: required setup (env vars / how to load ./.env) is declared in task.md (true if the task needs none)' },
    // Tier 1 — LIVENESS (always, NO side effects)
    forwardLive:     { type: 'boolean', description: "Tier 1: the `## Forward` executable answered --help / arg-parse — invocable (NOT a real forward pass)" },
    // Tier 2 — SMOKE (gated on `smoke-safe: yes`)
    smokeRan:        { type: 'boolean', description: 'Tier 2: a 1-item smoke forward to a throwaway path was actually run (false when task.md lacks `smoke-safe: yes`)' },
    smokeOk:         { type: ['boolean', 'null'], description: 'Tier 2: true if the smoke forward succeeded, false if it FAILED, null if SKIPPED (no `smoke-safe: yes` marker)' },
    // non-fatal issues to surface (missing schema, undeclared setup, odd template, …)
    warnings:        { type: 'array', items: { type: 'string' }, description: 'non-fatal pre-flight findings to log; not necessarily blocking' },
  },
}

// ---- prompt builders (shared wording across the 3 forward / 2 judge calls) --

// FORWARD: a Bash-equipped runner BUILDS the forward command from the task's own
// `## Forward` runbook (python / node / whatever) by substituting abstract slots,
// then runs it. It is pure execution — it does NOT label by hand and does NOT
// see/score gold; the inline `gold` field is NEVER sent to the student model.
// The JS passes only slot VALUES (skill / heads / HEAD_NUM / items / out / split /
// taskDir) — it no longer bakes them into a hardcoded command string.
function forwardPrompt(split, skillPath, headsPath, outDir, outName) {
  const dataDir = `${taskDir}/data/${split}`
  const itemsFile = `${outDir}/items.jsonl`
  const outPath = `${outDir}/${outName}`
  return `You are a FORWARD RUNNER — the student forward pass for the "${split}" split. You ONLY assemble
inputs, build the task's OWN forward command, run it with Bash, and report counts. You do NOT label, judge,
or edit anything.

⛔ WEIGHTS ARE READ-ONLY. {skill} (${skillPath})${HEAD_NUM > 0 ? ` and every file under {heads_dir} (${headsPath})` : ''} are
INPUTS you only READ and pass to the forward command. You must NEVER create, copy, move, \`chmod\`, \`cp\`, \`>\`,
edit, or otherwise write them — they are the harness's trained weights and are physically write-protected, so a
stray write will fail loudly. If {skill} is MISSING or looks wrong, do NOT reconstruct it (never \`cp\` the seed
over it): STOP and report ok=false with that as the error. The only files you may WRITE are ${itemsFile} (the
assembled input) and whatever the forward command itself writes under ${outDir}.

STEPS:
1. If ./.env exists, load it so the forward sees its student-model creds:  set -a; . ./.env; set +a
   (See ${taskDir}/task.md for which env vars the task's forward needs — e.g. an OpenAI-compatible cheap model.)
2. Assemble the input items: glob ${dataDir}/*.jsonl. If exactly one file, use it as the items file;
   if several, concatenate them in stable filename order into ${itemsFile} and use that.${SMOKE ? `
   SMOKE RUN: after assembling, keep ONLY the FIRST ${SMOKE_N} items — write them to ${itemsFile}
   (e.g. head -n ${SMOKE_N}) and use THAT as the items file even if the glob hit a single source file.` : ''} (The forward reads
   only the task's INPUT fields (e.g. id / title / body); the inline \`gold\` block is for the
   judge only — it is ignored here and NEVER reaches the model.)
3. Ensure ${outDir}/ exists, then BUILD THE COMMAND FROM THE TASK'S RUNBOOK (do NOT assume python):
   - Read ${taskDir}/task.md and find its \`## Forward\` block — a command TEMPLATE with placeholders.
   - Substitute EXACTLY these slots, then run the resulting command verbatim (it may be python OR node OR
     whatever the task declares):
        {skill}     -> ${skillPath}
        {heads_dir} -> ${headsPath}
        {head_num}  -> ${HEAD_NUM}
        {in}        -> the assembled items file (the single glob hit, or ${itemsFile})
        {out}       -> ${outPath}
   This must write ${outPath} (the predictions) PLUS the candidate sidecar ${outPath}.heads.jsonl
   ${HEAD_NUM > 0
     ? `(what each of the ${HEAD_NUM} heads independently produced before MAIN aggregation).`
     : `(single-instruction mode: one solo candidate row per item, head=null — infer.py writes it automatically).`}

   ⚠️ RUN THE FORWARD EXACTLY ONCE, IN THE FOREGROUND, AND WAIT FOR IT TO EXIT — with a GENEROUS Bash
   timeout (set the Bash tool's timeout to its max, 600000 ms; the default 120 s is too short and would
   cut a legitimate forward mid-run). The forward parallelizes its per-item API calls internally, so a
   full split usually finishes in well under a minute — but a slow/rate-limited provider can still take
   minutes, and that is NORMAL, not a hang. Do NOT launch a second copy against the same {out}, do NOT
   background it and relaunch, do NOT \`pkill\`/kill it, do NOT poll-and-retry. Two forwards writing the
   same {out} concurrently CORRUPT it, and a kill truncates it — the single most damaging thing here.
   Issue the command once with the long timeout, block on it to completion, and only then verify.
   If the Bash timeout itself fires before the process exits, report ok=false with that fact (do NOT
   kill or relaunch) — but with the 600000 ms budget + parallel forward this should not happen.
4. Verify ${outPath} AND its sidecar ${outPath}.heads.jsonl are both non-empty and the prediction row count
   matches the item count. REPORT VIA THE SCHEMA: ok=true + n only when that verification passes;
   otherwise ok=false + n=0 + a diagnostic \`error\` (the exact command you ran, exit code, stderr tail).
   Do NOT retry a failed command yourself — the harness is fail-fast by design.`
}

// BASELINE-EVAL = cache-aware bare/θ₀ on dev (post-training interpretability). Deterministic reuse
// decision lives in baseline_cache.py (a hash match), NOT in this agent's judgment — the agent only
// EXECUTES the script + (on miss) runs the two forwards. It does NOT judge or touch weights.
function baselineEvalPrompt(baseDir) {
  const dataDir   = `${taskDir}/data/dev`
  const itemsFile = `${baseDir}/baseline.items.jsonl`
  const barePreds = `${baseDir}/baseline.bare.preds.jsonl`
  const th0Preds  = `${baseDir}/baseline.theta0.preds.jsonl`
  const seed      = `${taskDir}/skill.seed.md`
  return `You are BASELINE-EVAL (post-training interpretability, BEST-EFFORT — never fatal). Goal: obtain the
{bare, θ₀}-on-dev predictions/scores so the report can show a 3-arm lift table (bare / θ₀ / θ*). Get them
CHEAPLY via the frame-hash cache. You only run the cache script + forwards and REPORT — you do NOT judge,
and you NEVER write or copy any skill/seed (they are READ-ONLY inputs).

STEPS (report via the schema; on ANY failure return hit=false + an \`error\` + null preds — do not throw):
1. Load creds:  set -a; . ./.env; set +a   (so $STROP_MODEL is set — it is part of the cache key).
2. CACHE CHECK — deterministic, do NOT eyeball or guess:
     python baseline_cache.py get --task ${taskDir} --split dev --model "$STROP_MODEL" --judge ${M_JUDGE}
   It prints one JSON line. ${SMOKE
     ? `SMOKE RUN: IGNORE the cache entirely — do NOT trust or write it (dev is sliced here). Still capture the printed frameHash, then go to step 3 and compute on a SLICE.`
     : `If it says "hit": true → REPORT hit=true with its bare / theta0 / n / frameHash and STOP (no forward needed).`}
3. On miss (or smoke): capture frameHash, then produce the two baselines' PREDICTIONS on dev (do NOT judge):
   - assemble dev items: glob ${dataDir}/*.jsonl into ${itemsFile} (stable filename order).${SMOKE ? `
     SMOKE: keep only the FIRST ${SMOKE_N} items in ${itemsFile}.` : ''}
   - bare arm:  python infer.py --no-skill --in ${itemsFile} --out ${barePreds}
   - θ₀ arm:    python infer.py --skill ${seed} --head-num 0 --in ${itemsFile} --out ${th0Preds}
   Run each ONCE, foreground, wait for exit (same discipline as any forward — never relaunch/kill/pkill).
   Verify each preds row count == the item count.
   REPORT hit=false + frameHash + barePreds=${barePreds} + theta0Preds=${th0Preds} (the harness judges them next).
4. If the forward has no --no-skill, or anything errors, REPORT hit=false + a short \`error\` + null preds —
   the harness will skip the baseline gracefully. This step must NEVER stop the run.`
}

// BASELINE-WRITE = persist the freshly computed dev baselines to the frame-hash cache + human denote.
function baselineWritePrompt(frameHash, bare, theta0, n) {
  return `You are BASELINE-WRITE (BEST-EFFORT). Persist the freshly computed dev baselines so future runs on
the SAME frame reuse them for free. Using Bash:
  set -a; . ./.env; set +a
  python baseline_cache.py put --task ${taskDir} --split dev --model "$STROP_MODEL" --judge ${M_JUDGE} \\
    --frame ${frameHash} --bare ${bare} --theta0 ${theta0} --n ${n}
This writes the per-frame cache JSON under .runs/${taskName}/_baselines/ AND appends a human-readable row to
contexts/baselines.md. Report what it wrote. If it errors, say so and stop — do NOT retry destructively.`
}

// JUDGE (train) = the LOSS + raw material for the text-gradient. RICH, item-by-item.
function trainJudgePrompt(predsPath, feedbackPath) {
  return `You are the JUDGE doing a TRAIN review (round feedback) — this produces the LOSS and the raw
material for the text-gradient. You do NOT run the student and you do NOT edit any skill: forward already
produced the predictions; you only score + diagnose.

READ (with your tools):
 - gold-bearing items: glob ${taskDir}/data/train/*.jsonl  (each row carries an inline \`gold\` block)
 - student predictions: ${predsPath}
 - per-head sidecar:    ${predsPath}.heads.jsonl  (so you can see WHICH head was right/wrong)
 - scoring rubric:      ${taskDir}/rubric.md

DO, ITEM BY ITEM:
 - compare pred vs gold for every item (metric = AGREEMENT with the strong-reference gold);
 - for each MISS, explain WHY in terms of TEXT SIGNALS in the article body (never entity names), and note
   whether a specific head misfired or whether MAIN aggregation mis-arbitrated across the heads;
 - group recurring failure patterns and propose concrete, GENERAL (entity-free) fixes.

WRITE a rich, structured feedback file to ${feedbackPath} (per-item verdicts + grouped patterns + general
suggestions). This file IS the gradient the optimizer will read next. It stays in the train zone.

THEN RETURN via the schema {score, n}: the aggregate train J-Score computed EXACTLY per the rubric formula
(0..1) and the item count. This scalar goes into the run's J-Score ledger; the rich detail stays in the file.`
}

// JUDGE (sealed: dev / held-out) = read val loss only. Returns ONLY a number.
function sealedJudgePrompt(split, predsPath, reportPath) {
  return `You are the JUDGE inside the SEALED zone for "${split}". Score, then return ONLY a number.

READ: gold items glob ${taskDir}/data/${split}/*.jsonl ; predictions ${predsPath} ; rubric ${taskDir}/rubric.md.
COMPUTE: AGREEMENT with the strong-reference gold across all items — a single headline scalar in 0..1.
You may write your own detailed record to ${reportPath}; it STAYS in the sealed zone and is NEVER fed back.
You do NOT run the student and you do NOT touch any skill.

RETURN ONLY the bare scalar via schema {score, n}. NO per-item detail, reasons, examples, or text may leave
this zone — the orchestrator can carry out only this number.`
}

// OPTIMIZER = ONE text-gradient step. Tool-restricted, pointed ONLY at train.
// HEAD_NUM=0 (mainline): θ is ONE instruction file — credit assignment is RULE-level (the
// instruction is organized into NAMED SECTIONS; edit the smallest section that owns the failure).
// HEAD_NUM>0: legacy heads shape (heads-then-MAIN, per-head credit via the sidecar).
function optimizerPrompt(r, prevSkill, prevHeads, newSkill, newHeads, trainDir) {
  const common = `You are the OPTIMIZER / teacher, round ${r} — exactly ONE text-gradient step. You run as the
tool-restricted strop-optimizer-agent: Read/Edit/Write only, NO Bash/Grep/Glob.

SCOPE — you may ONLY touch TRAIN-side paths (everything below). You have NO access to dev/ or heldout/ and
you must NEVER look for sealed data:
 - rubric:                ${taskDir}/rubric.md
 - gold-bearing train:    ${taskDir}/data/train/*.jsonl
 - this round's preds:    ${trainDir}/train.preds.jsonl   (+ candidate sidecar ${trainDir}/train.preds.jsonl.heads.jsonl)
 - the JUDGE feedback (your gradient): ${trainDir}/feedback.md
 - current instruction (θ): ${prevSkill}`

  const regularization = `
REGULARIZATION (anti-overfit — HARNESS LAW, non-negotiable, not bootstrappable):
 - rules may cite TEXT SIGNALS only, NEVER entities (no tickers, no dates, no company names);
 - the controlled VOCABULARY VALUE SET is frozen contract — you may sharpen value DESCRIPTIONS /
   boundaries inside the instruction, but NEVER add, remove, or rename a vocabulary value;
 - prefer fewer, more general rules; make BOUNDED edits; refine, don't rewrite; do not let the skill bloat;
 - do not re-introduce edits the feedback already rejected (reject-buffer discipline).`

  if (HEAD_NUM === 0) {
    return `${common}

DO (single-instruction mode — RULE-level credit assignment):
 1. From the judge feedback, group the misses into failure patterns, and for each pattern locate the
    SMALLEST named section/rule of the instruction that owns it (the instruction is organized into
    named sections precisely so you can do this).
 2. Apply the text-gradient: edit those sections only (sharpen a boundary, generalize a rule, add at
    most ONE new general rule per pattern). Write the full revised instruction to ${newSkill}.
${regularization}

OUTPUT only the artifact: ${newSkill} . (A one-paragraph rationale at the top is fine.)`
  }

  return `${common}
 - current head refs (read each by EXACT path — you have no Glob): ${headFiles.map(f => `${prevHeads}/${f}`).join(' , ')}

DO (heads-then-MAIN, like backprop — update the heads first, then the aggregator):
 1. From the feedback + per-head sidecar, decide which HEAD(s) misfired and revise those head refs. Write
    them to these EXACT paths (same filenames — you have no Glob): ${headFiles.map(f => `${newHeads}/${f}`).join(' , ')}
    — keep EXACTLY ${HEAD_NUM} heads and PRESERVE their distinct angles (symmetry-breaking); never collapse
    them into one viewpoint.
 2. Then update the MAIN aggregation/arbitration skill and write it to ${newSkill}.
${regularization}

OUTPUT only the two artifacts: ${newSkill} and ${newHeads}/ . (A one-paragraph rationale at the top of
${newSkill} is fine.)`
}

// ============================================================================
// SETUP — three-tier pre-flight (task↔harness contract) + ensure θ₀ exists, then
// copy seed weights into the run dir as v0.
// ============================================================================
phase('Setup')
if (SMOKE) log(`SMOKE RUN: rounds=1, first ${SMOKE_N} items per split, artifacts -> ${runDir}. Scores are connectivity signals, NOT results.`)

// (1) Probe: ONE agent runs the three-tier pre-flight (§7.7) AND checks whether the
// task already ships θ₀ (MAIN seed skill + >= HEAD_NUM heads). An agent must do this
// — the JS has no fs. It returns the contract findings; the JS (1b) applies severity.
const probe = await agent(
  `You are SETUP PROBE — you run the three-tier pre-flight check (§7.7) AND confirm θ₀ exists. Using your
tools (Read/Bash), perform ALL of the following and report via the schema. You only inspect + report; you
do NOT optimize, judge, or edit anything.

θ₀ EXISTENCE:
 - does ${taskDir}/skill.seed.md exist (the instruction / MAIN skill)?${HEAD_NUM > 0 ? `
 - does ${taskDir}/references/ contain at least ${HEAD_NUM} head ref files (head-01.md, head-02.md, …)?
   Set hasSeed=true ONLY if BOTH hold; set \`heads\` = how many you found.` : `
   (single-instruction mode: NO head refs are required — set hasSeed from the seed skill alone; heads = 0.)`}

TIER 0 — STATIC (always; no side effects). Read ${taskDir}/task.md and check:
 - hasForwardBlock = it contains a \`## Forward\` block that is a command TEMPLATE using the placeholders
   {skill}/{heads_dir}/{head_num}/{in}/{out} (NOT hardcoded example paths).
 - hasOutputSchema = it contains a \`## Output schema\` block (the fields of one preds row).
 - setupDeclared   = it declares the required setup (env vars / how to load ./.env); set true if the task
   genuinely needs no setup.

TIER 1 — LIVENESS (always; NO side effects — do NOT run a real forward). From the \`## Forward\` block,
identify the executable (python / node / whatever it declares) and invoke ONLY its --help / argument-parse
to confirm it is invocable. Set forwardLive accordingly. You may load ./.env first if present
(set -a; . ./.env; set +a). This must NOT perform a forward pass.

TIER 2 — SMOKE (GATED — run ONLY if task.md contains the marker line \`smoke-safe: yes\`). The gate is
strict: if that marker is ABSENT, treat the task as NOT idempotent and SKIP this tier — set smokeRan=false
and smokeOk=null. When the marker IS present: substitute the \`## Forward\` template
({skill}->${taskDir}/skill.seed.md, {heads_dir}->${taskDir}/references, {head_num}->${HEAD_NUM},
{in}->a 1-item slice taken from ${taskDir}/data/train/*.jsonl (train only — never touch the sealed dev/heldout splits in a pre-flight), {out}->a THROWAWAY temp path under
/tmp) and run it on EXACTLY 1 item to catch a broken env / keys / API / output schema. Set smokeRan=true and
smokeOk=true|false. NEVER write into ${taskDir} or any run dir — the smoke out path is disposable.

Collect any non-fatal findings (missing schema, undeclared setup, odd template, …) into \`warnings\`.`,
  { model: M_RUN, phase: 'Setup', label: 'probe', schema: SETUP_PROBE }
)

// (1b) Three-tier pre-flight severity (§7.7 咬合力度) — the JS, not an agent, decides.
// A null probe (agent skip/death) means we confirmed NOTHING about the contract → be safe and stop.
if (!probe) {
  throw new Error('Setup probe returned nothing — cannot confirm the task↔harness contract; aborting before burning a run.')
}
// No `## Forward` command template → the forward-runner has nothing to substitute into. Cannot proceed.
if (!probe.hasForwardBlock) {
  throw new Error(`HARD STOP: ${taskDir}/task.md has no \`## Forward\` command-template block — the forward runner cannot build a command. Add a \`## Forward\` block using {skill}/{heads_dir}/{head_num}/{in}/{out} placeholders.`)
}
// Smoke actually ran and broke (env / keys / API / schema) → don't waste a multi-round run on a dead forward.
if (probe.smokeRan && probe.smokeOk === false) {
  const why = (probe.warnings && probe.warnings.length) ? ` (${probe.warnings.join('; ')})` : ''
  throw new Error(`HARD STOP: Tier-2 smoke forward FAILED for ${taskDir} — the forward path is broken (env / keys / API / output schema)${why}. Fix it before training.`)
}
// Non-fatal: judge can still limp along from preds + rubric, so WARN and continue.
if (!probe.hasOutputSchema) log(`WARNING: ${taskDir}/task.md has no \`## Output schema\` block — judge may not align preds fields; continuing.`)
if (!probe.setupDeclared)   log(`WARNING: ${taskDir}/task.md does not declare required setup (env vars / .env); continuing.`)
for (const w of (probe.warnings || [])) log(`probe warning: ${w}`)

// (2) If θ₀ is missing, bootstrap it with strop-init-agent. (For news the seed
// already exists, so this is normally skipped — but the init path is wired.)
// null probe (skip/death) is treated as "missing" → init runs; init is no-clobber, so it is safe either way.
if (!(probe && probe.hasSeed)) {
  log('θ₀ missing — bootstrapping seed weights via strop-init-agent')
  const hi = String(HEAD_NUM).padStart(2, '0')
  const headArtifact = HEAD_NUM > 0
    ? `
       - ${taskDir}/references/head-01.md ... head-${hi}.md — ${HEAD_NUM} DIVERSE head refs (zero-padded, NO slug in filename; put the angle name as the file's H1), each a
         DISTINCT labeling angle/viewpoint. Diversity / symmetry-breaking is MANDATORY — heads must not be
         paraphrases of each other, or the parallel shape collapses to a single head.`
    : ''
  await agent(
    `You are strop-init-agent — bootstrap θ₀ for this task: the seed WEIGHTS only, NOT the discipline.
     Read ${taskDir}/task.md (and ${taskDir}/rubric.md if present) to understand the task, then create ONLY
     what is MISSING (no-clobber — NEVER overwrite an existing seed / head / rubric):
       - ${taskDir}/skill.seed.md            — ${HEAD_NUM > 0 ? 'the MAIN aggregation/arbitration SKILL (θ₀).' : 'the single one-shot INSTRUCTION (θ₀), organized into NAMED SECTIONS so the optimizer can later do rule-level credit assignment.'}${headArtifact}
       - ${taskDir}/rubric.md                — a rubric DRAFT if none exists (a human must sign it off before a real run).
     You set CONTENT/WEIGHTS only. You do NOT encode leakage / regularization / sealing discipline — the
     harness owns that and it is never bootstrapped or overridable.`,
    { model: M_INIT, agentType: 'strop-init-agent', phase: 'Setup', label: 'init' }
  )
} else {
  log(`θ₀ present${HEAD_NUM > 0 ? ` (${probe.heads || HEAD_NUM} head refs)` : ' (single instruction)'} — skipping init`)
}

// (3) Copy seed weights into the run dir as version 0 (MAIN skill + head refs), then FREEZE them
// read-only. Freezing is a Bug-B structural guard (2026-07-04): a later forward-runner must NOT be able
// to `cp` the seed over a weight version — a write to a chmod-a-w file fails loudly instead of silently
// corrupting the experiment. Every skill.v*.md is frozen the moment it exists (v0 here; v[r] below).
await agent(
  `You are SETUP COPY. Initialize the run directory as version 0 (use Bash):
   - mkdir -p ${runDir} ${headsV(0)} ${runDir}/_sealed
   - copy ${taskDir}/skill.seed.md            -> ${skillV(0)}        (the instruction, θ₀)${HEAD_NUM > 0 ? `
   - copy ${taskDir}/references/head-*.md      -> ${headsV(0)}/       (the ${HEAD_NUM} seed head refs)` : ''}
   - then FREEZE the copied weights read-only:  chmod a-w ${skillV(0)}${HEAD_NUM > 0 ? ` ${headsV(0)}/*` : ''}
   Report the files created and confirm they are now read-only.`,
  { model: M_RUN, phase: 'Setup', label: 'seed-v0' }
)

// ============================================================================
// TRAIN — N rounds. Each round is one optimization step on TRAIN, then a sealed
// DEV read that yields ONLY a scalar (val loss for round selection).
//
// Per round:
//   FORWARD(train)  -> preds + per-head sidecar          (round zone)
//   JUDGE(train)    -> rich item-by-item feedback        (round zone) = gradient
//   OPTIMIZE        -> new MAIN skill + new head refs     (round zone, train-only scope)
//   FORWARD(dev)    -> preds                              (SEALED zone)
//   JUDGE(dev)      -> bare scalar {score,n}              (SEALED zone) -> JS array
// ============================================================================
phase('Train')
const ledger = []   // [{round, train, trainN, dev, devN}] — the run's J-Score ledger (selection + report)

for (let r = 1; r <= ROUNDS; r++) {
  const prevSkill = skillV(r - 1)
  const prevHeads = headsV(r - 1)
  const newSkill  = skillV(r)
  const newHeads  = headsV(r)
  const trainDir  = `${runDir}/round${r}`            // OPTIMIZATION ZONE — train artifacts only
  const sealedDir = `${runDir}/_sealed/round${r}`    // SEALED ZONE — optimizer is NEVER pointed here

  // 1) FORWARD over TRAIN with the CURRENT (v[r-1]) weights -> preds + heads sidecar. FAIL-FAST.
  const fwd = must(await agent(
    forwardPrompt('train', prevSkill, prevHeads, trainDir, 'train.preds.jsonl'),
    { model: M_FWD, phase: 'Train', label: `r${r}:forward`, schema: FORWARD_DONE }
  ), `round ${r} train forward`)
  if (!fwd.ok) throw new Error(`FAIL-FAST: round ${r} TRAIN FORWARD failed — ${fwd.error || 'no diagnostic returned'}. Run stopped, NOT rerun.`)

  // 2) JUDGE (train): rich item-by-item feedback -> feedback.md (the gradient) + train J-Score -> ledger.
  const tj = must(await agent(
    trainJudgePrompt(`${trainDir}/train.preds.jsonl`, `${trainDir}/feedback.md`),
    { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Train', label: `r${r}:judge`, schema: TRAIN_SCORE }
  ), `round ${r} train judge`)

  // 3) OPTIMIZER (tool-restricted, train-scoped): apply the gradient -> v[r] weights. FAIL-FAST on death.
  must(await agent(
    optimizerPrompt(r, prevSkill, prevHeads, newSkill, newHeads, trainDir),
    { model: M_OPT, agentType: 'strop-optimizer-agent', phase: 'Train', label: `r${r}:optimize` }
  ), `round ${r} optimizer`)

  // 3.5) FREEZE v[r] read-only (Bug-B structural guard). The optimizer just wrote the round's weights;
  // lock them BEFORE the untrusted dev-forward runs, so no runner can `cp` the seed (or anything) over
  // them. A trivial, trusted Bash step — the optimizer itself has no Bash, so a separate agent freezes.
  // Best-effort (NOT must): freezing is defense-in-depth (the read-only prompt guard + sonnet runner still
  // protect), so a transient chmod-agent hiccup should degrade gracefully, not kill a multi-round run.
  await agent(
    `You are FREEZE-WEIGHTS. Using Bash, make round ${r}'s just-written weights read-only so nothing can
     overwrite them: run  chmod a-w ${newSkill}${HEAD_NUM > 0 ? ` ${newHeads}/*` : ''}
     Do NOT edit, move, or copy anything — only chmod. Confirm ${newSkill} is now read-only (ls -l).`,
    { model: M_RUN, phase: 'Train', label: `r${r}:freeze` }
  )

  // 4a) FORWARD over DEV with the NEW (v[r]) weights -> preds into the SEALED zone. FAIL-FAST.
  const dfwd = must(await agent(
    forwardPrompt('dev', newSkill, newHeads, sealedDir, 'dev.preds.jsonl'),
    { model: M_FWD, phase: 'Train', label: `r${r}:dev-forward`, schema: FORWARD_DONE }
  ), `round ${r} dev forward`)
  if (!dfwd.ok) throw new Error(`FAIL-FAST: round ${r} DEV FORWARD failed — ${dfwd.error || 'no diagnostic returned'}. Run stopped, NOT rerun.`)

  // 4b) JUDGE (dev, sealed): score vs gold, return ONLY {score,n}. Detail stays sealed. FAIL-FAST.
  const dev = must(await agent(
    sealedJudgePrompt('dev', `${sealedDir}/dev.preds.jsonl`, `${sealedDir}/dev.eval.md`),
    { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Train', label: `r${r}:dev-judge`, schema: SEALED_SCORE }
  ), `round ${r} dev judge`)

  ledger.push({ round: r, train: tj.score, trainN: tj.n, dev: dev.score, devN: dev.n ?? null })
  log(`round ${r}: train=${tj.score} dev=${dev.score}`)
}

// ============================================================================
// SELECT — pick the best round by the DEV scalar, deterministically, in JS.
// No agent makes the choice (no room for dev detail to influence anything beyond
// the number). Then an agent copies the winning weights to skill.best.md / heads.best/.
// ============================================================================
phase('Select')
const best = ledger.reduce((a, b) => (b.dev > a.dev ? b : a), { round: 0, dev: -1 })
log(`selected round ${best.round} (dev=${best.dev})`)

must(await agent(
  `Finalize selection (use Bash):
   - copy ${skillV(best.round)}  -> ${runDir}/skill.best.md${HEAD_NUM > 0 ? `
   - copy ${headsV(best.round)}/ -> ${runDir}/heads.best/` : ''}
   - write {"round": ${best.round}, "devScore": ${best.dev}} to ${runDir}/selection.json
   Report what you copied.`,
  { model: M_RUN, phase: 'Select', label: 'select' }
), 'selection copy')

// ============================================================================
// BASELINE — post-training interpretability: {bare, θ₀} on DEV so the report's dev
// number is READABLE (0.906 vs WHAT). θ* is free (the selected round's dev). BEST-EFFORT:
// this is enrichment, NOT loop closure — any failure logs + degrades to "θ* only", never
// stops a run that already produced a valid θ*. Uses a frame-hash CACHE (baseline_cache.py):
// bare/θ₀-on-dev is deterministic given the frame, so it's computed ONCE and reused across runs.
// Indicative only — θ* is dev-selection-biased; the UNBIASED lift is the gated heldout eval.
// ============================================================================
phase('Baseline')
let baselines = null   // { bare, theta0, thetaStar, source, n } or null if unavailable
try {
  const bev = await agent(
    baselineEvalPrompt(`${runDir}/_sealed`),
    { model: M_FWD, phase: 'Baseline', label: 'baseline-eval', schema: BASELINE_EVAL }
  )
  if (bev && bev.hit && bev.bare != null && bev.theta0 != null) {
    baselines = { bare: bev.bare, theta0: bev.theta0, thetaStar: best.dev, n: bev.n ?? null,
                  source: `cache HIT (frame ${bev.frameHash || '?'})` }
    log(`baseline cache HIT (frame ${bev.frameHash}) — bare=${bev.bare} θ₀=${bev.theta0} θ*=${best.dev}`)
  } else if (bev && bev.barePreds && bev.theta0Preds) {
    // MISS: judge the two freshly-written preds (sealed judge, bare scalars), then persist the cache.
    const bj  = await agent(sealedJudgePrompt('dev', bev.barePreds,  `${runDir}/_sealed/baseline.bare.eval.md`),
      { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Baseline', label: 'baseline-judge:bare',  schema: SEALED_SCORE })
    const t0j = await agent(sealedJudgePrompt('dev', bev.theta0Preds, `${runDir}/_sealed/baseline.theta0.eval.md`),
      { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Baseline', label: 'baseline-judge:theta0', schema: SEALED_SCORE })
    if (bj && t0j && bj.score != null && t0j.score != null) {
      const n = bj.n ?? t0j.n ?? null
      baselines = { bare: bj.score, theta0: t0j.score, thetaStar: best.dev, n,
                    source: `freshly computed (frame ${bev.frameHash || '?'})` }
      log(`baseline computed — bare=${bj.score} θ₀=${t0j.score} θ*=${best.dev}`)
      // Cache only for a REAL run (smoke slices dev -> its scores are not the true frame baseline).
      if (!SMOKE && bev.frameHash) {
        await agent(baselineWritePrompt(bev.frameHash, bj.score, t0j.score, n ?? 0),
          { model: M_RUN, phase: 'Baseline', label: 'baseline-write' })
      } else if (SMOKE) {
        log('SMOKE: baseline computed on a slice — NOT written to the frame cache (would poison it).')
      }
    }
  }
  if (!baselines) log(`baseline-lift unavailable${bev && bev.error ? ` (${bev.error})` : ''} — report shows θ* only. Non-fatal.`)
} catch (e) {
  log(`baseline-lift skipped (best-effort): ${e && e.message ? e.message : e}`)
}

// ============================================================================
// HELDOUT — GATED (args.heldout). The blind set is opened ONCE per experiment
// LIFETIME, not once per training run: pass heldout:true only on the run you
// declare final. Fresh runner + fresh judge; only the scalar leaves the zone.
// ============================================================================
let final = null
if (EVAL_HELDOUT) {
  phase('Heldout')

  const hfwd = must(await agent(
    forwardPrompt('heldout', `${runDir}/skill.best.md`, `${runDir}/heads.best`, `${runDir}/_sealed`, 'heldout.preds.jsonl'),
    { model: M_FWD, phase: 'Heldout', label: 'heldout-forward', schema: FORWARD_DONE }
  ), 'heldout forward')
  if (!hfwd.ok) throw new Error(`FAIL-FAST: HELDOUT FORWARD failed — ${hfwd.error || 'no diagnostic returned'}. Run stopped, NOT rerun.`)

  final = must(await agent(
    sealedJudgePrompt('heldout', `${runDir}/_sealed/heldout.preds.jsonl`, `${runDir}/_sealed/heldout.report.md`),
    { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Heldout', label: 'heldout-judge', schema: SEALED_SCORE }
  ), 'heldout judge')
} else {
  log('heldout SEALED — pass heldout:true on the FINAL run only (§7.8: opened once, last)')
}

// ============================================================================
// REPORT — the experiment report a human actually reads. A fresh agent turns the
// J-Score ledger + the run's train-zone artifacts into <runDir>/report.md and
// persists the ledger as <runDir>/jscores.json. It reads ONLY train-zone paths
// (+ the scalars the JS hands it) — never _sealed/ contents.
// ============================================================================
phase('Report')
const reportPath = `${runDir}/report.md`
// Version-labeled ledger (Bug-C guard): each row's train and dev measure DIFFERENT skill versions —
// train row r ran v[r-1] (the forward used prevSkill), dev row r ran v[r] (the forward used the newly
// optimized newSkill). Handing the reporter this mapping stops it from reading one row as "one skill's
// train-vs-dev gap" (the off-by-one that let a prior run's reporter confabulate a false "overfit").
const ledgerVersioned = ledger.map((x) => ({
  ...x,
  trainSkill: `skill.v${x.round - 1}.md`,   // the version the TRAIN score measured
  devSkill:   `skill.v${x.round}.md`,        // the version the DEV score measured
}))
must(await agent(
  `You are the EXPERIMENT REPORTER for a completed Strop training run. Write a rigorous, readable
experiment report — the artifact a human reads to understand what happened. Use your tools.

INPUTS
 - VERSION-LABELED J-Score ledger, verbatim from the orchestrator (each row carries which skill version
   its train score and its dev score actually measured):
   ${JSON.stringify(ledgerVersioned)}
 - selected round: ${best.round} (dev=${best.dev}); heldout: ${final ? `score=${final.score} (n=${final.n ?? '?'})` : 'NOT OPENED (sealed this run)'}
 - DEV baseline arms (for the 3-arm lift table): ${baselines
     ? `bare (--no-skill) = ${baselines.bare}, θ₀ (seed) = ${baselines.theta0}, θ* (selected) = ${baselines.thetaStar}; n=${baselines.n ?? '?'}; source: ${baselines.source}`
     : 'NOT AVAILABLE this run (baseline-lift skipped/failed — report θ* only and say bare/θ₀ were unavailable; do NOT invent them)'}
 - config: task=${taskName} rounds=${ROUNDS} headNum=${HEAD_NUM} runId=${runId}${SMOKE ? `
   ⚠️ THIS WAS A SMOKE RUN (n=${SMOKE_N} items per split): its purpose was pipeline connectivity.
   Say so in the report's FIRST line and do NOT present the J-Scores as experimental results.` : ''}
 - train-zone artifacts you may read: ${runDir}/round*/feedback.md (judge diagnoses),
   ${runDir}/skill.v*.md (weight versions), ${runDir}/selection.json, ${taskDir}/rubric.md.
 - DO NOT read anything under ${runDir}/_sealed/ — sealed detail stays sealed; you have the scalars.

⚠️ REPORTING DISCIPLINE (non-negotiable — a prior run's report CONFABULATED a false "overfit/rollback"
story from exactly the two traps below; do not repeat it):
 (a) TRAIN and DEV in the SAME ledger row measure DIFFERENT skill versions — see each row's \`trainSkill\`
     (= v[r-1]) and \`devSkill\` (= v[r]). NEVER read one row as a single skill's "train-vs-dev gap." To
     compare one version's train vs dev, cross-reference by \`trainSkill\`/\`devSkill\` across rows (e.g.
     v1's train is in round 2's row, v1's dev is in round 1's row).
 (b) You may state SCALAR FACTS (a score rose/fell; two versions' files are identical/differ by a diff you
     ran) and describe WHAT changed from the skill diffs + feedback. You may NOT invent a MECHANISM you
     cannot verify from train-zone artifacts — especially the words "overfit", "rollback", "reverted",
     "early-stop": there is no rollback machinery, and the optimizer never sees dev, so a dev move cannot
     have "caused" an edit. If you cannot explain something from the artifacts, SAY the cause is not
     determinable from the train zone.
 (c) ANOMALY CHECK (do this explicitly): diff consecutive skill versions. If any \`skill.v[r].md\` is
     byte-identical to an earlier version, or a version is unexpectedly identical to the seed, FLAG it as
     an anomaly — "v[r] == v[k]; cause not determinable from train-zone data" — do NOT paper over it with
     a tidy narrative. (This is how a clobbered/duplicate weight surfaces instead of hiding.)

WRITE TWO FILES:
 1. ${runDir}/jscores.json — the version-labeled ledger JSON above, verbatim (plus {"selected": ${best.round}}).
 2. ${reportPath} — markdown report with sections:
    - Config & headline (selected round, its dev J-Score, heldout scalar or 'sealed').
    - J-Score table: round | trainSkill | train | devSkill | dev. One-line trend read of the DEV column
      across rounds (improving / plateaued / noisy) — do NOT call a single row a "gap".
    - Baseline-lift (dev, 3-arm): a small table bare / θ₀ / θ* with the deltas (θ*−bare, θ*−θ₀), using the
      DEV baseline arms above. State plainly this is INDICATIVE only — θ* was SELECTED on dev so it is
      optimistically biased here; the UNBIASED lift comes only from the gated heldout eval. If the arms were
      NOT AVAILABLE, say so in one line and move on — do not fabricate bare/θ₀.
    - Per-version trajectory (the real analysis you ARE asked to do): reconstruct each version's train and
      dev by cross-referencing trainSkill/devSkill, and note genuine train/dev divergence ONLY when the
      SAME version's two scores support it. Flag any anomaly from the ANOMALY CHECK above.
    - What changed each round: 1-2 lines per round from the feedback + actual skill diffs you ran (general
      rules only — quote NO sealed content, NO entity-specific rules).
    - What the optimizer learned overall (v0 -> v${best.round} diff summary) + HARVEST CANDIDATES: general
      rules worth promoting into the upstream taxonomy/spec.
    - Graduation check: if dev gains ≈ 0 across final rounds, say so explicitly (spec may be complete).
    - Next steps.
Report the two file paths when done.`,
  { model: M_JUDGE, phase: 'Report', label: 'report' }
), 'experiment reporter')

return {
  task: taskName,
  rounds: ROUNDS,
  headNum: HEAD_NUM,
  smoke: SMOKE,
  ledger,
  selected: best,
  heldout: final ? final.score : 'sealed (pass heldout:true on the final run)',
  baselines: baselines || 'unavailable this run',
  report: reportPath,
  artifacts: runDir,
}
