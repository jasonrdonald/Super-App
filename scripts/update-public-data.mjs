// Refreshes the public data copy in data/public, for the weekly scheduled job.
// It reads the files already there, downloads the last few months of prices,
// splits and dividends for the same tickers, and writes the files back. Nothing
// is written unless every file passes the privacy check in public-data.js.
//
//   node scripts/update-public-data.mjs [--months 3] [--add "US:AAPL,INFY"]
//
// --add takes new tickers: an NSE symbol, US:<symbol>, CR:<coin> or IX:<index id>.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicFiles, applyPublicFiles, checkPublicFiles, mergeMonths } from '../js/public-data.js';
import { monthlyPrices, stockEvents, fundMonths, monthEndValuations, BENCHMARKS } from '../js/market.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'public');
const GAP_MS = 1200;
const NSE_INDICES = { nifty50: 'Nifty 50', next50: 'Nifty Next 50', mid150: 'Nifty Midcap 150', small250: 'Nifty Smallcap 250', micro250: 'Nifty Microcap 250', nifty500: 'Nifty 500' };

const arg = name => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] ?? '' : '';
};
const monthsBack = Math.min(24, Math.max(1, Number(arg('months')) || 3));
const added = arg('add').split(',').map(s => s.trim()).filter(s => /^((US|CR):)?[A-Z0-9&_.-]+$|^IX:[a-z0-9]+$/.test(s));

const wait = ms => new Promise(r => setTimeout(r, ms));
const monthKey = d => d.toISOString().slice(0, 7);
const shift = (key, n) => {
  const [y, m] = key.split('-').map(Number);
  const t = y * 12 + m - 1 + n;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
};

// Paths under the copy's folder, with forward slashes.
function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  return walk(dir).map(f => path.relative(dir, f).split(path.sep).join('/'));
}

function readFiles() {
  return listFiles(DIR).filter(p => p.endsWith('.json')).map(p => ({ path: p, text: fs.readFileSync(path.join(DIR, ...p.split('/')), 'utf8') }));
}

// How a series is fetched, from its key, or null for ones this job leaves alone:
// yearly EPS, index P/E (done separately) and the market strip's live levels.
function sourceOf(key, rec) {
  if (/^(EP|IX:pe|IX:live|IX:sectorpe|FX):?/.test(key)) return null;
  if (key.startsWith('IX:')) return BENCHMARKS[key.slice(3)] ? { kind: 'index', symbol: BENCHMARKS[key.slice(3)][1] } : null;
  if (key.startsWith('US:')) return { kind: 'us', symbol: key.slice(3), events: true };
  if (key.startsWith('CR:')) return { kind: 'crypto', symbol: key.slice(3) };
  if (rec?.schemeCode) return { kind: 'fund', code: rec.schemeCode };
  return /^[A-Z0-9&_-]+$/.test(key) ? { kind: 'stock', symbol: key, events: true } : null;
}

async function main() {
  const existing = readFiles();
  const { market, priceMonths } = applyPublicFiles(existing.map(f => JSON.parse(f.text)), [], []);
  const records = new Map(market.map(m => [m.symbol, m]));
  const series = new Map(priceMonths.map(m => [m.symbol, m]));
  for (const key of added) if (!series.has(key)) series.set(key, { symbol: key, months: {}, at: 0 });

  const now = new Date();
  const since = shift(monthKey(now), -monthsBack);
  let tried = 0, failed = 0;
  // Monthly open and close, for each series the copy already keeps.
  for (const [key, rec] of series) {
    const src = sourceOf(key, records.get(key));
    if (!src) continue;
    const fresh = !Object.keys(rec.months).length;
    tried++;
    try {
      const months = src.kind === 'fund' ? await fundMonths(src.code) : await monthlyPrices(src.symbol, fresh ? '2000-01-01' : `${since}-01`, src.kind);
      if (!months || !Object.keys(months).length) throw new Error('no prices');
      series.set(key, { symbol: key, months: fresh ? months : mergeMonths(rec.months, months, since), at: Date.now() });
    } catch (e) {
      failed++;
      console.warn(`${key}: ${e.message}`);
    }
    if (src.kind !== 'fund') await wait(GAP_MS);
  }

  // Splits and dividends, for every Indian and US stock in the copy. Events from
  // before the window are kept; the window is downloaded again and replaces them.
  const stocks = new Set([...records.keys(), ...added].filter(key => sourceOf(key, records.get(key))?.events));
  for (const key of stocks) {
    const src = sourceOf(key, records.get(key));
    const old = records.get(key) ?? { symbol: key };
    const fresh = !old.eventsAt && !old.splits && !old.dividends;
    tried++;
    try {
      const events = await stockEvents(src.symbol, fresh ? '2000-01-01' : `${since}-01`, src.kind === 'us');
      if (events) {
        const keep = list => (fresh ? [] : (list ?? []).filter(x => x.date < `${since}-01`));
        records.set(key, { ...old, splits: [...keep(old.splits), ...events.splits], dividends: [...keep(old.dividends), ...events.dividends], eventsAt: Date.now() });
      }
    } catch (e) {
      failed++;
      console.warn(`${key} events: ${e.message}`);
    }
    await wait(GAP_MS);
  }

  // Month-end index P/E and P/B, for months that have ended since the last run.
  const peKey = id => `IX:pe:${id}`;
  const have = series.get(peKey('nifty50'))?.months ?? {};
  const lastPe = Object.keys(have).sort().at(-1);
  if (lastPe) {
    for (let k = shift(lastPe, 1); k < monthKey(now); k = shift(k, 1)) {
      const closes = await monthEndValuations(k).catch(() => null);
      if (!closes) { console.warn(`Index P/E ${k}: no NSE file`); continue; }
      for (const [id, name] of Object.entries(NSE_INDICES)) {
        const row = closes.get(name);
        if (row?.pe == null) continue;
        const old = series.get(peKey(id)) ?? { symbol: peKey(id), months: {}, at: 0 };
        series.set(peKey(id), { ...old, months: { ...old.months, [k]: [row.pe, row.pb ?? 0] }, at: Date.now() });
      }
    }
  }

  console.log(`Fetched ${tried - failed} of ${tried} series and event lists from ${since}.`);
  if (tried && failed > tried / 2) throw new Error('More than half the tickers failed, so the copy was left as it was');

  const files = publicFiles([...records.values()], [...series.values()], now.toISOString());
  const problems = checkPublicFiles(files);
  if (problems.length) throw new Error(`Privacy check failed:\n${problems.slice(0, 20).join('\n')}`);

  // Leave a file alone when only its export time would change, so the weekly commit shows real
  // changes. The manifest takes the new time only when some file changed.
  const withoutTime = text => { const { exportedAt, ...rest } = JSON.parse(text); return JSON.stringify(rest); };
  const oldText = p => { try { return fs.readFileSync(path.join(DIR, ...p.split('/')), 'utf8').trimEnd(); } catch { return null; } };
  const same = (p, text) => { const old = oldText(p); return old != null && withoutTime(old) === withoutTime(text); };
  const isManifest = p => p === 'manifest.json';
  const changed = files.filter(({ path: p, text }) => !isManifest(p) && !same(p, text));
  const keep = new Set(files.map(f => f.path));
  const stale = listFiles(DIR).filter(p => !keep.has(p));
  for (const p of stale) fs.rmSync(path.join(DIR, ...p.split('/')));
  if (!changed.length && !stale.length && files.filter(f => isManifest(f.path)).every(f => same(f.path, f.text))) {
    console.log('Nothing changed, so data/public was left as it was.');
    return;
  }
  for (const { path: p, text } of files) {
    if (!isManifest(p) && !changed.some(c => c.path === p)) continue;
    const out = path.join(DIR, ...p.split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${text}\n`);
  }
  console.log(`Wrote ${changed.length} changed files of ${files.length - 1}, removed ${stale.length}, in data/public.`);
}

main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
