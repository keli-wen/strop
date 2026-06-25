// ============================================================================
// strop-eval — the standalone EVAL / TRANSFER entry (a Claude Code Workflow).
//
// This is design §7.6 made runnable. Given several ALREADY-GENERATED prediction
// files (the "arms"), it scores each one with the SAME judge against the SAME
// frozen gold + rubric and emits one J-Score comparison table. It is fully
// SEPARATE from strop.workflow.mjs — no optimizer, no training, no round
// selection, no gradient. Forward (infer.py) and scoring (this file) are ALWAYS
// separate steps; this workflow only scores preds that already exist on disk.
//
// ---- What an "arm" is ------------------------------------------------------
// An arm = one preds file produced earlier by tasks/<name>/infer.py. The §7.6
// with/without-skill comparison is three arms, each run under a given model env:
//   * 裸  (infer.py --no-skill)      -> baseline (no skill at all)
//   * +θ₀ (--skill skill.seed.md)    -> "has a skill" gain (skill tuned for no one)
//   * +θ* (--skill skill.best.md)    -> TRANSFER gain (θ* = .runs/.../skill.best.md
//                                       + heads.best/, the text weights tuned on
//                                       another model, carried over unchanged)
//
// ---- Comparability discipline (§7.6) ---------------------------------------
// The judge is CONSTANT across every arm: the same strop-judge-agent (Sonnet),
// the same rubric, the same frozen gold (taskDir/data/<split>). That constancy is
// the ONLY thing that makes the J-Scores comparable across arms / models. The
// judge is NOT one of the candidate students (deepseek/kimi/...) -> no
// self-preference bias.
//
// ---- J-Score ---------------------------------------------------------------
// J-Score = the LLM-as-Judge AGREEMENT-with-frozen-gold score, computed per the
// rubric — SEMANTIC, not literal exact-match (taxonomy boundaries / near-synonyms;
// summary fidelity rubric-judged). It is the SAME ruler the training loop uses:
// strop.workflow.mjs calls this scalar `score`; design §7.6 names it J-Score.
//
// ---- No sealed-zone concern here -------------------------------------------
// Unlike the training loop, this is a pure REPORTING / transfer step: there is no
// optimizer downstream, so there is nothing to leak into. The judge MAY therefore
// also return a per-field breakdown (event / domain / summary) on top of the
// headline J-Score. (The bare-scalar firewall only matters while a skill is being
// optimized against a sealed dev/held-out set.)
//
// As in strop.workflow.mjs, THIS JS has NO filesystem access: it only passes
// paths to the judge agent, which reads the preds / gold / rubric with its own
// tools and returns the scalar(s).
//
// Run from a Claude Code session, e.g.:
//   Workflow({ scriptPath: "strop-eval.workflow.mjs", args: {
//     taskDir: "tasks/news-labeling",
//     split: "heldout",
//     arms: [
//       { label: "bare", preds: ".runs/news-labeling/transfer/deepseek.bare.preds.jsonl" },
//       { label: "+θ₀",  preds: ".runs/news-labeling/transfer/deepseek.seed.preds.jsonl" },
//       { label: "+θ*",  preds: ".runs/news-labeling/transfer/deepseek.best.preds.jsonl" },
//     ],
//   }})
// ============================================================================

export const meta = {
  name: 'strop-eval',
  description: 'Score several already-generated preds files with one constant judge -> a J-Score comparison table (design §7.6 eval/transfer)',
  phases: [
    { title: 'Score' },   // one constant judge scores every arm vs the same frozen gold + rubric
  ],
}

// ---- config (override via Workflow args) ------------------------------------
// Normalize args: the harness may deliver `args` as a JSON-encoded STRING rather than an
// object (Workflow's "pass actual JSON, not a stringified value" caveat). Parse it so A.*
// works either way; A defaults to {} when nothing was passed.
const A = (typeof args === 'string' ? JSON.parse(args) : args) || {}
// Harness-core is TASK-AGNOSTIC: no default task baked in — the launcher (/strop-eval skill)
// detects/asks and passes taskDir explicitly.
if (!A.taskDir) throw new Error('args.taskDir is required (e.g. "tasks/news-labeling") — harness-core has no default task.')
const taskDir = A.taskDir
const split   = A.split   || 'heldout'             // which frozen-gold split to score against
const rubric  = A.rubric  || `${taskDir}/rubric.md`
const goldDir = `${taskDir}/data/${split}`                       // frozen gold lives here (inline `gold` per row)
const arms    = A.arms    || []                     // [{ label, preds, usage?, cost? }, ...]

// The judge is the FIXED scorer — the SAME model as the training loop's judge
// (strop.workflow.mjs M_JUDGE). This constancy is what makes J-Scores comparable
// across arms; it must never be one of the candidate students being evaluated.
const M_JUDGE = 'sonnet'

// J-Score return schema. Headline = jScore (AGREEMENT with frozen gold per the
// rubric, 0..1). n = items scored. perField = OPTIONAL diagnostic per-output-field
// breakdown — allowed here because this is reporting, not a sealed optimization step.
const JSCORE = {
  type: 'object',
  required: ['jScore', 'n'],
  additionalProperties: false,
  properties: {
    jScore: { type: 'number', description: 'J-Score: LLM-as-Judge AGREEMENT with the frozen reference gold, scored per the rubric, 0..1 (the SAME ruler the training loop calls `score`)' },
    n:      { type: 'number', description: 'number of items scored (preds matched to gold by `id`)' },
    perField: {
      type: 'object',
      additionalProperties: false,
      description: 'OPTIONAL per-output-field agreement breakdown (diagnostic; the headline jScore still follows the rubric formula exactly)',
      properties: {
        events:   { type: 'number', description: 'agreement on the `events` list, 0..1' },
        topics:   { type: 'number', description: 'agreement on the `topics` list, 0..1' },
        summary:  { type: 'number', description: 'summary fidelity + label-completeness, 0..1' },
        abstract: { type: 'number', description: 'abstract quality, 0..1' },
      },
    },
  },
}

// ---- judge prompt (eval/transfer mode — NOT sealed) ------------------------
// Wording mirrors strop.workflow.mjs's judge prompts (read gold/preds/rubric;
// AGREEMENT with the frozen gold per the rubric) so the SAME ruler is applied.
// The only difference is framing: this is a reporting arm, not a sealed dev/
// held-out read, so a per-field breakdown is welcome and there is no firewall.
function evalJudgePrompt(label, predsPath) {
  const reportPath = `${predsPath}.jeval.md`
  return `You are the JUDGE scoring ONE eval/transfer arm: "${label}". This is a REPORTING run, NOT a
training step — there is NO optimizer downstream and NO sealed zone, so the bare-scalar leakage
firewall does NOT apply here. You do NOT run the student: the forward pass (infer.py) already produced
the predictions; you only score preds vs gold.

You are a CONSTANT judge: the SAME rubric and the SAME frozen gold are applied to EVERY arm, so the arms
stay comparable. Score literally and rubric-faithfully — do NOT adapt your criteria to this particular arm.

READ (with your tools):
 - frozen gold items: glob ${goldDir}/*.jsonl   (each row carries an inline \`gold\` block)
 - predictions:       ${predsPath}              (rows per the task's \`## Output schema\`, e.g. {id, title, abstract, summary, events, topics})
 - scoring rubric:    ${rubric}

COMPUTE the J-Score = AGREEMENT with the frozen reference gold, scored per the rubric, item by item
(match each pred to its gold by \`id\`) then aggregated to a single 0..1 scalar. Apply the rubric formula
EXACTLY. Judge labels SEMANTICALLY per the rubric (taxonomy boundaries / near-synonyms), NOT by literal
string match; summary fidelity is rubric-judged too. You MAY ALSO return a per-field breakdown
(events / topics / summary / abstract) — useful here since nothing is sealed.

You MAY write your full per-item working to ${reportPath} for human inspection (this is reporting, not sealed).

RETURN via the schema: { jScore, n, perField? }.`
}

// ============================================================================
// SCORE — one constant judge scores every arm against the same frozen gold.
// Arms are independent (the judge is stateless + constant), so they run in
// parallel; comparability comes from the shared rubric / gold / agentType, never
// from order. A failed/skipped judge resolves to null and is dropped from the table.
// ============================================================================
phase('Score')

if (!arms.length) {
  log('no arms provided — pass args.arms = [{ label, preds }, ...]')
}

const scored = await parallel(arms.map((arm) => () =>
  agent(
    evalJudgePrompt(arm.label, arm.preds),
    { model: M_JUDGE, agentType: 'strop-judge-agent', phase: 'Score', label: `judge:${arm.label}`, schema: JSCORE }
  ).then((res) => ({
    label: arm.label,
    preds: arm.preds,
    jScore: res ? res.jScore : null,    // null = judge skip/death
    n: res ? res.n : null,
    perField: res ? res.perField : undefined,
    usage: arm.usage,                   // echo-through ONLY: optional usage handle the caller may pass (e.g. infer.py's RECOMMENDED <preds>.usage.json cost sidecar, §7.6/§7.7) — not required; this workflow neither reads nor computes it
    cost: arm.cost,                     // echo: pre-computed forward cost, if the caller supplied one (optional)
  }))
))

for (const a of scored) {
  if (a) log(`${a.label}: J-Score=${a.jScore}${a.n != null ? ` (n=${a.n})` : ''}`)
}

// Comparison table: model × {bare, +θ₀, +θ*} -> J-Score (+ OPTIONAL cost). cost,
// WHEN present, is the forward's API spend — echoed straight through from whatever
// the caller supplied (e.g. infer.py's RECOMMENDED usage sidecar, §7.6/§7.7); this
// workflow neither requires nor computes it. The judge runs in the subscription,
// so scoring itself is free.
return {
  split,
  goldDir,
  rubric,
  arms: scored.filter(Boolean),
}
