# Rubric — News Labeling (news-taxonomy-v3)

The judge scores predictions for **agreement with the frozen reference gold**, per the LLMQuant
`news-taxonomy-v3`. This is *agreement*, not accuracy: MVP gold = a strong reference model's labels,
not human ground truth (real accuracy waits on a human test slice — see `data/README.md`).

> The controlled vocabulary below is **vendored** from the upstream LLMQuant `news-taxonomy-v3`
> spec. Keep it in sync with the canonical source if that changes. The VALUE SETS are frozen
> contract; the boundary descriptions may be sharpened by the optimizer *inside the instruction*, but
> THIS file is the judge's source of truth and never trains.

## What is scored (one-shot L1 parity)
Per item: `{ title, abstract, summary, events, topics }` — shape defined in `task.md` `## Output schema`.
NOT scored: `title` shape is validated mechanically (non-empty, non-boilerplate) but carries no weight;
`tickers` (deterministic resolver in production, not a model skill) and `keywords` (free-form, no
objective gold) are not part of this task at all.

## Gold mode (MVP) = frozen gold; judge reads the frozen body only for fidelity
- **Labels** (`events` / `topics`) are scored against **pre-frozen gold labels** (a reproducible fixed
  ruler — the judge does NOT re-derive the right answer each run; that would be circular). Matching is
  **semantic** (taxonomy boundaries / near-synonyms), NOT literal string match.
- **`summary` / `abstract`** fidelity is judged against the **frozen article body** (already in the
  item) — fidelity / no-hallucination intrinsically needs the source, and the body is frozen so this
  stays reproducible.

## Aggregate score (0..1) — v2 weights, HUMAN-SIGNED 2026-07-02
```
score = 0.35 * events  +  0.30 * topics  +  0.25 * summary  +  0.10 * abstract
```

### events (0..1 — flat list agreement)
- **F1** between the predicted and gold `events` sets, with **semantic matching** (a prediction that
  lands on the rubric-correct side of a boundary counts, e.g. a unit/delivery report labeled `product`
  matches gold `product` even if phrased differently — but `earnings` does NOT).
- Ordering is a convention (most central first) and is NOT scored. Both sides are 1..3 entries;
  empty-vs-empty cannot occur (≥1 required).

### topics (0..1 — ordered list, ≤4; EMPTY is valid)
- Set agreement = **F1** of the two sets (semantic matching per the boundary descriptions).
- The **first / most-central** topic matters: if the predicted #1 ≠ gold #1 (both non-empty), cap this
  sub-score at 0.7.
- Extra predicted topics beyond gold hurt precision; missing gold topics hurt recall (precision-first:
  the instruction is told to omit marginal tags).
- **Empty topics is a legitimate label** for subject-less administrative filings (e.g. routine AGM
  results) — tagging rule 1 forbids falling back to the issuer's industry. Scoring: empty-vs-empty
  = 1.0; empty-vs-non-empty = 0.0 (either side).

### summary (0..1 — judged against the frozen body + the prediction's own labels)
`summary = 0.5 * fidelity + 0.5 * coverage`, then subtract **0.25** if the LABEL-COMPLETE invariant is
violated (floor at 0):
- **fidelity**: 1.0 = no fabricated facts, numbers/dates/amounts exact; 0.5 = minor imprecision or
  slight verbosity/padding; 0.0 = fabricates or materially misstates a key fact.
- **coverage**: 1.0 = captures all principal substantive developments; 0.5 = one principal development
  missing; 0.0 = misses the lead fact.
- **label-complete check**: every event/topic the PREDICTION asserts must have its supporting evidence
  present in the prediction's OWN summary (this is what makes downstream re-classification from the
  stored summary lossless). Any unsupported label → −0.25.

### abstract (0..1)
- 1.0 = 1–2 sentences, states the lead fact, fully consistent with (derivable from) the summary.
- 0.5 = correct but verbose (>2 sentences) or vague about the lead fact.
- 0.0 = states a wrong lead fact or contradicts the summary/body.

## Global rules the labels are judged against

**Events — listing rules:**
1. One fact = one event. Only genuinely independent facts get an entry: a routine, expected component
   of another fact (the scheduled dividend inside an earnings release, the financing of an announced
   deal) does NOT; an abnormal or independently announced action does.
2. Order by centrality: headline/lead fact first; the most specific non-catch-all value; an
   announced/completed action outranks commentary.
3. Max 3, prefer 1. Needing 3+ is a smell.
4. `other` only when nothing fits; recurring `other` patterns = a missing value (flag, don't stretch).

**Topics — tagging rules:**
1. Tag what the article is substantively ABOUT — never the issuer's industry by itself. A chipmaker's
   bond issuance is `capital_markets`, not `semiconductors`, unless the article actually discusses its
   chip business.
2. Ordered list, most central first; max 4, prefer 1–2. When unsure about a marginal tag, omit it.
3. Horizontal topics (`artificial_intelligence`, `cybersecurity`, `software`, `fintech`): tag only
   when that technology itself is substantively discussed.
4. If two values both seem to fit the same fact, pick the more specific one — do not tag both.

## Controlled vocabulary — `events` (19 + `other`)
| value | boundary description |
|---|---|
| `earnings` | Reported financial results for a completed period — revenue, profit, EPS, segments. NOT the forward outlook in the same release (→ `guidance`, only if new/changed). NOT unit/delivery reports where the release says financial results come later (→ `product`). |
| `guidance` | The company's OWN forward outlook — targets, forecasts; raised/lowered/withdrawn. Analyst forecasts → `analyst_rating`. Alongside `earnings` only when the outlook itself materially changed. |
| `m_and_a` | Control-transferring transactions — mergers, acquisitions, divestitures, tender offers, controlling-stake sales. Test: does control change hands? If not → `partnership`. |
| `partnership` | Commercial alliances without control transfer — JVs, customer/supply contracts, licensing, distribution. |
| `product` | Product/service lifecycle — launches, updates, discontinuations, recalls; ALSO unit/delivery/production reports when financial statements are not the subject. |
| `regulatory_approval` | A regulator grants/denies/reviews an approval — product, drug, device, license, deal clearance. The regulator enables or blocks. NOT enforcement (→ `regulatory`). |
| `regulatory` | Government/regulator enforcement and scrutiny — investigations, fines, sanctions, antitrust, adverse public-authority rulings. Actor = government. Private plaintiff → `legal`. |
| `legal` | Private civil litigation — lawsuits, settlements, IP disputes, class actions. Plaintiff = private party; government as plaintiff → `regulatory`. |
| `leadership_change` | Executive/board appointments, resignations, terminations, successions — incl. officer-level changes (CFO, principal accounting officer). |
| `workforce` | Employee-level events — layoffs, hiring waves, strikes, labor disputes, job-cutting closures. If part of a NAMED reorganization/cost program → `restructuring`. |
| `restructuring` | Company-level reorganization — named cost programs, business-line exits, segment reshuffles, out-of-court debt restructuring. In-court insolvency → `bankruptcy`. |
| `bankruptcy` | In-court insolvency — Chapter 11/7, receivership, administration, emergence. Out-of-court workouts → `restructuring`. |
| `capital_action` | Capital-structure transactions — debt/equity issuance, buybacks, dividends (initiated/raised/cut/special), splits, refinancing. Routine scheduled dividend inside an earnings release earns NO separate entry; new/abnormal actions do. |
| `credit_rating` | Credit-agency actions — upgrade/downgrade/outlook/watch (Moody's, S&P, Fitch…). |
| `analyst_rating` | Sell-side analyst actions — rating, price-target, estimate changes. Credit agencies → `credit_rating`. |
| `accounting_audit` | Accounting-integrity events — restatements, non-reliance, auditor changes, material weaknesses, delayed filings. A regulator's enforcement over them → `regulatory` (co-tag if both substantive). |
| `operational_incident` | Unplanned operational disruption — cyber breach, outage, accident, fire, production halt, safety incident. The incident itself; subsequent lawsuits → `legal`. |
| `shareholder_meeting` | Shareholder-meeting matters — annual/special meeting results (director elections, auditor ratification, say-on-pay, proposal votes), proxy contests, activist ballot campaigns. Routine AGM results belong HERE — not `strategic_update`, not `other`. Board-adopted (non-voted) governance changes → `strategic_update`. |
| `strategic_update` | Strategy/corporate-posture announcements — strategy shifts, major investment/capex/expansion, market entry/exit, HQ moves, board-adopted governance changes, renamings, ESG commitments. NOT results (→ `earnings`), NOT routine votes (→ `shareholder_meeting`), NOT named cost programs (→ `restructuring`). Not a fallback. |
| `other` | Nothing above fits. Should be RARE — recurring `other` patterns mean a missing value. |

## Controlled vocabulary — `topics` (43)

**Technology & Communications (10)**
| value | boundary description |
|---|---|
| `semiconductors` | Chip design, manufacturing, equipment, materials — capacity, process nodes, chip supply/demand. NOT the finished devices (→ `consumer_electronics` / `it_hardware_networking`). |
| `software` | Selling software applications or licenses, incl. enterprise SaaS. NOT consumer online platforms (→ `internet_services`); NOT rented compute (→ `cloud_computing`). |
| `cloud_computing` | Compute/storage/platform as a service (IaaS/PaaS) — cloud segment results, contracts, capacity. NOT the physical facilities (→ `data_centers`); NOT application software (→ `software`). |
| `cybersecurity` | Security products/vendors, plus news where security itself is the subject — breaches, vulnerabilities (pair with the affected industry). Horizontal — rule 3. |
| `artificial_intelligence` | AI models, products, infrastructure buildout, AI policy — AI itself substantively discussed. Horizontal — rule 3; never merely because the company is an "AI company". |
| `consumer_electronics` | Devices sold to consumers — phones, PCs, wearables, TVs; launches, unit sales, device supply chain. NOT enterprise hardware (→ `it_hardware_networking`). |
| `it_hardware_networking` | Enterprise/infrastructure hardware — servers, networking, storage; enterprise IT cycles. NOT consumer devices; NOT the chips inside (→ `semiconductors`). |
| `telecommunications` | Carriers and network operators — wireless/broadband service, spectrum, buildout. NOT services over the network (→ `internet_services`). |
| `media_entertainment` | Content businesses — film/TV, streaming content, music, publishing, sports, video games & esports. Content/IP production & monetization. NOT platform mechanics (→ `internet_services`). |
| `internet_services` | Consumer online platforms — search, social, marketplaces, online ads, delivery apps; platform metrics, app-store/moderation policies. NOT the content itself (→ `media_entertainment`); NOT packaged software (→ `software`). |

**Healthcare (4)**
| value | boundary description |
|---|---|
| `biotech_pharma` | Drugs from discovery to commercialization — trials, approvals, launches, pipelines, licensing; biotech and pharma alike. |
| `medical_devices` | Devices/equipment in patient care — implants, surgical systems, clinical diagnostics; approvals, recalls. NOT lab/research instruments (→ `life_sciences_tools`). |
| `life_sciences_tools` | Instruments, lab equipment, reagents, research services (CRO/CDMO) sold to researchers/drugmakers. NOT patient-facing devices (→ `medical_devices`). |
| `healthcare_services` | Care delivery & financing — hospitals, clinics, managed care and health insurers, PBMs, drug distribution, telehealth. Health insurers belong HERE, not `insurance`. |

**Financials (6)**
| value | boundary description |
|---|---|
| `banking` | Deposit-taking and lending — commercial/retail banks, deposits, loan books, credit quality, bank regulation. NOT securities businesses (→ `capital_markets`). |
| `capital_markets` | Two uses, both valid: (a) the securities industry — exchanges, brokers, asset managers, IB; (b) capital-raising as the subject — IPOs, bond/equity offerings, listings, financing transactions. Corporate financing news tags this REGARDLESS of the issuer's industry. |
| `insurance` | Life, P&C, reinsurance — underwriting, premiums, catastrophe losses. NOT health insurers (→ `healthcare_services`). |
| `fintech` | Payments, digital lending/banking platforms, trading apps, financial infrastructure software. Horizontal-leaning — rule 3. NOT chartered-bank ops (→ `banking`); NOT crypto-native (→ `crypto_digital_assets`). |
| `crypto_digital_assets` | Cryptocurrencies, tokens, stablecoins, crypto exchanges, mining, custody, crypto-specific regulation. |
| `real_estate` | Property ownership, development, REITs, brokerage, mortgages, housing market. NOT construction activity (→ `construction_engineering`). |

**Consumer (5)**
| value | boundary description |
|---|---|
| `automotive` | Vehicles including EVs — automakers, parts, dealers; production, deliveries, autonomous driving. |
| `retail` | Merchants selling goods to consumers, online or offline — same-store sales, footprints, e-commerce retail ops. Merchandising business; platform business → `internet_services`. |
| `consumer_packaged_goods` | Branded food, beverage, household, personal-care makers — brands, pricing, volumes. NOT upstream farming/processing (→ `agriculture_food_production`). |
| `apparel_luxury` | Clothing, footwear, accessories, luxury goods. |
| `restaurants_leisure` | Restaurants, hotels, cruise lines, travel booking, gyms, casinos/gaming. |

**Industrials (5)**
| value | boundary description |
|---|---|
| `aerospace_defense` | Aircraft, defense contractors, weapons programs, defense budgets. Space launch/satellites → `space_economy`. |
| `industrial_machinery` | Capital equipment and machinery, incl. robotics and factory automation. |
| `transportation_logistics` | Airlines, rail, trucking, shipping, parcel/last-mile logistics. |
| `construction_engineering` | Building/infrastructure construction — E&C firms, building products, homebuilders. NOT property ownership (→ `real_estate`). |
| `business_services` | B2B services — staffing, consulting, outsourcing, information/data services. |

**Energy, Materials & Utilities (8)**
| value | boundary description |
|---|---|
| `oil_gas` | Upstream/midstream/downstream oil & gas — production, reserves, refining, oilfield services. |
| `renewable_energy` | Renewable tech & project development — solar/wind equipment, grid storage, hydrogen, project pipelines. NOT regulated delivery/generation fleets (→ `utilities`). |
| `utilities` | Regulated and merchant power/gas/water — generation fleets, rates, grid reliability, IPPs, utility-scale power contracts (incl. data-center power deals — pair with `data_centers`). |
| `metals_mining` | Mining and metals production — ores, precious/base metals, steel. |
| `chemicals` | Commodity and specialty chemicals, industrial gases. |
| `agriculture_food_production` | Farming, seeds/crop inputs, ag equipment, commodity processing/trading. NOT branded consumer food (→ `consumer_packaged_goods`). |
| `paper_packaging_forestry` | Paper, packaging, timber, forest products. |
| `environmental_services` | Waste management, recycling, remediation, environmental compliance. |

**Emerging (3)**
| value | boundary description |
|---|---|
| `space_economy` | Launch, satellites, space infrastructure and services. |
| `quantum_computing` | Quantum hardware, software, services, research milestones. |
| `data_centers` | Physical data-center facilities — construction, capacity, power/cooling, DC REITs, supply chain. Facilities/real-asset angle; the cloud service business → `cloud_computing`. |

**Macro & Cross-asset (2)**
| value | boundary description |
|---|---|
| `macroeconomics_policy` | Central banks, rates, inflation, employment, GDP, fiscal policy, taxation. Tag corporate news only when the policy itself is a substantive subject. |
| `geopolitics_trade` | Tariffs, sanctions, export controls, elections, conflicts, cross-border tensions affecting business. |

## Leakage rules for the judge (critical)
- **TRAIN**: you MAY return per-item agreement + the reason each item disagreed (read the frozen gold +
  frozen body) — that is the optimizer's gradient (rich feedback).
- **DEV / HELDOUT**: return ONLY the aggregate scalar(s). No per-item detail, no examples, no reasons —
  returning them would leak the sealed sets into the optimization loop.

## Gold is frozen
Label the dev/heldout gold **once** (strong reference model, entity-blind, N-pass cross-checked), then
never edit it during a run — it is the fixed yardstick; if it moves, scores aren't comparable across
rounds.

## Human sign-off before freeze (the rubric is the ruler)
This rubric (the scoring weights above and the gold it scores against) must get **human sign-off
before it is frozen**. dev / heldout are sealed, so a wrong ruler can't be caught after the fact —
the scores would silently optimize toward the wrong target. The seed instruction can be bootstrapped
automatically; the **rubric cannot** — it needs a human gate.

Sign-off record: scoring weights (0.35/0.30/0.25/0.10) signed 2026-07-02; vocabulary = vendored
news-taxonomy-v3 (signed in the upstream taxonomy spec + validated empirically: 2-ticker N-pass
disagreement 7/14 → 1/14). Gold freeze still awaits the full-set review-table sign-off.
