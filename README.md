# iGambling Test Automation — Blackbox

Automated black-box QA for online casino sites in Latin America (BR, AR, CO, MX, CL; Spanish, Portuguese, English), built on Playwright + TypeScript. A web app runs the checks on a schedule, helps sort failures into real site bugs, and shows stakeholders a bug dashboard with history, screenshots and PDF / Excel reports.

> The repository ships a neutral demo configuration (`demo-casino`) and generated demo data. Real sites, accounts and findings stay on the server and are never committed.

![Bug dashboard](docs/screenshots/dashboard.png)

## Why black-box

The casino platform is a white-label product: there is no backend API and no database access. The only source of truth is what the site's own frontend receives. The tests therefore read the JSON the page gets from the platform (wallet, promotions, translations) straight from network traffic, and compare it with what is rendered on screen.

## What is checked

| Area | Checks |
|---|---|
| Web | JS errors, failed requests, 404 assets, key pages answer 200, real 404 for unknown URLs, hreflang, TLS expiry, mirrors |
| Money | header balance equals the wallet API, one money format per page, no currency without an amount, rounding per currency |
| Bonuses | offers in the account currency, no duplicates, no expired timers or placeholders; bonus oracle (match %, cap, wagering, game contribution, max bet, boundary deposits) |
| Translations | visible text per language, untranslated strings, leaked keys and placeholders, dictionary completeness |
| Games | one game per provider: demo loads, reacts to a tap, spins (screenshot diff); real-money spin only behind a server-side switch the UI cannot turn on |
| No-code checks | page checks defined in the UI: status, load time, required / forbidden text, visible elements, no errors |

The cashier is out of scope.

## From a failing test to a tracked bug

1. Scheduled runs (cron) check every site through a proxy of its country. Each run keeps its log, screenshots, video and trace.
2. The admin reviews new failures and gives each a verdict: **site bug**, test bug, environment, or ignore. Site bugs are grouped: one bug can break several tests on several sites.
3. A bug's status comes from run history, not from manual edits: **open**, **fixed** (its tests pass again) or **reopened** (it came back after a fix — a regression, highlighted in orange everywhere).
4. The admin marks the problem area on the screenshot. Viewers see only confirmed bugs, with that evidence.
5. Telegram alerts report only what changed: new failures and fixed tests.

| Bug card with a marked area | Phone layout (Ukrainian) |
|---|---|
| ![Bug card](docs/screenshots/bug.png) | ![Phone](docs/screenshots/mobile-bug.png) |

| Failure triage (admin, Russian) | Bonus rules and the expected-credit calculator |
|---|---|
| ![Triage](docs/screenshots/admin-triage.png) | ![Bonuses](docs/screenshots/admin-bonuses.png) |

## Web app

- **Readable failures.** Every failure says what is wrong, where, how to check it by hand and whether it looks like a site bug. Failures with one cause share one card, the text is ready to paste into a ticket, and the place is framed in red on the screenshot.
- **Roles.** *Admin*: runs, triage, bugs, tests, sites, games, bonus rules, schedules, secrets, users, audit log. *Viewer*: read-only dashboard of confirmed bugs. Access is enforced on the server; viewers can open only screenshots that belong to confirmed bugs.
- **Dashboard.** Bugs per day (open / found / fixed / reopened), a bug × check heatmap, latest checks.
- **Reports.** PDF (rendered by Chromium, with marked screenshots) and Excel (bugs, checks, bug history matrix) in the reader's language.
- **Languages.** Russian, Ukrainian, English; works on phones.
- **Bug trackers.** ClickUp / Jira adapter interface and settings; sending is not implemented yet.
- **Security.** scrypt password hashes, HttpOnly session cookies, login rate limit, secrets in `.env` are write-only from the UI.

## Try the demo

```powershell
npm install
npx playwright install chromium
npm run build:web
npm run demo
```

Open http://127.0.0.1:8095 and sign in as `viewer` / `demo-viewer-2026` or `admin` / `demo-admin-2026` (local demo only). The demo builds 30 days of checks for two made-up sites in `demo-data/`; `npm run demo -- --reset` rebuilds it.

## Run against real sites

```powershell
copy .env.example .env
npm run build:web
npm run ui
```

Open http://127.0.0.1:8090. On first start an admin is created from `ADMIN_USER` / `ADMIN_PASSWORD`, or with a random password written to `data/initial-admin-password.txt`. For development: `npm run dev:web` (Vite on :5173, proxied to the API). Command line: `npm run test:unit`, `npx playwright test --project=demo-casino-co:public`.

On a server: `docker compose up -d --build`. One container, all data in `data/`, the UI listens on 127.0.0.1 until you put HTTPS in front. Schedules stay off until `SCHEDULER=on`. Step-by-step guide for the system administrator (in Russian): [docs/DEPLOY.ru.md](docs/DEPLOY.ru.md). CI builds the image and smoke-tests the running container on every push.

Without a server: a private repository can run the checks on GitHub's machines, and the Runs page downloads the results: [docs/GITHUB-RUNS.ru.md](docs/GITHUB-RUNS.ru.md) (in Russian).

## Bonus checker

Verifies bonuses the team configures itself: finds the bonus on a test account, compares its terms and card text with the request, plays the free spins, checks where the winnings land and that wagering counts, then cancels the bonus. Requests come from the terminal or a Telegram bot. Try it on a made-up casino, no accounts needed:

```
npm run bonus -- demo --show
npm run bonus -- demo --defect=wager-multiplier
```

Real sites need a profile built from a recorded manual walkthrough (`npm run recon`), and by default the bot only looks (`BONUS_MODE=read`). Details in Russian: [docs/BONUS-BOT.ru.md](docs/BONUS-BOT.ru.md).

## Configuration

- `config/*.json` — demo defaults committed to the repository.
- `data/config/*.json` — the working copy edited from the UI (created from the defaults on first start, every change versioned).
- `.env` — proxies per GEO, test accounts, Telegram, tracker keys (not in git). In Docker this is `data/bot.env`, set from the UI.
- `data/qa.db` — SQLite (Node's built-in `node:sqlite`): runs, results, attachments, triage, bugs, annotations, users, audit.

## Structure

```
config/   config types and demo defaults
lib/      network capture, money, wallet, promotions, bonus math, i18n, games;
          database, run queue, scheduler, bugs, reports, auth, alerts
tests/    public / games / auth / setup / unit
ui/       API server (Express); the built web app goes to ui/dist
web/      React + TypeScript app (Vite, TanStack Query, ECharts)
scripts/  manual login, headless scheduler, demo, README screenshots
docs/     screenshots
```
