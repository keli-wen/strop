# Rubric — <Task name>

The judge scores predictions for **agreement with the frozen reference gold**. This is *agreement*,
not accuracy: MVP gold = a strong reference model's labels, not human ground truth (real accuracy waits
on a human test slice — see `data/README.md`).

## What is scored
Per item: `{ summary, label }` — shape defined in `task.md` `## Output schema`.

## Gold mode (MVP) = frozen-gold; judge reads the frozen body only for fidelity (design §7.8)
- **`label`** is scored against **pre-frozen gold labels** (a reproducible fixed ruler — the judge does
  NOT re-derive the right answer each run; that would be circular). Matching is **semantic** (vocab
  boundaries / near-synonyms), NOT literal string match.
- **`summary`** fidelity is judged against the **frozen item body** (already in the item) — fidelity /
  no-hallucination intrinsically needs the source, and the body is frozen so this stays reproducible.
- Full rationale (frozen-gold vs on-the-fly): design **§7.8**.

## Aggregate score (0..1) — DRAFT weights, pending human sign-off
```
score = <w1> * label_agreement  +  <w2> * summary_fidelity      # <w1> + <w2> = 1
```

### label_agreement (0 or 1)
- Predicted `label` **semantically matches** the gold `label` → 1, else 0.
- Semantic match = same vocab meaning / the rubric-correct boundary call, judged item by item
  (define the hard boundary cases here, e.g. *"<pattern A> is `<value_a>`, not `<value_x>`, even when
  <misleading surface cue>"*).

### summary_fidelity (0..1 — rubric-judged against the frozen body)
- `1.0` — captures the key facts, no hallucination, no speculation.
- `0.5` — minor omission OR slightly verbose.
- `0.0` — misses a key fact OR states something not in the body.

> If your schema adds a LIST field (e.g. tags), score it as set **F1** of predicted vs gold and add a
> weighted term above (mirror news-labeling/rubric.md's `events` / `topics`).

## Controlled vocabulary — `label`
| value | meaning |
|---|---|
| `<value_a>` | <when this value applies> |
| `<value_b>` | <when this value applies> |
| `<value_c>` | <when this value applies> |
| `<...>` | <...> |
| `other` | none of the above fits |

## Leakage rules for the judge (critical)
- **TRAIN**: you MAY return per-item agreement + the reason each item disagreed (read the frozen gold +
  frozen body) — that is the optimizer's gradient (rich feedback).
- **DEV / HELDOUT**: return ONLY the aggregate scalar(s). No per-item detail, no examples, no reasons —
  returning them would leak the sealed sets into the optimization loop.

## Gold is frozen
Label the dev/heldout gold **once** (strong reference model), then never edit it during a run — it is
the fixed yardstick; if it moves, scores aren't comparable across rounds.

## Human sign-off before freeze (the rubric is the ruler)
This rubric (including the **DRAFT scoring weights** above and the gold it scores against) must get
**human sign-off before it is frozen**. dev / heldout are sealed, so a wrong ruler can't be caught after
the fact — the scores would silently optimize toward the wrong target. The seed MAIN skill + head angles
can be bootstrapped automatically; the **rubric cannot** — it needs a human gate.
