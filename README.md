# Moore Money

A household personal finance tracker for Adam and his wife. It pulls
accounts and transactions from Akahu, stores them in Supabase Postgres,
categorises them (rules, transfer-matching, then AI), and reports on
spending, cashflow and net worth — including KiwiSaver and manually
tracked holdings.

Sign-in is allowlisted: only the emails in `ALLOWED_EMAILS` can use the
app, even with a valid Supabase session. This is a private household app,
not a multi-user product.

## Features

### Accounts & transactions

- **Accounts** synced from Akahu (ANZ, Amex and Simplicity, per
  `CLAUDE.md`) — current and available balances, connection name and logo.
- **Transactions** table, 50 per page, filterable by free-text search
  (description / merchant / amount), account, category (including
  "uncategorised"), date range and amount range; sortable by date or
  amount. Categories can be changed inline; manual assignments are never
  overwritten by automated categorisation.
- **Sync** runs automatically every day (see below) and on demand with
  **Sync now**. Syncs are idempotent — accounts and transactions are
  upserted on Akahu's own `_id`, so re-syncing never duplicates rows —
  and resume from the last successful sync's high-water mark instead of
  re-pulling everything. A daily balance snapshot is written for every
  account, including investment / KiwiSaver accounts that have no
  transaction history, which is what the net-worth trend is built on.

### Dashboard

- Money in / money out / net for the last 30 days, with change vs. the
  previous period.
- Accounts widget with per-account balance sparklines, net-cash trend
  (default 182 days), monthly cashflow (default 6 months), spend by
  category (default 30 days), and a category-trend chart (default 6
  months; starred/favourite categories in Settings are the default
  selection).

### Net worth

- Assets minus liabilities across every linked account and holding.
- Account class is derived from Akahu's account type: `LOAN` and
  `CREDITCARD` are liabilities; everything else is an asset by default.
- **Retirement is separate:** KiwiSaver accounts are shown in their own
  "Retirement" section and are *excluded* from the headline net-worth
  figure ("exc. KiwiSaver"), since that money is locked away until
  retirement.

### Reports

- **Income & Expense** — net amount per category for a chosen period
  (preset or custom date range). Transfers and Investments are excluded:
  they are money moving between your own accounts, not income or
  spending. Each row links through to the matching transactions.
- **Cashflow statement** — opening balance, cash in/out per month, total
  cash movement, other balance changes (e.g. interest, fees) and closing
  balance across bank, loan and credit-card accounts. KiwiSaver /
  managed-fund accounts are excluded, since they don't move via
  day-to-day transactions.

### Categorisation

Applied automatically after every sync, and re-runnable from the Rules
page. In order:

1. **Rules** — if a transaction's description or merchant name contains
   a rule's pattern (case-insensitive), it gets that category. Rules run
   in priority order (lower first); first match wins. Rules are the most
   specific signal, so re-running them also corrects transactions a
   previous rule / AI / transfer pass categorised differently — except
   manually categorised ones, which are never touched.
2. **Transfer-matching** — pairs of equal-and-opposite transactions on
   different accounts within 3 days (e.g. paying off a credit card) are
   assigned to the "Transfers" category, so they aren't misread as
   income or spending.
3. **AI** — whatever is still uncategorised goes to the Vercel AI
   Gateway (`google/gemini-2.5-flash-lite`), batched 150 transactions at
   a time, with prompt-training disabled. The model may answer `"none"`
   if no category fits. AI only runs when `AI_GATEWAY_API_KEY` is set.

Rules and categories are managed in the app (Rules page and Settings);
a starter set of categories and rules is seeded by migration
(`drizzle/0002_seed_categories_and_rules.sql` — e.g. Groceries,
Dining & Takeaway, Transport & Fuel, Utilities, Income, Transfers).
Deleting a category also deletes rules that use it and uncategorises
any transactions assigned to it.

### Manual holdings

Holdings with no Akahu source are entered by hand on the Net Worth
page (add / edit / delete) and counted in total assets:

- **Stocks** — enter a symbol and quantity; priced via Finnhub
  (`FINNHUB_API_KEY`).
- **Crypto** — enter a symbol and quantity; priced via CoinGecko. Only
  `BTC` and `ETH` are mapped in `lib/holdings/prices.ts` today.
- **Property** — enter an address and a value by hand; there is no
  market price for these.

Stock/crypto prices are in USD and converted to NZD using a USD→NZD
rate from Frankfurter. Prices are cached for 15 minutes
(`holding_price_snapshots`). Holdings are shown in NZD with the USD
value in brackets.

### MCP server

An MCP server lets an AI client query (and, for rules/transactions,
update) the household's data. Connect using `/api/mcp` as the server
URL. Tools:

- `list_accounts`, `list_categories`, `list_rules`
- `list_transactions` — filter by account, category (or
  `"uncategorised"`), date range, amount range, or free-text search;
  default limit 50, max 200
- `categorize_transaction`, `create_rule`, `update_rule`, `delete_rule`

Authentication is either a **personal access token** (issued/revoked in
Settings; only the SHA-256 hash is stored, never the raw token) or
**OAuth 2.0** (PKCE, public clients only, dynamic client registration —
e.g. adding this as a Claude.ai custom connector; authorised apps are
listed in Settings under "Connected apps"). In both cases the email is
rechecked against `ALLOWED_EMAILS` on every use, so removing someone
from the allowlist revokes their access too.

## Tech stack

- **Next.js 16** (App Router), **React 19**, **TypeScript**
- **Tailwind CSS 4** + **HeroUI v3** (always via the wrappers in
  `components/ui/hero/` — see `CLAUDE.md`)
- **Supabase**: Postgres + Auth (magic-link email sign-in and Google
  OAuth)
- **Drizzle ORM** — schema in `lib/db/schema.ts`, 16 migrations in
  `drizzle/` (0000–0015), including seeded categories/rules and a
  balance-snapshot backfill
- **Akahu** as the bank-data source
- **Vercel AI Gateway** (`google/gemini-2.5-flash-lite`) for AI
  categorisation
- **Recharts** for charts; **Motion** for animation
- **Finnhub** (stocks), **CoinGecko** (crypto) and **Frankfurter**
  (USD→NZD) for holding prices
- Deployed on **Vercel**, with a daily Vercel Cron sync

## Project structure

- `app/(app)/` — authenticated app shell (sidebar / mobile nav) and
  pages: `dashboard`, `net-worth`, `transactions`, `rules`, `reports`,
  `settings`
- `app/(auth)/login/` — magic-link (and Google OAuth) sign-in
- `app/auth/callback/` — exchanges the auth code for a session and
  enforces `ALLOWED_EMAILS`
- `app/(auth)/oauth/` + `app/api/oauth/` — MCP OAuth consent and token
  endpoints
- `app/api/cron/sync/` — daily sync, guarded by `CRON_SECRET`
- `app/api/sync/` — manual "Sync now", guarded by an authenticated +
  allowlisted user
- `app/api/recategorize-transfers/` — transfer-matching pass
- `app/api/[transport]/` — MCP server (`/api/mcp`)
- `lib/akahu/` — Akahu API client + sync/upsert logic
- `lib/db/` — Drizzle schema and client (`accounts`,
  `account_balance_snapshots`, `transactions`, `categories`, `rules`,
  `sync_runs`, `holdings`, `holding_price_snapshots`, plus MCP token /
  OAuth tables)
- `lib/categorization/` — rules, transfer-matching and AI categorisation
- `lib/holdings/prices.ts` — Finnhub / CoinGecko / Frankfurter pricing
  with a 15-minute cache
- `lib/reports/` — dashboard and statement queries
- `lib/queries/` — shared queries and mutations (also used by the MCP
  tools)
- `lib/mcp/` — MCP token and OAuth auth
- `components/` — sidebar / mobile nav, transactions table + toolbar,
  charts, holding cards, rules, plus shared primitives in
  `components/ui/` and HeroUI wrappers in `components/ui/hero/`
- `proxy.ts` — gates every page except `/login`, `/auth/callback`,
  `/.well-known` and `/oauth` behind an authenticated + allowlisted
  session
- `drizzle/` — migrations (16, including seeded categories/rules and
  the balance-snapshot backfill)

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Environment variables

> ⚠️ **`.env.example` is currently missing from the repo**, even though
> `.gitignore` explicitly allows it (`!.env.example`) and several code
> paths say "See .env.example." Until it is restored, create
> `.env.local` by hand with the variables below. Never commit real
> values.

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role key |
| `DATABASE_URL` | Pooled ("Transaction" mode) Postgres connection string — used by the app at runtime |
| `DIRECT_URL` | Direct Postgres connection string — used by migrations |
| `AKAHU_APP_TOKEN` | Akahu personal-app token (from my.akahu.nz → Developers) |
| `AKAHU_USER_TOKEN` | Akahu user token for the household profile |
| `ALLOWED_EMAILS` | Comma-separated emails allowed to sign in (e.g. yours + your wife's). If unset/empty, **nobody** can sign in — the check fails closed. |
| `CRON_SECRET` | Secret guarding `/api/cron/sync` (generate with `openssl rand -hex 32`) |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway key — only needed for AI categorisation; without it, rules + transfer-matching still run and the rest stays uncategorised |
| `FINNHUB_API_KEY` | Finnhub key — only needed to price stock holdings |

**Akahu** — you already have a personal app at
[my.akahu.nz](https://my.akahu.nz) connected to the household's
accounts. Grab `AKAHU_APP_TOKEN` and `AKAHU_USER_TOKEN` from the
Developers page.

**Supabase**

- Create a project (or use an existing one).
- **Settings → API**: copy the project URL and anon key into
  `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and
  the service-role key into `SUPABASE_SERVICE_ROLE_KEY`.
- **Settings → Database**: copy the pooled ("Transaction" mode)
  connection string into `DATABASE_URL`, and the direct connection
  string into `DIRECT_URL`.
- **Authentication → URL Configuration**: add your deployed URL (and
  `http://localhost:3000` for local dev) to the redirect allow list,
  since sign-in uses a magic-link redirect to `/auth/callback`. Google
  sign-in also needs Google enabled as a provider in Supabase Auth.

### 3. Run the migrations

```bash
npm run db:generate   # only needed after changing lib/db/schema.ts
npm run db:migrate    # applies migrations, including the seeded categories/rules
```

Migrations run against `DIRECT_URL` (see `drizzle.config.ts`); the app
itself uses the pooled `DATABASE_URL` at runtime. There is no separate
seed command — seeding happens via the migrations.

### 4. Start the app

```bash
npm run dev
```

Sign in at `/login` with an allowlisted email (magic link, or
"Continue with Google"), then use **Sync now** to pull your Akahu
accounts and transactions. `/` redirects to `/dashboard`.

Other commands: `npm run build`, `npm start`, `npm run lint`,
`npm run db:studio`.

## Deploying to Vercel

1. Push this repo and import it into Vercel.
2. Add every variable from the table above to the Vercel project's
   Environment Variables (Production + Preview as needed). Never commit
   real values.
3. `vercel.json` already schedules `/api/cron/sync` daily
   (`0 16 * * *`); Vercel calls it with
   `Authorization: Bearer $CRON_SECRET` automatically once `CRON_SECRET`
   is set as an env var. The route returns 401 without a matching
   secret.
4. Add the deployed domain to Supabase's Auth redirect allow list (see
   Setup above).

## Notes

- **Allowlisted sign-in only.** Every page (except `/login`,
  `/auth/callback`, `/.well-known` and `/oauth`) requires an
  authenticated session whose email is in `ALLOWED_EMAILS`, enforced in
  `proxy.ts` and re-checked in API routes and MCP auth. There is no
  sign-up path for anyone else.
- **No tests.** Stated explicitly in `CLAUDE.md`: "No tests, no
  Storybook… Don't assume a test command works." Verify behaviour by
  reading the code and, for anything UI-visible, clicking through it in
  a browser preview.
- **Known follow-ups (from `CLAUDE.md`):** `app/(app)/settings/page.tsx`
  and `components/categories-table.tsx` still use raw `<table>` markup
  instead of the shared `components/ui/table.tsx` / `PageHeader` /
  `EmptyState` primitives; the report statement pages render tabular
  data as flex divs, not semantic tables; `tailwind-merge` is currently
  duplicated (root `^3.6.0` vs a HeroUI-nested `3.4.0` transitive).
  HeroUI dot-notation on compound components throws at runtime from
  server components, and `next build` won't catch it for dynamic
  routes — live-verify dynamic routes in the browser after touching
  them.
- **Dark mode** is supported via a theme toggle (light/dark persisted
  in a `theme` cookie, applied server-side to avoid a flash).
- Akahu personal apps have no webhooks and only refresh daily, so a
  cron pull is the sync model; the manual Akahu refresh triggered
  during a sync is best-effort (a 429 just means the last refresh is
  still recent).
