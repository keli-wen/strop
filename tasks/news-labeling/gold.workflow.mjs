// ============================================================================
// news-labeling / gold — DRAFT frozen-gold for THIS task (a Claude Code Workflow).
//
// This is design §7.8 (frozen-gold / Mode B) made runnable FOR news-labeling. It
// produces the draft reference gold the task needs before any training can score
// against it.
//
// ---- Why this lives UNDER the task, not in harness-core --------------------
// gold-gen is NOT a harness must-pass: a task may instead pick Mode A (on-the-fly,
// §7.8) and have the judge decide live — then it never runs a gold-gen workflow at
// all. So gold-gen is an OPTIONAL pre-processing step for Mode-B tasks, not a core
// capability like training (strop.workflow.mjs, every task) or eval
// (strop-eval.workflow.mjs). With only one Mode-B task today (this one), promoting
// it to a global harness workflow would be predicting reuse that doesn't exist yet
// (YAGNI) — so it sits here, task-local. (Per the file-location/run discussion: the
// harness runs it by `Workflow({ scriptPath: "tasks/news-labeling/gold.workflow.mjs" })`
// — scriptPath takes ANY path, so nesting is fine; and the JS has no fs, so the
// paths INSIDE still resolve from repo-root via the subagents' cwd, unchanged.)
//
// ---- The DISCIPLINE here is a harness invariant (don't let it drift) -------
// Even though the file is task-local, these few rules are Strop's core value
// ("the value is the discipline; the algorithm has zero novelty") and are LOGICALLY
// harness-owned — a second Mode-B task must NOT copy-mutate them (e.g. silently run
// 1 pass, or skip sign-off and freeze directly): N independent passes, the human
// sign-off gate, stopping before freeze. When a SECOND Mode-B task appears, lift the
// task-agnostic SKELETON (everything except the news labeling heuristics below) back
// into a global harness workflow — with two real samples the abstraction is exact.
//
// ---- Who labels gold, and WHY it is decoupled from θ -----------------------
// gold = a STRONG REFERENCE brain (Sonnet 5 @ MAX EFFORT via strop-gold-agent — gold is
// one-shot + correctness-critical, the ideal spot for "cheaper model, deepest thinking"),
// deliberately DISTINCT from:
//   * the students (deepseek/kimi/…) — else self-preference at transfer time (§7.6);
//   * the judge — §7.8 wants author ≠ grader. The judge is also Sonnet-family; in FROZEN-GOLD
//     mode this residual overlap is accepted: the judge never authors the reference (it scores
//     preds against gold already frozen here + human-signed) and the rubric formula is largely
//     mechanical. Pin the judge to another tier if stricter hygiene is ever needed.
// The labeler reads ONLY the item's INPUT fields + rubric.md + task.md `## Output
// schema`. It MUST NOT read skill.seed.md / references/ (the weights θ): gold is the
// fixed yardstick and must not be entangled with the very thing we optimize, nor
// with the head_num we sweep. (This is also WHY gold does NOT reuse infer.py: that
// is the API/student forward, and it injects θ — wrong on both counts.)
//
// ---- Runtime: subscription brains, no API key ------------------------------
// Labelers are Claude Code subagents on the subscription (Sonnet 5 @ effort: max, via the
// .claude/agents/strop-gold-agent.md definition) — NOT infer.py, NOT an OpenAI-compatible
// API. Each runs in a FRESH, ISOLATED context ("clean session", §3 layer 2). (Pre-flight: ensure no ANTHROPIC_API_KEY is exported, §6,
// so subagents stay on the subscription.) The labeler is NOT temp=0 reproducible —
// FINE: gold is a one-shot, human-gated artifact, frozen AFTER sign-off; the
// reproducibility §7.8 needs is in SCORING (judge reads the frozen gold + frozen
// body), untouched. Cross-pass cross-check + human sign-off are the quality gates.
//
// ---- N-pass cross-check (focus the human gate) -----------------------------
// Each ticker file is labeled by PASS_NUM INDEPENDENT passes (same prompt, fresh
// context each). Passes AGREE on the labels → auto-accept. Passes DISAGREE → the
// model is uncertain → FLAG so the human looks THERE first. Keeps sign-off a focused
// spot-check, not a full re-label (a full re-label would silently promote "agreement"
// into "accuracy" and burn the budget meant for the future human test slice, §7.5).
//
// ---- This workflow STOPS at the sign-off gate ------------------------------
// It writes, per ticker, a DRAFT  data/<split>/<TICKER>.gold.draft.jsonl (rows
// {id, gold:{…}}) + a human review table  docs/news-labeling/gold-review.md . It does
// NOT freeze and does NOT merge gold into the real item rows — that is a separate step
// AFTER you sign off (rubric + gold both need human sign-off before freeze, §7.8). The
// task validator (validate_gold.py) runs over the drafts as a cheap vocab safety net;
// the human gate is the real one.
//
// ---- SMOKE MODE (verify before the full run) -------------------------------
// Output always goes to a throwaway path under .runs/.../gold/_smoke/ — NEVER touches
// tasks/.../data/ or docs/. Two depths (design §7.7 Tier-2 smoke, applied to gold-gen):
//   args.smoke      → LEAN (3 agents): discover + ONE label pass + validate. Exercises
//                     the only thing that really breaks — env/keys/subscription, the
//                     labeler's JSON shape, and the vocab. passNum forced to 1; reconcile
//                     + assemble skipped (1 pass / 1 item: nothing to merge or table).
//   args.smokeFull  → FULL: the whole pipeline below on 1 ticker × smokeItems, so it also
//                     exercises reconcile + assemble. Heavier; use when you changed those
//                     prompts. Idempotent (throwaway out path, stateless calls).
//
// As in the sibling workflows, THIS JS has NO filesystem access: it only sequences
// agents and passes paths / tiny scalars. (No sealed-zone firewall to honor here —
// gold-gen is a pre-training SETUP step; nothing downstream is being optimized yet.)
//
// Run from a Claude Code session, e.g.:
//   Workflow({ scriptPath: "tasks/news-labeling/gold.workflow.mjs", args: {
//     smoke: true } })                        // LEAN VERIFY: discover + 1 label + validate (3 agents)
//   Workflow({ scriptPath: "tasks/news-labeling/gold.workflow.mjs", args: {
//     tickers: ["AAPL","GOOGL"], runId: "..." }})  // SUBSET: only these tickers (one-at-a-time / spot-check);
//                                                  // per-ticker drafts + a ticker-suffixed review doc, safe to repeat
//   Workflow({ scriptPath: "tasks/news-labeling/gold.workflow.mjs", args: {
//     splits: ["train","dev","heldout"],      // gold is frozen for ALL splits (§7.8)
//     passNum: 2, runId: "2026-06-29-a" }})   // full run (pass a stamp in — no clock here)
// ============================================================================

export const meta = {
  name: 'news-labeling-gold',
  description: 'Draft frozen-gold for news-labeling via N independent strong-reference passes + reconcile, stopping at the human sign-off gate (design §7.8); supports a smoke mode to verify the chain',
  phases: [
    { title: 'Discover' },   // glob the splits' ticker files (the unit of parallel work)
    { title: 'Label' },      // PASS_NUM independent Opus passes per ticker (fresh context each)
    { title: 'Reconcile' },  // merge passes -> draft jsonl + review fragment; flag disagreements
    { title: 'Finalize' },   // assemble the review doc + run the vocab validator
  ],
}

// ---- config (override via Workflow args) ------------------------------------
// Normalize args: the harness may deliver `args` as a JSON-encoded STRING rather than an
// object (Workflow's "pass actual JSON, not a stringified value" caveat). Parse it so A.*
// works either way; A defaults to {} when nothing was passed.
const A = (typeof args === 'string' ? JSON.parse(args) : args) || {}

// ROOT: prefix for every path, for when the Claude Code session's cwd is NOT the repo
// root (e.g. running strop's workflow from another repo's session). Pass the repo's
// absolute path as A.root; default '' assumes cwd already IS the repo root.
const ROOT     = A.root ? A.root.replace(/\/+$/, '') + '/' : ''
const taskDir  = ROOT + (A.taskDir || 'tasks/news-labeling')
const taskName = taskDir.split('/').filter(Boolean).pop()        // -> 'news-labeling'
const splits   = A.splits || ['train', 'dev', 'heldout']         // gold is frozen for ALL splits (§7.8)

// TICKERS — optional WHITELIST to label a SUBSET of the discovered ticker files (label one-at-a-time to
// spread quota across sessions, or to spot-check gold before a full run). null = ALL discovered. Accepts an
// array (["AAPL","GOOGL"]) or a comma string ("AAPL,GOOGL"); matched case-insensitively by filename stem
// AFTER discovery (the JS has no fs, so discovery still globs every file — this just filters the result).
// Drafts are per-ticker files, so subset runs ACCUMULATE safely across repeated invocations.
const TICKERS  = Array.isArray(A.tickers)
  ? A.tickers
  : (typeof A.tickers === 'string' && A.tickers.trim())
    ? A.tickers.split(',').map((s) => s.trim()).filter(Boolean)
    : null

// SMOKE — verify to a throwaway path; NEVER touches data/ or docs/ (§7.7 Tier-2). Two depths:
//   A.smoke     -> LEAN: discover + 1 label pass + validate (3 agents). passNum forced to 1.
//   A.smokeFull -> FULL: the whole pipeline (also exercises reconcile + assemble).
const SMOKE      = !!(A.smoke || A.smokeFull)
const SMOKE_FULL = SMOKE && !!A.smokeFull
const SMOKE_LEAN = SMOKE && !SMOKE_FULL
const smokeItems = SMOKE ? Math.max(1, A.smokeItems || 1) : null   // per-file item cap in smoke

const PASS_NUM = SMOKE_LEAN ? 1 : Math.max(2, A.passNum || 2)   // lean smoke: 1; else >=2 to detect disagreement
const runId    = A.runId || 'draft'                            // pass a stamp in (no clock here)
const scratch  = `${ROOT}.runs/${taskName}/gold/${runId}`      // per-pass + review-fragment scratch (NOT the drafts)
const smokeRoot = `${scratch}/_smoke`                          // all smoke output lands here
// Subset runs get a ticker-suffixed review doc so they NEVER clobber the full-run master table (assemble
// rewrites the WHOLE doc each run with only THIS run's tickers). Full run keeps the bare `gold-review.md`.
const reviewSuffix  = TICKERS ? '.' + TICKERS.map((t) => t.toUpperCase()).join('-') : ''
const reviewDocReal = A.reviewDoc || `${ROOT}docs/${taskName}/gold-review${reviewSuffix}.md`  // human sign-off table
const reviewDoc  = SMOKE ? `${smokeRoot}/gold-review.md` : reviewDocReal

// ---- model assignment ------------------------------------------------------
// GOLD labeler + reconciler = the dedicated strop-gold-agent (frontmatter: model sonnet →
// Sonnet 5, effort: max — the Workflow agent() opts expose no effort knob, so effort rides
// in the agent DEFINITION; its system prompt also carries the standing gold discipline:
// entity-blind, θ-independent, body-wins, label-complete, pass independence). GLUE
// (discover / assemble / validate) is pure file plumbing -> a cheap model. The gold agent
// is NOT tool-restricted (that firewall is the OPTIMIZER's, §3 layer 4, irrelevant
// pre-training).
const GOLD_AGENT = 'strop-gold-agent'   // strong reference labeler + reconciler (Sonnet 5, effort max)
const M_GLUE = 'haiku'                  // discover / assemble / validate plumbing (never reasons about labels)

// ---- deterministic paths (derived, so stages need not thread them through) --
// In SMOKE, the DRAFT + review go to the throwaway smokeRoot, not data/ or docs/.
const passFile   = (split, ticker, k) => `${SMOKE ? smokeRoot : scratch}/${split}/${ticker}.pass${k}.jsonl`
const reviewFrag = (split, ticker)    => `${SMOKE ? smokeRoot : scratch}/${split}/${ticker}.review.md`
const draftFile  = (split, ticker)    => SMOKE
  ? `${smokeRoot}/${split}/${ticker}.gold.draft.jsonl`
  : `${taskDir}/data/${split}/${ticker}.gold.draft.jsonl`

// ---- return schemas (tiny scalars the JS needs; the ROW data never enters JS —
//      agents pass it via files, mirroring strop.workflow.mjs) ----------------
const DISCOVERY = {
  type: 'object',
  required: ['files'],
  additionalProperties: false,
  properties: {
    files: {
      type: 'array',
      description: 'one entry per ticker jsonl found across the requested splits',
      items: {
        type: 'object',
        required: ['split', 'ticker', 'path', 'n'],
        additionalProperties: false,
        properties: {
          split:  { type: 'string', description: 'train | dev | heldout' },
          ticker: { type: 'string', description: 'filename stem, e.g. AAPL' },
          path:   { type: 'string', description: 'full path to the ticker jsonl (input items)' },
          n:      { type: 'number', description: 'number of input items (non-empty lines) in the file' },
        },
      },
    },
  },
}

const PASS_DONE = {  // one labeler pass: the count it wrote (+ which model actually ran)
  type: 'object',
  required: ['n'],
  additionalProperties: false,
  properties: {
    n:     { type: 'number', description: 'rows written to this pass file' },
    model: { type: 'string', description: 'the exact model id this labeler ran as (verifies the sonnet alias resolution)' },
  },
}

const RECONCILED = {  // one ticker reconciled: small scalars only
  type: 'object',
  required: ['ticker', 'n', 'flagged'],
  additionalProperties: false,
  properties: {
    ticker:   { type: 'string' },
    n:        { type: 'number', description: 'items written to the draft' },
    flagged:  { type: 'number', description: 'items where the passes DISAGREED on labels -> NEEDS-REVIEW' },
    accepted: { type: 'number', description: 'items where all passes AGREED -> auto-accepted (n - flagged)' },
  },
}

const VALIDATION = {
  type: 'object',
  required: ['ok', 'checked'],
  additionalProperties: false,
  properties: {
    ok:         { type: 'boolean', description: 'true if the validator found ZERO vocab/shape violations' },
    checked:    { type: 'number',  description: 'draft rows checked' },
    ran:        { type: 'boolean', description: 'false if no validator was found (then this step is a no-op warning)' },
    violations: { type: 'array', items: { type: 'string' }, description: 'human-readable violations to surface (empty if ok)' },
  },
}

// ---- prompt builders -------------------------------------------------------

// LABELER — one INDEPENDENT strong-reference pass over one ticker file. Reads ONLY
// the item inputs + rubric + task.md `## Output schema` (NEVER the weights θ). `limit`
// is null on a full run, or the smoke item-cap. `k` varies the prompt per pass so the
// PASS_NUM passes are genuinely independent (Math.random is unavailable here).
function labelerPrompt(split, ticker, inPath, outPath, k, limit) {
  const cap = limit
    ? `SMOKE MODE: label ONLY the FIRST ${limit} item(s) of the file, in input order; ignore the rest.\n`
    : ''
  return `You are a GOLD REFERENCE LABELER — a STRONG reference model producing the FROZEN YARDSTICK for the
"${taskName}" task. Your labels become the gold that students are later scored against. Label on the
article's OWN merits, carefully and literally per the rubric. This is independent pass ${k} of ${PASS_NUM}
(${split}/${ticker}#pass${k}) — do NOT try to match any other pass; just label what the text supports.
${cap}
CRITICAL INDEPENDENCE — read ONLY these, with your tools:
 - input items:    ${inPath}   (one JSON object per line; use ONLY the INPUT fields, e.g. id / title / body /
                    item_codes / exhibit — there is no \`gold\` yet, you are creating it)
 - controlled vocab + scoring rules: ${taskDir}/rubric.md
 - output SHAPE:   the \`## Output schema\` block in ${taskDir}/task.md (the home-of-record for the fields)
 DO NOT read ${taskDir}/skill.seed.md or ${taskDir}/references/ — those are the WEIGHTS being trained;
 gold must stay INDEPENDENT of them (and of head_num). Reading them would entangle the yardstick with the
 thing it measures.

FOR EACH input item, produce the gold object EXACTLY as the \`## Output schema\` defines it
({title, abstract, summary, events, topics}). Rules:
 - ENTITY-BLIND: label from the TEXT only (title / body / item_codes / exhibit) — IGNORE the \`ticker\` and
   \`company\` metadata fields. Never tag a topic just because of WHO the company is: topics = what the
   ARTICLE is about, not the issuer's industry (a hardware maker's bond issuance is capital_markets).
 - title — a cleaned, substantive headline of WHAT HAPPENED (raw 8-K titles are boilerplate; rewrite them).
 - abstract — 1–2 sentences stating the lead fact; must be derivable from the summary.
 - summary — a faithful, information-dense abstract grounded ONLY in the body: length CONTENT-DRIVEN
   (short filing -> short summary; multi-topic may run longer, ceiling ~1–2k tokens; NEVER pad),
   numbers/dates/amounts preserved EXACTLY, no inference or speculation. LABEL-COMPLETE: the supporting
   evidence for every event/topic you assign must appear in the summary itself.
 - events — a flat ORDERED list (1..3, prefer 1, most central first) from the rubric's controlled events;
   only genuinely INDEPENDENT facts earn an entry (a routine scheduled dividend inside an earnings
   release does NOT; an abnormal/new capital action does).
 - topics — an ORDERED list, most-central first, at most 4, from the rubric's controlled topics;
   precision-first — omit marginal tags rather than hedging. MAY be EMPTY ([]) when the filing has
   no sector subject (e.g. routine meeting-results / administrative filings) — never manufacture a
   tag from the issuer's industry.
 - Use \`item_codes\` as a SILVER PRIOR only (e.g. 2.02 -> earnings, 5.02 -> leadership_change,
   5.07 -> shareholder_meeting) and then VERIFY against the body — the BODY WINS. For \`exhibit\` ==
   "8k_body", skip the SEC cover-page boilerplate and label the REAL event the filing reports (a
   unit/delivery report with numbers is \`product\`, NOT \`earnings\`, when the body says financial
   results come later).

WRITE the result to ${outPath} as jsonl — one row per labeled item, in input order:
   {"id": "<carried from the item>", "gold": { …the schema fields… }}
Create parent dirs if needed. Then report via the schema: {n} = the row count, and {model} = the exact
model id you are running as (from your own system context). Write NOTHING else.`
}

// RECONCILER — merge the PASS_NUM independent passes for one ticker into ONE draft,
// flagging label disagreement so the human gate is a focused spot-check.
function reconcilePrompt(split, ticker, n, draftPath, fragPath) {
  const passes = Array.from({ length: PASS_NUM }, (_, i) => passFile(split, ticker, i + 1))
  return `You are the GOLD RECONCILER for ${ticker} (${split}). You merge ${PASS_NUM} INDEPENDENT reference
passes into ONE draft gold, and flag where they disagreed. You are NOT re-labeling from scratch — you
arbitrate the passes (and the body only to break ties).

READ (with your tools) the ${PASS_NUM} pass files (each: rows {id, gold:{…}}):
   ${passes.join('\n   ')}
Match rows by \`id\` (a pass may hold fewer rows — e.g. a smoke run; reconcile the ids that ARE present).
You MAY also read ${taskDir}/data/${split}/${ticker}.jsonl (the bodies) ONLY to break a tie, and
${taskDir}/rubric.md for the vocab. (${n} items expected.)

FOR EACH id present, compare the passes' gold labels:
 - events: if the passes' event SETS agree -> accept. If they DISAGREE -> choose the set best supported by
   the body per the rubric (1..3, most central first), and mark this item NEEDS-REVIEW (the disagreement
   = model uncertainty = look here first).
 - topics: merge into one ordered (most-central first), <=4 list; if the passes differ MATERIALLY (different
   #1, or low overlap) -> mark NEEDS-REVIEW.
 - title / abstract: keep (or lightly merge into) the cleaner, more substantive version; abstract stays
   1–2 sentences and must state the lead fact.
 - summary: merge into ONE faithful summary (content-driven length; numbers preserved exactly); never
   introduce a fact no pass reported; keep it LABEL-COMPLETE for the final events/topics you accept.

WRITE TWO things (create parent dirs as needed):
 1) the DRAFT gold to ${draftPath} — jsonl, one CLEAN row per item in input order: {"id":"…","gold":{…}}.
    The draft carries NO review flags (it must match the final gold shape so a later sign-off step can splice
    \`gold\` straight into the real items). DO NOT edit ${taskDir}/data/${split}/${ticker}.jsonl — drafts only,
    NOTHING is frozen here.
 2) a REVIEW FRAGMENT to ${fragPath} — a markdown table CHUNK (no header row; Finalize adds it), one line/item:
       | ${ticker} | <id> | <events, comma-sep> | <topics, comma-sep> | <abstract> | <✓ or ⚠️> |
    Use ⚠️ for any NEEDS-REVIEW item and append a parenthetical note on what disagreed (e.g. "⚠️ (pass1 earnings / pass2 product)").

Then report {ticker, n, flagged, accepted} via the schema (flagged = # ⚠️ items; accepted = n − flagged).`
}

// VALIDATOR RUNNER — run the task's validate_gold.py over a glob of {id,gold} jsonl
// (the drafts on a real / full-smoke run; the pass file on a lean smoke — same row
// shape, same checks). A cheap vocab safety net, not the gate.
function validatePrompt(targetGlob) {
  return `You are GOLD VALIDATOR RUNNER. If ${taskDir}/validate_gold.py exists, run it over the freshly
written gold rows and report conformance; if it does NOT exist, report ran=false (this step is just a
warning then).

DO (use Bash):
 - if present, run:  python ${taskDir}/validate_gold.py '${targetGlob}'
   (it checks each row against the controlled vocab + shape: events a 1..3 ordered list from the allowed
   set, topics a 1..4 ordered subset of the allowed set, snake_case, title/abstract/summary non-empty.)
 - parse its output / exit code: ok=true iff ZERO violations; checked = rows validated; collect any violation
   lines (file:id: reason) into \`violations\`.
You only run + report; do NOT edit anything. Return {ok, checked, ran, violations} via the schema.`
}

// ============================================================================
// DISCOVER — one agent globs the requested splits and returns the ticker files.
// (The JS has no fs, so an agent must enumerate them.) In SMOKE we then keep only
// the first ticker (and cap items in the labeler) — a 1-ticker verify run.
// ============================================================================
phase('Discover')

const disco = await agent(
  `You are GOLD DISCOVERY. Using Bash/Glob, list every ticker jsonl under these splits of "${taskName}":
${splits.map((s) => `   - ${taskDir}/data/${s}/*.jsonl`).join('\n')}
EXCLUDE non-data files (README*, .gitkeep, *.gold.draft.jsonl, anything under __pycache__). For each real
ticker file report {split, ticker (filename stem, e.g. AAPL), path, n = number of non-empty lines}. You only
inspect + report; do not label or write anything.`,
  { model: M_GLUE, phase: 'Discover', label: 'discover', schema: DISCOVERY }
)

let files = (disco && disco.files) || []
if (!files.length) {
  throw new Error(`No ticker jsonl found under ${taskDir}/data/{${splits.join(',')}} — nothing to label.`)
}
// TICKERS whitelist (optional): keep only the requested ticker files. Applied BEFORE the smoke slice, so
// `smoke + tickers:["AAPL"]` verifies exactly that ticker. Matching NONE is a HARD error — a typo can never
// silently fall through to labeling the FULL set (which would burn quota you meant to spend on one ticker).
if (TICKERS) {
  const want = new Set(TICKERS.map((t) => t.toUpperCase()))
  const before = files.length
  files = files.filter((f) => want.has(String(f.ticker).toUpperCase()))
  if (!files.length) {
    throw new Error(`tickers whitelist [${TICKERS.join(', ')}] matched none of the ${before} discovered file(s) across ${splits.join(', ')} — check the names.`)
  }
  log(`tickers whitelist: kept ${files.length}/${before} file(s) — ${files.map((f) => `${f.split}/${f.ticker}`).join(', ')}`)
}
if (SMOKE) {
  files = files.slice(0, 1)   // 1-ticker verify run; the labeler caps items to smokeItems
  log(`SMOKE (${SMOKE_LEAN ? 'lean' : 'full'}): 1 ticker (${files[0].split}/${files[0].ticker}) × ${smokeItems} item(s) -> throwaway ${smokeRoot}/ (data/ and docs/ untouched)`)
} else {
  log(`discovered ${files.length} ticker files (${files.reduce((a, f) => a + (f.n || 0), 0)} items) across ${splits.join(', ')}`)
}

// ---- LEAN SMOKE short-circuit (3 agents total): discover -> 1 label -> validate.
// Skips reconcile + assemble (1 pass / 1 item — nothing to merge or table). Verifies the
// only thing that really breaks: env/keys/subscription + the labeler's JSON shape + vocab.
if (SMOKE_LEAN) {
  const f = files[0]
  const passPath = passFile(f.split, f.ticker, 1)

  phase('Label')
  const pass = await agent(
    labelerPrompt(f.split, f.ticker, f.path, passPath, 1, smokeItems),
    { agentType: GOLD_AGENT, phase: 'Label', label: `label:${f.split}/${f.ticker}#1`, schema: PASS_DONE }
  )

  phase('Finalize')
  const validation = await agent(
    validatePrompt(passPath),   // validate the pass file directly (same {id,gold} shape as a draft)
    { model: M_GLUE, phase: 'Finalize', label: 'validate', schema: VALIDATION }
  )

  const wrote = pass ? pass.n : 0
  if (validation && validation.ran === false) log('NOTE: no validate_gold.py found — could not vocab-check the smoke output.')
  else if (validation && !validation.ok) log(`SMOKE: validator flagged ${validation.violations ? validation.violations.length : '?'} issue(s):\n  ${(validation.violations || []).join('\n  ')}`)
  else if (validation && validation.ok) log(`SMOKE: ${validation.checked} row(s) conform to the vocab`)
  const passed = !!pass && !!validation && validation.ok !== false
  log(`LEAN SMOKE ${passed ? 'OK' : 'FINISHED (see warnings)'} — labeler wrote ${wrote} row(s) to ${passPath} (throwaway)${pass && pass.model ? ` · labeler model: ${pass.model}` : ''}; env/subscription/JSON/vocab exercised. Re-run without smoke for the real drafts; use smokeFull to also exercise reconcile+assemble.`)

  return {
    task: taskName, smoke: true, lean: true,
    ticker: `${f.split}/${f.ticker}`, items: wrote,
    labelerModel: (pass && pass.model) || null,
    validation: validation || null,
    passFile: passPath, frozen: false,
  }
}

// ============================================================================
// LABEL -> RECONCILE — pipelined per ticker (no barrier): ticker A reconciles while
// ticker B is still labeling. Each ticker: PASS_NUM independent Opus passes (fresh
// context each = clean session), then one reconcile into a draft + review fragment.
// ============================================================================
const results = await pipeline(
  files,

  // stage 1 — LABEL: PASS_NUM independent passes for this ticker, in parallel.
  async (f) => {
    const passes = await parallel(
      Array.from({ length: PASS_NUM }, (_, i) => () =>
        agent(
          labelerPrompt(f.split, f.ticker, f.path, passFile(f.split, f.ticker, i + 1), i + 1, smokeItems),
          { agentType: GOLD_AGENT, phase: 'Label', label: `label:${f.split}/${f.ticker}#${i + 1}`, schema: PASS_DONE }
        )
      )
    )
    const wrote = passes.filter(Boolean).length
    if (wrote < PASS_NUM) log(`WARNING: ${f.split}/${f.ticker} — only ${wrote}/${PASS_NUM} passes wrote; reconcile uses what exists`)
    const mid = (passes.find(Boolean) || {}).model
    if (mid) log(`${f.split}/${f.ticker}: labeler model = ${mid}`)
    return f
  },

  // stage 2 — RECONCILE: merge this ticker's passes -> draft + review fragment.
  (f) => {
    const expectN = SMOKE ? Math.min(f.n, smokeItems) : f.n
    return agent(
      reconcilePrompt(f.split, f.ticker, expectN, draftFile(f.split, f.ticker), reviewFrag(f.split, f.ticker)),
      { agentType: GOLD_AGENT, phase: 'Reconcile', label: `reconcile:${f.split}/${f.ticker}`, schema: RECONCILED }
    )
  }
)

const ok = results.filter(Boolean)
const totFlagged = ok.reduce((a, r) => a + (r.flagged || 0), 0)
const totItems   = ok.reduce((a, r) => a + (r.n || 0), 0)
for (const r of ok) log(`${r.ticker}: ${r.n} drafted, ${r.flagged} ⚠️ need review`)

// ============================================================================
// FINALIZE — assemble the human review doc from the per-ticker fragments, and run
// the vocab validator over the drafts (cheap mechanical safety net). The human
// sign-off is the real gate; this workflow goes no further.
// ============================================================================
phase('Finalize')

// (a) Assemble the review table from the fragments, in stable split/ticker order.
const fragList = files.map((f) => reviewFrag(f.split, f.ticker))
await agent(
  `You are GOLD REVIEW ASSEMBLER. Build the human sign-off table at ${reviewDoc} (use Bash; create parent dirs).
${SMOKE ? 'This is a SMOKE run — the doc is a throwaway under .runs/; say so in the title.\n' : ''}
1. Write a header that makes the gate clear:
   - Title + one line: "${SMOKE ? 'SMOKE ' : ''}DRAFT gold for ${taskName} — NOT FROZEN. Review, then sign off before it is frozen."
   - A legend: "✓ = all ${PASS_NUM} passes agreed (high confidence) · ⚠️ = passes disagreed → review this row FIRST".
   - The next-step note: "After sign-off, a separate step merges each <TICKER>.gold.draft.jsonl into its items' \`gold\` field; rubric + gold both need human sign-off before freeze (design §7.8)."
   - The table header row:  | ticker | id | events | topics | abstract | ok |  with its |---| separator.
2. Then CONCATENATE these per-ticker review fragments in THIS order (each is already a set of table rows):
   ${fragList.join('\n   ')}
   Skip any fragment file that does not exist (log it). Do not reorder or edit the rows.
Report the path written and the total row count.`,
  { model: M_GLUE, phase: 'Finalize', label: 'assemble-review' }
)

// (b) Run the task's gold validator over the drafts. Vocab/shape conformance only —
//     a cheap net before human eyes; not the gate.
const draftGlob = SMOKE_FULL
  ? `${smokeRoot}/*/*.gold.draft.jsonl`
  : `${taskDir}/data/{${splits.join(',')}}/*.gold.draft.jsonl`
const validation = await agent(
  validatePrompt(draftGlob),
  { model: M_GLUE, phase: 'Finalize', label: 'validate', schema: VALIDATION }
)

if (validation && validation.ran === false) log('NOTE: no validate_gold.py found — skipped vocab validation (human sign-off still required).')
else if (validation && !validation.ok) log(`VALIDATION FOUND ${validation.violations ? validation.violations.length : '?'} issue(s) — fix before sign-off:\n  ${(validation.violations || []).join('\n  ')}`)
else if (validation && validation.ok) log(`validation clean: ${validation.checked} draft rows conform to the vocab`)

if (SMOKE_FULL) {
  log(`SMOKE (full) OK — pipeline ran end-to-end (label -> reconcile -> assemble -> validate) on ${totItems} item(s); all output in ${smokeRoot}/ (data/ + docs/ untouched). Re-run without smoke for the real drafts.`)
} else {
  log(`GOLD DRAFTS WRITTEN — NOT FROZEN. Review ${reviewDoc} (${totFlagged} ⚠️ items first), then sign off; a later step merges drafts into the items' \`gold\` field.`)
}

return {
  task: taskName,
  smoke: SMOKE,
  splits,
  tickers: TICKERS || 'all',
  passNum: PASS_NUM,
  tickers: ok.length,
  items: totItems,
  flaggedForReview: totFlagged,
  validation: validation || null,
  reviewDoc,
  draftsAt: SMOKE ? `${smokeRoot}/<split>/<TICKER>.gold.draft.jsonl (throwaway)` : `${taskDir}/data/<split>/<TICKER>.gold.draft.jsonl`,
  frozen: false,   // explicit: this workflow stops at the human sign-off gate (§7.8)
}
