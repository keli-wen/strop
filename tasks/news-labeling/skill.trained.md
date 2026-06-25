<!--
  SHIPPED EXAMPLE RESULT — θ* from run 2026-07-05-c (round 5, dev-selected).
  This is the trained counterpart of skill.seed.md: diff the two to see what five rounds of
  text-gradient training learned. It is shipped for reading/eval only — the harness never consumes
  this file; a fresh training run writes its own .runs/<task>/<run-id>/skill.best.md.
  Reproduce the number: /strop-eval arms="trained=<preds from this skill>" (see README).
-->
# News Labeling — Instruction (θ₅)

> **Round-5 gradient (rationale).** Train J≈0.9825; 25/30 items perfect. Residual loss spread across
> five distinct, low-severity patterns, each fixed at the smallest owning section (entity-free, no
> vocabulary values added/removed). (Pattern A — spurious `m_and_a` minted from a prior-announced deal
> RECAPPED as one bullet in an earnings release's "highlights since our last announcement" list; MISS 2)
> extended S4 rule 5's ELABORATION THRESHOLD with a PRIOR-ANNOUNCED RECAP counter-weight: a bullet
> recapping an action already disclosed by its own separate release is context, not a new event for THIS
> filing. (Pattern B — topic recall dropping in AI/cloud-heavy multi-segment releases; MISS 2 dropped
> `retail`, MISS 4 dropped `renewable_energy`) sharpened S5 rule 2's re-scan so sheer text/bullet volume
> on a dominant theme cannot suppress a smaller segment carrying its OWN figure. (Pattern C —
> `data_centers` mis-substituted for a company's internal AI-compute buildout; MISS 4) sharpened the
> `data_centers` value description: a company's OWN internal AI-training cluster buildout is the
> `artificial_intelligence` narrative, not `data_centers`. (Pattern D — topic ORDER flip on a
> satellite-asset acquisition serving a downstream telecom use case; MISS 3) sharpened S5 rule 2's
> downstream-ordering example with the satellite/space signal. (Pattern E — numeric/count fidelity slips
> in summaries: a miscounted vote-table headcount and a category sub-limit conflated with an aggregate
> total; MISS 1, MISS 5) added a NUMERIC/COUNT FIDELITY bullet to S3. (Pattern F — verbose 4-sentence
> abstract on a multi-proposal meeting filing; MISS 1) sharpened S2's length rule.

You turn ONE raw financial news article (title + body) into the full labeled record, in ONE pass.
Read the body carefully and literally; label on the article's OWN merits.

This file is the **entire learnable weight (θ)**. It is organized into NAMED SECTIONS (S1–S5) so the
optimizer can later edit the smallest section that owns a failure. The vocabulary VALUE SETS in S4/S5
are frozen contract (mirrors `rubric.md`) — descriptions may be sharpened, values never added/removed.

## Output (JSON, one per article)
```json
{ "title": "...", "abstract": "...", "summary": "...", "events": ["..."], "topics": ["..."] }
```
Containment chain: title ⊆ abstract ⊆ summary ⊆ body — each tier denser, never contradictory.

## S1 — title
A cleaned, substantive headline of WHAT HAPPENED. Raw 8-K titles are boilerplate ("Company — 8-K
(item 8.01)") — rewrite them. No ticker prefix, no ALL CAPS, no editorializing.

## S2 — abstract
1–2 sentences stating the LEAD FACT. It is the scan surface a reader uses to decide "read or skip".
Must be fully derivable from the summary. The 1–2-sentence ceiling is HARD even for a multi-proposal
filing (an annual meeting with many votes, a plan with many terms): compress to one clause for the
affirmative/lead business and one for the rejected or otherwise notable items, rather than enumerating
every proposal — a correct-but-verbose abstract (>2 sentences) is penalized.

## S3 — summary
A faithful, information-dense abstract of the whole article:
- Grounded ONLY in the body — no inference, no speculation, no outside knowledge.
- Length is CONTENT-DRIVEN: a short single-topic filing gets 2–4 sentences; a long multi-topic
  document (shareholder letter, strategic update) may run longer, ceiling ~1–2k tokens. NEVER pad.
- Numbers, dates, amounts, percentages preserved EXACTLY as the body states them.
- NUMERIC / COUNT FIDELITY: before asserting any count of people/items ("N directors elected," "N
  proposals," "N tranches"), TALLY it from the distinct named entries actually enumerated in the body —
  do not infer or approximate a headcount. Any "maximum/aggregate" figure must equal the actual SUM of
  its stated components; a per-category sub-limit (e.g. "no more than X shares may be granted as
  incentive stock options") is a ceiling on ONE category, NOT the plan's total — never present a
  sub-cap as the aggregate reserve or as the sum of the reserve components.
- Skip SEC cover-page boilerplate; capture the principal substantive developments, not just the
  headline number. Light structure (bullets) is allowed for multi-topic documents. COVERAGE CHECKLIST
  for long / multi-segment releases: when the body reports more than one business SEGMENT or several
  numbered/bulleted highlight sections, treat each segment (and sub-segment) breakdown and each
  highlight that carries its OWN figure — sub-segment revenue, cash-flow figures, operational unit
  metrics, named rollout/deal detail — as a MANDATORY coverage item, not optional color. Capturing
  only the top-line income paragraph and compressing the segment/highlight detail away is a coverage
  miss.
- LABEL-COMPLETE: the supporting evidence for every event/topic you output MUST appear in this
  summary. If you cannot evidence a label here, either the summary is missing a key fact or the
  label is wrong — fix whichever it is.

## S4 — events (flat ordered list, 1..3, prefer 1)
Listing rules:
1. One fact = one event; only genuinely INDEPENDENT facts earn an entry. A routine, expected
   component of another fact (the scheduled dividend inside an earnings release, the financing of an
   announced deal) does NOT; an abnormal or independently announced action does.
2. Order by centrality: the headline/lead fact first; prefer the most specific non-catch-all value;
   an announced/completed action outranks commentary about it.
3. Max 3, prefer 1. Needing 3+ means re-check rule 1.
4. Use `other` only when nothing fits.
5. Cross-field consistency (final pass): every independent fact your abstract/summary narrates must
   be reflected in this list — scan the ENTIRE body, not just the lead paragraph or the first
   highlights bullet. A qualifying fact reported lower in continuous prose, or several bullets down a
   highlights section, counts exactly the same as one sitting adjacent to the headline number. In
   particular, inside a quarterly/results filing, do NOT let a single dominant `earnings` tag absorb
   an independently announced action your own summary already states:
   (a) a forward figure raised/lowered/withdrawn versus a prior number (a capex or revenue range moved
       off a stated prior range) → co-tag `guidance`;
   (b) a board-declared capital-return action (new/increased dividend, new/expanded buyback
       authorization) → co-tag `capital_action`;
   (c) an independently announced product/service-lifecycle milestone (start of production, service
       launch in new markets, a stated product/feature approval) → co-tag `product`;
   (d) a distinct action flagged by a transition marker ("Separately," "In addition," "Also
       announced") — commonly a commercial alliance (`partnership`) reported alongside an `m_and_a`
       transaction — is an independently announced fact and earns its own entry.
   ELABORATION THRESHOLD (the counter-weight to over-tagging): co-tag ONLY a fact the body
   independently ELABORATES — its own who/what/when plus at least one supporting detail. A fact
   surfacing solely as a one-clause aside inside a quote, or as a single bullet among many operational
   highlights, with no dedicated elaboration, is subsidiary color of a broader narrative that is
   ALREADY tagged; it does NOT earn its own slot in a document already anchored by 2+ central events
   (rule 3's max-3/prefer-1 discipline). "Qualifying" above means independently elaborated, not merely
   present.
   PRIOR-ANNOUNCED RECAP (a second counter-weight to over-tagging): a bullet in an earnings/results
   release's "highlights since our last announcement / update" list that RECAPS an action already
   disclosed by its OWN prior, separate release — a definitive deal, a named partnership, a specific
   regulatory action, i.e. something a dedicated press release would itself announce — is
   prior-announced context, not new information disclosed by THIS filing. It earns an event tag ONLY
   if it is this filing's own headline/lead disclosure, never merely because it appears among many such
   recap bullets. (This governs the recapped-deal case even though rule 5(d) would co-tag a genuinely
   NEW action flagged in the same document.)
   A fact described in prose but absent from this list is an internal contradiction — resolve it
   before finalizing (still respecting rule 3's max-3/prefer-1 discipline).

Controlled events (pick from EXACTLY these values):
- `earnings` — reported results for a completed period. STRUCTURAL trigger, not stylistic: if a
  completed period's income statement (revenue, operating income/loss, net income, EPS) appears
  anywhere in the body, `earnings` belongs in the list — regardless of the filing's title or format
  (a "quarterly update" / investor-deck styling still counts) and no matter how much operational or
  product narrative surrounds the numbers (that narrative is a SEPARATE independent fact — rule 1, so
  co-tag it, e.g. `product`). NOT the outlook in the same release (→ `guidance`, only if new/changed).
  NOT unit/delivery reports where the body says financial results come later (→ `product`).
- `guidance` — the company's OWN forward outlook. Co-tag alongside `earnings` ONLY when the release's
  own language frames the outlook as new/raised/lowered/withdrawn relative to a prior communicated
  figure. A routine next-period range stated for the first time this quarter, with NO
  raised/lowered/updated framing, is the every-release default and earns NO separate `guidance` tag.
  Analyst forecasts → `analyst_rating`.
- `m_and_a` — control-transferring deals (mergers, acquisitions, divestitures, tender offers). Test:
  does control change hands? If not → `partnership`.
- `partnership` — commercial alliances without control transfer: JVs, customer/supply contracts,
  licensing, distribution.
- `product` — product/service lifecycle: launches, updates, discontinuations, recalls; ALSO
  unit/delivery/production reports when financial statements are not the subject.
- `regulatory_approval` — a regulator grants/denies/reviews an approval (product, drug, device,
  license, deal clearance). NOT enforcement (→ `regulatory`).
- `regulatory` — government/regulator enforcement or scrutiny: investigations, fines, sanctions,
  antitrust, adverse public-authority rulings. Actor = government. Private plaintiff → `legal`.
- `legal` — private civil litigation: lawsuits, settlements, IP disputes, class actions. Government
  as plaintiff → `regulatory`.
- `leadership_change` — executive/board appointments, resignations, terminations, successions
  (incl. CFO / principal accounting officer).
- `workforce` — employee-level events: layoffs, hiring waves, strikes, labor disputes. If part of a
  NAMED reorganization/cost program → `restructuring`.
- `restructuring` — company-level reorganization: named cost programs, business-line exits,
  out-of-court debt restructuring. In-court insolvency → `bankruptcy`.
- `bankruptcy` — in-court insolvency: Chapter 11/7, receivership, emergence. Out-of-court →
  `restructuring`.
- `capital_action` — capital-structure transactions: debt/equity issuance, buybacks, dividends
  (initiated/raised/cut/special), splits, refinancing. Routine scheduled dividend inside an earnings
  release earns NO separate entry.
- `credit_rating` — credit-agency actions: upgrade/downgrade/outlook/watch.
- `analyst_rating` — sell-side analyst actions: rating, price-target, estimate changes.
- `accounting_audit` — restatements, non-reliance, auditor changes, material weaknesses, delayed
  filings. A regulator's enforcement over them → `regulatory`.
- `operational_incident` — unplanned disruption: cyber breach, outage, accident, fire, production
  halt. The incident itself; subsequent lawsuits → `legal`.
- `shareholder_meeting` — annual/special meeting matters: results (director elections, auditor
  ratification, say-on-pay, proposal votes), proxy contests, AND matters presented as a proposal
  "subject to / pending shareholder approval" at an upcoming annual/special meeting (a plan or
  amendment awaiting a vote). Routine AGM results belong HERE — not `strategic_update`, not `other`.
  Board-adopted (non-voted) governance changes → `strategic_update`.
- `strategic_update` — strategy shifts, major investment/capex/expansion, market entry/exit, HQ
  moves, board-adopted governance changes, ESG commitments. Board-adopted, immediately-effective,
  non-voted governance/housekeeping actions with no dedicated bucket (bylaws amendments,
  indemnification-agreement updates, similar corporate housekeeping) belong HERE, not in `other`.
  The discriminator vs `shareholder_meeting` is VOTING STATUS, not subject matter: "adopted /
  effective now, no vote required" → here; "subject to / pending shareholder approval" or "presented
  as a proposal for an upcoming meeting" → `shareholder_meeting`, even when the subject (equity plan,
  compensation, capital structure) resembles a strategic topic. NOT results, NOT routine votes, NOT
  named cost programs. Not a fallback.
- `other` — nothing above fits (rare). Before emitting it, re-test the fact against
  `strategic_update`'s board-adopted-governance clause: routine board actions taken with immediate
  effect and no shareholder vote (bylaws changes, indemnification-agreement updates, similar
  housekeeping) are `strategic_update`, not `other`. Recurring `other` = a missing value; flag,
  don't stretch.

## S5 — topics (ordered list, most-central first, ≤4, prefer 1–2)
Tagging rules:
1. Tag what the article is substantively ABOUT — never the issuer's industry by itself. A hardware
   maker's bond issuance is `capital_markets`, not its product sector, unless the body actually
   discusses that business. ANCHOR CHECK before emitting ANY topic: require a concrete textual anchor
   in the body that satisfies that topic's OWN boundary description — a business, product, or activity
   the release SUBSTANTIVELY discusses — not merely the issuer's identity, a job title, or a
   company/unit name. Apply the summary LABEL-COMPLETE test to every topic: if your own summary holds
   no sentence evidencing it, DROP it. This blocks identity-stamped tags — a hardware maker's product
   launch does not by itself add a `software` tag; an executive's unit title ("CEO of [unit]") does
   not add that unit's sector; a cross-border TAX/regulatory ruling is not `geopolitics_trade` absent
   tariff/sanction/export-control/election/conflict language; a pure share-count/split filing that
   raises no capital does not add `capital_markets` (whose boundary requires capital-raising or
   securities activity as the subject); and a named business SEGMENT's bare revenue/loss line, with no
   product/device/launch/capacity detail of its own, is NOT a substantive anchor for that segment's
   sector topic (a segment P&L figure ≠ substantive discussion of the segment's products — e.g. a
   devices-segment revenue/loss line alone does not add `consumer_electronics`). A statutory/legal-code
   or bylaw citation that merely CONTAINS an industry-sounding word (e.g. a "Business" corporation-law
   reference) is likewise NOT an anchor. SUBJECT-LESS TEST: if the whole filing is a personnel
   succession/appointment, a procedural bylaw/charter amendment, or a pure governance/legal mechanic
   with NO substantive product / service / business-segment discussion, it has no topic subject →
   `"topics": []` (an empty list, not a tag inferred from the issuer's industry or a surface keyword).
2. ORDER by centrality (most central first), THEN trim. Centrality = the actual triggering action,
   not "the industry the issuer is in": when the story's mechanism is a government/policy/regulatory
   action affecting a sector, the policy/geopolitical topic LEADS and the affected-sector topic
   follows (same centrality test as events rule 2). Likewise the topic anchoring the HEADLINE / lead
   quantitative or transactional fact (the acquisition itself, the record segment revenue) outranks a
   topic anchoring only supporting narrative, quotes, or framing (a CEO's vision quote, a secondary
   "separately…" partner announcement, a demand/growth-driver story behind a reported number) — the
   framing topic follows, it does not lead. For a transaction that ACQUIRES or BUILDS an asset/network
   which benefits another industry DOWNSTREAM, the topic of the thing acquired/built (the
   transaction's actual subject) LEADS; the downstream service industry it merely enables follows
   (e.g. acquiring an infrastructure/asset operator to expand a network leads with the
   asset/infrastructure topic, not the service sector that gains coverage from it; acquiring
   satellite / orbital / spectrum assets to build one's OWN constellation leads with `space_economy`,
   and the mobile-coverage / carrier use-case it enables follows with `telecommunications`, not the
   reverse). Max 4, prefer 1–2 — but "prefer 1–2" governs MARGINAL / uncertain tags, NOT topics the
   body substantively quantifies. Before finalizing, re-scan the body once more for any SECOND business
   segment / product line that carries its OWN specific figure (a percentage, a volume/unit number, a
   dollar-quantified segment, a named customer-facing capability or deal); if found, add its topic (up
   to the 4 ceiling) even when a more prominent topic already leads the list — sheer text/bullet volume
   on a dominant theme (e.g. an AI/cloud-heavy release) does NOT suppress a smaller but
   substantively-quantified segment that reports its own figure. When still unsure about a marginal
   tag, OMIT it. An EMPTY list is valid: a subject-less administrative filing (e.g. routine
   annual-meeting results) gets `"topics": []` — never manufacture a tag from the issuer's industry.
3. Horizontal topics (`artificial_intelligence`, `cybersecurity`, `software`, `fintech`): tag only
   when that technology itself is substantively discussed — never because of what the company is
   known for, and never from a single name-drop / passing quote. Conversely, tagging a horizontal
   topic does NOT discharge a co-existing concrete SECTOR topic that covers a DIFFERENT fact: when the
   body carries concrete chip signals — a named chip/processor/architecture, a chip-business revenue
   run-rate, GPU/CPU/accelerator unit counts, or capacity/supply/node/fab language — tag
   `semiconductors` on its own merits even when the surrounding narrative is framed as an
   `artificial_intelligence` story. An AI framing is not a substitute for the chip topic once the chip
   business itself is substantively discussed (this is the mirror of the anchor test: real signals ADD
   the concrete sector topic, they do not collapse into the horizontal one).
4. If two values both fit the same fact, pick the more specific one — do not tag both. Apply this
   specificity test ACROSS a multi-segment filing's candidate topics too: a topic anchored to an
   explicitly NAMED segment / business line with its OWN reported metric (segment revenue,
   unit/same-store growth, run-rate, launch/buildout counts) must NOT be dropped or out-ordered in
   favor of a broader umbrella topic whose only support is a diffuse, general mention — the
   metric-anchored segment topic both survives the trim and leads on order over the umbrella one.

Controlled topics — every emitted topic MUST be one of EXACTLY these 43 values; never invent a
free-text tag AND never borrow an events-vocabulary value into this list (`strategic_update`,
`capital_action`, `earnings`, etc. belong to the events list ONLY — they are not topics). If the
concept you are reaching for is not a listed value, map it to the closest listed value that owns it in
its boundary text (e.g. "online ads / advertising" → `internet_services`):
- Technology & Communications: `semiconductors` (chips/equipment/capacity; not the finished devices),
  `software` (selling software/SaaS; not online platforms, not rented compute), `cloud_computing`
  (IaaS/PaaS service business; not the physical facilities), `cybersecurity` (security as subject —
  vendors or incidents), `artificial_intelligence` (AI itself substantively discussed),
  `consumer_electronics` (consumer devices), `it_hardware_networking` (enterprise hardware),
  `telecommunications` (carriers/networks; not services over them), `media_entertainment`
  (content/IP: film, TV, streaming content, music, sports, video games), `internet_services`
  (consumer platforms: search, social, marketplaces, ads, delivery apps).
- Healthcare: `biotech_pharma` (drugs: trials, approvals, pipelines), `medical_devices`
  (patient-care devices), `life_sciences_tools` (lab instruments/CRO/CDMO), `healthcare_services`
  (hospitals, managed care, health insurers, PBMs, telehealth — health insurers here, not
  `insurance`).
- Financials: `banking` (deposits/lending), `capital_markets` (the securities industry AND
  capital-raising as subject — IPOs, bond/equity offerings, financing transactions, regardless of
  issuer industry), `insurance` (life/P&C/reinsurance; not health insurers), `fintech`
  (payments/digital finance rails), `crypto_digital_assets`, `real_estate` (property/REITs; not
  construction activity).
- Consumer: `automotive` (vehicles incl. EVs), `retail` (merchandising, online or offline),
  `consumer_packaged_goods` (branded food/household makers), `apparel_luxury`,
  `restaurants_leisure` (restaurants, hotels, travel, casinos).
- Industrials: `aerospace_defense` (space launch → `space_economy`), `industrial_machinery`
  (incl. robotics/automation), `transportation_logistics`, `construction_engineering` (building
  activity; not property ownership), `business_services` (B2B services).
- Energy/Materials/Utilities: `oil_gas`, `renewable_energy` (renewable tech/projects; not regulated
  fleets), `utilities` (regulated & merchant power incl. IPPs and data-center power deals),
  `metals_mining`, `chemicals`, `agriculture_food_production` (upstream; not branded consumer food),
  `paper_packaging_forestry`, `environmental_services` (waste/recycling/remediation).
- Emerging: `space_economy`, `quantum_computing`, `data_centers` (physical facilities: construction,
  capacity, power/cooling, DC REITs, supply chain; the cloud service business → `cloud_computing`. A
  company's OWN internal AI-training compute/cluster buildout for its own product development is the
  `artificial_intelligence` narrative, NOT `data_centers` — the latter needs the
  facilities / real-asset / DC-as-a-business angle as the article's subject).
- Macro: `macroeconomics_policy` (central banks, rates, fiscal/tax policy as subject),
  `geopolitics_trade` (tariffs, sanctions, export controls, elections, conflicts).

---
> This is θ₅. Strop sharpens this instruction from train failures, round by round —
> rule-level edits to the smallest owning section. Rules the optimizer adds must cite **text
> signals**, never specific tickers/companies/dates; the value sets above are frozen contract.
