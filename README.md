# Duroflex Group Creative AI Studio

The Studio makes marketing designs for **Duroflex** and **Sleepyhead** from a written brief: social posts, stories, carousels, display banners, Amazon A+ pages, product-page images, print and more.

For each design it:
1. **Plans** the design with an OpenAI reasoning model.
2. **Draws** it with an image model.
3. **Checks** the picture against the brief, the brand rules and the real product photos.
4. **Fixes** a clear mistake once.

Each brand keeps its own documents, research, products, creative direction and preferences, and nothing is shared between them.

## Start here

- **Rules for anyone changing the code (people and coding agents): `AGENTS.md`.**
  - Read the "Read first" summary at the top.
  - The dated sections below it explain each decision, with its tests and notes.
  - Codex and other agents read `AGENTS.md` by themselves.
  - The file is long (about 140 KB). Some Codex versions read only the first 32 KB, so raise the limit in `~/.codex/config.toml` to be safe:

    ```toml
    project_doc_max_bytes = 200000
    ```
- **Change notes:** `docs/` has one dated note per change, for example `docs/creative-direction-20261125.md` or `docs/speed-20261121.md`.
- **Where things stand:** see [Current status](#current-status-3-dec-2026).

## Where it runs

| | Where | Notes |
|---|---|---|
| **Live Studio** | Google Cloud Run (asia-south1), with sign-in | Used by the team. It's deployed outside this repository, so it changes only when someone redeploys. |
| **Local Studio** | Neha's Mac, `http://127.0.0.1:1842` | Same code, with all the local data (projects, designs, brand libraries). |

## Run it locally

1. **Requirements:**
   - macOS.
   - Node 20.9 or newer (tested on Node 24).
   - `python3` and `pdftoppm` for importing documents.
   - Chrome for capturing web pages.
2. **Install:** `corepack enable && pnpm install`, because the lockfile is pnpm's. On Neha's Mac, `node_modules/` is already installed.
3. **Settings:** copy `.env.example` to `.env` and add `OPENAI_API_KEY`. The key stays on the server and never goes into Git.
4. **Start:** `npm start`. This starts a private MongoDB for sign-ins (port 28571, data in `work/admin-private/database`), then the Studio on port 1842.
5. **Open:**
   - Sign in at `http://127.0.0.1:1842/admin`.
   - The Studio is at `/creative-ai/studio`.
   - On a brand-new database, create the first admin at `/admin#setup=<token>`, using the token in `work/admin-private/setup-token`.

**Background service on Neha's Mac:**
- The launchd service `com.neha.creative-ai.server` (`scripts/ops/studio-supervisor.cjs`) normally keeps the Studio running. Its logs are in `work/studio-availability-20261020/logs/`.
- **Since the Mac restarted on 30 Nov 2026, macOS has refused to start the service** (`EX_CONFIG`). The most likely cause is that it lost access to the Documents folder.
- **To fix it:** System Settings → Privacy & Security → Full Disk Access → add `/usr/local/bin/node`. Until then, start the Studio with `npm start` in a terminal. It stops when that terminal closes.
- Never restart the Studio while a design is being made. It never resumes paid work by itself.

## Data that is not in Git

Two folders stay only on Neha's Mac, and coding tools working in this folder see them directly:
- `output/`: projects, designs, brand libraries, dossiers and cost records (about 58 GB).
- `work/`: the login database, logs, test evidence and the client's reference pictures (about 9.5 GB).

Some data is in Git on purpose, and some must never be:
- **In Git on purpose:** the brand-data snapshot under `output/creative-ai/` (brand settings, products, research, creative direction, product readings), added with `git add -f`. See `docs/brand-data-snapshot-20261113.md`.
- **Restorable:** pictures with a CDN copy can be downloaded again with `npm run media:restore -- --apply --destination <folder>`. Each download is checked against its saved hash.
- **Never commit:** `.env`, `work/`, `docs/qa/` or `.claude/`. **This repository is public.**

## How a design is made

1. **Brief.** Use the brief form, or paste a brief into the home brief box, which reads it with one small paid call.
2. **Check brief (free).** Readiness checks and a ₹ estimate.
3. **Create (paid).**
   - **Plan:** `gpt-6.1-sol` writes one plan per design or set (copy, layout, scene). If it's slow, `gpt-6-luna` takes over as a backup.
   - **Draw:** `gpt-image-2` draws one picture per format, fitted to the exact pixel size.
   - **Check:** `gpt-6.1-sol` checks the picture against the brief, the brand rules, the client's creative direction and the official product photos.
   - **Fix:** at most one automatic correction or layout redraw. It's kept only if it's better.
4. **Afterwards.** Edit with AI (pins with comments), downloads and delivery packages.

## Code map

| Path | What it holds |
|---|---|
| `server.js` | Local Studio entry point (`npm start`) |
| `admin-server.js` | Sign-in and admin server (the hosted Studio and the local one both use it) |
| `lib/creative-ai/runtime/` | Engine: jobs, workflow, storage, provider calls, readiness, estimates |
| `lib/creative-ai/lean/` | Planner, checker and corrector |
| `lib/admin/` | Sign-in, accounts, access rules, admin console API |
| `lib/cost-tracker.js` | Cost ledger |
| `public/creative-ai/` | Studio pages (`studio.js`, `studio-model.js`, `studio-data.js`, …) |
| `public/admin/` | Admin console |
| `config/` | Error codes, media storage, approvals, presets |
| `scripts/` | Ops, QA, cost and media scripts |
| `tests/creative-ai/`, `tests/admin/` | Tests |
| `deploy/creative-worker/` | Container for an execution worker (`docs/distributed-execution.md`) |
| `workspace.json` | The two brands |
| `docs/` | Dated change notes and specs |

## Tests

- `npm test` runs the offline Studio suite: about 560 test files, roughly 10 minutes. Network calls are blocked.
- `npm run test:admin` covers sign-in, access and the admin console.
- **Known failures that aren't regressions:**
  - Tests that need the Python modules `fontTools`, `av` or `psd_tools`.
  - Two load-sensitive rolling-slot tests.
  - The two fixture tests in `tests/admin/console.test.js`.
- Every fix needs a test that fails before the fix and passes after, for both brands. See `docs/creative-ai-regression-policy.md`.

## Current status (3 Dec 2026)

- **QA audit:** on 29–30 Nov 2026 a full QA audit gave the verdict **not ready for a client release**. Its reports stay on Neha's Mac in `docs/qa/`, because they include internal security findings. Start with `24-release-readiness-report.md` and `16-defect-tracker.csv`.
- **Fixes:** 43 of the audit's defects were fixed and merged on 30 Nov 2026 (pull request #1). **The live Studio needs a redeploy to get them.**
- **Still open:**
  - The remaining high-severity defects in the tracker.
  - Text checks (spelling, text size, story safe zone) don't run on the live Linux server until a text reader is added to its server image.
  - The live server's deployment settings aren't in this repository.
- **AI credits:** the shared OpenAI API account ran out of credits on 29 Nov 2026. Top it up before making designs.

## Costs

- **Where to see them:** the admin **Usage & cost** page, or `/creative-ai/costs` on the local Studio. Amounts are ₹ estimates worked out from list prices at the dated rate in `output/cost-tracking/currency.json`. Unknown charges stay unknown and are never counted as zero.
- **Other costs:** subscriptions, invoices and other expenses go in through the cost page form (saved in `output/cost-tracking/manual.json`).

## Brands, training and preferences

- **Brand toggle:** the Studio opens in Duroflex, and the toggle switches to Sleepyhead. Each brand has its own library, products, research, creative direction (`output/creative-ai/brands/<brandId>/creative-direction.json`) and preferences.
- **Preferences:** a reusable preference is saved only to a brand named explicitly. Thumbs and notes on images are stored as feedback only, and never change future designs by themselves.
- **Brand documents:** after uploading brand documents, run **Refresh brand research** before the next brief.
- **More detail:** the `AGENTS.md` sections "Dedicated studio and named training", "Brand asset uploads" and "Product library".
