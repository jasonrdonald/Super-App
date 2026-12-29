# SuperApp

An offline-first PWA for phones with Markdown notes and a recurring payments tracker. Plain HTML/CSS/JS: no build step and no dependencies.

## Features

- **Sections**: the main page shows sections such as Personal, Payments, Family, Household, Vehicles, Finance and Work as app icons. Each section has its own accent colour.
- **Payments**: track recurring payments by category and type, mark dues as paid, and see a dashboard and a month or year report that prints to PDF. Reminders show when the app is opened.
- **Portfolio**: broker accounts for stocks, mutual funds and crypto, built from the files brokers provide and read on the device. Holdings are worked out first in, first out, with corporate actions applied and checked against each broker. It has consolidated holdings, a markets strip (indices with an open or closed mark, coins and gold futures, each opening a price graph), reports (timeline, performance against indices, by type, market cap, sector or portfolio bucket, gains, dividends, an income tax forecast, cost resets, F&O P&L and strategies with accuracy and return on capital), portfolio analysis (milestones, metrics), fundamental analysis (ratings, and a configurable company life-cycle view that weighs figures by stage and industry, with peer ranks on each stock, and life-cycle ranks within each industry by sector), transfers between accounts, and PDF and Excel exports.
- **Portfolio buckets**: portfolio CSVs exported from an outside tracker, shown as buckets and reconciled against your brokers (each bucket in full, by total shares only, or not at all; old tickers with no current price, positions closed in the tracker and holdings you choose to ignore are left out; trades dated differently from the broker, beyond a tolerance you pick, are listed, and rewards are compared by their totals), with each bucket's holdings in separate grids by broker, worked out from its transactions, and all of them by category (stocks, US stocks, crypto, commodities, ETFs, funds and debt). Fix lists the corrections (splits, missing trades, renamed tickers, duplicates), applies the certain ones, leaves the rest for review, and exports corrected CSVs in the tracker's own format.
- **Retirals**: retirement savings and insurance policies from their statements, with balances, contributions, interest, payouts and what's coming up.
- **Bank accounts**: savings account statements give balances and an interest income report with the rate earned.
- **Loans**: loans from their repayment schedules, with what's owed, EMIs, interest and rate changes.
- **Net worth**: everything above together as a balance sheet, with what's liquid and milestones ahead.
- **Data imports**: how current each broker's files are, and a timeline of every load.
- **Data sources**: where public data comes from, how old it is and what is missing.
- **Notes**: Markdown notes in sub-sections, with a formatting toolbar, Edit and Preview modes, a year and month tree, an archive and a 30-day trash.
- **Privacy**: everything stays on the device in IndexedDB and works offline. Statements are read locally, and only what the app needs is kept, never names, IDs, addresses or full account numbers. Public market data is fetched by symbol only, and a privacy icon hides amounts.
- **Backup**: export or import a `.json` backup (merge or replace), or back up to Google Drive.
- **Dark theme**: follows the system setting, or set Light or Dark in Settings.

## Run locally

```powershell
.\serve.ps1          # http://localhost:8080
```

Service workers and Google sign-in need either `localhost` or **HTTPS**. To use the app on a phone, deploy the folder to any static HTTPS host (GitHub Pages, Netlify, Cloudflare Pages, Firebase Hosting…). Then open it in Chrome (Android) or Safari (iOS) and choose **Install app** / **Add to Home Screen**.

## Set up Google Drive backup

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project.
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: configure it (External) and add the scope `.../auth/drive.file`. While the app is in *Testing*, add your Google account as a test user.
4. **Credentials → Create credentials → OAuth client ID → Web application**. Under **Authorized JavaScript origins**, add each origin you serve from, e.g. `http://localhost:8080` and `https://you.github.io`.
5. Put the Client ID in `js/config.js` (`googleClientId`), or paste it into **Settings → Google Drive backup** in the app.

The app only requests `drive.file`, so it can see only the files it creates, not the rest of your Drive. Access tokens last about an hour. When one expires, the next backup asks you to sign in again (usually one tap).

## Files

| Path | Purpose |
|---|---|
| `index.html` | App shell |
| `css/styles.css` | Styles, light/dark tokens |
| `js/app.js` | Routing, views, editor, backup, trash |
| `js/sections.js` | Sections: names, icons, colours, suggested sub-sections |
| `js/payments.js` | Payment categories, due-date schedule and stored shapes |
| `js/payments-view.js` | Payments dashboard, manage pages, report and actions |
| `js/portfolio.js` | FIFO replay of trades and corporate actions, gains, reconciliation |
| `js/portfolio-view.js` | Broker accounts, holdings table, stock drill-down, reconcile pages |
| `js/portfolio-import.js` | Reads broker trade and holdings files |
| `js/pdf-text.js` | Reads the text of simple PDFs, with no library |
| `js/epf.js` / `js/nps.js` / `js/ppf.js` / `js/lic.js` | Read retirement and policy statements, and the sums behind Retirals |
| `js/xlsx-write.js` | Writes `.xlsx` workbooks in the browser, for Portfolio's Excel export |
| `js/tax.js` | Income tax estimate from market income and bank interest |
| `js/portfolio-report.js` | Portfolio's summary and detailed reports, printed for Save as PDF |
| `js/import-log.js` | The data import timeline: each load's category, time, data points and dates, kept in the backup |
| `js/milestones.js` | The Milestones page shared by Portfolio and Net worth: projections, what-ifs and the chart |
| `js/networth-view.js` | The Net worth section: balance sheet, asset mix and net worth milestones |
| `js/loan.js` | Reads loan repayment schedules, and the sums behind Loans |
| `js/loans-view.js` | The Loans section: each loan's EMIs, principal, interest and schedule |
| `js/bank.js` | Reads savings account statements, and works out interest periods, average balances and rates |
| `js/banks-view.js` | The Bank accounts section |
| `js/yahoo.js` | Reads portfolio tracker CSVs, reconciles them with brokers and writes corrected files |
| `js/buckets-view.js` | Portfolio buckets: each bucket, the reconciliation and fixes |
| `js/retirals-view.js` | The Retirals section |
| `js/public-data.js` | Public data as year files by market: building, checking, loading the served copy and merging |
| `scripts/update-public-data.mjs` | Scheduled jobs for the public data copy in `data/public`: a weekly update of recent months and a monthly rebuild |
| `js/disclosures.js` | Every outside data source and the figures it feeds, shown on the Disclosure page |
| `js/ratings.js` | Rules for grouping holdings by market cap, momentum, quality and growth |
| `js/tickers.js` | Matches company names in broker files to tickers |
| `js/corporate-actions.js` | Corporate actions the market data doesn't carry |
| `js/stock-labels.js` | F&O and surveillance labels after a ticker |
| `js/market.js` | Prices, splits, dividends, fund NAVs and crypto quotes |
| `js/xlsx.js` | Reads `.xlsx`, `.xls` and `.csv` files in the browser |
| `js/markdown.js` | Safe Markdown renderer |
| `js/db.js` | IndexedDB storage |
| `js/drive.js` | Google sign-in + Drive upload/download |
| `js/config.js` | Version, Google Client ID and currency |
| `sw.js` | Offline cache. Bump `VERSION` when you ship changes |
