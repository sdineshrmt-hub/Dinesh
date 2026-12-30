# RankMeTop LinkOps

Multi-client backlink tracking and management app for SEO agencies: publisher database, competitor gap analysis, outreach campaigns, master placement tracker, automated link verification, payments/invoices, reports, team roles and an AI analyst.

## Run locally

Requires Node 20+ (built and tested on Node 26).

```bash
cd app
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # type-check + production build into ../site
npm run preview    # serve the production build on http://127.0.0.1:4173
```

## Sign in

- **Email:** `s.dineshrmt@gmail.com`
- **Password:** `Rankmetop@123`

Change the workspace password from the avatar menu in the top bar (or Team & settings → Change password). Team members added under Team & settings sign in with their own email and the same shared workspace password.

> Security note: this edition is a local-first web app. Workspace data lives in this browser (`localStorage` key `rankmetop_ops_v2`) and the sign-in gate runs client-side. It is suitable for a private workspace or evaluation, not as a server-side security boundary. The production path (Supabase Auth + Postgres RLS + scheduled Edge Function verification) is documented in `docs/ARCHITECTURE.md` and `docs/DATABASE_SCHEMA.sql`.

## AI assistant

Open **Ask AI** from the top bar or sidebar. It works with no setup in **local analysis mode** (answers built from your workspace data). To use a hosted model, open the AI panel settings, paste an OpenRouter API key and pick a model (default `openai/gpt-4o-mini`). The key is stored only in this browser (`rankmetop_ai_v1`) and is never bundled or included in backups. Any key shared in chat should be rotated.

## Data & backups

- All records are saved automatically to this browser after each change.
- Export per-module CSV/Excel files from each module's Export menu.
- Full workspace backup: **Team & settings → Workspace & backup → Export backup (.json)**. Backups exclude the workspace password hash and the OpenRouter key.
- **Reset demo** restores the seeded demo workspace; **Clear workspace** erases records but keeps team members (Owner only).

## Modules

| Module | What it does |
| --- | --- |
| Dashboard | KPIs, targets vs acquired links, budget, pipeline, attention list, charts |
| Clients | Client accounts, monthly link targets and budgets, owner, status, notes |
| Competitor gap | Competitors and imported backlinks per client, true-gap analysis, add to publisher DB |
| Reports | Client scorecard, monthly trends, publisher/campaign performance, verification health, Excel workbook export, print/PDF |
| Publishers | Central publisher database with globally unique domains, contacts, offers, metrics with source |
| Contacts | Directory of every contact across publishers, with preferred-contact rules per publisher |
| Campaigns | Outreach campaigns, budgets, targets and progress |
| Outreach | Threads with follow-up dates, statuses, reply/negotiation tracking |
| Placements | Master tracker with independent outreach, placement, payment and verification statuses, bulk edit, history |
| Monitoring | Scheduled verification, run due checks, manual checks, history; only confirmed missing links become Lost |
| Payments | Invoices and payments linked to placements, derived overdue status, payment roll-up to placements |
| Team & settings | Members, roles and permission matrix, activity log, backup/restore, workspace tools |

### Data integrity rules

- DR, DA and traffic are **never estimated**. They stay null and show as **Not measured** until recorded with a metrics source and timestamp.
- Blocked, failed, timed-out or CORS-limited checks are **inconclusive** and never mark a link lost. Only a confirmed missing link (HTTP 404/410 or link absent from a fetched page) changes a live placement to Lost.
- Invoice overdue status is always derived from due date, amount paid and today's date.
- Saved views, sorting, filtering, bulk actions, CSV and Excel import/export, and activity logging are available across modules.

## Project layout

```
app/                  React + TypeScript + Vite source
  src/pages/          One component per module
  src/components/     Shared UI, shell pieces, AI drawer, command palette
  src/lib/            Types, seed data, analytics, auth, monitoring engine, import/export, AI
  src/store/          AppStore (persistence, RBAC, logging) and ThemeContext
site/                 Production build (deploy this folder's contents)
docs/                 Architecture, module map, phased plan, Postgres schema
link-tracker (2).html Legacy single-file tracker (kept untouched)
```

## Deploying to GitHub Pages

The build in `site/` uses relative asset paths, hash routing, a `.nojekyll` marker and self-hosted fonts, so its **contents** can be pushed straight to the root of `sdineshrmt-hub/Dinesh` (`main` branch). Enable Pages with source **Deploy from a branch → main → / (root)**. The site is then served at `https://sdineshrmt-hub.github.io/Dinesh/`.

## Legacy app

The original single-file tracker (`link-tracker (2).html`) and its `localStorage` key `lt` are untouched and never read or migrated by this app.
