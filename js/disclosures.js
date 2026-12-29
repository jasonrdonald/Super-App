// Every outside source of data in the app, and which figures come from where.
// The Disclosure page and the info icons both read this, so they can't disagree.

export const SOURCES = {
  tradingview: {
    name: 'TradingView stock scanner', url: 'https://www.tradingview.com/', format: 'JSON',
    timing: 'Delayed about 15 minutes in market hours, the last close after them',
    note: 'A public endpoint with no contract, so it may change without notice.',
  },
  tradingviewFundamentals: {
    name: 'TradingView stock scanner', url: 'https://www.tradingview.com/', format: 'JSON',
    timing: 'Latest reported results: updated quarterly or yearly, with prices delayed about 15 minutes',
    note: 'Where trailing figures are missing, the last full-year figure is used.',
  },
  yahoo: {
    name: 'Yahoo Finance, relayed by Jina Reader (AllOrigins as backup)', origin: 'Yahoo Finance', url: 'https://finance.yahoo.com/', format: 'JSON, inside a text or JSON wrapper from the relay',
    timing: 'Overnight. Loaded in the background and checked again after 7 days',
    note: 'Yahoo refuses browsers directly, so a relay fetches it. Dividends are in today\'s share units.',
  },
  mfapi: {
    name: 'MFapi.in (AMFI NAV data)', url: 'https://www.mfapi.in/', format: 'JSON',
    timing: 'Overnight: the latest published daily NAV',
    note: 'The scheme list is matched by ISIN.',
  },
  coingecko: {
    name: 'CoinGecko', url: 'https://www.coingecko.com/', format: 'JSON',
    timing: 'Near real time, within a few minutes',
    note: 'Day change is over the last 24 hours.',
  },
  offerDocuments: {
    name: 'Published offer terms (Chittorgarh, exchange notices, press reports)', url: 'https://www.chittorgarh.com/', format: 'HTML pages, entered into the app by hand',
    timing: 'Static: fixed when the issue happened, and only updated with the app',
    note: 'No free source answers a browser, so new issues are added to the app or entered on Reconcile.',
  },
  nseIndices: {
    name: 'NSE daily index closing file, relayed by Jina Reader', origin: 'NSE daily index closing file', url: 'https://www.nseindia.com/', format: 'CSV, inside a text wrapper from the relay',
    timing: 'Published each trading evening. Checked again after 6 hours',
    note: 'The latest file, plus one month-end file a month back to your first purchase.',
  },
  nseLists: {
    name: 'NSE F&O lot size file and daily surveillance file', url: 'https://www.nseindia.com/', format: 'CSV, read by a scheduled job and kept with the app',
    timing: 'Each trading evening',
    note: 'NSE refuses browsers and relays, so the app reads the copy the job leaves. It lists the whole market, not your stocks.',
  },
  epfPassbook: {
    name: 'Your EPF passbook PDFs, from the EPFO member portal', url: 'https://passbook.epfindia.gov.in/', format: 'PDF, loaded by you',
    timing: 'As of the passbook you loaded',
    note: 'Read on this device. Only the employer, the member ID\'s last four digits and the amounts are kept.',
  },
  yahooPortfolios: {
    name: 'Your Yahoo Finance portfolio exports', url: 'https://finance.yahoo.com/portfolios', format: 'CSV, one a portfolio, exported and loaded by you',
    timing: 'As of when you exported them',
    note: 'Read on this device. Only tickers, trade dates, quantities, prices and your comments are kept.',
  },
  bankStatement: {
    name: 'Your savings account statements', url: '', format: 'Excel (.xls) or PDF statements you download from your bank and load',
    timing: 'Up to the last day each statement covers',
    note: 'Read on this device. Only the account number\'s last four digits, the end-of-day balances and the interest credits are kept, never the narrations, names, customer ID or branch. Password-protected PDFs can\'t be read.',
  },
  loanSchedule: {
    name: 'Your loan amortization schedule PDF', url: '', format: 'PDF you get from your lender and load',
    timing: 'As of the date the lender printed the schedule',
    note: 'Read on this device. Only the loan number\'s last four digits, the rate and the schedule are kept.',
  },
  npsStatement: {
    name: 'Your NPS transaction statement CSVs', url: 'https://cra-nsdl.com/', format: 'CSV files you download from the CRA and load',
    timing: 'As of each statement\'s date, at the NAVs it prints',
    note: 'Read on this device. Only the PRAN\'s last four digits, the scheme choice, holdings, contributions and transactions are kept.',
  },
  ppfStatement: {
    name: 'Your PPF account statement', url: 'https://onlinesbi.sbi/', format: 'An .xlsx or .xls statement you download from your bank and load',
    timing: 'As of the statement\'s date',
    note: 'Read on this device. Only the bank, the account number\'s last four digits, the rate, the opening date and each transaction\'s date, kind, amount and balance are kept, never the name, address, email, branch or linked account.',
  },
  licPolicy: {
    name: 'Your LIC policy details and premium receipt PDFs', url: 'https://licindia.in/', format: 'Entered by you, and PDF receipts loaded by you',
    timing: 'As of the date you entered the bonus figures, and the receipts you loaded',
    note: 'Read on this device. Only the policy number\'s last four digits, the plan and the amounts are kept.',
  },
  curated: {
    name: 'Company announcements and traded prices', url: '', format: 'Entered into the app by hand',
    timing: 'Static: only updated with the app',
    note: 'ETF split dates are approximate, worked out from jumps in traded prices.',
  },
  broker: {
    name: 'Your broker\'s files', url: '', format: 'XLSX or CSV, loaded by you',
    timing: 'As of the file you loaded',
    note: 'Not public data. These stay on your device.',
  },
  app: {
    name: 'Calculated in the app', url: '', format: 'Not applicable',
    timing: 'Recalculated from the sources above',
    note: '',
  },
};

// The app's public data copy: a folder for each market, one file a year, and what
// each file holds with the source it came from. The app's own Data sources page
// and the files themselves both read this.
const STOCK_FILE = [
  ['Monthly open and close, in today\'s share units', 'yahoo'],
  ['Dividends and splits', 'yahoo'],
  ['Latest price and day change', 'tradingview'],
  ['Names, sector, fundamentals, momentum and yearly EPS', 'tradingviewFundamentals'],
];

export const BACKUP_FILES = [
  { id: 'india-stocks', label: 'Indian stocks and ETFs', parts: STOCK_FILE },
  { id: 'us-stocks', label: 'US stocks and ETFs', parts: STOCK_FILE },
  { id: 'crypto', label: 'Crypto', parts: [['Monthly open and close, in rupees', 'yahoo'], ['Latest price and day change', 'coingecko']] },
  { id: 'mutual-funds', label: 'Mutual funds', parts: [['Each month\'s first and last NAV', 'mfapi'], ['Latest NAV and scheme code', 'mfapi']] },
  { id: 'fx', label: 'Currency rates', parts: [['Latest USD to INR rate', 'tradingview']] },
  { id: 'indices', label: 'Benchmark indices', parts: [['Monthly open and close of Nifty 50, Next 50, Midcap 150, Smallcap 250, Nifty 500, Nasdaq 100 and S&P 500', 'yahoo'], ['Latest close, P/E, P/B and dividend yield of Nifty indices', 'nseIndices'], ['Nifty index P/E and P/B at each month-end, under IX:pe', 'nseIndices'], ['Latest level and change of the market strip\'s indices and coins, under IX:live', 'tradingview']] },
];

// The copy names where its data comes from, not the relay: the app downloads through one, but
// the weekly job fetches directly.
export const backupSources = id => Object.fromEntries(BACKUP_FILES.find(f => f.id === id).parts.map(([what, source]) => [what, SOURCES[source].origin ?? SOURCES[source].name]));

// Everything the copy keeps, how much of it, and the field it sits under in a year file.
export const BACKUP_CONTENTS = [
  ['Monthly open and close, including benchmark indices', 'Full history', 'prices, by symbol and month'],
  ['Dividends', 'Full history, by year paid', 'dividends'],
  ['Splits', 'Full history, by year of the split', 'splits'],
  ['Latest price and day change, including fund NAVs and crypto', 'Latest only', 'quotes'],
  ['USD to INR rate', 'Latest only', 'quotes, in the fx folder'],
  ['Names and mutual fund scheme codes', 'Latest only', 'quotes'],
  ['Sector, industry and market cap', 'Latest only', 'quotes'],
  ['EPS, P/E, P/B, P/S, EV/EBITDA and dividend yield', 'Latest only', 'quotes'],
  ['ROE, ROCE, ROIC, ROA and margins', 'Latest only', 'quotes'],
  ['Debt-to-equity, current ratio, free cash flow, Piotroski score, payout and beta', 'Latest only', 'quotes'],
  ['Revenue, EPS and profit growth', 'Latest only', 'quotes'],
  ['Yearly EPS of each Indian stock, adjusted for splits', 'Full history, by financial year-end', 'prices, under EP'],
  ['52-week and all-time range, returns, RSI and 200-day average', 'Latest only', 'quotes'],
  ['Five-year growth rates and median P/E by sector', 'Latest only', 'quotes, with sector P/Es in the indices folder'],
  ['Nifty index P/E, P/B and dividend yield', 'Latest only', 'quotes, in the indices folder'],
  ['Nifty index P/E and P/B at each month-end', 'Full history, from your first purchase', 'prices, in the indices folder'],
];

export const BACKUP_LEAVES_OUT = [
  'Exchange ticker lists and the mutual fund scheme list, which download when a broker file needs them.',
  'Tickers not already in the copy. They download in full from the public sources, and join the copy when added to its ticker lists.',
  'Daily prices, and past values of anything marked Latest only.',
  'Tickers the sources have no monthly prices for. Past market value estimates those between cost and today\'s price.',
];

export const BACKUP_NEEDS_NOTHING = 'Bonuses, mergers, demergers, and rights and IPO prices are built into the app, so they work in every mode.';

// id, label, the sources behind it, and how it's worked out when that isn't obvious.
export const DATA_POINTS = [
  { id: 'tickers', label: 'Market strip: indices, coins and gold', sources: ['tradingview', 'yahoo', 'coingecko'], how: 'Nifty 50, Nifty Next 50, S&P 500 and Nasdaq 100 levels and their changes from TradingView, delayed. Nifty Midcap 150 from Yahoo Finance\x27s daily closes, as TradingView doesn\x27t carry it. BTC and ETH in rupees from CoinGecko, with 6M and YTD from its year of daily prices, kept a day. Gold is the nearest MCX gold futures contract, in rupees per 10 grams, from TradingView; its longer changes run across contracts. The open or closed mark on Indian and US indices goes by the exchange\x27s normal hours in its own time zone, and by TradingView\x27s session for holidays and early closes, which can show up to an hour late. Loaded about once an hour, and each change is the index\x27s own move over the period chosen under the summary.' },
  { id: 'indexGraph', label: 'Index graphs', sources: ['yahoo'], how: 'Prices every 5 minutes for 1D, 15 minutes for 5D, daily up to 1Y and weekly for 5Y, loaded when you open the graph and kept on this device. 1D starts from the previous close, or 24 hours ago for coins and gold, and 5D from a week ago. Gold is an estimate: COMEX futures in rupees per 10 grams at each moment\'s dollar rate, set to the latest MCX price and to MCX\'s own change over 5D to 1Y, as MCX has no free history. Other changes can differ by a point or two from the strip, whose source starts each period at a different price on the first day.' },
  { id: 'stockLabels', label: 'F&O and surveillance labels', sources: ['nseLists'], how: 'F&O marks a stock with futures and options on NSE. The others are the measures in NSE\'s surveillance file: GSM, ASM (long and short term) and ESM with their stage, and flags such as insolvency, pledging and the Z series. Hover over a label for its meaning and the list\'s date. Stocks listed only on BSE, or held under an old ticker, show none.' },
  { id: 'change', label: 'Change over 1D, 5D, 1M, 6M, YTD and 1Y', sources: ['tradingview', 'mfapi', 'coingecko'], how: '1D is the day\'s change. The rest show how much what you hold today moved over the period, as if you had held it throughout, so buys and sales during the period aren\'t counted. Stocks and ETFs use TradingView\'s own changes, where 5D is the past week. Funds use their daily NAVs from MFapi.in, from the last NAV on or before the period\'s start. Crypto\'s week, month and year come from CoinGecko with the price; its 6M and YTD need a year of daily prices per coin, which the free service limits, so they fill in over a few refreshes and are kept for a day. A holding not yet priced over a period is left out and counted in the note.' },
  { id: 'price', label: 'Last price, market value, day gain', sources: ['tradingview', 'mfapi', 'coingecko'], how: 'Indian and US stocks and ETFs from TradingView, funds from MFapi.in, crypto from CoinGecko. Falls back to the holdings file\'s price.' },
  { id: 'fx', label: 'USD to INR rate', sources: ['tradingview'], how: 'The latest rate converts all USD figures on the main Portfolio and Consolidated pages, including cost, so they show today\'s rupee value, not the rate you bought at.' },
  { id: 'gain', label: 'Total gain, unrealized gain', sources: ['app', 'tradingview', 'mfapi', 'coingecko'], how: 'Market value less your cost.' },
  { id: 'names', label: 'Stock names and ticker matching', sources: ['tradingview'], how: 'HDFC reports give only company names, matched against the NSE and BSE lists.' },
  { id: 'dividends', label: 'Dividend income', sources: ['yahoo', 'app'], how: 'Each dividend per share times the shares you held the day before its ex-date. Before tax, so US dividends show more than you received after withholding.' },
  { id: 'xirr', label: 'XIRR', sources: ['app', 'broker', 'yahoo', 'tradingview'], how: 'Annual return on dated cash flows: each lot\'s cost, sale proceeds, dividends before tax, and today\'s value. Holdings under a year are annualised, so short periods can look extreme.' },
  { id: 'capitalGains', label: 'Capital gains report', sources: ['broker', 'app'], how: 'Sells matched to buys, oldest first. Long term is over 12 months, or over 24 for US shares. Same-day trades are intraday. Excludes charges and does not apply tax rules such as debt fund treatment, so it is not a tax computation.' },
  { id: 'incomeTax', label: 'Income tax forecast', sources: ['broker', 'bankStatement', 'yahoo', 'app'], how: 'The year\'s dividends, bank interest, F&O and intraday results, capital gains, crypto gains and crypto interest, sorted by how each is taxed, with losses set off in the order the law allows. Dividends still to come repeat last year\'s on what you hold now. Savings interest is what your statements show as credited, plus the rest of the year at the latest balance and rate. Fixed deposit interest, your salary, other income and tax paid are what you enter, kept on this device only. Tax on market and bank income is the tax on everything less the tax on your other income alone, or, for a rough estimate, this income at the slab rate you pick. Rates are the app\'s own table for the year. An estimate, not a tax computation or advice.' },
  { id: 'costResets', label: 'Cost resets report', sources: ['broker', 'app'], how: 'Sales that took long-term shares, held over 12 months or 24 for US shares, while shares bought in the last 12 or 24 months stayed. Sales are matched oldest first, so topping up a long-term holding for a short trade and selling it takes the old shares and keeps the new, raising the holding\'s cost and restarting its holding period. Counts up to the recent shares still held after the sale. Same-day trades are intraday and never count. Crypto is left out. Not a tax computation.' },
  { id: 'fno', label: 'F&O P&L report', sources: ['broker', 'app'], how: 'Where a Zerodha Tax P&L covers the period, its tradewise F&O exits are used as they are, each with its own charges, and its F&O sheet gives the charges by head. Otherwise futures and options trades from the F&O tradebook are matched first in, first out within each contract, long or short, with the profit counted on the day a position closes. Charges, and the result of positions held to expiry, come from the F&O P&L statement for that period; without one, an option held to expiry is taken to have expired worthless and a future waits for its settlement price. Not a tax computation.' },
  { id: 'fnoStrategies', label: 'F&O strategies by trade date', sources: ['broker', 'app'], how: 'Each closed position is a leg. Legs opened on the same day in the same underlying, within five minutes of each other, are taken as one strategy and named by their shape: calls or puts, strikes, expiries and quantities, such as an iron condor or a put spread. A Tax P&L does not say whether a leg was bought or sold to open, so the side shows only when one side was worth nothing at expiry, or when an F&O tradebook covers the trade; names leave out long or short until it is known. Anything else is Unknown. Your reviews set the name, the legs and their sides, and are kept on this device and in backups. Capital used is an estimate: the premium paid for bought options, and for hedged sets such as spreads, condors and butterflies, the largest loss at expiry, close to the margin a broker blocks. Futures and options sold without a hedge need the exchange margin for the day, which the files do not carry, so they show none.' },
  { id: 'performance', label: 'Performance report', sources: ['broker', 'yahoo', 'app'], how: 'Your XIRR, against what the same cash flows on the same dates would have made in each index. Index values on a date are read between that month\'s open and close. On the chart, a shorter period restarts each index from your value on its first month, and prices are monthly, so 1M runs from the last month-end. Indices are price indices, so they leave out dividends, while your return includes them. US indices are in dollars, so they leave out rupee moves. Nifty Midcap 150 history starts in January 2019, and earlier money counts from then. Commodities and crypto are left out. Leave out in-between trades takes out the shares bought on top of a long-term holding and sold within a year, with that much of the sale, so the long-held shares keep their first cost and date, and the trades\' own result is left out too.' },
  { id: 'performers', label: 'Top and worst performers', sources: ['broker', 'app', 'tradingview'], how: 'Stocks held today, combined across brokers. Total return is price gain, realized gain and dividends, divided by all the money put into that stock. Share of total return can pass 100%, as losses elsewhere reduce the total.' },
  { id: 'metrics', label: 'Metrics report', sources: ['tradingviewFundamentals', 'nseIndices', 'yahoo', 'mfapi', 'app'], how: 'Indian stocks held today, without ETFs. Your P/E is total value over total earnings in each market cap band, so loss-makers lower the earnings. The app\'s bands use market cap, while each index picks its own stocks, so the match is close, not exact. Your earnings are trailing diluted EPS, and NSE works out index P/E its own way. P/E when you bought is what you paid for the lots you still hold, over their EPS for the last financial year ended before each purchase, adjusted for splits. Results come out a month or two after a year ends, so this can use figures not yet published when you bought. The index figure uses its P/E at the end of the month you bought. Volatility is the spread of monthly open-to-close returns, times the square root of 12, for holdings held from each month\'s start. Alpha is your XIRR on a stock less the same cash flows in the index for its market cap, which is Nifty 50, Midcap 150 or Smallcap 250, as Microcap 250 has no monthly history. It does not adjust for risk.' },
  { id: 'ratings', label: 'Rating report', sources: ['tradingviewFundamentals', 'tradingview', 'app'], how: 'The app\'s own rules applied to public figures, not ratings from any source and not advice. Returns and highs and lows are from TradingView. Growth uses five years of yearly EPS, or revenue if a year made a loss. Valuation compares P/E with the median of NSE stocks above ₹500 Cr in the same sector. The verdict is a fixed weighted score of those four ratings, shown on the report. It is not investment advice and takes no account of your goals, tax position or purchase price. Each rating shows its rule on the report.' },
  { id: 'goals', label: 'Milestones', sources: ['app'], how: 'Today\'s portfolio value grown month by month at a steady yearly return, plus a monthly investment that rises each year by the step-up. Added a month is the change in what you held at cost over the past year, divided by 12. Real returns vary, so dates are rough guides, not a forecast or advice.' },
  { id: 'lic', label: 'LIC premiums, payout and return', sources: ['licPolicy', 'app'], how: 'Premiums run from the commencement date for the premium term, and count as paid before the next due date. The payout is the sum assured, the bonus so far and this year\'s interim bonus for each declaration still to come, without any final additional bonus. Jeevan Anand pays this at the end of the premium term and keeps the sum assured as life cover. The return is the XIRR of premiums against that payout. The surrender figure is LIC\'s guaranteed minimum, without the bonus\'s cash value.' },
  { id: 'epf', label: 'EPF balances, contributions and interest', sources: ['epfPassbook', 'app'], how: 'Read from each year\'s passbook and checked against its printed closing balance. Effective rate is the year\'s interest over its average month-end balance. Interest building up in the current year is an estimate at last year\'s effective rate, as EPFO credits it after March.' },
  { id: 'ppf', label: 'PPF balance, interest and maturity', sources: ['ppfStatement', 'app'], how: 'Read from the bank\'s statement and checked against its running balances and summary. Interest is worked out the PPF way, on the lowest balance between the 5th and the end of each month, credited each 31 March, so this year\'s figure is an estimate at the statement\'s rate until then. It matures 15 full financial years after the year it opened. The withdrawal limit and the projection follow the scheme\'s rules at today\'s rate, which the government sets each quarter, so they\'re guides, not promises.' },
  { id: 'networth', label: 'Net worth and its milestones', sources: ['app', 'bankStatement', 'epfPassbook', 'npsStatement', 'ppfStatement', 'licPolicy', 'loanSchedule'], how: 'What you own is Portfolio\'s market value today in rupees, each bank account\'s latest statement balance as cash, EPF balances without the pension (EPS), each NPS account\'s latest statement value and LIC\'s minimum surrender value. What you owe is each loan\'s balance after the EMIs paid so far. Milestones grow what you own at one yearly return, by default your portfolio XIRR, EPF, NPS and savings interest rates weighted by value, adding the monthly amount, while each loan\'s balance falls along its schedule. Real returns vary, so dates are rough guides, not a forecast or advice.' },
  { id: 'yahooBuckets', label: 'Yahoo buckets and their reconciliation', sources: ['yahooPortfolios', 'broker', 'app'], how: 'Each Yahoo portfolio is a bucket of its own lots. As Yahoo shows is its quantities at today\'s price; Corrected value applies the splits and bonuses since each lot that your brokers bear out, as Yahoo applies none. Each ticker is compared across all buckets and all brokers: broker quantities are today\'s after corporate actions, and a bonus or split row you added near its date counts as applied. Lots pair on the same quantity within three days, or six weeks when typed with another date; intraday trades, coins moved between your own wallets and round trips within three months are left out. Funds Yahoo lists by Morningstar code are paired with the fund whose purchases fall on the same days in the same units, or that holds the same units.' },
  { id: 'bankInterest', label: 'Bank balances, interest income and rate', sources: ['bankStatement', 'app'], how: 'The balance is each account\'s closing balance on its latest statement, and counts in Net worth as cash. Interest credits are the bank\'s own lines, such as Interest paid till or Interest credit, leaving out dividends and other credits. Each credit covers the days since the one before it, or the month or quarter before the first. The rate earned is the credit over the average end-of-day balance of those days, made yearly, so where a bank pays more above a balance step it\'s the blend. Savings interest is taxable as income from other sources; this is not a tax computation.' },
  { id: 'loans', label: 'Loan EMIs, principal and interest', sources: ['loanSchedule'], how: 'Every EMI dated on or before today is taken as paid, as the schedule lays it out, so prepayments, missed EMIs or rate changes after it was printed show only once you load a newer schedule. Principal and interest paid add up those EMIs, plus any pre-EMI interest. Still owed is the schedule\'s balance after the last EMI paid.' },
  { id: 'nps', label: 'NPS value, contributions and return', sources: ['npsStatement'], how: 'The value, total contributions, gain and XIRR are NPS\'s own figures from the latest statement. Holdings are units times the NAV it prints. Each statement\'s units are checked to run from its opening balance to its closing one, scheme by scheme. Charges add up the billing deductions in the statements you loaded.' },
  { id: 'publicData', label: 'Public data source', sources: ['tradingview', 'yahoo', 'mfapi', 'coingecko'], how: 'Set on the Data sources page. Hybrid, the default, takes older months from the public data copy served with the app, which a scheduled job refreshes weekly, and downloads recent months and today\'s prices. Internet downloads everything. If a split happens later, older months from the copy are rescaled to match.' },
  { id: 'timeline', label: 'Timeline report', sources: ['broker', 'app', 'yahoo', 'mfapi'], how: 'Invested is the cost of what you held at each date, from your trades, with USD at today\'s rate. Net added is what you added in a year less what sales brought in. Leave out short-term trades drops shares bought and sold within 12 months, or 24 for US shares, intraday included, from added, sold and invested, while their gain stays in realized gain. Past market value appears only when switched on, and is an estimate: shares held at each month\'s end times that month\'s close, from Yahoo for stocks, ETFs and crypto, and MFapi.in for funds. A held item with no price for a month is taken as moving steadily from its cost to today\'s price, and a sold one counts at cost. Those monthly prices stay on this device, go in the public data backup rather than broker backups, and refresh weekly. Highlights are picked from your trades, dividends, transfers and corporate actions, and start from your earliest loaded file.' },
  { id: 'fees', label: 'Fees and charges', sources: ['broker'], how: 'Taken from broker files that show them. Aionion Capital charges are net value less trade value. Coins deducted are valued at their FIFO cost. Network fees are entered on each transfer.' },
  { id: 'earn', label: 'Crypto Earn contracts and rewards', sources: ['broker', 'coingecko'], how: 'Contracts and rates from your Zebpay files. Coins locked in Earn still count as holdings. Earnings in rupees are valued at today\'s price, not the price when credited.' },
  { id: 'yieldOnCost', label: 'Dividend yield on cost', sources: ['yahoo', 'app'], how: 'On summaries and grids: dividends in the last 12 months divided by the cost of what you hold now. In the Dividend report: dividends in the period divided by the amount invested up to its end, net of shares sold by then.' },
  { id: 'splits', label: 'Splits and bonuses', sources: ['yahoo', 'curated'], how: 'From Yahoo, with bonuses and ETF splits it misses added by hand.' },
  { id: 'mergers', label: 'Mergers and demergers', sources: ['curated'], how: 'Ratios and cost shares as published.' },
  { id: 'issues', label: 'Rights issue and IPO prices', sources: ['offerDocuments'], how: 'Applied only when the shares fit your holdings exactly.' },
  { id: 'funds', label: 'Mutual fund NAV', sources: ['mfapi'] },
  { id: 'crypto', label: 'Crypto prices', sources: ['coingecko'] },
  { id: 'holdings', label: 'Trades, quantities and broker cost', sources: ['broker'] },
  { id: 'realized', label: 'Realized gain', sources: ['broker', 'app'], how: 'Sells matched to buys, oldest first.' },
  { id: 'fundamentals', label: 'EPS, P/E, P/B, P/S, EV/EBITDA, dividend yield', sources: ['tradingviewFundamentals'], how: 'Trailing 12 months.' },
  { id: 'profitability', label: 'ROE, ROCE, ROIC, ROA, margins', sources: ['tradingviewFundamentals'], how: 'Trailing where reported, else the last full year. ROCE is the last full year.' },
  { id: 'quality', label: 'Debt-to-equity, current ratio, free cash flow, Piotroski score, payout, beta', sources: ['tradingviewFundamentals'], how: 'Trailing where reported, else the last full year.' },
  { id: 'growth', label: 'Revenue, EPS and profit growth', sources: ['tradingviewFundamentals'], how: 'Trailing 12 months against the 12 months before.' },
  { id: 'momentum', label: '52-week range, returns, RSI, moving averages', sources: ['tradingview'], how: 'From traded prices.' },
  { id: 'sector', label: 'Sector, industry, market cap', sources: ['tradingviewFundamentals'] },
  { id: 'assetGroups', label: 'Stocks, ETFs, Commodities and Debt', sources: ['broker', 'tradingview'], how: 'A fund\'s ISIN, scanner type or broker file marks it as an ETF or mutual fund. Its name then decides the group: gold, silver or commodity goes to Commodities; bond, gilt, G-Sec, government securities, liquid, debt, treasury, T-bill, overnight, money market, a duration category, credit risk or floating rate goes to Debt. Hybrid and equity funds, and all others, stay as ETFs or Mutual funds.' },
  { id: 'groups', label: 'Market cap, momentum, quality and growth groups', sources: ['app', 'tradingviewFundamentals'], how: 'Rules listed below. These are the app\'s own labels, not ratings from any source.' },
];
