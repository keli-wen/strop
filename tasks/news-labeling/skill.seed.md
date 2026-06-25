# News Labeling — Instruction (seed, θ₀)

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
Must be fully derivable from the summary.

## S3 — summary
A faithful, information-dense abstract of the whole article:
- Grounded ONLY in the body — no inference, no speculation, no outside knowledge.
- Length is CONTENT-DRIVEN: a short single-topic filing gets 2–4 sentences; a long multi-topic
  document (shareholder letter, strategic update) may run longer, ceiling ~1–2k tokens. NEVER pad.
- Numbers, dates, amounts, percentages preserved EXACTLY as the body states them.
- Skip SEC cover-page boilerplate; capture the principal substantive developments, not just the
  headline number. Light structure (bullets) is allowed for multi-topic documents.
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

Controlled events (pick from EXACTLY these values):
- `earnings` — reported results for a completed period. NOT the outlook in the same release (→
  `guidance`, only if new/changed). NOT unit/delivery reports where the body says financial results
  come later (→ `product`).
- `guidance` — the company's OWN forward outlook; raised/lowered/withdrawn. Analyst forecasts →
  `analyst_rating`.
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
- `shareholder_meeting` — annual/special meeting results (director elections, auditor ratification,
  say-on-pay, proposal votes), proxy contests. Routine AGM results belong HERE — not
  `strategic_update`, not `other`. Board-adopted (non-voted) governance changes → `strategic_update`.
- `strategic_update` — strategy shifts, major investment/capex/expansion, market entry/exit, HQ
  moves, board-adopted governance changes, ESG commitments. NOT results, NOT routine votes, NOT
  named cost programs. Not a fallback.
- `other` — nothing above fits (rare).

## S5 — topics (ordered list, most-central first, ≤4, prefer 1–2)
Tagging rules:
1. Tag what the article is substantively ABOUT — never the issuer's industry by itself. A hardware
   maker's bond issuance is `capital_markets`, not its product sector, unless the body actually
   discusses that business.
2. Most central first; max 4, prefer 1–2. When unsure about a marginal tag, OMIT it. An EMPTY list
   is valid: a subject-less administrative filing (e.g. routine annual-meeting results) gets
   `"topics": []` — never manufacture a tag from the issuer's industry.
3. Horizontal topics (`artificial_intelligence`, `cybersecurity`, `software`, `fintech`): tag only
   when that technology itself is substantively discussed — never because of what the company is
   known for.
4. If two values both fit the same fact, pick the more specific one — do not tag both.

Controlled topics (pick from EXACTLY these values):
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
  capacity, power/cooling; the cloud service business → `cloud_computing`).
- Macro: `macroeconomics_policy` (central banks, rates, fiscal/tax policy as subject),
  `geopolitics_trade` (tariffs, sanctions, export controls, elections, conflicts).

---
> This is the seed (θ₀). Strop sharpens this instruction from train failures, round by round —
> rule-level edits to the smallest owning section. Rules the optimizer adds must cite **text
> signals**, never specific tickers/companies/dates; the value sets above are frozen contract.
