// Keeps the public data copy in data/public up to date, for the scheduled jobs.
//
//   node scripts/update-public-data.mjs weekly [--months 3]
//   node scripts/update-public-data.mjs rebuild
//   node scripts/update-public-data.mjs labels
//
// The copy has one file a market a year. Both modes work from the ticker lists in
// data/public/tickers, one a market.
// weekly reads only the year files that hold the last few months, downloads those
// months again and rewrites just those files. Older years are left alone.
// rebuild reads every file, downloads the full history of each listed ticker,
// sorts the Indian stocks by the Nifty index that holds them, and rewrites the
// copy. It runs monthly.
// labels writes the F&O and surveillance lists of the whole market, each trading day.
// Nothing is written unless every file passes the privacy
// check in public-data.js, and a file is left alone when only its time would change.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicFiles, applyPublicFiles, checkPublicFiles, marketOf, TICKER_KIND, INDIA_GROUPS } from '../js/public-data.js';
import { LABELS_KIND } from '../js/stock-labels.js';
import { backupSources } from '../js/disclosures.js';
import { monthlyPrices, stockEvents, monthEndValuations, indexMembers, stockLabels, BENCHMARKS } from '../js/market.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'public');
const GAP_MS = 1200;
const NSE_INDICES = { nifty50: 'Nifty 50', next50: 'Nifty Next 50', mid150: 'Nifty Midcap 150', small250: 'Nifty Smallcap 250', micro250: 'Nifty Microcap 250', nifty500: 'Nifty 500' };
// The member lists the app's Index grouping reads, kept under IX:members.
const APP_MEMBERS = ['nifty50', 'next50', 'mid150'];

const arg = name => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] ?? '' : '';
};
const mode = process.argv[2];
const monthsBack = Math.min(24, Math.max(1, Number(arg('months')) || 3));

const wait = ms => new Promise(r => setTimeout(r, ms));
const round = v => Number(v.toFixed(4));
const monthKey = d => d.toISOString().slice(0, 7);
const shift = (key, n) => {
  const [y, m] = key.split('-').map(Number);
  const t = y * 12 + m - 1 + n;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
};
const full = p => path.join(DIR, ...p.split('/'));
const readText = p => { try { return fs.readFileSync(full(p), 'utf8').trimEnd(); } catch { return null; } };
const withoutTime = text => { const { exportedAt, ...rest } = JSON.parse(text); return JSON.stringify(rest); };

// Paths under the copy's folder, with forward slashes.
function listFiles() {
  if (!fs.existsSync(DIR)) return [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  return walk(DIR).map(f => path.relative(DIR, f).split(path.sep).join('/'));
}

/* ---------- ticker lists ---------- */

// Tickers are written as the market names them: INFY, AAPL, BTC, nifty50.
const TICKER_FILES = {
  'india-stocks': lists => ({ groups: lists.india }),
  'us-stocks': lists => ({ tickers: lists.us }),
  crypto: lists => ({ tickers: lists.crypto }),
  'mutual-funds': lists => ({ funds: lists.funds }),
  indices: lists => ({ tickers: lists.indices }),
};

function readTickers() {
  const read = market => { const text = readText(`tickers/${market}.json`); return text ? JSON.parse(text) : null; };
  const files = Object.fromEntries(Object.keys(TICKER_FILES).map(m => [m, read(m)]));
  if (Object.values(files).some(f => !f)) return null;
  const problems = checkPublicFiles(Object.keys(files).map(m => ({ path: `tickers/${m}.json`, text: readText(`tickers/${m}.json`) })));
  if (problems.length) throw new Error(`The ticker lists failed the privacy check:\n${problems.join('\n')}`);
  return {
    india: Object.fromEntries(INDIA_GROUPS.map(g => [g, files['india-stocks'].groups?.[g] ?? []])),
    groupedAt: files['india-stocks'].groupedAt,
    us: files['us-stocks'].tickers ?? [],
    crypto: files.crypto.tickers ?? [],
    funds: files['mutual-funds'].funds ?? [],
    indices: files.indices.tickers ?? [],
  };
}

// The first ticker lists, from what the copy already holds.
function tickersFromCopy(records, series) {
  const sorted = set => [...set].sort();
  const india = new Set(), us = new Set(), crypto = new Set(), funds = [];
  for (const key of [...records.keys(), ...series.keys()]) {
    const market = marketOf(key, records.get(key));
    if (key.startsWith('EP:')) india.add(key.slice(3));
    else if (market === 'india-stocks') india.add(key);
    else if (market === 'us-stocks') us.add(key.slice(3));
    else if (market === 'crypto') crypto.add(key.slice(3));
    else if (market === 'mutual-funds' && records.get(key)?.schemeCode) funds.push({ code: records.get(key).schemeCode, name: key });
  }
  return {
    india: { ...Object.fromEntries(INDIA_GROUPS.map(g => [g, []])), others: sorted(india) },
    us: sorted(us), crypto: sorted(crypto),
    funds: funds.sort((a, b) => a.name.localeCompare(b.name)),
    indices: Object.keys(BENCHMARKS),
  };
}

const indiaTickers = lists => Object.values(lists.india).flat();

// Each Indian stock goes in the narrowest index that holds it, else others.
function regroup(lists, members) {
  const all = [...new Set(indiaTickers(lists))].sort();
  const groups = Object.fromEntries(INDIA_GROUPS.map(g => [g, []]));
  for (const t of all) groups[INDIA_GROUPS.find(g => g === 'others' || members[g]?.includes(t))].push(t);
  return groups;
}

const tickerFiles = lists => Object.entries(TICKER_FILES).map(([market, body]) => ({
  path: `tickers/${market}.json`,
  text: JSON.stringify({ kind: TICKER_KIND, market, ...(market === 'india-stocks' ? { groupedAt: lists.groupedAt } : {}), ...body(lists) }, null, 2),
}));

/* ---------- downloads ---------- */

let tried = 0, failed = 0;
async function attempt(label, fn) {
  tried++;
  try { return await fn(); } catch (e) { failed++; console.warn(`${label}: ${e.message}`); return null; } finally { await wait(GAP_MS); }
}
function giveUpIfMostFailed(since) {
  console.log(`Fetched ${tried - failed} of ${tried} series and event lists from ${since}.`);
  if (tried && failed > tried / 2) throw new Error('More than half the downloads failed, so the copy was left as it was');
}
const stockKeys = lists => [...indiaTickers(lists).map(t => ({ key: t, symbol: t, us: false })), ...lists.us.map(t => ({ key: `US:${t}`, symbol: t, us: true }))];

/* ---------- writing ---------- */

// Writes the files whose data changed, and the manifest with them. removed says files
// were deleted, so the manifest is written even if nothing else changed.
function save(files, manifest, now, removed = false) {
  const changed = files.filter(f => { const old = readText(f.path); return old == null || (f.path.startsWith('tickers/') ? old !== f.text : withoutTime(old) !== withoutTime(f.text)); });
  if (!changed.length && !removed) { console.log('Nothing changed, so data/public was left as it was.'); return; }
  const out = [...changed, { path: 'manifest.json', text: JSON.stringify({ ...manifest, exportedAt: now.toISOString() }, null, 2) }];
  const problems = checkPublicFiles(out);
  if (problems.length) throw new Error(`Privacy check failed, so nothing was written:\n${problems.slice(0, 20).join('\n')}`);
  for (const { path: p, text } of out) {
    fs.mkdirSync(path.dirname(full(p)), { recursive: true });
    fs.writeFileSync(full(p), `${text}\n`);
  }
  console.log(`Wrote ${changed.length} changed files, and the manifest.`);
}

/* ---------- weekly: recent months only ---------- */

async function weekly() {
  const lists = readTickers();
  if (!lists) throw new Error('There are no ticker lists in data/public/tickers yet: run the rebuild first');
  const now = new Date();
  const current = monthKey(now);
  const since = shift(current, -monthsBack);
  const months = [];
  for (let k = since; k <= current; k = shift(k, 1)) months.push(k);

  // Only the year files the window touches are read, and only those can change.
  const open = new Map();
  const fileOf = (market, month) => {
    const year = month.slice(0, 4);
    const p = `${market}/${year}.json`;
    if (!open.has(p)) {
      const text = readText(p);
      open.set(p, text ? JSON.parse(text) : { kind: 'superapp-public-data', market, year, exportedAt: now.toISOString(), sources: backupSources(market), prices: {}, dividends: {}, splits: {}, quotes: {} });
    }
    return open.get(p);
  };
  // Sets a value in place, so unchanged keys keep their order; an empty one is removed.
  const put = (group, key, value) => {
    if (value == null || (Array.isArray(value) && !value.length)) delete group[key];
    else if (JSON.stringify(group[key]) !== JSON.stringify(value)) group[key] = value;
  };
  // One month's candle, under its symbol in that year's file.
  const putPrice = (market, key, month, candle) => {
    const prices = fileOf(market, month).prices;
    const old = prices[key] ?? {};
    if (JSON.stringify(old[month]) === JSON.stringify(candle)) return;
    prices[key] = Object.fromEntries(Object.entries({ ...old, [month]: candle }).sort(([a], [b]) => a.localeCompare(b)));
  };

  for (const id of lists.indices) {
    if (!BENCHMARKS[id]) { console.warn(`${id}: not a benchmark the app tracks`); continue; }
    const fresh = await attempt(`IX:${id}`, async () => {
      const m = await monthlyPrices(BENCHMARKS[id][1], `${since}-01`, 'index');
      if (!m || !Object.keys(m).length) throw new Error('no prices');
      return m;
    });
    for (const [m, [o, c]] of Object.entries(fresh ?? {})) if (m >= since) putPrice('indices', `IX:${id}`, m, [round(o), round(c)]);
  }

  // Splits and dividends in the window are downloaded again and replace the window's
  // part of each year file; earlier events in the same year stay.
  const inWindow = row => row.date.slice(0, 7) >= since;
  for (const { key, symbol, us } of stockKeys(lists)) {
    const events = await attempt(`${key} events`, () => stockEvents(symbol, `${since}-01`, us));
    if (!events) continue;
    const market = us ? 'us-stocks' : 'india-stocks';
    for (const year of [...new Set(months.map(m => m.slice(0, 4)))]) {
      const f = fileOf(market, `${year}-01`);
      for (const field of ['dividends', 'splits']) {
        const kept = (f[field][key] ?? []).filter(r => !inWindow(r));
        const fresh = events[field].filter(r => inWindow(r) && r.date.startsWith(year));
        put(f[field], key, [...kept, ...fresh].sort((a, b) => a.date.localeCompare(b.date)));
      }
    }
  }

  // Month-end index P/E and P/B, for ended months in the window that lack them.
  for (const m of months.filter(m => m < current && !fileOf('indices', m).prices['IX:pe:nifty50']?.[m])) {
    const closes = await monthEndValuations(m).catch(() => null);
    if (!closes) { console.warn(`Index P/E ${m}: no NSE file`); continue; }
    for (const [id, name] of Object.entries(NSE_INDICES)) {
      const row = closes.get(name);
      if (row?.pe != null) putPrice('indices', `IX:pe:${id}`, m, [round(row.pe), round(row.pb ?? 0)]);
    }
  }

  giveUpIfMostFailed(since);
  const isEmpty = d => !['prices', 'dividends', 'splits', 'quotes'].some(k => Object.keys(d[k]).length);
  const files = [...open].filter(([p, d]) => readText(p) != null || !isEmpty(d)).map(([p, d]) => ({ path: p, text: JSON.stringify({ ...d, exportedAt: now.toISOString() }) }));
  const manifest = JSON.parse(readText('manifest.json'));
  manifest.files = [...new Set([...manifest.files, ...files.map(f => f.path)])].sort((a, b) => a.localeCompare(b));
  save(files, manifest, now);
}

/* ---------- monthly: everything again ---------- */

async function rebuild() {
  const existing = listFiles().filter(p => /^[a-z-]+\/\d{4}\.json$/.test(p));
  const { market, priceMonths } = applyPublicFiles(existing.map(p => JSON.parse(readText(p))), [], []);
  const records = new Map(market.map(m => [m.symbol, m]));
  const series = new Map(priceMonths.map(m => [m.symbol, m]));
  const lists = readTickers() ?? tickersFromCopy(records, series);
  const now = new Date();

  // Index levels, from each index's first month in the copy.
  for (const id of lists.indices) {
    if (!BENCHMARKS[id]) { console.warn(`${id}: not a benchmark the app tracks`); continue; }
    const key = `IX:${id}`;
    const old = series.get(key)?.months ?? {};
    const start = Object.keys(old).sort()[0] ?? '2000-01';
    const fresh = await attempt(key, async () => {
      const m = await monthlyPrices(BENCHMARKS[id][1], `${start}-01`, 'index');
      if (!m || !Object.keys(m).length) throw new Error('no prices');
      return m;
    });
    if (fresh) series.set(key, { symbol: key, months: { ...old, ...Object.fromEntries(Object.entries(fresh).filter(([m]) => m >= start)) }, at: Date.now() });
  }

  // Every split and dividend, for each listed stock, from the earliest one the copy
  // holds (the app asks from its first purchase), or from 2000 for a new ticker.
  for (const { key, symbol, us } of stockKeys(lists)) {
    const old = records.get(key) ?? { symbol: key };
    const from = [...(old.splits ?? []), ...(old.dividends ?? [])].map(e => e.date).sort()[0] ?? '2000-01-01';
    const events = await attempt(`${key} events`, () => stockEvents(symbol, from, us));
    if (events) records.set(key, { ...old, splits: events.splits, dividends: events.dividends, eventsAt: Date.now() });
  }

  // Month-end index P/E and P/B don't change once a month ends, so only gaps are filled.
  // They start with the index levels, so a first rebuild fills them all.
  const pe = series.get('IX:pe:nifty50')?.months ?? {};
  const first = [...Object.keys(pe), ...Object.keys(series.get('IX:nifty50')?.months ?? {})].sort()[0];
  if (first) {
    for (let k = first; k < monthKey(now); k = shift(k, 1)) {
      if (pe[k]) continue;
      const closes = await monthEndValuations(k).catch(() => null);
      if (!closes) { console.warn(`Index P/E ${k}: no NSE file`); continue; }
      for (const [id, name] of Object.entries(NSE_INDICES)) {
        const row = closes.get(name);
        if (row?.pe == null) continue;
        const old = series.get(`IX:pe:${id}`) ?? { symbol: `IX:pe:${id}`, months: {}, at: 0 };
        series.set(old.symbol, { ...old, months: { ...old.months, [k]: [row.pe, row.pb ?? 0] } });
      }
    }
  }

  // Index rebalances: sort the Indian stocks by today's Nifty members, and keep the
  // app's member lists current. If NSE can't be reached, the old groups stay.
  const members = await indexMembers(INDIA_GROUPS.filter(g => g !== 'others')).catch(() => ({}));
  if (INDIA_GROUPS.every(g => g === 'others' || members[g])) {
    lists.india = regroup(lists, members);
    lists.groupedAt = now.toISOString().slice(0, 10);
    const rec = records.get('IX:members') ?? { symbol: 'IX:members', name: 'Nifty index members', price: 0 };
    records.set('IX:members', { ...rec, members: Object.fromEntries(APP_MEMBERS.map(g => [g, members[g]])), quotedAt: Date.now() });
  } else console.warn('Nifty member lists: not all could be read, so the groups were left as they were');

  giveUpIfMostFailed('the start');
  const [manifestFile, ...files] = publicFiles([...records.values()], [...series.values()], now.toISOString());
  const manifest = JSON.parse(manifestFile.text);
  const keep = new Set([...files.map(f => f.path), 'manifest.json', ...tickerFiles(lists).map(f => f.path)]);
  const stale = listFiles().filter(p => !keep.has(p) && !p.startsWith('labels/'));
  for (const p of stale) fs.rmSync(full(p));
  if (stale.length) console.log(`Removed ${stale.length} files no longer produced.`);
  save([...files, ...tickerFiles(lists)], manifest, now, stale.length > 0);
}

/* ---------- each trading day: F&O and surveillance lists ---------- */

async function labels() {
  const file = { path: 'labels/india-stocks.json', text: `{"kind":"${LABELS_KIND}","market":"india-stocks",${labelsBody(await stockLabels())}}` };
  if (readText(file.path) === file.text) { console.log('Nothing changed.'); return; }
  const problems = checkPublicFiles([file]);
  if (problems.length) throw new Error(`Privacy check failed, so nothing was written:\n${problems.slice(0, 20).join('\n')}`);
  fs.mkdirSync(path.dirname(full(file.path)), { recursive: true });
  fs.writeFileSync(full(file.path), `${file.text}\n`);
  console.log('Wrote the F&O and surveillance lists.');
}
// A line a stock, so each day's commit shows just what changed.
const labelsBody = ({ asOf, fno, surveillance }) => `"asOf":"${asOf}",\n"fno":${JSON.stringify(fno)},\n"surveillance":{\n${Object.entries(surveillance).map(([s, codes]) => `${JSON.stringify(s)}:${JSON.stringify(codes)}`).join(',\n')}\n}`;

const run = { weekly, rebuild, labels }[mode];
if (!run) {
  console.error('Usage: node scripts/update-public-data.mjs weekly [--months 3] | rebuild | labels');
  process.exit(2);
}
run().catch(e => {
  console.error(e.message);
  process.exit(1);
});
