# news-labeling — the first Strop task

[中文说明 →](./README.zh.md)

One raw SEC 8-K press release in → the full labeled record out, in **one shot**:

```json
{ "title": "...", "abstract": "...", "summary": "...", "events": ["..."], "topics": ["..."] }
```

with a controlled vocabulary — 19 `events` (+ `other`) and 43 `topics`, vendored from the upstream
LLMQuant news-taxonomy spec. The full vocabulary, per-value boundary rules, and scoring weights
live in [`rubric.md`](./rubric.md) (human-signed — the judge's source of truth).

**Metric = J-Score: agreement with frozen reference gold, deliberately *not* called accuracy.**
Gold is a strong reference model's labels — two independent passes, reconciled, human-signed
(disagreement rate 4.9% after the taxonomy v3 surgery; see
[`data/GOLD_FROZEN.md`](./data/GOLD_FROZEN.md)). A human-labeled accuracy slice is future work.

## Data — 61 filings, split by company

| split | items | companies |
|---|---|---|
| train | 30 | AAPL, AMZN, TSLA, NVDA, META |
| dev | 16 | MSFT, GOOGL |
| held-out | 15 | MU, SOFI, UNH, VST, MCD (cross-sector) |

Split **by company**, so dev/held-out are unseen entities — which is what the "cite text signals,
never entities" regularization demands. EX-99 exhibits are public SEC records (license-clean), and
the whole dataset regenerates byte-for-byte from [`data/fetch_edgar.py`](./data/fetch_edgar.py).
Details: [`data/README.md`](./data/README.md).

## The weights

| file | role |
|---|---|
| [`skill.seed.md`](./skill.seed.md) | θ₀ — the bootstrapped seed instruction (named sections S1–S5) |
| [`skill.trained.md`](./skill.trained.md) | θ\* — after 5 training rounds (run `2026-07-05-c`). **Diff against the seed to see what training learned.** |

## Run it

```bash
pip install openai                    # the only dependency
cp ../../.env.example ../../.env      # fill STROP_BASE_URL / STROP_API_KEY / STROP_MODEL

# forward one split with the trained instruction (any OpenAI-compatible student model)
python infer.py --skill skill.trained.md --in data/dev/MSFT.jsonl --out preds.MSFT.jsonl

# bare baseline (no instruction)
python infer.py --no-skill --in data/dev/MSFT.jsonl --out preds.bare.jsonl
```

In Claude Code (the harness — see the [root README](../../README.md)):

```
/strop-check-loop tasks/news-labeling        # is the loop closed / trainable?
/strop-train tasks/news-labeling rounds=5    # the full training loop
/strop-eval arms="seed=... trained=..."      # J-Score comparison vs frozen gold
```

## Results (run `2026-07-05-c`, student `deepseek-v4-flash`, 5 rounds)

| dev (indicative) | J-Score |
|---|---|
| bare | 0.731 |
| θ₀ (seed) | 0.872 |
| **θ\* (trained)** | **0.926** |

| held-out (unbiased, opened once, n=15) | θ₀ | θ\* | lift |
|---|---|---|---|
| deepseek-v4-flash | 0.875 | 0.910 | +0.034 |
| deepseek-v4-pro | 0.958 | 0.982 | +0.024 |

The trained instruction transfers across models and improves both, the weaker model more. It does
not close the model-capability gap (flash+θ\* 0.910 < pro-base 0.958); the lift covers about 40%
of the flash→pro gap at roughly 1/3.5 of the cost.

**Cost** — ~40M tokens for the full run, **harness : student ≈ 21.5 : 1**: the expensive brains run
on the Claude subscription; the deepseek forward is ~4% of tokens (~$0.18 real API cost).

![cumulative tokens by model tier](../../docs/news-labeling/figures/fig3_tokens_cumsum.png)

Open questions (why flash+θ\* still trails pro-base; benchmark saturation at 0.982 / n=15) and the
full build history (gold v2→v3 surgery, harness bug post-mortems) live in the lab notebook:
[`docs/news-labeling/README.md`](../../docs/news-labeling/README.md).

## Files

```
task.md                 # the task↔harness contract (## Forward command + ## Output schema)
rubric.md               # judge's source of truth — vocabulary + scoring (human-signed)
infer.py                # fixed forward pass: one-shot, temp=0, θ injected as system prompt
skill.seed.md           # θ₀ · skill.trained.md — θ*
gold.workflow.mjs       # gold pipeline: N passes + reconcile + human sign-off gate
merge_gold.py           # merge signed gold drafts into data/ (validate_gold.py = safety net)
run_baselines.sh        # {bare, θ₀} baseline arms
data/                   # items + frozen gold (see data/README.md)
```
