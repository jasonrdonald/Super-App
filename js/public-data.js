// Public market data as files: a folder for each market and a file for each
// year. Nothing here is personal, though the tickers show what you've followed.

import { LABELS_KIND, MEASURES } from './stock-labels.js';
import { BACKUP_FILES, backupSources } from './disclosures.js';

const PUBLIC_MARKETS = Object.fromEntries(BACKUP_FILES.map(f => [f.id, f.label]));

const KIND = 'superapp-public-data';
const isMonth = s => /^\d{4}-\d{2}$/.test(s);
const isYear = s => /^\d{4}$/.test(s);
const byDate = rows => [...rows].sort((a, b) => a.date.localeCompare(b.date));
const round = v => Number(v.toFixed(4));

export function marketOf(symbol, rec) {
  if (symbol.startsWith('US:')) return 'us-stocks';
  if (symbol.startsWith('CR:')) return 'crypto';
  if (symbol.startsWith('FX:')) return 'fx';
  if (symbol.startsWith('IX:')) return 'indices';
  if (symbol.startsWith('EP:')) return 'india-stocks';
  return rec?.schemeCode || /[^A-Z0-9&_.-]/.test(symbol) ? 'mutual-funds' : 'india-stocks';
}

// Split-adjusted prices shift whenever a stock splits, so older months take on the
// new units, worked out from a month's open, which is fixed once that month starts.
export function mergeMonths(old, fresh, since) {
  const recent = Object.entries(fresh).filter(([k]) => k >= since);
  const shared = recent.map(([k]) => k).filter(k => old[k]).sort()[0];
  const ratio = shared ? fresh[shared][0] / old[shared][0] : 1;
  const scale = Math.abs(ratio - 1) > 0.02 ? ratio : 1;
  const out = Object.fromEntries(Object.entries(old).map(([k, [o, c]]) => [k, [o * scale, c * scale]]));
  recent.forEach(([k, v]) => { out[k] = v; });
  return out;
}

export function publicFiles(market, priceMonths, exportedAt) {
  const buckets = new Map();
  const bucket = (name, year) => {
    const path = `${name}/${year}.json`;
    if (!buckets.has(path)) buckets.set(path, { kind: KIND, market: name, year, exportedAt, sources: backupSources(name), prices: {}, dividends: {}, splits: {}, quotes: {} });
    return buckets.get(path);
  };
  const push = (group, symbol, row) => { (group[symbol] ??= []).push(row); };
  const records = new Map(market.map(m => [m.symbol, m]));
  for (const rec of market) {
    const name = marketOf(rec.symbol, rec);
    const { symbol, splits, dividends, eventsAt, ...quote } = rec;
    byDate(splits ?? []).forEach(s => push(bucket(name, s.date.slice(0, 4)).splits, symbol, s));
    byDate(dividends ?? []).forEach(d => push(bucket(name, d.date.slice(0, 4)).dividends, symbol, d));
    if (Object.keys(quote).length) bucket(name, new Date(rec.quotedAt ?? exportedAt).toISOString().slice(0, 4)).quotes[symbol] = quote;
  }
  // Prices sit under each symbol by month: { "2026-01": [open, close], ... }.
  for (const { symbol, months } of priceMonths) {
    const name = marketOf(symbol, records.get(symbol));
    for (const [month, [open, close]] of Object.entries(months).sort(([a], [b]) => a.localeCompare(b))) {
      (bucket(name, month.slice(0, 4)).prices[symbol] ??= {})[month] = [round(open), round(close)];
    }
  }
  const files = [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([path, data]) => ({ path, text: JSON.stringify(data) }));
  const sources = Object.fromEntries(BACKUP_FILES.map(f => [f.id, backupSources(f.id)]));
  const manifest = { kind: `${KIND}-manifest`, exportedAt, sources, files: files.map(f => f.path) };
  return [{ path: 'manifest.json', text: JSON.stringify(manifest, null, 2) }, ...files];
}

/* ---------- the copy kept in the app's own repository ---------- */

// Kept by scheduled jobs, and served with the app, so Hybrid mode only
// downloads recent months. The repository is public, so only these fields may appear.
export const REPO_PATH = 'data/public/';
const FILE_FIELDS = ['kind', 'market', 'year', 'exportedAt', 'sources', 'prices', 'dividends', 'splits', 'quotes'];
const MANIFEST_FIELDS = ['kind', 'exportedAt', 'sources', 'files'];
// The ticker lists the scheduled jobs work from, one a market, in tickers/<market>.json.
// Indian stocks are grouped by the narrowest Nifty index that holds them.
export const TICKER_KIND = 'superapp-public-tickers';
export const INDIA_GROUPS = ['nifty50', 'next50', 'mid150', 'small250', 'others'];
const TICKER_FIELDS = ['kind', 'market', 'groupedAt', 'groups', 'tickers', 'funds'];
const TICKER = /^[A-Za-z0-9&_.-]{1,30}$/;
const QUOTE_FIELDS = ['price', 'change', 'changePct', 'name', 'f', 'perf', 'quotedAt', 'coinId', 'schemeCode', 'starts', 'startsAt', 'longAt', 'allStart', 'allFrom', 'members'];
// Patterns that would mean something personal slipped in: an email address, an
// Indian PAN, or a run of nine or more digits such as an account or phone number.
const PERSONAL = [/[\w.+-]+@[\w-]+\.[\w.]+/, /\b[A-Z]{5}\d{4}[A-Z]\b/, /\d{9,}/];

// Lists what's wrong with a set of files before they're published, or nothing.
export function checkPublicFiles(files) {
  const problems = [];
  const strings = (v, out = []) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(x => strings(x, out));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { out.push(k); strings(x, out); });
    return out;
  };
  const markets = BACKUP_FILES.map(f => f.id).join('|');
  for (const { path, text } of files) {
    const bad = why => problems.push(`${path}: ${why}`);
    if (!new RegExp(`^(manifest\\.json|(${markets})/\\d{4}\\.json|tickers/(${markets})\\.json|labels/india-stocks\\.json)$`).test(path)) { bad('unexpected file name'); continue; }
    let data;
    try { data = JSON.parse(text); } catch { bad('not JSON'); continue; }
    if (path.startsWith('labels/')) {
      const extra = Object.keys(data).filter(k => !['kind', 'market', 'asOf', 'fno', 'surveillance'].includes(k));
      if (extra.length) bad(`unexpected fields ${extra.join(', ')}`);
      if (data.kind !== LABELS_KIND || !/^\d{4}-\d{2}-\d{2}$/.test(data.asOf ?? '')) bad('not a labels file');
      const flagged = Object.entries(data.surveillance ?? {});
      if (!Array.isArray(data.fno) || [...data.fno, ...flagged.map(([s]) => s)].some(s => typeof s !== 'string' || !TICKER.test(s))) bad('a list holds something other than tickers');
      if (flagged.some(([, codes]) => Object.entries(codes).some(([k, v]) => !MEASURES[k] || !Number.isInteger(v)))) bad('malformed surveillance measures');
      continue;
    }
    if (path.startsWith('tickers/')) {
      const extra = Object.keys(data).filter(k => !TICKER_FIELDS.includes(k));
      if (extra.length) bad(`unexpected fields ${extra.join(', ')}`);
      const odd = Object.keys(data.groups ?? {}).filter(g => !INDIA_GROUPS.includes(g));
      if (odd.length) bad(`unknown groups ${odd.join(', ')}`);
      const lists = [...Object.values(data.groups ?? {}), ...(data.tickers === undefined ? [] : [data.tickers])];
      if (lists.some(l => !Array.isArray(l) || l.some(t => typeof t !== 'string' || !TICKER.test(t)))) bad('a ticker list holds something other than tickers');
      if (data.funds !== undefined && (!Array.isArray(data.funds) || data.funds.some(f => !Number.isInteger(f?.code) || typeof f.name !== 'string' || Object.keys(f).length !== 2))) bad('malformed funds');
      const hit = strings(data).find(s => PERSONAL.some(p => p.test(s)));
      if (hit) bad(`text that looks personal: ${hit.slice(0, 40)}`);
      continue;
    }
    const extra = Object.keys(data).filter(k => !(path === 'manifest.json' ? MANIFEST_FIELDS : FILE_FIELDS).includes(k));
    if (extra.length) bad(`unexpected fields ${extra.join(', ')}`);
    for (const [symbol, quote] of Object.entries(data.quotes ?? {})) {
      const odd = Object.keys(quote).filter(k => !QUOTE_FIELDS.includes(k));
      if (odd.length) bad(`${symbol} has unexpected quote fields ${odd.join(', ')}`);
    }
    const year = path.match(/(\d{4})\.json$/)?.[1];
    if (path !== 'manifest.json' && data.year !== year) bad('the year inside does not match the file name');
    for (const [symbol, months] of Object.entries(data.prices ?? {})) {
      const ok = months && typeof months === 'object' && !Array.isArray(months)
        && Object.entries(months).every(([m, c]) => isMonth(m) && m.startsWith(year) && Array.isArray(c) && c.length === 2 && c.every(Number.isFinite));
      if (!ok) bad(`${symbol} has a malformed price`);
    }
    for (const [group, keys] of [['dividends', ['date', 'amount']], ['splits', ['date', 'num', 'den']]]) {
      for (const [symbol, rows] of Object.entries(data[group] ?? {})) {
        if (!Array.isArray(rows) || rows.some(r => Object.keys(r).some(k => !keys.includes(k)))) bad(`${symbol} has malformed ${group}`);
      }
    }
    const hit = strings(data).find(s => PERSONAL.some(p => p.test(s)));
    if (hit) bad(`text that looks personal: ${hit.slice(0, 40)}`);
  }
  return problems;
}

// The repository copy, or null when there is none. Only files the manifest lists are read.
// Files are only read when the copy is newer than since.
export async function loadRepoFiles({ since = 0, base = REPO_PATH, get = url => fetch(url, { cache: 'no-cache' }) } = {}) {
  const res = await get(`${base}manifest.json`);
  if (!res.ok) return null;
  const manifest = await res.json();
  if (manifest?.kind !== `${KIND}-manifest` || !Array.isArray(manifest.files)) return null;
  const exportedAt = Date.parse(manifest.exportedAt) || 0;
  if (exportedAt <= since) return { exportedAt, files: 0, parsed: [] };
  const paths = manifest.files.filter(p => /^[a-z-]+\/\d{4}\.json$/.test(p));
  const parsed = [];
  for (let i = 0; i < paths.length; i += 12) {
    const batch = await Promise.all(paths.slice(i, i + 12).map(p => get(`${base}${p}`).then(r => (r.ok ? r.json() : null)).catch(() => null)));
    parsed.push(...batch.filter(Boolean));
  }
  return { exportedAt, files: paths.length, parsed };
}

// Newer files win. An older file only fills months and events missing here, so
// restoring an old backup can't undo newer data. Returns only what changed.
// With keepAge, data keeps its age, so the app still downloads recent months as
// if nothing had loaded: the repository copy only stands in for older ones.
export function applyPublicFiles(parsed, market, priceMonths, { keepAge = false } = {}) {
  const records = new Map(market.map(m => [m.symbol, m]));
  const series = new Map(priceMonths.map(m => [m.symbol, m]));
  const startAt = new Map(priceMonths.map(m => [m.symbol, m.at]));
  const changed = { market: new Map(), priceMonths: new Map() };
  const recordOf = symbol => {
    const rec = { ...(changed.market.get(symbol) ?? records.get(symbol) ?? { symbol }) };
    changed.market.set(symbol, rec);
    return rec;
  };
  const dated = (rec, field, rows, at) => {
    const newer = at >= (records.get(rec.symbol)?.eventsAt ?? 0);
    const kept = (rec[field] ?? []).filter(x => !(newer && rows.some(r => r.date === x.date)));
    rec[field] = [...kept, ...rows.filter(r => !kept.some(x => x.date === r.date))];
    if (!keepAge) rec.eventsAt = Math.max(rec.eventsAt ?? 0, at);
  };
  let used = 0;
  for (const file of parsed) {
    if (file?.kind !== KIND || !isYear(file.year) || !PUBLIC_MARKETS[file.market]) continue;
    used++;
    const at = Date.parse(file.exportedAt) || 0;
    for (const [symbol, months] of Object.entries(file.prices ?? {})) {
      if (!months || typeof months !== 'object') continue;
      const rec = { ...(changed.priceMonths.get(symbol) ?? series.get(symbol) ?? { symbol, months: {}, at: 0 }) };
      rec.months = { ...rec.months };
      for (const [month, candle] of Object.entries(months)) {
        if (!isMonth(month) || !Array.isArray(candle) || candle.length !== 2 || !candle.every(Number.isFinite)) continue;
        if (at >= (startAt.get(symbol) ?? 0) || !rec.months[month]) rec.months[month] = candle;
      }
      if (!keepAge) rec.at = Math.max(rec.at, at);
      changed.priceMonths.set(symbol, rec);
    }
    for (const [symbol, rows] of Object.entries(file.dividends ?? {})) dated(recordOf(symbol), 'dividends', rows, at);
    for (const [symbol, rows] of Object.entries(file.splits ?? {})) dated(recordOf(symbol), 'splits', rows, at);
    for (const [symbol, quote] of Object.entries(file.quotes ?? {})) {
      const rec = recordOf(symbol);
      if (!rec.quotedAt || (quote.quotedAt ?? 0) >= rec.quotedAt) Object.assign(rec, quote);
      if (!keepAge) rec.eventsAt = Math.max(rec.eventsAt ?? 0, at);
    }
  }
  return { used, market: [...changed.market.values()], priceMonths: [...changed.priceMonths.values()] };
}

// One row a market for the Data sources page.
export function publicSummary(market, priceMonths) {
  const records = new Map(market.map(m => [m.symbol, m]));
  const rows = Object.fromEntries(Object.entries(PUBLIC_MARKETS).map(([id, label]) => [id, { id, label, symbols: 0, withHistory: 0, first: '', last: '', quotedAt: 0, months: new Set() }]));
  for (const m of market) {
    const row = rows[marketOf(m.symbol, m)];
    row.symbols++;
    row.quotedAt = Math.max(row.quotedAt, m.quotedAt ?? 0);
    [...(m.splits ?? []), ...(m.dividends ?? [])].forEach(x => row.months.add(x.date.slice(0, 7)));
    if (m.quotedAt) row.months.add(new Date(m.quotedAt).toISOString().slice(0, 7));
  }
  for (const { symbol, months } of priceMonths) {
    const keys = Object.keys(months).sort();
    if (!keys.length || /^(IX:pe|EP):/.test(symbol)) continue;
    const row = rows[marketOf(symbol, records.get(symbol))];
    row.withHistory++;
    keys.forEach(k => row.months.add(k));
    if (!row.first || keys[0] < row.first) row.first = keys[0];
    if (keys.at(-1) > row.last) row.last = keys.at(-1);
  }
  return Object.values(rows).map(({ months, ...row }) => ({ ...row, files: months.size }));
}

/* ---------- zip: for browsers that can't write to a folder ---------- */

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = bytes => {
  let c = ~0;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
};

const le = (...fields) => {
  const out = new Uint8Array(fields.reduce((n, [, size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
};

// Stored, not compressed, which keeps this small and needs no library.
export function zipFiles(files, root) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const { path, text } of files) {
    const name = enc.encode(`${root}/${path}`);
    const data = enc.encode(text);
    const crc = crc32(data);
    const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const head = le([0x04034b50, 4], ...common);
    parts.push(head, name, data);
    central.push(le([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    offset += head.length + name.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  return new Blob([...parts, ...central, le([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2])], { type: 'application/zip' });
}
