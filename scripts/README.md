# Scripts

## jev-bakeoff.mjs — Jev shadow-mode bake-off

Measures how well Jev (TypeSafe's decision model) would categorise
transactions, against your manually-categorised transactions as ground
truth, **without changing anything**: DB access is SELECT-only, no
categorisation is written back, and the live rules/AI pipeline is untouched.

### Run it

From the repo root, with `.env.local` containing `DATABASE_URL` and
`AI_GATEWAY_API_KEY` (both already used by the app):

```sh
node scripts/jev-bakeoff.mjs --self-test   # scrubbing/metrics checks, synthetic data only
node scripts/jev-bakeoff.mjs --dry-run     # sample + show one scrubbed state, send nothing
node scripts/jev-bakeoff.mjs               # full run, ~400 transactions
node scripts/jev-bakeoff.mjs --limit=500   # bigger sample
```

(or `npm run jev:bakeoff -- --dry-run` etc.)

Results print to the terminal and are written to
`jev-bakeoff-results.{json,md}` in the repo root (gitignored — they contain
category-level detail about household spending, so keep them local).

### What it does

1. Samples ~400 transactions with `category_source = 'manual'`, stratified
   roughly evenly across categories so Groceries doesn't drown the rest.
2. **Scrubs before sending**: no transaction ids, account ids, dates or
   names; the amount becomes a sign + size bucket ("money out, $50-$100");
   digit strings of 4+ digits (account/card/reference numbers, including
   space/dash-separated forms), emails and URLs are stripped from the
   description and merchant name. `--dry-run` shows an example of exactly
   what would be sent.
3. Sends one Jev request per transaction via the Vercel AI Gateway
   TypeSafe-compatible endpoint (`ai-gateway.vercel.sh/typesafe/v1/systemone`,
   existing `AI_GATEWAY_API_KEY`, no new vendor account): a **choice**
   question over your actual category list plus a companion **noul**
   ("does any category genuinely fit?"), since choice always picks
   something even when nothing fits.
4. Reports top-1 accuracy vs your labels, coverage/precision if
   auto-applying at 0.7/0.8/0.9 probability thresholds (top choice
   probability and noul both above threshold), calibration, per-category
   accuracy, top confusions, latency, and estimated cost.

### Cost and model

Model defaults to the pinned `typesafe-ai/jev-1.16.0` (LTS) so thresholds
tuned here stay meaningful; override with `JEV_MODEL`. Pricing is
US$0.042/M input tokens with output free (jev-1.16.0 half price through
31 Dec 2026), so a 400-transaction run costs roughly **US$0.01**.
`JEV_PRICE_PER_MTOK` overrides the price used in the estimate, and
`JEV_ENDPOINT` the endpoint.

### Reading the results

The number that decides whether Jev is worth wiring in is precision at a
useful coverage: e.g. "at 0.9, 60% of transactions auto-apply at 97%
precision" means the rest stay uncategorised for review instead of being
silently guessed at, which is the current Gemini fallback's weakness.
Calibration tells you whether a 0.9 probability actually means ~90% right.

A head-to-head against the current Gemini path is deliberately not built
here — it needs its own harness (batching, rate limits) and only matters if
Jev's numbers look promising.
