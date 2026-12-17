# iGambling Test Automation — Blackbox

Automated black-box QA for online casino sites in Latin America (BR, AR, CO, MX, CL; Spanish, Portuguese, English), built on Playwright + TypeScript, with a web dashboard for running checks and reviewing bugs.

> Work in progress. The repository ships a neutral demo configuration (`demo-casino`): the real sites, accounts and findings stay on the server and are never committed.

## Why black-box

The casino platform is a white-label product: there is no backend API and no database access. The only source of truth is what the site's own frontend receives. The tests therefore read the JSON the page gets from the platform (wallet, promotions, translations) straight from network traffic, and compare it with what is rendered on screen.

## What is checked

| Area | Checks |
|---|---|
| Web | JS errors, failed requests, 404 assets, key pages answer 200, real 404 for unknown URLs, hreflang, TLS expiry, mirrors |
| Money | header balance equals the wallet API, one money format per page, no currency without an amount, rounding per currency |
| Bonuses | offers in the account currency, no duplicates, no expired timers or placeholders; bonus oracle (match %, cap, wagering, game contribution, max bet, boundary deposits) |
| Translations | visible text per language, untranslated strings, leaked keys and placeholders, dictionary completeness |
| Games | one game per provider: demo loads, reacts to a tap, spins (screenshot diff); real-money spin only behind an explicit switch |
| No-code checks | page checks defined in the UI: status, load time, required / forbidden text, visible elements, no errors |

The cashier is out of scope.

## Run locally

```powershell
npm install
npx playwright install chromium
copy .env.example .env
npm run ui
```

Open http://127.0.0.1:8090. Command line: `npm run test:unit`, `npx playwright test --project=demo-casino-co:public`.

## Configuration

- `config/*.json` — demo defaults committed to the repository.
- `data/config/*.json` — the working copy edited from the UI (created from the defaults on first start, not in git).
- `.env` — proxies per GEO, test accounts, Telegram, UI password (not in git).

## Structure

```
config/   config types and demo defaults
lib/      network capture, money, wallet, promotions, bonus math, i18n, games; run queue, scheduler, alerts
tests/    public / auth / setup / unit
ui/       web UI server and pages
scripts/  manual login, headless scheduler, Telegram test
data/     runs, screenshots, triage, working config (not in git)
```
