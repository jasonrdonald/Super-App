import { icon } from './icons.js';
import * as db from './db.js';
import { CONFIG } from './config.js';
import { shortAmounts, shortMoney } from './format.js';
import { CHANGE_PERIODS, ISSUE_LABEL, xirr, costHeldAt, baseSymbol, allActions, buildPositions, summarizePosition, positionQty, positionCost, summarizeAll, reconcile, basisResets, originalShares, splitTaken, cleanAccount, cleanTrade, cleanHoldingsFile, cleanAdjustment, cleanContract, cleanTransfer, cleanFee, cleanNote, cleanMarket } from './portfolio.js';
import { parseBrokerFile } from './portfolio-import.js';
import { KIND_LABEL, STRATEGY_NAMES, fnoContracts, fnoLegs, fnoStrategies, detectStrategy, estimateCapital, MARGIN_RATES, outerStatements, cleanFnoTrade, cleanFnoStatement, cleanFnoStrategy } from './fno.js';
import { stockQuotes, usQuotes, usdInr, stockEvents, monthlyPrices, indexValuations, monthEndValuations, sectorPes, fundMonths, fundQuote, fundCodes, fundNav, cryptoQuotes, cryptoStarts, listedSecurities, marketTickers, tickerHistory, marketStatus, BENCHMARKS, MARKET_TICKERS, indexMembers, firstPrice, EVENT_GAP_MS } from './market.js';
import { mergeMonths, applyPublicFiles, publicSummary, loadRepoFiles } from './public-data.js';
import { LABELS_PATH, FNO_NAME, setLabels, labelChips, labelsAsOf, labelCounts, isFno } from './stock-labels.js';
import { CORPORATE_ACTIONS } from './corporate-actions.js';
import { createMilestones } from './milestones.js';
import { reportHtml, printReport } from './portfolio-report.js';
import { workbookBlob } from './xlsx-write.js';
import { logImport, IMPORT_CATEGORIES, daysSince } from './import-log.js';
import { tickerFor, companyPart } from './tickers.js';
import { SOURCES, DATA_POINTS, BACKUP_FILES, BACKUP_CONTENTS, BACKUP_LEAVES_OUT, BACKUP_NEEDS_NOTHING } from './disclosures.js';
import { bucketsView, bucketsAction } from './buckets-view.js';
import { reconcileBuckets, rowBrokers, bucketByBroker, LEFT_OUT } from './yahoo.js';
import { STAGES, STAGE_KEYS, FACTORS, FACTOR_KEYS, METRIC_LABELS, SECTOR_LENSES, LENS_KEYS, settingsWith, lensOf, levelIn, lifecycleScore } from './lifecycle.js';
import { accountSummary, interestAhead } from './bank.js';
import { TAX_YEARS, SAVINGS_EXEMPT, LTCG_EXEMPT, ADVANCE_TAX_FROM, REGIMES, HEADS, HEAD_KEYS, incomeTax, marketTax, instalments, gainHead, slabBands, slabAt } from './tax.js';
import { GROUPINGS, setIndexMembers, bandOf, orderBands, RATING_SCALES, momentumRating, growthRating, valuationRating, profitabilityRating, verdictRating } from './ratings.js';

const KINDS = { stock: 'Stocks', mf: 'Mutual funds', crypto: 'Crypto' };
const BROKERS = ['Zerodha', 'HDFC Securities', 'Vested', 'Nippon MF', 'Aionion Capital', 'Zebpay', 'WazirX', 'Blockchain Wallet', 'Coinbase Wallet', 'Other'];
const FX_KEY = 'FX:USDINR';
const US_PREFIX = 'US:';
const CRYPTO_PREFIX = 'CR:';
const isTicker = s => /^[A-Z0-9&_-]+$/.test(s);
const HOME = '#/s/portfolio';
const QUOTE_MAX_AGE = 6 * 60 * 60 * 1000;
const EVENTS_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const EPS = 1e-6;

const COLUMNS = [
  { key: 'symbol', label: 'Ticker', text: true },
  { key: 'name', label: 'Stock name', text: true },
  { key: 'qty', label: 'Shares', f: v => qtyText(v) },
  { key: 'avg', label: 'Cost per share', f: v => perShare(v) },
  { key: 'price', label: 'Last price', f: v => perShare(v), src: 'price' },
  { key: 'cost', label: 'Total cost', f: v => money(v) },
  { key: 'value', label: 'Market value', f: v => money(v), src: 'price' },
  { key: 'dividends', label: 'Total div income', f: v => money(v), src: 'dividends', sub: r => yieldLine(r.yieldOnCost) },
  { key: 'dayPct', label: 'Day gain %', f: v => pct(v), tone: true, src: 'price' },
  { key: 'dayGain', label: 'Day gain', f: v => money(v, true), tone: true, src: 'price' },
  { key: 'gainPct', label: 'Total gain %', f: v => pct(v), tone: true, src: 'gain' },
  { key: 'gain', label: 'Total gain', f: v => money(v, true), tone: true, src: 'gain' },
  { key: 'xirr', label: 'XIRR', f: v => pct(v), tone: true, src: 'xirr' },
  { key: 'realizedPct', label: 'Realized gain %', f: v => pct(v), tone: true },
  { key: 'realized', label: 'Realized gain', f: v => money(v, true), tone: true },
];

const crores = v => {
  if (v == null) return '–';
  if (shown === 'USD') return `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(v / 1e9)}B`;
  return `₹${new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: 0 }).format(v / 1e7)} Cr`;
};
const ratio = v => (v == null ? '–' : v.toFixed(2));
const plainPct = v => (v == null ? '–' : `${v.toFixed(2)}%`);

// Added from the column chooser, in the groups it shows them.
const OPTIONAL = [
  { group: 'Size and sector', cols: [
    { key: 'sector', label: 'Sector', text: true, src: 'sector' },
    { key: 'industry', label: 'Industry', text: true, src: 'sector' },
    { key: 'marketCap', label: 'Market cap', f: crores, src: 'sector' },
  ] },
  { group: 'Dividends', cols: [
    { key: 'divYield', label: 'Dividend yield', f: plainPct, src: 'fundamentals' },
    { key: 'yieldOnCost', label: 'Yield on cost', f: plainPct, src: 'yieldOnCost' },
    { key: 'payout', label: 'Payout ratio', f: plainPct, src: 'quality' },
  ] },
  { group: 'Valuation', cols: [
    { key: 'eps', label: 'EPS', f: v => perShare(v), src: 'fundamentals' },
    { key: 'pe', label: 'P/E', f: ratio, src: 'fundamentals' },
    { key: 'pb', label: 'P/B', f: ratio, src: 'fundamentals' },
    { key: 'ps', label: 'P/S', f: ratio, src: 'fundamentals' },
    { key: 'evEbitda', label: 'EV/EBITDA', f: ratio, src: 'fundamentals' },
  ] },
  { group: 'Profitability', cols: [
    { key: 'roe', label: 'ROE', f: plainPct, src: 'profitability' },
    { key: 'roce', label: 'ROCE', f: plainPct, src: 'profitability' },
    { key: 'roic', label: 'ROIC', f: plainPct, src: 'profitability' },
    { key: 'roa', label: 'ROA', f: plainPct, src: 'profitability' },
    { key: 'grossMargin', label: 'Gross margin', f: plainPct, src: 'profitability' },
    { key: 'operatingMargin', label: 'Operating margin', f: plainPct, src: 'profitability' },
    { key: 'netMargin', label: 'Net margin', f: plainPct, src: 'profitability' },
  ] },
  { group: 'Quality', cols: [
    { key: 'debtEquity', label: 'Debt-to-equity', f: ratio, src: 'quality' },
    { key: 'currentRatio', label: 'Current ratio', f: ratio, src: 'quality' },
    { key: 'fcf', label: 'Free cash flow', f: crores, tone: true, src: 'quality' },
    { key: 'piotroski', label: 'Piotroski score', f: v => (v == null ? '–' : String(v)), src: 'quality' },
    { key: 'beta', label: 'Beta', f: ratio, src: 'quality' },
  ] },
  { group: 'Growth', cols: [
    { key: 'revenueGrowth', label: 'Revenue growth', f: v => pct(v), tone: true, src: 'growth' },
    { key: 'epsGrowth', label: 'EPS growth', f: v => pct(v), tone: true, src: 'growth' },
    { key: 'profitGrowth', label: 'Profit growth', f: v => pct(v), tone: true, src: 'growth' },
  ] },
  { group: 'Momentum', cols: [
    { key: 'pos52', label: '52-week range', f: (v, r) => (r.low52 == null ? '–' : `${perShare(r.low52)} – ${perShare(r.high52)}`), src: 'momentum' },
    { key: 'fromHigh', label: 'From 52-week high', f: v => pct(v), tone: true, src: 'momentum' },
    { key: 'perf1m', label: '1-month return', f: v => pct(v), tone: true, src: 'momentum' },
    { key: 'perf3m', label: '3-month return', f: v => pct(v), tone: true, src: 'momentum' },
    { key: 'perf6m', label: '6-month return', f: v => pct(v), tone: true, src: 'momentum' },
    { key: 'perf1y', label: '1-year return', f: v => pct(v), tone: true, src: 'momentum' },
    { key: 'rsi', label: 'RSI', f: ratio, src: 'momentum' },
    { key: 'vsSma200', label: 'Vs 200-day average', f: v => pct(v), tone: true, src: 'momentum' },
  ] },
];
const OPTIONAL_COLUMNS = OPTIONAL.flatMap(g => g.cols);

// The chosen columns stay after the standard ones, in chooser order.
const chosenColumns = () => {
  const picked = new Set(A.ls.get('pfColumns', ['divYield', 'pe', 'roe']));
  return OPTIONAL_COLUMNS.filter(c => picked.has(c.key));
};
const BROKERS_COLUMN = { key: 'brokers', label: 'Brokers', text: true, links: true };

// The table's basic view keeps only what changed: market value, the change over the
// chosen period and the total gain, each with its percentage. All columns shows the rest.
const tableView = () => (A.ls.get('pfTableView', 'basic') === 'all' ? 'all' : 'basic');
const changeAmount = (r, k) => {
  const c = r.changes?.[k];
  return c != null && typeof c === 'object' ? c.amount : c ?? (k === '1d' ? r.dayGain : null);
};
const changeColumn = () => {
  const k = changePeriod();
  return {
    key: 'periodChange', label: `Change · ${PERIOD_LABELS[k]}`, get: r => changeAmount(r, k), f: v => money(v, true, true), tone: true, src: 'change',
    sub: r => {
      const c = r.changes?.[k];
      if (c != null && typeof c === 'object') return c.pct == null ? '' : pct(c.pct);
      const a = changeAmount(r, k), base = r.value == null || a == null ? null : r.value - a;
      return base > 0 ? pct(a / base * 100) : '';
    },
  };
};
const basicColumns = () => [
  { ...COLUMNS[0], sub: r => (r.name && r.name !== r.symbol ? A.esc(r.name) : '') },
  { ...COLUMNS.find(c => c.key === 'value'), f: v => money(v, false, true) },
  changeColumn(),
  { ...COLUMNS.find(c => c.key === 'gain'), f: v => money(v, true, true), sub: r => (r.gainPct == null ? '' : pct(r.gainPct)) },
];
const columns = () => (tableView() === 'basic' ? basicColumns() : [...COLUMNS.slice(0, 2), ...(mergedPage ? [BROKERS_COLUMN] : []), ...COLUMNS.slice(2), ...chosenColumns()]);
// One icon button switches between the basic table and all columns.
const viewToggle = () => {
  const basic = tableView() === 'basic';
  const label = basic ? 'Show all columns' : 'Show the basic view';
  return `<button class="icon-btn pf-view-btn" data-act="pf-table-view" data-id="${basic ? 'all' : 'basic'}" aria-pressed="${!basic}" aria-label="${label}" title="${label}">${icon(basic ? 'expandH' : 'collapseH')}</button>`;
};
const valueOf = (col, r) => (col.get ? col.get(r) : r[col.key]);
const columnOf = key => columns().find(c => c.key === key) ?? COLUMNS[0];

const yieldLine = v => (v == null || v <= 0 ? '' : `${v.toFixed(2)}% on cost`);

const GROUPS = ['Stocks', 'ETFs', 'Commodities', 'Debt', 'Mutual funds', 'Crypto'];
const ASSETS = {
  equity: { label: 'Stocks & ETFs', groups: ['Stocks', 'ETFs'] },
  commodities: { label: 'Commodities', groups: ['Commodities'] },
  debt: { label: 'Debt', groups: ['Debt'] },
  mf: { label: 'Mutual funds', groups: ['Mutual funds'] },
};

const EVENT_LABEL = {
  buy: 'Bought', sell: 'Sold', split: 'Split', bonus: 'Bonus', merger: 'Merger', rename: 'Renamed',
  demerger: 'Demerger', dividend: 'Dividend', adjust: 'Broker adjustment', allot: 'Allotment', out: 'Moved out', arrive: 'Transferred in',
};

const ACTION_KINDS = new Set(['split', 'bonus', 'merger', 'rename', 'demerger', 'allot', 'adjust']);

const V = { sort: 'value', dir: -1, show: 'current', asset: 'all', q: '' };
const pickedBrokers = new Set();
let mergedPage = false;
const job = { running: false, done: 0, total: 0, failed: 0, what: '' };
let firstVisit = true;

let A;
export function initPortfolio(helpers) {
  A = helpers;
}

const cache = new Map();
const building = new Set();
const invalidate = () => cache.clear();

const accountById = id => A.S.brokerAccounts.find(a => a.id === id);
const accounts = () => [...A.S.brokerAccounts].sort((a, b) => a.createdAt - b.createdAt);
const holdingsOf = id => A.S.brokerHoldings.find(h => h.id === id);
const isIgnored = (account, symbol) => !!account.ignoreTickers?.includes(symbol);
const accountPath = id => `${HOME}/a/${id}`;

// The currency on screen: a broker's own on its pages, rupees on the main page.
let shown = CONFIG.currency;
const formatters = {
  [CONFIG.currency]: new Intl.NumberFormat(CONFIG.locale, { style: 'currency', currency: CONFIG.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};
// Whole units, for compact tables; dollars keep their cents.
const wholeFormatters = {
  [CONFIG.currency]: new Intl.NumberFormat(CONFIG.locale, { style: 'currency', currency: CONFIG.currency, maximumFractionDigits: 0 }),
  USD: formatters.USD,
};
const MASK = '••••••';
const isPrivate = () => A.ls.get('pfPrivate', false);

// Per-share figures are public prices, so privacy mode leaves them showing.
function perShare(v) {
  if (v == null) return '–';
  return formatters[shown].format(v);
}

function money(v, signed, whole) {
  if (v == null) return '–';
  if (isPrivate()) return MASK;
  const text = shortAmounts() ? shortMoney(v, shown) : (whole ? wholeFormatters : formatters)[shown].format(v);
  return signed && v > 0 ? `+${text}` : text;
}
const pct = v => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
// Coins can be far below one, where three decimals would show nothing.
const qtyText = v => (isPrivate() ? MASK : new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: Math.abs(v) < 1 ? 8 : 3 }).format(v));
const tone = v => (v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'down');
const day = s => A.fmt(new Date(`${s}T00:00:00`), { dateStyle: 'medium' });
// A time as its local yyyy-mm-dd.
const isoDay = t => { const d = new Date(t); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/* ---------- derived data ---------- */

const isUsd = account => account.currency === 'USD';
const fxRate = () => A.S.market.find(m => m.symbol === FX_KEY)?.price ?? null;

// Market data for an account's own market, under its plain symbols. US records
// are kept apart, as a ticker can mean different companies in each country.
const marketPrefix = account => (isUsd(account) ? US_PREFIX : account.kind === 'crypto' ? CRYPTO_PREFIX : '');

function marketFor(account) {
  const prefix = marketPrefix(account);
  if (!prefix) return A.S.market.filter(m => !m.symbol.includes(':'));
  return A.S.market.filter(m => m.symbol.startsWith(prefix)).map(m => ({ ...m, symbol: m.symbol.slice(prefix.length) }));
}

// Earn contracts still running. Their coins stay in holdings the whole time.
const lockedOf = (accountId, coin) => A.S.earnContracts.filter(c => c.accountId === accountId && c.coin === coin && c.status === 'Active');

function lockedLine(account, symbol) {
  const list = lockedOf(account.id, symbol);
  if (!list.length) return '';
  return list.map(c => `Locked in Earn: ${qtyText(c.principal)} ${c.coin} until ${day(c.maturity)} at ${c.rate}`).join(' · ');
}

/* ---------- transfers ---------- */

// A send stays a plain removal until it's linked to the account that received
// the coins. Then those coins arrive there with their original dates and cost.
const sends = () => A.S.trades.filter(t => t.side === 'out' && /^Sent/.test(t.note));
const transferOf = tradeId => A.S.transfers.find(x => x.tradeId === tradeId);
const coinsFeeOn = tradeId => A.S.brokerFees.filter(f => f.tradeId === tradeId).reduce((n, f) => n + f.qty, 0);
const outEvent = (accountId, coin, tradeId) => computed(accountById(accountId)).positions.get(coin)?.events.find(e => e.kind === 'out' && e.tradeId === tradeId);

function arrivals(account) {
  return A.S.transfers.filter(x => x.toAccountId === account.id && x.received > 0).flatMap(x => {
    const from = accountById(x.fromAccountId);
    // Coins sent back and forth can't be worked out from each other, so that link waits.
    if (!from || building.has(from.id)) return [];
    const sent = outEvent(from.id, x.coin, x.tradeId);
    if (!sent) return [];
    return [{ type: 'arrive', symbol: x.coin, date: x.date, lots: splitTaken(sent.taken, x.received).kept, source: `Transferred from ${from.name} on ${day(x.date)}` }];
  });
}

function quoteFor(symbol, rows, market) {
  const m = market.find(x => x.symbol === symbol);
  if (m?.price != null) return m;
  const file = rows.find(r => baseSymbol(r.symbol) === symbol);
  return file?.close ? { price: file.close, change: null } : null;
}

// A fund of gold or bonds isn't shares, and only its name says so. Miners are
// companies, so a gold miners ETF stays put, as do hybrids that part-hold debt.
function fundGroup(name, rest) {
  if (/\b(gold|silver|commodit(y|ies))\b/i.test(name) && !/\bminers?\b/i.test(name)) return 'Commodities';
  const debt = /\b(bonds?|gilt|g-?sec|government securities|liquid|debt|treasury|t-?bills?|overnight|money market|(ultra short|short|low|medium|long) duration|credit risk|floating rate|floater)\b/i;
  return debt.test(name) && !/\b(equity|hybrid|balanced)\b/i.test(name) ? 'Debt' : rest;
}

// ETFs trade like stocks, but every fund's ISIN starts with INF.
function grouper(account, rows, trades) {
  const known = new Map(rows.map(r => [baseSymbol(r.symbol), r]));
  trades.forEach(t => { if (!known.has(baseSymbol(t.symbol))) known.set(baseSymbol(t.symbol), t); });
  return symbol => {
    if (account.kind === 'crypto') return 'Crypto';
    const row = known.get(symbol);
    if (account.kind === 'mf' || row?.kind === 'mf') return 'Mutual funds';
    return row?.isin?.startsWith('INF') ? 'ETFs' : 'Stocks';
  };
}

// `skipResets` leaves out the in-between trades behind cost resets, for reports
// that want the long-held shares at their first cost.
function computed(account, skipResets = false) {
  const key = skipResets ? `${account.id}:skip` : account.id;
  if (cache.has(key)) return cache.get(key);
  building.add(account.id);
  const file = holdingsOf(account.id);
  const rows = file?.rows ?? [];
  const trades = A.S.trades.filter(t => t.accountId === account.id);
  const groupOf = grouper(account, rows, trades);
  const market = marketFor(account);
  const positions = buildPositions({
    trades,
    holdings: rows,
    market,
    own: [...A.S.portfolioActions.filter(a => a.accountId === account.id), ...arrivals(account)],
    fractional: isUsd(account),
    skipResets,
  });
  const lines = [...positions.values()]
    .filter(p => p.lots.length || p.realized.length || p.dividends || p.events.some(e => e.kind === 'allot'))
    .map(p => {
      const record = market.find(m => m.symbol === p.symbol);
      const f = record?.f ?? {};
      const raw = groupOf(p.symbol);
      // US tickers carry no ISIN, so the scanner says which are funds.
      const kind = raw === 'Stocks' && f.type === 'fund' ? 'ETFs' : raw;
      const mutualFund = kind === 'Mutual funds';
      const group = mutualFund || kind === 'ETFs' ? fundGroup(`${p.symbol} ${record?.name ?? ''}`, kind) : kind;
      // An ignored ticker counts for nothing now, but what it earned in the past still does.
      const ignored = isIgnored(account, p.symbol);
      const line = { ...(ignored ? summarizePosition({ ...p, lots: [] }, null) : summarizePosition(p, quoteFor(p.symbol, rows, market))), ...(ignored ? { ignored } : {}), group, mutualFund, name: record?.name ?? (mutualFund ? p.symbol : '') };
      const fileRow = rows.find(r => baseSymbol(r.symbol) === p.symbol);
      if (isUsd(account) && f.marketCap != null) line.capInr = f.marketCap * (fxRate() ?? 1);
      Object.assign(line, f, { sector: f.sector ?? (fileRow?.sector || undefined) });
      // The scanner reports a 0% payout for many companies that do pay dividends.
      if (!line.payout && line.divYield) line.payout = null;
      const { price, high52: high, low52: low, sma200 } = line;
      if (price != null && high != null) {
        line.fromHigh = (price / high - 1) * 100;
        line.pos52 = high > low ? (price - low) / (high - low) * 100 : null;
      }
      if (price != null && sma200) line.vsSma200 = (price / sma200 - 1) * 100;
      return line;
    })
    .filter(l => !l.ignored || l.soldCost || l.realized || l.dividends);
  const held = lines.filter(l => l.qty > EPS);
  const result = {
    positions, lines, held, dropped: positions.dropped,
    summary: summarizeAll(lines),
    recon: rows.length ? reconcile(positions, rows) : null,
  };
  cache.set(key, result);
  building.delete(account.id);
  return result;
}

const MONEY_FIELDS = ['cost', 'value', 'gain', 'dayGain', 'dividends', 'dividends12m', 'realized', 'soldCost'];

function inRupees(line, rate) {
  const out = { ...line };
  for (const key of MONEY_FIELDS) if (out[key] != null) out[key] *= rate;
  out.flows = (line.flows ?? []).map(f => ({ ...f, amount: f.amount * rate }));
  if (line.changes) out.changes = Object.fromEntries(Object.entries(line.changes).map(([k, v]) => [k, v == null ? null : v * rate]));
  return out;
}

export const portfolioTileText = () => {
  if (isPrivate()) return MASK;
  const value = portfolioTotal().value;
  return shortAmounts() ? shortMoney(value) : new Intl.NumberFormat(CONFIG.locale, { style: 'currency', currency: CONFIG.currency, maximumFractionDigits: 0 }).format(value);
};

// Everything in rupees. Without a rate, USD brokers can't be added in.
export function portfolioTotal() {
  const rate = fxRate();
  return summarizeAll(accounts().flatMap(a => {
    const { lines } = computed(a);
    if (!isUsd(a)) return lines;
    return rate ? lines.map(l => inRupees(l, rate)) : [];
  }));
}

// A USD line as a full table row in rupees, per-share figures included.
function rupeeRow(line, rate) {
  const out = inRupees(line, rate);
  for (const key of ['avg', 'price', 'eps', 'high52', 'low52', 'fcf']) if (out[key] != null) out[key] *= rate;
  return { ...out, marketCap: line.capInr ?? line.marketCap };
}

// One ticker's lines from several brokers as one row. Fundamentals are the same
// for all of them, so only what depends on the shares held is worked out again.
// A holding's age: the years of its first and last trade at the given brokers. Buys,
// sales and paid allotments, such as IPOs and rights issues, count; splits, bonuses,
// mergers, demergers, renames and transfers aren't trades. Active means a trade this year.
// A holding with no trades of its own that came from a demerger takes its parent's
// trades up to the demerger, the parent's own parent likewise, and is marked derived.
const isTrade = e => (e.kind === 'buy' || e.kind === 'sell' || e.kind === 'allot' && e.price > 0) && e.date;
function tradeSpan(owners, symbol, until = null, depth = 0) {
  const events = owners.flatMap(a => (computed(a).positions.get(symbol)?.events ?? []).map(e => ({ e, a })));
  let dates = events.filter(({ e }) => isTrade(e) && (!until || e.date <= until)).map(({ e }) => e.date);
  let parents = [];
  if (!dates.length && depth < 3) {
    for (const { e, a } of events.filter(({ e }) => e.kind === 'demerger' && e.from && e.qty > 0)) {
      const p = tradeSpan([a], e.from, e.date, depth + 1);
      if (!p) continue;
      dates.push(p.first, p.last);
      parents.push(e.from, ...p.parents);
    }
    parents = [...new Set(parents)];
  }
  if (!dates.length) return null;
  dates = dates.sort();
  const from = Number(dates[0].slice(0, 4)), to = Number(dates.at(-1).slice(0, 4));
  return { from, to, first: dates[0], last: dates.at(-1), active: to >= new Date().getFullYear(), parents };
}

// F&O and surveillance chips after a ticker, for Indian stocks only, as a US ticker
// or a coin can share a name with one.
const stockChips = (account, symbol) => (account && account.kind === 'stock' && !isUsd(account) ? labelChips(symbol) : '');

// The list behind the chips comes with the app and changes each trading day, so it's
// checked every few hours and kept for use offline.
const LABELS_MAX_AGE = 4 * 60 * 60 * 1000;
let labelsLoading = false;
let labelsCheckedAt = 0;
async function refreshLabels() {
  if (!labelsAsOf()) setLabels(A.ls.get('pfStockLabels', null));
  if (labelsLoading || Date.now() - labelsCheckedAt < LABELS_MAX_AGE) return;
  labelsLoading = true;
  try {
    const res = await fetch(LABELS_PATH, { cache: 'no-cache' });
    if (!res.ok) return;
    const fresh = await res.json();
    labelsCheckedAt = Date.now();
    if (fresh.asOf === labelsAsOf() || !setLabels(fresh)) return;
    A.ls.set('pfStockLabels', fresh);
    redraw();
  } catch {
    // Offline: the kept list stays, and the next visit tries again.
  } finally {
    labelsLoading = false;
  }
}

function ageMarker(owners, symbol) {
  const x = tradeSpan(owners, symbol);
  if (!x) return '';
  const years = x.from === x.to ? String(x.from) : `${x.from}–${x.to}`;
  const derived = x.parents.length > 0;
  const from = derived ? `Demerged from ${x.parents[0]}${x.parents.length > 1 ? `, itself from ${x.parents.slice(1).join(', ')}` : ''}, so these are the years of the parent's trades. ` : '';
  const tip = `${from}${x.active ? `Active: traded this year, last on ${x.last}` : `Older: no trades this year, last on ${x.last}`}`;
  const mark = derived ? icon('branch') : x.active ? '<span class="yb-live"></span>' : icon('archive');
  return ` <span class="yb-age ${x.active ? 'yb-active' : 'yb-old'}${derived ? ' yb-derived' : ''}" title="${A.esc(tip)}" aria-label="${A.esc(`${years}. ${tip}`)}" role="img">${mark}<span>${years}</span></span>`;
}

function mergeLines(held) {
  const lines = held.map(h => h.line);
  const row = { ...(lines.find(l => l.price != null) ?? lines[0]), holders: held.map(h => h.account), brokers: held.map(h => h.account.name).join(', ') };
  if (lines.length === 1) return row;
  const sum = key => lines.reduce((n, l) => n + (l[key] ?? 0), 0);
  for (const key of MONEY_FIELDS) row[key] = lines.every(l => l[key] == null) ? null : sum(key);
  const pricedCost = lines.filter(l => l.gain != null).reduce((n, l) => n + l.cost, 0);
  row.qty = sum('qty');
  row.avg = row.qty > EPS ? row.cost / row.qty : 0;
  row.flows = lines.flatMap(l => l.flows ?? []);
  row.xirr = xirr(row.flows);
  row.gainPct = row.gain != null && pricedCost > 0 ? row.gain / pricedCost * 100 : null;
  row.realizedPct = row.soldCost > 0 ? row.realized / row.soldCost * 100 : null;
  row.yieldOnCost = row.cost > 0 ? row.dividends12m / row.cost * 100 : null;
  return row;
}

// Every picked broker's lines in rupees, one row a ticker. Markets stay apart, as
// a ticker can mean different things in each. No rate leaves USD brokers out.
function consolidatedLines(list = accounts()) {
  const rate = fxRate();
  const picked = list.filter(a => pickedBrokers.has(a.id));
  const byTicker = new Map();
  for (const account of (picked.length ? picked : list).filter(a => !isUsd(a) || rate)) {
    for (const line of computed(account).lines) {
      const key = marketPrefix(account) + line.symbol;
      byTicker.set(key, [...(byTicker.get(key) ?? []), { account, line: isUsd(account) ? rupeeRow(line, rate) : line }]);
    }
  }
  return [...byTicker.values()].map(mergeLines);
}

// Each broker's positions, events and corporate actions, for the Yahoo buckets to
// check against. US amounts convert to rupees with `rate`.
export function bucketSources() {
  return accounts().map(a => {
    const c = computed(a);
    return {
      account: { id: a.id, name: a.name, kind: a.kind },
      market: isUsd(a) ? 'US' : a.kind === 'crypto' ? 'CR' : a.kind === 'mf' ? 'MF' : 'IN',
      rate: isUsd(a) ? fxRate() : 1,
      positions: [...c.positions.values()], lines: c.lines, actions: allActions(marketFor(a)), ignore: [...(a.bucketIgnore ?? []), ...(a.ignoreTickers ?? [])], skipped: a.ignoreTickers ?? [],
    };
  });
}

export const portfolioNav = () => [
  { id: 'home', name: 'Overview', icon: 'pie', href: HOME },
  { id: 'consolidated', name: 'Consolidated', icon: 'list', href: `${HOME}/consolidated` },
  { id: 'reports', name: 'Reports', icon: 'file', href: `${HOME}/reports` },
  { id: 'analysis', name: 'Portfolio analysis', icon: 'chart', href: `${HOME}/analysis` },
  { id: 'fundamental', name: 'Fundamental analysis', icon: 'sigma', href: `${HOME}/fundamental` },
  { id: 'transfers', name: 'Transfers', icon: 'swap', href: `${HOME}/transfers` },
  { id: 'buckets', name: 'Yahoo buckets', icon: 'columns', href: `${HOME}/buckets` },
  ...(accounts().length ? [{ id: 'brokers', name: 'Brokers', icon: 'briefcase', children: accounts().filter(isListed).map(a => ({ id: a.id, name: a.name, icon: a.kind === 'crypto' ? 'cloud' : a.kind === 'mf' ? 'chart' : 'card', href: accountPath(a.id) })) }] : []),
  { id: 'imports', name: 'Data imports', icon: 'clock', href: `${HOME}/imports`, foot: true },
  { id: 'data', name: 'Data sources', icon: 'settings', href: `${HOME}/data`, foot: true },
  { id: 'disclosure', name: 'Data disclosure', icon: 'info', href: `${HOME}/disclosure`, foot: true },
];

export function portfolioRouteValid(r) {
  if (['home', 'add', 'reports', 'analysis', 'fundamental', 'transfers', 'consolidated', 'buckets', 'data', 'imports', 'disclosure'].includes(r.page)) return true;
  if (r.page === 'index') return MARKET_TICKERS.some(x => x.id === r.tab);
  if (!accountById(r.id)) return false;
  if (r.page === 'stock') return !!computed(accountById(r.id)).positions.get(r.symbol);
  return ['account', 'reconcile', 'trade'].includes(r.page);
}

/* ---------- market refresh ---------- */

function saveMarket(symbol, patch) {
  const rec = A.S.market.find(m => m.symbol === symbol) ?? { symbol };
  if (!A.S.market.includes(rec)) A.S.market.push(rec);
  Object.assign(rec, patch);
  return rec;
}

function showStatus() {
  const el = A.$('#pf-status');
  if (el) el.innerHTML = statusLine();
}

function redraw() {
  invalidate();
  const r = A.S.route;
  if (r?.name !== 'portfolio' || ['add', 'trade'].includes(r.page) || A.$('#modal').open) return;
  if (document.activeElement?.matches('input')) return showStatus();
  const scroller = A.$('.scroll');
  const top = scroller?.scrollTop ?? 0;
  const tableLeft = A.$('.holdings-wrap')?.scrollLeft ?? 0;
  A.refresh();
  if (A.$('.scroll')) A.$('.scroll').scrollTop = top;
  if (A.$('.holdings-wrap')) A.$('.holdings-wrap').scrollLeft = tableLeft;
}

async function refreshQuotes() {
  const stock = new Set(), funds = new Map(), coins = new Set(), us = new Set();
  for (const a of accounts()) {
    if (isUsd(a)) {
      computed(a).lines.forEach(l => { if (!l.ignored) us.add(l.symbol); });
      continue;
    }
    const rows = holdingsOf(a.id)?.rows;
    for (const line of computed(a).lines) {
      if (line.ignored) continue;
      const open = line.qty > EPS;
      // A fund the broker no longer lists was probably redeemed, so it isn't valued.
      const listed = !rows || rows.some(r => baseSymbol(r.symbol) === line.symbol);
      if (line.group === 'Crypto') { if (open) coins.add(line.symbol); }
      else if (line.mutualFund) { if (open && listed) funds.set(line.symbol, line.symbol); }
      // Sold stocks are looked up too, for their names.
      else if (isTicker(line.symbol)) stock.add(line.symbol);
    }
  }
  const t = Date.now();
  const changed = [];
  const apply = (symbol, q) => changed.push(saveMarket(symbol, { ...q, quotedAt: t }));
  if (stock.size) {
    const years = [];
    (await stockQuotes([...stock])).forEach(({ epsYears, ...q }, s) => {
      apply(s, q);
      if (Object.keys(epsYears).length) years.push({ symbol: epsKey(s), months: Object.fromEntries(Object.entries(epsYears).map(([k, eps]) => [k, [eps, 0]])), at: t });
    });
    const ids = new Set(years.map(m => m.symbol));
    A.S.priceMonths = [...A.S.priceMonths.filter(m => !ids.has(m.symbol)), ...years];
    await db.putMany('priceMonths', years);
  }
  if (us.size) {
    (await usQuotes([...us])).forEach((q, s) => apply(US_PREFIX + s, q));
    const rate = await usdInr();
    if (rate) apply(FX_KEY, { price: rate });
  }
  if (coins.size) {
    // The week, month and year come with the price. The 6M and YTD starts need a call per
    // coin, which the free service limits, so they're kept a day and filled a few at a time.
    const kept = s => A.S.market.find(m => m.symbol === CRYPTO_PREFIX + s);
    const quotes = await cryptoQuotes([...coins]);
    quotes.forEach((q, s) => {
      const old = kept(s);
      const long = old?.longAt > t - 864e5 ? { '6m': old.starts?.['6m'], ytd: old.starts?.ytd } : {};
      apply(CRYPTO_PREFIX + s, { ...q, starts: { ...q.starts, ...Object.fromEntries(Object.entries(long).filter(([, v]) => v)) }, longAt: old?.longAt });
    });
    for (const [s, q] of quotes) {
      if (!q.coinId || kept(s)?.longAt > t - 864e5) continue;
      const long = await cryptoStarts(q.coinId);
      if (!long) break;
      saveMarket(CRYPTO_PREFIX + s, { starts: { ...kept(s).starts, ...long }, longAt: t });
      await new Promise(done => setTimeout(done, 1500));
    }
  }
  const fileRow = name => A.S.brokerHoldings.flatMap(h => h.rows).find(x => baseSymbol(x.symbol) === name);
  for (const name of funds.keys()) {
    const isin = fileRow(name)?.isin || A.S.trades.find(t => t.symbol === name)?.isin;
    const known = A.S.market.find(m => m.symbol === name)?.schemeCode;
    const code = known ?? (isin ? (await fundCodes().catch(() => new Map())).get(isin) : null);
    if (code) {
      const q = await fundNav(code).catch(() => null);
      if (q) apply(name, { ...q, schemeCode: code });
      continue;
    }
    // Fund names vary, so a NAV far from the last known price is the wrong plan.
    const lastTrade = A.S.trades.filter(t => t.symbol === name).reduce((a, t) => (!a || t.date > a.date ? t : a), null);
    const near = fileRow(name)?.close || lastTrade?.price;
    const q = await fundQuote(name, near).catch(() => null);
    if (q && (!near || Math.abs(q.price - near) / near < 0.2)) apply(name, q);
  }
  if (t - (A.S.market.find(m => m.symbol === benchmarkKey('nifty50'))?.quotedAt ?? 0) > QUOTE_MAX_AGE) {
    const closes = await indexValuations().catch(() => null);
    for (const [id, name] of Object.entries(NSE_INDICES)) {
      const row = closes?.get(name);
      if (row?.close != null) apply(benchmarkKey(id), { price: row.close, name, f: { pe: row.pe, pb: row.pb, divYield: row.divYield, asOf: row.date } });
    }
  }
  if (t - (A.S.market.find(m => m.symbol === SECTOR_PE_KEY)?.quotedAt ?? 0) > QUOTE_MAX_AGE) {
    const sectors = await sectorPes().catch(() => null);
    if (sectors) apply(SECTOR_PE_KEY, { price: 0, name: 'Median P/E by sector', f: sectors });
  }
  await db.putMany('market', changed);
  A.ls.set('pfQuotedAt', t);
  const kinds = changed.reduce((n, m) => {
    const k = m.symbol === FX_KEY ? 'USD rate' : m.symbol.startsWith(US_PREFIX) ? 'US stocks' : m.symbol.startsWith(CRYPTO_PREFIX) ? 'coins' : m.symbol.startsWith('IX:') ? 'index figures' : m.schemeCode ? 'fund NAVs' : 'Indian stocks';
    n[k] = (n[k] ?? 0) + 1;
    return n;
  }, {});
  if (changed.length) logImport({ category: 'public', source: 'Prices', what: 'Latest prices', points: changed.length, detail: Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', '), dataTo: isoDay(t) });
  return changed.length;
}

/* ---------- market strip: benchmark indices, coins and gold ---------- */

// Kept with the rest of the public data, and fetched at most once an hour.
const tickerKey = id => `IX:live:${id}`;
const TICKERS_MAX_AGE = 60 * 60 * 1000;
let tickersLoading = false;
let tickersTimer = null;
let statusTimer = null;

async function refreshTickers() {
  // While a page with the strip stays open, it checks back every few minutes for the next hour's data.
  tickersTimer ??= setInterval(() => { if (document.visibilityState === 'visible' && A.$('.pf-tickers')) refreshTickers(); }, 5 * 60 * 1000);
  statusTimer ??= setInterval(showMarketStatus, 30 * 1000);
  const t = Date.now();
  const last = A.ls.get('pfTickersAt', 0);
  const ids = MARKET_TICKERS.map(x => x.id).join();
  // Sooner than the hour when the strip has gained a ticker, or when an exchange has
  // opened since, as only fresh quotes tell a holiday.
  const opened = ['in', 'us'].some(m => last < (exchangeStatus(m)?.since ?? 0));
  if (tickersLoading || (t - last < TICKERS_MAX_AGE && A.ls.get('pfTickersIds', '') === ids && !opened)) return;
  tickersLoading = true;
  try {
    // The coins' 6M and YTD need a call each that the free service limits, so they're kept a day.
    const kept = id => A.S.market.find(m => m.symbol === tickerKey(id));
    const coinLong = MARKET_TICKERS.some(x => x.coin && !(kept(x.id)?.longAt > t - 864e5));
    const quotes = await marketTickers({ coinLong });
    const changed = [];
    quotes.forEach(({ long, ...q }, id) => {
      const old = kept(id);
      const fresh = long || !old?.longAt || old.longAt < t - 864e5;
      const perf = fresh ? q.perf : { '6m': old.perf?.['6m'], ytd: old.perf?.ytd, ...q.perf };
      const name = MARKET_TICKERS.find(x => x.id === id).name;
      changed.push(saveMarket(tickerKey(id), { ...q, perf, name, quotedAt: t, ...(long ? { longAt: t } : {}) }));
    });
    await db.putMany('market', changed);
    A.ls.set('pfTickersAt', t);
    A.ls.set('pfTickersIds', ids);
    logImport({ category: 'public', source: 'Markets strip', what: 'Index, coin and gold levels', points: changed.length, detail: changed.map(m => m.name).join(', '), dataTo: isoDay(t) });
    fillAllStarts();
    if (A.$('.pf-tickers')) redraw();
  } catch {
    // Left as it was; the next visit tries again.
  } finally {
    tickersLoading = false;
  }
}

// TradingView gives most indices' change since launch; Midcap 150 and the coins take
// their first monthly price from Yahoo instead, once, as it never changes.
let allLoading = false;
async function fillAllStarts() {
  if (allLoading) return;
  const due = MARKET_TICKERS.filter(x => x.yahooAll && !(A.S.market.find(m => m.symbol === tickerKey(x.id))?.allStart > 0));
  if (!due.length) return;
  allLoading = true;
  try {
    for (const x of due) {
      const first = await firstPrice(...x.yahooAll).catch(() => null);
      if (!first) continue;
      await db.put('market', saveMarket(tickerKey(x.id), { allStart: first.price, allFrom: first.month }));
    }
    if (A.$('.pf-tickers')) redraw();
  } finally {
    allLoading = false;
  }
}

// The strip of benchmark levels with their change over the chosen period. `markets`
// picks Indian, US or crypto tickers; all of them when left out.
// Changes since launch run to thousands of percent, so those drop the decimals.
const bigPct = v => (Math.abs(v) >= 1000 ? `${v > 0 ? '+' : '-'}${new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: 0 }).format(Math.abs(v))}%` : pct(v));

const MARKET_GROUPS = [
  { id: 'in', label: 'India' },
  { id: 'us', label: 'US' },
  { id: 'crypto', label: 'Crypto' },
];

// A small flag, or a coin for crypto, drawn inline so it looks the same everywhere.
const MARKET_MARK = {
  in: '<svg class="pf-flag" viewBox="0 0 18 12" aria-hidden="true"><rect width="18" height="4" fill="#FF9933"/><rect y="4" width="18" height="4" fill="#fff"/><rect y="8" width="18" height="4" fill="#138808"/><circle cx="9" cy="6" r="1.5" fill="none" stroke="#000080" stroke-width=".6"/></svg>',
  us: '<svg class="pf-flag" viewBox="0 0 18 12" aria-hidden="true"><rect width="18" height="12" fill="#fff"/><path d="M0 0h18M0 1.85h18M0 3.7h18M0 5.55h18M0 7.4h18M0 9.25h18M0 11.1h18" stroke="#B22234" stroke-width=".92" transform="translate(0 .46)"/><rect width="8" height="6.5" fill="#3C3B6E"/></svg>',
  crypto: '<svg class="pf-flag pf-coin" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.6" fill="#F7931A"/><text x="6" y="8.6" text-anchor="middle" font-size="7.5" font-weight="700" fill="#fff" font-family="system-ui,sans-serif">₿</text></svg>',
};

const indexPath = id => `${HOME}/index/${id}`;
// Gold sits only in the strip: no broker or holding belongs to it.
const TICKER_GROUPS = [...MARKET_GROUPS, { id: 'gold', label: 'Gold' }];
const GOLD_MARK = '<svg class="pf-flag pf-bar" viewBox="0 0 18 12" aria-hidden="true"><path d="M4.5 1.5h9L17 10.5H1z" fill="#E3B341"/><path d="M4.5 1.5h9l1.2 3H3.3z" fill="#F6D77A"/></svg>';

// Whether a market's exchange is open, from the clock there and the last quotes.
function exchangeStatus(market) {
  const quote = MARKET_TICKERS.filter(x => x.market === market && x.tv).map(x => A.S.market.find(m => m.symbol === tickerKey(x.id))).filter(m => m?.session).sort((a, b) => b.quotedAt - a.quotedAt)[0];
  return marketStatus(market, quote);
}
const clockText = min => `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, '0')} ${min < 720 ? 'AM' : 'PM'}`;
const statusText = s => `${s.exchange} ${s.open ? 'open' : s.special ? 'closed for a holiday or an early close' : 'closed'} · ${clockText(s.minutes)} there now · trades Mon–Fri, ${clockText(s.opens)} to ${clockText(s.closes)} ${s.label}`;
// A green dot while open, a moon while closed, so it reads without colour too.
const statusMark = s => `<svg class="pf-mk-status ${s.open ? 'is-open' : 'is-closed'}" viewBox="0 0 12 12" role="img" aria-label="${s.open ? 'Market open' : 'Market closed'}">${s.open ? '<circle cx="6" cy="6" r="4"/>' : '<path d="M10.3 7.6A4.8 4.8 0 0 1 4.4 1.7a4.8 4.8 0 1 0 5.9 5.9z"/>'}</svg>`;

// Keeps the marks right as exchanges open and close, without redrawing the strip,
// which would start the marquee over.
function showMarketStatus() {
  if (document.visibilityState !== 'visible') return;
  for (const market of ['in', 'us']) {
    const s = exchangeStatus(market);
    document.querySelectorAll(`.pf-ticker.pf-mk-${market}`).forEach(el => {
      const mark = el.querySelector('.pf-mk-status');
      if (mark && mark.classList.contains('is-open') !== s.open) mark.outerHTML = statusMark(s);
      el.title = `${el.dataset.title} · ${statusText(s)}`;
    });
  }
}

// The strip rolls until it's clicked, tapped or swiped, then stays put for swiping by
// hand until Play. Rolling is an animation and paused is a plain scroller, so the
// place carries over between them, and through redraws, which used to start it over.
const mq = { held: false, pos: 0, where: null };
const keepMarquee = () => { if (mq.where) mq.pos = mq.where(); };
function mountMarquee() {
  const box = A.$('.pf-marquee');
  const button = A.$('#pf-mq');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const track = box.firstElementChild;
  const width = () => track.firstElementChild.getBoundingClientRect().width;
  if (!width()) return;
  // A phone shows only about three cards at once, so it rolls faster there.
  const time = width() / (innerWidth < 600 ? 32 : 14) * 1000;
  box.style.setProperty('--mq-time', `${time}ms`);
  const anim = () => track.getAnimations()[0];
  mq.where = () => {
    if (!box.isConnected) return mq.pos;
    return mq.held ? box.scrollLeft % width() : ((anim()?.currentTime ?? 0) % time) / time * width();
  };
  // Kept near the middle of the two sets, so there's a full round of cards either way.
  const centre = pos => {
    const x = pos % width();
    const to = x < width() / 2 ? x + width() : x;
    if (Math.abs(box.scrollLeft - to) > 1) box.scrollLeft = to;
  };
  const show = () => {
    box.classList.toggle('is-held', mq.held);
    if (mq.held) centre(mq.pos);
    else {
      box.scrollLeft = 0;
      const a = anim();
      if (a) a.currentTime = mq.pos / width() * time;
    }
    const label = mq.held ? 'Play the strip' : 'Pause the strip';
    button.innerHTML = icon(mq.held ? 'play' : 'pause');
    button.title = label;
    button.setAttribute('aria-label', label);
  };
  const set = held => {
    if (mq.held === held) return;
    mq.pos = mq.where();
    mq.held = held;
    show();
  };
  show();
  button.addEventListener('click', () => set(!mq.held));

  // The tap or click that pauses it doesn't also open a graph; the next one does.
  let touch = null, pausedByTouch = false, idle;
  box.addEventListener('touchstart', e => {
    pausedByTouch = !mq.held;
    set(true);
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  const lift = e => {
    const t = e.changedTouches[0];
    const start = touch;
    touch = null;
    // Scrolling the page past the strip isn't meant to stop it.
    const dx = Math.abs(t.clientX - start.x), dy = Math.abs(t.clientY - start.y);
    if (pausedByTouch && dy > 10 && dy > dx) set(false);
  };
  box.addEventListener('touchend', lift, { passive: true });
  box.addEventListener('touchcancel', lift, { passive: true });
  box.addEventListener('click', e => {
    // Enter on a focused card, or opening one in a new tab, goes straight through.
    if (!e.detail || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!mq.held) set(true);
    else if (!pausedByTouch) return;
    pausedByTouch = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  box.addEventListener('wheel', e => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) set(true); }, { passive: true });
  box.addEventListener('focusin', e => {
    if (mq.held || !e.target.matches(':focus-visible')) return;
    set(true);
    e.target.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
  box.addEventListener('scroll', () => {
    clearTimeout(idle);
    idle = setTimeout(() => { if (mq.held && !touch && box.isConnected) centre(box.scrollLeft); }, 250);
  }, { passive: true });
  // Leaving the page gives no warning, so the place is noted as it rolls.
  const note = setInterval(() => (box.isConnected ? keepMarquee() : clearInterval(note)), 1000);
}

function tickerStrip(markets) {
  keepMarquee();
  const k = changePeriod();
  const list = MARKET_TICKERS.filter(x => !markets || markets.includes(x.market));
  if (!list.length) return '';
  const level = new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  const rupees = new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: 0 });
  const card = x => {
    const m = A.S.market.find(r => r.symbol === tickerKey(x.id));
    const p = !m ? null : k === '1d' ? m.changePct : k === 'all' && m.perf?.all == null && m.allStart > 0 && m.price ? (m.price / m.allStart - 1) * 100 : m.perf?.[k];
    const value = m?.price == null ? '–' : x.market === 'crypto' || x.market === 'gold' ? `₹${rupees.format(m.price)}` : level.format(m.price);
    const title = A.esc(`${x.name} · ${TICKER_GROUPS.find(g => g.id === x.market)?.label ?? ''}`);
    const s = exchangeStatus(x.market);
    return `<a class="pf-ticker pf-mk-${x.market}" href="${indexPath(x.id)}" data-title="${title}" title="${title}${s ? ` · ${statusText(s)}` : ''}"><span class="pf-ticker-name">${x.market === 'gold' ? GOLD_MARK : MARKET_MARK[x.market] ?? ''}<span>${A.esc(x.short ?? x.name)}</span>${s ? statusMark(s) : ''}</span><span class="pf-ticker-value">${value}</span>
      <span class="pf-ticker-change ${tone(p)}">${p == null ? (m ? `No ${PERIOD_LABELS[k]} yet` : 'Not loaded') : bigPct(p)}</span></a>`;
  };
  // Each market in its own row, under its name when more than one shows.
  const groups = TICKER_GROUPS.map(g => ({ ...g, items: list.filter(x => x.market === g.id) })).filter(g => g.items.length);
  // Each row rolls as a marquee: the cards twice over, so the loop is seamless,
  // the copy hidden from screen readers. A click, tap or swipe pauses it (see
  // mountMarquee), and it stands still when you ask for reduced motion.
  // A short row repeats its cards until a set is wide enough to fill the screen,
  // and the time grows with the set, so every row rolls at the same pace.
  const marquee = items => {
    // The first chip of each market starts a group, set apart by a wider gap.
    const one = items.map((x, i) => card(x).replace('class="pf-ticker ', `class="pf-ticker${i && items[i - 1].market !== x.market || (i === 0 && items.at(-1).market !== x.market) ? ' pf-mk-first' : ''} `)).join('');
    const times = Math.max(1, Math.ceil(16 / items.length));
    const extra = one.replace(/<a class="pf-ticker\b/g, '<a aria-hidden="true" tabindex="-1" class="pf-ticker');
    const set = one + extra.repeat(times - 1);
    return `<div class="pf-ticker-row pf-marquee"><div class="pf-marquee-track">
      <div class="pf-marquee-set">${set}</div><div class="pf-marquee-set" aria-hidden="true">${extra.repeat(times)}</div></div></div>`;
  };
  // All markets roll together in one marquee, India first, then US, crypto and gold.
  // Only rolls when it shows more than one market; a broker's own market stays still.
  const rows = groups.length > 1 ? marquee(groups.flatMap(g => g.items)) : `<div class="pf-ticker-row">${groups[0].items.map(card).join('')}</div>`;
  const at = A.ls.get('pfTickersAt', 0);
  const title = groups.length === 1 ? groups[0].label : 'Markets';
  const span = k === 'all' ? 'All, since launch' : PERIOD_LABELS[k];
  return `<section class="pf-tickers" aria-label="${title}">
    <div class="pf-tickers-head"><h2 class="small-head">${title}${info('tickers')}${groups.length > 1 ? '<button class="icon-btn sm" id="pf-mq"></button>' : ''}</h2><span class="muted small">${span} · ${at ? `updated ${A.relDate(at)}, hourly` : 'loads hourly'}</span></div>
    ${rows}
  </section>`;
}

/* ---------- one index's graph ---------- */

const INDEX_RANGES = { '1d': '1D', '5d': '5D', '1m': '1M', '6m': '6M', ytd: 'YTD', '1y': '1Y', '5y': '5Y' };
// Which download each range is cut from, and how long that download stays fresh.
const RANGE_SPAN = { '1d': '1d', '5d': '5d', '1m': '1y', '6m': '1y', ytd: '1y', '1y': '1y', '5y': '5y' };
const SPAN_MAX_AGE = { '1d': 5 * 60e3, '5d': 30 * 60e3, '1y': 6 * 36e5, '5y': 24 * 36e5 };
const historyBusy = new Set();
const historyFailed = new Map();
// Also in memory, so a full device storage doesn't mean loading again and again.
const historyKept = new Map();
const historyOf = key => historyKept.get(key) ?? A.ls.get(key, null);
const historyKey = (id, span) => `pfIxHist:${id}:${span}`;

async function loadHistory(ticker, span) {
  const key = historyKey(ticker.id, span);
  if (historyBusy.has(key) || Date.now() - (historyFailed.get(key) ?? 0) < 60e3) return;
  if (Date.now() - (historyOf(key)?.at ?? 0) < SPAN_MAX_AGE[span]) return;
  historyBusy.add(key);
  try {
    const got = await tickerHistory(ticker, span);
    historyKept.set(key, { ...got, at: Date.now() });
    A.ls.set(key, historyKept.get(key));
    historyFailed.delete(key);
  } catch {
    historyFailed.set(key, Date.now());
  } finally {
    historyBusy.delete(key);
  }
  const r = A.S.route;
  if (r?.page === 'index' && r.tab === ticker.id) indexView(r);
}

// The points a range shows, starting from the last price at or before it began: the
// previous close for 1D, a week ago for 5D, as in the strip.
function rangePoints({ points, zone }, range, market) {
  const last = points.at(-1)[0];
  const dayIn = t => new Date(t * 1000).toLocaleDateString('en-CA', { timeZone: zone });
  let from;
  if (range === '1d') from = STOCK_MARKETS.includes(market) ? points.find(p => dayIn(p[0]) === dayIn(last))[0] - 1 : last - 86400;
  else if (range === '5d') from = last - 7 * 86400;
  else {
    const d = new Date(last * 1000);
    const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
    const back = months => { const t = new Date(Date.UTC(y, m - months, 1)); t.setUTCDate(Math.min(day, new Date(Date.UTC(y, m - months + 1, 0)).getUTCDate())); return t.getTime() / 1000 + 86399; };
    from = { '1m': () => back(1), '6m': () => back(6), ytd: () => Date.UTC(y, 0, 1) / 1000 - 1, '1y': () => back(12), '5y': () => back(60) }[range]();
  }
  const start = points.findLastIndex(p => p[0] <= from);
  return points.slice(Math.max(start, 0));
}
const STOCK_MARKETS = ['in', 'us'];

function indexView(r) {
  const x = MARKET_TICKERS.find(t => t.id === r.tab);
  const saved = A.ls.get('pfIxRange', '1d');
  const range = INDEX_RANGES[saved] ? saved : '1d';
  const span = RANGE_SPAN[range], key = historyKey(x.id, span);
  const quote = A.S.market.find(m => m.symbol === tickerKey(x.id));
  const rupee = x.market === 'crypto' || x.market === 'gold';
  const nf = new Intl.NumberFormat(CONFIG.locale, rupee ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const price = v => `${rupee ? '₹' : ''}${nf.format(v)}`;
  const kept = historyOf(key);
  let points = kept?.points?.length > 1 ? rangePoints(kept, range, x.market) : null;
  // Gold's line has the shape of the US contract in rupees. It ends at the MCX price and,
  // where MCX's own change over the range is known, starts where that change puts it.
  const mcx = x.inRupees ? quote?.perf?.[range] : null;
  if (x.inRupees && points && quote?.price > 0) {
    const [t0, t1] = [points[0][0], points.at(-1)[0]];
    const end = quote.price / points.at(-1)[1];
    const start = mcx == null ? end : quote.price / (1 + mcx / 100) / points[0][1];
    points = points.map(([t, v]) => [t, v * (start + (end - start) * (t - t0) / (t1 - t0))]);
  }
  // The day's last 5-minute price isn't the official close, so 1D starts from the close
  // behind the strip's own change, once the strip has loaded during that day's trading.
  if (range === '1d' && points && STOCK_MARKETS.includes(x.market) && quote?.changePct != null && quote.price > 0 && (quote.quotedAt ?? 0) > (points[1][0] + 1200) * 1000) {
    points = [[points[0][0], quote.price / (1 + quote.changePct / 100)], ...points.slice(1)];
  }
  loadHistory(x, span);
  const busy = historyBusy.has(key);
  const s = exchangeStatus(x.market);
  const first = points?.[0][1], last = points?.at(-1)[1];
  const change = points ? last - first : null, share = points ? change / first * 100 : null;
  const values = points?.map(p => p[1]) ?? [];
  const zone = STOCK_MARKETS.includes(x.market) ? kept?.zone : undefined;
  const when = (t, opts) => new Intl.DateTimeFormat(CONFIG.locale, { timeZone: zone, ...opts }).format(new Date(t * 1000));
  const full = t => (['1d', '5d'].includes(range) ? when(t, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : `${range === '5y' ? 'Week of ' : ''}${when(t, { day: 'numeric', month: 'short', year: 'numeric' })}`);
  const tick = t => when(t, range === '1d' ? { hour: 'numeric' } : range === '5d' || range === '1m' ? { day: 'numeric', month: 'short' } : range === '5y' ? { year: 'numeric' } : { month: 'short', year: '2-digit' });
  const startNote = range === '1d' ? (s ? 'from the previous close' : 'over the last 24 hours') : `from ${points ? full(points[0][0]) : ''}`;
  A.view.innerHTML = `${hero(x.name, s ? statusText(s) : TICKER_GROUPS.find(g => g.id === x.market).label, HOME)}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="pf-sort rt-group-row"><label for="ix-pick">Index</label>
        <select class="select" id="ix-pick">${TICKER_GROUPS.map(g => `<optgroup label="${g.label}">${MARKET_TICKERS.filter(t => t.market === g.id).map(t => `<option value="${t.id}"${t === x ? ' selected' : ''}>${A.esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="seg pf-assets pf-tabs ix-ranges" role="group" aria-label="Period">${Object.entries(INDEX_RANGES).map(([k, label]) => `<button data-ix-range="${k}" aria-pressed="${k === range}">${label}</button>`).join('')}</div>
      <div class="stats four">
        ${stat('Latest', points ? price(last) : quote?.price != null ? price(quote.price) : '–', points ? full(points.at(-1)[0]) : '')}
        ${stat(`Change · ${INDEX_RANGES[range]}`, share == null ? '–' : pct(share), points ? `${change > 0 ? '+' : change < 0 ? '-' : ''}${price(Math.abs(change))} ${startNote}` : '', tone(share))}
        ${stat('High', points ? price(Math.max(...values)) : '–', 'Of the prices graphed')}
        ${stat('Low', points ? price(Math.min(...values)) : '–', 'Of the prices graphed')}
      </div>
      <section class="panel"><h2>${A.esc(x.short ?? x.name)} · ${INDEX_RANGES[range]}${info('indexGraph')}</h2>
        ${points ? `<div class="pf-chart ix-chart ${change < 0 ? 'down' : 'up'}" role="img" aria-label="${A.esc(`${x.name} over ${INDEX_RANGES[range]}: ${price(first)} to ${price(last)}, ${pct(share)}`)}"></div>`
          : busy ? `<div class="status">${icon('restore')}<span>Loading the price history…</span></div>`
            : `<div class="status">${icon('alert')}<span>The price history couldn't be loaded. The free source may be busy.</span></div><div class="btn-row"><button class="btn sm" id="ix-retry">${icon('restore')}<span>Try again</span></button></div>`}
        <p class="muted small chart-note">${kept ? `Loaded ${A.relDate(kept.at)}${busy ? ', updating…' : historyFailed.has(key) ? '; the latest update failed' : ''}. ` : ''}${zone ? 'Times are the exchange\'s own. ' : ''}${x.inRupees ? 'MCX has no free price history, so this line is an estimate: US gold futures turned into rupees at each moment\'s dollar rate, set to the latest MCX price. ' + (mcx != null ? 'The change over the period is MCX\'s own; the moves in between are estimated.' : 'MCX\'s own moves can differ, and changes in import duty don\'t show.') : 'Prices can be up to 15 minutes late.'}</p>
      </section>
    </div></div>`;
  A.$('#ix-pick').addEventListener('change', e => A.go(indexPath(e.target.value)));
  A.$('#ix-retry')?.addEventListener('click', () => { historyFailed.delete(key); indexView(r); });
  A.view.querySelectorAll('[data-ix-range]').forEach(b => b.addEventListener('click', () => { A.ls.set('pfIxRange', b.dataset.ixRange); indexView(r); }));
  const box = A.$('.ix-chart');
  if (!box) return;
  const draw = () => drawPrices(box, points, { price, full, tick });
  const watcher = new ResizeObserver(() => (box.isConnected ? draw() : watcher.disconnect()));
  watcher.observe(box);
}

// One price line on its own scale, with the starting price dashed. Points are evenly
// spaced, so nights and weekends leave no gaps.
function drawPrices(box, points, { price, full, tick }) {
  const w = box.clientWidth, narrow = w < 560, h = narrow ? 240 : 320;
  if (!w) return;
  const values = points.map(p => p[1]), base = values[0];
  const lo = Math.min(...values), hi = Math.max(...values), pad = (hi - lo || hi * 0.01) * 0.08;
  const min = lo - pad, max = hi + pad;
  const m = { l: 8, r: narrow ? 66 : 78, t: 12, b: 26 };
  const x = i => m.l + i / (points.length - 1) * (w - m.l - m.r);
  const y = v => m.t + (max - v) / (max - min) * (h - m.t - m.b);
  // Round steps up the side.
  const raw = (max - min) / 4, unit = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= raw);
  const grid = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) grid.push(v);
  const axis = new Intl.NumberFormat(CONFIG.locale, { maximumFractionDigits: step < 1 ? 2 : 0 });
  // A label where each new hour, day, month or year begins, thinned to fit.
  const marks = points.map((p, i) => [i, tick(p[0])]).filter(([, text], i, all) => i > 0 && text !== all[i - 1][1]);
  const every = Math.max(1, Math.ceil(marks.length / (narrow ? 5 : 8)));
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  box.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    ${grid.map(v => `<line class="g-grid" x1="${m.l}" x2="${w - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="g-axis" x="${w - m.r + 8}" y="${y(v) + 4}">${axis.format(v)}</text>`).join('')}
    ${marks.filter((_, i) => i % every === 0).filter(([i]) => x(i) > 24 && x(i) < w - m.r - 12).map(([i, text]) => `<text class="g-axis" x="${x(i)}" y="${h - 8}" text-anchor="middle">${text}</text>`).join('')}
    <path class="ix-area" d="${line}L${x(points.length - 1)} ${h - m.b}L${m.l} ${h - m.b}Z"/>
    <line class="ix-base" x1="${m.l}" x2="${w - m.r}" y1="${y(base)}" y2="${y(base)}"/>
    <path class="ix-line" d="${line}"/>
    <circle class="ix-dot" cx="${x(points.length - 1)}" cy="${y(values.at(-1))}" r="3.5"/>
    <line class="g-cross" y1="${m.t}" y2="${h - m.b}" hidden/><circle class="ix-dot ix-at" r="4" hidden/>
  </svg><div class="g-tip" hidden></div>`;
  const tip = box.querySelector('.g-tip'), cross = box.querySelector('.g-cross'), at = box.querySelector('.ix-at');
  box.onpointermove = e => {
    const px = e.clientX - box.getBoundingClientRect().left;
    const i = Math.round(Math.min(Math.max((px - m.l) / (w - m.l - m.r), 0), 1) * (points.length - 1));
    for (const k of ['x1', 'x2']) cross.setAttribute(k, x(i));
    at.setAttribute('cx', x(i));
    at.setAttribute('cy', y(values[i]));
    cross.removeAttribute('hidden');
    at.removeAttribute('hidden');
    tip.hidden = false;
    const p = (values[i] / base - 1) * 100;
    tip.innerHTML = `<strong>${full(points[i][0])}</strong><span>${price(values[i])}</span><span class="${tone(p)}">${pct(p)} from the start</span>`;
    tip.style.left = `${Math.min(Math.max(x(i) - tip.offsetWidth / 2, 0), w - tip.offsetWidth)}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; cross.setAttribute('hidden', ''); at.setAttribute('hidden', ''); };
}

// Which benchmarks suit a broker: its own market's.
const accountMarkets = account => (account.kind === 'crypto' ? ['crypto'] : isUsd(account) ? ['us'] : ['in']);
// Brokers by market, India first, then US, then crypto, each in the order added.
const accountGroups = list => MARKET_GROUPS.map(g => ({ ...g, items: list.filter(a => accountMarkets(a)[0] === g.id) })).filter(g => g.items.length);

function eventSymbols() {
  const t = Date.now();
  const held = new Set();
  const all = new Map();
  for (const a of accounts()) {
    if (a.kind !== 'stock') continue;
    const rows = holdingsOf(a.id)?.rows ?? [];
    const c = computed(a);
    const prefix = isUsd(a) ? US_PREFIX : '';
    const funds = new Set(rows.filter(r => r.kind === 'mf').map(r => baseSymbol(r.symbol)));
    c.held.forEach(l => { if (!funds.has(l.symbol)) held.add(prefix + l.symbol); });
    for (const p of c.positions.values()) {
      if (!p.events.length || isIgnored(a, p.symbol) || funds.has(p.symbol) || p.symbol.endsWith('-RE') || !isTicker(p.symbol.replace('.', ''))) continue;
      const first = p.events.reduce((d, e) => (e.date < d ? e.date : d), '9999');
      if (first < (all.get(prefix + p.symbol) ?? '9999')) all.set(prefix + p.symbol, first);
    }
  }
  const due = [...all.keys()].filter(s => {
    const m = A.S.market.find(x => x.symbol === s);
    return !m?.eventsAt || t - m.eventsAt > EVENTS_MAX_AGE;
  });
  // What you hold now decides the numbers on screen, so it loads first.
  return due.sort((a, b) => held.has(b) - held.has(a)).map(s => [s, all.get(s)]);
}

// The relay allows about 20 calls a minute, so a first load runs in the background.
// Hybrid, the default, takes older months from the copy served with the app.
const dataMode = () => (A.ls.get('pfDataSource', 'hybrid') === 'internet' ? 'internet' : 'hybrid');
const recentMonths = () => A.ls.get('pfDataRecent', 12);

// Hybrid mode's first internet month. Earlier months come from the app's copy.
function recentCutoff() {
  if (dataMode() !== 'hybrid') return null;
  const now = new Date();
  const month = now.getFullYear() * 12 + now.getMonth() - recentMonths();
  return `${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2, '0')}`;
}

async function refreshEvents() {
  if (job.running) return;
  const list = eventSymbols();
  if (!list.length) return refreshMonthly();
  Object.assign(job, { running: true, done: 0, total: list.length, failed: 0, what: 'splits and dividends' });
  showStatus();
  for (const [symbol, from] of list) {
    const started = Date.now();
    try {
      // History starts well before the first trade, so nothing near it is missed.
      const us = symbol.startsWith(US_PREFIX);
      const rec = A.S.market.find(m => m.symbol === symbol);
      const cut = recentCutoff();
      const since = cut && (rec?.eventsAt || rec?.splits || rec?.dividends) ? `${cut}-01` : null;
      const events = await stockEvents(us ? symbol.slice(US_PREFIX.length) : symbol, since ?? `${Number(from.slice(0, 4)) - 1}-01-01`, us);
      const older = list => (since ? (list ?? []).filter(x => x.date < since) : []);
      await db.put('market', saveMarket(symbol, { splits: [...older(rec?.splits), ...(events?.splits ?? [])], dividends: [...older(rec?.dividends), ...(events?.dividends ?? [])], eventsAt: Date.now() }));
    } catch {
      job.failed++;
    }
    job.done++;
    if (job.done % 10 === 0) redraw();
    else showStatus();
    await new Promise(r => setTimeout(r, Math.max(0, EVENT_GAP_MS - (Date.now() - started))));
  }
  job.running = false;
  logJob('Splits and dividends', 'Splits and dividends history');
  redraw();
  refreshMonthly();
}

// One entry for a background load once it finishes, with what failed.
function logJob(source, what) {
  const ok = job.done - job.failed;
  if (!job.done) return;
  logImport({ category: 'public', source, what, points: ok, detail: `${ok} of ${job.total} ${job.what === 'index P/E history' ? 'months' : 'tickers'} loaded${job.failed ? `, ${job.failed} failed` : ''}`, dataTo: isoDay(Date.now()) });
}

const showMarketHistory = () => A.ls.get('pfTimelineMarket', false);

const benchmarkKey = id => `IX:${id}`;
const SECTOR_PE_KEY = 'IX:sectorpe';
// Named as in NSE's closing file. Microcap 250 has a P/E there but no monthly history.
const NSE_INDICES = { nifty50: 'Nifty 50', next50: 'Nifty Next 50', mid150: 'Nifty Midcap 150', small250: 'Nifty Smallcap 250', micro250: 'Nifty Microcap 250', nifty500: 'Nifty 500' };

// The indices, then everything ever held that has a price series, biggest first,
// as a first load takes minutes. Holdings only load for the Past market value switch.
function monthlySymbols() {
  const t = Date.now();
  const all = new Map(Object.entries(BENCHMARKS).map(([id, [, ticker]]) => [benchmarkKey(id), { key: benchmarkKey(id), symbol: ticker, kind: 'index', from: '2017-01-01', cost: Infinity }]));
  for (const a of showMarketHistory() ? accounts() : []) {
    const c = computed(a);
    for (const line of c.lines) {
      if (line.ignored) continue;
      const p = c.positions.get(line.symbol);
      const key = marketPrefix(a) + line.symbol;
      const code = line.mutualFund ? A.S.market.find(m => m.symbol === line.symbol)?.schemeCode : null;
      if (line.mutualFund ? !code : !isTicker(line.symbol.replace('.', '')) || line.symbol.endsWith('-RE')) continue;
      const from = p.events.reduce((d, e) => (e.date < d ? e.date : d), '9999');
      const kind = line.mutualFund ? 'fund' : a.kind === 'crypto' ? 'crypto' : isUsd(a) ? 'us' : 'stock';
      const known = all.get(key);
      all.set(key, { key, symbol: line.symbol, kind, code, from: known && known.from < from ? known.from : from, cost: (known?.cost ?? 0) + line.cost + line.soldCost });
    }
  }
  return [...all.values()]
    .filter(x => t - (A.S.priceMonths.find(m => m.symbol === x.key)?.at ?? 0) > EVENTS_MAX_AGE)
    .sort((a, b) => b.cost - a.cost);
}

async function refreshMonthly() {
  if (job.running) return;
  const list = monthlySymbols();
  if (!list.length) return;
  Object.assign(job, { running: true, done: 0, total: list.length, failed: 0, what: 'monthly prices' });
  showStatus();
  for (const x of list) {
    const started = Date.now();
    try {
      // Hybrid fetches from the cutoff, or from the copy's last month if that's older.
      const known = A.S.priceMonths.find(m => m.symbol === x.key)?.months ?? {};
      const keys = Object.keys(known).sort();
      const cut = recentCutoff();
      const since = cut && keys[0] < cut ? (keys.at(-1) < cut ? keys.at(-1) : cut) : null;
      const fresh = x.kind === 'fund' ? await fundMonths(x.code) : await monthlyPrices(x.symbol, since ? `${since}-01` : `${Number(x.from.slice(0, 4)) - 1}-01-01`, x.kind);
      const rec = { symbol: x.key, months: since ? mergeMonths(known, fresh ?? {}, since) : fresh ?? {}, at: Date.now() };
      A.S.priceMonths = [...A.S.priceMonths.filter(m => m.symbol !== x.key), rec];
      await db.put('priceMonths', rec);
    } catch {
      job.failed++;
    }
    job.done++;
    if (job.done % 10 === 0) redraw();
    else showStatus();
    if (x.kind !== 'fund') await new Promise(r => setTimeout(r, Math.max(0, EVENT_GAP_MS - (Date.now() - started))));
  }
  job.running = false;
  logJob('Monthly prices', 'Monthly open and close');
  redraw();
  refreshPeHistory();
}

// Month-end index P/E and P/B, stored like monthly prices. Past files never change.
const peKey = id => `IX:pe:${id}`;
const epsKey = symbol => `EP:${symbol}`;
let peWanted = false, peLoaded = false;

// When the Metrics report first opens, as this means one file a month back to your first buy.
async function refreshPeHistory() {
  if (!peWanted || peLoaded || job.running) return;
  const lots = accounts().filter(a => a.kind === 'stock' && !isUsd(a)).flatMap(a => [...computed(a).positions.values()].flatMap(p => p.lots));
  const first = lots.reduce((d, l) => (l.date < d ? l.date : d), '9999').slice(0, 7);
  const now = monthKey(new Date().toISOString());
  const have = A.S.priceMonths.find(m => m.symbol === peKey('nifty50'))?.months ?? {};
  const list = [];
  for (let k = first; k < now && first !== '9999'; k = nextMonth(k)) if (!have[k]) list.push(k);
  peLoaded = true;
  if (!list.length) return;
  Object.assign(job, { running: true, done: 0, total: list.length, failed: 0, what: 'index P/E history' });
  showStatus();
  for (const k of list) {
    const started = Date.now();
    const closes = await monthEndValuations(k).catch(() => null);
    if (!closes) job.failed++;
    const changed = Object.entries(NSE_INDICES).flatMap(([id, name]) => {
      const row = closes?.get(name);
      if (row?.pe == null) return [];
      const old = A.S.priceMonths.find(m => m.symbol === peKey(id));
      return [{ symbol: peKey(id), months: { ...old?.months, [k]: [row.pe, row.pb ?? 0] }, at: Date.now() }];
    });
    const ids = new Set(changed.map(m => m.symbol));
    A.S.priceMonths = [...A.S.priceMonths.filter(m => !ids.has(m.symbol)), ...changed];
    await db.putMany('priceMonths', changed);
    job.done++;
    if (job.done % 10 === 0) redraw();
    else showStatus();
    await new Promise(r => setTimeout(r, Math.max(0, EVENT_GAP_MS - (Date.now() - started))));
  }
  job.running = false;
  logJob('Index P/E history', 'Month-end index P/E and P/B');
  redraw();
}

// Hybrid mode's older months: the copy served with the app, updated weekly. It is
// checked at most every 6 hours, and only read in full when it has changed.
const REPO_CHECK_MS = 6 * 60 * 60 * 1000;
let repoSyncing = null;
function syncRepoData(force) {
  if (dataMode() !== 'hybrid' || (!force && Date.now() - A.ls.get('pfRepoCheckedAt', 0) < REPO_CHECK_MS)) return Promise.resolve(0);
  repoSyncing ??= (async () => {
    try {
      const copy = await loadRepoFiles({ since: A.ls.get('pfRepoDataAt', 0) });
      A.ls.set('pfRepoCheckedAt', Date.now());
      if (!copy?.parsed.length) return 0;
      const { used, market, priceMonths } = applyPublicFiles(copy.parsed, A.S.market, A.S.priceMonths, { keepAge: true });
      const clean = market.map(cleanMarket).filter(Boolean);
      const bySymbol = new Map(clean.map(m => [m.symbol, m]));
      A.S.market = [...A.S.market.filter(m => !bySymbol.has(m.symbol)), ...clean];
      const series = new Map(priceMonths.map(m => [m.symbol, m]));
      A.S.priceMonths = [...A.S.priceMonths.filter(m => !series.has(m.symbol)), ...priceMonths];
      await db.putMany('market', clean);
      await db.putMany('priceMonths', priceMonths);
      A.ls.set('pfRepoDataAt', copy.exportedAt);
      invalidate();
      const months = priceMonths.reduce((n, m) => n + Object.keys(m.months ?? {}).length, 0);
      const lastMonth = priceMonths.flatMap(m => Object.keys(m.months ?? {})).sort().at(-1);
      logImport({
        category: 'public', source: 'App\'s public data copy', what: `${A.plural(used, 'year file')} loaded`, points: clean.length + months,
        detail: `${A.plural(new Set([...bySymbol.keys(), ...series.keys()]).size, 'ticker')}, copy of ${day(isoDay(copy.exportedAt))}`,
        dataTo: lastMonth ? `${lastMonth}-01` : '',
      });
      return used;
    } catch {
      return 0;
    } finally {
      repoSyncing = null;
    }
  })();
  return repoSyncing;
}

async function refreshMarket(manual) {
  if (await syncRepoData()) redraw();
  const btn = A.$('[data-act=pf-refresh]');
  if (btn) btn.disabled = true;
  try {
    const n = await refreshQuotes();
    if (manual) A.toast(`Updated ${A.plural(n, 'price')}`);
    redraw();
  } catch (e) {
    if (manual) A.toast(`Could not update prices: ${e.message}`);
  }
  if (btn) btn.disabled = false;
  refreshEvents();
}

function statusLine() {
  const at = A.ls.get('pfQuotedAt', 0);
  const quoted = at ? `Prices updated ${A.relDate(at)}, delayed.` : 'Prices not loaded yet.';
  if (job.running) return `${icon('clock')}<span>${quoted} Loading ${job.what}: ${job.done} of ${job.total}. Figures update as they arrive.</span>`;
  if (job.failed) return `${icon('alert')}<span>${quoted} ${A.plural(job.failed, 'holding')} could not load ${job.what}; refresh to retry.</span>`;
  return `${icon('clock')}<span>${quoted}</span>`;
}

/* ---------- shared pieces ---------- */

function hero(title, sub, up, extra = '') {
  return `<header class="topbar hero">
    ${A.upButton(up)}
    <span class="hero-icon">${icon('pie')}</span>
    <div class="titles"><h1>${A.esc(title)}</h1><p>${A.esc(sub)}</p></div>
    ${privacyButton()}${extra}${A.menuButton}
  </header>`;
}

const privacyButton = () => `<button class="icon-btn" data-act="pf-privacy" aria-pressed="${isPrivate()}" aria-label="${isPrivate() ? 'Show amounts' : 'Hide amounts'}" title="${isPrivate() ? 'Show amounts' : 'Hide amounts'}">${icon(isPrivate() ? 'eyeOff' : 'eye')}</button>`;

const info = id => `<button class="pf-info" data-act="pf-info" data-id="${id}" aria-label="Data source">${icon('info')}</button>`;

function stat(label, value, note = '', cls = '') {
  return `<div class="stat"><span class="stat-label">${label}</span><span class="stat-value ${cls}">${value}</span><span class="stat-note ${cls}">${note}</span></div>`;
}

// The change in value over a chosen period: the day's, or how much today's holdings
// moved over the past week, month, six months, this year or a year.
const PERIOD_LABELS = { '1d': '1D', '5d': '5D', '1m': '1M', '6m': '6M', ytd: 'YTD', '1y': '1Y', all: 'All' };
const PERIOD_NAMES = { '1d': 'today', '5d': 'over the past week', '1m': 'over the past month', '6m': 'over the past 6 months', ytd: 'this year', '1y': 'over the past year', all: 'since you bought' };
const changePeriod = () => {
  const k = A.ls.get('pfChangePeriod', '1d');
  return CHANGE_PERIODS.includes(k) ? k : '1d';
};
const changeOf = (s, k = changePeriod()) => s.changes?.[k] ?? { amount: k === '1d' ? s.dayGain : null, pct: k === '1d' ? s.dayPct : null, missing: 0 };

function changeStat(s) {
  const k = changePeriod();
  const c = changeOf(s, k);
  const left = c.missing ? `, leaving out ${A.plural(c.missing, 'holding')} not yet priced over this period` : '';
  const note = c.amount == null ? 'Refresh prices to see it' : `${pct(c.pct)} ${PERIOD_NAMES[k]}${left}`;
  return stat(`Change · ${PERIOD_LABELS[k]}${info('change')}`, money(c.amount, true), note, tone(c.amount));
}

// The period switch, under the summary cards; it sets the Change card and every broker card.
const periodSwitch = () => {
  const k = changePeriod();
  return `<div class="pf-period-row"><span class="muted small">Change over</span>
    <div class="seg pf-periods" role="group" aria-label="Change over">${CHANGE_PERIODS.map(p => `<button data-act="pf-period" data-id="${p}" aria-pressed="${p === k}">${PERIOD_LABELS[p]}</button>`).join('')}</div></div>`;
};

// A broker card's change for the chosen period, under its gain.
function cardChange(s) {
  const c = changeOf(s);
  return c.amount == null ? '' : `<span class="pf-delta pf-period-delta ${tone(c.amount)}">${PERIOD_LABELS[changePeriod()]} ${money(c.amount, true)} (${pct(c.pct)})</span>`;
}

function summaryStats(s) {
  return `<div class="stats five">
    ${stat(`Total amount${info('price')}`, money(s.value), `Invested ${money(s.cost)}${s.unpriced ? `, ${s.unpriced} unpriced left out` : ''}`)}
    ${stat(`Unrealized gain/loss${info('gain')}`, money(s.gain, true), pct(s.gainPct), tone(s.gain))}
    ${stat(`XIRR${info('xirr')}`, pct(s.xirr), 'Annual return', tone(s.xirr))}
    ${stat('Realized gain/loss', money(s.realized, true), pct(s.realizedPct), tone(s.realized))}
    ${changeStat(s)}
    ${stat(`Total dividends${info('dividends')}`, money(s.dividends), s.yieldOnCost ? `${s.yieldOnCost.toFixed(2)}% yield on cost${info('yieldOnCost')}` : '')}
  </div>
  ${periodSwitch()}`;
}

/* ---------- PDF export ---------- */

// Asset types in a fixed order. US brokers' shares and ETFs are their own types.
const TYPE_ORDER = ['Stocks', 'ETFs', 'US stocks', 'US ETFs', 'Mutual funds', 'Debt', 'Commodities', 'Crypto'];
const typeLabel = (group, usd) => (usd && (group === 'Stocks' || group === 'ETFs') ? `US ${group === 'Stocks' ? 'stocks' : 'ETFs'}` : group);
const byType = (lines, label) => {
  const map = new Map();
  for (const l of lines) map.set(label(l), [...(map.get(label(l)) ?? []), l]);
  return [...map].sort((a, b) => (TYPE_ORDER.indexOf(a[0]) + 1 || 99) - (TYPE_ORDER.indexOf(b[0]) + 1 || 99));
};
const typeSummary = lines => ({ ...summarizeAll(lines), count: lines.length });

// The figures behind a report on some brokers: totals in rupees, asset types across
// them, and each broker's asset types and holdings in its own currency.
function reportData(list) {
  const rate = fxRate();
  const rupeeLines = (a, lines) => (isUsd(a) ? (rate ? lines.map(l => inRupees(l, rate)) : []) : lines);
  const brokers = list.map(a => {
    const c = computed(a), usd = isUsd(a);
    const held = c.lines.filter(l => l.qty > EPS && l.value != null);
    const own = typeSummary(held);
    const rupees = typeSummary(rupeeLines(a, held));
    return {
      name: a.name, broker: a.broker, kind: KINDS[a.kind], currency: a.currency ?? CONFIG.currency, usd,
      rupees: usd && rate ? rupees.value : null, rupeeSummary: rupees, missing: usd && !rate,
      summary: { ...own, realized: c.summary.realized, dividends: c.summary.dividends, xirrAll: c.summary.xirr },
      types: byType(held, l => l.group).map(([label, lines]) => {
        const s = typeSummary(lines);
        return {
          label, summary: s, share: own.value ? s.value / own.value * 100 : null,
          holdings: [...lines].sort((p, q) => q.value - p.value).map(l => ({
            symbol: l.symbol, name: l.name, qty: l.qty, avg: l.avg, price: l.price, cost: l.cost, value: l.value,
            gain: l.gain, gainPct: l.gainPct, xirr: l.xirr, weight: own.value ? l.value / own.value * 100 : null,
          })),
        };
      }),
      heldCount: held.length,
    };
  });
  const allHeld = list.flatMap(a => rupeeLines(a, computed(a).lines.filter(l => l.qty > EPS && l.value != null)).map(l => ({ ...l, type: typeLabel(l.group, isUsd(a)) })));
  const typesTotal = typeSummary(allHeld);
  const total = summarizeAll(list.flatMap(a => rupeeLines(a, computed(a).lines)));
  brokers.forEach(b => { b.share = typesTotal.value ? b.rupeeSummary.value / typesTotal.value * 100 : null; });
  const k = changePeriod();
  const change = changeOf(total, k);
  const at = A.ls.get('pfQuotedAt', 0);
  const stamp = new Date();
  const iso = new Date(stamp.getTime() - stamp.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const one = list.length === 1 ? list[0] : null;
  const missing = brokers.filter(b => b.missing).map(b => b.name);
  return {
    locale: CONFIG.locale, currency: CONFIG.currency, total, typesTotal, brokers,
    title: one ? one.name : 'Portfolio', subtitle: one ? [one.broker !== one.name && one.broker, KINDS[one.kind], isUsd(one) && 'in US dollars'].filter(Boolean).join(' · ') : `${A.plural(list.length, 'broker account')}, in rupees`,
    fileName: `SuperApp ${one ? one.name : 'portfolio'} ${iso}`,
    generated: `Made ${A.fmt(stamp, { dateStyle: 'medium', timeStyle: 'short' })}`,
    pricesAt: at ? `Prices as of ${A.fmt(new Date(at), { dateStyle: 'medium', timeStyle: 'short' })}, delayed` : 'Prices not loaded',
    holdings: allHeld.length,
    change: { label: PERIOD_LABELS[k], amount: change.amount, pct: change.pct, name: PERIOD_NAMES[k] },
    fx: rate && list.some(isUsd) ? `US$1 = ${formatters[CONFIG.currency].format(rate)}` : 'All in rupees',
    types: byType(allHeld, l => l.type).map(([label, lines]) => {
      const s = typeSummary(lines);
      return { label, summary: s, share: typesTotal.value ? s.value / typesTotal.value * 100 : null };
    }),
    notes: [
      'Market values use delayed prices from TradingView, MFapi.in and CoinGecko, or the broker\'s holdings file where there\'s none.',
      'Unrealized gain, invested and XIRR in the tables cover what\'s held today; the broker lines below each table add realized gains, dividends and XIRR on everything, sold included.',
      list.some(isUsd) ? 'US brokers are shown in dollars in their own sections and in rupees in the totals.' : '',
      missing.length ? `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} left out of the rupee totals, as there's no dollar rate yet.` : '',
      'Made by SuperApp on this device. Not investment advice.',
    ].filter(Boolean),
  };
}

async function exportPdf(id) {
  const list = id ? [accountById(id)] : accounts();
  const pick = await A.choose(`Export ${id ? list[0].name : 'portfolio'} as PDF`, [
    { icon: 'file', label: 'Summary: totals and asset types by broker' },
    { icon: 'list', label: 'Detailed: also every holding in each broker' },
  ]);
  if (pick !== 0 && pick !== 1) return;
  printReport(reportHtml(reportData(list), { detailed: pick === 1 }));
  A.toast('Choose Save as PDF in the print window');
}

/* ---------- Excel export ---------- */

// The holdings as a workbook: a summary by broker, asset types, every holding with its
// broker in one list for filtering and pivots, the consolidated view one row a ticker,
// and a sheet for each broker in its own currency. Rupee columns convert US brokers
// at today's rate.
function excelSheets(list) {
  const data = reportData(list);
  const rate = fxRate();
  const at = A.ls.get('pfQuotedAt', 0);
  const notes = [`${data.generated}. ${at ? `Prices as of ${A.fmt(new Date(at), { dateStyle: 'medium', timeStyle: 'short' })}, delayed.` : 'Prices not loaded.'}${rate && list.some(isUsd) ? ` US$1 = ₹${rate.toFixed(2)}.` : ''}`, 'Made by SuperApp on this device. Not investment advice.'];
  const t = { text: 'text', money: 'money', money2: 'money2', pct: 'pct', qty: 'qty' };
  const col = (header, type = t.text, width) => ({ header, type, width });
  const toInr = (b, v) => (v == null ? null : b.usd ? (rate ? v * rate : null) : v);

  const summary = {
    name: 'By broker', title: `${data.title}: holdings by broker`, notes,
    columns: [col('Broker account', t.text, 22), col('Broker', t.text, 18), col('Account type', t.text, 14), col('Currency', t.text, 9), col('Holdings', t.qty, 10),
      col('Invested (₹)', t.money), col('Market value (₹)', t.money), col('Unrealized gain (₹)', t.money), col('Unrealized gain %', t.pct), col('XIRR, held %', t.pct),
      col('Share of portfolio %', t.pct), col('Realized gain (₹)', t.money), col('Dividends (₹)', t.money), col('XIRR, all time %', t.pct)],
    rows: data.brokers.map(b => [b.name, b.broker, b.kind, b.currency, b.heldCount, b.rupeeSummary.cost, b.rupeeSummary.value, b.rupeeSummary.gain, b.rupeeSummary.gainPct, b.rupeeSummary.xirr,
      b.share, toInr(b, b.summary.realized), toInr(b, b.summary.dividends), b.summary.xirrAll]),
    total: ['Total', '', '', '', data.holdings, data.typesTotal.cost, data.typesTotal.value, data.typesTotal.gain, data.typesTotal.gainPct, data.typesTotal.xirr, 100, data.total.realized, data.total.dividends, data.total.xirr],
  };

  const types = {
    name: 'By asset type', title: `${data.title}: holdings by asset type`, notes,
    columns: [col('Asset type', t.text, 16), col('Holdings', t.qty, 10), col('Invested (₹)', t.money), col('Market value (₹)', t.money), col('Unrealized gain (₹)', t.money), col('Unrealized gain %', t.pct), col('XIRR %', t.pct), col('Share %', t.pct)],
    rows: data.types.map(g => [g.label, g.summary.count, g.summary.cost, g.summary.value, g.summary.gain, g.summary.gainPct, g.summary.xirr, g.share]),
    total: ['Total', data.typesTotal.count, data.typesTotal.cost, data.typesTotal.value, data.typesTotal.gain, data.typesTotal.gainPct, data.typesTotal.xirr, 100],
  };

  // Every holding, one row each, with its broker: per-share figures in the broker's currency, totals in rupees.
  const total = data.typesTotal.value;
  const allRows = data.brokers.flatMap(b => b.types.flatMap(g => g.holdings.map(h => [
    b.name, typeLabel(g.label, b.usd), h.symbol, h.name && h.name !== h.symbol ? h.name : '', h.qty, b.currency, h.avg, h.price,
    toInr(b, h.cost), toInr(b, h.value), toInr(b, h.gain), h.gainPct, h.xirr, total && toInr(b, h.value) != null ? toInr(b, h.value) / total * 100 : null,
  ])));
  const all = {
    name: 'All holdings', title: `${data.title}: every holding by broker`, notes: [...notes.slice(0, 1), 'Avg cost and price are in each broker\'s currency; the other amounts are in rupees.'],
    columns: [col('Broker account', t.text, 20), col('Asset type', t.text, 13), col('Symbol', t.text, 14), col('Name', t.text, 34), col('Quantity', t.qty, 12), col('Currency', t.text, 9),
      col('Avg cost', t.money2, 12), col('Price', t.money2, 12), col('Invested (₹)', t.money), col('Market value (₹)', t.money), col('Unrealized gain (₹)', t.money), col('Unrealized gain %', t.pct), col('XIRR %', t.pct), col('Weight in portfolio %', t.pct)],
    rows: allRows,
    total: ['Total', '', '', '', '', '', '', '', data.typesTotal.cost, data.typesTotal.value, data.typesTotal.gain, data.typesTotal.gainPct, data.typesTotal.xirr, 100],
  };

  // One row a ticker across the brokers, in rupees, as on the Consolidated page.
  const ids = new Set(list.map(a => a.id));
  const saved = new Set(pickedBrokers);
  pickedBrokers.clear();
  list.forEach(a => pickedBrokers.add(a.id));
  const merged = consolidatedLines().filter(l => l.qty > EPS && l.value != null && l.holders.some(h => ids.has(h.id))).sort((p, q) => q.value - p.value);
  pickedBrokers.clear();
  saved.forEach(id => pickedBrokers.add(id));
  const mergedTotal = merged.reduce((n, l) => n + l.value, 0);
  const consolidated = {
    name: 'Consolidated', title: `${data.title}: consolidated, one row a ticker`, notes: [...notes.slice(0, 1), 'Every amount is in rupees, US holdings at today\'s rate.'],
    columns: [col('Symbol', t.text, 14), col('Name', t.text, 34), col('Asset type', t.text, 13), col('Brokers', t.text, 24), col('Quantity', t.qty, 12), col('Avg cost (₹)', t.money2, 12), col('Price (₹)', t.money2, 12),
      col('Invested (₹)', t.money), col('Market value (₹)', t.money), col('Unrealized gain (₹)', t.money), col('Unrealized gain %', t.pct), col('XIRR %', t.pct), col('Weight %', t.pct), col('Sector', t.text, 20)],
    rows: merged.map(l => [l.symbol, l.name && l.name !== l.symbol ? l.name : '', typeLabel(l.group, l.holders.every(isUsd)), l.brokers, l.qty, l.avg, l.price, l.cost, l.value, l.gain, l.gainPct, l.xirr, mergedTotal ? l.value / mergedTotal * 100 : null, l.sector ?? '']),
    total: ['Total', '', '', '', '', '', '', merged.reduce((n, l) => n + l.cost, 0), mergedTotal, merged.reduce((n, l) => n + (l.gain ?? 0), 0), '', '', 100, ''],
  };

  // A sheet for each broker, in its own currency.
  const perBroker = data.brokers.map(b => {
    const cur = b.currency === 'USD' ? '$' : '₹';
    return {
      name: b.name, title: `${b.name}: holdings`, notes: [`${[b.broker !== b.name && b.broker, b.kind, b.usd && 'in US dollars'].filter(Boolean).join(' · ')}. ${notes[0]}`],
      columns: [col('Asset type', t.text, 13), col('Symbol', t.text, 14), col('Name', t.text, 34), col('Quantity', t.qty, 12), col(`Avg cost (${cur})`, t.money2, 12), col(`Price (${cur})`, t.money2, 12),
        col(`Invested (${cur})`, t.money), col(`Market value (${cur})`, t.money), col(`Unrealized gain (${cur})`, t.money), col('Unrealized gain %', t.pct), col('XIRR %', t.pct), col('Weight %', t.pct)],
      rows: b.types.flatMap(g => g.holdings.map(h => [typeLabel(g.label, b.usd), h.symbol, h.name && h.name !== h.symbol ? h.name : '', h.qty, h.avg, h.price, h.cost, h.value, h.gain, h.gainPct, h.xirr, h.weight])),
      total: ['Total', '', '', '', '', '', b.summary.cost, b.summary.value, b.summary.gain, b.summary.gainPct, b.summary.xirr, 100],
    };
  });
  return { sheets: list.length > 1 ? [summary, types, all, consolidated, ...perBroker] : [types, ...perBroker], fileName: `${data.fileName}.xlsx` };
}

function exportExcel(id) {
  // From the Consolidated page, the brokers picked there; otherwise one broker or all of them.
  const picked = accounts().filter(a => pickedBrokers.has(a.id));
  const list = id ? [accountById(id)] : mergedPage && picked.length ? picked : accounts();
  const { sheets, fileName } = excelSheets(list);
  A.downloadFile(new File([workbookBlob(sheets)], fileName, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  A.toast(`Saved ${fileName}, with ${A.plural(sheets.length, 'sheet')}`);
}

/* ---------- backup ---------- */

const BACKUP_MARK = 'superapp-portfolio';

const backupButtons = (add = '') => `<div class="btn-row">
    ${add}
    ${add && A.S.brokerAccounts.length ? `<button class="btn sm" data-act="pf-refresh">${icon('restore')}<span>Refresh all</span></button>` : ''}
    ${A.S.brokerAccounts.length ? `<button class="btn sm" data-act="pf-backup">${icon('download')}<span>Back up all brokers</span></button><button class="btn sm" data-act="pf-backup-full" title="Adds computed splits, bonuses, dividends and holding figures, for reports. Left out on import.">${icon('download')}<span>Full backup for reports</span></button>` : ''}
    <label class="btn sm">${icon('upload')}<span>Import brokers</span><input id="pf-restore" type="file" accept=".json,application/json" hidden></label>
  </div>`;

// Splits and dividends travel with the backup, so a restore skips their slow first load.
// A full backup adds `computed`: what the app works out from the trades and public
// market data, holding by holding, for reports and analysis elsewhere. It is
// flagged as computed, and an import here leaves it out and works it out again.
const COMPUTED_ACTIONS = new Set(['split', 'bonus', 'merger', 'rename', 'demerger', 'allot', 'adjust', 'arrive']);
const round = (v, d = 6) => (Number.isFinite(v) ? Number(v.toFixed(d)) : v ?? null);

function computedSection() {
  return {
    isComputed: true,
    note: 'Computed by SuperApp from your trades and public market data. Left out when this file is imported into SuperApp, which works it out again. The corporate actions are also in portfolioActions, each flagged computed: true. Amounts are in each account\'s currency.',
    generatedAt: new Date().toISOString(),
    accounts: A.S.brokerAccounts.map(account => {
      const c = computed(account);
      return {
        computed: true, accountId: account.id, name: account.name, broker: account.broker, kind: account.kind, currency: account.currency ?? CONFIG.currency,
        summary: Object.fromEntries(['cost', 'value', 'gain', 'gainPct', 'realized', 'dividends', 'xirr'].map(k => [k, round(c.summary[k], 4)])),
        holdings: c.lines.map(line => {
          const p = c.positions.get(line.symbol);
          const events = p?.events ?? [];
          return {
            symbol: line.symbol, name: line.name || undefined, group: line.group, held: line.qty > EPS,
            qty: round(line.qty), avg: round(line.avg, 4), cost: round(line.cost, 2), price: round(line.price, 4), value: round(line.value, 2),
            gain: round(line.gain, 2), realized: round(line.realized, 2), dividends: round(line.dividends, 2), xirr: round(line.xirr, 4),
            actions: events.filter(e => COMPUTED_ACTIONS.has(e.kind)).map(e => ({
              kind: e.kind, date: e.date, ratio: e.ratio || undefined, qty: round(e.qty), price: e.price != null ? round(e.price, 4) : undefined,
              to: e.to, from: e.from, cost: e.cost != null ? round(e.cost, 2) : undefined, note: e.note || e.source || undefined,
            })),
            dividendsPaid: events.filter(e => e.kind === 'dividend').map(e => ({ date: e.date, sharesHeld: round(e.qty), perShare: round(e.price, 6), amount: round(e.amount, 2) })),
            openLots: (p?.lots ?? []).filter(l => l.qty > EPS).map(l => ({ date: l.date, qty: round(l.qty), price: round(l.price, 4) })),
          };
        }),
      };
    }),
  };
}

// The corporate actions the app applied, as rows of portfolioActions, so another app
// reading only that list sees them: splits and bonuses, and mergers, renames,
// demergers and coins moved in from your other wallets, with the cost and dated
// lots they carried, and IPOs and rights issues worked out from published terms.
// Each is flagged `computed`, and SuperApp's import skips them; their ids hold a
// colon, which older versions of the app reject too.
const CARRIED = new Set(['merger', 'rename', 'demerger', 'arrive']);
function computedActions() {
  const out = [];
  for (const account of A.S.brokerAccounts) {
    for (const [symbol, p] of computed(account).positions) {
      // Trades the broker recorded under another ticker, such as a name before a
      // rename, belong to this holding: one row says so, from the first of them.
      const aliases = new Map();
      for (const e of p.events) {
        if (e.kind !== 'buy' || !e.origin || e.origin === symbol) continue;
        const x = aliases.get(e.origin) ?? { date: e.date, qty: 0, cost: 0 };
        x.qty += e.qty; x.cost += e.qty * (e.price ?? 0);
        aliases.set(e.origin, x);
      }
      for (const [from, x] of aliases) {
        out.push({
          accountId: account.id, id: `computed:rename:${account.id}:${symbol}:${from}`, type: 'rename', symbol, from, date: x.date, qty: round(x.qty), cost: round(x.cost, 2),
          direction: 'in', alias: true, computed: true, source: 'SuperApp computed', note: `Trades recorded under ${from} belong to ${symbol}`,
        });
      }
      for (const e of p.events) {
        const [num, den] = String(e.ratio ?? '').split(':').map(Number);
        const ratio = num > 0 && den > 0 ? { num, den } : {};
        const base = { accountId: account.id, date: e.date, computed: true, source: 'SuperApp computed', note: e.note || e.source || '' };
        if (e.kind === 'split' || e.kind === 'bonus') {
          out.push({ ...base, id: `computed:${e.kind}:${account.id}:${symbol}:${e.date}`, type: e.kind, symbol, ...ratio, qty: round(e.qty) });
        } else if (e.kind === 'allot' && e.auto && e.qty > EPS) {
          // IPOs and rights issues worked out from published terms, which no file records.
          out.push({ ...base, id: `computed:allot:${account.id}:${symbol}:${e.date}`, type: 'allot', symbol, qty: round(e.qty), price: round(e.price, 4), cost: round(e.qty * e.price, 2), issue: /rights/i.test(e.source ?? '') ? 'rights' : 'ipo', direction: 'in' });
        } else if (CARRIED.has(e.kind) && (e.from || e.kind === 'arrive') && e.qty > EPS) {
          // Recorded on the receiving holding: the shares it got and the cost they brought.
          out.push({
            ...base, id: `computed:${e.kind}:${account.id}:${symbol}:${e.date}`, type: e.kind === 'arrive' ? 'transfer' : e.kind,
            symbol, from: e.from, ...ratio, qty: round(e.qty), cost: round(e.cost, 2), price: e.qty > EPS && e.cost != null ? round(e.cost / e.qty, 4) : null,
            direction: 'in', lots: (e.lots ?? []).map(l => ({ date: l.date, qty: round(l.qty), price: round(l.price, 4) })),
          });
        }
      }
    }
  }
  return out;
}

export const portfolioBackupText = (full = false) => JSON.stringify({
  app: BACKUP_MARK,
  version: 1,
  exportedAt: new Date().toISOString(),
  ...(full ? { full: true } : {}),
  brokerAccounts: A.S.brokerAccounts,
  trades: A.S.trades,
  brokerHoldings: A.S.brokerHoldings,
  portfolioActions: full ? [...A.S.portfolioActions, ...computedActions()] : A.S.portfolioActions,
  portfolioNotes: A.S.portfolioNotes,
  earnContracts: A.S.earnContracts,
  transfers: A.S.transfers,
  brokerFees: A.S.brokerFees,
  fnoTrades: A.S.fnoTrades,
  fnoStatements: A.S.fnoStatements,
  fnoStrategies: A.S.fnoStrategies,
  market: A.S.market,
  ...(full ? { computed: computedSection() } : {}),
}, null, 1);

async function saveBackup(full = false) {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const name = `superapp-brokers-${full ? 'full-' : ''}backup-${stamp}.json`;
  const body = portfolioBackupText(full);
  // Where the browser allows it, you pick the folder; elsewhere it goes to Downloads.
  if (window.showSaveFilePicker) {
    try {
      // The id makes the browser reopen the folder used last time.
      const handle = await showSaveFilePicker({ id: 'superapp-brokers', suggestedName: name, types: [{ description: 'SuperApp backup', accept: { 'application/json': ['.json'] } }] });
      const out = await handle.createWritable();
      await out.write(body);
      await out.close();
      return A.toast(`Saved ${handle.name}`);
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  A.downloadFile(new File([body], name, { type: 'application/json' }));
}

// Market data stays: it is public, and slow to load again.
async function clearBrokers() {
  for (const store of ['brokerAccounts', 'trades', 'brokerHoldings', 'portfolioActions', 'portfolioNotes', 'earnContracts', 'transfers', 'brokerFees', 'fnoTrades', 'fnoStatements', 'fnoStrategies']) {
    await db.clear(store);
    A.S[store] = [];
  }
}

// Merges like the app-wide backup: the newer copy of each row wins, and nothing
// is deleted unless you choose to clear first. Quotes and history are compared
// by when they were fetched.
async function restoreBackup(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return A.toast('That file is not valid JSON.');
  }
  if (data?.app !== BACKUP_MARK || !Array.isArray(data.brokerAccounts) || !Array.isArray(data.trades)) {
    return A.toast('This file is not a SuperApp brokers backup.');
  }
  const rows = (name, clean) => (Array.isArray(data[name]) ? data[name] : []).map(clean).filter(Boolean);
  const accountsIn = rows('brokerAccounts', cleanAccount);
  const ids = new Set(accountsIn.map(a => a.id));
  const tradesIn = rows('trades', cleanTrade).filter(t => ids.has(t.accountId));
  if (!accountsIn.length) return A.toast('This backup has no brokers in it.');
  const brokers = accountsIn.map(a => a.name).join(', ');
  const v = await formDialog(`Import ${A.plural(accountsIn.length, 'broker')}?`, `
    <p>${A.esc(brokers)}: ${A.plural(tradesIn.length, 'trade')} from “${A.esc(file.name)}”.</p>
    ${data.computed?.isComputed ? '<p>This is a full backup. Its computed splits, bonuses, dividends and holding figures are left out: the app works them out again from the trades.</p>' : ''}
    ${A.S.brokerAccounts.length ? `<p>Without clearing, these merge into your ${A.plural(A.S.brokerAccounts.length, 'broker')}: newer versions win and nothing is deleted.</p>
    <label class="switch"><input type="checkbox" name="clear"><span>Clear all existing brokers first. Their trades, holdings, overrides and notes are permanently removed from this device.</span></label>` : ''}`, 'Import');
  if (!v) return;
  if (v.clear) await clearBrokers();

  const merge = async (store, items, key, stamp) => {
    const index = new Map(A.S[store].map(x => [x[key], x]));
    const changed = [];
    for (const item of items) {
      const cur = index.get(item[key]);
      if (!cur) { A.S[store].push(item); changed.push(item); }
      else if (stamp(item) > stamp(cur)) { Object.assign(cur, item); changed.push(cur); }
    }
    await db.putMany(store, changed);
    return changed.length;
  };
  const edited = x => x.updatedAt;
  const added = await merge('brokerAccounts', accountsIn, 'id', edited);
  const trades = await merge('trades', tradesIn, 'id', edited);
  await merge('brokerHoldings', rows('brokerHoldings', cleanHoldingsFile).filter(h => ids.has(h.id)), 'id', edited);
  await merge('portfolioActions', rows('portfolioActions', x => (x?.computed ? null : cleanAdjustment(x))).filter(a => ids.has(a.accountId)), 'id', edited);
  await merge('portfolioNotes', rows('portfolioNotes', cleanNote).filter(n => ids.has(n.accountId)), 'id', edited);
  await merge('earnContracts', rows('earnContracts', cleanContract).filter(c => ids.has(c.accountId)), 'id', edited);
  await merge('transfers', rows('transfers', cleanTransfer).filter(x => ids.has(x.fromAccountId)), 'id', edited);
  await merge('brokerFees', rows('brokerFees', cleanFee).filter(f => ids.has(f.accountId)), 'id', edited);
  await merge('fnoTrades', rows('fnoTrades', cleanFnoTrade).filter(t => ids.has(t.accountId)), 'id', edited);
  await merge('fnoStatements', rows('fnoStatements', cleanFnoStatement).filter(s => ids.has(s.accountId)), 'id', edited);
  await merge('fnoStrategies', rows('fnoStrategies', cleanFnoStrategy).filter(s => ids.has(s.accountId)), 'id', edited);
  await merge('market', rows('market', cleanMarket), 'symbol', m => Math.max(m.eventsAt ?? 0, m.quotedAt ?? 0));
  A.markDirty();
  invalidate();
  A.toast(`Imported ${A.plural(added, 'new broker')} and ${A.plural(trades, 'new trade')}`);
  logImport({ category: 'backup', source: 'Brokers backup', what: `${A.plural(accountsIn.length, 'broker')} imported${v.clear ? ', existing brokers cleared' : ''}`, points: added + trades, detail: `${brokers}: ${A.plural(added, 'new broker')}, ${A.plural(trades, 'new or updated trade')} of ${tradesIn.length} in the file` });
  firstVisit = true;
  if (A.S.route.page === 'home') A.refresh();
  else A.go(HOME, true);
}

function bindRestore() {
  A.$('#pf-restore')?.addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) restoreBackup(file);
  });
}

/* ---------- overview ---------- */

const fxNote = list => (list.some(isUsd) ? `<div class="status">${fxRate() ? `USD brokers are converted at ${perShare(fxRate())} to the dollar` : 'No USD rate yet, so USD brokers are left out of these totals'}${info('fx')}</div>` : '');

// Icon buttons for a page's header: refresh, plus whatever else the page needs.
const headButton = (act, glyph, label, id = '') => `<button class="icon-btn" data-act="${act}"${id ? ` data-id="${id}"` : ''} aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
const moreButton = (act, label, id = '') => headButton(act, 'more', label, id);

// The Portfolio's other pages, as small links under the summary.
const pageLinks = () => `<nav class="pf-links" aria-label="Portfolio pages">
    ${[['consolidated', 'list', 'Consolidated'], ['reports', 'file', 'Reports'], ['analysis', 'chart', 'Portfolio analysis'], ['fundamental', 'sigma', 'Fundamental analysis'], ['transfers', 'swap', 'Transfers']].map(([p, i, l]) => `<a class="pf-link-chip" href="${HOME}/${p}">${icon(i)}<span>${l}</span></a>`).join('')}
  </nav>`;

// Everything else on the Portfolio page sits in its header menu.
async function homeMenu() {
  const k = await A.choose('Portfolio', [
    { icon: 'plus', label: 'Add broker account' },
    { icon: 'download', label: 'Export PDF' },
    { icon: 'download', label: 'Export Excel' },
    { icon: 'download', label: 'Back up all brokers' },
    { icon: 'download', label: 'Full backup for reports' },
    { icon: 'upload', label: 'Import brokers from a backup' },
    { icon: 'clock', label: 'Data imports' },
    { icon: 'settings', label: 'Data sources' },
  ]);
  if (k === 0) return A.go(`${HOME}/add`);
  if (k === 1) return exportPdf();
  if (k === 2) return exportExcel();
  if (k === 3) return saveBackup();
  if (k === 4) return saveBackup(true);
  if (k === 5) return A.$('#pf-restore')?.click();
  if (k === 6) return A.go(`${HOME}/imports`);
  if (k === 7) return A.go(`${HOME}/data`);
  return undefined;
}

// Inactive brokers stay off the Portfolio page and the menu until you show them all.
const showHidden = () => A.ls.get('pfShowHidden', false);
const isListed = a => !a.hidden || showHidden();

function homeView(r) {
  const list = accounts();
  const inactive = list.filter(a => a.hidden);
  const add = `<a class="btn sm primary" href="${HOME}/add">${icon('plus')}<span>Add broker account</span></a>`;
  const body = list.length
    ? `<div class="pay-page pf-page">
        ${summaryStats(portfolioTotal())}
        ${pageLinks()}
        ${tickerStrip()}
        <div class="status" id="pf-status">${statusLine()}</div>
        ${fxNote(list)}
        <input id="pf-restore" type="file" accept=".json,application/json" hidden>
        ${inactive.length ? `<div class="pf-hidden-row"><button class="btn sm" data-act="pf-show-hidden" aria-pressed="${showHidden()}">${icon(showHidden() ? 'eyeOff' : 'eye')}<span>${showHidden() ? 'Hide inactive brokers' : `Show all brokers (${inactive.length} hidden)`}</span></button><span class="muted small">Inactive brokers still count in the totals.</span></div>` : ''}
        <div class="rows pf-accounts">${accountGroups(list.filter(isListed)).map(g => `<div class="section-label pf-market-head"><span>${MARKET_MARK[g.id]}${g.label}</span></div>${g.items.map(a => {
          const { summary: s, held } = computed(a);
          const rupees = isUsd(a) && fxRate() ? money(s.value * fxRate()) : '';
          shown = a.currency ?? CONFIG.currency;
          const card = `<a class="sub pf-account${a.hidden ? ' pf-inactive' : ''}" href="${accountPath(a.id)}">
            <span class="sub-main"><span class="sub-text"><span class="card-title">${MARKET_MARK[g.id]}${A.esc(a.name)}${a.hidden ? ' <span class="yb-badge yb-muted">Inactive</span>' : ''}</span>
            <span class="card-meta">${A.esc(a.broker)} · ${KINDS[a.kind]} · ${A.plural(held.length, 'holding')}${rupees ? ` · ${rupees}` : ''}</span></span></span>
            <span class="pay-side"><span class="pay-amount">${money(s.value)}</span><span class="pf-delta ${tone(s.gain)}">${money(s.gain, true)} (${pct(s.gainPct)})</span>${cardChange(s)}</span>
          </a>`;
          shown = CONFIG.currency;
          return card;
        }).join('')}`).join('')}
        <a class="pf-add-row" href="${HOME}/add">${icon('plus')}<span>Add broker account</span></a></div>
      </div>`
    : `<div class="empty">${icon('pie')}<p>Add a broker account for your stocks, mutual funds or crypto, then load its tradebooks.</p><div class="pf-start">${backupButtons(add)}</div></div>`;
  const tools = list.length ? `${headButton('pf-refresh', 'restore', 'Refresh prices')}${moreButton('pf-home-menu', 'Portfolio options')}` : '';
  A.view.innerHTML = `${hero('Portfolio', A.plural(list.length, 'broker account'), '#/', tools)}
    <div class="scroll pf-doodle">${body}</div>`;
  bindRestore();
  mountMarquee();
}

/* ---------- add account ---------- */

function addView() {
  A.view.innerHTML = `
    <header class="topbar">${A.upButton(HOME)}<div class="titles"><h1>Add broker account</h1><p>Portfolio</p></div>${A.menuButton}</header>
    <div class="scroll"><form class="pay-form" id="pf-form" novalidate>
      <label class="f wide"><span>Account name</span><input name="name" required maxlength="80" placeholder="e.g. Zerodha" autocomplete="off"></label>
      <label class="f"><span>Broker</span><select name="broker">${BROKERS.map(b => `<option>${b}</option>`).join('')}</select></label>
      <label class="f"><span>Account type</span><select name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label class="f"><span>Currency</span><select name="currency"><option value="INR">INR</option><option value="USD">USD</option></select></label>
      <label class="f wide"><span>Load tradebooks and holdings</span><input name="files" type="file" multiple accept=".xlsx,.xls,.csv"></label>
      <p class="muted small wide">Pick every yearly tradebook, plus the holdings file to reconcile against. You can load more later.</p>
      <div class="f-actions wide"><button class="btn primary" type="submit">Add account</button><a class="btn ghost" href="${HOME}">Cancel</a></div>
      <div class="wide pf-or"><p class="muted small">Or import one or more brokers from a backup instead:</p>${backupButtons()}</div>
    </form></div>`;
  bindRestore();
  const form = A.$('#pf-form');
  form.elements.broker.addEventListener('change', e => {
    form.elements.currency.value = e.target.value === 'Vested' ? 'USD' : 'INR';
    if (e.target.value === 'Nippon MF') form.elements.kind.value = 'mf';
    if (['Zebpay', 'Blockchain Wallet', 'Coinbase Wallet'].includes(e.target.value)) form.elements.kind.value = 'crypto';
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const d = new FormData(form);
    const name = d.get('name').trim();
    if (!name) return A.toast('Give the account a name.');
    const t = Date.now();
    const account = { id: A.uid(), name, broker: d.get('broker'), kind: d.get('kind'), currency: d.get('currency'), clientId: '', createdAt: t, updatedAt: t };
    A.S.brokerAccounts.push(account);
    await A.persist('brokerAccounts', account);
    invalidate();
    const files = form.elements.files.files;
    if (files.length) await loadFiles(account, files);
    A.go(accountPath(account.id), true);
  });
}

// Holdings first: their prices pin down the ticker, and a tradebook then uses
// the same symbol for the same company.
async function resolveNames(parsed) {
  // Without the exchange lists, the tickers already in local data have to do.
  const list = await listedSecurities();
  for (const p of parsed.filter(x => x.named && x.holdings)) {
    p.holdings = p.holdings.map(h => {
      const t = tickerFor(h.symbol, list, h.close);
      if (t) return { ...h, symbol: t.symbol, isin: t.isin ?? '' };
      return { ...h, symbol: companyPart(h.symbol), kind: /FUND|ASSET MANAGEMENT/.test(h.symbol.toUpperCase()) ? 'mf' : 'stock' };
    });
  }
  const seen = new Map();
  for (const p of parsed.filter(x => x.named && x.trades)) {
    p.trades = p.trades.map(t => {
      if (!seen.has(t.symbol)) seen.set(t.symbol, tickerFor(t.symbol, list));
      const hit = seen.get(t.symbol);
      return { ...t, symbol: hit?.symbol ?? companyPart(t.symbol), isin: hit?.isin ?? '' };
    });
  }
}

// A holdings file may call a fund something quite unlike its order reports, so
// the link is the unit count, which is exact to three decimals, plus the fund house.
async function linkFunds(account) {
  const file = holdingsOf(account.id);
  if (!file) return;
  const units = new Map();
  for (const t of A.S.trades.filter(x => x.accountId === account.id && x.kind === 'mf')) {
    const row = units.get(t.symbol) ?? { units: 0, isin: t.isin };
    row.units += t.side === 'sell' ? -t.qty : t.qty;
    units.set(t.symbol, row);
  }
  const firstWord = s => s.split(/\s+/)[0].toUpperCase();
  let changed = false;
  for (const row of file.rows.filter(r => r.kind === 'mf' && !units.has(r.symbol))) {
    const match = [...units].find(([name, u]) => Math.abs(u.units - row.qty) < 0.02 && firstWord(name) === firstWord(row.symbol));
    if (match) { Object.assign(row, { symbol: match[0], isin: match[1].isin }); changed = true; }
  }
  if (changed) await db.put('brokerHoldings', file);
}

async function loadFiles(account, files) {
  const parsed = [];
  for (const file of files) {
    try {
      parsed.push(await parseBrokerFile(file));
    } catch (e) {
      A.toast(e.message);
    }
  }
  if (parsed.some(p => p.named)) {
    try {
      await resolveNames(parsed);
    } catch (e) {
      return A.toast(`Could not match company names to tickers: ${e.message}`);
    }
  }
  const ids = new Set(parsed.map(p => p.clientId).filter(Boolean));
  if (ids.size > 1 || (account.clientId && [...ids].some(c => c !== account.clientId))) {
    return A.toast('These files belong to a different client ID.');
  }
  account.clientId ||= [...ids][0] ?? '';
  const known = new Set(A.S.trades.filter(t => t.accountId === account.id).map(t => t.id));
  const tradeKey = t => `${account.id}:${t.symbol}:${t.date}:${t.exchange}:${t.tradeId}`;
  const fresh = [];
  let skipped = 0;
  for (const p of parsed) {
    skipped += p.skipped ?? 0;
    for (const t of p.trades ?? []) {
      const id = tradeKey(t);
      if (known.has(id)) continue;
      known.add(id);
      fresh.push({ ...t, id, accountId: account.id, updatedAt: Date.now() });
    }
  }
  A.S.trades.push(...fresh);
  await db.putMany('trades', fresh);
  // The latest file wins, as a contract's status changes over its life.
  const contracts = parsed.flatMap(p => p.contracts ?? []).map(c => ({ ...c, id: `${account.id}:${c.contract}`, accountId: account.id, updatedAt: Date.now() }));
  const newIds = new Set(contracts.map(c => c.id));
  A.S.earnContracts = [...A.S.earnContracts.filter(c => !newIds.has(c.id)), ...contracts];
  await db.putMany('earnContracts', contracts);
  // Fees are kept by their row, so loading a file again updates rather than repeats.
  const fees = parsed.flatMap(p => p.fees ?? []).map(({ key, trade, ...f }) => ({
    coin: '', qty: 0, amount: 0, ...f, id: `${account.id}:${key}:${f.kind}`, accountId: account.id, tradeId: trade ? tradeKey(trade) : '', updatedAt: Date.now(),
  }));
  const feeIds = new Set(fees.map(f => f.id));
  A.S.brokerFees = [...A.S.brokerFees.filter(f => !feeIds.has(f.id)), ...fees];
  await db.putMany('brokerFees', fees);
  // F&O trades and P&L statements, kept apart from the share trades.
  const knownFno = new Set(A.S.fnoTrades.filter(t => t.accountId === account.id).map(t => t.id));
  const fno = [];
  for (const t of parsed.flatMap(p => p.fno ?? [])) {
    const id = tradeKey(t);
    if (knownFno.has(id)) continue;
    knownFno.add(id);
    fno.push({ ...t, id, accountId: account.id, updatedAt: Date.now() });
  }
  A.S.fnoTrades.push(...fno);
  await db.putMany('fnoTrades', fno);
  const fnoSheets = parsed.filter(p => p.statement).map(p => ({ ...p.statement, id: `${account.id}:${p.statement.from}:${p.statement.to}`, accountId: account.id, updatedAt: Date.now() }));
  const sheetIds = new Set(fnoSheets.map(s => s.id));
  A.S.fnoStatements = [...A.S.fnoStatements.filter(s => !sheetIds.has(s.id)), ...fnoSheets];
  await db.putMany('fnoStatements', fnoSheets);
  const statements = parsed.filter(p => p.kind === 'holdings').sort((a, b) => a.asOf.localeCompare(b.asOf));
  const latest = statements.at(-1);
  if (latest && latest.asOf >= (holdingsOf(account.id)?.asOf ?? '')) {
    const rec = { id: account.id, asOf: latest.asOf, rows: latest.holdings, updatedAt: Date.now() };
    A.S.brokerHoldings = [...A.S.brokerHoldings.filter(h => h.id !== account.id), rec];
    await db.put('brokerHoldings', rec);
  }
  await linkFunds(account);
  account.updatedAt = Date.now();
  await A.persist('brokerAccounts', account);
  invalidate();
  A.toast(`Loaded ${A.plural(fresh.length, 'new trade')}${fno.length ? `, ${A.plural(fno.length, 'F&O trade')}` : ''}${fnoSheets.length ? `, ${A.plural(fnoSheets.length, 'F&O P&L statement')}` : ''}${latest ? ` and holdings as on ${day(latest.asOf)}` : ''}${skipped ? `, skipped ${skipped} other rows` : ''}`);
  if (parsed.length) {
    const lastTrade = [...fresh, ...fno].reduce((d, t) => (t.date > d ? t.date : d), '');
    const dataTo = [lastTrade, latest?.asOf ?? ''].sort().at(-1);
    const parts = [A.plural(fresh.length, 'new trade'), latest && `holdings as on ${day(latest.asOf)} (${A.plural(latest.holdings.length, 'row')})`, fees.length && A.plural(fees.length, 'fee'), fno.length && A.plural(fno.length, 'F&O trade'), fnoSheets.length && A.plural(fnoSheets.length, 'F&O P&L statement'), contracts.length && A.plural(contracts.length, 'Earn contract'), skipped && `${skipped} other rows skipped`].filter(Boolean);
    logImport({
      category: 'broker', source: account.name, accountId: account.id, what: `${A.plural(parsed.length, 'file')} loaded`,
      points: fresh.length + fno.length + fnoSheets.length + (latest?.holdings.length ?? 0) + fees.length + contracts.length, detail: parts.join(', '), dataTo,
    });
  }
  refreshMarket();
}

/* ---------- holdings table ---------- */

const sortDirLabel = () => (columnOf(V.sort).text
  ? (V.dir > 0 ? 'A to Z ▲' : 'Z to A ▼')
  : (V.dir > 0 ? 'Low to high ▲' : 'High to low ▼'));

const linesInView = c => c.lines.filter(l => V.asset === 'all' || ASSETS[V.asset].groups.includes(l.group));

function rowsToShow(c) {
  const q = V.q.trim().toLowerCase();
  const rows = linesInView(c)
    .filter(l => (V.show === 'sold' ? l.qty <= EPS : V.show === 'current' ? l.qty > EPS : true))
    .filter(l => !q || `${l.symbol} ${l.name}`.toLowerCase().includes(q));
  const col = columnOf(V.sort);
  return rows.sort((a, b) => {
    if (col.text) return (a[col.key] || '').localeCompare(b[col.key] || '') * V.dir;
    return ((valueOf(col, a) ?? -Infinity) - (valueOf(col, b) ?? -Infinity)) * V.dir;
  });
}

// Indian and US holdings always group by asset type first, Indian ones then by index,
// then by the group-by choice; a level whose holdings all fall in one band is left
// out. All markets together keep the one group-by choice, with stocks split by index
// under Asset type.
let nested = null; // 'in' or 'us' when holdings group by asset type first
let viewAccount = null; // the broker whose page this is, null on Consolidated

// Activity: how long since the holding was last bought or sold at the brokers shown,
// a demerged one by its parent's trades. Any asset type, not only stocks.
const ACTIVITY = ['Active (under 1 year)', 'Over 1 year', 'Over 3 years', 'Over 5 years', 'No trades'];
GROUPINGS.activity = {
  label: 'Activity',
  order: ACTIVITY,
  rule: 'By the last buy or sale at your brokers, splits and bonuses left out; a demerged holding by its parent\'s. Active: within a year. Then over 1, 3 or 5 years ago.',
  band: l => {
    const last = tradeSpan(l.holders ?? (viewAccount ? [viewAccount] : []), l.symbol)?.last;
    if (!last) return ACTIVITY[4];
    const years = (Date.now() - Date.parse(last)) / (365.25 * 864e5);
    return years < 1 ? ACTIVITY[0] : years < 3 ? ACTIVITY[1] : years < 5 ? ACTIVITY[2] : ACTIVITY[3];
  },
};
const bandFor = (key, l) => (key === 'activity' ? GROUPINGS.activity.band(l) : bandOf(key, l));
// The index level, for Indian stocks, is on a switch, on unless turned off.
const withIndex = () => nested === 'in' && A.ls.get('pfIndexLevel', true);
// Asset types folded away, by name, kept between visits.
const folded = () => new Set(A.ls.get('pfFolded', []));
function fold(name) {
  const set = folded();
  if (!set.delete(name)) set.add(name);
  A.ls.set('pfFolded', [...set]);
}
const detailKey = () => (['asset', 'index'].includes(groupKey()) ? null : groupKey());
function splitBy(key, list) {
  const names = orderBands(key, new Set(list.map(r => bandFor(key, r))));
  return names.length < 2 ? null : names.map(name => ({ name, rows: list.filter(r => bandFor(key, r) === name) }));
}
function groupTree(rows) {
  syncMembers();
  if (!nested) return bucketsOf(rows).map(([name, list]) => ({ name, rows: list, kids: name === 'Stocks' && groupKey() === 'asset' ? splitBy('index', list) ?? [] : [] }));
  const k3 = detailKey();
  const third = list => (k3 ? splitBy(k3, list) ?? [] : []);
  return GROUPS.filter(g => rows.some(r => r.group === g)).map(name => {
    const list = rows.filter(r => r.group === name);
    // Index, sector and the ratings describe companies, so only stocks go further.
    if (name !== 'Stocks') return { name, rows: list, kids: [] };
    const byIndex = withIndex() ? splitBy('index', list) : null;
    return { name, rows: list, kids: byIndex ? byIndex.map(n => ({ ...n, kids: third(n.rows) })) : third(list) };
  });
}
const valueOfRows = list => list.reduce((n, r) => n + (r.value ?? 0), 0);

function holdingsTable(account, c) {
  const rows = rowsToShow(c);
  if (!rows.length) return `<div class="empty">${icon('card')}<p>${V.q ? 'No holdings match.' : 'No holdings here. Load a tradebook or add a transaction.'}</p></div>`;
  const node = (n, depth, total) => {
    const body = n.kids?.length ? n.kids.map(k => node(k, depth + 1, valueOfRows(n.rows))).join('') : groupTable(account, n.rows);
    if (!depth) return `<details class="pf-group" data-pf-group="${A.esc(n.name)}"${folded().has(n.name) ? '' : ' open'}><summary><h2>${icon('chevron')}${A.esc(n.name)} (${n.rows.length})</h2></summary>${body}</details>`;
    const share = total ? ` · ${(valueOfRows(n.rows) / total * 100).toFixed(1)}%` : '';
    const h = depth === 1 ? 'h3' : 'h4';
    return `<div class="pf-subgroup pf-depth-${depth}"><${h}>${A.esc(n.name)} <span class="muted">· ${n.rows.length}${share}</span></${h}>${body}</div>`;
  };
  return groupTree(rows).map(n => node(n, 0, 0)).join('');
}

function bucketsOf(rows) {
  const key = groupKey();
  if (key === 'index') syncMembers();
  const names = key === 'asset'
    ? GROUPS.filter(g => rows.some(r => r.group === g))
    : orderBands(key, new Set(rows.map(r => bandFor(key, r))));
  const inGroup = key === 'asset' ? (r, g) => r.group === g : (r, g) => bandFor(key, r) === g;
  return names.map(g => [g, rows.filter(r => inGroup(r, g))]);
}

// One line a bucket. Sold holdings count too, so the total ties to the cards above.
function summaryTable(c) {
  const rows = linesInView(c);
  if (!rows.length) return `<div class="empty">${icon('card')}<p>No holdings here.</p></div>`;
  const all = summarizeAll(rows);
  const line = (s, list) => `<td class="num">${list.filter(l => l.qty > EPS).length}</td>
    <td class="num">${money(s.cost)}</td>
    <td class="num">${money(s.value)}</td>
    <td class="num">${all.value ? plainPct(s.value / all.value * 100) : '–'}</td>
    <td class="num ${tone(s.dayGain)}">${money(s.dayGain, true)}<small>${pct(s.dayPct)}</small></td>
    <td class="num ${tone(s.gain)}">${money(s.gain, true)}<small>${pct(s.gainPct)}</small></td>
    <td class="num ${tone(s.xirr)}">${pct(s.xirr)}</td>
    <td class="num">${money(s.dividends)}</td>
    <td class="num ${tone(s.realized)}">${money(s.realized, true)}<small>${pct(s.realizedPct)}</small></td>`;
  // On a phone each group is a card, as the table's nine columns would scroll sideways.
  const card = (name, s, list, total = false) => `<div class="pf-sum-card${total ? ' total' : ''}">
    <div class="pf-sum-head"><b>${A.esc(name)}</b><span class="muted small">${A.plural(list.filter(l => l.qty > EPS).length, 'holding')}${all.value ? ` · ${plainPct(s.value / all.value * 100)}` : ''}</span></div>
    <div class="pf-sum-value"><b>${money(s.value)}</b><span class="muted small">Invested ${money(s.cost)}</span></div>
    <dl class="pf-sum-grid">
      <div><dt>Day gain</dt><dd class="${tone(s.dayGain)}">${money(s.dayGain, true)} <small>${pct(s.dayPct)}</small></dd></div>
      <div><dt>Total gain</dt><dd class="${tone(s.gain)}">${money(s.gain, true)} <small>${pct(s.gainPct)}</small></dd></div>
      <div><dt>XIRR</dt><dd class="${tone(s.xirr)}">${pct(s.xirr)}</dd></div>
      <div><dt>Dividends</dt><dd>${money(s.dividends)}</dd></div>
      <div><dt>Realized gain</dt><dd class="${tone(s.realized)}">${money(s.realized, true)} <small>${pct(s.realizedPct)}</small></dd></div>
    </dl></div>`;
  const flat = [];
  const walk = (n, depth, root) => { flat.push({ ...n, depth, root }); (n.kids ?? []).forEach(k => walk(k, depth + 1, root)); };
  groupTree(rows).forEach(n => walk(n, 0, n.name));
  const shut = folded();
  const hide = n => (n.depth && shut.has(n.root) ? ' hidden' : '');
  const toggle = n => (!n.depth && n.kids?.length ? `<button class="pf-fold" data-pf-fold="${A.esc(n.name)}" aria-expanded="${!shut.has(n.name)}" aria-label="${shut.has(n.name) ? 'Show' : 'Hide'} ${A.esc(n.name)} groups">${icon('chevron')}</button>` : '');
  const cards = `<div class="pf-sum-cards">${flat.map(n => card(n.name, summarizeAll(n.rows), n.rows).replace('class="pf-sum-card', `${hide(n)} class="pf-sum-card pf-depth-${n.depth}`).replace('<b>', `${toggle(n)}<b>`)).join('')}${card('Total', all, rows, true)}</div>`;
  return `${cards}<div class="holdings-wrap pf-sum-table"><table class="holdings pf-summary">
    <thead><tr><th>${A.esc(nested ? ['Asset type', withIndex() && 'Index', detailKey() && GROUPINGS[detailKey()].label].filter(Boolean).join(' › ') : GROUPINGS[groupKey()].label)}</th>${['Holdings', 'Invested', 'Market value', 'Share', 'Day gain', 'Total gain', 'XIRR', 'Dividends', 'Realized gain'].map(h => `<th class="num">${h}</th>`).join('')}</tr></thead>
    <tbody>${flat.map(n => `<tr class="pf-depth-${n.depth}"${hide(n)}><th scope="row">${toggle(n)}${A.esc(n.name)}</th>${line(summarizeAll(n.rows), n.rows)}</tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${line(all, rows)}</tr></tfoot>
  </table></div>`;
}

// Index, sector, market cap and the ratings are about stocks, so a crypto broker's
// holdings stay in one list, whatever grouping is chosen for the others.
let groupsOff = false;
const groupKey = () => {
  if (groupsOff) return 'asset';
  const key = A.ls.get('pfGroupBy', 'asset');
  return GROUPINGS[key] ? key : 'asset';
};

// Nifty 50, Next 50 and Midcap 150 members, for the Index grouping. NSE changes them
// twice a year, so they're checked weekly and kept with the public data.
const MEMBERS_KEY = 'IX:members';
let membersLoading = false;
const syncMembers = () => setIndexMembers(A.S.market.find(m => m.symbol === MEMBERS_KEY)?.members);
async function refreshMembers() {
  const rec = A.S.market.find(m => m.symbol === MEMBERS_KEY);
  // Lists missing despite a recent check mean they were lost, so they download again.
  const have = Object.values(rec?.members ?? {}).some(l => l?.length);
  if (membersLoading || (have && Date.now() - (rec?.quotedAt ?? 0) < EVENTS_MAX_AGE)) return;
  membersLoading = true;
  try {
    const members = await indexMembers();
    const count = Object.values(members).reduce((n, l) => n + l.length, 0);
    if (!count) return;
    const t = Date.now();
    await db.put('market', saveMarket(MEMBERS_KEY, { name: 'Nifty index members', price: 0, members, quotedAt: t }));
    syncMembers();
    logImport({ category: 'public', source: 'Index members', what: 'Nifty 50, Next 50 and Midcap 150 lists', points: count, detail: Object.entries(members).map(([k, l]) => `${l.length} ${{ nifty50: 'Nifty 50', next50: 'Nifty Next 50', mid150: 'Nifty Midcap 150' }[k]}`).join(', '), dataTo: isoDay(t) });
    if (['index', 'asset'].includes(groupKey())) redraw();
  } catch {
    // Tried again on the next visit.
  } finally {
    membersLoading = false;
  }
}

function columnHeader(col) {
  const on = V.sort === col.key;
  return `<th${col.text ? '' : ' class="num"'} aria-sort="${on ? (V.dir > 0 ? 'ascending' : 'descending') : 'none'}"><span class="pf-th"><button data-sort="${col.key}">${col.label}${on ? (V.dir > 0 ? ' ▲' : ' ▼') : ''}</button>${col.src ? info(col.src) : ''}</span></th>`;
}

function groupTable(account, rows) {
  const total = summarizeAll(rows);
  const COLS = columns();
  const cell = (col, r) => {
    const v = valueOf(col, r);
    if (col.links) return `<td class="pf-name" title="${A.esc(v)}">${r.holders.map(a => `<a class="pf-link" href="${accountPath(a.id)}/h/${encodeURIComponent(r.symbol)}">${A.esc(a.name)}</a>`).join(', ')}</td>`;
    if (col.text) return `<td class="pf-name" title="${A.esc(v)}">${A.esc(v) || '–'}</td>`;
    const sub = col.sub?.(r);
    return `<td class="num ${col.tone ? tone(v) : ''}">${col.f(v, r)}${sub ? `<small>${sub}</small>` : ''}</td>`;
  };
  const totals = { xirr: total.xirr, cost: total.cost, value: total.value, dividends: total.dividends, dayGain: total.dayGain, dayPct: total.dayPct, gain: total.gain, gainPct: total.gainPct, realized: total.realized, realizedPct: total.realizedPct, periodChange: changeOf(total).amount };
  return `<div class="holdings-wrap${tableView() === 'basic' ? ' pf-basic-wrap' : ''}"><table class="holdings${tableView() === 'basic' ? ' pf-basic' : ''}">
    <thead><tr>${COLS.map(columnHeader).join('')}</tr></thead>
    <tbody>${rows.map(r => {
      const owners = account ? [account] : r.holders;
      // Review and lock notes are details, so the basic view leaves them out.
      const basic = tableView() === 'basic';
      const details = basic ? '' : owners.map(a => reviewDetails(a, r.symbol)).filter(Boolean).join(' · ');
      const locked = basic ? '' : owners.map(a => lockedLine(a, r.symbol)).filter(Boolean).join(' · ');
      return `<tr>
      <th scope="row"><a href="${accountPath(owners[0].id)}/h/${encodeURIComponent(r.symbol)}">${A.esc(r.symbol)}</a>${stockChips(owners[0], r.symbol)}${ageMarker(owners, r.symbol)}${COLS[0].sub?.(r) ? `<small class="pf-row-name">${COLS[0].sub(r)}</small>` : ''}</th>
      ${COLS.slice(1).map(col => cell(col, r)).join('')}
    </tr>${details ? `<tr class="lot-note"><td colspan="${COLS.length}">${icon('check')}${A.esc(details)}</td></tr>` : ''}${locked ? `<tr class="lot-note"><td colspan="${COLS.length}">${icon('lock')}${A.esc(locked)}</td></tr>` : ''}`;
    }).join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${COLS.slice(1).map(col => (col.key in totals ? `<td class="num ${col.tone ? tone(totals[col.key]) : ''}">${col.f(totals[col.key], total)}${col.sub?.(total) ? `<small>${col.sub(total)}</small>` : ''}</td>` : '<td></td>')).join('')}</tr></tfoot>
  </table></div>`;
}

function reconChip(account, c) {
  if (!c.recon) return '';
  const bad = c.recon.filter(x => x.status !== 'ok').length;
  const label = bad ? `${bad} to reconcile` : 'Reconciled';
  return `<a class="btn sm" href="${accountPath(account.id)}/reconcile">${icon(bad ? 'alert' : 'check')}<span>${label}</span></a>`;
}

// The table view and Columns buttons.
const tableTools = () => `${viewToggle()}${tableView() === 'all' ? `<button class="btn sm" data-act="pf-columns">${icon('columns')}<span>Columns</span></button>` : ''}`;

// Group by with the table tools. With no grouping, as for a crypto broker, the
// tools sit on the Sort row instead.
function groupRow(summary) {
  if (groupsOff) return '';
  return `<div class="pf-sort">
        <label for="pf-group">Group by</label>
        <select class="select" id="pf-group">${(nested
          ? [['asset', 'Asset type only'], ...Object.entries(GROUPINGS).filter(([k]) => !['asset', 'index'].includes(k)).map(([k, g]) => [k, g.label])].map(([k, label]) => `<option value="${k}"${k === (detailKey() ?? 'asset') ? ' selected' : ''}>${label}</option>`)
          : Object.entries(GROUPINGS).map(([k, g]) => `<option value="${k}"${k === groupKey() ? ' selected' : ''}>${g.label}</option>`)).join('')}</select>
        ${nested === 'in' ? `<button class="btn sm pf-index-level" id="pf-index-level" aria-pressed="${withIndex()}" title="Group Indian stocks by Nifty index before the group-by choice">${icon(withIndex() ? 'check' : 'list')}<span>Index level</span></button>` : ''}
        ${summary ? '' : tableTools()}
      </div>`;
}

// The holdings page shared by each broker and the consolidated view, where account is null.
function holdingsBody(account, c, { filter = '', notes = '', tools = '', summary = false, crypto = false }) {
  groupsOff = crypto || account?.kind === 'crypto';
  viewAccount = account ?? null;
  const market = account ? accountMarkets(account)[0] : consolidatedMarket().id;
  nested = !groupsOff && ['in', 'us'].includes(market) ? market : null;
  const tabs = Object.entries(ASSETS).filter(([, a]) => c.lines.some(l => a.groups.includes(l.group)));
  if (!tabs.some(([k]) => k === V.asset)) V.asset = 'all';
  if (!columns().some(col => col.key === V.sort)) V.sort = 'value';
  const inView = linesInView(c);
  const open = inView.filter(l => l.qty > EPS).length;
  const sold = inView.length - open;
  return `
      ${filter}
      ${tabs.length > 1 ? `<div class="seg pf-assets" role="group" aria-label="Asset type">
        ${[['all', 'All'], ...tabs.map(([k, a]) => [k, a.label])].map(([k, l]) => `<button data-asset="${k}" aria-pressed="${V.asset === k}">${l}</button>`).join('')}
      </div>` : ''}
      ${summaryStats(summarizeAll(inView))}
      <div class="status" id="pf-status">${statusLine()}</div>
      ${notes}
      <div class="period">
        ${summary ? '' : `<div class="seg" role="group" aria-label="Which holdings">
          ${[['current', `Current (${open})`], ['sold', `Sold (${sold})`], ['all', 'All']].map(([k, l]) => `<button data-show="${k}" aria-pressed="${V.show === k}">${l}</button>`).join('')}
        </div>`}
        ${tools}
      </div>
      ${summary ? '' : `<label class="search flush">${icon('search')}<input type="search" id="pf-q" placeholder="Search holdings" value="${A.esc(V.q)}" autocomplete="off"></label>
      <div class="pf-sort">
        <label for="pf-sort">Sort by</label>
        <select class="select" id="pf-sort">${columns().map(col => `<option value="${col.key}"${col.key === V.sort ? ' selected' : ''}>${col.label}</option>`).join('')}</select>
        <button class="btn sm" id="pf-dir">${sortDirLabel()}</button>
        ${groupsOff ? tableTools() : ''}
      </div>`}
      ${groupRow(summary)}
      <div id="pf-table">${summary ? summaryTable(c) : holdingsTable(account, c)}</div>`;
}

function bindHoldings(table, again) {
  const draw = () => {
    A.$('#pf-table').innerHTML = table();
    if (!A.$('#pf-sort')) return;
    A.$('#pf-sort').value = V.sort;
    A.$('#pf-dir').textContent = sortDirLabel();
  };
  const sortBy = key => {
    V.sort = key;
    V.dir = columnOf(key).text ? 1 : -1;
    draw();
  };
  A.$('#pf-sort')?.addEventListener('change', e => sortBy(e.target.value));
  A.$('#pf-group')?.addEventListener('change', e => { A.ls.set('pfGroupBy', e.target.value); draw(); if (['index', 'asset'].includes(e.target.value)) refreshMembers(); });
  A.$('#pf-dir')?.addEventListener('click', () => { V.dir = -V.dir; draw(); });
  A.$('#pf-q')?.addEventListener('input', e => { V.q = e.target.value; draw(); });
  A.view.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => { V.show = b.dataset.show; again(); }));
  A.view.querySelectorAll('[data-asset]').forEach(b => b.addEventListener('click', () => { V.asset = b.dataset.asset; again(); }));
  A.$('#pf-index-level')?.addEventListener('click', e => {
    const on = !withIndex();
    A.ls.set('pfIndexLevel', on);
    e.currentTarget.setAttribute('aria-pressed', on);
    e.currentTarget.querySelector('.i')?.replaceWith(document.createRange().createContextualFragment(icon(on ? 'check' : 'list')));
    draw();
  });
  // An asset type opened or folded in the detailed view is remembered; toggle
  // doesn't bubble, so it's caught on the way down.
  A.$('#pf-table').addEventListener('toggle', e => {
    const d = e.target;
    if (!d.matches?.('details[data-pf-group]')) return;
    if (folded().has(d.dataset.pfGroup) === d.open) fold(d.dataset.pfGroup);
  }, true);
  A.$('#pf-table').addEventListener('click', e => {
    const f = e.target.closest('[data-pf-fold]');
    if (f) { fold(f.dataset.pfFold); draw(); return; }
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    if (V.sort !== b.dataset.sort) return sortBy(b.dataset.sort);
    V.dir = -V.dir;
    draw();
  });
}

// Whether broker pages leave out the in-between trades behind cost resets. Crypto
// never does, as its gains are taxed the same however long it's held.
const brokerSkip = () => A.ls.get('pfBrokerSkipResets', false);

// The switch shows only where there's an in-between trade to leave out.
function skipSwitch(account) {
  if (account.kind === 'crypto' || !computed(account, true).dropped?.length) return '';
  return `<label class="switch pf-detail" title="Leave out shares bought on top of a long-term holding and sold within a year, so the long-held shares keep their first cost"><input type="checkbox" id="pf-skip-resets"${brokerSkip() ? ' checked' : ''}><span>Leave out in-between trades</span></label>`;
}

function ignoredPanel(account) {
  const list = account.ignoreTickers ?? [];
  if (!list.length) return '';
  const { positions } = computed(account);
  return `<section class="panel"><h2>Ignored tickers · ${list.length}</h2>
    <p class="muted small chart-note">Left out of holdings and totals, and no public data is loaded for them. Their trades, and anything already realized, are kept.</p>
    <ul class="yb-issues">${list.map(s => { const p = positions.get(s); return `<li><b>${A.esc(s)}</b> <span class="muted small">${p ? `${qtyText(positionQty(p))} held, cost ${money(positionCost(p))}` : 'No longer held'}</span></li>`; }).join('')}</ul>
    <div class="btn-row"><button class="btn sm" data-act="pf-edit-broker" data-id="${account.id}">${icon('edit')}<span>Edit</span></button></div></section>`;
}

// The broker's name, whether it's inactive, and the tickers to leave out.
async function editBroker(id) {
  const account = accountById(id);
  const { positions, held } = computed(account);
  const now = new Set(account.ignoreTickers ?? []);
  const rows = [...now].map(symbol => ({ symbol, qty: positions.has(symbol) ? positionQty(positions.get(symbol)) : 0 })).concat(held.map(l => ({ symbol: l.symbol, name: l.name, qty: l.qty, unpriced: l.price == null })));
  rows.sort((a, b) => now.has(b.symbol) - now.has(a.symbol) || !!b.unpriced - !!a.unpriced || a.symbol.localeCompare(b.symbol));
  const answer = formDialog('Edit broker', `
    <label class="f"><span>Name</span><input name="name" maxlength="80" required value="${A.esc(account.name)}" autocomplete="off"></label>
    <label class="switch"><input type="checkbox" name="hidden"${account.hidden ? ' checked' : ''}><span>Inactive: hide from the Portfolio page</span></label>
    <fieldset class="pf-ignore"><legend>Tickers to ignore</legend>
      <p class="muted small">Ticked ones are left out of holdings and totals, and no public data is loaded for them. Untick to bring one back.</p>
      ${rows.length > 8 ? '<input type="search" id="pf-ig-q" placeholder="Find a ticker" aria-label="Find a ticker" autocomplete="off">' : ''}
      <div class="pf-ignore-list">${rows.map(x => `<label class="switch" data-find="${A.esc(`${x.symbol} ${x.name ?? ''}`.toLowerCase())}"><input type="checkbox" name="ig:${A.esc(x.symbol)}"${now.has(x.symbol) ? ' checked' : ''}><span>${A.esc(x.symbol)}${x.unpriced ? ' <span class="yb-badge yb-warn">No price</span>' : ''}<small class="muted">${x.name && x.name !== x.symbol ? `${A.esc(x.name)} · ` : ''}${qtyText(x.qty)} held</small></span></label>`).join('') || '<p class="muted small">Nothing is held here.</p>'}</div>
    </fieldset>`, 'Save');
  // Enter in the search box would otherwise save the form.
  const q = A.$('#pf-ig-q');
  q?.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  q?.addEventListener('input', () => A.$('#modal').querySelectorAll('[data-find]').forEach(el => { el.hidden = !el.dataset.find.includes(q.value.trim().toLowerCase()); }));
  const v = await answer;
  if (!v) return;
  const ignore = Object.keys(v).filter(k => k.startsWith('ig:')).map(k => k.slice(3));
  const back = [...now].some(s => !ignore.includes(s));
  Object.assign(account, { name: v.name.trim() || account.name, ignoreTickers: ignore, hidden: !!v.hidden, updatedAt: Date.now() });
  if (!ignore.length) delete account.ignoreTickers;
  if (!v.hidden) delete account.hidden;
  await A.persist('brokerAccounts', account);
  invalidate();
  A.refresh();
  // A ticker brought back may have gone without prices for a while.
  if (back) refreshMarket();
}

function accountView(r) {
  const account = accountById(r.id);
  const skip = brokerSkip() && account.kind !== 'crypto';
  const c = computed(account, skip);
  const tools = `${reconChip(account, c)}${skipSwitch(account)}<input id="pf-files" type="file" multiple accept=".xlsx,.xls,.csv" hidden>`;
  A.view.innerHTML = `
    ${hero(account.name, `${account.broker} · ${KINDS[account.kind]}${account.clientId ? ` · ${account.clientId}` : ''}`, HOME,
      `${headButton('pf-load', 'upload', 'Load broker files')}${headButton('pf-edit-broker', 'edit', 'Edit broker', account.id)}${headButton('pf-refresh', 'restore', 'Refresh prices')}${moreButton('pf-menu', 'Account options', account.id)}`)}
    <div class="scroll"><div class="pay-page pf-page">
      ${tickerStrip(accountMarkets(account))}
      ${holdingsBody(account, c, { tools, notes: skip && c.dropped?.length ? droppedPanel([{ account, c, rate: 1 }]) : '' })}
      ${ignoredPanel(account)}
      ${lostPanel(account, c)}
      ${feesPanel(account, c)}
    </div></div>
    <a class="fab" href="${accountPath(account.id)}/trade" aria-label="Add transaction">${icon('plus')}</a>`;
  bindHoldings(() => holdingsTable(account, computed(account, skip)), () => accountView(r));
  mountMarquee();
  A.$('#pf-skip-resets')?.addEventListener('change', e => {
    A.ls.set('pfBrokerSkipResets', e.target.checked);
    const top = A.$('.scroll')?.scrollTop ?? 0;
    accountView(r);
    A.$('.scroll').scrollTop = top;
  });
  A.$('#pf-files').addEventListener('change', async e => {
    const files = e.target.files;
    if (files.length) await loadFiles(account, files);
    A.refresh();
  });
}

/* ---------- consolidated ---------- */

const summaryOnly = () => A.ls.get('pfConsolidatedView', 'summary') === 'summary';

function brokerFilter(list) {
  const chosen = list.filter(a => pickedBrokers.has(a.id));
  const button = (id, name, on) => `<button data-broker="${id}" aria-pressed="${on}">${A.esc(name)}</button>`;
  return `<div class="seg pf-assets" role="group" aria-label="View">
        ${[['summary', 'Summary', summaryOnly()], ['detailed', 'Detailed', !summaryOnly()]].map(([k, l, on]) => `<button data-view="${k}" aria-pressed="${on}">${l}</button>`).join('')}
      </div>
      <div class="seg pf-assets" role="group" aria-label="Brokers">
        ${button('all', 'All brokers', !chosen.length)}${list.map(a => button(a.id, a.name, pickedBrokers.has(a.id))).join('')}
      </div>`;
}

// The Consolidated page shows one market at a time, each with its own brokers,
// summary and holdings, or all of them together.
const CONSOLIDATED_TABS = [...MARKET_GROUPS, { id: 'all', label: 'All markets' }];
function consolidatedMarket() {
  const have = new Set(accounts().map(a => accountMarkets(a)[0]));
  const tabs = CONSOLIDATED_TABS.filter(t => t.id === 'all' || have.has(t.id));
  const id = A.ls.get('pfConsolidatedMarket', tabs[0]?.id ?? 'all');
  return { tabs, id: tabs.some(t => t.id === id) ? id : tabs[0]?.id ?? 'all' };
}

function consolidatedView() {
  const market = consolidatedMarket();
  const list = accounts().filter(a => market.id === 'all' || accountMarkets(a)[0] === market.id);
  for (const id of [...pickedBrokers]) if (!list.some(a => a.id === id)) pickedBrokers.delete(id);
  const marketTabs = market.tabs.length > 2 ? `<div class="seg pf-assets pf-tabs" role="tablist" aria-label="Market">${market.tabs.map(t => `<button role="tab" data-market="${t.id}" aria-pressed="${t.id === market.id}" aria-selected="${t.id === market.id}">${MARKET_MARK[t.id] ?? ''}<span>${t.label}</span></button>`).join('')}</div>` : '';
  const c = { lines: consolidatedLines(list) };
  const held = c.lines.filter(l => l.qty > EPS).length;
  const count = new Set(c.lines.flatMap(l => l.holders.map(a => a.id))).size;
  const tools = '';
  const summary = summaryOnly();
  A.view.innerHTML = `
    ${hero('Consolidated portfolio', `${A.plural(held, 'holding')} · ${A.plural(count, 'broker')}`, HOME, `${headButton('pf-refresh', 'restore', 'Refresh prices')}${headButton('pf-excel', 'download', 'Export Excel')}`)}
    <div class="scroll"><div class="pay-page pf-page">
      ${holdingsBody(null, c, { filter: marketTabs + brokerFilter(list), notes: fxNote(list), tools, summary, crypto: market.id === 'crypto' })}
    </div></div>`;
  bindHoldings(() => (summary ? summaryTable(c) : holdingsTable(null, c)), consolidatedView);
  A.view.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { A.ls.set('pfConsolidatedView', b.dataset.view); consolidatedView(); }));
  A.view.querySelectorAll('[data-market]').forEach(b => b.addEventListener('click', () => { A.ls.set('pfConsolidatedMarket', b.dataset.market); pickedBrokers.clear(); consolidatedView(); }));
  A.view.querySelectorAll('[data-broker]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.broker;
    if (id === 'all') pickedBrokers.clear();
    else if (!pickedBrokers.delete(id)) pickedBrokers.add(id);
    if (pickedBrokers.size === list.length) pickedBrokers.clear();
    consolidatedView();
  }));
}

async function chooseColumns() {
  const picked = new Set(chosenColumns().map(c => c.key));
  const v = await formDialog('Columns', `<div class="pf-columns">${OPTIONAL.map(g => `<fieldset><legend>${g.group}</legend>
    ${g.cols.map(c => `<label class="switch"><input type="checkbox" name="${c.key}"${picked.has(c.key) ? ' checked' : ''}><span>${c.label}</span></label>`).join('')}
  </fieldset>`).join('')}</div>`, 'Apply');
  if (!v) return;
  A.ls.set('pfColumns', OPTIONAL_COLUMNS.filter(c => v[c.key] === 'on').map(c => c.key));
  if (!columns().some(c => c.key === V.sort)) V.sort = 'value';
  A.refresh();
}

function showSource(id) {
  const point = DATA_POINTS.find(d => d.id === id);
  const names = [...new Set(point.sources.map(s => SOURCES[s].name))].join(', ');
  A.toast(`Source: ${names}`, { label: 'Disclosure', fn: () => A.go(`${HOME}/disclosure`) });
}

function disclosureView() {
  const used = Object.entries(SOURCES);
  const rules = Object.values(GROUPINGS).filter(g => g.rule);
  A.view.innerHTML = `
    <header class="topbar">${A.upButton(HOME)}<div class="titles"><h1>Data disclosure</h1><p>Where every outside figure comes from</p></div>${A.menuButton}</header>
    <div class="scroll"><div class="pay-page pf-page">
      <p class="muted">Figures are for your own tracking, not investment advice. Free sources can be late, wrong or stop working, so check anything important against your broker. Only ticker symbols and fund or coin names are sent to these sources, never your quantities or amounts.</p>
      <section class="panel"><h2>Data sources (${used.length})</h2><div class="holdings-wrap"><table class="holdings lots pf-disclosure">
        <thead><tr><th>Source</th><th>Format</th><th>Timing</th><th>Notes</th></tr></thead>
        <tbody>${used.map(([, s]) => `<tr><td>${s.url ? `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${A.esc(s.name)}</a>` : A.esc(s.name)}</td><td>${A.esc(s.format)}</td><td>${A.esc(s.timing)}</td><td>${A.esc(s.note)}</td></tr>`).join('')}</tbody>
      </table></div></section>
      <section class="panel"><h2>Data points (${DATA_POINTS.length})</h2><div class="holdings-wrap"><table class="holdings lots pf-disclosure">
        <thead><tr><th>Figure</th><th>Source</th><th>Format</th><th>Timing</th><th>How it's worked out</th></tr></thead>
        <tbody>${DATA_POINTS.map(d => {
          const list = d.sources.map(s => SOURCES[s]);
          const unique = key => [...new Set(list.map(s => s[key]))].map(A.esc).join('<br>');
          return `<tr><td>${A.esc(d.label)}</td><td>${unique('name')}</td><td>${unique('format')}</td><td>${unique('timing')}</td><td>${A.esc(d.how ?? '')}</td></tr>`;
        }).join('')}</tbody>
      </table></div></section>
      <section class="panel"><h2>How holdings are grouped</h2><dl class="facts pf-rules">${rules.map(g => `<div><dt>${g.label}</dt><dd>${A.esc(g.rule)}</dd></div>`).join('')}</dl></section>
    </div></div>`;
}

/* ---------- reports ---------- */

// Dividends and Income tax keep their own year, starting on the current one (null until picked).
const R = { broker: 'all', year: 'all', otherYear: 'all', dividendYear: null, dividendBroker: 'all', taxYear: null };
const ANALYSIS = { goals: 'Milestones', metrics: 'Metrics' };
const FUNDAMENTAL = { rating: 'Ratings', lifecycle: 'Life cycle', lcrank: 'Life cycle ranks' };
// Reports, Portfolio analysis and Fundamental analysis share one page, each with its tabs.
const REPORT_PAGES = {
  reports: { title: 'Reports', tabs: null, first: 'dividends' },
  analysis: { title: 'Portfolio analysis', tabs: ANALYSIS, first: 'goals' },
  fundamental: { title: 'Fundamental analysis', tabs: FUNDAMENTAL, first: 'rating' },
};
const REPORTS = { timeline: 'Timeline', performance: 'Performance', dividends: 'Dividends', gains: 'Capital gains', tax: 'Income tax', resets: 'Cost resets', fno: 'F&O P&L', earn: 'Crypto earnings', fees: 'Fees' };

// Indian financial years run April to March, named by the year they start.
const fyStart = date => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
const fyNow = () => new Date().getFullYear() - (new Date().getMonth() < 3 ? 1 : 0);
const fyName = y => `FY${y}-${String(y + 1).slice(2)}`;
const monthKey = date => date.slice(0, 7);
const monthText = (key, opts) => A.fmt(new Date(`${key}-01T00:00:00`), opts);
const nextMonth = key => {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

// Each broker's positions, with a rate to bring its money into what's on screen.
function reportBrokers(pick = R.broker) {
  const list = accounts().filter(a => pick === 'all' || a.id === pick);
  shown = pick !== 'all' && list[0]?.currency === 'USD' ? 'USD' : CONFIG.currency;
  return list.map(a => ({ account: a, c: computed(a), rate: shown === CONFIG.currency && isUsd(a) ? fxRate() ?? 0 : 1 }));
}

// With no years, the report covers all time and has no year or detail choices.
// A report with broker tabs leaves out the broker choice.
function reportFilters(years, extra = '', brokerPick = true) {
  const year = years?.includes(Number(R.year)) ? R.year : 'all';
  R.year = year;
  return `<div class="pf-sort pf-filters">
    ${brokerPick ? `<label for="r-broker">Broker</label>
    <select class="select" id="r-broker"><option value="all">All brokers</option>${accounts().map(a => `<option value="${a.id}"${a.id === R.broker ? ' selected' : ''}>${A.esc(a.name)}</option>`).join('')}</select>` : ''}
    ${years ? `<label for="r-year">Year</label>
    <select class="select" id="r-year"><option value="all">All years</option>${years.map(y => `<option value="${y}"${String(y) === String(year) ? ' selected' : ''}>${fyName(y)}</option>`).join('')}</select>` : ''}
    <span class="pf-checks">${extra}${years ? `<label class="switch pf-detail"><input type="checkbox" id="r-detail"${detailed() ? ' checked' : ''}><span>Detailed report</span></label>` : ''}</span>
  </div>`;
}

const detailed = () => A.ls.get('pfReportDetail', false);
// Stocks that paid nothing stay out of the dividend grids until asked for.
const showQuiet = () => A.ls.get('pfDivNonPayers', false);

const inYear = date => R.year === 'all' || fyStart(date) === Number(R.year);

// One bar a month: April to March for a year, every month since the first for All.
function monthBars(amounts) {
  let keys;
  if (R.year === 'all') {
    const known = [...amounts.keys()].sort();
    if (!known.length) return '';
    keys = [];
    for (let k = known[0]; k <= known.at(-1); k = nextMonth(k)) keys.push(k);
  } else {
    const y = Number(R.year);
    keys = Array.from({ length: 12 }, (_, i) => `${i < 9 ? y : y + 1}-${String((i + 3) % 12 + 1).padStart(2, '0')}`);
  }
  const max = Math.max(...keys.map(k => amounts.get(k) ?? 0));
  if (!max) return '';
  const peak = keys.find(k => amounts.get(k) === max);
  const long = keys.length > 12;
  return `<section class="panel">
    <h2>Dividends by month</h2>
    <p class="muted small chart-note">Highest: ${monthText(peak, { month: 'long', year: 'numeric' })}, ${money(max)}</p>
    <div class="months${long ? ' long' : ''}">${keys.map(k => {
      const v = amounts.get(k) ?? 0;
      const text = `${monthText(k, { month: 'short', year: 'numeric' })}: ${money(v)}`;
      const label = !long ? monthText(k, { month: 'short' }) : k.endsWith('-01') ? k.slice(0, 4) : '';
      return `<button class="month" tabindex="-1" data-tip="${text}" aria-label="${text}"><span class="month-plot">${v ? `<span class="bar paid" style="height:${v / max * 100}%"></span>` : ''}</span><span class="month-name">${label}</span></button>`;
    }).join('')}</div>
  </section>`;
}

function dividendReport() {
  // This year is always a choice, even before its first dividend.
  const paidDates = new Map(accounts().map(a => [a, [...computed(a).positions.values()].flatMap(p => p.dividendEvents.map(d => d.date))]));
  const years = [...new Set([fyNow(), ...[...paidDates.values()].flat().map(fyStart)])].sort((a, b) => b - a);
  const filters = reportFilters(years, `<label class="switch pf-detail"><input type="checkbox" id="r-quiet"${showQuiet() ? ' checked' : ''}><span>Show non-paying stocks</span></label>`, false);
  // A tab for each broker with a dividend in the period, after Overall.
  const paying = accounts().filter(a => paidDates.get(a).some(inYear));
  const pick = paying.some(a => a.id === R.dividendBroker) ? R.dividendBroker : 'all';
  const tabBar = paying.length ? `<div class="seg pf-assets pf-tabs" role="tablist" aria-label="Broker">${[{ id: 'all', name: 'Overall' }, ...paying].map(a => `<button role="tab" data-div-broker="${a.id}" aria-pressed="${a.id === pick}" aria-selected="${a.id === pick}">${A.esc(a.name)}</button>`).join('')}</div>` : '';
  const brokers = reportBrokers(pick);
  const today = new Date().toISOString().slice(0, 10);
  const yearEnd = `${Number(R.year) + 1}-03-31`;
  const end = R.year === 'all' || yearEnd > today ? today : yearEnd;
  const byMonth = new Map();
  // One row a stock, adding up every broker on show. Brokers holding the same stock
  // are paid by the same dividend, so payments count its dates, not what each received.
  const byStock = new Map();
  let total = 0, heldAtEnd = 0;
  for (const { account, c, rate } of brokers) {
    const groups = new Map(c.lines.map(l => [l.symbol, l.group]));
    for (const p of c.positions.values()) {
      const held = costHeldAt(p, end) * rate;
      heldAtEnd += held;
      const paid = p.dividendEvents.filter(d => inYear(d.date));
      // Of those that didn't pay, only stocks and stock ETFs count, as the rest mostly pay nothing.
      if (!paid.length && !(held > 0 && ASSETS.equity.groups.includes(groups.get(p.symbol)))) continue;
      const key = marketPrefix(account) + p.symbol;
      const row = byStock.get(key) ?? { symbol: p.symbol, account, type: typeLabel(groups.get(p.symbol) ?? 'Stocks', isUsd(account)), best: -1, amount: 0, dates: new Set(), base: 0, soldBase: 0 };
      byStock.set(key, row);
      let amount = 0;
      for (const d of paid) {
        amount += d.amount * rate;
        row.dates.add(d.date);
        byMonth.set(monthKey(d.date), (byMonth.get(monthKey(d.date)) ?? 0) + d.amount * rate);
      }
      row.amount += amount;
      total += amount;
      // The row opens the stock at the broker that received the most.
      if (amount > row.best) Object.assign(row, { best: amount, account });
      // What was invested by the period's end. Shares sold before then still earned
      // their dividends, so they count at what was held when they last paid.
      const last = paid.reduce((x, d) => (d.date > x ? d.date : x), '');
      const sold = !held && last ? costHeldAt(p, last) * rate : 0;
      row.base += held + sold;
      row.soldBase += sold;
    }
  }
  const stocks = [...byStock.values()];
  const payers = stocks.filter(x => x.dates.size);
  const quiet = stocks.filter(x => !x.dates.size);
  const payments = payers.reduce((n, x) => n + x.dates.size, 0);
  const payingCost = payers.reduce((n, x) => n + x.base, 0);
  // Payers sold before the end count in the overall base too, so it covers the same dividends.
  const allCost = heldAtEnd + payers.reduce((n, x) => n + x.soldBase, 0);
  const yieldText = (amount, base) => (base ? `${(amount / base * 100).toFixed(2)}%` : '–');
  const list = [...payers, ...(showQuiet() ? quiet : [])].sort((a, b) => b.amount - a.amount);
  syncMembers();
  const payCount = rows => rows.reduce((n, x) => n + x.dates.size, 0);
  const sums = rows => {
    const amount = rows.reduce((n, x) => n + x.amount, 0);
    return `<td class="num">${payCount(rows)}</td><td class="num">${money(amount)}</td><td class="num">${yieldText(amount, rows.reduce((n, x) => n + x.base, 0))}</td>`;
  };
  const tickerRow = row => `<tr><td><a class="pf-link" href="${accountPath(row.account.id)}/h/${encodeURIComponent(row.symbol)}">${A.esc(row.symbol)}</a>${stockChips(row.account, row.symbol)}</td><td class="num">${row.dates.size}</td><td class="num">${money(row.amount)}</td><td class="num">${yieldText(row.amount, row.base)}</td></tr>`;
  // Indian stocks sit under their Nifty index, each headed by its own totals. With
  // no index lists loaded they'd all fall in one group, so they stay a plain list.
  const indexRows = rows => {
    const band = x => bandOf('index', { symbol: x.symbol, group: 'Stocks' });
    const names = orderBands('index', new Set(rows.map(band)));
    if (names.length < 2) return rows.map(tickerRow).join('');
    return names.map(name => {
      const list = rows.filter(x => band(x) === name);
      return `<tr class="pf-div-index"><th scope="rowgroup">${A.esc(name)} <span class="muted">· ${list.length}</span></th>${sums(list)}</tr>${list.map(tickerRow).join('')}`;
    }).join('');
  };
  // A grid for each market's stocks, and one for each other type of asset.
  const grids = TYPE_ORDER.filter(t => list.some(x => x.type === t)).map(type => {
    const rows = list.filter(x => x.type === type);
    const paid = rows.filter(x => x.dates.size);
    const count = stocks.filter(x => x.type === type).length;
    const title = type === 'Stocks' ? 'Indian stocks' : type === 'ETFs' ? 'Indian ETFs' : type;
    return `<section class="panel"><h2>${title}</h2>
      <p class="muted small chart-note">${paid.length === count ? `${count} paid` : `${paid.length} of ${count} paid`}</p>
      <div class="holdings-wrap"><table class="holdings lots pf-div-grid">
      <thead><tr><th>Ticker</th><th class="num">Payments</th><th class="num">Dividends</th><th class="num">Yield at cost</th></tr></thead>
      <tbody>${type === 'Stocks' ? indexRows(rows) : rows.map(tickerRow).join('')}</tbody>
      <tfoot><tr><td>Total</td>${sums(rows)}</tr></tfoot>
    </table></div></section>`;
  }).join('');
  return `${filters}
    ${tabBar}
    <div class="stats">
      ${stat(`Total dividends${info('dividends')}`, money(total), A.plural(payments, 'payment'))}
      ${stat(`Yield at cost: paying / overall${info('yieldOnCost')}`, `${yieldText(total, payingCost)} / ${yieldText(total, allCost)}`, R.year === 'all' ? 'All years together' : 'For this year')}
      ${stat('Stocks that paid / total stocks', `${payers.length} / ${payers.length + quiet.length}`, `Held by ${day(end)}, plus any sold that paid`)}
      ${showQuiet()
        ? stat('Cumulative invested', money(allCost), `To ${day(end)}, base for the overall yield`)
        : stat('Cumulative invested in payers', money(payingCost), `To ${day(end)}, base for the paying yield`)}
    </div>
    ${monthBars(byMonth)}
    ${!list.length ? `<div class="empty">${icon('file')}<p>No dividends for this selection.</p></div>` : !detailed() ? '' : grids}
    <p class="muted small">${pick === 'all' ? 'Payments are the times a stock paid in the period, counted once when more than one broker holds it. ' : ''}Before tax. Worked out from Yahoo Finance dividend history and what you held on each ex-date, so it may differ slightly from what reached your bank. Yield is on the cumulative amount invested up to the end of the selected period, net of shares sold by then.</p>`;
}

/* ---------- F&O ---------- */

const signedCell = v => `<td class="num ${tone(v)}">${Math.abs(v) > 0.005 ? money(v, true) : '–'}</td>`;

// The F&O report shows totals, or each trade date's strategies.
const fnoView = () => (A.ls.get('pfFnoView', 'summary') === 'trades' ? 'trades' : 'summary');
const FNO_SHOW = { all: 'All trades', unknown: 'Needs review', reviewed: 'Reviewed' };
// The margin rates, in percent of value, for futures and options sold without a hedge.
const marginRates = () => {
  const r = A.ls.get('pfFnoMargin', MARGIN_RATES);
  const ok = v => Number.isFinite(v) && v > 0 && v <= 100;
  return { index: ok(r?.index) ? r.index : MARGIN_RATES.index, stock: ok(r?.stock) ? r.stock : MARGIN_RATES.stock };
};
// Your own capital figure for a reviewed strategy wins over the estimate.
const capitalOf = (g, rates) => (g.saved?.capital ? { capital: g.saved.capital, basis: 'Your figure' } : estimateCapital(g.legs, rates));

const fnoShow = () => (FNO_SHOW[A.ls.get('pfFnoShow', 'all')] ? A.ls.get('pfFnoShow', 'all') : 'all');
const FNO_BADGE = { auto: 'Worked out', reviewed: 'Reviewed', unknown: 'Needs review' };
let fnoGroups = [];

const shortDay = d => A.fmt(new Date(`${d}T00:00:00`), { day: 'numeric', month: 'short' });
// A position filled in parts shows once, with its whole quantity.
const mergedLegs = legs => [...legs.reduce((m, l) => {
  const k = `${l.symbol}|${l.side ?? ''}`;
  m.set(k, m.has(k) ? { ...m.get(k), qty: m.get(k).qty + l.qty } : l);
  return m;
}, new Map()).values()];
const legText = l => `${l.side === 'buy' ? 'B' : l.side === 'sell' ? 'S' : '?'} ${l.kind === 'FUT' ? 'FUT' : `${l.strike ?? ''} ${l.kind}`}${l.expiry ? ` ${shortDay(l.expiry)}` : ''} ×${qtyText(l.qty)}`;

// Each trade date's legs, grouped into strategies and named by their shape.
// The strategies of the accounts picked, each with its capital.
const strategiesOf = (contracts, ids) => {
  const rates = marginRates();
  return fnoStrategies(fnoLegs(contracts), A.S.fnoStrategies.filter(s => ids.has(s.accountId))).map(g => ({ ...g, cap: capitalOf(g, rates) }));
};

// Accuracy and overall return over a year's strategies. Accuracy counts every
// strategy that made money after charges. Overall return takes the P&L of every
// worked-out or reviewed strategy with a capital figure against the capital an
// average one used, as the same margin is used again trade after trade; Unknown
// ones are left out.
function strategyStats(list) {
  const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
  const won = list.filter(g => g.gross - g.charges > 0).length;
  const known = list.filter(g => g.status !== 'unknown' && g.cap.capital);
  const knownGross = sum(known, g => g.gross), knownNet = sum(known, g => g.gross - g.charges);
  const avgCap = known.length ? sum(known, g => g.cap.capital) / known.length : 0;
  return `${stat('Accuracy', list.length ? `${Math.round(won / list.length * 100)}%` : '–', `${won} of ${list.length} strategies made money after charges`)}
    ${stat('Overall return', avgCap ? pct(knownGross / avgCap * 100) : '–', avgCap ? `Gross ${money(knownGross, true)} on ${money(avgCap)} average capital, ${known.length} known ${known.length === 1 ? 'strategy' : 'strategies'}; ${pct(knownNet / avgCap * 100)} after charges` : 'No known strategy with capital', tone(knownGross))}`;
}

function fnoTradesView(contracts, ids, nameOf, traders) {
  const rates = marginRates();
  fnoGroups = strategiesOf(contracts, ids);
  const inSel = fnoGroups.filter(g => inYear(g.entry));
  const show = fnoShow();
  const list = inSel.filter(g => show === 'all' || g.status === show);
  const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
  const gross = sum(inSel, g => g.gross), charges = sum(inSel, g => g.charges);
  const count = status => inSel.filter(g => g.status === status).length;
  const byName = new Map();
  for (const g of inSel) {
    const row = byName.get(g.name) ?? { name: g.name, count: 0, wins: 0, gross: 0, charges: 0, capital: 0, capNet: 0, capCount: 0 };
    row.count++;
    if (g.cap.capital) {
      row.capital += g.cap.capital;
      row.capNet += g.gross - g.charges;
      row.capCount++;
    }
    if (g.gross - g.charges > 0) row.wins++;
    row.gross += g.gross;
    row.charges += g.charges;
    byName.set(g.name, row);
  }
  const sides = inSel.flatMap(g => g.legs).filter(l => !l.side).length;
  const costed = inSel.filter(g => g.cap.capital).length;
  const onCapital = (net, capital) => (capital ? pct(net / capital * 100) : '–');
  return `
    <div class="stats">
      ${stat(`Strategies${info('fnoStrategies')}`, String(inSel.length), A.plural(sum(inSel, g => g.legs.length), 'leg'))}
      ${stat('Worked out', String(count('auto') + count('reviewed')), `${count('reviewed')} reviewed by you`)}
      ${stat('Needs review', String(count('unknown')), count('unknown') ? 'Marked Unknown' : 'None left')}
      ${stat('Net P&L', money(gross - charges, true), 'After each trade\'s charges', tone(gross - charges))}
      ${strategyStats(inSel)}
    </div>
    ${byName.size ? `<section class="panel"><h2>By strategy</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Strategy</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Gross P&L</th><th class="num">Charges</th><th class="num">Net P&L</th><th class="num">Capital (est.)</th><th class="num">Return on capital</th></tr></thead>
      <tbody>${[...byName.values()].sort((a, b) => (b.gross - b.charges) - (a.gross - a.charges)).map(r => `<tr><td>${A.esc(r.name)}</td><td class="num">${r.count}</td><td class="num">${(r.wins / r.count * 100).toFixed(0)}%</td>${signedCell(r.gross)}<td class="num">${money(r.charges)}</td>${signedCell(r.gross - r.charges)}<td class="num">${r.capCount ? `${money(r.capital / r.capCount)}<small>average of ${r.capCount}</small>` : '–'}</td><td class="num ${tone(r.capNet)}">${r.capCount ? onCapital(r.capNet, r.capital) : '–'}${r.capCount && r.capCount < r.count ? `<small>${r.capCount} of ${r.count} trades</small>` : ''}</td></tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    <section class="panel">
      <h2>Trades by date</h2>
      <div class="pf-sort pf-filters"><label for="r-fno-show">Show</label><select class="select" id="r-fno-show">${Object.entries(FNO_SHOW).map(([k, label]) => `<option value="${k}"${k === show ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <label for="r-margin-index">Margin, index %</label><input class="input fno-rate" id="r-margin-index" type="number" min="1" max="100" step="0.5" value="${rates.index}">
        <label for="r-margin-stock">Stock %</label><input class="input fno-rate" id="r-margin-stock" type="number" min="1" max="100" step="0.5" value="${rates.stock}"></div>
      ${sides ? `<p class="muted small chart-note">${A.plural(sides, 'leg')} show ? for the side: the Tax P&L doesn't say whether a leg was bought or sold to open, except when one side was worth nothing at expiry. Set it in Review, or load the F&O tradebook for those dates.</p>` : ''}
      <p class="muted small chart-note">Capital is estimated for ${costed} of ${A.plural(inSel.length, 'trade')}. Bought options use the premium paid. Hedged sets such as spreads, condors and butterflies use their largest loss at expiry, close to the margin a broker blocks. Futures and options sold without a hedge use an estimated margin: the units left unhedged, times the price, times the rate above for an index or a stock, plus any premium paid. Your broker's margin was set each day, so for an exact figure enter it in Review.</p>
      ${list.length ? `<div class="holdings-wrap"><table class="holdings lots fno-trades">
        <thead><tr><th>Trade date</th><th>Underlying</th><th>Strategy</th><th>Legs</th><th>Closed</th><th class="num">Capital (est.)</th><th class="num">Gross P&L</th><th class="num">Net P&L</th><th class="num">Return</th><th><span class="sr-only">Review</span></th></tr></thead>
        <tbody>${list.map(g => `<tr>
          <td>${day(g.entry)}${g.time ? `<small>${g.time}</small>` : ''}</td>
          <td>${A.esc(g.underlying)}${traders > 1 ? `<small>${A.esc(nameOf(g.accountId))}</small>` : ''}</td>
          <td><strong>${A.esc(g.name)}</strong><small class="fno-badge ${g.status}">${FNO_BADGE[g.status]}</small>${g.note ? `<small>${A.esc(g.note)}</small>` : ''}</td>
          <td class="fno-legs">${mergedLegs(g.legs).map(l => `<span>${A.esc(legText(l))}</span>`).join('')}</td>
          <td>${day(g.exit)}</td>
          <td class="num">${g.cap.capital ? `${money(g.cap.capital)}<small>${g.cap.basis}</small>` : `–<small>${A.esc(g.cap.reason)}</small>`}</td>
          ${signedCell(g.gross)}${signedCell(g.gross - g.charges)}
          <td class="num ${tone(g.gross - g.charges)}">${g.cap.capital ? onCapital(g.gross - g.charges, g.cap.capital) : '–'}</td>
          <td><button class="btn sm" data-act="pf-fno-review" data-id="${A.esc(g.id)}">Review</button></td>
        </tr>`).join('')}</tbody>
      </table></div>` : `<p class="muted">No trades to show for this choice.</p>`}
    </section>
    <p class="muted small">Legs opened on the same day in the same underlying, within five minutes of each other, are taken as one strategy and named by their shape: calls and puts, strikes, expiries and quantities. Anything that doesn't match a known shape, such as two separate trades or a future with options, is marked Unknown for you to review. Review lets you name the strategy, pick its legs from that day and set each leg's side. B is bought to open, S sold to open. Charges here are each trade's own, from the Tax P&L's tradewise exits, so the total can differ a little from the Summary, which uses the statement's charges by head and other debits.</p>`;
}

async function reviewFnoStrategy(id) {
  const g = fnoGroups.find(x => x.id === id);
  if (!g) return;
  // The day's other legs in that underlying can join, unless another review holds them.
  const others = fnoGroups.filter(x => x !== g && x.accountId === g.accountId && x.entry === g.entry && x.underlying === g.underlying && x.status !== 'reviewed');
  const legs = [...g.legs.map(l => ({ l, on: true })), ...others.flatMap(x => x.legs.map(l => ({ l, on: false })))];
  const AUTO = '__auto';
  const chosen = g.saved?.name && STRATEGY_NAMES.includes(g.saved.name) ? g.saved.name : AUTO;
  const custom = g.saved?.name && !STRATEGY_NAMES.includes(g.saved.name) ? g.saved.name : '';
  const v = await formDialog(`${g.underlying} on ${day(g.entry)}`, `
    <label class="f"><span>Strategy</span><select name="name"><option value="${AUTO}"${chosen === AUTO ? ' selected' : ''}>Work it out from the legs (${A.esc(detectStrategy(g.legs).name)})</option>${STRATEGY_NAMES.map(n => `<option${n === chosen ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label class="f"><span>Or your own name</span><input name="custom" maxlength="60" value="${A.esc(custom)}" placeholder="Used instead of the list"></label>
    <p class="muted small">Tick the legs in this strategy and set whether each was bought or sold to open. Unticked legs stay with the day's other trades.</p>
    <div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th><span class="sr-only">In</span></th><th>Leg</th><th>Opened</th><th>Side</th><th class="num">P&L</th></tr></thead>
      <tbody>${legs.map(({ l, on }, i) => `<tr>
        <td><input type="checkbox" name="in${i}"${on ? ' checked' : ''} aria-label="Include ${A.esc(l.symbol)}"></td>
        <td>${A.esc(l.symbol)}<small>×${qtyText(l.qty)}, closed ${day(l.exit)}</small></td>
        <td>${l.entryTime || '–'}</td>
        <td><select class="select" name="side${i}" aria-label="Side of ${A.esc(l.symbol)}"><option value="">?</option><option value="buy"${l.side === 'buy' ? ' selected' : ''}>Buy</option><option value="sell"${l.side === 'sell' ? ' selected' : ''}>Sell</option></select></td>
        ${signedCell(l.profit)}
      </tr>`).join('')}</tbody>
    </table></div>
    <label class="f"><span>Note</span><input name="note" maxlength="300" value="${A.esc(g.saved?.note ?? '')}"></label>
    <label class="f"><span>Capital used</span><input name="capital" type="number" min="0" step="any" value="${g.saved?.capital ?? ''}" placeholder="${g.cap?.capital ? `Estimate ${Math.round(g.cap.capital)}` : 'Margin from your broker'}"></label>
    ${g.saved ? '<label class="switch"><input type="checkbox" name="reset"><span>Forget this review and work it out again</span></label>' : ''}`, 'Save');
  if (!v) return;
  if (v.reset && g.saved) {
    await db.del('fnoStrategies', g.saved.id);
    A.S.fnoStrategies = A.S.fnoStrategies.filter(s => s.id !== g.saved.id);
    A.markDirty();
    return A.refresh();
  }
  const picked = legs.map((x, i) => ({ ...x, i })).filter(x => v[`in${x.i}`]);
  if (!picked.length) return A.toast('Pick at least one leg.');
  const sides = Object.fromEntries(picked.filter(x => v[`side${x.i}`]).map(x => [x.l.key, v[`side${x.i}`]]));
  const rec = {
    id: g.saved?.id ?? `${g.accountId}:${g.entry}:${Date.now().toString(36)}`, accountId: g.accountId, date: g.entry, underlying: g.underlying,
    legs: picked.map(x => x.l.key), sides, name: v.custom.trim() || (v.name === AUTO ? '' : v.name), note: v.note.trim(),
    ...(Number(v.capital) > 0 ? { capital: Number(v.capital) } : {}), updatedAt: Date.now(),
  };
  A.S.fnoStrategies = [...A.S.fnoStrategies.filter(s => s.id !== rec.id), rec];
  await A.persist('fnoStrategies', rec);
  A.refresh();
}

// Futures and options, contract by contract. Profit counts on the day a position
// closes; charges come from the P&L statements, which the tradebook leaves out.
function fnoReport() {
  const ids = new Set(accounts().filter(a => R.broker === 'all' || a.id === R.broker).map(a => a.id));
  const nameOf = id => A.S.brokerAccounts.find(a => a.id === id)?.name ?? '';
  const sheets = outerStatements(A.S.fnoStatements.filter(s => ids.has(s.accountId)));
  const contracts = fnoContracts(A.S.fnoTrades.filter(t => ids.has(t.accountId)), sheets);
  const years = [...new Set([...contracts.flatMap(c => [c.first, ...c.events.map(e => e.date)]), ...sheets.map(s => s.from)].map(fyStart))].sort((a, b) => b - a);
  const view = fnoView();
  const filters = reportFilters(years, `<label for="r-fno-view">View</label><select class="select" id="r-fno-view"><option value="summary"${view === 'summary' ? ' selected' : ''}>Summary</option><option value="trades"${view === 'trades' ? ' selected' : ''}>By trade date</option></select>`);
  if (!contracts.length && !sheets.length) {
    return `${filters}<div class="empty">${icon('chart')}<p>No futures or options yet. On a broker's page, load Zerodha's Tax P&L reports, or the F&O tradebook and F&O P&L statement, from Console.</p></div>`;
  }
  if (view === 'trades') {
    return filters + fnoTradesView(contracts, ids, nameOf, new Set([...contracts.map(c => c.accountId), ...sheets.map(s => s.accountId)]).size);
  }
  const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
  const inSel = c => sum(c.events.filter(e => inYear(e.date)), e => e.amount);
  const shown = contracts.filter(c => c.events.some(e => inYear(e.date)) || (c.openQty && inYear(c.first)));
  const settled = shown.filter(c => c.events.some(e => inYear(e.date)));
  const sheetsIn = sheets.filter(s => inYear(s.from));
  const fromTrades = settled.length > 0;
  const gross = fromTrades ? sum(settled, inSel) : sum(sheetsIn, s => s.realized);
  const charges = sum(sheetsIn, s => s.charges);
  const wins = settled.filter(c => inSel(c) > 0).length;
  const openNow = shown.filter(c => c.status === 'Open' || c.status === 'Settlement missing');

  const fyRows = years.map(y => {
    const ins = contracts.filter(c => c.events.some(e => fyStart(e.date) === y));
    const g = sum(ins, c => sum(c.events.filter(e => fyStart(e.date) === y), e => e.amount));
    const ss = sheets.filter(s => fyStart(s.from) === y);
    return { y, count: ins.length, gross: ins.length ? g : null, statement: ss.length ? sum(ss, s => s.realized) : null, charges: ss.length ? sum(ss, s => s.charges) : null };
  }).filter(r => r.count || r.statement || r.charges);
  const traders = new Set([...contracts.map(c => c.accountId), ...sheets.map(s => s.accountId)]);
  const byMonth = new Map();
  for (const c of settled) for (const e of c.events.filter(x => inYear(x.date))) byMonth.set(monthKey(e.date), (byMonth.get(monthKey(e.date)) ?? 0) + e.amount);
  const byUnderlying = new Map();
  for (const c of settled) {
    const row = byUnderlying.get(c.underlying) ?? { name: c.underlying, count: 0, wins: 0, FUT: 0, CE: 0, PE: 0, Other: 0, total: 0, charges: 0 };
    const v = inSel(c);
    row.charges += sum(c.events.filter(e => inYear(e.date)), e => e.charges ?? 0);
    row.count++;
    if (v > 0) row.wins++;
    row[c.kind] += v;
    row.total += v;
    byUnderlying.set(c.underlying, row);
  }
  // A Tax P&L splits the charges by trade, so they can show by underlying.
  const split = [...byUnderlying.values()].some(r => r.charges);
  const heads = new Map();
  for (const s of sheetsIn) for (const h of s.heads) heads.set(h.name, (heads.get(h.name) ?? 0) + h.amount);
  const avg = (value, qty) => (qty ? perShare(value / qty) : '–');
  const contractCell = c => `<td>${A.esc(c.symbol)}${traders.size > 1 ? `<small>${A.esc(nameOf(c.accountId))}</small>` : ''}</td>`;

  return `${filters}
    <div class="stats">
      ${stat(`Gross P&L${info('fno')}`, money(gross, true), fromTrades ? A.plural(settled.length, 'contract') : 'From the P&L statements', tone(gross))}
      ${stat('Charges', sheetsIn.length ? money(charges) : '–', sheetsIn.length ? `From ${A.plural(sheetsIn.length, 'P&L statement')}` : 'Load the P&L statement for charges')}
      ${stat('Net P&L', money(gross - charges, true), sheetsIn.length ? 'After charges' : 'Before charges', tone(gross - charges))}
      ${stat('Win rate', settled.length ? `${(wins / settled.length * 100).toFixed(1)}%` : '–', settled.length ? `${wins} of ${A.plural(settled.length, 'contract')} in profit` : '')}
      ${strategyStats(strategiesOf(contracts, ids).filter(g => inYear(g.entry)))}
    </div>
    ${R.year === 'all' && fyRows.length ? `<section class="panel"><h2>By financial year</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Year</th><th class="num">Contracts</th><th class="num">Gross P&L</th><th class="num">Statement P&L</th><th class="num">Charges</th><th class="num">Net P&L</th></tr></thead>
      <tbody>${fyRows.map(r => {
        const g = r.gross ?? r.statement ?? 0;
        return `<tr><td>${fyName(r.y)}</td><td class="num">${r.count || '–'}</td>${r.gross == null ? '<td class="num">–</td>' : signedCell(r.gross)}${r.statement == null ? '<td class="num">–</td>' : signedCell(r.statement)}<td class="num">${r.charges == null ? '–' : money(r.charges)}</td>${signedCell(g - (r.charges ?? 0))}</tr>`;
      }).join('')}</tbody>
    </table></div></section>` : ''}
    ${byUnderlying.size ? `<section class="panel"><h2>By underlying</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Underlying</th><th class="num">Contracts</th><th class="num">Futures</th><th class="num">Calls</th><th class="num">Puts</th><th class="num">Gross P&L</th>${split ? '<th class="num">Charges</th><th class="num">Net P&L</th>' : ''}<th class="num">Win rate</th></tr></thead>
      <tbody>${[...byUnderlying.values()].sort((a, b) => b.total - a.total).map(r => `<tr><td>${A.esc(r.name)}</td><td class="num">${r.count}</td>${signedCell(r.FUT)}${signedCell(r.CE)}${signedCell(r.PE)}${signedCell(r.total)}${split ? `<td class="num">${money(r.charges)}</td>${signedCell(r.total - r.charges)}` : ''}<td class="num">${(r.wins / r.count * 100).toFixed(0)}%</td></tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    ${byMonth.size ? `<section class="panel"><h2>By month</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Month</th><th class="num">Gross P&L</th></tr></thead>
      <tbody>${[...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([k, v]) => `<tr><td>${monthText(k, { month: 'short', year: 'numeric' })}</td>${signedCell(v)}</tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    ${openNow.length ? `<section class="panel"><h2>Open positions</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Contract</th><th>Position</th><th class="num">Quantity</th><th class="num">Average price</th><th>Expiry</th><th>Status</th></tr></thead>
      <tbody>${openNow.map(c => `<tr>${contractCell(c)}<td>${c.openQty > 0 ? 'Long' : 'Short'}</td><td class="num">${qtyText(Math.abs(c.openQty))}</td><td class="num">${perShare(Math.abs(c.openCost / c.openQty))}</td><td>${c.expiry ? day(c.expiry) : '–'}</td><td>${c.status === 'Open' ? 'Open' : 'Expired, settlement price missing'}</td></tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    ${heads.size ? `<section class="panel"><h2>Charges</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Charge</th><th class="num">Amount</th></tr></thead>
      <tbody>${[...heads.entries()].filter(([, v]) => Math.abs(v) > 0.005).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([name, v]) => `<tr><td>${A.esc(name)}</td><td class="num">${money(v)}</td></tr>`).join('')}</tbody>
    </table></div></section>` : ''}
    ${detailed() && shown.length ? `<details class="panel pf-details" open><summary>Every contract (${shown.length})</summary><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Contract</th><th>Type</th><th>Expiry</th><th class="num">Bought</th><th class="num">Sold</th><th class="num">P&L</th><th>Status</th></tr></thead>
      <tbody>${shown.sort((a, b) => b.last.localeCompare(a.last)).map(c => `<tr>${contractCell(c)}<td>${KIND_LABEL[c.kind]}${c.strike ? ` ${c.strike}` : ''}</td><td>${c.expiry ? day(c.expiry) : '–'}</td><td class="num">${c.boughtQty ? `${qtyText(c.boughtQty)} @ ${avg(c.bought, c.boughtQty)}` : '–'}</td><td class="num">${c.soldQty ? `${qtyText(c.soldQty)} @ ${avg(c.sold, c.soldQty)}` : '–'}</td>${signedCell(inSel(c))}<td>${c.status}</td></tr>`).join('')}</tbody>
    </table></div></details>` : ''}
    <p class="muted small">Where a Zerodha Tax P&L covers the period, its tradewise exits are used as they are, with each trade's charges; otherwise each contract's buys and sells are matched first in, first out, long or short. The profit counts on the day a position closes. A position still open after expiry takes its result from the P&L statement covering that expiry; without one, an option is taken to have expired worthless and a future waits for its settlement price. Charges come only from the P&L statements. F&O is usually taxed as business income, so check with your tax statement before filing.</p>`;
}

/* ---------- income tax ---------- */

// What the app can't know (your salary, tax already paid and so on), kept by year on
// this device alone and never in a backup or the code.
const TAX_FIELDS = [
  ['Other income this year', [['salary', 'Salary, before the standard deduction'], ['other', 'Rent and other income, without bank interest'], ['deductions', 'Deductions, old regime only (80C, 80D, HRA…)']]],
  ['Bank interest this year', [['fd', 'Fixed deposit interest, before TDS'], ['savings', 'Savings interest from accounts not loaded in Bank accounts']]],
  ['Still expected before the year ends', [['addFno', 'F&O profit or loss', true], ['addShort', 'Short-term gain on shares', true], ['addLong', 'Long-term gain on shares', true]]],
  ['Tax already paid for the year', [['tds', 'Deducted at source (TDS), including on deposits'], ['advance', 'Advance tax']]],
  ['Losses brought forward from filed returns', [['pastShort', 'Short-term capital loss'], ['pastLong', 'Long-term capital loss'], ['pastFno', 'F&O loss'], ['pastIntraday', 'Intraday loss']]],
];
const taxInputs = y => A.ls.get('pfTax', {})[y] ?? {};
const taxRegime = () => (A.ls.get('pfTaxRegime', 'new') === 'old' ? 'old' : 'new');
// The slab picked for a rough estimate, by the income it starts from; null works the
// tax out from the income entered.
const taxBand = regime => { const from = A.ls.get('pfTaxSlab', null); return Number.isFinite(from) ? slabAt(from, regime) : null; };
const lakhs = v => (v >= 1e7 ? `${v / 1e7} crore` : `${v / 1e5}`);
const bandText = b => (b.to === Infinity ? `above ₹${lakhs(b.from)} lakh` : `₹${lakhs(b.from)}–${lakhs(b.to)} lakh`);
const rateText = r => `${Math.round(r * 100)}%`;

async function editTaxInputs(y) {
  const now = taxInputs(y);
  const v = await formDialog(`Your figures for ${fyName(y)}`, `
    <p class="muted small">In rupees, for the whole year. Kept only on this device, and not in backups.</p>
    <div class="pf-tax-form">${TAX_FIELDS.map(([title, fields]) => `<fieldset><legend>${title}</legend>${fields.map(([k, label, signed]) => `<label class="f"><span>${label}</span><input name="${k}" inputmode="${signed ? 'text' : 'decimal'}" autocomplete="off" placeholder="0" value="${now[k] || ''}"></label>`).join('')}</fieldset>`).join('')}</div>`, 'Save');
  if (!v) return;
  const clean = {};
  for (const [, fields] of TAX_FIELDS) {
    for (const [k, label, signed] of fields) {
      const n = Number(String(v[k] ?? '').replace(/[,₹\s]/g, '').replace('−', '-') || 0);
      if (!Number.isFinite(n) || (!signed && n < 0)) return A.toast(`${label}: enter a number${signed ? '' : ', without a minus'}. Nothing was saved.`);
      if (n) clean[k] = n;
    }
  }
  A.ls.set('pfTax', { ...A.ls.get('pfTax', {}), [y]: clean });
  A.refresh();
}

// The year's market and bank income by tax head, in rupees: what's in so far, what's expected
// by 31 March, and what selling every holding today would add.
function taxSources(y) {
  const today = new Date().toISOString().slice(0, 10);
  const yearEnd = `${y + 1}-03-31`;
  const blank = () => Object.fromEntries(HEAD_KEYS.map(k => [k, 0]));
  const soFar = blank(), expected = blank(), held = blank();
  const payers = new Map(), coinSales = new Map();
  let usDividends = 0, usExpected = 0, noRate = false;
  const inFy = date => fyStart(date) === y;
  for (const { account, c, rate } of reportBrokers('all')) {
    const us = isUsd(account), crypto = account.kind === 'crypto';
    if (us && !rate) noRate = true;
    const market = marketFor(account);
    const lines = new Map(c.lines.map(l => [l.symbol, l]));
    for (const p of c.positions.values()) {
      const line = lines.get(p.symbol);
      const kind = { us, crypto, group: line?.group, mutualFund: line?.mutualFund, name: `${p.symbol} ${line?.name ?? ''}` };
      for (const s of p.realized) {
        if (!inFy(s.sellDate)) continue;
        const gain = s.qty * (s.price - s.cost) * rate;
        const head = gainHead(s, kind);
        if (head !== 'crypto') { soFar[head] += gain; continue; }
        const key = `${account.id}:${p.symbol}:${s.sellDate}`;
        coinSales.set(key, (coinSales.get(key) ?? 0) + gain);
      }
      for (const d of p.dividendEvents) {
        if (!inFy(d.date)) continue;
        soFar.dividends += d.amount * rate;
        if (us) usDividends += d.amount * rate;
      }
      if (!line || !(line.qty > EPS) || line.ignored) continue;
      // Each dividend of the past year is taken to be paid again a year on.
      for (const d of market.find(m => m.symbol === p.symbol)?.dividends ?? []) {
        const again = `${Number(d.date.slice(0, 4)) + 1}${d.date.slice(4)}`;
        if (!(again > today && again <= yearEnd)) continue;
        const amount = d.amount * line.qty * rate;
        expected.dividends += amount;
        if (us) usExpected += amount;
        const row = payers.get(marketPrefix(account) + p.symbol) ?? { symbol: p.symbol, account, amount: 0, dates: new Set() };
        row.amount += amount;
        row.dates.add(again);
        payers.set(marketPrefix(account) + p.symbol, row);
      }
      if (line.price == null) continue;
      let coin = 0;
      for (const l of p.lots) {
        const gain = l.qty * (line.price - l.price) * rate;
        const head = gainHead({ buyDate: l.date, sellDate: today }, kind);
        if (head === 'crypto') coin += gain; else held[head] += gain;
      }
      held.crypto += Math.max(0, coin);
    }
    if (crypto) {
      for (const e of A.S.earnContracts.filter(x => x.accountId === account.id && inFy(x.maturity))) {
        const worth = e.earned * (lines.get(e.coin)?.price ?? 0) * rate;
        if (e.status === 'Active' && e.maturity > today) expected.cryptoInterest += worth; else soFar.cryptoInterest += worth;
      }
    }
  }
  // A coin sold at a loss can't lower the tax on another, so only gains count.
  soFar.crypto = [...coinSales.values()].reduce((n, v) => n + Math.max(0, v), 0);
  const sheets = outerStatements(A.S.fnoStatements).filter(s => inFy(s.from));
  const events = fnoContracts(A.S.fnoTrades, outerStatements(A.S.fnoStatements)).flatMap(c => c.events).filter(e => inFy(e.date));
  const charges = sheets.reduce((n, s) => n + s.charges, 0);
  soFar.fno = (events.length ? events.reduce((n, e) => n + e.amount, 0) : sheets.reduce((n, s) => n + s.realized, 0)) - charges;
  const chargesTo = sheets.map(s => s.to).sort().at(-1) ?? null;
  const uncharged = events.filter(e => !chargesTo || e.date > chargesTo).length;
  // Savings interest goes by the day it's credited, as on the Interest income page.
  const yearStart = `${y}-04-01`;
  const banks = A.S.bankAccounts.map(a => ({ a, st: A.S.bankStatements.filter(s => s.accountId === a.id) })).filter(b => b.st.length).map(({ a, st }) => {
    const s = accountSummary(st);
    return {
      a, rate: s.latestRate, from: s.timeline.from, to: s.timeline.to,
      soFar: s.years.find(v => v.fy === y)?.interest ?? 0,
      ahead: yearEnd < today ? 0 : interestAhead(s, yearStart, yearEnd),
      gap: s.timeline.from > yearStart || (yearEnd < today && s.timeline.to < yearEnd),
    };
  });
  soFar.savings = banks.reduce((n, b) => n + b.soFar, 0);
  expected.savings = banks.reduce((n, b) => n + b.ahead, 0);
  return { soFar, expected, held, banks, payers: [...payers.values()], usDividends, usExpected, noRate, chargesTo, uncharged, today, yearEnd };
}

function taxReport() {
  const years = [fyNow(), fyNow() - 1].filter(y => y >= TAX_YEARS.first);
  const y = years.includes(Number(R.year)) ? Number(R.year) : years[0];
  R.year = String(y);
  const regime = taxRegime();
  const mine = taxInputs(y);
  const x = taxSources(y);
  const over = x.yearEnd < x.today;
  // Entered for the whole year, so they count as so far once it's over.
  for (const k of ['fd', 'savings']) (over ? x.soFar : x.expected)[k] += mine[k] ?? 0;
  const extra = { fno: mine.addFno ?? 0, stcg: mine.addShort ?? 0, ltcg: mine.addLong ?? 0 };
  const ahead = k => x.expected[k] + (over ? 0 : extra[k] ?? 0);
  const year = Object.fromEntries(HEAD_KEYS.map(k => [k, x.soFar[k] + ahead(k)]));
  const band = taxBand(regime);
  const input = {
    ...year, ...(band ? { band } : { salary: mine.salary, other: mine.other, deductions: mine.deductions }), usDividends: x.usDividends + x.usExpected,
    past: { short: mine.pastShort, long: mine.pastLong, fno: mine.pastFno, intraday: mine.pastIntraday },
  };
  const m = marketTax(input, regime);
  const other = regime === 'new' ? 'old' : 'new';
  const otherTotal = band ? 0 : incomeTax(input, other).total;
  const paid = (mine.tds ?? 0) + (mine.advance ?? 0);
  const left = m.all.total - paid;
  const marketIncome = HEAD_KEYS.reduce((n, k) => n + year[k], 0);
  const told = mine.salary || mine.other;
  const filters = `<div class="pf-sort pf-filters pf-tax-filters">
    <label for="r-year">Year</label><select class="select" id="r-year">${years.map(v => `<option value="${v}"${v === y ? ' selected' : ''}>${fyName(v)}</option>`).join('')}</select>
    <label for="r-tax-regime">Regime</label><select class="select" id="r-tax-regime">${Object.entries(REGIMES).map(([k, r]) => `<option value="${k}"${k === regime ? ' selected' : ''}>${r.label}</option>`).join('')}</select>
    <span class="pf-tax-by"><label for="r-tax-slab">Tax by</label><select class="select" id="r-tax-slab"><option value="">Income you enter</option><optgroup label="Rough estimate by slab">${slabBands(regime).map(b => `<option value="${b.from}"${band?.from === b.from ? ' selected' : ''}>${rateText(b.rate)} slab (${bandText(b)})</option>`).join('')}</optgroup></select></span>
    <span class="pf-checks"><button class="btn sm${told || band ? '' : ' primary'}" data-act="pf-tax-edit" data-id="${y}">${icon('edit')}<span>Your income and tax paid</span></button>
    <label class="switch pf-detail"><input type="checkbox" id="r-detail"${detailed() ? ' checked' : ''}><span>Detailed report</span></label></span>
  </div>`;

  const shownHeads = HEAD_KEYS.filter(k => Math.abs(x.soFar[k]) > 0.5 || Math.abs(ahead(k)) > 0.5);
  const cell = v => `<td class="num ${v < -0.5 ? 'down' : ''}">${Math.abs(v) > 0.5 ? money(v) : '–'}</td>`;
  // What's taxed shows only when set-off makes it differ from the year's income.
  const cut = shownHeads.some(k => Math.abs(m.all.taxable[k] - year[k]) > 0.5);
  const heads = `<section class="panel"><h2>By type of income</h2>
    ${cut || year.ltcg > 0 ? `<p class="muted small chart-note">${cut ? 'Taxed is what\'s left after losses are set off. ' : ''}${year.ltcg > 0 ? `The first ${money(LTCG_EXEMPT)} of long-term gains on shares and equity funds is free of tax.` : ''}</p>` : ''}
    ${!shownHeads.length ? '<p class="muted">No market or bank income for this year yet.</p>' : `<div class="holdings-wrap"><table class="holdings lots pf-tax-table">
    <thead><tr><th>Income</th><th class="num">So far</th>${over ? '' : '<th class="num">Expected</th><th class="num">Full year</th>'}${cut ? '<th class="num">Taxed</th>' : ''}<th class="num">Tax added</th></tr></thead>
    <tbody>${shownHeads.map(k => `<tr><td>${HEADS[k].label}<small>${HEADS[k].rate === 'Slab' ? (band ? (band.rebated ? 'Covered by the rebate' : `At ${rateText(band.rate)}`) : 'At your slab rate') : `At ${HEADS[k].rate}`}</small></td>${cell(x.soFar[k])}${over ? '' : cell(ahead(k)) + cell(year[k])}${cut ? cell(m.all.taxable[k]) : ''}${cell(m.byHead[k])}</tr>`).join('')}</tbody>
    <tfoot>${m.all.credit > 0.5 ? `<tr><td>Credit for US tax held back</td><td></td>${over ? '' : '<td></td><td></td>'}${cut ? '<td></td>' : ''}${cell(-m.all.credit)}</tr>` : ''}
    <tr><td>Total</td>${cell(HEAD_KEYS.reduce((n, k) => n + x.soFar[k], 0))}${over ? '' : cell(HEAD_KEYS.reduce((n, k) => n + ahead(k), 0)) + cell(marketIncome)}${cut ? cell(HEAD_KEYS.reduce((n, k) => n + m.all.taxable[k], 0)) : ''}${cell(m.total)}</tr></tfoot>
    </table></div>`}</section>`;

  // Advance tax: what should have been paid by each date, for the forecast as it stands.
  // A rough estimate leaves out tax paid, which may be for a salary it doesn't know.
  const due = m.all.total - (band ? 0 : mine.tds ?? 0);
  const prepaid = band ? 0 : mine.advance ?? 0;
  const dates = instalments(y);
  const next = dates.find(([d]) => d >= x.today)?.[0];
  const advance = over ? '' : `<section class="panel"><h2>Advance tax</h2>
    ${due < ADVANCE_TAX_FROM ? `<p class="muted">None due on this forecast: it applies when the tax left after TDS is ${money(ADVANCE_TAX_FROM)} or more.</p>` : `
    <p class="muted small chart-note">${band ? `Shares of ${money(due)}, the tax on this income alone, before any tax you've paid.` : `Shares of ${money(due)}, the forecast tax after TDS. You've entered ${money(prepaid)} paid.`}</p>
    <div class="holdings-wrap"><table class="holdings lots">
    <thead><tr><th>Due by</th><th class="num">Share so far</th><th class="num">Total due by then</th>${band ? '' : '<th class="num">Still to pay</th>'}</tr></thead>
    <tbody>${dates.map(([d, share]) => `<tr><td>${day(d)}${d === next ? ' <span class="yb-badge yb-warn">Next</span>' : d < x.today ? ' <span class="yb-badge yb-muted">Passed</span>' : ''}</td><td class="num">${share * 100}%</td><td class="num">${money(due * share)}</td>${band ? '' : `<td class="num">${money(Math.max(0, due * share - prepaid))}</td>`}</tr>`).join('')}</tbody>
    </table></div>
    <p class="muted small">Paying late or short adds interest of about 1% a month. Tax on a gain or dividend that came after a date can wait for the next one without interest.</p>`}</section>`;

  // Selling everything today, on top of the forecast.
  const heldKeys = ['stcg', 'stcgSlab', 'ltcg', 'ltcgOther', 'crypto'].filter(k => Math.abs(x.held[k]) > 0.5);
  const sold = { ...input };
  heldKeys.forEach(k => { sold[k] += x.held[k]; });
  const soldTax = incomeTax(sold, regime).total - m.all.total;
  const room = Math.max(0, LTCG_EXEMPT - Math.max(0, m.all.taxable.ltcg));
  const holdings = over || !heldKeys.length ? '' : `<section class="panel"><h2>If you sold every holding today</h2>
    <div class="stats">
      ${stat('Extra tax', money(soldTax), 'On top of the forecast')}
      ${stat('Tax-free long-term gain left', money(room), `Of ${money(LTCG_EXEMPT)} for the year, on shares and equity funds`)}
    </div>
    <div class="holdings-wrap"><table class="holdings lots">
    <thead><tr><th>Unrealized</th><th>Rate</th><th class="num">Gain or loss</th></tr></thead>
    <tbody>${heldKeys.map(k => `<tr><td class="pf-tax-name">${HEADS[k].label}</td><td>${HEADS[k].rate}</td>${signedCell(x.held[k])}</tr>`).join('')}</tbody>
    </table></div></section>`;

  const carry = [['short', 'Short-term capital loss', 8], ['long', 'Long-term capital loss', 8], ['fno', 'F&O loss', 8], ['intraday', 'Intraday loss', 4]].filter(([k]) => m.all.carry[k] > 0.5);
  const carried = !carry.length ? '' : `<section class="panel"><h2>Losses to carry forward</h2>
    <p class="muted small chart-note">Only if you file the return by its due date.</p>
    <div class="holdings-wrap"><table class="holdings lots"><thead><tr><th>Loss</th><th>Can be used for</th><th class="num">Amount</th></tr></thead>
    <tbody>${carry.map(([k, label, n]) => `<tr><td>${label}</td><td>${n} years</td><td class="num">${money(m.all.carry[k])}</td></tr>`).join('')}</tbody></table></div></section>`;

  const bankRows = x.banks.filter(b => b.soFar > 0.5 || b.ahead > 0.5);
  const interest = !detailed() || !bankRows.length ? '' : `<section class="panel"><h2>Savings interest by account</h2>
    <p class="muted small chart-note">${over ? 'Interest credited in the year.' : `Expected is the interest from the last credit to ${day(x.yearEnd)}, on the statement's balances and then its closing one, at the latest rate earned.`}</p>
    <div class="holdings-wrap"><table class="holdings lots"><thead><tr><th>Account</th><th class="num">So far</th>${over ? '' : '<th class="num">Expected</th><th class="num">Rate</th>'}<th class="num">Loaded to</th></tr></thead>
    <tbody>${bankRows.map(b => `<tr><td><a class="pf-link" href="#/s/banks/a/${b.a.id}">${A.esc(b.a.name)}</a></td>${cell(b.soFar)}${over ? '' : `${cell(b.ahead)}<td class="num">${b.rate == null ? '–' : `${b.rate.toFixed(2)}%`}</td>`}<td class="num">${day(b.to)}</td></tr>`).join('')}</tbody></table></div></section>`;

  const payerRows = x.payers.sort((a, b) => b.amount - a.amount);
  const upcoming = !detailed() || over || !payerRows.length ? '' : `<section class="panel"><h2>Dividends expected by ${day(x.yearEnd)}</h2>
    <p class="muted small chart-note">Last year's dividends on these dates, on what you hold now. None of them is promised.</p>
    <div class="holdings-wrap"><table class="holdings lots pf-div-grid"><thead><tr><th>Ticker</th><th class="num">Payments</th><th class="num">Amount</th><th class="num">From</th></tr></thead>
    <tbody>${payerRows.map(p => `<tr><td><a class="pf-link" href="${accountPath(p.account.id)}/h/${encodeURIComponent(p.symbol)}">${A.esc(p.symbol)}</a></td><td class="num">${p.dates.size}</td><td class="num">${money(p.amount)}</td><td class="num">${A.fmt(new Date(`${[...p.dates].sort()[0]}T00:00:00`), { day: 'numeric', month: 'short' })}</td></tr>`).join('')}</tbody></table></div></section>`;

  // The same income at every slab, to compare.
  const slabTable = !band ? '' : `<section class="panel"><h2>At each slab</h2>
    <p class="muted small chart-note">Tax on the same market and bank income, by your total income for the year after deductions.</p>
    <div class="holdings-wrap"><table class="holdings lots"><thead><tr><th>Total income</th><th class="num">Slab rate</th><th class="num">Tax on this income</th></tr></thead>
    <tbody>${slabBands(regime).map(b => `<tr${b.from === band.from ? ' class="pf-tax-picked"' : ''}><td>${bandText(b).replace(/^a/, 'A')}</td><td class="num">${rateText(b.rate)}</td><td class="num">${money(incomeTax({ ...input, band: b }, regime).total)}</td></tr>`).join('')}</tbody></table></div></section>`;
  const special = m.all.parts.stcg + m.all.parts.ltcg + m.all.parts.ltcgOther + m.all.parts.crypto;
  const ways = band ? `
      ${stat(`Tax at the ${rateText(band.rate)} slab`, money(m.total - special), band.rebated ? 'The rebate covers it' : 'On dividends, interest, trading and other slab income')}
      ${stat('Tax at special rates', money(special), special > 0.5 ? 'On capital gains and crypto' : 'No taxable gains on shares or crypto')}
      ${stat('Left after tax', money(marketIncome - m.total), marketIncome > 0 ? `${(m.total / marketIncome * 100).toFixed(1)}% goes in tax` : '')}` : `
      ${stat('Tax on all income', money(m.all.total), `Includes ${money(m.base.total)} on your other income`)}
      ${stat(left < -0.5 ? 'Refund due' : 'Left to pay', money(Math.abs(left)), paid ? `After ${money(paid)} paid` : 'No tax paid entered')}
      ${stat(`In the ${REGIMES[other].label.toLowerCase()}`, money(otherTotal), Math.abs(otherTotal - m.all.total) < 1 ? 'The same' : `${money(Math.abs(otherTotal - m.all.total))} ${otherTotal > m.all.total ? 'more' : 'less'} on all income`)}`;

  const notes = [
    band && `A rough estimate for a yearly income ${band.to === Infinity ? "" : "of "}${bandText(band)}, taxing this income at ${rateText(band.rate)} plus cess. Your salary, deductions and tax paid aren't used.${band.rebated ? ` Within ₹${lakhs(REGIMES[regime].rebate.upTo)} lakh the rebate cancels tax at slab rates, so only gains at special rates are taxed.` : ''}`,
    !band && !told && 'Without your salary or other income, the tax-free slabs and the rebate cover most of this, so the real tax is probably higher. Add them with “Your income and tax paid”, or pick your slab under “Tax by” for a rough estimate.',
    m.all.doubt > 0.5 && `Your slab income is within the ${money(REGIMES.new.rebate.upTo)} rebate limit, but your total income with capital gains and crypto is over it. Sources differ on which one counts. This uses slab income; if all income counts, the tax is up to ${money(m.all.doubt)} more.`,
    !mine.fd && 'Fixed deposit interest isn\'t in your bank statements as such. If you have deposits, add the year\'s interest with “Your income and tax paid”; it\'s taxed each year, even when paid at maturity.',
    x.banks.some(b => b.gap) && `The statements loaded don't cover all of ${fyName(y)} for ${x.banks.filter(b => b.gap).map(b => A.esc(b.a.name)).join(', ')}, so some savings interest may be missing.`,
    x.noRate && 'US figures are left out until the dollar rate loads.',
    x.uncharged > 0 && `F&O charges are known ${x.chargesTo ? `only to ${day(x.chargesTo)}` : 'for none of it'}, so ${A.plural(x.uncharged, 'later exit')} count before charges. Load a newer Tax P&L to include them.`,
    y > TAX_YEARS.last && `This uses the rates of ${fyName(TAX_YEARS.last)}, as the app doesn't have this year's yet.`,
  ].filter(Boolean);
  return `${filters}
    ${notes.map(n => `<p class="pf-tax-note">${icon('info')}<span>${n}</span></p>`).join('')}
    <div class="stats">
      ${stat(`Tax on market and bank income${info('incomeTax')}`, money(m.total), m.total < -0.5 ? 'Losses lower your other tax' : `On ${money(marketIncome)}${over ? '' : ' forecast for the year'}`)}${ways}
    </div>
    ${heads}${slabTable}${advance}${holdings}${carried}${interest}${upcoming}
    <p class="muted small">An estimate to plan with, not tax advice or a return. It takes you as a resident under 60, and includes ${band ? '4% cess but no surcharge, which starts above ₹50 lakh' : 'surcharge and 4% cess'}. Capital gains leave out brokerage, which would lower them a little, and the higher cost allowed for shares held since before February 2018. US figures use today's dollar rate and take 25% as held back on US dividends. Crypto interest is valued at today's price and taxed at slab rates. In the old regime, the first ${money(SAVINGS_EXEMPT)} of savings interest is taken off for you. Expected dividends repeat last year's, and expected savings interest keeps the latest balance and rate; other income is only what's booked or what you enter. Check with a tax adviser before paying or filing.</p>`;
}

// Over 12 months is long term, or over 24 for shares held abroad.
function gainType(sale, us) {
  if (sale.intraday) return 'Intraday';
  const limit = `${Number(sale.buyDate.slice(0, 4)) + (us ? 2 : 1)}${sale.buyDate.slice(4)}`;
  return sale.sellDate > limit ? 'Long term' : 'Short term';
}

function gainsReport() {
  const brokers = reportBrokers();
  const all = brokers.flatMap(({ account, c, rate }) => [...c.positions.values()].flatMap(p => p.realized.map(s => ({
    ...s, symbol: p.symbol, account, type: gainType(s, isUsd(account)),
    proceeds: s.qty * s.price * rate, costBasis: s.qty * s.cost * rate, gain: s.qty * (s.price - s.cost) * rate,
  }))));
  const years = [...new Set(all.map(s => fyStart(s.sellDate)))].sort((a, b) => b - a);
  const filters = reportFilters(years);
  const rows = all.filter(s => inYear(s.sellDate)).sort((a, b) => b.sellDate.localeCompare(a.sellDate));
  const sum = (list, key) => list.reduce((n, s) => n + s[key], 0);
  const ofType = t => sum(rows.filter(s => s.type === t), 'gain');
  const total = sum(rows, 'gain');
  const costBasis = sum(rows, 'costBasis');
  const byStock = new Map();
  for (const s of rows) {
    const key = `${s.account.id}:${s.symbol}`;
    const row = byStock.get(key) ?? { symbol: s.symbol, account: s.account, proceeds: 0, 'Short term': 0, 'Long term': 0, Intraday: 0, gain: 0 };
    row.proceeds += s.proceeds;
    row.gain += s.gain;
    row[s.type] += s.gain;
    byStock.set(key, row);
  }
  const cellGain = v => `<td class="num ${tone(v)}">${v ? money(v, true) : '–'}</td>`;
  return `${filters}
    <div class="stats">
      ${stat(`Total realized gain${info('capitalGains')}`, money(total, true), costBasis ? pct(total / costBasis * 100) : '', tone(total))}
      ${stat('Short term', money(ofType('Short term'), true), '', tone(ofType('Short term')))}
      ${stat('Long term', money(ofType('Long term'), true), '', tone(ofType('Long term')))}
      ${stat('Intraday', money(ofType('Intraday'), true), '', tone(ofType('Intraday')))}
    </div>
    ${!rows.length ? `<div class="empty">${icon('file')}<p>No sales for this selection.</p></div>` : !detailed() ? '' : `<section class="panel"><h2>By stock</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Stock</th><th>Broker</th><th class="num">Sold for</th><th class="num">Short term</th><th class="num">Long term</th><th class="num">Intraday</th><th class="num">Total</th></tr></thead>
      <tbody>${[...byStock.values()].sort((a, b) => b.gain - a.gain).map(row => `<tr><td><a class="pf-link" href="${accountPath(row.account.id)}/h/${encodeURIComponent(row.symbol)}">${A.esc(row.symbol)}</a>${stockChips(row.account, row.symbol)}</td><td>${A.esc(row.account.name)}</td><td class="num">${money(row.proceeds)}</td>${cellGain(row['Short term'])}${cellGain(row['Long term'])}${cellGain(row.Intraday)}${cellGain(row.gain)}</tr>`).join('')}</tbody>
    </table></div></section>
    <details class="panel pf-details"><summary>Every sale (${rows.length})</summary><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Sold</th><th>Bought</th><th>Stock</th><th>Type</th><th class="num">Shares</th><th class="num">Buy price</th><th class="num">Sell price</th><th class="num">Gain</th></tr></thead>
      <tbody>${rows.map(s => `<tr><td>${day(s.sellDate)}</td><td>${day(s.buyDate)}</td><td>${A.esc(s.symbol)}</td><td>${s.type}</td><td class="num">${qtyText(s.qty)}</td><td class="num">${perShare(s.costBasis / s.qty)}</td><td class="num">${perShare(s.proceeds / s.qty)}</td>${cellGain(s.gain)}</tr>`).join('')}</tbody>
    </table></div></details>`}
    <p class="muted small">Sells are matched to buys oldest first. Long term means held over 12 months, or over 24 for US shares. Excludes charges, and doesn't apply every tax rule, such as debt fund treatment, so check with your broker's tax statement before filing.</p>`;
}

/* ---------- cost resets ---------- */

// Sales that took long-held shares in place of a recent top-up, because sales are
// matched oldest first. Crypto is left out: its gains are taxed the same however
// long it's held.
const lotDates = lots => {
  const dates = [...new Set(lots.map(l => l.date))].sort();
  return dates.length === 1 ? day(dates[0]) : `${day(dates[0])} – ${day(dates.at(-1))} (${dates.length} buys)`;
};

function resetStatus(x) {
  if (!x.held) return { text: 'Sold since', cls: '' };
  const today = new Date().toISOString().slice(0, 10);
  return today > x.longAgain ? { text: `Long term again after ${day(x.longAgain)}`, cls: 'up' } : { text: `Short term until ${day(x.longAgain)}`, cls: 'down' };
}

function resetsReport() {
  const brokers = reportBrokers().filter(b => b.account.kind !== 'crypto');
  const all = brokers.flatMap(({ account, c, rate }) => [...c.positions.values()].flatMap(p => basisResets(p, isUsd(account)).map(x => ({
    ...x, account, rate,
    oldCost: x.oldCost * rate, newCost: x.newCost * rate, costRaise: x.costRaise * rate, longGain: x.longGain * rate, shortGain: x.shortGain * rate,
  }))));
  const years = [...new Set(all.map(x => fyStart(x.date)))].sort((a, b) => b - a);
  const filters = reportFilters(years);
  const rows = all.filter(x => inYear(x.date)).sort((a, b) => b.date.localeCompare(a.date));
  const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
  const waiting = rows.filter(x => resetStatus(x).cls === 'down');
  const byStock = new Map();
  for (const x of rows) {
    const key = `${x.account.id}:${x.symbol}`;
    const row = byStock.get(key) ?? { symbol: x.symbol, account: x.account, count: 0, qty: 0, oldCost: 0, newCost: 0, costRaise: 0, longGain: 0 };
    row.count++;
    for (const k of ['qty', 'oldCost', 'newCost', 'costRaise', 'longGain']) row[k] += x[k];
    byStock.set(key, row);
  }
  const cellGain = v => `<td class="num ${tone(v)}">${v ? money(v, true) : '–'}</td>`;
  const stockLink = (account, symbol) => `<a class="pf-link" href="${accountPath(account.id)}/h/${encodeURIComponent(symbol)}">${A.esc(symbol)}</a>${stockChips(account, symbol)}`;
  const lotRows = (x, lots, label) => lots.map(l => `<tr><td>${day(x.date)}</td><td>${A.esc(x.symbol)}</td><td>${label}</td><td>${day(l.date)}</td><td class="num">${qtyText(l.qty)}</td><td class="num">${perShare(l.price * x.rate)}</td><td class="num">${money(l.qty * l.price * x.rate)}</td></tr>`).join('');
  return `${filters}
    <div class="stats">
      ${stat(`Sales that reset cost${info('costResets')}`, String(rows.length), A.plural(byStock.size, 'holding'))}
      ${stat('Cost basis raised', money(sum(rows, 'costRaise'), true), `${qtyText(sum(rows, 'qty'))} long-term shares replaced`, tone(-sum(rows, 'costRaise')))}
      ${stat('Long-term gain taken', money(sum(rows, 'longGain'), true), `${money(sum(rows, 'shortGain'), true)} had the recent shares gone`, tone(sum(rows, 'longGain')))}
      ${stat('Still short term', String(waiting.length), waiting.length ? `${money(sum(waiting, 'newCost'))} at the new cost` : 'Every reset is long term again', waiting.length ? 'down' : '')}
    </div>
    ${!rows.length ? `<div class="empty">${icon('file')}<p>No sale took long-term shares while newer ones stayed, for this selection.</p></div>` : `
    <section class="panel"><h2>By holding</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Stock</th><th>Broker</th><th class="num">Resets</th><th class="num">Shares</th><th class="num">Old cost</th><th class="num">New cost</th><th class="num">Cost raised</th><th class="num">Long-term gain taken</th></tr></thead>
      <tbody>${[...byStock.values()].sort((a, b) => b.costRaise - a.costRaise).map(r => `<tr><td>${stockLink(r.account, r.symbol)}</td><td>${A.esc(r.account.name)}</td><td class="num">${r.count}</td><td class="num">${qtyText(r.qty)}</td><td class="num">${money(r.oldCost)}</td><td class="num">${money(r.newCost)}</td>${cellGain(r.costRaise)}${cellGain(r.longGain)}</tr>`).join('')}</tbody>
    </table></div></section>
    <section class="panel"><h2>Every reset (${rows.length})</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Sold</th><th>Stock</th><th class="num">Shares</th><th class="num">Sold at</th><th>Long-term shares sold</th><th class="num">Their cost</th><th>Recent shares kept</th><th class="num">Their cost</th><th class="num">Cost raised</th><th>Kept shares now</th></tr></thead>
      <tbody>${rows.map(x => {
        const status = resetStatus(x);
        return `<tr><td>${day(x.date)}</td><td>${stockLink(x.account, x.symbol)}</td><td class="num">${qtyText(x.qty)}${x.sold > x.qty + 1e-9 ? `<span class="muted small"> of ${qtyText(x.sold)}</span>` : ''}</td><td class="num">${perShare(x.price * x.rate)}</td><td>${lotDates(x.oldLots)}</td><td class="num">${perShare(x.oldCost / x.qty)}</td><td>${lotDates(x.newLots)}</td><td class="num">${perShare(x.newCost / x.qty)}</td>${cellGain(x.costRaise)}<td class="${status.cls}">${status.text}</td></tr>`;
      }).join('')}</tbody>
    </table></div></section>
    ${detailed() ? `<details class="panel pf-details" open><summary>Lot by lot</summary><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Sold</th><th>Stock</th><th>Lot</th><th>Bought</th><th class="num">Shares</th><th class="num">Cost per share</th><th class="num">Cost</th></tr></thead>
      <tbody>${rows.map(x => lotRows(x, x.oldLots, 'Long-term, sold') + lotRows(x, x.newLots, 'Recent, kept')).join('')}</tbody>
    </table></div></details>` : ''}`}
    <p class="muted small">A sale is matched to the oldest shares first, the way Indian depositories and tax rules do it, and you can't pick which shares go. So when a long-term holding is topped up for a short trade and that trade is sold, the sale takes the long-held shares and the trade's shares stay: the holding's cost rises to the newer price and its holding period starts again. Each row counts the long-term shares the sale took in place of recent ones still held, up to the number of recent shares. Old cost is what those long-term shares cost, new cost what the recent shares that stayed cost. Long-term gain taken is the gain the sale made on the long-term shares, against what it would have made on the recent ones. Shares are in the units of the sale's day, before any later split or bonus. Excludes charges and is not a tax computation.</p>`;
}

// Interest from Earn contracts plus older rewards, by coin. Both are in coins, so
// rupee values use today's price, not the price on the day they were credited.
function earnReport() {
  const brokers = reportBrokers().filter(b => b.account.kind === 'crypto');
  const ids = new Set(brokers.map(b => b.account.id));
  const contracts = A.S.earnContracts.filter(c => ids.has(c.accountId));
  const rewards = A.S.trades.filter(t => ids.has(t.accountId) && t.note === 'Reward');
  const dates = [...contracts.map(c => c.start), ...rewards.map(t => t.date)];
  const filters = reportFilters([...new Set(dates.map(fyStart))].sort((a, b) => b - a));
  if (!brokers.length) return `${filters}<div class="empty">${icon('file')}<p>No crypto broker in this selection.</p></div>`;
  const inPeriod = contracts.filter(c => inYear(c.start));
  const paid = rewards.filter(t => inYear(t.date));
  const priceOf = (accountId, coin) => brokers.find(b => b.account.id === accountId)?.c.lines.find(l => l.symbol === coin)?.price ?? 0;
  const coins = new Map();
  const rowFor = (accountId, coin) => {
    const key = `${accountId}:${coin}`;
    if (!coins.has(key)) coins.set(key, { coin, price: priceOf(accountId, coin), locked: 0, earned: 0, rewards: 0, contracts: 0 });
    return coins.get(key);
  };
  for (const c of inPeriod) {
    const row = rowFor(c.accountId, c.coin);
    row.contracts++;
    row.earned += c.earned;
    if (c.status === 'Active') row.locked += c.principal;
  }
  // Rewards paid before a coin swap count under the coin held now.
  const coinNow = s => CORPORATE_ACTIONS.find(a => a.type === 'rename' && a.symbol === s)?.to ?? s;
  for (const t of paid) rowFor(t.accountId, coinNow(t.symbol)).rewards += t.qty;
  const list = [...coins.values()];
  const valueOf = key => list.reduce((n, r) => n + r[key] * r.price, 0);
  const active = inPeriod.filter(c => c.status === 'Active');
  const coinQty = v => (v ? v.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : '–');
  return `${filters}
    <div class="stats">
      ${stat(`Locked in Earn now${info('earn')}`, money(valueOf('locked')), A.plural(active.length, 'active contract'))}
      ${stat(`Earn interest${info('earn')}`, money(valueOf('earned')), 'At today\'s price')}
      ${stat('Rewards', money(valueOf('rewards')), 'At today\'s price')}
      ${stat('Contracts', String(inPeriod.length), R.year === 'all' ? 'All years' : 'Started this year')}
    </div>
    ${!list.length ? `<div class="empty">${icon('file')}<p>No earnings for this selection.</p></div>` : !detailed() ? '' : `<section class="panel"><h2>By coin</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Coin</th><th class="num">Locked</th><th class="num">Earn interest</th><th class="num">Rewards</th><th class="num">Value earned</th></tr></thead>
      <tbody>${list.map(r => `<tr><td>${A.esc(r.coin)}</td><td class="num">${isPrivate() ? MASK : coinQty(r.locked)}</td><td class="num">${isPrivate() ? MASK : coinQty(r.earned)}</td><td class="num">${isPrivate() ? MASK : coinQty(r.rewards)}</td><td class="num">${money((r.earned + r.rewards) * r.price)}</td></tr>`).join('')}</tbody>
    </table></div></section>
    <section class="panel"><h2>Contracts (${inPeriod.length})</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Coin</th><th>Started</th><th>Matures</th><th>Rate</th><th>Status</th><th class="num">Principal</th><th class="num">Earned</th></tr></thead>
      <tbody>${[...inPeriod].sort((a, b) => b.start.localeCompare(a.start)).map(c => `<tr><td>${A.esc(c.coin)}</td><td>${day(c.start)}</td><td>${day(c.maturity)}</td><td>${A.esc(c.rate)}</td><td>${A.esc(c.status)}</td><td class="num">${isPrivate() ? MASK : coinQty(c.principal)}</td><td class="num">${isPrivate() ? MASK : coinQty(c.earned)}</td></tr>`).join('')}</tbody>
    </table></div></section>`}
    <p class="muted small">Coins locked in Earn stay in your holdings. Interest on active contracts is what has accrued so far. Rupee values use today's price, not the price when credited, so this isn't a tax figure.</p>`;
}

/* ---------- fees ---------- */

const coinText = v => (isPrivate() ? MASK : v ? v.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : '–');
const TRADING_FEES = ['Trading fee', 'Commission', 'Brokerage', 'Brokerage and charges', 'Exchange charges', 'Other charges'];
const TAXES = ['GST', 'TDS', 'STT', 'Stamp duty'];

// What coins taken as a fee had cost you, from the lots that left with them.
function feeCost(f) {
  if (!f.coin) return f.amount;
  const sent = outEvent(f.accountId, f.coin, f.tradeId);
  if (!sent) return 0;
  const link = transferOf(f.tradeId);
  const { restCost, restQty } = splitTaken(sent.taken, link ? link.received : -sent.qty - coinsFeeOn(f.tradeId));
  return restQty ? restCost * f.qty / restQty : 0;
}

// Network fees come from the transfers, and sit inside the withdrawal fee, so
// they're shown but not added to the totals.
function feeRows(brokers) {
  return brokers.flatMap(({ account, rate }) => {
    const charged = A.S.brokerFees.filter(f => f.accountId === account.id).map(f => ({ ...f, account, cost: feeCost(f) * rate }));
    const network = A.S.transfers.filter(x => x.fromAccountId === account.id && x.networkFee > 0).map(x => {
      const sent = outEvent(account.id, x.coin, x.tradeId);
      const unit = sent?.taken.length ? splitTaken(sent.taken, -sent.qty).keptCost / -sent.qty : 0;
      return { date: x.date, kind: 'Network fee', coin: x.coin, qty: x.networkFee, amount: 0, account, cost: x.networkFee * unit * rate, inside: true };
    });
    return [...charged, ...network];
  });
}

function feeTable(rows) {
  const kinds = new Map();
  for (const f of rows) {
    const row = kinds.get(f.kind) ?? { n: 0, cost: 0, coins: new Map(), inside: f.inside };
    row.n++;
    row.cost += f.cost;
    if (f.coin) row.coins.set(f.coin, (row.coins.get(f.coin) ?? 0) + f.qty);
    kinds.set(f.kind, row);
  }
  return `<div class="holdings-wrap"><table class="holdings lots">
    <thead><tr><th>Type</th><th class="num">Entries</th><th>Coins deducted</th><th class="num">Amount</th></tr></thead>
    <tbody>${[...kinds].sort((a, b) => b[1].cost - a[1].cost).map(([kind, k]) => `<tr><td>${A.esc(kind)}${k.inside ? ' (inside withdrawal fees)' : ''}</td><td class="num">${k.n}</td><td>${[...k.coins].map(([c, q]) => `${coinText(q)} ${A.esc(c)}`).join(', ') || '–'}</td><td class="num">${money(k.cost)}</td></tr>`).join('')}</tbody>
  </table></div>`;
}

function feesPanel(account, c) {
  const rows = feeRows([{ account, c, rate: 1 }]);
  if (!rows.length) return '';
  const total = rows.filter(f => !f.inside).reduce((n, f) => n + f.cost, 0);
  return `<section class="panel"><div class="panel-head"><h2>Fees and charges: ${money(total)}</h2><button class="btn sm" data-act="pf-fees" data-id="${account.id}">${icon('file')}<span>Report</span></button></div>${feeTable(rows)}</section>`;
}

/* ---------- lost coins ---------- */

// Coins gone without a sale: written off at no price, such as in an exchange
// hack, or taken as a membership fee. Each is valued at what it cost you.
const LOST_KIND = note => (/hack/i.test(note) ? 'Hacked' : /membership/i.test(note) ? 'Membership fee' : 'Written off');
function lostRows(c) {
  const noteOf = new Map(A.S.trades.map(t => [t.id, t.note ?? '']));
  const rows = [];
  for (const [symbol, p] of c.positions) {
    for (const e of p.events) {
      const note = String(noteOf.get(e.tradeId) ?? e.source ?? '').replace(/^Sent out:\s*/, '');
      const gone = (e.kind === 'sell' && e.price === 0) || (e.kind === 'out' && /membership/i.test(note));
      if (!gone) continue;
      const cost = (e.taken ?? []).reduce((n, l) => n + l.qty * l.price, 0);
      rows.push({ date: e.date, symbol, qty: Math.abs(e.qty), cost, kind: LOST_KIND(note), note });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

function lostPanel(account, c) {
  if (account.kind !== 'crypto') return '';
  const rows = lostRows(c);
  if (!rows.length) return '';
  const total = rows.reduce((n, r) => n + r.cost, 0);
  return `<section class="panel"><div class="panel-head"><h2>Lost: ${money(total)}</h2></div><div class="holdings-wrap"><table class="holdings lots">
    <thead><tr><th>Date</th><th>Coin</th><th>Reason</th><th class="num">Coins</th><th class="num">Cost</th><th>Note</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${day(r.date)}</td><td>${A.esc(r.symbol)}</td><td>${r.kind}</td><td class="num">${coinText(r.qty)}</td><td class="num">${money(r.cost)}</td><td>${A.esc(r.note) || '–'}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="4">Total</td><td class="num">${money(total)}</td><td></td></tr></tfoot>
  </table></div><p class="muted small">Coins written off at no price, such as in a hack, and coins taken as membership fees, at what they cost you. Write-offs count as a realised loss. Membership fees take their cost with them and aren't a loss in your gains.</p></section>`;
}

function feesReport() {
  const brokers = reportBrokers();
  const all = feeRows(brokers);
  const filters = reportFilters([...new Set(all.map(f => fyStart(f.date)))].sort((a, b) => b - a));
  const rows = all.filter(f => inYear(f.date));
  const charged = rows.filter(f => !f.inside);
  const sum = test => charged.filter(test).reduce((n, f) => n + f.cost, 0);
  const missing = brokers.filter(b => !all.some(f => f.account.id === b.account.id) && !/Wallet/.test(b.account.broker)).map(b => b.account.name);
  const network = rows.filter(f => f.inside);
  const taken = charged.filter(f => f.coin);
  return `${filters}
    <div class="stats">
      ${stat(`Total fees${info('fees')}`, money(sum(() => true)), `${charged.length} ${charged.length === 1 ? 'entry' : 'entries'}`)}
      ${stat('Trading fees', money(sum(f => TRADING_FEES.includes(f.kind))), 'Brokerage and exchange fees')}
      ${stat('Taxes', money(sum(f => !f.coin && TAXES.includes(f.kind))), 'GST, STT, stamp duty and TDS')}
      ${stat('Bank charges', money(sum(f => f.kind === 'Bank charge')), 'Deposits and withdrawals')}
      ${stat('Coins deducted', money(sum(f => !!f.coin)), `${A.plural(taken.length, 'deduction')}, at what they cost you`)}
      ${stat('Network fees', money(network.reduce((n, f) => n + f.cost, 0)), 'Inside withdrawal fees, not added again')}
    </div>
    ${!rows.length ? `<div class="empty">${icon('file')}<p>No fees for this selection.</p></div>` : `<section class="panel"><h2>By type</h2>${feeTable(rows)}</section>${!detailed() ? '' : `<section class="panel"><h2>Entries (${rows.length})</h2><div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Date</th><th>Broker</th><th>Type</th><th>Coins</th><th class="num">Amount</th></tr></thead>
      <tbody>${[...rows].sort((a, b) => b.date.localeCompare(a.date)).map(f => `<tr><td>${day(f.date)}</td><td>${A.esc(f.account.name)}</td><td>${A.esc(f.kind)}</td><td>${f.coin ? `${coinText(f.qty)} ${A.esc(f.coin)}` : '–'}</td><td class="num">${money(f.cost)}</td></tr>`).join('')}</tbody>
    </table></div></section>`}`}
    <p class="muted small">Zebpay, Vested and Aionion Capital fees are already in your cost per share, while HDFC Securities costs use the market price, without them. Coins deducted are valued at what they cost you.${missing.length ? ` ${A.esc(missing.join(' and '))} files don't show charges, so they aren't included.` : ''}</p>`;
}

/* ---------- transfers page ---------- */

function transfersView() {
  const rows = sends().sort((a, b) => b.date.localeCompare(a.date)).map(t => {
    const link = transferOf(t.id);
    const fee = coinsFeeOn(t.id);
    const arrived = link ? link.received : t.qty - fee;
    const sent = outEvent(t.accountId, t.symbol, t.id);
    return { t, link, fee, arrived, gap: t.qty - fee - arrived, cost: splitTaken(sent?.taken ?? [], arrived).keptCost, from: accountById(t.accountId), to: link && accountById(link.toAccountId) };
  });
  const open = rows.filter(r => !r.link);
  const inbound = A.S.trades.filter(t => t.side === 'buy' && t.note === 'Received').sort((a, b) => b.date.localeCompare(a.date));
  const moved = A.S.portfolioActions.filter(a => a.type === 'allot' && a.issue === 'transfer').sort((a, b) => b.date.localeCompare(a.date));
  const place = r => (r.to ? `<a href="${accountPath(r.to.id)}">${A.esc(r.to.name)}</a>` : r.link ? 'Left your portfolio' : '<span class="down">Not linked</span>');
  A.view.innerHTML = `${hero('Transfers', 'Coins and shares moved between accounts', HOME)}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="stats">
        ${stat('Transfers out', String(rows.length), `${rows.filter(r => r.to).length} now in another account`)}
        ${stat('Not linked', String(open.length), open.length ? 'These coins are missing from holdings' : 'All accounted for', open.length ? 'down' : '')}
        ${stat('Cost moved', money(rows.filter(r => r.to).reduce((n, r) => n + r.cost, 0)), 'At the original buy cost')}
      </div>
      ${open.length ? `<div class="banner">${icon('alert')}<span>Link each send to the account that received it, and the coins appear there with their original dates and cost.</span></div>` : ''}
      <section class="panel"><h2>Sent out (${rows.length})</h2>${rows.length ? `<div class="holdings-wrap"><table class="holdings lots">
        <thead><tr><th>Date</th><th>Coin</th><th>From</th><th>Now in</th><th class="num">Sent</th><th class="num">Fee taken</th><th class="num">Network fee</th><th class="num">Received</th><th class="num">Cost moved</th><th></th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${day(r.t.date)}</td><td>${A.esc(r.t.symbol)}</td><td>${A.esc(r.from.name)}</td><td>${place(r)}</td><td class="num">${coinText(r.t.qty)}</td><td class="num">${coinText(r.fee)}</td><td class="num">${coinText(r.link?.networkFee ?? 0)}</td><td class="num">${coinText(r.arrived)}</td><td class="num">${money(r.cost)}</td>
          <td><button class="btn sm" data-act="pf-link" data-id="${A.esc(r.t.id)}">${r.link ? 'Edit' : 'Link'}</button>${r.link ? ` <button class="btn sm" data-act="pf-unlink" data-id="${A.esc(r.link.id)}">Unlink</button>` : ''}</td></tr>
          ${r.link?.note || Math.abs(r.gap) > 1e-9 ? `<tr class="lot-note"><td colspan="10">${[r.link?.note, Math.abs(r.gap) > 1e-9 ? `Sent less fee differs from received by ${coinText(Math.abs(r.gap))} ${r.t.symbol}` : ''].filter(Boolean).map(A.esc).join(' · ')}</td></tr>` : ''}`).join('')}</tbody>
      </table></div>` : '<p class="muted">No coins sent out.</p>'}</section>
      ${inbound.length ? `<section class="panel"><h2>Received from outside (${inbound.length})</h2><div class="holdings-wrap"><table class="holdings lots">
        <thead><tr><th>Date</th><th>Coin</th><th>Into</th><th class="num">Received</th></tr></thead>
        <tbody>${inbound.map(t => `<tr><td>${day(t.date)}</td><td>${A.esc(t.symbol)}</td><td>${A.esc(accountById(t.accountId)?.name ?? '')}</td><td class="num">${coinText(t.qty)}</td></tr>`).join('')}</tbody>
      </table></div></section>` : ''}
      ${moved.length ? `<section class="panel"><h2>Broker transfers (${moved.length})</h2><div class="holdings-wrap"><table class="holdings lots">
        <thead><tr><th>Date</th><th>Holding</th><th>Account</th><th>Direction</th><th>Other broker</th><th class="num">Shares</th><th class="num">Cost per share</th></tr></thead>
        <tbody>${moved.map(a => `<tr><td>${day(a.date)}</td><td>${A.esc(a.symbol)}</td><td>${A.esc(accountById(a.accountId)?.name ?? '')}</td><td>${a.direction === 'out' ? 'Out' : 'In'}</td><td>${A.esc(a.party || '–')}</td><td class="num">${qtyText(a.qty)}</td><td class="num">${money(a.price)}</td></tr>`).join('')}</tbody>
      </table></div></section>` : ''}
    </div></div>`;
}

async function linkTransfer(tradeId) {
  const t = A.S.trades.find(x => x.id === tradeId);
  const from = accountById(t.accountId);
  const cur = transferOf(tradeId);
  const choices = accounts().filter(a => a.id !== from.id && a.kind === from.kind);
  const received = cur?.received ?? +(t.qty - coinsFeeOn(tradeId)).toFixed(8);
  const v = await formDialog(`${t.symbol} sent on ${day(t.date)}`, `
    <label class="f"><span>Received in</span><select name="to">${choices.map(a => `<option value="${a.id}"${a.id === cur?.toAccountId ? ' selected' : ''}>${A.esc(a.name)}</option>`).join('')}<option value=""${cur && !cur.toAccountId ? ' selected' : ''}>Left my portfolio</option></select></label>
    ${number('received', 'Coins received', received)}
    <label class="f"><span>Network fee, in coins</span><input name="networkFee" type="number" min="0" step="any" value="${cur?.networkFee || ''}"></label>
    <label class="f"><span>Comment</span><input name="note" maxlength="200" value="${A.esc(cur?.note ?? '')}"></label>`, 'Save');
  if (!v) return;
  const rec = { id: `tr:${t.id}`, tradeId: t.id, coin: t.symbol, date: t.date, fromAccountId: from.id, toAccountId: v.to, received: Number(v.received), networkFee: Number(v.networkFee) || 0, note: v.note.trim(), updatedAt: Date.now() };
  A.S.transfers = [...A.S.transfers.filter(x => x.id !== rec.id), rec];
  await A.persist('transfers', rec);
  invalidate();
  A.refresh();
  refreshMarket();
}

/* ---------- timeline ---------- */

const CLASS_NOUN = { Stocks: 'stock', ETFs: 'ETF', Commodities: 'commodity holding', Debt: 'debt holding', 'Mutual funds': 'mutual fund', Crypto: 'crypto holding' };
const ACTION_EVENTS = new Set(['split', 'bonus', 'merger', 'demerger']);
const MILESTONES = { [CONFIG.currency]: [1e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8], USD: [1e3, 1e4, 5e4, 1e5, 5e5, 1e6] };

const compact = v => (isPrivate() ? MASK : new Intl.NumberFormat(CONFIG.locale, { style: 'currency', currency: shown, notation: 'compact', maximumFractionDigits: 1 }).format(v));
let growth = null;

// Whether the Timeline leaves out shares bought and sold within the short-term period.
const skipShortTerm = () => A.ls.get('pfTimelineSkipShort', false);

// The money moved each year, and the running cost of what was held, from every position.
// With `skipShort`, shares bought and sold within a year (two for US shares), intraday
// included, don't count as money added or taken out, so quick trades don't swell the
// figures. Their gain still counts.
function timelineLedger(brokers, skipShort = false) {
  const ledger = [];
  const years = new Map();
  const year = date => {
    const y = fyStart(date);
    if (!years.has(y)) years.set(y, { y, added: 0, sold: 0, gain: 0, dividends: 0, end: 0, shortBought: 0 });
    return years.get(y);
  };
  const buys = [], sales = [], paid = [], actions = [], firsts = new Map();
  let shortTrades = 0, shortBought = 0;
  for (const { account, c, rate } of brokers) {
    const us = isUsd(account);
    for (const p of c.positions.values()) {
      const quick = s => skipShort && gainType(s, us) !== 'Long term';
      const bought = [...p.lots.map(l => [l.date, l.qty * l.price * rate]), ...p.realized.filter(s => !quick(s)).map(s => [s.buyDate, s.qty * s.cost * rate])];
      bought.forEach(([date, cost]) => { ledger.push({ date, change: cost }); year(date).added += cost; });
      for (const s of p.realized) {
        year(s.sellDate).gain += s.qty * (s.price - s.cost) * rate;
        if (quick(s)) {
          shortTrades++;
          shortBought += s.qty * s.cost * rate;
          year(s.sellDate).shortBought += s.qty * s.cost * rate;
          continue;
        }
        ledger.push({ date: s.sellDate, change: -s.qty * s.cost * rate });
        year(s.sellDate).sold += s.qty * s.price * rate;
      }
      for (const d of p.dividendEvents) {
        year(d.date).dividends += d.amount * rate;
        paid.push({ date: d.date, symbol: p.symbol, amount: d.amount * rate });
      }
      for (const e of p.events) {
        if (e.kind === 'buy') buys.push({ date: e.date, symbol: p.symbol, amount: e.qty * e.price * rate });
        else if (e.kind === 'sell') sales.push({ date: e.date, symbol: p.symbol, amount: e.qty * e.price * rate, gain: (e.gain ?? 0) * rate });
        else if (ACTION_EVENTS.has(e.kind)) actions.push({ date: e.date, symbol: p.symbol, kind: e.kind, ratio: e.ratio });
      }
      const group = c.lines.find(l => l.symbol === p.symbol)?.group;
      const start = bought.map(b => b[0]).sort()[0];
      if (group && start && !(firsts.get(group)?.date <= start)) firsts.set(group, { date: start, symbol: p.symbol, group });
    }
  }
  ledger.sort((a, b) => a.date.localeCompare(b.date));
  return { ledger, years, year, buys, sales, paid, actions, firsts, shortTrades, shortBought };
}

// Estimated value at each month's open and close. Yahoo's prices are in today's
// share units, as open lots are, while a sold lot stays in the units of its sale
// and so is scaled up by later splits. A holding with no price for a month is
// taken as moving steadily from its cost to today's price, so it doesn't jump
// at the end. One sold counts at cost, as nothing says what it was worth.
function monthlyValues(brokers, months, only) {
  const values = new Map(months.map(k => [k, { open: 0, close: 0, heldClose: 0 }]));
  const records = new Map(A.S.priceMonths.map(m => [m.symbol, m.months]));
  let priced = 0, total = 0;
  for (const { account, c, rate } of brokers) {
    const actions = allActions(marketFor(account)).filter(a => a.type === 'split' || a.type === 'bonus');
    for (const p of c.positions.values()) {
      const prices = records.get(marketPrefix(account) + p.symbol) ?? {};
      if ((!p.lots.length && !p.realized.length) || (only && !only.has(`${account.id}:${p.symbol}`))) continue;
      total++;
      if (Object.keys(prices).length) priced++;
      const later = date => actions.filter(a => a.symbol === p.symbol && a.date > date).reduce((n, a) => n * a.num / a.den, 1);
      const lots = [
        ...p.lots.map(l => ({ from: l.date, to: '9999', qty: l.qty, cost: l.qty * l.price })),
        ...p.realized.map(s => ({ from: s.buyDate, to: s.sellDate, qty: s.qty * later(s.sellDate), cost: s.qty * s.cost })),
      ];
      const latest = c.lines.find(l => l.symbol === p.symbol)?.price;
      for (const lot of lots) {
        const bought = Date.parse(lot.from);
        const guess = date => {
          if (lot.to !== '9999' || latest == null) return lot.cost;
          const part = (Date.parse(date) - bought) / ((Date.now() - bought) || 1);
          return lot.cost + (lot.qty * latest - lot.cost) * Math.min(Math.max(part, 0), 1);
        };
        for (const k of months) {
          const row = values.get(k), first = `${k}-01`, last = `${k}-31`;
          const [open, close] = prices[k] ?? [];
          const atClose = (close == null ? guess(`${k}-28`) : lot.qty * close) * rate;
          // Lots held from the start show what the market did, apart from new money.
          if (lot.from < first && lot.to >= first) {
            row.open += (open == null ? guess(first) : lot.qty * open) * rate;
            row.heldClose += atClose;
          }
          if (lot.from <= last && lot.to > last) row.close += atClose;
        }
      }
    }
  }
  return { values, priced, total };
}

// Everything worth a card. Keyed so one event shows once, with its biggest claim.
function timelineHighlights(brokers, data) {
  const marks = new Map();
  const add = (key, h) => { if (!marks.has(key)) marks.set(key, h); };
  const record = (key, major, h) => add(key, { ...h, major });
  const best = (list, score) => list.reduce((a, b) => (score(b) > score(a) ? b : a), list[0]);
  const ofYear = list => Object.values(Object.groupBy(list, x => fyStart(x.date)));
  const buyCard = (b, title, major) => record(`buy:${b.date}:${b.symbol}`, major, { date: b.date, kind: 'buy', title, detail: `Bought ${b.symbol}`, amount: money(b.amount) });
  const saleCard = (s, title, major) => record(`sale:${s.date}:${s.symbol}`, major, { date: s.date, kind: 'sale', title, detail: `Sold ${s.symbol} for ${money(s.amount)}`, amount: money(s.gain, true), cls: tone(s.gain) });
  const payCard = (d, title, major) => record(`paid:${d.date}:${d.symbol}`, major, { date: d.date, kind: 'paid', title, detail: `From ${d.symbol}`, amount: money(d.amount) });

  for (const f of data.firsts.values()) record(`first:${f.group}`, true, { date: f.date, kind: 'first', title: `First ${CLASS_NOUN[f.group]}`, detail: f.symbol });
  for (const { account } of brokers) {
    const start = A.S.trades.filter(t => t.accountId === account.id).map(t => t.date).sort()[0];
    if (start) record(`broker:${account.id}`, true, { date: start, kind: 'broker', title: `Started with ${account.name}`, detail: KINDS[account.kind] });
  }
  const ids = new Set(brokers.map(b => b.account.id));
  for (const x of A.S.transfers.filter(y => ids.has(y.fromAccountId) || ids.has(y.toAccountId))) {
    record(`transfer:${x.id}`, true, { date: x.date, kind: 'transfer', title: `Moved ${x.coin} to ${accountById(x.toAccountId)?.name ?? 'another account'}`, detail: `From ${accountById(x.fromAccountId)?.name ?? 'another account'}`, amount: isPrivate() ? MASK : `${qtyText(x.received)} ${x.coin}` });
  }

  let running = 0;
  const steps = [...MILESTONES[shown]];
  for (const { date, change } of data.ledger) {
    running += change;
    data.year(date).end = running;
    while (steps.length && running >= steps[0]) {
      const step = steps.shift();
      record(`mile:${step}`, true, { date, kind: 'mile', title: `Invested passed ${compact(step)}`, detail: 'Cost of what you held' });
    }
  }

  if (data.buys.length) buyCard(best(data.buys, b => b.amount), 'Largest purchase', true);
  if (data.sales.length) {
    saleCard(best(data.sales, s => s.gain), 'Best sale', true);
    saleCard(best(data.sales, s => -s.gain), 'Toughest sale', true);
  }
  if (data.paid.length) {
    payCard(best(data.paid, d => -new Date(d.date)), 'First dividend', true);
    payCard(best(data.paid, d => d.amount), 'Largest dividend', true);
  }
  // The rest of the record, a year at a time, for the detailed report.
  ofYear(data.buys).forEach(list => buyCard(best(list, b => b.amount), 'Year\'s largest purchase', false));
  ofYear(data.sales).forEach(list => saleCard(best(list, s => s.gain), 'Year\'s best sale', false));
  ofYear(data.paid).forEach(list => payCard(best(list, d => d.amount), 'Year\'s largest dividend', false));
  // A merger shows on both companies, and a stock held at two brokers shows twice.
  for (const list of Object.values(Object.groupBy(data.actions, a => `${a.date}:${a.kind}:${a.ratio}`))) {
    const [a] = list;
    add(`act:${a.date}:${a.kind}:${a.ratio}`, { date: a.date, kind: 'action', title: `${EVENT_LABEL[a.kind]}: ${[...new Set(list.map(x => x.symbol))].join(', ')}`, detail: a.ratio ?? '', major: false });
  }
  return [...marks.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const TIMELINE_ICON = { first: 'pie', broker: 'briefcase', transfer: 'swap', mile: 'chart', buy: 'plus', sale: 'check', paid: 'calendar', action: 'restore', today: 'clock' };

function timelineCard(h) {
  return `<li class="tl-item${h.major ? ' major' : ''}">
    <span class="tl-dot">${icon(TIMELINE_ICON[h.kind])}</span>
    <div class="tl-card">
      <time datetime="${h.date}">${day(h.date)}</time>
      <strong>${A.esc(h.title)}</strong>
      ${h.detail ? `<span class="tl-detail">${A.esc(h.detail)}</span>` : ''}
      ${h.amount ? `<span class="tl-amount ${h.cls ?? ''}">${h.amount}</span>` : ''}
    </div>
  </li>`;
}

function timelineReport() {
  const brokers = reportBrokers();
  const skip = skipShortTerm();
  const data = timelineLedger(brokers, skip);
  const marks = timelineHighlights(brokers, data);
  const list = [...data.years.keys()].sort((a, b) => b - a);
  const history = showMarketHistory();
  const filters = reportFilters(list, `<label class="switch pf-detail"><input type="checkbox" id="r-market"${history ? ' checked' : ''}><span>Past market value</span></label>
    <label class="switch pf-detail"><input type="checkbox" id="r-skip-short"${skip ? ' checked' : ''}><span>Leave out short-term trades</span></label>`);
  growth = null;
  if (!data.ledger.length) return `${filters}<div class="empty">${icon('chart')}<p>No trades for this selection.</p></div>`;

  const rows = brokers.flatMap(({ c, rate }) => (rate === 1 ? c.lines : c.lines.map(l => inRupees(l, rate))));
  const s = summarizeAll(rows);
  const held = rows.filter(l => l.qty > EPS && l.value != null);
  const largest = held.reduce((a, b) => (!a || b.value > a.value ? b : a), null);
  const gainer = held.reduce((a, b) => (!a || (b.gain ?? 0) > (a.gain ?? 0) ? b : a), null);
  const today = new Date().toISOString().slice(0, 10);
  const first = data.ledger[0].date;
  const banked = s.realized + s.dividends;
  const span = (Date.now() - new Date(first)) / (365.25 * 864e5);

  // Month by month from the ledger, carrying the last figure through quiet months.
  const keys = [];
  for (let k = monthKey(first); k <= monthKey(today); k = nextMonth(k)) keys.push(k);
  const priced = history ? monthlyValues(brokers, keys) : null;
  const closeOf = k => (k >= keys.at(-1) ? s.value : priced.values.get(k).close);
  if (priced) {
    data.years.forEach(r => { r.value = closeOf(`${r.y + 1}-03`); });
    const past = keys.slice(0, -1);
    const peak = past.reduce((a, b) => (closeOf(b) > closeOf(a) ? b : a), past[0]);
    // Early months hold so little that one stock would decide these.
    const moves = past.map(k => ({ k, ...priced.values.get(k) })).filter(m => m.open >= closeOf(peak) * 0.02).map(m => ({ k: m.k, pct: (m.heldClose / m.open - 1) * 100 }));
    const card = (k, title, detail, amount, cls) => marks.push({ date: `${k}-28`, kind: 'mile', major: true, title, detail, amount, cls });
    if (peak) card(peak, 'Highest month-end value', 'Estimated from month-end prices', money(closeOf(peak)));
    if (moves.length) {
      const up = moves.reduce((a, b) => (b.pct > a.pct ? b : a));
      const down = moves.reduce((a, b) => (b.pct < a.pct ? b : a));
      card(up.k, 'Best month', 'Holdings from open to close', pct(up.pct), tone(up.pct));
      card(down.k, 'Toughest month', 'Holdings from open to close', pct(down.pct), tone(down.pct));
    }
  }
  const points = [];
  let at = 0, running = 0;
  for (const k of keys) {
    while (at < data.ledger.length && monthKey(data.ledger[at].date) === k) running += data.ledger[at++].change;
    const notes = marks.filter(h => h.major && monthKey(h.date) === k).map(h => h.title);
    const open = priced?.values.get(k).open;
    points.push({ date: `${k}-15`, label: monthText(k, { month: 'short', year: 'numeric' }), value: running, text: money(running), notes, ...(priced && { market: closeOf(k), marketText: money(closeOf(k)), openText: money(open) }) });
  }
  growth = { points, value: s.value, valueText: money(s.value), market: !!priced };

  const nowCard = { date: today, kind: 'today', major: true, title: 'Today', detail: [largest && `Largest holding ${largest.symbol}`, gainer && `Biggest gain ${gainer.symbol}`, `XIRR ${pct(s.xirr)}`].filter(Boolean).join(' · '), amount: money(s.value) };
  const cards = [...marks.filter(h => detailed() || h.major), nowCard].filter(h => inYear(h.date)).sort((a, b) => b.date.localeCompare(a.date));
  const groups = Object.entries(Object.groupBy(cards, h => fyStart(h.date))).sort(([a], [b]) => b - a);
  const chartNote = priced
    ? `Market value is an estimate from monthly closes, with ${priced.priced} of ${A.plural(priced.total, 'holding')} priced${job.running ? ' so far' : ''}. The rest are estimated between their cost and today's price.`
    : 'The cost of what you held each month. Only the last point is a market value, unless Past market value is on.';
  const skipNote = skip ? `<p class="muted small chart-note">Left out ${A.plural(data.shortTrades, 'short-term sale')}: ${money(data.shortBought)} of shares bought and sold within a year, or two for US shares, intraday included. They don't count as added or sold, but their gain stays in Realized gain.</p>` : '';
  return `${filters}
    <div class="stats five">
      ${stat(`Value today${info('timeline')}`, money(s.value), s.unpriced ? `${s.unpriced} unpriced left out` : `${pct(s.gainPct)} on cost`)}
      ${stat(`Invested now${info('timeline')}`, money(s.cost), `Since ${day(first)}, ${span.toFixed(1)} years`)}
      ${stat('Gains banked', money(banked, true), 'Realized gains and dividends', tone(banked))}
      ${stat(`XIRR${info('xirr')}`, pct(s.xirr), 'Annual return', tone(s.xirr))}
    </div>
    <section class="panel">
      <h2>${priced ? 'Portfolio growth' : 'Money invested over time'}${info('timeline')}</h2>
      <p class="muted small chart-note">${chartNote}</p>
      ${skipNote}
      ${priced ? `<div class="status" id="pf-status">${statusLine()}</div>
      <div class="g-legend"><span><i class="g-key market"></i>Market value</span><span><i class="g-key invested"></i>Invested</span></div>` : ''}
      <div class="pf-growth" id="pf-growth" role="img" aria-label="Line chart of money invested each month, ending at today's market value. The table below has the figures."></div>
    </section>
    <details class="panel pf-details"${detailed() ? ' open' : ''}>
      <summary>Year by year</summary>
      <div class="holdings-wrap"><table class="holdings lots">
        <thead><tr><th>Year</th><th class="num">Added</th><th class="num">Sold for</th><th class="num">Net added</th><th class="num">Realized gain</th><th class="num">Dividends</th><th class="num">Invested at year end</th>${priced ? '<th class="num">Market value at year end</th>' : ''}</tr></thead>
        <tbody>${list.map(y => { const r = data.years.get(y); return `<tr><th scope="row">${fyName(y)}</th><td class="num">${money(r.added)}</td><td class="num">${money(r.sold)}</td><td class="num ${tone(r.added - r.sold)}">${money(r.added - r.sold, true)}</td><td class="num ${tone(r.gain)}">${money(r.gain, true)}</td><td class="num">${money(r.dividends)}</td><td class="num">${money(r.end)}</td>${priced ? `<td class="num">${money(r.value)}</td>` : ''}</tr>`; }).join('')}</tbody>
      </table></div>
    </details>
    <section class="pf-timeline" aria-label="Investment highlights">
      ${groups.map(([y, items]) => {
        const r = data.years.get(Number(y));
        return `<div class="tl-year"><h2>${fyName(Number(y))}</h2>${r ? `<p>Added ${money(r.added)} · Net added ${money(r.added - r.sold, true)} · Dividends ${money(r.dividends)} · Invested at year end ${money(r.end)}${priced ? ` · Market value ${money(r.value)}` : ''}</p>` : ''}</div>
          <ol class="tl-list">${items.map(timelineCard).join('')}</ol>`;
      }).join('')}
    </section>`;
}

// Drawn to the panel's real width, so the text stays the same size on a phone.
function drawGrowth() {
  const box = A.$('#pf-growth');
  if (!box || !growth) return;
  const { points, value, market } = growth;
  const w = box.clientWidth;
  const narrow = w < 560;
  const h = narrow ? 230 : 300;
  const m = { l: 56, r: narrow ? 16 : 118, t: 26, b: 26 };
  const time = s => new Date(`${s}T00:00:00`).getTime();
  const start = time(points[0].date);
  const x = s => m.l + (time(s) - start) / ((time(points.at(-1).date) - start) || 1) * (w - m.l - m.r);
  const peak = Math.max(value, ...points.map(p => Math.max(p.value, p.market ?? 0))) || 1;
  const unit = 10 ** Math.floor(Math.log10(peak));
  const top = Math.ceil(peak / unit * 2) / 2 * unit;
  const y = v => m.t + (1 - v / top) * (h - m.t - m.b);
  const ticks = [0, 1, 2, 3, 4].map(i => top * i / 4);
  const years = [...new Set(points.map(p => p.date.slice(0, 4)))];
  const every = Math.ceil(years.length / (narrow ? 4 : 9));
  const pathOf = key => points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p[key]).toFixed(1)}`).join('');
  const path = pathOf('value');
  const last = points.at(-1);
  const endX = x(last.date);
  const apart = Math.abs(y(value) - y(last.value)) > 34;
  const side = narrow ? `text-anchor="end" x="${endX - 8}"` : `x="${endX + 10}"`;
  box.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${ticks.map(t => `<line class="g-grid" x1="${m.l}" x2="${w - m.r}" y1="${y(t)}" y2="${y(t)}"/><text class="g-axis" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${compact(t)}</text>`).join('')}
    ${years.filter((_, i) => i % every === 0).map(d => `<text class="g-axis" x="${x(`${d}-01-01`) < m.l ? m.l : x(`${d}-01-01`)}" y="${h - 8}" text-anchor="middle">${d}</text>`).join('')}
    <path class="g-area" d="${market ? pathOf('market') : path}L${endX.toFixed(1)} ${y(0)}L${m.l} ${y(0)}Z"/>
    ${market ? `<path class="g-line invested" d="${path}"/><path class="g-line" d="${pathOf('market')}"/>` : `<path class="g-line" d="${path}"/>
    <line class="g-gap" x1="${endX}" x2="${endX}" y1="${y(last.value)}" y2="${y(value)}"/>`}
    ${points.filter(p => p.notes.length).map(p => `<circle class="g-mark" cx="${x(p.date)}" cy="${y(p.market ?? p.value)}" r="4"/>`).join('')}
    <circle class="g-today" cx="${endX}" cy="${y(value)}" r="6"/>
    <text class="g-label" ${side} y="${y(value) + (narrow ? -12 : 4)}">Today ${compact(value)}</text>
    ${apart ? `<text class="g-axis" ${side} y="${y(last.value) + (narrow ? 18 : 4)}">Invested ${compact(last.value)}</text>` : ''}
    <line class="g-cross" id="g-cross" y1="${m.t}" y2="${h - m.b}" hidden/>
  </svg><div class="g-tip" id="g-tip" hidden></div>`;
  const tip = A.$('#g-tip'), cross = A.$('#g-cross');
  box.onpointermove = e => {
    const px = e.clientX - box.getBoundingClientRect().left;
    const p = points.reduce((a, b) => (Math.abs(x(b.date) - px) < Math.abs(x(a.date) - px) ? b : a));
    cross.setAttribute('x1', x(p.date));
    cross.setAttribute('x2', x(p.date));
    cross.removeAttribute('hidden');
    tip.hidden = false;
    const worth = market ? `<span>Opened at ${p.openText}</span><span>Closed at ${p.marketText}</span>` : p === last ? `<span>Market value ${growth.valueText}</span>` : '';
    tip.innerHTML = `<strong>${p.label}</strong><span>Invested ${p.text}</span>${worth}${p.notes.map(n => `<span>${A.esc(n)}</span>`).join('')}`;
    tip.style.left = `${Math.min(Math.max(x(p.date) - tip.offsetWidth / 2, 0), w - tip.offsetWidth)}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; cross.setAttribute('hidden', ''); };
}

/* ---------- performance ---------- */

const PERF_GROUPS = { type: 'Instrument type', cap: 'Market cap', sector: 'Sector', bucket: 'Yahoo bucket' };
const INDIA_INDICES = ['nifty50', 'next50', 'mid150'];
const US_INDICES = ['nasdaq100', 'sp500'];
const perfGroup = () => { const key = A.ls.get('pfPerfGroup', 'type'); return PERF_GROUPS[key] ? key : 'type'; };

// Skips commodities and crypto. Funds of US shares count as US, wherever they're held.
function perfType(account, line) {
  if (line.group === 'Commodities' || line.group === 'Crypto') return null;
  if (line.group === 'Debt') return 'Debt';
  const fund = line.mutualFund || line.group === 'ETFs';
  if (isUsd(account)) return fund ? 'US MF' : 'US stocks';
  if (fund && /\b(nasdaq|s\s*(&|and)\s*p\s*500|u\.?\s?s\.?|american?)(?=\W|$)/i.test(`${line.symbol} ${line.name}`)) return 'US MF';
  return line.mutualFund ? 'Mutual funds' : 'Indian stocks';
}

// Grouping by Yahoo bucket: each broker holding is split across the buckets that hold
// it at that broker, by the shares each has of it today, or for a holding sold in full
// by the shares each bought. What no bucket covers stays as its own group.
const NO_BUCKET = 'Not in a bucket';
const lineMarket = (account, line) => (isUsd(account) ? 'US' : account.kind === 'crypto' ? 'CR' : account.kind === 'mf' || line.mutualFund ? 'MF' : 'IN');

function bucketShares() {
  const buckets = A.S.yahooBuckets ?? [];
  if (!buckets.length) return null;
  const recon = reconcileBuckets(buckets, bucketSources());
  const rb = rowBrokers(recon);
  // Buckets sharing a name across folders keep the folder in theirs.
  const dup = new Set(buckets.filter((b, i) => buckets.some((c, j) => j !== i && c.name === b.name)).map(b => b.name));
  const out = new Map();
  for (const b of buckets) {
    const name = dup.has(b.name) ? `${b.name} (${b.folder})` : b.name;
    for (const [broker, list] of bucketByBroker(b, recon, rb)) for (const h of list) {
      const k = `${broker}|${h.key}`;
      out.set(k, [...(out.get(k) ?? []), { bucket: name, qty: Math.max(h.adj, 0), bought: h.bought }]);
    }
  }
  return out;
}

function scaleLine(line, w) {
  if (Math.abs(w - 1) < 1e-9) return line;
  const out = { ...line, qty: line.qty * w };
  for (const key of MONEY_FIELDS) if (out[key] != null) out[key] *= w;
  out.flows = (line.flows ?? []).map(f => ({ ...f, amount: f.amount * w }));
  delete out.changes;
  return out;
}

function splitByBucket(rows, shares) {
  return rows.flatMap(l => {
    const key = `${lineMarket(l.account, l)}:${l.symbol}`;
    const parts = [...(shares?.get(`${l.account.name}|${key}`) ?? []), ...(shares?.get(`${LEFT_OUT}|${key}`) ?? [])];
    const open = l.qty > EPS;
    let w = parts.map(p => ({ name: p.bucket, w: open ? p.qty / l.qty : p.bought })).filter(p => p.w > EPS);
    const total = w.reduce((n, p) => n + p.w, 0);
    if (!open || total > 1) w = total ? w.map(p => ({ ...p, w: p.w / total })) : [];
    const rest = 1 - w.reduce((n, p) => n + p.w, 0);
    if (rest > 1e-4) w.push({ name: NO_BUCKET, w: rest });
    return w.map(p => ({ ...scaleLine(l, p.w), bucket: p.name }));
  });
}

// Buckets largest first by value, with what no bucket covers last.
function byBucket(list) {
  const groups = Object.entries(Object.groupBy(list, l => l.bucket));
  const worth = g => g[1].reduce((n, l) => n + (l.value ?? 0), 0);
  return groups.sort((a, b) => (a[0] === NO_BUCKET) - (b[0] === NO_BUCKET) || worth(b) - worth(a));
}

// An index's level on a date, read between that month's open and close.
function indexLevel(months, keys, date) {
  const key = date.slice(0, 7);
  const candle = months[key];
  if (candle) return candle[0] + (candle[1] - candle[0]) * Math.min(Number(date.slice(8)), 30) / 30;
  const before = keys.filter(k => k < key).at(-1);
  return before ? months[before][1] : months[keys[0]][0];
}

// What the same money, in and out on the same dates, would have made in the index.
function benchmarkXirr(lines, id) {
  const months = A.S.priceMonths.find(m => m.symbol === benchmarkKey(id))?.months;
  const keys = Object.keys(months ?? {}).sort();
  if (!keys.length) return null;
  const today = new Date().toISOString().slice(0, 10);
  const flows = lines.flatMap(l => (l.flows ?? []).filter(f => !(f.date === today && f.amount === l.value)));
  if (!flows.length) return null;
  const units = flows.reduce((n, f) => n - f.amount / indexLevel(months, keys, f.date), 0);
  return xirr([...flows, { date: today, amount: units * months[keys.at(-1)][1] }]);
}

function indexCell(lines, id, yours) {
  const theirs = benchmarkXirr(lines, id);
  if (theirs == null) return '<td class="num">–</td>';
  const gap = yours == null ? null : yours - theirs;
  return `<td class="num">${pct(theirs)}${gap == null ? '' : `<small class="${tone(gap)}">${Math.abs(gap).toFixed(2)} pts ${gap >= 0 ? 'ahead' : 'behind'}</small>`}</td>`;
}

// Month-end value of the same money in each index, beside your own value.
function perfGrowth(rows, indices, brokers) {
  const today = new Date().toISOString().slice(0, 10);
  const flows = rows.flatMap(l => (l.flows ?? []).filter(f => !(f.date === today && f.amount === l.value))).sort((a, b) => a.date.localeCompare(b.date));
  if (!flows.length) return null;
  const keys = [];
  for (let k = monthKey(flows[0].date); k <= monthKey(today); k = nextMonth(k)) keys.push(k);
  const walk = fn => {
    let at = 0, total = 0;
    return keys.map(k => {
      while (at < flows.length && monthKey(flows[at].date) === k) total += fn(flows[at++]);
      return total;
    });
  };
  const series = indices.flatMap(id => {
    const months = A.S.priceMonths.find(m => m.symbol === benchmarkKey(id))?.months;
    const known = Object.keys(months ?? {}).sort();
    if (!known.length) return [];
    return [{ id, label: BENCHMARKS[id][0], units: walk(f => -f.amount / indexLevel(months, known, f.date)), levels: keys.map(k => indexLevel(months, known, `${k}-30`)) }];
  });
  const history = showMarketHistory();
  const held = history ? monthlyValues(brokers, keys, new Set(rows.map(l => `${l.account.id}:${l.symbol}`))).values : null;
  const net = walk(f => -f.amount);
  const yours = keys.map((k, i) => (held ? held.get(k).close : net[i]));
  yours[yours.length - 1] = summarizeAll(rows).value;
  return {
    labels: keys.map(k => monthText(k, { month: 'short', year: 'numeric' })),
    dates: keys,
    // Invested is the baseline: money put in less money taken out, month by month.
    series: [{ id: 'you', label: history ? 'Your value' : 'Your net money in, then value today', values: yours }, { id: 'invested', label: 'Net invested', values: net, flat: true }, ...series],
  };
}

const PERF_RANGES = { 1: '1M', 3: '3M', 6: '6M', 12: '1Y', 60: '5Y', all: 'All time' };
const perfRange = () => { const key = A.ls.get('pfPerfRange', 'all'); return PERF_RANGES[key] ? String(key) : 'all'; };

// The chosen period. Each index restarts from your value on its first month, then
// follows your money from there, so the lines show that period alone.
function inRange(chart) {
  const range = perfRange();
  const start = range === 'all' ? 0 : Math.max(chart.dates.length - 1 - Number(range), 0);
  const [you, ...others] = chart.series;
  const series = [{ ...you, values: you.values.slice(start) }, ...others.map(s => {
    if (s.flat) return { ...s, values: s.values.slice(start) };
    const base = start ? you.values[start] / s.levels[start] : s.units[0];
    return { ...s, values: s.levels.map((level, i) => (base + s.units[i] - s.units[start]) * level).slice(start) };
  })];
  return { dates: chart.dates.slice(start), labels: chart.labels.slice(start), series };
}

const perfCharts = [];
const chartSlot = chart => {
  if (!chart) return '';
  perfCharts.push(chart);
  return `<div class="pf-growth pf-chart" data-chart="${perfCharts.length - 1}"></div>`;
};
const chartLegend = series => `<div class="g-legend">${series.map(s => `<span><i class="g-key s-${s.id}"></i>${A.esc(s.label)}</span>`).join('')}</div>`;

function drawLines(box, chart) {
  const { series, dates, labels } = chart;
  const w = box.clientWidth, narrow = w < 560, h = narrow ? 230 : 300;
  const m = { l: 56, r: narrow ? 14 : 96, t: 14, b: 26 };
  const x = i => m.l + i / Math.max(dates.length - 1, 1) * (w - m.l - m.r);
  const peak = Math.max(...series.flatMap(s => s.values)) || 1;
  const unit = 10 ** Math.floor(Math.log10(peak));
  const top = Math.ceil(peak / unit * 2) / 2 * unit;
  const y = v => m.t + (1 - Math.max(v, 0) / top) * (h - m.t - m.b);
  // Months for a short period, years for a long one.
  const short = dates.length <= 25;
  const years = [...new Set(dates.map(d => d.slice(0, 4)))];
  const every = Math.ceil((short ? dates.length : years.length) / (narrow ? 4 : short ? 7 : 9));
  const ticks = short
    ? dates.map((_, i) => i).filter(i => i % every === 0).map(i => [i, labels[i]])
    : years.filter((_, i) => i % every === 0).map(yr => [Math.max(dates.indexOf(`${yr}-01`), 0), yr]);
  // Lines finishing close together keep only the legend, so labels don't pile up.
  let lastY = -Infinity;
  const ends = narrow ? [] : [...series].sort((a, b) => y(a.values.at(-1)) - y(b.values.at(-1))).filter(s => {
    const at = y(s.values.at(-1));
    if (at - lastY < 15) return false;
    lastY = at;
    return true;
  });
  box.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${[0, 1, 2, 3, 4].map(i => { const t = top * i / 4; return `<line class="g-grid" x1="${m.l}" x2="${w - m.r}" y1="${y(t)}" y2="${y(t)}"/><text class="g-axis" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${compact(t)}</text>`; }).join('')}
    ${ticks.map(([i, text]) => `<text class="g-axis" x="${x(i)}" y="${h - 8}" text-anchor="${i ? 'middle' : 'start'}">${text}</text>`).join('')}
    ${[...series].reverse().map(s => `<path class="g-series s-${s.id}" d="${s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}"/>`).join('')}
    ${series.map(s => `<circle class="g-end s-${s.id}" cx="${x(dates.length - 1)}" cy="${y(s.values.at(-1))}" r="4"/>`).join('')}
    ${ends.map(s => `<text class="g-axis" x="${x(dates.length - 1) + 9}" y="${y(s.values.at(-1)) + 4}">${compact(s.values.at(-1))}</text>`).join('')}
    <line class="g-cross" y1="${m.t}" y2="${h - m.b}" hidden/>
  </svg><div class="g-tip" hidden></div>`;
  const tip = box.querySelector('.g-tip'), cross = box.querySelector('.g-cross');
  box.onpointermove = e => {
    const px = e.clientX - box.getBoundingClientRect().left;
    const i = Math.round(Math.min(Math.max((px - m.l) / (w - m.l - m.r), 0), 1) * (dates.length - 1));
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.removeAttribute('hidden');
    tip.hidden = false;
    tip.innerHTML = `<strong>${labels[i]}</strong>${[...series].sort((a, b) => b.values[i] - a.values[i]).map(s => `<span><i class="g-key s-${s.id}"></i> ${A.esc(s.label)} ${money(s.values[i])}</span>`).join('')}`;
    tip.style.left = `${Math.min(Math.max(x(i) - tip.offsetWidth / 2, 0), w - tip.offsetWidth)}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; cross.setAttribute('hidden', ''); };
}

function drawHistogram(box, { bins, edges }) {
  const w = box.clientWidth, h = 230;
  const m = { l: 10, r: 10, t: 22, b: 26 };
  const slot = (w - m.l - m.r) / bins.length;
  const peak = Math.max(...bins.map(b => b.count)) || 1;
  const y = v => h - m.b - v / peak * (h - m.t - m.b);
  const bar = Math.min(24, slot * 0.7);
  box.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <line class="g-grid" x1="${m.l}" x2="${w - m.r}" y1="${y(0)}" y2="${y(0)}"/>
    ${edges.map((edge, i) => `<text class="g-axis" x="${m.l + slot * (i + 1)}" y="${h - 8}" text-anchor="middle">${edge}%</text>`).join('')}
    ${bins.map((b, i) => {
      if (!b.count) return '';
      const left = m.l + slot * i + (slot - bar) / 2, top = y(b.count), r = Math.min(4, y(0) - top);
      return `<path class="g-bar ${b.loss ? 'loss' : 'up'}" d="M${left} ${y(0)}V${top + r}Q${left} ${top} ${left + r} ${top}H${left + bar - r}Q${left + bar} ${top} ${left + bar} ${top + r}V${y(0)}Z"/>
        <text class="g-label" x="${left + bar / 2}" y="${top - 6}" text-anchor="middle">${b.count}</text>`;
    }).join('')}
  </svg><div class="g-tip" hidden></div>`;
  const tip = box.querySelector('.g-tip');
  box.onpointermove = e => {
    const rect = box.getBoundingClientRect();
    const b = bins[Math.floor((e.clientX - rect.left - m.l) / slot)];
    tip.hidden = !b;
    if (!b) return;
    tip.innerHTML = `<strong>${b.label}</strong><span>${A.plural(b.count, 'stock')}, ${b.share.toFixed(1)}% of stock value</span>${b.names ? `<span>${A.esc(b.names)}</span>` : ''}`;
    tip.style.left = `${Math.min(Math.max(e.clientX - rect.left - tip.offsetWidth / 2, 0), w - tip.offsetWidth)}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; };
}

// One bar a group for its XIRR, from a zero line, with a tick where the same money in
// the group's index would be.
function drawBars(box, { bars }) {
  const w = box.clientWidth, narrow = w < 560, row = 30;
  const m = { l: Math.min(narrow ? 120 : 190, w * 0.36), r: 56, t: 6, b: 24 };
  const h = m.t + m.b + bars.length * row;
  const vals = bars.flatMap(b => [b.value, b.index ?? 0]);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  const x = v => m.l + (v - lo) / span * (w - m.l - m.r);
  const step = span > 80 ? 20 : span > 30 ? 10 : 5;
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  const cut = s => (s.length > (narrow ? 16 : 26) ? `${s.slice(0, narrow ? 15 : 25)}…` : s);
  box.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${ticks.map(t => `<line class="g-grid" x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${h - m.b}"/><text class="g-axis" x="${x(t)}" y="${h - 8}" text-anchor="middle">${t}%</text>`).join('')}
    ${bars.map((b, i) => {
      const y = m.t + i * row, left = x(Math.min(0, b.value)), width = Math.max(Math.abs(x(b.value) - x(0)), 1);
      return `<text class="g-axis" x="${m.l - 8}" y="${y + row / 2 + 4}" text-anchor="end">${A.esc(cut(b.label))}</text>
        <rect class="g-bar ${b.value < 0 ? 'loss' : 'up'}" x="${left}" y="${y + 8}" width="${width}" height="${row - 16}" rx="3"/>
        ${b.index == null ? '' : `<line class="g-bench" x1="${x(b.index)}" x2="${x(b.index)}" y1="${y + 4}" y2="${y + row - 4}"/>`}
        <text class="g-label" x="${x(Math.max(0, b.value, b.index ?? 0)) + 6}" y="${y + row / 2 + 4}">${b.value.toFixed(1)}%</text>`;
    }).join('')}
    <line class="g-zero" x1="${x(0)}" x2="${x(0)}" y1="${m.t}" y2="${h - m.b}"/>
  </svg><div class="g-tip" hidden></div>`;
  const tip = box.querySelector('.g-tip');
  box.onpointermove = e => {
    const rect = box.getBoundingClientRect();
    const b = bars[Math.floor((e.clientY - rect.top - m.t) / row)];
    tip.hidden = !b;
    if (!b) return;
    const gap = b.index == null ? null : b.value - b.index;
    tip.innerHTML = `<strong>${A.esc(b.label)}</strong><span>XIRR ${pct(b.value)}</span>${b.index == null ? '' : `<span>${A.esc(b.indexLabel)} ${pct(b.index)}, ${Math.abs(gap).toFixed(2)} pts ${gap >= 0 ? 'ahead' : 'behind'}</span>`}<span>Value ${money(b.worth)}</span>`;
    tip.style.left = `${Math.min(Math.max(e.clientX - rect.left - tip.offsetWidth / 2, 0), w - tip.offsetWidth)}px`;
    tip.style.top = `${e.clientY - rect.top + 14}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; };
}

const drawChart = box => {
  const chart = perfCharts[box.dataset.chart];
  if (chart?.bars) drawBars(box, chart);
  else if (chart?.bins) drawHistogram(box, chart);
  else if (chart) drawLines(box, inRange(chart));
};

/* ---------- top and worst stocks ---------- */

const TOP_SIZES = [10, 20, 30];
const topSize = () => { const n = A.ls.get('pfPerfTop', 10); return TOP_SIZES.includes(n) ? n : 10; };
const RETURN_EDGES = [-50, -25, 0, 25, 50, 100, 200];

// Stocks held today, one row a ticker across brokers. Return counts price gain,
// realized gain and dividends against all the money ever put in.
function heldByTicker(rows) {
  const byTicker = new Map();
  for (const line of rows.filter(l => l.group === 'Stocks' && l.qty > EPS && l.value != null)) {
    const key = marketPrefix(line.account) + line.symbol;
    byTicker.set(key, [...(byTicker.get(key) ?? []), { account: line.account, line }]);
  }
  return [...byTicker.values()];
}

function stockReturns(rows) {
  return heldByTicker(rows).map(mergeLines).map(l => {
    const put = l.cost + l.soldCost;
    const made = (l.gain ?? 0) + l.realized + l.dividends;
    return { ...l, put, made, ret: put > 0 ? made / put * 100 : null };
  }).filter(l => l.ret != null).sort((a, b) => b.ret - a.ret);
}

function returnBins(stocks) {
  const total = stocks.reduce((n, l) => n + l.value, 0);
  const lows = [-Infinity, ...RETURN_EDGES];
  return lows.map((low, i) => {
    const high = lows[i + 1] ?? Infinity;
    const list = stocks.filter(l => l.ret >= low && l.ret < high);
    const label = low === -Infinity ? `Below ${high}%` : high === Infinity ? `${low}% or more` : `${low}% to ${high}%`;
    const names = list.slice(0, 5).map(l => l.symbol).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
    return { label, loss: high <= 0, count: list.length, share: total ? list.reduce((n, l) => n + l.value, 0) / total * 100 : 0, names };
  });
}

function performerRows(list) {
  return `<div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>Ticker</th><th>Stock name</th><th>Brokers</th>${['Money put in', 'Market value', 'Total return', 'Return', 'XIRR'].map(h => `<th class="num">${h}</th>`).join('')}</tr></thead>
    <tbody>${list.map(l => `<tr>
      <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
      <td class="pf-name" title="${A.esc(l.name)}">${A.esc(l.name) || '–'}</td>
      <td class="pf-name" title="${A.esc(l.brokers)}">${A.esc(l.brokers)}</td>
      <td class="num">${money(l.put)}</td>
      <td class="num">${money(l.value)}</td>
      <td class="num ${tone(l.made)}">${money(l.made, true)}</td>
      <td class="num ${tone(l.ret)}">${pct(l.ret)}</td>
      <td class="num ${tone(l.xirr)}">${pct(l.xirr)}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function performersPanel(rows) {
  const stocks = stockReturns(rows);
  if (!stocks.length) return '';
  const size = topSize();
  const n = Math.min(size, Math.floor(stocks.length / 2));
  const top = stocks.slice(0, n), worst = stocks.slice(stocks.length - n).reverse();
  const rest = stocks.slice(n, stocks.length - n);
  const sum = (list, key) => list.reduce((t, l) => t + l[key], 0);
  const whole = { made: sum(stocks, 'made'), value: sum(stocks, 'value') };
  const line = (label, list) => {
    const put = sum(list, 'put'), made = sum(list, 'made'), value = sum(list, 'value');
    return `<tr><th scope="row">${label}</th><td class="num">${list.length}</td><td class="num">${money(put)}</td><td class="num">${money(value)}</td>
      <td class="num ${tone(made)}">${money(made, true)}</td><td class="num ${tone(made)}">${pct(put ? made / put * 100 : null)}</td>
      <td class="num">${plainPct(whole.value ? value / whole.value * 100 : null)}</td>
      <td class="num ${tone(made)}">${whole.made ? pct(made / whole.made * 100) : '–'}</td></tr>`;
  };
  const up = stocks.filter(l => l.ret > 0).length;
  const middle = stocks[Math.floor(stocks.length / 2)].ret;
  return `<section class="panel"><h2>Top and worst performers${info('performers')}</h2>
    <p class="muted small chart-note">Stocks held today, ranked by total return: price gain, realized gain and dividends, on all the money put in, including shares sold since. ETFs, funds, debt, commodities and crypto are left out.</p>
    <div class="seg pf-assets" role="group" aria-label="How many stocks">${TOP_SIZES.map(k => `<button data-top="${k}" aria-pressed="${k === size}">Top and worst ${k}</button>`).join('')}</div>
    ${n < size ? `<p class="muted small chart-note">Only ${A.plural(stocks.length, 'stock')} here, so this shows ${n} each way.</p>` : ''}
    <h3 class="g-title">Top ${n} and worst ${n} against total returns</h3>
    <div class="holdings-wrap"><table class="holdings pf-summary">
      <thead><tr><th>Stocks</th>${['Count', 'Money put in', 'Market value', 'Total return', 'Return', 'Share of value', 'Share of total return'].map(h => `<th class="num">${h}</th>`).join('')}</tr></thead>
      <tbody>${line(`Top ${n}`, top)}${line(`Worst ${n}`, worst)}${rest.length ? line('All others', rest) : ''}</tbody>
      <tfoot>${line('Total', stocks)}</tfoot>
    </table></div>
    <h3 class="g-title">How your stocks' returns are spread</h3>
    <p class="muted small chart-note">${up} of ${A.plural(stocks.length, 'stock')} are up. The middle stock has returned ${pct(middle)}.</p>
    ${chartSlot({ bins: returnBins(stocks), edges: RETURN_EDGES })}
    <h3 class="g-title">Top ${n}</h3>
    ${performerRows(top)}
    <h3 class="g-title">Worst ${n}</h3>
    ${performerRows(worst)}
  </section>`;
}

// What each grouping's bars are called in a chart title.
const PERF_BAR_NAMES = { type: 'type', cap: 'market cap', sector: 'sector', bucket: 'bucket' };

// One bar a group, by XIRR, with a tick for the index: the first Indian index, or
// the S&P 500 for US holdings. Groups named in `noIndex`, such as Debt, get no tick.
function perfBars(title, groups, indices, noIndex) {
  const id = indices === US_INDICES ? US_INDICES[1] : indices[0];
  const bars = groups.map(([name, list]) => {
    const s = summarizeAll(list);
    return s.xirr == null ? null : { label: name, value: s.xirr, index: noIndex.includes(name) ? null : benchmarkXirr(list, id), indexLabel: BENCHMARKS[id][0], worth: s.value };
  }).filter(Boolean).sort((x, y) => y.value - x.value);
  if (!bars.length) return '';
  const key = perfGroup();
  const split = key === 'bucket' ? ' A holding in more than one bucket is split by the shares each bucket has of it at that broker, and its sales and dividends with it.' : '';
  return `<section class="panel"><h2>${title}: XIRR by ${PERF_BAR_NAMES[key]}</h2>
    <p class="muted small chart-note">Each bar is a group's annual return; the tick is what the same money, in and out on the same dates, would have made in ${BENCHMARKS[id][0]}.${split}</p>
    ${chartSlot({ bars })}</section>`;
}

function perfTable(title, groups, indices, noIndex = [], growth = null, growthNote = '') {
  if (!groups.length) return '';
  const chart = perfBars(title, groups, indices, noIndex);
  const all = groups.flatMap(([, list]) => list);
  const line = (list, compare) => {
    const s = summarizeAll(list);
    return `<td class="num">${list.filter(l => l.qty > EPS).length}</td>
      <td class="num">${money(s.cost)}</td>
      <td class="num">${money(s.value)}</td>
      <td class="num ${tone(s.gain)}">${money(s.gain, true)}<small>${pct(s.gainPct)}</small></td>
      <td class="num ${tone(s.realized)}">${s.realized ? `${money(s.realized, true)}<small>${pct(s.realizedPct)}</small>` : '–'}</td>
      <td class="num">${s.dividends ? money(s.dividends) : '–'}</td>
      <td class="num ${tone(s.xirr)}">${pct(s.xirr)}</td>
      ${indices.map(id => (compare ? indexCell(list, id, s.xirr) : '<td class="num">–</td>')).join('')}`;
  };
  return `${chart}<section class="panel"><h2>${title}</h2>
    ${growth ? `<h3 class="g-title">Same money in each index</h3>
      <p class="muted small chart-note">${growthNote}</p>
      <div class="seg pf-assets" role="group" aria-label="Period">${Object.entries(PERF_RANGES).map(([k, label]) => `<button data-range="${k}" aria-pressed="${k === perfRange()}">${label}</button>`).join('')}</div>
      ${chartLegend(growth.series)}
      ${chartSlot(growth)}` : ''}
    <div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>${PERF_GROUPS[perfGroup()]}</th>${['Holdings', 'Invested', 'Market value', 'Unrealized gain', 'Realized gain', 'Dividends', 'XIRR', ...indices.map(id => BENCHMARKS[id][0])].map(h => `<th class="num">${h}</th>`).join('')}</tr></thead>
    <tbody>${groups.map(([name, list]) => `<tr><th scope="row">${A.esc(name)}</th>${line(list, !noIndex.includes(name))}</tr>`).join('')}</tbody>
    ${groups.length > 1 ? `<tfoot><tr><th scope="row">Total</th>${line(all, !noIndex.length)}</tr></tfoot>` : ''}
  </table></div></section>`;
}

// Whether Performance leaves out the in-between trades behind cost resets.
const skipResets = () => A.ls.get('pfPerfSkipResets', false);

// The in-between trades left out, each with what it made or lost.
function droppedPanel(brokers) {
  const list = brokers.flatMap(({ account, c, rate }) => (c.dropped ?? []).map(d => ({ ...d, account, rate })))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) return `<div class="banner">${icon('info')}<span>No in-between trades to leave out for this selection.</span></div>`;
  const result = list.reduce((n, d) => n + d.gain * d.rate, 0);
  return `<details class="panel pf-details"><summary>Left out ${A.plural(list.length, 'in-between trade')}, ${money(result, true)} between them</summary>
    <p class="muted small chart-note">Each is shares bought on top of a long-term holding and sold within a year, which a sale matched oldest first would have taken from the long-held shares instead. With them left out, those shares keep their first cost and date, and the trades' own result is not in the figures here.</p>
    <div class="holdings-wrap"><table class="holdings lots">
      <thead><tr><th>Stock</th><th>Broker</th><th>Bought</th><th>Sold</th><th class="num">Shares</th><th class="num">Bought at</th><th class="num">Sold at</th><th class="num">Result</th></tr></thead>
      <tbody>${list.map(d => `<tr><td>${A.esc(d.symbol)}</td><td>${A.esc(d.account.name)}</td><td>${lotDates(d.buys)}</td><td>${day(d.date)}</td><td class="num">${qtyText(d.qty)}</td><td class="num">${perShare(d.cost / d.qty * d.rate)}</td><td class="num">${perShare(d.price * d.rate)}</td><td class="num ${tone(d.gain)}">${money(d.gain * d.rate, true)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="muted small">Shares and prices are in the units of the sale's day. See Cost resets for what each sale did to the holding.</p>
  </details>`;
}

// Performance by Yahoo bucket: India and US apart, as each has its own indices, and a
// chart of every bucket's XIRR against its market's main index on the same money.
// `only` works out just one market's table, 'in' or 'us'; the other comes back empty.
function bucketTables(rows, brokers, growthNote, only) {
  const shares = bucketShares();
  const split = splitByBucket(rows, shares);
  const isUs = l => l.type.startsWith('US');
  const india = split.filter(l => !isUs(l)), us = split.filter(isUs);
  const note = shares ? '' : `<div class="banner">${icon('info')}<span>No Yahoo buckets loaded, so everything shows as ${NO_BUCKET}. Load them under Yahoo buckets.</span></div>`;
  return [note,
    only === 'us' ? '' : perfTable('India', byBucket(india), INDIA_INDICES, [], perfGrowth(rows.filter(l => !isUs(l)), INDIA_INDICES, brokers), growthNote('Indian holdings')),
    only === 'in' ? '' : perfTable('US', byBucket(us), US_INDICES, [], perfGrowth(rows.filter(isUs), US_INDICES, brokers), growthNote('US holdings'))];
}

const PERF_TABS = [
  { id: 'in', label: 'Indian market', mark: 'in' },
  { id: 'us', label: 'US market', mark: 'us' },
  { id: 'top', label: 'Top & worst performers' },
];

function performanceReport() {
  const skip = skipResets();
  // Crypto is left out: its gains are taxed the same however long it's held.
  const brokers = reportBrokers().map(b => (skip && b.account.kind !== 'crypto' ? { ...b, c: computed(b.account, true) } : b));
  const rows = brokers.flatMap(({ account, c, rate }) => c.lines.flatMap(l => {
    const type = perfType(account, l);
    return type ? [{ ...(rate === 1 ? l : inRupees(l, rate)), type, account }] : [];
  }));
  perfCharts.length = 0;
  const key = perfGroup();
  const filters = reportFilters(null, `<label for="r-perf">Group by</label><select class="select" id="r-perf">${Object.entries(PERF_GROUPS).map(([k, label]) => `<option value="${k}"${k === key ? ' selected' : ''}>${label}</option>`).join('')}</select>
    <label class="switch pf-detail"><input type="checkbox" id="r-skip-resets"${skip ? ' checked' : ''}><span>Leave out in-between trades</span></label>`) + (skip ? droppedPanel(brokers) : '');
  if (!rows.length) return `${filters}<div class="empty">${icon('chart')}<p>Nothing to compare for this selection.</p></div>`;
  const byType = (...types) => types.map(t => [t, rows.filter(l => l.type === t)]).filter(([, list]) => list.length);
  const bands = list => orderBands(key, new Set(list.map(l => bandOf(key, l)))).map(b => [b, list.filter(l => bandOf(key, l) === b)]);
  const shareLike = l => l.group === 'Stocks' || l.group === 'ETFs';
  const indian = rows.filter(l => l.type === 'Indian stocks');
  const american = rows.filter(l => l.type.startsWith('US') && (key === 'type' || shareLike(l)));
  const growthNote = name => `${name}: each index starts from your value on the period's first month, then takes the same money in and out as you did. The dashed Net invested line is the money you put in less what you took out, so anything above it is gain. It differs from Invested in the table, which is what today's holdings cost. Prices are monthly, so 1M runs from the last month-end.${showMarketHistory() ? '' : ' Turn on Past market value in the Timeline report to plot your value month by month.'}`;
  // One tab at a time, so only its charts are worked out and drawn.
  const isUs = l => l.type.startsWith('US');
  const tabs = PERF_TABS.filter(t => t.id === 'top' || rows.some(l => (t.id === 'us') === isUs(l)));
  const tab = tabs.find(t => t.id === A.ls.get('pfPerfTab', 'in'))?.id ?? tabs[0].id;
  const tabBar = `<div class="seg pf-assets pf-tabs" role="tablist" aria-label="Performance">${tabs.map(t => `<button role="tab" data-perf-tab="${t.id}" aria-pressed="${t.id === tab}" aria-selected="${t.id === tab}">${MARKET_MARK[t.mark] ?? ''}<span>${t.label}</span></button>`).join('')}</div>`;
  if (tab === 'top') {
    return `${filters}${tabBar}
    <div class="status" id="pf-status">${statusLine()}</div>
    ${performersPanel(rows) || `<div class="empty">${icon('chart')}<p>No stocks to rank for this selection.</p></div>`}`;
  }
  const inTab = rows.filter(l => (tab === 'us') === isUs(l));
  let tables;
  if (key === 'bucket') {
    const [note, india, us] = bucketTables(rows, brokers, growthNote, tab);
    tables = [note, tab === 'us' ? us : india];
  } else if (tab === 'in') {
    const growth = perfGrowth(indian, INDIA_INDICES, brokers);
    tables = [key === 'type'
      ? perfTable('India', byType('Indian stocks', 'Debt', 'Mutual funds'), INDIA_INDICES, ['Debt'], growth, growthNote('Indian stocks'))
      : perfTable('Indian stocks', bands(indian), INDIA_INDICES, [], growth, growthNote('Indian stocks'))];
  } else {
    const growth = perfGrowth(american, US_INDICES, brokers);
    tables = [key === 'type'
      ? perfTable('US', byType('US stocks', 'US MF'), US_INDICES, [], growth, growthNote('US stocks and funds'))
      : perfTable('US stocks', bands(american), US_INDICES, [], growth, growthNote('US stocks and ETFs'))];
  }
  const s = summarizeAll(inTab);
  return `${filters}${tabBar}
    <div class="stats">
      ${stat(`Value covered${info('performance')}`, money(s.value), tab === 'us' ? 'US stocks and funds, in rupees' : 'Commodities and crypto left out')}
      ${stat('Invested', money(s.cost), s.unpriced ? `${s.unpriced} unpriced left out` : '')}
      ${stat(`Unrealized gain${info('gain')}`, money(s.gain, true), pct(s.gainPct), tone(s.gain))}
      ${stat('Realized gain', money(s.realized, true), s.realizedPct == null ? 'On shares sold' : `${pct(s.realizedPct)} on shares sold`, tone(s.realized))}
      ${stat('Dividends', money(s.dividends), 'All time, sold shares included')}
      ${stat(`XIRR${info('xirr')}`, pct(s.xirr), 'Annual return, all time, sold included', tone(s.xirr))}
    </div>
    <div class="status" id="pf-status">${statusLine()}</div>
    ${tables.join('')}
    <p class="muted small chart-note">Each index column shows the annual return if the same money had gone in and out of that index on the same dates. Indices leave out dividends, and US indices are in dollars, so they leave out rupee moves.</p>`;
}

/* ---------- metrics ---------- */

const CAP_PE_INDICES = { 'Large cap': ['nifty50', 'next50'], 'Mid cap': ['mid150'], 'Small cap': ['small250'], 'Micro cap': ['micro250'] };
const CAP_RETURN_INDEX = { 'Large cap': 'nifty50', 'Mid cap': 'mid150', 'Small cap': 'small250', 'Micro cap': 'small250' };
const VOL_INDICES = ['nifty50', 'next50', 'mid150', 'small250', 'nifty500'];
const VOL_PERIODS = [[12, '1Y'], [36, '3Y'], [60, '5Y']];

const indexFigures = id => A.S.market.find(m => m.symbol === benchmarkKey(id))?.f;

// A holding's share of earnings, so a loss-maker counts against the total.
function earningsOf(l) {
  if (l.eps != null && l.price) return l.value * l.eps / l.price;
  return l.pe > 0 ? l.value / l.pe : null;
}

// Total value over total earnings, the P/E of the holdings taken as one company.
function weightedPe(list) {
  const known = list.filter(l => earningsOf(l) != null);
  const earnings = known.reduce((n, l) => n + earningsOf(l), 0);
  return earnings > 0 ? known.reduce((n, l) => n + l.value, 0) / earnings : null;
}

const medianPe = list => {
  const known = list.map(l => l.pe).filter(v => v > 0).sort((a, b) => a - b);
  return known.length ? known[Math.floor(known.length / 2)] : null;
};

function peTable(bands, merged) {
  const total = merged.reduce((n, l) => n + l.value, 0);
  const row = (label, list, indices, cls = '') => indices.map((id, i) => {
    const yours = weightedPe(list), theirs = indexFigures(id)?.pe;
    const gap = yours != null && theirs ? (yours / theirs - 1) * 100 : null;
    return `<tr class="${cls}"><th scope="row">${i ? '' : label}</th>
      <td class="num">${i ? '' : list.length}</td>
      <td class="num">${i ? '' : money(list.reduce((n, l) => n + l.value, 0))}</td>
      <td class="num">${i ? '' : plainPct(total ? list.reduce((n, l) => n + l.value, 0) / total * 100 : null)}</td>
      <td class="num">${i ? '' : ratio(yours)}</td>
      <td class="num">${i ? '' : ratio(medianPe(list))}</td>
      <td>${NSE_INDICES[id]}</td><td class="num">${ratio(theirs)}</td>
      <td class="num">${gap == null ? '–' : `${Math.abs(gap).toFixed(1)}% ${gap >= 0 ? 'above' : 'below'}`}</td></tr>`;
  }).join('');
  return `<div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>Market cap</th><th class="num">Stocks</th><th class="num">Market value</th><th class="num">Share</th><th class="num">Your P/E</th><th class="num">Middle stock's P/E</th><th>Index</th><th class="num">Index P/E</th><th class="num">You against index</th></tr></thead>
    <tbody>${bands.map(([name, list]) => row(name, list, CAP_PE_INDICES[name] ?? ['nifty500'])).join('')}</tbody>
    <tfoot>${row('All Indian stocks', merged, ['nifty500'])}</tfoot>
  </table></div>`;
}

const annualVol = returns => {
  if (returns.length < 6) return null;
  const mean = returns.reduce((n, r) => n + r, 0) / returns.length;
  return Math.sqrt(returns.reduce((n, r) => n + (r - mean) ** 2, 0) / (returns.length - 1) * 12) * 100;
};

// Monthly moves, open to close, of what was held at each month's start, so new
// money doesn't look like volatility. The month in progress is left out.
function volatilityTable(brokers, indian) {
  if (!showMarketHistory()) {
    return `<p class="muted small chart-note">This needs monthly prices for your holdings.</p>
      <button class="btn sm" id="r-load-history">${icon('download')}<span>Load monthly prices</span></button>`;
  }
  const keys = [];
  const now = monthKey(new Date().toISOString());
  for (let k = monthKey(new Date(Date.now() - 66 * 30.5 * 864e5).toISOString()); k < now; k = nextMonth(k)) keys.push(k);
  const { values } = monthlyValues(brokers, keys, new Set(indian.map(l => `${l.account.id}:${l.symbol}`)));
  const recent = (list, n) => list.slice(-n);
  const yours = keys.map(k => values.get(k)).filter(v => v.open > 0).map(v => v.heldClose / v.open - 1);
  const line = (label, returns, bold) => `<tr><th scope="row">${label}</th>${VOL_PERIODS.map(([n]) => {
    const v = returns.length >= n * 0.9 ? annualVol(recent(returns, n)) : null;
    return `<td class="num">${bold ? `<strong>${plainPct(v)}</strong>` : plainPct(v)}</td>`;
  }).join('')}</tr>`;
  const indexRow = id => {
    const months = A.S.priceMonths.find(m => m.symbol === benchmarkKey(id))?.months ?? {};
    return line(NSE_INDICES[id], keys.filter(k => months[k]).map(k => months[k][1] / months[k][0] - 1));
  };
  return `<div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>Annualized volatility</th>${VOL_PERIODS.map(([, label]) => `<th class="num">${label}</th>`).join('')}</tr></thead>
    <tbody>${line('Your Indian stocks', yours, true)}${VOL_INDICES.map(indexRow).join('')}</tbody>
  </table></div>`;
}

// The index's P/E when each lot still held was bought, weighted by its cost like
// the P/E of a portfolio: total cost over total earnings at those dates.
function peAtPurchase(lots, id) {
  const months = A.S.priceMonths.find(m => m.symbol === peKey(id))?.months ?? {};
  const keys = Object.keys(months).sort();
  let cost = 0, earnings = 0, total = 0;
  for (const lot of lots) {
    const paid = lot.qty * lot.price;
    const key = lot.date.slice(0, 7);
    const at = months[key] ?? months[keys.filter(k => k < key).at(-1)];
    total += paid;
    if (at?.[0] > 0) {
      cost += paid;
      earnings += paid / at[0];
    }
  }
  return { pe: earnings ? cost / earnings : null, covered: total ? cost / total * 100 : 0 };
}

const lotsOf = list => list.flatMap(l => l.parts.flatMap(p => (computed(p.account).positions.get(p.symbol)?.lots ?? []).map(lot => ({ ...lot, symbol: p.symbol }))));

// What was paid over the earnings bought, each lot at the EPS of the last financial
// year ended before it. Lot prices and EPS are both in today's share units.
function stockPeAtPurchase(lots) {
  let cost = 0, earnings = 0, total = 0;
  for (const lot of lots) {
    const paid = lot.qty * lot.price;
    const years = A.S.priceMonths.find(m => m.symbol === epsKey(lot.symbol))?.months ?? {};
    const year = Object.keys(years).sort().filter(k => k < lot.date.slice(0, 7)).at(-1);
    total += paid;
    if (year) {
      cost += paid;
      earnings += lot.qty * years[year][0];
    }
  }
  return { pe: earnings > 0 ? cost / earnings : null, loss: cost > 0 && earnings <= 0, covered: total ? cost / total * 100 : 0 };
}

const coveredNote = covered => (covered < 99 ? `<small>Covers ${covered.toFixed(0)}% of cost</small>` : '');

function entryTable(bands, merged) {
  const row = (label, list, indices) => indices.map((id, i) => {
    const lots = lotsOf(list);
    const { pe, covered } = peAtPurchase(lots, id);
    const yours = stockPeAtPurchase(lots);
    return `<tr><th scope="row">${i ? '' : label}</th>
      <td class="num">${i ? '' : money(lots.reduce((n, l) => n + l.qty * l.price, 0))}</td>
      <td class="num">${i ? '' : `${yours.loss ? 'Loss' : ratio(yours.pe)}${coveredNote(yours.covered)}`}</td>
      <td class="num">${i ? '' : ratio(weightedPe(list))}</td>
      <td>${NSE_INDICES[id]}</td>
      <td class="num">${ratio(pe)}${pe ? coveredNote(covered) : ''}</td>
      <td class="num">${ratio(indexFigures(id)?.pe)}</td></tr>`;
  }).join('');
  return `<div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>Market cap</th><th class="num">Cost of holdings</th><th class="num">Your P/E when you bought</th><th class="num">Your P/E today</th><th>Index</th><th class="num">Index P/E when you bought</th><th class="num">Index P/E today</th></tr></thead>
    <tbody>${bands.map(([name, list]) => row(name, list, CAP_PE_INDICES[name] ?? ['nifty500'])).join('')}</tbody>
    <tfoot>${row('All Indian stocks', merged, ['nifty50', 'nifty500'])}</tfoot>
  </table></div>`;
}

function entryStocks(merged) {
  const rows = merged.map(l => {
    const lots = lotsOf([l]);
    const paid = lots.reduce((n, x) => n + x.qty * x.price, 0);
    const first = lots.reduce((d, x) => (x.date < d ? x.date : d), '9999');
    return { ...l, paid, first, entry: stockPeAtPurchase(lots) };
  }).sort((a, b) => b.paid - a.paid);
  return `<div class="holdings-wrap"><table class="holdings pf-summary">
    <thead><tr><th>Ticker</th><th>Stock name</th><th class="num">Cost of holdings</th><th class="num">First bought</th><th class="num">P/E when you bought</th><th class="num">P/E today</th></tr></thead>
    <tbody>${rows.map(l => `<tr>
      <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
      <td class="pf-name" title="${A.esc(l.name)}">${A.esc(l.name) || '–'}</td>
      <td class="num">${money(l.paid)}</td>
      <td class="num">${l.first === '9999' ? '–' : day(l.first)}</td>
      <td class="num">${l.entry.loss ? 'Loss' : ratio(l.entry.pe)}${coveredNote(l.entry.covered)}</td>
      <td class="num">${l.pe > 0 ? ratio(l.pe) : l.eps < 0 ? 'Loss' : '–'}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function metricsReport() {
  peWanted = true;
  const brokers = reportBrokers();
  const filters = reportFilters(null);
  const indian = brokers.flatMap(({ account, c }) => (isUsd(account) ? [] : c.lines.filter(l => l.group === 'Stocks' && perfType(account, l) === 'Indian stocks').map(l => ({ ...l, account }))));
  const groups = heldByTicker(indian);
  if (!groups.length) return `${filters}<div class="empty">${icon('chart')}<p>No Indian stocks for this selection.</p></div>`;
  const merged = groups.map(list => ({ ...mergeLines(list), parts: list.map(x => x.line) }));
  const bands = orderBands('cap', new Set(merged.map(l => bandOf('cap', l)))).map(b => [b, merged.filter(l => bandOf('cap', l) === b)]);
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const scored = merged.map(l => {
    const start = l.parts.flatMap(p => p.flows ?? []).reduce((d, f) => (f.date < d ? f.date : d), today);
    const id = CAP_RETURN_INDEX[bandOf('cap', l)] ?? 'nifty500';
    const theirs = start <= yearAgo ? benchmarkXirr(l.parts, id) : null;
    return { ...l, start, id, theirs, alpha: l.xirr != null && theirs != null ? l.xirr - theirs : null };
  });
  const rated = scored.filter(l => l.alpha != null);
  const winners = rated.filter(l => l.alpha > 0).sort((a, b) => b.alpha - a.alpha);
  const yours = weightedPe(merged), asOf = indexFigures('nifty50')?.asOf;
  // A P/E this low usually comes from a one-off gain, and it can sway a whole band.
  const odd = merged.filter(l => l.pe > 0 && l.pe < 3);
  const without = weightedPe(merged.filter(l => !odd.includes(l)));
  const allLots = lotsOf(merged);
  const entry = peAtPurchase(allLots, 'nifty50');
  const yourEntry = stockPeAtPurchase(allLots);
  return `${filters}
    <div class="stats five">
      ${stat(`Your P/E${info('metrics')}`, ratio(yours), `${A.plural(merged.length, 'stock')}, weighted by value`)}
      ${stat('Your P/E when you bought', ratio(yourEntry.pe), yourEntry.pe ? 'Weighted by what you paid' : 'Press Refresh on the Overview')}
      ${stat('Nifty 50 P/E', ratio(indexFigures('nifty50')?.pe), asOf ? `NSE, ${asOf}` : 'Not loaded yet')}
      ${stat('Nifty 50 P/E when you bought', ratio(entry.pe), entry.pe ? 'Weighted by what you paid' : 'Not loaded yet')}
      ${stat('Stocks with alpha', `${winners.length} of ${rated.length}`, 'Beat their index, held a year or more')}
    </div>
    <div class="status" id="pf-status">${statusLine()}</div>
    <section class="panel"><h2>P/E by market cap${info('metrics')}</h2>
      <p class="muted small chart-note">Your P/E is total value over total earnings for that band, so bigger holdings count for more and loss-makers lower the earnings. Index figures are from NSE's closing file${asOf ? ` of ${asOf}` : ''}.</p>
      ${odd.length ? `<p class="muted small chart-note">${odd.map(l => `${A.esc(l.symbol)} (${ratio(l.pe)})`).join(', ')} ${odd.length === 1 ? 'has' : 'have'} a P/E under 3, usually from a one-off gain. Without ${odd.length === 1 ? 'it' : 'them'}, your overall P/E is ${ratio(without)}.</p>` : ''}
      ${peTable(bands, merged)}
    </section>
    <section class="panel"><h2>P/E when you bought${info('metrics')}</h2>
      <p class="muted small chart-note">For the shares you hold today. Your P/E is what you paid over those shares' earnings for the last financial year before each purchase. The index is at its P/E at the end of the month you bought, weighted by what you paid. A P/E lower today means prices fell or earnings grew faster.</p>
      ${entryTable(bands, merged)}
      <details class="pf-details"><summary>Stock by stock</summary>${entryStocks(merged)}</details>
    </section>
    <section class="panel"><h2>Volatility${info('metrics')}</h2>
      <p class="muted small chart-note">How much monthly returns swing, as a yearly figure. Lower is steadier.</p>
      ${volatilityTable(brokers, indian)}
    </section>
    <section class="panel"><h2>Stocks with alpha${info('metrics')}</h2>
      <p class="muted small chart-note">Your XIRR on each stock less what the same money made in the index for its market cap. ${A.plural(merged.length - scored.filter(l => l.start <= yearAgo).length, 'stock')} held under a year left out, as short holdings annualize wildly.</p>
      ${winners.length ? `<div class="holdings-wrap"><table class="holdings pf-summary">
        <thead><tr><th>Ticker</th><th>Stock name</th><th>Market cap</th><th class="num">Held since</th><th class="num">Your XIRR</th><th>Index</th><th class="num">Index XIRR</th><th class="num">Alpha</th></tr></thead>
        <tbody>${winners.map(l => `<tr>
          <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
          <td class="pf-name" title="${A.esc(l.name)}">${A.esc(l.name) || '–'}</td>
          <td>${A.esc(bandOf('cap', l))}</td>
          <td class="num">${day(l.start)}</td>
          <td class="num ${tone(l.xirr)}">${pct(l.xirr)}</td>
          <td>${NSE_INDICES[l.id]}</td>
          <td class="num">${pct(l.theirs)}</td>
          <td class="num ${tone(l.alpha)}">${pct(l.alpha)}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : `<p class="muted small">No stocks beat their index yet${rated.length ? '' : ', or the index history hasn\'t loaded'}.</p>`}
    </section>`;
}

/* ---------- ratings ---------- */

// Colour runs from good to bad, and every icon sits beside its words.
const levelClass = rating => {
  const place = rating.step / (rating.count - 1);
  return place === 0 ? 'best' : place <= 0.25 ? 'good' : place < 0.75 ? 'mid' : place < 1 ? 'poor' : 'worst';
};

const svgIcon = body => `<svg class="rt-icon" viewBox="0 0 34 18" aria-hidden="true">${body}</svg>`;
const GROWTH_CURVES = {
  Exponential: 'M2 16C16 16 24 12 32 2', Linear: 'M2 16L32 2', Flat: 'M2 9H32',
  'Degrowth linear': 'M2 2L32 16', 'Degrowth exponential': 'M2 2C16 2 24 6 32 16',
};

const VERDICT_MARKS = { 'Must Buy': 'M12 9L17 4L22 9M12 14L17 9L22 14', Buy: 'M12 11.5L17 6.5L22 11.5', Hold: 'M12 7H22M12 11H22', Sell: 'M12 6.5L17 11.5L22 6.5', 'Must Sell': 'M12 4L17 9L22 4M12 9L17 14L22 9' };

const RATING_ICONS = {
  // A badge with arrows: two for the strongest calls, and bars to hold.
  verdict: r => svgIcon(`<circle class="rt-fill" cx="17" cy="9" r="8.5"/><path class="rt-mark" d="${VERDICT_MARKS[r.label]}"/>`),
  // A rail from low to high, with a marker where the price sits.
  momentum: r => {
    const at = 3 + (r.rank - 1) * 7;
    return svgIcon(`<line class="rt-rail" x1="3" x2="31" y1="9" y2="9"/>${[3, 10, 17, 24, 31].map(x => `<line class="rt-rail" x1="${x}" x2="${x}" y1="6" y2="12"/>`).join('')}<circle class="rt-fill" cx="${at}" cy="9" r="4.5"/>`);
  },
  // The shape of the growth itself.
  growth: r => {
    const path = GROWTH_CURVES[r.label];
    const end = path.split(/[ LHCM]/).filter(Boolean).slice(-2).map(Number);
    return svgIcon(`<path class="rt-line" d="${path}"/><circle class="rt-fill" cx="32" cy="${r.label === 'Flat' ? 9 : end[1]}" r="2"/>`);
  },
  // Three blocks, cheap to dear, with the matching one lit.
  valuation: r => svgIcon([0, 1, 2].map(i => `<rect class="${i === r.step ? 'rt-fill' : 'rt-off'}" x="${1 + i * 11}" y="5" width="10" height="8" rx="2"/>`).join('')),
  // Signal bars, or a flame when cash is going out.
  profitability: r => (r.label === 'Burning cash'
    ? svgIcon('<path class="rt-fill" d="M17 1C18 6 24 8 24 12.5A7 5 0 0 1 10 12.5C10 9.5 12 8.5 13 6C14 7.5 15 8 16 8C17 6 17 3.5 17 1Z"/>')
    : svgIcon([0, 1, 2, 3].map(i => `<rect class="${i < 4 - r.step ? 'rt-fill' : 'rt-off'}" x="${3 + i * 7}" y="${13 - i * 4}" width="5" height="${4 + i * 4}" rx="1"/>`).join(''))),
};

const ratingChip = (scale, r) => (r
  ? `<span class="rt rt-${levelClass(r)}" title="${A.esc(RATING_SCALES[scale].rule)}">${RATING_ICONS[scale](r)}<span class="rt-text"><b>${A.esc(r.label)}</b><small>${A.esc(r.note)}</small></span></span>`
  : '<span class="muted small">Not rated</span>');

const RATE_COLUMNS = [
  ['symbol', 'Ticker'], ['verdict', 'Verdict'], ['marketCap', 'Market cap'], ['perf1w', '1W'], ['perf1m', '1M'], ['perf3m', '3M'], ['perf6m', '6M'], ['perf1y', '1Y'], ['perf5y', '5Y'],
  ...Object.entries(RATING_SCALES).filter(([k]) => k !== 'verdict').map(([k, s]) => [k, s.label]),
];
const RETURN_KEYS = ['perf1w', 'perf1m', 'perf3m', 'perf6m', 'perf1y', 'perf5y'];
const rateSort = { key: 'verdict', dir: -1 };
const rateFilter = {};
const NOT_RATED = 'Not rated';
const returnsHidden = () => A.ls.get('pfRateHideReturns', false);
const ratingName = (l, scale) => l[scale]?.label ?? NOT_RATED;
// The stocks table is filtered by Nifty index and sector, and grouped by market cap or sector.
const RATE_GROUPS = { none: 'None', cap: 'Market cap', sector: 'Sector' };
const rateGroup = () => (RATE_GROUPS[A.ls.get('pfRateGroup', 'none')] ? A.ls.get('pfRateGroup', 'none') : 'none');
function rateTree(rows, withIndex = false) {
  syncMembers();
  const by = (key, list) => orderBands(key, new Set(list.map(l => bandOf(key, l)))).map(name => ({ name, rows: list.filter(l => bandOf(key, l) === name) }));
  const second = list => (rateGroup() === 'none' ? [] : by(rateGroup(), list));
  return withIndex ? by('index', rows).map(n => ({ ...n, kids: second(n.rows) })) : second(rows);
}

// A page's sections as tabs, one shown at a time; the choice is kept under `key`.
function sectionTabs(key, sections) {
  const saved = A.ls.get(key, sections[0].id);
  const pick = sections.some(s => s.id === saved) ? saved : sections[0].id;
  return `<div class="seg pf-assets pf-tabs pf-section-tabs" role="tablist" aria-label="Sections">${sections.map(s => `<button role="tab" data-section-tab="${A.esc(s.id)}" data-key="${key}" aria-pressed="${s.id === pick}" aria-selected="${s.id === pick}"><span>${A.esc(s.label)}</span>${s.count != null ? ` <span class="muted small">${s.count}</span>` : ''}</button>`).join('')}</div>
    ${sections.find(s => s.id === pick).html}`;
}

// The index choices for a list: the Nifty indexes its stocks are in, then F&O stocks,
// which cut across them.
const indexChoices = list => [...orderBands('index', new Set(list.map(l => bandOf('index', l)))), ...(list.some(l => isFno(l.symbol)) ? [FNO_NAME] : [])];
const inIndexChoice = (l, name) => (name === FNO_NAME ? isFno(l.symbol) : bandOf('index', l) === name);

// With the Index level on, a tab for each Nifty index over a table, and one for
// all of them; the choice is kept under `key`. Returns the tabs and the rows to show.
function indexTabs(key, rows) {
  syncMembers();
  const names = indexChoices(rows);
  const saved = A.ls.get(key, 'all');
  const pick = names.includes(saved) ? saved : 'all';
  const inIndex = name => rows.filter(l => inIndexChoice(l, name));
  const tab = (id, label, n) => `<button role="tab" data-index-tab="${A.esc(id)}" data-key="${key}" aria-pressed="${id === pick}" aria-selected="${id === pick}"><span>${A.esc(label)}</span> <span class="muted small">${n}</span></button>`;
  return {
    all: pick === 'all',
    rows: pick === 'all' ? rows : inIndex(pick),
    html: `<div class="seg pf-assets pf-tabs pf-index-tabs" role="tablist" aria-label="Nifty index">${tab('all', 'All', rows.length)}${names.map(n => tab(n, n, inIndex(n).length)).join('')}</div>`,
  };
}

// One dropdown a rating, with how many stocks each choice has among your stocks.
function ratingFilters(list) {
  return `<div class="pf-sort pf-filters rt-filters">
    ${Object.entries(RATING_SCALES).map(([k, s]) => {
      const choices = [...s.levels, NOT_RATED].map(level => [level, list.filter(l => ratingName(l, k) === level).length]).filter(([level, n]) => n || level === rateFilter[k]);
      return `<label><span>${s.label}</span><select class="select" data-rate-filter="${k}"><option value="">All</option>${choices.map(([level, n]) => `<option value="${level}"${level === rateFilter[k] ? ' selected' : ''}>${level} (${n})</option>`).join('')}</select></label>`;
    }).join('')}
    ${Object.values(rateFilter).some(Boolean) ? '<button class="btn sm" id="r-rate-clear">Clear filters</button>' : ''}
  </div>`;
}

function ratingLegend(scale, list) {
  const { label, levels, rule } = RATING_SCALES[scale];
  return `<div class="rt-scale"><h3>${label}</h3>
    ${levels.map((level, step) => {
      const r = { label: level, note: '', rank: levels.length - step, step, count: levels.length };
      return `<div class="rt-key rt-${levelClass(r)}">${RATING_ICONS[scale](r)}<span>${level}</span><b>${list.filter(l => l[scale]?.label === level).length}</b></div>`;
    }).join('')}
    <p class="muted small">${A.esc(rule)}</p>
  </div>`;
}

// The table's rows under group headings, each with its count. Fundamental
// analysis is about the tickers, so it shows nothing of what you hold.
function rateBody(rows, cols, row, withIndex) {
  const tree = rateTree(rows, withIndex);
  if (!tree.length) return rows.map(row).join('');
  const node = (n, depth) => {
    const head = `<tr class="rt-group rt-depth-${depth}"><th colspan="${cols}">${A.esc(n.name)} <span class="muted">· ${n.rows.length}</span></th></tr>`;
    return head + (n.kids?.length ? n.kids.map(k => node(k, depth + 1)).join('') : n.rows.map(row).join(''));
  };
  return tree.map(n => node(n, 0)).join('');
}

// Fundamental analysis covers every Indian stock you hold, at any broker, one
// line a ticker; it has no broker choice, as it's about the companies.
function fundamentalStocks() {
  return heldByTicker(accounts().map(a => ({ account: a, c: computed(a) })).flatMap(({ account, c }) => (isUsd(account) ? [] : c.lines.filter(l => l.group === 'Stocks' && perfType(account, l) === 'Indian stocks').map(l => ({ ...l, account }))))).map(mergeLines);
}

function ratingReport() {
  const filters = `<div class="pf-sort pf-filters"><span class="pf-checks"><label class="switch pf-detail"><input type="checkbox" id="r-hide-returns"${returnsHidden() ? ' checked' : ''}><span>Hide returns</span></label></span></div>`;
  const sectors = A.S.market.find(m => m.symbol === SECTOR_PE_KEY)?.f ?? {};
  const list = fundamentalStocks().map(l => {
    const ratings = { momentum: momentumRating(l), growth: growthRating(l), valuation: valuationRating(l, sectors[l.sector]), profitability: profitabilityRating(l) };
    return { ...l, ...ratings, verdict: verdictRating(ratings) };
  });
  if (!list.length) return `${filters}<div class="empty">${icon('chart')}<p>No Indian stocks held.</p></div>`;
  const sortValue = (l, key) => (RATING_SCALES[key] ? l[key]?.rank ?? -1 : l[key] ?? -Infinity);
  const hide = returnsHidden();
  if (hide && RETURN_KEYS.includes(rateSort.key)) Object.assign(rateSort, { key: 'verdict', dir: -1 });
  const shownColumns = RATE_COLUMNS.filter(([key]) => !hide || !RETURN_KEYS.includes(key));
  const matching = list.filter(l => Object.entries(rateFilter).every(([k, want]) => !want || ratingName(l, k) === want));
  const rows = [...matching].sort((a, b) => (rateSort.key === 'symbol' ? a.symbol.localeCompare(b.symbol) : sortValue(a, rateSort.key) - sortValue(b, rateSort.key)) * rateSort.dir);
  const head = ([key, label]) => {
    const on = rateSort.key === key;
    return `<th${key === 'symbol' || RATING_SCALES[key] ? '' : ' class="num"'} aria-sort="${on ? (rateSort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><span class="pf-th"><button data-sort="${key}" data-rate="${key}">${label}${on ? (rateSort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></span></th>`;
  };
  const stale = !list.some(l => l.allHigh != null) || !Object.keys(sectors).length;
  // Index and sector, each All by default; the choices list every stock you hold,
  // with how many match the rating filters.
  syncMembers();
  const NONE = 'Unclassified';
  const sectorOf = l => l.sector || NONE;
  const indexes = indexChoices(list);
  const index = indexes.includes(A.ls.get('pfRateIndexPick', 'all')) ? A.ls.get('pfRateIndexPick', 'all') : 'all';
  const inIndex = l => index === 'all' || inIndexChoice(l, index);
  const sectorNames = [...new Set(list.filter(inIndex).map(sectorOf))].sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b));
  const sector = sectorNames.includes(A.ls.get('pfRateSector', 'all')) ? A.ls.get('pfRateSector', 'all') : 'all';
  const shown = rows.filter(l => inIndex(l) && (sector === 'all' || sectorOf(l) === sector));
  const pickList = (id, label, value, names, count) => `<label for="${id}">${label}</label>
        <select class="select" id="${id}"><option value="all">All (${count(() => true)})</option>${names.map(n => `<option value="${A.esc(n)}"${n === value ? ' selected' : ''}>${A.esc(n)} (${count(n)})</option>`).join('')}</select>`;
  const indexPick = pickList('r-rate-index', 'Index', index, indexes, n => rows.filter(typeof n === 'function' ? n : l => inIndexChoice(l, n)).length);
  const sectorPick = pickList('r-rate-sector', 'Sector', sector, sectorNames, n => rows.filter(l => inIndex(l) && (typeof n === 'function' || sectorOf(l) === n)).length);
  return `${filters}
    <div class="period"><div class="status" id="pf-status">${statusLine()}</div><button class="btn sm" data-act="pf-refresh">${icon('restore')}<span>Refresh</span></button></div>
    ${stale ? `<p class="muted small chart-note">Press Refresh to load the figures behind these ratings.</p>` : ''}
    ${sectionTabs('pfRateTab', [{ id: 'stocks', label: 'Your stocks', count: shown.length, html: `<section class="panel"><h2>Your Indian stocks (${shown.length === list.length ? list.length : `${shown.length} of ${list.length}`})</h2>
      ${ratingFilters(list)}
      <div class="pf-sort rt-group-row">${indexPick}</div>
      <div class="pf-sort rt-group-row">${sectorPick}</div>
      <div class="pf-sort rt-group-row">
        <label for="r-rate-group">Group by</label>
        <select class="select" id="r-rate-group">${Object.entries(RATE_GROUPS).map(([k, label]) => `<option value="${k}"${k === rateGroup() ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </div>
      <p class="muted small chart-note">Returns are each stock's own price change. Verdicts and ratings are a fixed formula on public figures. They aren't investment advice, and they don't know your goals, tax or what you paid. Hover over a rating for its rule.</p>
      ${shown.length ? '' : '<p class="muted small">No stocks match these filters.</p>'}
      <div class="holdings-wrap"${shown.length ? '' : ' hidden'}><table class="holdings rt-table">
        <thead><tr>${shownColumns.map(head).join('')}</tr></thead>
        <tbody>${rateBody(shown, shownColumns.length, l => `<tr>
          <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}" title="${A.esc(l.name)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
          <td>${ratingChip('verdict', l.verdict)}</td>
          <td class="num">${l.marketCap == null ? '–' : crores(l.marketCap)}</td>
          ${hide ? '' : RETURN_KEYS.map(k => `<td class="num ${tone(l[k])}">${pct(l[k])}</td>`).join('')}
          ${Object.keys(RATING_SCALES).filter(k => k !== 'verdict').map(k => `<td>${ratingChip(k, l[k])}</td>`).join('')}
        </tr>`)}</tbody>
      </table></div>
    </section>` },
    { id: 'meaning', label: 'What the ratings mean', html: `<section class="panel"><h2>What the ratings mean${info('ratings')}</h2>
      <div class="rt-scales">${Object.keys(RATING_SCALES).map(k => ratingLegend(k, list)).join('')}</div>
    </section>` }])}`;
}

/* ---------- life cycle ---------- */

// The life-cycle settings a person has changed, over the defaults.
const lcSettings = () => settingsWith(A.ls.get('pfLifecycle', {}));
const lcSave = s => A.ls.set('pfLifecycle', s);
let lcStage = null;
const lcIndex = () => A.ls.get('pfLcIndex', true);
const lcTone = s => (s == null ? '' : s >= 65 ? 'lc-good' : s >= 50 ? 'lc-fair' : 'lc-weak');
const lcBadge = (key, why = '') => `<span class="lc-badge lc-s-${key}"${why ? ` title="${A.esc(why)}"` : ''}>${icon(STAGES[key].icon)}<span>${STAGES[key].label}</span></span>`;
const lcRanges = () => RANGES;
const lcFigure = (k, v) => (v == null ? '–' : ['pe', 'pb', 'ps', 'evEbitda', 'debtEquity', 'currentRatio'].includes(k) ? ratio(v) : k === 'fcf' ? crores(v) : k === 'piotroski' ? String(v) : plainPct(v));

// The multiple that fits a company: its industry's, or by stage for the rest.
function lcMultiple(l, s) {
  const lens = SECTOR_LENSES[s.lens];
  const key = ['bank', 'insurance', 'lender', 'realEstate'].includes(s.lens) ? 'pb'
    : ['cyclical', 'utility', 'infrastructure'].includes(s.lens) ? 'evEbitda'
      : s.lens === 'capitalMarkets' ? 'pe'
        : ['startup', 'young'].includes(s.stage) || (s.stage === 'high' && !(l.pe > 0)) ? 'ps'
          : s.stage === 'decline' ? 'pb' : 'pe';
  return { key, label: METRIC_LABELS[key], value: l[key], level: levelIn(lens.ranges?.[key] ?? RANGES[key], l[key]) };
}

const lcFactorTitle = f => (f.figures.length
  ? f.figures.map(x => `${METRIC_LABELS[x.key] ?? x.key} ${lcFigure(x.key, x.value)} ${FX_LEVELS[x.level].toLowerCase()}`).join(' · ')
  : f.keys.length ? 'No figures yet' : 'Nothing counts here at this stage');

function lifecycleReport() {
  const filters = '';
  const settings = lcSettings();
  const all = fundamentalStocks().map(l => ({ ...l, lc: lifecycleScore(l, settings, lcRanges()) }));
  if (!all.length) return `${filters}<div class="empty">${icon('chart')}<p>No Indian stocks held.</p></div>`;
  const staged = all.filter(l => l.lc);
  const rows = staged.filter(l => !lcStage || l.lc.stage === lcStage);
  const unplaced = all.length - staged.length;
  const W = settings.weights;
  const cols = 6 + FACTOR_KEYS.length;
  const row = l => {
    const m = lcMultiple(l, l.lc);
    return `<tr>
      <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}" title="${A.esc(`${l.name ?? l.symbol}. ${l.lc.why}`)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
      <td class="lc-lens" title="${A.esc(SECTOR_LENSES[l.lc.lens].lens)}">${A.esc(SECTOR_LENSES[l.lc.lens].label)}</td>
      <td class="num ${tone(l.lc.growth)}">${pct(l.lc.growth)}</td>
      <td class="num">${plainPct(l.operatingMargin ?? l.netMargin)}</td>
      <td class="num"><span class="lc-mult${m.level ? ` fx-${m.level}` : ''}">${m.label} ${lcFigure(m.key, m.value)}</span></td>
      ${l.lc.factors.map(f => `<td class="num lc-f ${f.weight ? lcTone(f.score) : 'lc-off'}" title="${A.esc(`${FACTORS[f.key].label}, weight ${f.weight}: ${lcFactorTitle(f)}`)}">${f.score ?? '–'}</td>`).join('')}
      <td class="num"><span class="lc-score ${lcTone(l.lc.score)}">${l.lc.score ?? '–'}<small>${l.lc.label ?? ''}</small></span></td>
    </tr>`;
  };
  // Stages, under the Nifty index on a switch, each with its count.
  const stages = (list, depth) => STAGE_KEYS.map(k => {
    const here = list.filter(l => l.lc.stage === k).sort((a, b) => (b.lc.score ?? -1) - (a.lc.score ?? -1));
    if (!here.length) return '';
    return `<tr class="rt-group rt-depth-${depth}"><th colspan="${cols}">${lcBadge(k)} <span class="muted">· ${here.length}</span></th></tr>${here.map(row).join('')}`;
  }).join('');
  // With the Index level on, a tab an index; the All tab groups by index, then stage.
  const tabs = lcIndex() && rows.length ? indexTabs('pfLcIndexTab', rows) : null;
  const body = tabs?.all
    ? orderBands('index', new Set(rows.map(l => bandOf('index', l)))).map(name => {
      const here = rows.filter(l => bandOf('index', l) === name);
      return `<tr class="rt-group rt-depth-0"><th colspan="${cols}">${A.esc(name)} <span class="muted">· ${here.length}</span></th></tr>${stages(here, 1)}`;
    }).join('')
    : stages(tabs ? tabs.rows : rows, 0);
  const t = settings.thresholds;
  const num = (id, v, step = 1) => `<input class="input lc-num" type="number" step="${step}" data-lc-threshold="${id}" value="${v}">`;
  const held = Object.fromEntries(LENS_KEYS.map(k => [k, all.filter(l => lensOf(l) === k)]));
  const lensMetrics = Object.keys(METRIC_LABELS).filter(m => !['perf1y', 'vsSma200'].includes(m));
  return `${filters}
    <div class="period"><div class="status" id="pf-status">${statusLine()}</div><button class="btn sm" data-act="pf-refresh">${icon('restore')}<span>Refresh</span></button></div>
    ${sectionTabs('pfLcTab', [{ id: 'stages', label: 'Stages', html: `<section class="panel"><h2>Where your stocks are in their life cycle</h2>
      <p class="muted small chart-note">After Aswath Damodaran's corporate life cycle. Each stock is placed by its own operating figures (revenue growth smoothed over the years and its operating margin), not by its sector's label, then scored on the figures that matter at that stage and in its industry. Press a stage to show only its stocks.</p>
      <ol class="lc-stages">${STAGE_KEYS.map((k, i) => {
        const list = staged.filter(l => l.lc.stage === k);
        return `<li><button class="lc-stage lc-s-${k}" data-lc-stage="${k}" aria-pressed="${lcStage === k}">
          <span class="lc-top"><span class="lc-step">${i + 1}</span>${icon(STAGES[k].icon)}<b>${STAGES[k].label}</b></span>
          <span class="lc-count"><b>${list.length}</b> ${list.length === 1 ? 'stock' : 'stocks'}</span>
          <small>${A.esc(STAGES[k].about)}</small>
          <small class="lc-drives"><b>Drives value:</b> ${A.esc(STAGES[k].drives)}</small>
          <small class="lc-drives"><b>Priced on:</b> ${A.esc(STAGES[k].lens)}</small>
        </button></li>`;
      }).join('')}</ol>
      ${unplaced ? `<p class="muted small">${A.plural(unplaced, 'stock')} not placed: funds and trusts, or no figures yet. Press Refresh to load them.</p>` : ''}
    </section>` },
    { id: 'stocks', label: 'Stocks by stage', count: rows.length, html: `<section class="panel"><h2>${lcStage ? `${STAGES[lcStage].label} stocks` : 'Stocks by stage'} (${rows.length})${lcStage ? ' <button class="btn sm" data-lc-stage="">Show all</button>' : ''}</h2>
      <div class="pf-sort rt-group-row"><button class="btn sm pf-index-level" id="lc-index" aria-pressed="${lcIndex()}" title="Group by Nifty index first, then by stage">${icon(lcIndex() ? 'check' : 'list')}<span>Index level</span></button></div>
      <p class="muted small chart-note">Factor scores run 0 to 100: each figure counts good 1, fair 0 or weak −1 against its range (or its industry's), averaged, then the factors are weighted by the stage. Hover a score for the figures behind it; greyed factors carry no weight at that stage. A fixed formula on public figures, not advice.</p>
      ${tabs?.html ?? ''}
      <div class="holdings-wrap"><table class="holdings rt-table lc-table">
        <thead><tr><th>Ticker</th><th>Read as</th><th class="num">Revenue growth</th><th class="num">Margin</th><th class="num">Fitting multiple</th>${FACTOR_KEYS.map(f => `<th class="num">${FACTORS[f].label}</th>`).join('')}<th class="num">Stage score</th></tr></thead>
        <tbody>${body || `<tr><td colspan="${cols}" class="muted">No stocks at this stage.</td></tr>`}</tbody>
      </table></div>
    </section>` },
    { id: 'weights', label: 'Weights by stage', html: `<section class="panel"><h2>Weights by stage</h2>
      <p class="muted small chart-note">How much each factor counts at each stage. A column is scaled to its own total, so it needn't add to 100. Hover a weight for the figures it covers at that stage.</p>
      <div class="holdings-wrap"><table class="holdings lc-weights">
        <thead><tr><th>Factor</th>${STAGE_KEYS.map(k => `<th class="num">${lcBadge(k)}</th>`).join('')}</tr></thead>
        <tbody>${FACTOR_KEYS.map(f => `<tr><th scope="row">${FACTORS[f].label}</th>${STAGE_KEYS.map(k => {
          const covers = Object.entries(FACTORS[f].metrics).filter(([, at]) => at.includes(k)).map(([m]) => METRIC_LABELS[m]).join(', ') || 'Only what an industry adds';
          return `<td class="num"><input class="input lc-num" type="number" min="0" max="100" step="5" data-lc-weight="${k}.${f}" value="${W[k][f] ?? 0}" title="${A.esc(covers)}" aria-label="${FACTORS[f].label} weight, ${STAGES[k].label}"></td>`;
        }).join('')}</tr>`).join('')}
        <tr class="lc-total"><th scope="row">Total</th>${STAGE_KEYS.map(k => `<td class="num">${FACTOR_KEYS.reduce((n, f) => n + (W[k][f] ?? 0), 0)}</td>`).join('')}</tr></tbody>
      </table></div>
      <button class="btn sm" data-lc-reset="weights">${icon('restore')}<span>Reset weights</span></button>
    </section>` },
    { id: 'rules', label: 'Stage rules', html: `<section class="panel"><h2>Stage rules</h2>
      <p class="muted small chart-note">Checked in this order. Revenue growth is this year's averaged with the several-year rate; margin is the operating margin, or net where that's missing. Banks, insurers and lenders are placed on growth alone, as their margins don't compare.</p>
      <ol class="lc-rules">
        <li>${lcBadge('startup')} operating margin at or below ${num('startupMargin', t.startupMargin)}% while not shrinking.</li>
        <li>${lcBadge('young')} loss-making and revenue growing at least the mature-growth rate; loss-making and growing slower is ${STAGES.decline.label}.</li>
        <li>${lcBadge('decline')} revenue growth below ${num('decline', t.decline)}%, and the several-year rate below that plus 2.</li>
        <li>${lcBadge('high')} revenue growth of ${num('high', t.high)}% or more.</li>
        <li>${lcBadge('matureGrowth')} revenue growth of ${num('matureGrowth', t.matureGrowth)}% or more.</li>
        <li>${lcBadge('matureStable')} everything else that's profitable.</li>
      </ol>
      <button class="btn sm" data-lc-reset="thresholds">${icon('restore')}<span>Reset rules</span></button>
    </section>` },
    { id: 'lenses', label: 'Industry lenses', html: `<section class="panel"><h2>Industry lenses</h2>
      <p class="muted small chart-note">Different businesses are priced on different figures: an insurer isn't valued on P/E, nor a bank on EV/EBITDA. Each lens adds the figures that fit at every stage, and skips the ones that mislead. Press a figure to skip it or count it again.</p>
      <div class="lc-lenses">${LENS_KEYS.filter(k => held[k].length || k !== 'fund').map(k => {
        const lens = SECTOR_LENSES[k];
        const skip = new Set(settings.skips[k]);
        const names = [...new Set(held[k].map(l => l.industry))].filter(Boolean);
        return `<article class="lc-lens-card">
          <h3>${A.esc(lens.label)} <span class="muted small">· ${A.plural(held[k].length, 'stock')}</span></h3>
          <p class="lc-lens-line"><b>Priced on:</b> ${A.esc(lens.lens)}</p>
          <p class="muted small">${A.esc(lens.why)}</p>
          ${names.length ? `<p class="muted small"><b>Your industries:</b> ${names.map(A.esc).join(', ')}</p>` : ''}
          ${lens.skipAll ? '' : `<div class="lc-chips">${lens.adds?.length ? lens.adds.map(m => `<span class="lc-chip lc-add" title="Counted at every stage">+ ${METRIC_LABELS[m]}</span>`).join('') : ''}
            ${lensMetrics.map(m => `<button class="lc-chip${skip.has(m) ? ' lc-skip' : ''}" data-lc-skip="${k}.${m}" aria-pressed="${skip.has(m)}" title="${skip.has(m) ? 'Skipped for this lens; press to count it' : 'Counted; press to skip it'}">${METRIC_LABELS[m]}</button>`).join('')}</div>`}
        </article>`;
      }).join('')}</div>
      <button class="btn sm" data-lc-reset="skips">${icon('restore')}<span>Reset lenses</span></button>
    </section>` }])}`;
}

/* ---------- life cycle ranks ---------- */

// Your stocks ranked by stage score within their industry, a tab a sector.
function lcRankReport() {
  const filters = '';
  const settings = lcSettings();
  const all = fundamentalStocks().map(l => ({ ...l, lc: lifecycleScore(l, settings, lcRanges()) })).filter(l => l.lc);
  if (!all.length) return `${filters}<div class="empty">${icon('chart')}<p>No Indian stocks with a life cycle stage yet.</p></div>`;
  const NONE = 'Unclassified';
  const sectorOf = l => l.sector || NONE;
  const industryOf = l => l.industry || NONE;
  const avg = list => {
    const s = list.map(l => l.lc.score).filter(v => v != null);
    return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null;
  };
  // Highest score first; equal scores share a rank, the next one skipping: 1, 1, 3.
  const ranked = list => {
    const sorted = [...list].sort((a, b) => (b.lc.score ?? -1) - (a.lc.score ?? -1));
    return sorted.map(l => ({ l, rank: l.lc.score == null ? null : sorted.filter(x => (x.lc.score ?? -1) > l.lc.score).length + 1 }));
  };
  const cols = 4 + FACTOR_KEYS.length;
  const row = ({ l, rank }) => `<tr>
      <td class="num lc-rank">${rank ? `#${rank}` : '–'}</td>
      <th scope="row"><a href="${accountPath(l.holders[0].id)}/h/${encodeURIComponent(l.symbol)}" title="${A.esc(`${l.name ?? l.symbol}. ${l.lc.why}`)}">${A.esc(l.symbol)}</a>${stockChips(l.holders[0], l.symbol)}</th>
      <td>${lcBadge(l.lc.stage, l.lc.why)}</td>
      ${l.lc.factors.map(f => `<td class="num lc-f ${f.weight ? lcTone(f.score) : 'lc-off'}" title="${A.esc(`${FACTORS[f.key].label}, weight ${f.weight}: ${lcFactorTitle(f)}`)}">${f.score ?? '–'}</td>`).join('')}
      <td class="num"><span class="lc-score ${lcTone(l.lc.score)}">${l.lc.score ?? '–'}<small>${l.lc.label ?? ''}</small></span></td>
    </tr>`;
  // An index to rank within, All by default, then a sector.
  syncMembers();
  const indexes = indexChoices(all);
  const savedIndex = A.ls.get('pfLcRankIndex', 'all');
  const index = indexes.includes(savedIndex) ? savedIndex : 'all';
  const pool = index === 'all' ? all : all.filter(l => inIndexChoice(l, index));
  const sectors = [...new Set(pool.map(sectorOf))].sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b));
  const sections = sectors.map(sector => {
    const here = pool.filter(l => sectorOf(l) === sector);
    // Industries with the best average score first.
    const industries = [...new Set(here.map(industryOf))].map(name => ({ name, list: here.filter(l => industryOf(l) === name) }))
      .sort((a, b) => (avg(b.list) ?? -1) - (avg(a.list) ?? -1) || a.name.localeCompare(b.name));
    return {
      id: sector, label: sector, count: here.length,
      html: `<section class="panel"><h2>${A.esc(sector)} <span class="muted">· ${A.plural(here.length, 'stock')} · average ${avg(here) ?? '–'}</span></h2>
        <div class="holdings-wrap"><table class="holdings rt-table lc-table lc-ranks">
          <thead><tr><th class="num">Rank</th><th>Ticker</th><th>Stage</th>${FACTOR_KEYS.map(f => `<th class="num">${FACTORS[f].label}</th>`).join('')}<th class="num">Stage score</th></tr></thead>
          <tbody>${industries.map(g => `<tr class="rt-group rt-depth-0"><th colspan="${cols}">${A.esc(g.name)} <span class="muted">· ${g.list.length} · average ${avg(g.list) ?? '–'}</span></th></tr>${ranked(g.list).map(row).join('')}`).join('')}</tbody>
        </table></div></section>`,
    };
  });
  return `${filters}
    <div class="period"><div class="status" id="pf-status">${statusLine()}</div><button class="btn sm" data-act="pf-refresh">${icon('restore')}<span>Refresh</span></button></div>
    <p class="muted small chart-note">Each stock is ranked against the others you hold in its industry, within the index you pick, by its life cycle stage score, which weighs its figures by its stage and its industry's lens; set the weights on the Life cycle tab. Industries are in order of their average score. Stocks in different stages are scored on different figures, so a rank says how well each does at what matters for it. Not advice.</p>
    ${(() => {
      // Too many sectors for tabs: one dropdown, kept between visits.
      const saved = A.ls.get('pfLcRankSector', sections[0].id);
      const pick = sections.find(s => s.id === saved) ?? sections[0];
      return `<div class="pf-sort rt-group-row"><label for="lc-rank-index">Index</label>
        <select class="select" id="lc-rank-index"><option value="all">All (${all.length})</option>${indexes.map(n => `<option value="${A.esc(n)}"${n === index ? ' selected' : ''}>${A.esc(n)} (${all.filter(l => inIndexChoice(l, n)).length})</option>`).join('')}</select></div>
        <div class="pf-sort rt-group-row"><label for="lc-rank-sector">Sector</label>
        <select class="select" id="lc-rank-sector">${sections.map(s => `<option value="${A.esc(s.id)}"${s === pick ? ' selected' : ''}>${A.esc(s.label)} (${s.count})</option>`).join('')}</select></div>
        ${pick.html}`;
    })()}`;
}

// The life-cycle panel on a stock's Fundamentals tab.
function lifecyclePanel(line) {
  const s = lifecycleScore(line, lcSettings(), lcRanges());
  if (!s) return '';
  const lens = SECTOR_LENSES[s.lens];
  const m = lcMultiple(line, s);
  const skipped = lcSettings().skips[s.lens] ?? [];
  return `<section class="panel lc-panel"><h2>Life cycle</h2>
    <div class="lc-head">
      ${lcBadge(s.stage)}
      <span class="lc-score ${lcTone(s.score)}">${s.score ?? '–'}<small>${s.label ?? 'Not scored'}</small></span>
      <span class="lc-mult${m.level ? ` fx-${m.level}` : ''}">${m.label} ${lcFigure(m.key, m.value)}</span>
    </div>
    <p class="muted small">${A.esc(s.why)} ${A.esc(STAGES[s.stage].about)}</p>
    <p class="lc-read"><b>Read as ${A.esc(lens.label.toLowerCase())}.</b> Priced on: ${A.esc(lens.lens)}. ${A.esc(lens.why)}</p>
    <div class="lc-factors">${s.factors.filter(f => f.weight || f.figures.length).map(f => `<div class="lc-factor ${f.weight ? lcTone(f.score) : 'lc-off'}">
      <div class="lc-factor-head"><b>${FACTORS[f.key].label}</b><span class="muted small">weight ${f.weight}</span><span class="lc-factor-score">${f.score ?? '–'}</span></div>
      <div class="lc-bar"><span style="width:${f.score ?? 0}%"></span></div>
      <div class="lc-figs">${f.keys.length ? f.keys.map(k => {
        const x = f.figures.find(y => y.key === k);
        return `<span class="lc-fig${x ? ` fx-${x.level}` : ' lc-none'}">${METRIC_LABELS[k] ?? k} <b>${lcFigure(k, line[k])}</b></span>`;
      }).join('') : '<span class="muted small">Nothing counts here at this stage</span>'}</div>
    </div>`).join('')}</div>
    ${skipped.length ? `<p class="muted small">Not used for ${A.esc(lens.label.toLowerCase())}: ${skipped.map(k => METRIC_LABELS[k] ?? k).join(', ')}.</p>` : ''}
    <p class="muted small"><a href="${HOME}/fundamental/lifecycle">Change the weights and rules</a></p>
  </section>`;
}

/* ---------- fundamentals against reference ranges ---------- */

// Rough ranges for a listed Indian company, to read a figure at a glance: good in
// green, fair in amber, weak in red. 'high' means higher is better and 'low' lower;
// a band is good between its ends. They're rules of thumb, not advice: banks run
// high debt and low margins, and young companies trade at high multiples.
const RANGES = {
  divYield: { dir: 'high', good: 2, fair: 0.5, unit: '%' },
  payout: { band: [20, 60], fair: [10, 85], unit: '%', why: 'A payout between these leaves room to grow and to keep paying.' },
  pe: { dir: 'low', good: 20, fair: 40, positive: true },
  pb: { dir: 'low', good: 3, fair: 6, positive: true },
  ps: { dir: 'low', good: 3, fair: 8, positive: true },
  evEbitda: { dir: 'low', good: 12, fair: 20, positive: true },
  roe: { dir: 'high', good: 15, fair: 8, unit: '%' },
  roce: { dir: 'high', good: 15, fair: 10, unit: '%' },
  roic: { dir: 'high', good: 12, fair: 8, unit: '%' },
  roa: { dir: 'high', good: 8, fair: 3, unit: '%' },
  grossMargin: { dir: 'high', good: 40, fair: 20, unit: '%' },
  operatingMargin: { dir: 'high', good: 15, fair: 8, unit: '%' },
  netMargin: { dir: 'high', good: 10, fair: 5, unit: '%' },
  debtEquity: { dir: 'low', good: 0.5, fair: 1, why: 'Banks and lenders run far higher, so judge them apart.' },
  currentRatio: { dir: 'high', good: 1.5, fair: 1 },
  fcf: { dir: 'high', good: 0, fair: 0, sign: true },
  piotroski: { dir: 'high', good: 7, fair: 4 },
  beta: { dir: 'low', good: 1, fair: 1.5, why: 'Below 1 moves less than the market; above 1.5 swings hard.' },
  revenueGrowth: { dir: 'high', good: 15, fair: 5, unit: '%' },
  epsGrowth: { dir: 'high', good: 15, fair: 5, unit: '%' },
  profitGrowth: { dir: 'high', good: 15, fair: 5, unit: '%' },
  pos52: { dir: 'high', good: 70, fair: 30, unit: '%', why: 'Where the price sits in its 52-week range, 0 at the low and 100 at the high.' },
  fromHigh: { dir: 'high', good: -10, fair: -25, unit: '%' },
  perf1m: { dir: 'high', good: 0, fair: -5, unit: '%' },
  perf3m: { dir: 'high', good: 0, fair: -10, unit: '%' },
  perf6m: { dir: 'high', good: 0, fair: -15, unit: '%' },
  perf1y: { dir: 'high', good: 0, fair: -20, unit: '%' },
  rsi: { band: [40, 60], fair: [30, 70], why: 'Above 70 is often overbought, below 30 oversold.' },
  vsSma200: { dir: 'high', good: 0, fair: -10, unit: '%' },
};
const FX_LEVELS = { good: 'Good', fair: 'Fair', weak: 'Weak' };

function rangeLevel(key, v) {
  const r = RANGES[key];
  if (!r || v == null || Number.isNaN(v)) return null;
  if (r.band) return v >= r.band[0] && v <= r.band[1] ? 'good' : v >= r.fair[0] && v <= r.fair[1] ? 'fair' : 'weak';
  if (r.sign) return v > 0 ? 'good' : 'weak';
  if (r.positive && v <= 0) return 'weak';
  return r.dir === 'high' ? (v >= r.good ? 'good' : v >= r.fair ? 'fair' : 'weak') : (v <= r.good ? 'good' : v <= r.fair ? 'fair' : 'weak');
}

function rangeText(key) {
  const r = RANGES[key];
  if (!r) return '';
  const u = r.unit ?? '';
  const n = v => `${v}${u}`;
  let text;
  if (r.band) text = `Good ${n(r.band[0])} to ${n(r.band[1])} · Fair ${n(r.fair[0])} to ${n(r.fair[1])} · Weak outside`;
  else if (r.sign) text = 'Good above zero · Weak below';
  else if (r.dir === 'high') text = `Good ${n(r.good)} or more · Fair ${n(r.fair)} to ${n(r.good)} · Weak below ${n(r.fair)}`;
  else text = `Good ${n(r.good)} or less · Fair ${n(r.good)} to ${n(r.fair)} · Weak above ${n(r.fair)}${r.positive ? ' or negative' : ''}`;
  return r.why ? `${text}. ${r.why}` : text;
}

// The ratings from the Fundamental analysis page, for a stock.
function stockRatings(l) {
  if (l.group !== 'Stocks') return null;
  const sectors = A.S.market.find(m => m.symbol === SECTOR_PE_KEY)?.f ?? {};
  const ratings = { momentum: momentumRating(l), growth: growthRating(l), valuation: valuationRating(l, sectors[l.sector]), profitability: profitabilityRating(l) };
  return { verdict: verdictRating(ratings), ...ratings };
}

// A stock's place among your other stocks in its market: in the same sector and
// industry, and in the sector, ranked by Verdict score, best first; equal scores
// share a rank. Unrated ones are listed after, unranked.
function peerRanks(account, line) {
  if (line.group !== 'Stocks' || !line.sector) return null;
  const market = accountMarkets(account)[0];
  const all = consolidatedLines(accounts().filter(a => accountMarkets(a)[0] === market))
    .filter(l => l.group === 'Stocks' && l.qty > EPS)
    .map(l => ({ l, v: stockRatings(l)?.verdict ?? null }));
  const rank = list => {
    const rated = list.filter(x => x.v).map(x => ({ ...x })).sort((a, b) => b.v.score - a.v.score);
    // Equal scores share a rank, the next one skipping: 1, 1, 3.
    const place = x => rated.filter(y => y.v.score > x.v.score + 1e-9).length + 1;
    rated.forEach(x => { x.rank = place(x); });
    const me = rated.find(x => x.l.symbol === line.symbol);
    return { at: me?.rank ?? null, of: rated.length, list: [...rated, ...list.filter(x => !x.v)] };
  };
  const industry = rank(all.filter(x => x.l.sector === line.sector && line.industry && x.l.industry === line.industry));
  const sector = rank(all.filter(x => x.l.sector === line.sector));
  return { industry: line.industry ? industry : null, sector };
}

const rankText = r => (r?.at ? `#${r.at} of ${r.of}` : 'Not rated');

// The ranking table for the Fundamentals tab: the industry's stocks, or the sector's
// when the industry has only this one.
function peersPanel(account, line, ranks) {
  if (!ranks) return '';
  const use = ranks.industry?.list.length > 1 ? ['industry', line.industry] : ['sector', line.sector];
  const r = ranks[use[0]];
  if (r.list.length < 2) return '';
  return `<section class="panel"><h2>Peers by Verdict score</h2>
    <p class="muted small chart-note">Your ${accountMarkets(account)[0] === 'us' ? 'US' : 'Indian'} stocks in the same ${use[0]}, ${A.esc(use[1])}, ranked by the Verdict score from the Fundamental analysis page, best first. Only stocks you hold are compared.</p>
    <div class="holdings-wrap"><table class="holdings lots pf-peers"><thead><tr><th class="num">Rank</th><th>Ticker</th><th>Verdict</th><th class="num">Score</th><th>Market cap</th><th class="num">Market value</th></tr></thead>
    <tbody>${r.list.map((x, i) => `<tr${x.l.symbol === line.symbol ? ' class="pf-peer-me"' : ''}><td class="num">${x.rank ?? '–'}</td>
      <th scope="row"><a href="${accountPath(x.l.holders[0].id)}/h/${encodeURIComponent(x.l.symbol)}">${A.esc(x.l.symbol)}</a>${stockChips(x.l.holders[0], x.l.symbol)}<small class="pf-row-name">${A.esc(x.l.name ?? '')}</small></th>
      <td>${ratingChip('verdict', x.v)}</td><td class="num">${x.v ? `${x.v.score > 0 ? '+' : ''}${x.v.score.toFixed(2)}` : '–'}</td>
      <td>${capBadge(x.l)}</td><td class="num">${money(x.l.value)}</td></tr>`).join('')}</tbody></table></div>
  </section>`;
}

// Large, mid, small or micro cap, as a small badge.
function capBadge(l) {
  if (l.group !== 'Stocks' || (l.capInr ?? l.marketCap) == null) return '';
  const band = GROUPINGS.cap.band(l);
  const cls = { 'Large cap': 'large', 'Mid cap': 'mid', 'Small cap': 'small', 'Micro cap': 'micro' }[band] ?? 'micro';
  return `<span class="pf-cap pf-cap-${cls}" title="${A.esc(GROUPINGS.cap.rule)}">${band}</span>`;
}

// Fundamentals in their groups, each figure coloured against its range, and the
// Analysis ratings on top. A group's ranges open from the info icon by its name, and
// each figure's shows on hover.
function fundamentalsPanel(line) {
  const lens = line.group === 'Stocks' ? lensOf(line) : null;
  const skips = new Set(lens ? lcSettings().skips[lens] ?? [] : []);
  const ratings = stockRatings(line);
  const levels = { good: 0, fair: 0, weak: 0 };
  const groups = OPTIONAL.map(g => {
    const cols = g.cols.filter(c => line[c.key] != null);
    if (!cols.length) return '';
    const ranged = cols.filter(c => RANGES[c.key]);
    const id = `fx-help-${g.group.replace(/\W+/g, '-').toLowerCase()}`;
    const help = ranged.length ? `<button class="fx-info" aria-expanded="false" aria-controls="${id}" aria-label="Reference ranges for ${A.esc(g.group)}" title="Reference ranges">${icon('info')}</button>` : '';
    const list = ranged.length ? `<div class="fx-help" id="${id}" hidden><dl>${ranged.map(c => `<div><dt>${c.label}</dt><dd>${A.esc(rangeText(c.key))}</dd></div>`).join('')}</dl></div>` : '';
    return `<div class="fx-group"><h3>${A.esc(g.group)}${help}</h3>${list}<dl class="facts fx-facts">${cols.map(c => {
      const skip = skips.has(c.key);
      const level = c.text || skip ? null : rangeLevel(c.key, line[c.key]);
      if (level) levels[level] += 1;
      const value = c.text ? A.esc(line[c.key]) : c.f(line[c.key], line);
      const ref = rangeText(c.key);
      if (skip) return `<div class="fx fx-na" title="${A.esc(`Not used for ${SECTOR_LENSES[lens].label.toLowerCase()}. ${SECTOR_LENSES[lens].why}`)}"><dt>${c.label}</dt>
        <dd><span class="fx-val">${value}</span><span class="fx-na-tag">n/a</span></dd></div>`;
      return `<div class="fx${level ? ` fx-${level}` : ''}"${ref ? ` title="${A.esc(`${level ? `${FX_LEVELS[level]}. ` : ''}${ref}`)}"` : ''}><dt>${c.label}</dt>
        <dd><span class="fx-val">${value}</span></dd></div>`;
    }).join('')}</dl></div>`;
  }).join('');
  const total = levels.good + levels.fair + levels.weak;
  return `<section class="panel"><h2>Fundamentals${info('fundamentals')}</h2>
    ${ratings ? `<div class="fx-ratings">${Object.keys(RATING_SCALES).map(k => `<div class="fx-rating"><span class="muted small">${RATING_SCALES[k].label}</span>${ratingChip(k, ratings[k])}</div>`).join('')}</div>` : ''}
    ${total ? `<div class="fx-summary">
      <div class="fx-bar" role="img" aria-label="${levels.good} good, ${levels.fair} fair, ${levels.weak} weak">${['good', 'fair', 'weak'].map(k => (levels[k] ? `<span class="fx-${k}" style="flex:${levels[k]}"></span>` : '')).join('')}</div>
      <span class="small"><b class="fx-c-good">${levels.good} good</b> · <b class="fx-c-fair">${levels.fair} fair</b> · <b class="fx-c-weak">${levels.weak} weak</b></span>
    </div>` : ''}
    ${groups}
    <p class="muted small chart-note">Colours compare each figure with a rough range for a listed company: rules of thumb, not advice. Banks, lenders and young companies often fall outside them for good reasons. Hover over a figure, or press the info icon by a group, for its ranges.</p>
  </section>`;
}

/* ---------- milestones ---------- */

// Today's value, your XIRR, and what you've added a month over the past year, as
// a starting point for the sliders. Net worth starts from this too.
export function portfolioGoalStart() {
  const total = portfolioTotal();
  const today = new Date().toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const added = accounts().reduce((n, a) => {
    const rate = isUsd(a) ? fxRate() ?? 0 : 1;
    return n + [...computed(a).positions.values()].reduce((m, p) => m + (costHeldAt(p, today) - costHeldAt(p, yearAgo)) * rate, 0);
  }, 0);
  const xirrNow = total.xirr != null ? Math.round(Math.min(Math.max(total.xirr, 1), 30) * 2) / 2 : null;
  return { value: total.value, xirr: xirrNow, monthly: Math.max(0, Math.round(added / 12 / 1000) * 1000) };
}

// Each broker's value today in rupees, for Net worth.
export const portfolioParts = () => {
  const rate = fxRate();
  return accounts().map(a => {
    const { lines } = computed(a);
    const value = isUsd(a) ? (rate ? summarizeAll(lines.map(l => inRupees(l, rate))).value : null) : summarizeAll(lines).value;
    return { id: a.id, name: a.name, value, href: accountPath(a.id) };
  });
};

function goalsPage() {
  const start = portfolioGoalStart();
  return createMilestones(A, {
    money, key: 'pfGoal', start: { assets: start.value, xirr: start.xirr, monthly: start.monthly },
    empty: `<div class="empty">${icon('chart')}<p>Load your brokers first, so there's a value to grow from.</p></div>`,
    stats: `<div class="stats">
      ${stat(`Portfolio today${info('goals')}`, money(start.value), 'All brokers, in rupees')}
      ${stat('Your XIRR so far', pct(start.xirr), 'Annual return, all time')}
      ${stat('Added a month', money(start.monthly), 'Average over the past year')}
    </div>`,
    note: 'Assumes the same return every year, with investments made monthly. Real returns rise and fall, so treat these dates as rough guides, not a forecast or advice. Today\'s value includes every broker, crypto and US holdings at today\'s dollar rate.',
  });
}

// Redraws a chart when its box resizes, and stops once the page has moved on and
// the box is gone, so a later resize doesn't reach for controls that no longer exist.
function watchSize(box, draw) {
  const watcher = new ResizeObserver(() => (box.isConnected ? draw() : watcher.disconnect()));
  watcher.observe(box);
}

function reportsView(r) {
  // A tab that lives on another of these pages, such as an old link to the ratings
  // under Analysis, goes there.
  const home = Object.entries(REPORT_PAGES).find(([k, p]) => k !== r.page && (p.tabs ?? REPORTS)[r.tab]);
  if (home) return A.go(`${HOME}/${home[0]}/${r.tab}`, true);
  const page = REPORT_PAGES[r.page] ?? REPORT_PAGES.reports;
  const tabs = page.tabs ?? REPORTS;
  const tab = tabs[r.tab] ? r.tab : page.first;
  const yearKey = tab === 'dividends' ? 'dividendYear' : tab === 'tax' ? 'taxYear' : 'otherYear';
  R.year = R[yearKey] ?? String(fyNow());
  const goals = tab === 'goals' ? goalsPage() : null;
  const body = goals ? goals.page() : tab === 'gains' ? gainsReport() : tab === 'tax' ? taxReport() : tab === 'resets' ? resetsReport() : tab === 'fno' ? fnoReport() : tab === 'earn' ? earnReport() : tab === 'fees' ? feesReport() : tab === 'timeline' ? timelineReport() : tab === 'performance' ? performanceReport() : tab === 'metrics' ? metricsReport() : tab === 'rating' ? ratingReport() : tab === 'lifecycle' ? lifecycleReport() : tab === 'lcrank' ? lcRankReport() : dividendReport();
  // More tabs than a narrow screen can show become a dropdown there.
  const many = Object.keys(tabs).length > 5;
  A.view.innerHTML = `
    ${hero(page.title, tabs[tab], HOME)}
    ${many ? `<div class="pf-tab-pick"><label for="r-tab">Report</label><select class="select" id="r-tab">${Object.entries(tabs).map(([k, label]) => `<option value="${k}"${k === tab ? ' selected' : ''}>${label}</option>`).join('')}</select></div>` : ''}
    ${Object.keys(tabs).length > 1 ? `<div class="seg tabs${many ? ' pf-many' : ''}" role="group" aria-label="${page.title}">
      ${Object.entries(tabs).map(([k, label]) => `<a href="${HOME}/${r.page in REPORT_PAGES ? r.page : 'reports'}/${k}"${k === tab ? ' aria-current="page"' : ''}><span>${label}</span></a>`).join('')}
    </div>` : ''}
    <div class="scroll"><div class="pay-page pf-page">${body}</div></div>`;
  A.$('#r-tab')?.addEventListener('change', e => A.go(`${HOME}/${r.page in REPORT_PAGES ? r.page : 'reports'}/${e.target.value}`));
  // A long chart opens on the latest months.
  const bars = A.$('.months.long');
  if (bars) bars.scrollLeft = bars.scrollWidth;
  if (tab === 'metrics') refreshPeHistory();
  goals?.bind();
  const chart = A.$('#pf-growth');
  if (chart) {
    drawGrowth();
    watchSize(chart, drawGrowth);
  }
  A.view.querySelectorAll('.pf-chart').forEach(box => {
    drawChart(box);
    watchSize(box, () => drawChart(box));
  });
  const inPlace = change => {
    const top = A.$('.scroll').scrollTop;
    change();
    reportsView(r);
    A.$('.scroll').scrollTop = top;
  };
  A.view.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => inPlace(() => {
    const key = b.dataset.rate;
    rateSort.dir = rateSort.key === key ? -rateSort.dir : key === 'symbol' ? 1 : -1;
    rateSort.key = key;
  })));
  A.view.querySelectorAll('[data-rate-filter]').forEach(s => s.addEventListener('change', () => inPlace(() => { rateFilter[s.dataset.rateFilter] = s.value; })));
  A.$('#r-rate-clear')?.addEventListener('click', () => inPlace(() => Object.keys(rateFilter).forEach(k => delete rateFilter[k])));
  A.$('#r-hide-returns')?.addEventListener('change', e => inPlace(() => A.ls.set('pfRateHideReturns', e.target.checked)));
  A.$('#r-rate-group')?.addEventListener('change', e => inPlace(() => A.ls.set('pfRateGroup', e.target.value)));
  A.$('#r-rate-index')?.addEventListener('change', e => inPlace(() => A.ls.set('pfRateIndexPick', e.target.value)));
  A.$('#r-rate-sector')?.addEventListener('change', e => inPlace(() => A.ls.set('pfRateSector', e.target.value)));
  // Life cycle: a stage to show, and the settings, each saved as it changes.
  A.$('#lc-index')?.addEventListener('click', () => inPlace(() => A.ls.set('pfLcIndex', !lcIndex())));
  A.view.querySelectorAll('[data-index-tab]').forEach(b => b.addEventListener('click', () => inPlace(() => A.ls.set(b.dataset.key, b.dataset.indexTab))));
  A.$('#lc-rank-index')?.addEventListener('change', e => inPlace(() => A.ls.set('pfLcRankIndex', e.target.value)));
  A.$('#lc-rank-sector')?.addEventListener('change', e => inPlace(() => A.ls.set('pfLcRankSector', e.target.value)));
  A.view.querySelectorAll('[data-section-tab]').forEach(b => b.addEventListener('click', () => inPlace(() => A.ls.set(b.dataset.key, b.dataset.sectionTab))));
  // Pressing a stage card shows its stocks, on the Stocks tab.
  A.view.querySelectorAll('[data-lc-stage]').forEach(b => b.addEventListener('click', () => inPlace(() => {
    lcStage = b.dataset.lcStage && lcStage !== b.dataset.lcStage ? b.dataset.lcStage : null;
    if (lcStage) A.ls.set('pfLcTab', 'stocks');
  })));
  const lcChange = edit => inPlace(() => { const saved = A.ls.get('pfLifecycle', {}); edit(saved); lcSave(saved); });
  A.view.querySelectorAll('[data-lc-weight]').forEach(i => i.addEventListener('change', () => lcChange(saved => {
    const [stage, factor] = i.dataset.lcWeight.split('.');
    const v = Math.max(0, Math.min(100, Number(i.value) || 0));
    saved.weights = { ...saved.weights, [stage]: { ...saved.weights?.[stage], [factor]: v } };
  })));
  A.view.querySelectorAll('[data-lc-threshold]').forEach(i => i.addEventListener('change', () => lcChange(saved => {
    if (i.value === '' || Number.isNaN(Number(i.value))) return;
    saved.thresholds = { ...saved.thresholds, [i.dataset.lcThreshold]: Number(i.value) };
  })));
  A.view.querySelectorAll('[data-lc-skip]').forEach(b => b.addEventListener('click', () => lcChange(saved => {
    const [lens, metric] = b.dataset.lcSkip.split('.');
    const now = new Set(lcSettings().skips[lens]);
    if (now.has(metric)) now.delete(metric); else now.add(metric);
    saved.skips = { ...saved.skips, [lens]: [...now] };
  })));
  A.view.querySelectorAll('[data-lc-reset]').forEach(b => b.addEventListener('click', () => lcChange(saved => { delete saved[b.dataset.lcReset]; })));
  A.$('#r-load-history')?.addEventListener('click', () => { A.ls.set('pfTimelineMarket', true); reportsView(r); refreshMonthly(); });
  A.view.querySelectorAll('[data-top]').forEach(b => b.addEventListener('click', () => {
    const top = A.$('.scroll').scrollTop;
    A.ls.set('pfPerfTop', Number(b.dataset.top));
    reportsView(r);
    A.$('.scroll').scrollTop = top;
  }));
  A.view.querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => {
    A.ls.set('pfPerfRange', b.dataset.range);
    A.view.querySelectorAll('[data-range]').forEach(x => x.setAttribute('aria-pressed', x.dataset.range === b.dataset.range));
    A.view.querySelectorAll('.pf-chart').forEach(drawChart);
  }));
  A.$('#r-broker')?.addEventListener('change', e => { R.broker = e.target.value; reportsView(r); });
  A.view.querySelectorAll('[data-div-broker]').forEach(b => b.addEventListener('click', () => inPlace(() => { R.dividendBroker = b.dataset.divBroker; })));
  A.$('#r-year')?.addEventListener('change', e => { R[yearKey] = e.target.value; reportsView(r); });
  A.$('#r-tax-slab')?.addEventListener('change', e => inPlace(() => A.ls.set('pfTaxSlab', e.target.value === '' ? null : Number(e.target.value))));
  A.$('#r-tax-regime')?.addEventListener('change', e => inPlace(() => A.ls.set('pfTaxRegime', e.target.value)));
  A.$('#r-detail')?.addEventListener('change', e => { A.ls.set('pfReportDetail', e.target.checked); reportsView(r); });
  A.$('#r-perf')?.addEventListener('change', e => { A.ls.set('pfPerfGroup', e.target.value); reportsView(r); });
  A.view.querySelectorAll('[data-perf-tab]').forEach(b => b.addEventListener('click', () => { A.ls.set('pfPerfTab', b.dataset.perfTab); reportsView(r); }));
  A.$('#r-quiet')?.addEventListener('change', e => inPlace(() => A.ls.set('pfDivNonPayers', e.target.checked)));
  A.$('#r-skip-resets')?.addEventListener('change', e => { A.ls.set('pfPerfSkipResets', e.target.checked); reportsView(r); });
  A.$('#r-fno-view')?.addEventListener('change', e => { A.ls.set('pfFnoView', e.target.value); reportsView(r); });
  A.$('#r-fno-show')?.addEventListener('change', e => inPlace(() => A.ls.set('pfFnoShow', e.target.value)));
  for (const k of ['index', 'stock']) {
    A.$(`#r-margin-${k}`)?.addEventListener('change', e => {
      const v = Number(e.target.value);
      if (!(v > 0 && v <= 100)) return A.toast('Enter a rate between 1 and 100.');
      inPlace(() => A.ls.set('pfFnoMargin', { ...marginRates(), [k]: v }));
    });
  }
  A.$('#r-skip-short')?.addEventListener('change', e => { A.ls.set('pfTimelineSkipShort', e.target.checked); reportsView(r); });
  A.$('#r-market')?.addEventListener('change', e => { A.ls.set('pfTimelineMarket', e.target.checked); reportsView(r); refreshMonthly(); });
}

/* ---------- data sources ---------- */

const DATA_MODES = {
  internet: ['Internet', 'Prices, dividends, splits and history all download from the public sources.'],
  hybrid: ['Hybrid', 'Older months come from the public data copy served with the app, updated weekly. Recent months and today\'s prices download, so far less is fetched.'],
};

function dataView() {
  const rows = publicSummary(A.S.market, A.S.priceMonths);
  const mode = dataMode();
  const months = key => (key ? monthText(key, { month: 'short', year: 'numeric' }) : '–');
  const empty = !rows.some(x => x.symbols || x.withHistory);
  const repoAt = A.ls.get('pfRepoDataAt', 0);
  A.view.innerHTML = `${hero('Data sources', DATA_MODES[mode][0], HOME)}
    <div class="scroll"><div class="pay-page pf-page">
      <section class="panel">
        <h2>Where public data comes from${info('publicData')}</h2>
        <div class="pf-modes" role="radiogroup" aria-label="Public data source">
          ${Object.entries(DATA_MODES).map(([k, [label, text]]) => `<label class="pf-mode"><input type="radio" name="pf-mode" value="${k}"${k === mode ? ' checked' : ''}><span><strong>${label}</strong><small>${text}</small></span></label>`).join('')}
        </div>
        ${mode === 'hybrid' ? `<div class="pf-sort"><label for="pf-recent">Use the internet for the last</label>
          <select class="select" id="pf-recent">${[3, 6, 12, 24].map(n => `<option value="${n}"${n === recentMonths() ? ' selected' : ''}>${n} months</option>`).join('')}</select></div>` : ''}
        ${mode === 'hybrid' ? `<p class="muted small chart-note">${repoAt ? `The app's copy is of ${A.fmt(new Date(repoAt), { dateStyle: 'medium' })}, checked ${A.relDate(A.ls.get('pfRepoCheckedAt', repoAt))}.` : 'The app\'s copy hasn\'t loaded on this device yet.'}</p>
          <div class="btn-row"><button class="btn sm" data-act="pf-repo-sync">${icon('restore')}<span>Check for a newer copy</span></button></div>` : ''}
        ${empty ? `<div class="status">${icon('alert')}<span>There's no public data on this device yet. It loads when Portfolio opens.</span></div>` : ''}
      </section>
      <section class="panel">
        <h2>Public data on this device</h2>
        <div class="holdings-wrap"><table class="holdings pf-summary">
          <thead><tr><th>Market</th><th class="num">Tickers</th><th class="num">With monthly prices</th><th class="num">Months</th><th class="num">From</th><th class="num">To</th><th class="num">Latest price</th></tr></thead>
          <tbody>${rows.map(x => `<tr><th scope="row">${x.label}</th><td class="num">${x.symbols}</td><td class="num">${x.withHistory}</td><td class="num">${x.files}</td><td class="num">${months(x.first)}</td><td class="num">${months(x.last)}</td><td class="num">${x.quotedAt ? A.relDate(x.quotedAt) : '–'}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>
      ${freshnessPanel()}
      ${missingPanel()}
      <section class="panel">
        <h2>The app's copy: files and their sources</h2>
        <p class="muted small chart-note">Scheduled jobs keep the copy in the app's own repository under <code>data/public</code>: recent months every week, and everything again each month. The tickers it covers are listed under <code>data/public/tickers</code>. Each file also names its sources inside it, and manifest.json lists them all. Files hold public prices, events and fundamentals by ticker only, with no quantities, amounts or account details; a check refuses any other field before they are saved.</p>
        <div class="holdings-wrap"><table class="holdings lots pf-disclosure">
          <thead><tr><th>File</th><th>Holds</th><th>Source</th></tr></thead>
          <tbody>${BACKUP_FILES.map(f => f.parts.map(([what, id], i) => {
            const s = SOURCES[id];
            return `<tr>${i ? '' : `<td rowspan="${f.parts.length}"><strong>${f.label}</strong><br><code>${f.id}/YYYY.json</code></td>`}<td>${A.esc(what)}</td><td>${s.url ? `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${A.esc(s.name)}</a>` : A.esc(s.name)}</td></tr>`;
          }).join('')).join('')}</tbody>
        </table></div>
      </section>
      <section class="panel">
        <h2>What the copy contains</h2>
        <p class="muted small chart-note">Latest only means one snapshot, in the file for the month it was fetched, so past values aren't kept.</p>
        <div class="holdings-wrap"><table class="holdings lots pf-disclosure">
          <thead><tr><th>Data</th><th>Kept</th><th>Field in the file</th></tr></thead>
          <tbody>${BACKUP_CONTENTS.map(([what, kept, field]) => `<tr><td>${A.esc(what)}</td><td>${A.esc(kept)}</td><td><code>${A.esc(field)}</code></td></tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="panel">
        <h2>Not in the copy</h2>
        <ul class="pf-notes">${BACKUP_LEAVES_OUT.map(t => `<li>${A.esc(t)}</li>`).join('')}</ul>
        <p class="muted small chart-note">${A.esc(BACKUP_NEEDS_NOTHING)}</p>
      </section>
    </div></div>`;
  A.view.querySelectorAll('[name=pf-mode]').forEach(b => b.addEventListener('change', () => {
    A.ls.set('pfDataSource', b.value);
    dataView();
    A.refresh();
    refreshMarket();
  }));
  A.$('#pf-recent')?.addEventListener('change', e => A.ls.set('pfDataRecent', Number(e.target.value)));
}

/* ---------- data imports timeline ---------- */

// Brokers loaded before the timeline existed get one entry each, from what they hold,
// so every broker shows up. Done once.
async function seedImportLog() {
  if (A.ls.get('pfImportsSeeded', false)) return 0;
  A.ls.set('pfImportsSeeded', true);
  const logged = new Set(A.S.importLog.map(e => e.accountId).filter(Boolean));
  const seeds = accounts().filter(a => !logged.has(a.id)).map(a => {
    const file = holdingsOf(a.id);
    const trades = A.S.trades.filter(t => t.accountId === a.id);
    const at = file?.updatedAt ?? a.updatedAt ?? a.createdAt ?? Date.now();
    return {
      id: A.uid(), at, category: 'broker', source: a.name, accountId: a.id, what: 'Loaded before the timeline began', estimated: true,
      points: trades.length + (file?.rows.length ?? 0), detail: `${A.plural(trades.length, 'trade')}${file ? `, holdings as on ${day(file.asOf)} (${A.plural(file.rows.length, 'row')})` : ''}. The time is when the broker was last changed.`,
      dataTo: brokerDataTo(a), updatedAt: at,
    };
  });
  if (!seeds.length) return 0;
  A.S.importLog.push(...seeds);
  await db.putMany('importLog', seeds);
  return seeds.length;
}

// The latest date a broker's data covers: its last trade or its holdings file's date.
function brokerDataTo(account) {
  const last = A.S.trades.reduce((d, t) => (t.accountId === account.id && t.date > d ? t.date : d), '');
  return [last, holdingsOf(account.id)?.asOf ?? ''].sort().at(-1);
}

const daysText = n => (n == null ? '–' : n === 0 ? 'Today' : A.plural(n, 'day'));
// Stale past `limit` days shows in red, so what needs loading stands out.
const ageCell = (n, limit) => `<td class="num ${n != null && n > limit ? 'down' : ''}">${daysText(n)}</td>`;

function publicFreshness() {
  const market = A.S.market;
  const newest = list => list.reduce((t, v) => (v > t ? v : t), 0);
  const quotedAt = A.ls.get('pfQuotedAt', 0);
  const tickersAt = A.ls.get('pfTickersAt', 0);
  const events = market.filter(m => m.eventsAt).map(m => m.eventsAt);
  const series = A.S.priceMonths.filter(m => !/^(EP|IX:pe):/.test(m.symbol));
  const pe = A.S.priceMonths.filter(m => m.symbol.startsWith('IX:pe:'));
  const peLast = pe.flatMap(m => Object.keys(m.months ?? {})).sort().at(-1);
  const fx = market.find(m => m.symbol === FX_KEY);
  const nse = market.find(m => m.symbol === benchmarkKey('nifty50'));
  const sector = market.find(m => m.symbol === SECTOR_PE_KEY);
  const repoAt = A.ls.get('pfRepoDataAt', 0);
  return [
    { label: 'Latest prices', from: ['tradingview', 'mfapi', 'coingecko'], at: quotedAt, points: quotedAt ? market.filter(m => (m.quotedAt ?? 0) >= quotedAt - 60000 && !m.symbol.startsWith('IX:')).length : 0, limit: 1, note: 'Stocks, funds and coins' },
    { label: 'Markets strip', from: ['tradingview', 'yahoo', 'coingecko'], at: tickersAt, points: market.filter(m => m.symbol.startsWith('IX:live:')).length, limit: 1, note: 'Loads hourly' },
    { label: 'USD to INR rate', from: ['tradingview'], at: fx?.quotedAt ?? 0, points: fx ? 1 : 0, limit: 1 },
    { label: 'Splits and dividends', from: ['yahoo'], at: newest(events), points: events.length, limit: 7, note: events.length ? `${A.plural(events.length, 'ticker')}, oldest loaded ${daysSince(Math.min(...events)) ? `${A.plural(daysSince(Math.min(...events)), 'day')} ago` : 'today'}` : '' },
    { label: 'Monthly prices', from: ['yahoo', 'mfapi'], at: newest(series.map(m => m.at ?? 0)), points: series.reduce((n, m) => n + Object.keys(m.months ?? {}).length, 0), limit: 7, note: `${A.plural(series.length, 'ticker')}` },
    { label: 'Index P/E and P/B', from: ['nseIndices'], at: nse?.quotedAt ?? 0, points: market.filter(m => /^IX:[a-z0-9]+$/.test(m.symbol) && m.f?.pe != null).length, limit: 7, note: nse?.f?.asOf ? `NSE file of ${nse.f.asOf}` : '' },
    { label: 'Index P/E history', from: ['nseIndices'], at: newest(pe.map(m => m.at ?? 0)), points: pe.reduce((n, m) => n + Object.keys(m.months ?? {}).length, 0), limit: 40, note: peLast ? `To ${monthText(peLast, { month: 'short', year: 'numeric' })}` : 'Loads when Metrics opens' },
    { label: 'Sector P/Es', from: ['tradingviewFundamentals'], at: sector?.quotedAt ?? 0, points: sector ? Object.keys(sector.f ?? {}).length : 0, limit: 7 },
    { label: 'F&O and surveillance lists', from: ['nseLists'], at: labelsAsOf() ? Date.parse(labelsAsOf()) : 0, points: labelCounts().fno + labelCounts().surveillance, limit: 5, note: labelsAsOf() ? `${labelCounts().fno} F&O stocks, ${labelCounts().surveillance} under surveillance` : '' },
    ...(dataMode() === 'hybrid' ? [{ label: 'App\'s public data copy', at: repoAt, points: 0, limit: 14, note: 'Older months, refreshed weekly' }] : []),
  ];
}

// A source's portal as a link, by its plain name rather than the relay's.
const PORTALS = { tradingview: 'TradingView', tradingviewFundamentals: 'TradingView', yahoo: 'Yahoo Finance', mfapi: 'MFapi.in (AMFI)', coingecko: 'CoinGecko', nseIndices: 'NSE', nseLists: 'NSE' };
const portal = id => `<a href="${SOURCES[id].url}" target="_blank" rel="noopener noreferrer">${PORTALS[id]}</a>`;

// Everything the app needs and doesn't have, or has only an old copy of: the type of
// data, what it's missing for, where it comes from and what brings it in.
function missingData() {
  const out = [];
  const add = (type, items, from, fix, old = false) => { const list = [...new Set(items)].sort((a, b) => a.localeCompare(b)); if (list.length) out.push({ type, items: list, from, fix, old }); };
  const quotes = new Map(A.S.market.map(m => [m.symbol, m]));
  const series = new Map(A.S.priceMonths.map(m => [m.symbol, m]));
  const now = Date.now();
  const REFRESH = 'Press Refresh on Portfolio', WEEKLY = 'Loads in the background while Portfolio is open';
  const held = accounts().flatMap(a => computed(a).held.map(l => ({ a, l, key: marketPrefix(a) + l.symbol, rec: quotes.get(marketPrefix(a) + l.symbol) })));
  const sourceOf = ({ a, l }) => (l.mutualFund ? 'mfapi' : a.kind === 'crypto' ? 'coingecko' : 'tradingview');
  for (const [id, type] of [['tradingview', 'Latest price, stocks and ETFs'], ['mfapi', 'Latest NAV, mutual funds'], ['coingecko', 'Latest price, crypto']]) {
    const mine = held.filter(h => sourceOf(h) === id);
    add(type, mine.filter(h => h.rec?.price == null).map(h => h.l.symbol), id, `${REFRESH}. If it stays, the source doesn't know the ticker`);
    add(type, mine.filter(h => h.rec?.price != null && now - (h.rec.quotedAt ?? 0) > 3 * 864e5).map(h => h.l.symbol), id, REFRESH, true);
  }
  const stocks = held.filter(h => h.l.group === 'Stocks');
  add('Name', held.filter(h => !h.l.mutualFund && !h.l.name).map(h => h.l.symbol), 'tradingviewFundamentals', REFRESH);
  add('Market cap', stocks.filter(h => h.l.marketCap == null).map(h => h.l.symbol), 'tradingviewFundamentals', REFRESH);
  add('Sector and industry', stocks.filter(h => !h.l.sector || !h.l.industry).map(h => h.l.symbol), 'tradingviewFundamentals', REFRESH);
  add('Revenue growth', stocks.filter(h => h.l.revenueGrowth == null).map(h => h.l.symbol), 'tradingviewFundamentals', 'The source has no figure, often for new listings');
  add('Yearly EPS', stocks.filter(h => !isUsd(h.a) && !Object.keys(series.get(epsKey(h.l.symbol))?.months ?? {}).length).map(h => h.l.symbol), 'tradingviewFundamentals', REFRESH);
  // Splits and dividends: never loaded, or known only from the app's weekly copy.
  const traded = accounts().filter(a => a.kind === 'stock').flatMap(a => computed(a).held.filter(l => !l.mutualFund && !l.symbol.endsWith('-RE') && isTicker(l.symbol.replace('.', ''))).map(l => marketPrefix(a) + l.symbol));
  const plainName = k => k.replace(/^(US|CR|IX):/, '');
  const known = k => { const m = quotes.get(k); return m?.eventsAt || m?.splits?.length || m?.dividends?.length; };
  add('Splits and dividends', traded.filter(k => !known(k)).map(plainName), 'yahoo', WEEKLY);
  add('Splits and dividends', traded.filter(k => known(k) && now - (quotes.get(k).eventsAt ?? 0) > EVENTS_MAX_AGE).map(plainName), 'yahoo', WEEKLY, true);
  const month = monthKey(isoDay(now));
  const lastMonth = k => Object.keys(series.get(k)?.months ?? {}).sort().at(-1);
  for (const [group, list] of [['indices', Object.entries(BENCHMARKS).map(([id, [name]]) => [benchmarkKey(id), name])],
    ...(showMarketHistory() ? [['holdings', held.filter(h => !h.l.mutualFund && !h.l.symbol.endsWith('-RE')).map(h => [h.key, h.l.symbol])]] : [])]) {
    add(`Monthly prices, ${group}`, list.filter(([k]) => !lastMonth(k)).map(x => x[1]), 'yahoo', WEEKLY);
    add(`Monthly prices, ${group}`, list.filter(([k]) => lastMonth(k) && lastMonth(k) < month).map(x => x[1]), 'yahoo', WEEKLY, true);
  }
  if (showMarketHistory()) add('Monthly NAVs', held.filter(h => h.l.mutualFund && !lastMonth(h.key)).map(h => h.l.symbol), 'mfapi', WEEKLY);
  add('Index P/E and P/B', Object.entries(NSE_INDICES).filter(([id]) => quotes.get(benchmarkKey(id))?.f?.pe == null).map(x => x[1]), 'nseIndices', REFRESH);
  const first = accounts().filter(a => a.kind === 'stock' && !isUsd(a)).flatMap(a => [...computed(a).positions.values()].flatMap(p => p.lots)).reduce((d, l) => (l.date < d ? l.date : d), '9999').slice(0, 7);
  const pe = series.get(peKey('nifty50'))?.months ?? {}, gaps = [];
  for (let k = first; k < month && first !== '9999'; k = nextMonth(k)) if (!pe[k]) gaps.push(k);
  if (gaps.length) out.push({ type: 'Month-end index P/E', items: gaps.map(k => monthText(k, { month: 'short', year: 'numeric' })), from: 'nseIndices', fix: 'Loads when Metrics opens' });
  if (accounts().some(isUsd) && !fxRate()) add('USD to INR rate', ['USD/INR'], 'tradingview', REFRESH);
  if (!Object.keys(quotes.get(SECTOR_PE_KEY)?.f ?? {}).length) add('Median P/E by sector', ['All sectors'], 'tradingviewFundamentals', REFRESH);
  const lists = quotes.get(MEMBERS_KEY)?.members ?? {};
  add('Index member lists', ['nifty50', 'next50', 'mid150'].filter(id => !lists[id]?.length).map(id => NSE_INDICES[id]), 'nseIndices', 'Loads when you group by index');
  if (!labelsAsOf()) add('F&O and surveillance lists', ['All stocks'], 'nseLists', 'Loads when Portfolio opens');
  else if (daysSince(labelsAsOf()) > 5) add('F&O and surveillance lists', [`List of ${day(labelsAsOf())}`], 'nseLists', 'The daily job may have failed', true);
  for (const t of MARKET_TICKERS) {
    const m = quotes.get(tickerKey(t.id));
    const from = t.coin ? 'coingecko' : t.yahoo ? 'yahoo' : 'tradingview';
    if (m?.price == null) add('Markets strip level', [t.name], from, 'Loads hourly while the strip shows');
    else {
      const lacking = ['5d', '1m', '6m', 'ytd', '1y'].filter(k => m.perf?.[k] == null).map(k => PERIOD_LABELS[k]);
      if (lacking.length) add(`Markets strip change over ${lacking.join(', ')}`, [t.name], from, 'Tried again each day');
    }
  }
  return out;
}

// How old each kind of public data is, and where it comes from.
function freshnessPanel() {
  const pub = publicFreshness().map(x => `<tr><th scope="row">${x.label}${x.note ? `<small>${A.esc(x.note)}</small>` : ''}</th>
    <td>${x.from ? [...new Map(x.from.map(id => [PORTALS[id], portal(id)])).values()].join(', ') : 'This app'}</td><td class="num">${x.at ? A.relDate(x.at) : 'Never'}</td>${ageCell(x.at ? daysSince(x.at) : null, x.limit)}<td class="num">${x.points ? x.points.toLocaleString(CONFIG.locale) : '–'}</td></tr>`).join('');
  return `<section class="panel">
        <h2>Public data${info('publicData')}</h2>
        <p class="muted small chart-note">Prices refresh every 6 hours when Portfolio opens, or with Refresh. Splits, dividends and monthly prices refresh weekly in the background${dataMode() === 'hybrid' ? ', for recent months only' : ''}.</p>
        <div class="holdings-wrap"><table class="holdings pf-summary">
          <thead><tr><th>Data</th><th>Source</th><th class="num">Updated</th><th class="num">Days old</th><th class="num">Data points</th></tr></thead>
          <tbody>${pub}</tbody>
        </table></div>
      </section>`;
}

function missingPanel() {
  const list = missingData().sort((a, b) => a.old - b.old);
  const names = x => {
    const head = x.items.slice(0, 6).map(A.esc).join(', ');
    return x.items.length <= 6 ? head : `<details class="pf-more"><summary>${head} and ${x.items.length - 6} more</summary>${x.items.slice(6).map(A.esc).join(', ')}</details>`;
  };
  return `<section class="panel" id="pf-missing">
      <h2>Missing public data${list.length ? ` · ${list.length}` : ''}</h2>
      <p class="muted small chart-note">Public data the app needs and doesn't have, or has only an old copy of, with where each comes from.</p>
      ${list.length ? `<div class="holdings-wrap"><table class="holdings pf-summary pf-missing">
        <thead><tr><th>Type of data</th><th>Status</th><th class="num">Count</th><th>Missing for</th><th>Source</th><th>How it loads</th></tr></thead>
        <tbody>${list.map(x => `<tr><th scope="row">${A.esc(x.type)}</th><td><span class="yb-badge ${x.old ? 'yb-muted' : 'yb-warn'}">${x.old ? 'Out of date' : 'Missing'}</span></td><td class="num">${x.items.length}</td><td class="pf-missing-for">${names(x)}</td>
          <td>${portal(x.from)}</td><td class="pf-missing-for">${A.esc(x.fix)}</td></tr>`).join('')}</tbody>
      </table></div>` : `<div class="status">${icon('check')}<span>Nothing is missing.</span></div>`}
    ${skippedText()}
    </section>`;
}

// Tickers ignored at a broker, for which nothing is asked of any source.
function skippedText() {
  const list = accounts().filter(a => a.ignoreTickers?.length);
  return list.length ? `<p class="muted small chart-note"><strong>Skipped:</strong> ${list.map(a => `${a.ignoreTickers.map(A.esc).join(', ')} at <a href="${accountPath(a.id)}">${A.esc(a.name)}</a>`).join('; ')}. You ignored these, so no public data is loaded for them unless another broker holds them. Change it with Edit on the broker's page.</p>` : '';
}

function importsView() {
  seedImportLog().then(n => { if (n && A.S.route?.page === 'imports') importsView(); });
  const cat = A.ls.get('pfImportsCategory', 'all');
  const log = [...A.S.importLog].sort((a, b) => b.at - a.at);
  const counts = Object.fromEntries(Object.keys(IMPORT_CATEGORIES).map(k => [k, log.filter(e => e.category === k).length]));
  const shownLog = log.filter(e => cat === 'all' || e.category === cat);
  const LIMIT = 300;
  const lastLoad = id => log.find(e => e.accountId === id);
  const time = t => A.fmt(new Date(t), { timeStyle: 'short' });
  const days = Object.entries(Object.groupBy(shownLog.slice(0, LIMIT), e => isoDay(e.at)));
  const brokers = accounts().map(a => {
    const to = brokerDataTo(a);
    const loaded = lastLoad(a.id);
    return `<tr><th scope="row"><a href="${accountPath(a.id)}">${A.esc(a.name)}</a><small>${A.esc(a.broker)} · ${KINDS[a.kind]}</small></th>
      <td class="num">${to ? day(to) : '–'}</td>${ageCell(daysSince(to), 30)}
      <td class="num">${loaded ? `${A.relDate(loaded.at)}${loaded.estimated ? '<small>Before the timeline</small>' : ''}` : '–'}</td>${ageCell(loaded ? daysSince(loaded.at) : null, 30)}</tr>`;
  }).join('');
  const chip = (k, label, n) => `<button data-cat="${k}" aria-pressed="${cat === k}">${label}${n != null ? ` <span class="muted">${n}</span>` : ''}</button>`;
  A.view.innerHTML = `${hero('Data imports', A.plural(log.length, 'load') + ' on the timeline', HOME)}
    <div class="scroll"><div class="pay-page pf-page">
      <section class="panel">
        <h2>Broker data</h2>
        <p class="muted small chart-note">Data up to is the last trade or holdings date in the files loaded. Over 30 days behind shows in red: load newer tradebooks and holdings from the broker.</p>
        <div class="holdings-wrap"><table class="holdings pf-summary">
          <thead><tr><th>Broker</th><th class="num">Data up to</th><th class="num">Days behind</th><th class="num">Last loaded</th><th class="num">Days since</th></tr></thead>
          <tbody>${brokers || '<tr><td colspan="5" class="muted">No brokers yet</td></tr>'}</tbody>
        </table></div>
      </section>
      <section class="panel">
        <h2>Timeline</h2>
        <div class="seg pf-assets pf-import-cats" role="group" aria-label="Category">${chip('all', 'All', log.length)}${Object.entries(IMPORT_CATEGORIES).map(([k, l]) => chip(k, l, counts[k])).join('')}</div>
        ${days.length ? days.map(([d, list]) => `<h3 class="pf-import-day">${daysSince(d) === 0 ? 'Today' : daysSince(d) === 1 ? 'Yesterday' : day(d)}<span class="muted small"> · ${A.plural(list.length, 'load')}</span></h3>
          <ol class="pf-import-list">${list.map(e => `<li class="pf-import cat-${e.category}">
            <span class="pf-import-time">${time(e.at)}</span>
            <div class="pf-import-body"><div class="pf-import-title"><span class="pf-import-cat">${IMPORT_CATEGORIES[e.category]}</span><strong>${A.esc(e.source)}</strong></div>
              <div>${A.esc(e.what)}</div>
              ${e.detail ? `<div class="muted small">${A.esc(e.detail)}</div>` : ''}
              <div class="muted small">${e.points.toLocaleString(CONFIG.locale)} data ${e.points === 1 ? 'point' : 'points'}${e.dataTo ? ` · data up to ${day(e.dataTo)}` : ''}</div></div>
          </li>`).join('')}</ol>`).join('')
          : `<p class="muted">${log.length ? 'Nothing in this category yet.' : 'Nothing loaded yet. Each broker file, public data refresh, retirals or loan statement and backup import shows here as it happens.'}</p>`}
        ${shownLog.length > LIMIT ? `<p class="muted small">Showing the latest ${LIMIT} of ${shownLog.length}.</p>` : ''}
        <p class="muted small chart-note">Entries keep counts and dates only, never file names or amounts, and are saved in the app backup. The oldest go once there are 2,000.</p>
      </section>
    </div></div>`;
  A.view.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { A.ls.set('pfImportsCategory', b.dataset.cat); importsView(); }));
}

/* ---------- one stock ---------- */

function eventLine(e, symbol) {
  const unit = e.price != null ? ` at ${money(e.price)}` : '';
  const via = e.to ? ` into ${e.to}` : e.from ? ` from ${e.from}` : '';
  const ratio = e.ratio ? ` ${e.ratio}` : '';
  const qty = e.kind === 'dividend' ? `${qtyText(e.qty)} shares${unit}`
    : e.kind === 'buy' || e.kind === 'sell' ? `${qtyText(e.qty)}${unit}${e.exchange ? ` · ${e.exchange}` : ''}`
    : `${e.qty > 0 ? '+' : ''}${qtyText(e.qty)}${(e.kind === 'adjust' || e.kind === 'allot') && e.price ? unit : ''}`;
  const flags = [
    e.intraday > EPS ? `${qtyText(e.intraday)} intraday` : '',
    e.origin && baseSymbol(e.origin) !== symbol ? `Traded as ${e.origin}` : '',
    e.unmatched ? `${qtyText(e.unmatched)} bought before the tradebooks` : '',
    e.note ?? '',
  ].filter(Boolean).join(' · ');
  const amount = e.kind === 'dividend' ? money(e.amount)
    : e.kind === 'buy' || e.kind === 'sell' || e.kind === 'allot' ? money(Math.abs(e.qty) * e.price) : '';
  return { title: `${e.source ?? EVENT_LABEL[e.kind]}${ratio}${via}`, qty, flags, amount };
}

// The system's own account of what changed a holding, oldest first.
function systemNotes(p) {
  return p.events
    .filter(e => ACTION_KINDS.has(e.kind))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(e => {
      const t = eventLine(e, p.symbol);
      return `${day(e.date)}: ${t.title}${e.qty ? `, ${t.qty}` : ''}${t.flags ? `. ${t.flags}` : ''}`;
    });
}

const noteId = (accountId, symbol) => `${accountId}:${symbol}`;
const noteFor = (accountId, symbol) => A.S.portfolioNotes.find(n => n.id === noteId(accountId, symbol));
const signedQty = v => (Math.abs(v) < EPS ? '–' : `${v > 0 ? '+' : ''}${qtyText(v)}`);

function entryText(f) {
  const way = f.issue === 'transfer' || f.issue === 'other' ? (f.direction === 'out' ? ' out' : ' in') : '';
  const party = f.party ? ` ${f.direction === 'out' ? 'to' : 'from'} ${f.party}` : '';
  return `${ISSUE_LABEL[f.issue]}${way}${party}: ${qtyText(f.qty)} at ${money(f.price)} on ${day(f.date)}${f.note ? `. ${f.note}` : ''}`;
}

// What a reviewed holding shows under its row in the holdings table: your own
// entries if it has any, else the system's account, then your comment.
function reviewDetails(account, symbol) {
  const note = noteFor(account.id, symbol);
  if (!note?.reviewed) return '';
  const own = A.S.portfolioActions.filter(a => a.accountId === account.id && a.type === 'allot' && a.symbol === symbol);
  const p = computed(account).positions.get(symbol);
  const parts = own.length ? own.map(entryText) : p ? systemNotes(p) : [];
  return [...parts, note.comment].filter(Boolean).join(' · ') || 'Reviewed';
}

function reviewBlock(account, symbol, p) {
  const note = noteFor(account.id, symbol);
  const system = p ? systemNotes(p) : [];
  return `<ul class="pf-notes">${system.map(s => `<li>${A.esc(s)}</li>`).join('')}</ul>
    ${note?.comment ? `<p class="pf-comment">${icon('edit')}<span>${A.esc(note.comment)}</span></p>` : ''}
    <div class="pf-review">
      ${note?.reviewed ? `<span class="chip paid">${icon('check')}Reviewed</span>` : '<span class="chip">Not reviewed</span>'}
      <button class="btn sm" data-act="pf-note" data-id="${account.id}" data-symbol="${A.esc(symbol)}">${icon('edit')}<span>Review</span></button>
      ${p?.events.some(e => e.kind === 'allot' && e.qty > 0 && /^(Rights|IPO)/.test(e.source)) ? `<button class="btn sm" data-act="pf-allot" data-kind="rights" data-id="${account.id}" data-symbol="${A.esc(symbol)}">Override allotment</button>` : ''}
    </div>`;
}

function stockView(r) {
  const account = accountById(r.id);
  const c = computed(account);
  const p = c.positions.get(r.symbol);
  const line = c.lines.find(l => l.symbol === r.symbol) ?? summarizePosition(p, null);
  const price = line.price;
  const history = [...p.events].sort((a, b) => b.date.localeCompare(a.date));
  // Three tabs: what the broker holds, the trades and actions behind it with their
  // reconciliation, and the company's fundamentals where they've loaded.
  const tabs = [
    { id: 'broker', label: 'Broker details', icon: 'briefcase' },
    { id: 'actions', label: 'Actions & reconciliation', icon: 'list', count: history.length },
    ...(line.marketCap != null ? [{ id: 'fundamentals', label: 'Fundamentals', icon: 'chart' }] : []),
  ];
  const tab = tabs.find(t => t.id === A.ls.get('pfStockTab', 'broker'))?.id ?? 'broker';
  const ranks = peerRanks(account, line);
  const verdict = stockRatings(line)?.verdict;
  const lcHere = line.group === 'Stocks' ? lifecycleScore(line, lcSettings(), RANGES) : null;
  const chips = line.group === 'Stocks' ? stockChips(account, r.symbol) : '';
  const strip = line.group === 'Stocks' && (capBadge(line) || ranks || chips) ? `<div class="pf-stock-strip">
      ${capBadge(line)}
      ${chips}
      ${verdict ? ratingChip('verdict', verdict) : ''}
      ${lcHere ? lcBadge(lcHere.stage, lcHere.why) : ''}
      ${ranks?.industry?.of ? `<span class="pf-rank" title="Among your stocks in the same sector and industry, by Verdict score">${icon('chart')}<b>${rankText(ranks.industry)}</b> in ${A.esc(line.industry)}</span>` : ''}
      ${ranks?.sector?.of ? `<span class="pf-rank" title="Among your stocks in the same sector, by Verdict score">${icon('pie')}<b>${rankText(ranks.sector)}</b> in ${A.esc(line.sector)}</span>` : ''}
    </div>` : '';
  const panel = (id, html) => `<div class="pf-stock-panel" role="tabpanel" data-stock-panel="${id}"${id === tab ? '' : ' hidden'}>${html}</div>`;
  A.view.innerHTML = `
    <header class="topbar">${A.upButton(accountPath(account.id))}<div class="titles"><h1>${A.esc(r.symbol)}</h1><p>${A.esc(line.name || account.name)}</p></div>${privacyButton()}${A.menuButton}</header>
    <div class="scroll"><div class="pay-page">
      ${strip}
      <div class="seg pf-assets pf-tabs pf-stock-tabs" role="tablist" aria-label="Sections">${tabs.map(t => `<button role="tab" data-stock-tab="${t.id}" aria-pressed="${t.id === tab}" aria-selected="${t.id === tab}">${icon(t.icon)}<span>${t.label}</span>${t.count ? ` <span class="muted small">${t.count}</span>` : ''}</button>`).join('')}</div>
      ${panel('broker', `<div class="stats">
        ${stat('Shares', qtyText(line.qty), `Cost per share ${money(line.avg)}`)}
        ${stat('Market value', money(line.value), `Last price ${money(price)}`)}
        ${stat('Total gain', money(line.gain, true), pct(line.gainPct), tone(line.gain))}
        ${stat(`XIRR${info('xirr')}`, pct(line.xirr), 'Annual return', tone(line.xirr))}
        ${stat('Day gain', money(line.dayGain, true), pct(line.dayPct), tone(line.dayGain))}
        ${stat('Realized gain', money(line.realized, true), pct(line.realizedPct), tone(line.realized))}
        ${stat('Dividend income', money(line.dividends), A.plural(p.dividendEvents.length, 'payment'))}
      </div>
      ${p.lots.length ? `<section class="panel"><h2>Open lots</h2><div class="holdings-wrap"><table class="holdings lots">
        <thead><tr><th>Bought</th><th class="num">Original shares</th><th class="num">Change</th><th class="num">Current shares</th><th class="num">Cost per share</th><th class="num">Total cost</th><th class="num">Gain</th><th class="num">Gain %</th></tr></thead>
        <tbody>${[...p.lots].sort((a, b) => b.date.localeCompare(a.date)).map(l => {
          const gain = price == null ? null : l.qty * (price - l.price);
          const original = originalShares(l);
          const why = [...(l.source ? [l.source] : []), ...(l.steps ?? [])].join(' · ');
          return `<tr><td>${day(l.date)}</td><td class="num">${qtyText(original)}</td><td class="num">${signedQty(l.qty - original)}</td><td class="num">${qtyText(l.qty)}</td><td class="num">${money(l.price)}</td><td class="num">${money(l.qty * l.price)}</td>
            <td class="num ${tone(gain)}">${money(gain, true)}</td><td class="num ${tone(gain)}">${pct(gain == null || !l.price ? null : (price - l.price) / l.price * 100)}</td></tr>
            ${why ? `<tr class="lot-note"><td colspan="8">${A.esc(why)}</td></tr>` : ''}`;
        }).join('')}</tbody>
      </table></div></section>` : '<p class="muted">No shares held now.</p>'}`)}
      ${line.marketCap != null ? panel('fundamentals', fundamentalsPanel(line) + lifecyclePanel(line) + peersPanel(account, line, ranks)) : ''}
      ${panel('actions', `<section class="panel"><h2>Reconciliation notes</h2>${reviewBlock(account, r.symbol, p)}</section>
      <section class="panel">
        <h2>Transactions and actions</h2>
        <div class="events">${history.map(e => {
          const t = eventLine(e, r.symbol);
          const gain = e.kind === 'sell' ? `<span class="${tone(e.gain)}">${money(e.gain, true)}</span>` : '';
          const del = e.manual ? `<button class="icon-btn sm" data-act="pf-del-trade" data-id="${A.esc(e.tradeId)}" aria-label="Delete transaction">${icon('trash')}</button>` : '';
          return `<div class="event ${e.kind}">
            <div class="event-date">${day(e.date)}</div>
            <div class="event-main"><span class="card-title">${A.esc(t.title)}</span><span class="card-meta">${A.esc(t.qty)}${t.flags ? ` · ${A.esc(t.flags)}` : ''}</span></div>
            <div class="pay-side"><span class="pay-amount">${t.amount}</span>${gain}</div>${del}
          </div>`;
        }).join('')}</div>
      </section>`)}
    </div></div>`;
  A.view.querySelectorAll('[data-stock-tab]').forEach(b => b.addEventListener('click', () => {
    A.ls.set('pfStockTab', b.dataset.stockTab);
    A.view.querySelectorAll('[data-stock-tab]').forEach(x => { const on = x === b; x.setAttribute('aria-pressed', on); x.setAttribute('aria-selected', on); });
    A.view.querySelectorAll('[data-stock-panel]').forEach(x => { x.hidden = x.dataset.stockPanel !== b.dataset.stockTab; });
  }));
  A.view.querySelectorAll('.fx-info').forEach(b => b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', open);
    document.getElementById(b.getAttribute('aria-controls')).hidden = !open;
  }));
}

/* ---------- reconcile ---------- */

const WHY = {
  qty: 'Quantity differs, and no published rights issue or IPO explains it.',
  cost: 'Quantity matches but the cost differs.',
  missing: 'In the holdings file but not in any tradebook or published allotment. Likely bought in a year with no tradebook, or transferred in.',
  extra: 'The tradebooks show units the broker no longer lists. A sale or redemption may be missing, or an allotment may still be pending.',
};

// Indian financial years with no trades at all, between the first trade and the
// holdings date. A year can be genuinely quiet, so these are only pointers.
function quietYears(trades, asOf) {
  const fy = date => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  const years = new Set(trades.map(t => fy(t.date)));
  if (!years.size) return [];
  const out = [];
  for (let y = Math.min(...years); y <= fy(asOf); y++) {
    if (!years.has(y)) out.push(`FY${y}-${String(y + 1).slice(2)}`);
  }
  return out;
}

// What a share with no recorded cost is valued at: what you paid on average
// for the rest of the holding, else today's price so it shows no gain.
const fallbackCost = x => (x.avg > 0 ? x.avg : x.close);

function reconcileView(r) {
  const account = accountById(r.id);
  const c = computed(account);
  const file = holdingsOf(account.id);
  if (!c.recon) {
    A.view.innerHTML = `${hero('Reconcile', account.name, accountPath(account.id))}<div class="scroll"><div class="empty">${icon('file')}<p>Load the broker's holdings file to compare it with the tradebooks.</p></div></div>`;
    return;
  }
  const bad = c.recon.filter(x => x.status !== 'ok');
  const good = c.recon.length - bad.length;
  const fixes = A.S.portfolioActions.filter(a => a.accountId === account.id);
  const quiet = quietYears(A.S.trades.filter(t => t.accountId === account.id && t.kind !== 'mf'), file.asOf);
  // A quiet year only matters if a fund doesn't add up.
  const fundGap = bad.some(x => file.rows.some(h => h.kind === 'mf' && baseSymbol(h.symbol) === x.symbol) || c.lines.some(l => l.symbol === x.symbol && l.mutualFund));
  const quietFunds = fundGap ? quietYears(A.S.trades.filter(t => t.accountId === account.id && t.kind === 'mf'), file.asOf) : [];
  const acted = [...c.positions.values()].filter(p => systemNotes(p).length).sort((a, b) => a.symbol.localeCompare(b.symbol));
  const done = acted.filter(p => noteFor(account.id, p.symbol)?.reviewed).length;
  const orphans = [...c.positions.values()].filter(p => p.unmatched > EPS);
  const noCost = file.rows.every(h => !h.avg);
  A.view.innerHTML = `${hero('Reconcile', `${good} of ${c.recon.length} match · holdings as on ${day(file.asOf)}`, accountPath(account.id))}
    <div class="scroll"><div class="pay-page">
      <div class="status" id="pf-status">${statusLine()}</div>
      ${job.running ? '<p class="muted">Wait for splits and dividends to finish loading: until then many stocks look wrong.</p>' : ''}
      ${noCost ? `<p class="muted">This broker's holdings file has no cost, so only quantities are compared.</p>` : ''}
      ${quiet.length ? `<div class="banner">${icon('alert')}<span>No trades found for ${quiet.join(', ')}. If you traded then, load those tradebooks before matching.</span></div>` : ''}
      ${quietFunds.length ? `<div class="banner">${icon('alert')}<span>No mutual fund orders found for ${quietFunds.join(', ')}. If you invested then, load those reports before matching.</span></div>` : ''}
      ${orphans.length ? `<section class="panel"><h2>Sells with no matching buy (${orphans.length})</h2>
        <p class="muted">The buys are not in any tradebook, so these sells are left out of realized gains.</p>
        <div class="rows">${orphans.map(p => `<a class="sub pf-account" href="${accountPath(account.id)}/h/${encodeURIComponent(p.symbol)}"><span class="sub-main"><span class="sub-text"><span class="card-title">${A.esc(p.symbol)}</span><span class="card-meta">${qtyText(p.unmatched)} sold without a buy</span></span></span></a>`).join('')}</div>
      </section>` : ''}
      ${bad.length ? `<section class="panel">
        <div class="panel-head"><h2>Differences (${bad.length})</h2><button class="btn sm primary" data-act="pf-match-all" data-id="${account.id}"${job.running ? ' disabled' : ''}>Match broker for all</button></div>
        <div class="rows">${bad.map(x => `<div class="sub pay-row"><div class="sub-main"><span class="sub-text">
            <a class="card-title" href="${accountPath(account.id)}/h/${encodeURIComponent(x.symbol)}">${A.esc(x.symbol)}</a>${stockChips(account, x.symbol)}
            <span class="card-meta">Tradebooks ${qtyText(x.qty)} at ${money(x.avg)} · Broker ${qtyText(x.fileQty)}${x.fileAvg ? ` at ${money(x.fileAvg)}` : ''}</span>
            <span class="card-meta">${WHY[x.status]}</span>
            ${noteFor(account.id, x.symbol)?.comment ? `<span class="card-meta">Your note: ${A.esc(noteFor(account.id, x.symbol).comment)}</span>` : ''}
          </span></div>
          <div class="pf-actions">
            <button class="btn sm" data-act="pf-match" data-id="${account.id}" data-symbol="${A.esc(x.symbol)}"${job.running ? ' disabled' : ''}>Match broker</button>
            ${[['rights', 'Rights / IPO'], ['transfer', 'Broker Transfer'], ['other', 'Other']].map(([kind, label]) => `<button class="btn sm" data-act="pf-allot" data-kind="${kind}" data-id="${account.id}" data-symbol="${A.esc(x.symbol)}">${label}</button>`).join('')}
          </div>
        </div>`).join('')}</div>
      </section>` : `<section class="panel"><h2>All holdings match</h2><p class="muted">Quantity and cost per share agree with the broker's file.</p></section>`}
      ${acted.length ? `<details class="panel pf-details"><summary>System notes on stock actions (${done} of ${acted.length} reviewed)</summary>
        <div class="rows">${acted.map(p => `<div class="pf-acted"><a class="card-title" href="${accountPath(account.id)}/h/${encodeURIComponent(p.symbol)}">${A.esc(p.symbol)}</a>${stockChips(account, p.symbol)}${reviewBlock(account, p.symbol, p)}</div>`).join('')}</div>
      </details>` : ''}
      ${fixes.length ? `<section class="panel"><h2>Your overrides (${fixes.length})</h2>
        <div class="rows">${fixes.map(f => `<div class="sub pay-row"><div class="sub-main"><span class="sub-text"><span class="card-title">${A.esc(f.symbol)}</span><span class="card-meta">${f.type === 'allot'
          ? A.esc(entryText(f))
          : `Set to ${qtyText(f.qty)}${f.avg != null ? ` at ${money(f.avg)}` : f.price ? `, added shares at ${money(f.price)}` : ''} on ${day(f.date)}`}</span></span></div>
          <button class="btn sm" data-act="pf-unmatch" data-id="${f.id}">Remove</button></div>`).join('')}</div></section>` : ''}
    </div></div>`;
}

// A form in the shared dialog. Resolves to the form's values, or null.
function formDialog(title, fields, okLabel) {
  const d = A.$('#modal');
  d.className = 'modal';
  d.innerHTML = `<form method="dialog"><h2>${A.esc(title)}</h2>${fields}
    <div class="actions">
      <button value="ok" class="btn ok primary">${A.esc(okLabel)}</button>
      <button value="" class="btn ghost" formnovalidate>Cancel</button>
    </div></form>`;
  return new Promise(resolve => {
    const form = d.querySelector('form');
    // Saved on submit: a closed dialog's close event can arrive late, or be lost
    // when the next dialog takes over.
    form.addEventListener('submit', e => { if (e.submitter?.value) resolve(Object.fromEntries(new FormData(form))); });
    d.onclose = () => resolve(null);
    d.onclick = e => { if (e.target === d) d.close(''); };
    d.returnValue = '';
    d.showModal();
  });
}

async function reviewNote(account, symbol) {
  const p = computed(account).positions.get(symbol);
  const cur = noteFor(account.id, symbol);
  const system = p ? systemNotes(p) : [];
  const v = await formDialog(`Review ${symbol}`, `
    ${system.length ? `<ul class="pf-notes">${system.map(s => `<li>${A.esc(s)}</li>`).join('')}</ul>` : '<p>The system has no notes on this holding.</p>'}
    <label class="f"><span>Your comment</span><textarea name="comment" rows="3" maxlength="2000">${A.esc(cur?.comment)}</textarea></label>
    <label class="switch"><input type="checkbox" name="reviewed"${cur?.reviewed ? ' checked' : ''}><span>I have reviewed this</span></label>`, 'Save');
  if (!v) return;
  const note = { id: noteId(account.id, symbol), accountId: account.id, symbol, reviewed: v.reviewed === 'on', comment: v.comment.trim(), updatedAt: Date.now() };
  A.S.portfolioNotes = [...A.S.portfolioNotes.filter(n => n.id !== note.id), note];
  await A.persist('portfolioNotes', note);
  A.refresh();
}

const number = (name, label, value) => `<label class="f"><span>${label}</span><input name="${name}" type="number" min="0" step="any" required value="${value ?? ''}"></label>`;

// The form for one reconciling entry. `kind` is rights, transfer or other. A
// rights or IPO entry replaces the published terms, or records an issue they
// lack; transfers and others add up, as a holding can have several.
async function reconcileEntry(account, symbol, kind) {
  const c = computed(account);
  const line = c.recon?.find(x => x.symbol === symbol);
  const cur = kind === 'rights' ? c.positions.get(symbol)?.events.find(e => e.kind === 'allot' && /^(Rights|IPO)/.test(e.source)) : null;
  const gap = line ? +Math.abs(line.fileQty - line.qty).toFixed(3) : 0;
  const out = !!line && line.fileQty < line.qty;
  const date = cur?.date ?? holdingsOf(account.id)?.asOf ?? '';
  const way = (inLabel, outLabel) => `<label class="f"><span>Direction</span><select name="direction"><option value="in"${out ? '' : ' selected'}>${inLabel}</option><option value="out"${out ? ' selected' : ''}>${outLabel}</option></select></label>`;
  const dateField = label => `<label class="f"><span>${label}</span><input name="date" type="date" required value="${date}"></label>`;
  const comment = label => `<label class="f"><span>${label}</span><input name="note" maxlength="200"></label>`;
  const forms = {
    rights: [`Rights issue or IPO: ${symbol}`, `
      <label class="f"><span>Type</span><select name="issue"><option value="rights">Rights issue</option><option value="ipo"${cur?.source === ISSUE_LABEL.ipo ? ' selected' : ''}>IPO allotment</option></select></label>
      ${number('qty', 'Shares allotted, in the units of that date', cur?.qty ?? (gap || ''))}
      ${number('price', 'Price per share', cur?.price)}
      ${dateField('Allotment date')}${comment('Comment')}`],
    transfer: [`Broker transfer: ${symbol}`, `
      ${way('Transferred in', 'Transferred out')}
      <label class="f"><span>Other broker</span><input name="party" maxlength="80" placeholder="e.g. ICICI Direct"></label>
      ${number('qty', 'Shares, in the units of that date', gap || '')}
      ${number('price', 'Cost per share', '')}
      ${dateField('Date bought, to keep the holding period, or date moved')}${comment('Comment')}
      <p>A transfer out takes the shares and their cost away, with no gain or loss.</p>`],
    other: [`Other: ${symbol}`, `
      ${way('Shares added', 'Shares removed')}
      ${number('qty', 'Shares, in the units of that date', gap || '')}
      ${number('price', 'Price per share', '')}
      ${dateField('Date')}${comment('What happened')}
      <p>Removing shares at a price above zero counts as a sale, with a realized gain or loss.</p>`],
  };
  const v = await formDialog(...forms[kind], 'Save');
  if (!v) return;
  const t = Date.now();
  const action = {
    id: A.uid(), accountId: account.id, type: 'allot', issue: v.issue ?? kind, direction: v.direction ?? 'in', party: v.party?.trim() ?? '',
    symbol, date: v.date, qty: Number(v.qty), price: Number(v.price), avg: null, note: v.note.trim(), createdAt: t, updatedAt: t,
  };
  if (kind === 'rights') {
    const old = A.S.portfolioActions.filter(a => a.accountId === account.id && a.type === 'allot' && a.symbol === symbol && (a.issue === 'rights' || a.issue === 'ipo'));
    for (const a of old) await db.del('portfolioActions', a.id);
    A.S.portfolioActions = A.S.portfolioActions.filter(a => !old.includes(a));
  }
  A.S.portfolioActions.push(action);
  await A.persist('portfolioActions', action);
  // Entering the details is the review, so they show in holdings straight away.
  const cur2 = noteFor(account.id, symbol);
  const note = { id: noteId(account.id, symbol), accountId: account.id, symbol, comment: cur2?.comment ?? '', reviewed: true, updatedAt: t };
  A.S.portfolioNotes = [...A.S.portfolioNotes.filter(n => n.id !== note.id), note];
  await A.persist('portfolioNotes', note);
  invalidate();
  A.refresh();
}

async function matchBroker(account, items) {
  const asOf = holdingsOf(account.id).asOf;
  const t = Date.now();
  const added = items.map(x => ({
    id: A.uid(), accountId: account.id, type: 'adjust', symbol: x.symbol, date: asOf,
    qty: x.fileQty, avg: x.fileAvg || null, price: x.price ?? fallbackCost(x),
    note: x.fileAvg ? 'Matched to the broker' : 'Matched to the broker, cost estimated', createdAt: t, updatedAt: t,
  }));
  const replaced = A.S.portfolioActions.filter(a => a.accountId === account.id && a.type === 'adjust' && items.some(x => x.symbol === a.symbol));
  for (const a of replaced) await db.del('portfolioActions', a.id);
  A.S.portfolioActions = [...A.S.portfolioActions.filter(a => !replaced.includes(a)), ...added];
  await db.putMany('portfolioActions', added);
  A.markDirty();
  invalidate();
  A.toast(`Matched ${A.plural(added.length, 'holding')} to the broker`);
  A.refresh();
}

/* ---------- add a transaction ---------- */

function tradeView(r) {
  const account = accountById(r.id);
  const back = accountPath(account.id);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  A.view.innerHTML = `
    <header class="topbar">${A.upButton(back)}<div class="titles"><h1>Add transaction</h1><p>${A.esc(account.name)}</p></div>${A.menuButton}</header>
    <div class="scroll"><form class="pay-form" id="pf-trade" novalidate>
      <label class="f wide"><span>${account.kind === 'mf' ? 'Fund name' : account.kind === 'crypto' ? 'Coin symbol' : 'Symbol'}</span><input name="symbol" required maxlength="120" placeholder="${account.kind === 'mf' ? 'e.g. Parag Parikh Flexi Cap Fund - Direct Plan' : account.kind === 'crypto' ? 'e.g. BTC' : 'e.g. INFY'}" autocomplete="off"></label>
      <label class="f"><span>Type</span><select name="side"><option value="buy">Buy</option><option value="sell">Sell</option>${account.kind === 'crypto' ? '<option value="out">Sent out</option>' : ''}</select></label>
      <label class="f"><span>Date</span><input name="date" type="date" required max="${today}" value="${today}"></label>
      <label class="f"><span>Quantity</span><input name="qty" type="number" inputmode="decimal" min="0.00000001" step="any" required></label>
      <label class="f"><span>Price per unit</span><input name="price" type="number" inputmode="decimal" min="0" step="any" required></label>
      <label class="f wide"><span>Note (optional)</span><input name="note" maxlength="80" placeholder="e.g. Moved from another broker. Use the date and cost of the original buy." autocomplete="off"></label>
      <div class="f-actions wide"><button class="btn primary" type="submit">Add transaction</button><a class="btn ghost" href="${back}">Cancel</a></div>
    </form></div>`;
  const form = A.$('#pf-trade');
  form.elements.side.addEventListener('change', e => { form.elements.price.required = e.target.value !== 'out'; });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form));
    const symbol = d.symbol.trim();
    if (!symbol) return A.toast('Enter a symbol.');
    const trade = {
      id: A.uid(), accountId: account.id, manual: true, isin: '', exchange: '', series: '', tradeId: '', time: '',
      symbol: account.kind === 'mf' ? symbol : symbol.toUpperCase(), date: d.date, side: d.side, qty: Number(d.qty), price: Number(d.price) || 0, note: d.side === 'out' ? `Sent out${d.note.trim() ? `: ${d.note.trim()}` : ''}` : d.note.trim(), updatedAt: Date.now(),
    };
    A.S.trades.push(trade);
    await A.persist('trades', trade);
    invalidate();
    A.toast('Transaction added');
    A.go(back, true);
    refreshMarket();
  });
}

/* ---------- actions ---------- */

async function accountMenu(id) {
  const account = accountById(id);
  const pick = await A.choose(account.name, [
    { icon: 'upload', label: 'Load tradebooks and holdings files' },
    { icon: 'plus', label: 'Add a transaction' },
    { icon: 'check', label: 'Reconcile with the broker' },
    { icon: 'download', label: 'Export PDF' },
    { icon: 'download', label: 'Export Excel' },
    { icon: 'edit', label: 'Edit name, ignored tickers and visibility' },
    { icon: 'trash', label: 'Delete account', danger: true },
  ]);
  if (pick === 0) return A.$('#pf-files')?.click();
  if (pick === 1) return A.go(`${accountPath(id)}/trade`);
  if (pick === 2) return A.go(`${accountPath(id)}/reconcile`);
  if (pick === 3) return exportPdf(id);
  if (pick === 4) return exportExcel(id);
  const k = pick == null ? null : pick - 5;
  if (k === 0) return editBroker(id);
  if (k === 1) {
    const trades = A.S.trades.filter(t => t.accountId === id);
    if (!await A.confirmDlg(`Delete “${account.name}”?`, `Its ${A.plural(trades.length, 'trade')} and holdings file are removed from this device. This cannot be undone.`, 'Delete')) return;
    for (const t of trades) await db.del('trades', t.id);
    for (const a of A.S.portfolioActions.filter(x => x.accountId === id)) await db.del('portfolioActions', a.id);
    for (const c of A.S.earnContracts.filter(x => x.accountId === id)) await db.del('earnContracts', c.id);
    A.S.earnContracts = A.S.earnContracts.filter(c => c.accountId !== id);
    for (const f of A.S.brokerFees.filter(x => x.accountId === id)) await db.del('brokerFees', f.id);
    A.S.brokerFees = A.S.brokerFees.filter(f => f.accountId !== id);
    for (const store of ['fnoTrades', 'fnoStatements', 'fnoStrategies']) {
      for (const x of A.S[store].filter(y => y.accountId === id)) await db.del(store, x.id);
      A.S[store] = A.S[store].filter(y => y.accountId !== id);
    }
    for (const x of A.S.transfers.filter(y => y.fromAccountId === id || y.toAccountId === id)) await db.del('transfers', x.id);
    A.S.transfers = A.S.transfers.filter(x => x.fromAccountId !== id && x.toAccountId !== id);
    for (const n of A.S.portfolioNotes.filter(x => x.accountId === id)) await db.del('portfolioNotes', n.id);
    A.S.portfolioNotes = A.S.portfolioNotes.filter(n => n.accountId !== id);
    await db.del('brokerHoldings', id);
    await db.del('brokerAccounts', id);
    A.S.trades = A.S.trades.filter(t => t.accountId !== id);
    A.S.portfolioActions = A.S.portfolioActions.filter(a => a.accountId !== id);
    A.S.brokerHoldings = A.S.brokerHoldings.filter(h => h.id !== id);
    A.S.brokerAccounts = A.S.brokerAccounts.filter(a => a.id !== id);
    A.markDirty();
    invalidate();
    A.toast('Account deleted');
    A.go(HOME, true);
  }
}

export async function portfolioAction(b) {
  const { act, id, symbol } = b.dataset;
  switch (act) {
    case 'pf-menu': return accountMenu(id);
    case 'pf-home-menu': return homeMenu();
    case 'pf-edit-broker': return editBroker(id);
    case 'pf-show-hidden': A.ls.set('pfShowHidden', !showHidden()); return A.refresh();
    case 'pf-load': return A.$('#pf-files')?.click();
    case 'pf-yb-clear': case 'pf-yb-auto': case 'pf-yb-apply': case 'pf-yb-undo': case 'pf-yb-undo-all': case 'pf-yb-export': case 'pf-yb-export-one': case 'pf-yb-mode': case 'pf-yb-datetol': case 'pf-yb-ignore': case 'pf-yb-unignore': return bucketsAction(b, A, bucketSources);
    case 'pf-fno-review': return reviewFnoStrategy(id);
    case 'pf-refresh': return refreshMarket(true);
    case 'pf-repo-sync': return syncRepoData(true).then(n => { A.toast(n ? `Loaded ${A.plural(n, 'year file')} from the app's copy` : 'The app\'s copy is already loaded'); redraw(); if (A.S.route?.page === 'data') dataView(); });
    case 'pf-backup': return saveBackup();
    case 'pf-backup-full': return saveBackup(true);
    case 'pf-info': return showSource(id);
    case 'pf-export': return exportPdf(id);
    case 'pf-excel': return exportExcel(id);
    case 'pf-period': {
      A.ls.set('pfChangePeriod', id);
      if (id === 'all') fillAllStarts();
      const top = A.$('.scroll')?.scrollTop ?? 0;
      A.refresh();
      if (A.$('.scroll')) A.$('.scroll').scrollTop = top;
      return undefined;
    }
    case 'pf-privacy':
      A.ls.set('pfPrivate', !isPrivate());
      return A.refresh();
    case 'pf-columns': return chooseColumns();
    case 'pf-table-view': {
      A.ls.set('pfTableView', id);
      const scroller = A.$('.scroll');
      const top = scroller?.scrollTop ?? 0;
      A.refresh();
      if (A.$('.scroll')) A.$('.scroll').scrollTop = top;
      return undefined;
    }
    case 'pf-link': return linkTransfer(id);
    case 'pf-unlink':
      A.S.transfers = A.S.transfers.filter(x => x.id !== id);
      await db.del('transfers', id);
      A.markDirty();
      invalidate();
      return A.refresh();
    case 'pf-tax-edit': return editTaxInputs(Number(id));
    case 'pf-fees':
      R.broker = id;
      return A.go(`${HOME}/reports/fees`);
    case 'pf-note': return reviewNote(accountById(id), symbol);
    case 'pf-allot': return reconcileEntry(accountById(id), symbol, b.dataset.kind);
    case 'pf-match': {
      const account = accountById(id);
      const x = computed(account).recon.find(i => i.symbol === symbol);
      if (x.fileAvg || x.fileQty <= x.qty) return matchBroker(account, [x]);
      const typed = await A.ask(`Cost per share for ${qtyText(x.fileQty - x.qty)} added ${symbol}`, String(+fallbackCost(x).toFixed(2)), 'Cost per share');
      if (typed == null) return;
      const price = Number(typed);
      if (!(price >= 0)) return A.toast('Enter a cost per share.');
      return matchBroker(account, [{ ...x, price }]);
    }
    case 'pf-match-all': {
      const account = accountById(id);
      const items = computed(account).recon.filter(x => x.status !== 'ok');
      const estimated = items.some(x => !x.fileAvg && x.fileQty > x.qty);
      const cost = estimated ? ' The broker gives no cost, so added shares use your average cost, or today\'s price if there is none. Their gains are estimates.' : '';
      if (!await A.confirmDlg('Match broker for all?', `${A.plural(items.length, 'holding')} will take the broker's quantity and cost.${cost} You can remove any of them later.`, 'Match all', false)) return;
      return matchBroker(account, items);
    }
    case 'pf-unmatch':
      A.S.portfolioActions = A.S.portfolioActions.filter(a => a.id !== id);
      await db.del('portfolioActions', id);
      A.markDirty();
      invalidate();
      return A.refresh();
    case 'pf-del-trade':
      if (!await A.confirmDlg('Delete transaction?', 'This cannot be undone.', 'Delete')) return;
      A.S.trades = A.S.trades.filter(t => t.id !== id);
      await db.del('trades', id);
      A.markDirty();
      invalidate();
      return A.go(accountPath(A.S.route.id), true);
  }
}

export function portfolioView(r) {
  // First, so the kept list is in place before the page draws.
  refreshLabels();
  shown = (r.id && accountById(r.id)?.currency) || CONFIG.currency;
  mergedPage = r.page === 'consolidated';
  if (r.page === 'add') addView();
  else if (mergedPage) consolidatedView();
  else if (r.page === 'reports' || r.page === 'analysis' || r.page === 'fundamental') reportsView(r);
  else if (r.page === 'transfers') transfersView();
  else if (r.page === 'buckets') bucketsView(r, { A, hero, stat, sources: bucketSources });
  else if (r.page === 'index') indexView(r);
  else if (r.page === 'data') dataView();
  else if (r.page === 'imports') importsView();
  else if (r.page === 'disclosure') disclosureView();
  else if (r.page === 'account') accountView(r);
  else if (r.page === 'stock') stockView(r);
  else if (r.page === 'reconcile') reconcileView(r);
  else if (r.page === 'trade') tradeView(r);
  else homeView(r);
  // The strip's indices load at most once an hour, whenever a page showing it opens.
  if (A.$('.pf-tickers')) refreshTickers();
  // The member lists feed both the Index grouping and Asset type's stock sub-groups.
  if (['index', 'asset'].includes(groupKey())) refreshMembers();
  if (!A.S.brokerAccounts.length || !firstVisit) return;
  // Once per launch: picks up a stale market, or a load cut short by closing the app.
  firstVisit = false;
  const unnamed = accounts().some(a => computed(a).held.some(l => !l.name || (l.group === 'Stocks' && l.marketCap == null)));
  if (unnamed || Date.now() - A.ls.get('pfQuotedAt', 0) > QUOTE_MAX_AGE) refreshMarket();
  else syncRepoData().then(n => { if (n) redraw(); refreshEvents(); });
}

// Data arrived from a backup, so earlier results no longer hold.
export const portfolioChanged = invalidate;
