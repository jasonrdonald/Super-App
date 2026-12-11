// Yahoo Finance portfolios: the CSVs Yahoo exports, one file a portfolio, kept by
// hand from broker holdings. Each file is a bucket. Yahoo never applies splits,
// bonuses, mergers or renames, so each ticker is checked against what the brokers
// actually hold, and the lots against the brokers' own buys and sells.

import { parseCsv } from './xlsx.js';
import { baseSymbol } from './portfolio.js';

const EPS = 1e-6;

// 20250129 as 2025-01-29.
const isoOf = s => (/^\d{8}$/.test(String(s ?? '').trim()) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const num = s => (s === '' || s == null || Number.isNaN(Number(s)) ? null : Number(s));

// Yahoo writes a typed new line in a comment as the text "&#92;n".
const cleanComment = s => String(s ?? '').replace(/&#92;n|\\n/g, ' · ').replace(/\s+/g, ' ').trim().slice(0, 200);

// A file's rows: a dated row is a lot, bought or sold (Yahoo's SHORT is used for
// sales too); a row with no trade date only watches the ticker.
export function parseYahooCsv(text) {
  const [head, ...body] = parseCsv(text);
  const col = name => head?.findIndex(h => h.trim().toLowerCase() === name);
  const c = { symbol: col('symbol'), price: col('current price'), date: col('trade date'), buy: col('purchase price'), qty: col('quantity'), comment: col('comment'), type: col('transaction type') };
  if (c.symbol < 0 || c.date < 0 || c.qty < 0) throw new Error('it isn\'t a Yahoo Finance portfolio export, with Symbol, Trade Date and Quantity columns');
  const rows = [];
  for (const r of body) {
    const symbol = String(r[c.symbol] ?? '').trim();
    if (!symbol) continue;
    const date = isoOf(r[c.date]);
    const qty = num(r[c.qty]);
    const type = String(r[c.type] ?? '').trim().toUpperCase();
    rows.push({
      symbol, date, qty: date && qty ? Math.abs(qty) : 0, price: num(r[c.buy]) ?? 0,
      side: !date || !qty ? 'watch' : type === 'SELL' || type === 'SHORT' ? 'sell' : 'buy',
      quote: num(r[c.price]), comment: cleanComment(r[c.comment]),
    });
  }
  return rows;
}

// Where a Yahoo ticker trades, and the symbol the app knows it by.
export function yahooKey(symbol) {
  if (/^0P[0-9A-Z]+\.BO$/i.test(symbol)) return { market: 'MF', symbol };
  if (/=X$/i.test(symbol)) return { market: 'FX', symbol };
  let m = symbol.match(/^(.+)-(INR|USD)$/i);
  if (m) return { market: 'CR', symbol: m[1].toUpperCase() };
  m = symbol.match(/^(.+)\.(NS|BO)$/i);
  if (m) return { market: 'IN', symbol: baseSymbol(m[1].toUpperCase()) };
  return { market: 'US', symbol: symbol.toUpperCase().replace(/-/g, '.') };
}
export const keyOf = k => `${k.market}:${k.symbol}`;

// Splits and bonuses after a date multiply the shares Yahoo still shows as bought.
const factorAfter = (actions, date) => actions.filter(a => a.date > date).reduce((n, a) => n * a.ratio, 1);

const near = (a, b, days = 3) => Math.abs(Date.parse(a) - Date.parse(b)) <= days * 864e5;
const sameQty = (a, b) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.002);

// Lots by day, as Yahoo often holds a day's fills as one row. Shares moved in from
// another broker stay apart from that day's trades.
function byDay(list) {
  const m = new Map();
  for (const x of list) {
    const key = `${x.date}|${x.how ?? ''}`;
    const d = m.get(key) ?? { date: x.date, qty: 0, cost: 0, items: [] };
    d.qty += x.qty;
    d.cost += x.qty * (x.price ?? 0);
    d.items.push(x);
    m.set(key, d);
  }
  return [...m.values()].map(d => ({ ...d, price: d.qty ? d.cost / d.qty : 0 })).sort((a, b) => a.date.localeCompare(b.date));
}

// A lot noted as bought at Yes Securities, a broker since closed and moved.
export const isMoved = comment => /\byes\b/i.test(comment ?? '');

// The Yahoo lots, if any, whose quantities add up to a transfer.
function subsetSum(lots, qty) {
  const list = lots.slice(0, 12);
  for (let mask = 1; mask < 1 << list.length; mask++) {
    const pick = list.filter((_, i) => mask & (1 << i));
    if (sameQty(pick.reduce((n, l) => n + l.qty, 0), qty)) return pick;
  }
  return null;
}

// Pairs Yahoo's lots with the broker's by day and quantity, a few days either way.
export function matchLots(broker, yahoo) {
  const b = byDay(broker), y = byDay(yahoo);
  const used = new Set();
  const matched = [];
  const extra = [];
  for (const lot of y) {
    const hit = b.find(x => !used.has(x) && x.date === lot.date && sameQty(x.qty, lot.qty)) ?? b.find(x => !used.has(x) && near(x.date, lot.date) && sameQty(x.qty, lot.qty));
    if (hit) { used.add(hit); matched.push([lot, hit]); } else extra.push(lot);
  }
  // A lot typed in with another date still pairs on its quantity, within six weeks.
  for (const lot of [...extra]) {
    const hit = b.find(x => !used.has(x) && near(x.date, lot.date, 45) && sameQty(x.qty, lot.qty));
    if (hit) { used.add(hit); matched.push([lot, hit, 'date']); extra.splice(extra.indexOf(lot), 1); }
  }
  return { matched, missing: b.filter(x => !used.has(x)), extra };
}

// How many of one ticker's Yahoo buys line up with an app ticker's buys.
const overlap = (yahooBuys, appBuys) => matchLots(appBuys, yahooBuys).matched.length;

// Every ticker in the buckets and at the brokers, side by side. `sources` is each
// broker account's positions; `actions` the splits, bonuses, mergers and renames.
export function reconcileBuckets(buckets, sources) {
  const app = new Map();
  for (const src of sources) {
    for (const p of src.positions) {
      const line = src.lines.find(l => l.symbol === p.symbol);
      const market = src.market === 'IN' && line?.mutualFund ? 'MF' : src.market;
      const key = `${market}:${p.symbol}`;
      const e = app.get(key) ?? { key, market, symbol: p.symbol, name: line?.name || '', held: 0, value: 0, price: null, buys: [], sells: [], brokers: new Set(), heldAt: new Set(), actions: [], rate: src.rate ?? 1 };
      const held = p.lots.reduce((n, l) => n + l.qty, 0);
      e.held += held;
      if (held > EPS) e.heldAt.add(src.account.name);
      e.value += (line?.value ?? 0) * (src.rate ?? 1);
      if (line?.price != null) e.price = line.price;
      if (!e.name && line?.name) e.name = line.name;
      e.brokers.add(src.account.name);
      // Delivery trades only: an intraday round trip never reaches Yahoo, and coins
      // moved between your own wallets aren't trades. Shares that came from a merger,
      // demerger or rename count as bought on that day, as Yahoo needs them added.
      const add = (list, ev, qty, how) => { if (qty > EPS) list.push({ date: ev.date, qty, price: how ? 0 : ev.price ?? 0, broker: src.account.name, how }); };
      for (const ev of p.events) {
        const day = ev.qty - (ev.intraday || 0);
        if (ev.kind === 'buy') add(e.buys, ev, day);
        else if (ev.kind === 'sell') add(e.sells, ev, day);
        else if (ev.kind === 'allot') add(ev.qty > 0 ? e.buys : e.sells, ev, Math.abs(ev.qty), ev.qty < 0 ? 'out' : /^Broker transfer/.test(ev.source ?? '') ? 'transfer' : '');
        else if (ev.kind === 'adjust') add(ev.qty > 0 ? e.buys : e.sells, ev, Math.abs(ev.qty), 'adjust');
        else if (['merger', 'rename', 'demerger'].includes(ev.kind) && ev.from) add(e.buys, ev, ev.qty, ev.kind);
      }
      app.set(key, e);
    }
    for (const a of src.actions ?? []) {
      if (a.type !== 'split' && a.type !== 'bonus') continue;
      const market = src.market;
      const key = `${market}:${a.symbol}`;
      const list = (app.get(`actions:${key}`) ?? []);
      if (!list.some(x => x.date === a.date && x.ratio === a.num / a.den)) list.push({ date: a.date, ratio: a.num / a.den, type: a.type, note: a.note ?? '' });
      app.set(`actions:${key}`, list);
    }
  }
  const moves = new Map();
  for (const src of sources) for (const a of src.actions ?? []) if (a.type === 'merger' || a.type === 'rename') moves.set(`${src.market}:${a.symbol}`, a);

  // Yahoo's lots by ticker, each with its bucket.
  const yahoo = new Map();
  for (const b of buckets) {
    for (const r of b.rows) {
      const k = yahooKey(r.symbol);
      if (k.market === 'FX') continue;
      const key = keyOf(k);
      const e = yahoo.get(key) ?? { key, ...k, yahooSymbol: r.symbol, rows: [] };
      e.rows.push({ ...r, bucket: b.id, bucketName: b.name });
      yahoo.set(key, e);
    }
  }

  // A ticker Yahoo knows by another name, such as a fund's Morningstar code or a
  // renamed share, goes to the app ticker whose buys its lots match.
  const mapped = new Map();
  for (const [key, y] of yahoo) {
    if (app.has(key)) continue;
    const buys = y.rows.filter(r => r.side === 'buy');
    const sells = y.rows.filter(r => r.side === 'sell');
    const pool = [...app.values()].filter(e => e.key && e.market === y.market && !yahoo.has(e.key) && ![...mapped.values()].includes(e.key));
    const lots = buys.length ? buys : sells;
    let best = null, score = 0;
    for (const e of pool) {
      const s = overlap(lots, buys.length ? e.buys : e.sells);
      if (s > score) { best = e; score = s; }
    }
    if (best && (score >= 2 || lots.length === 1 || score / lots.length >= 0.5)) { mapped.set(key, best.key); continue; }
    // Failing that, the one ticker holding exactly what Yahoo shows.
    const net = buys.reduce((n, r) => n + r.qty, 0) - sells.reduce((n, r) => n + r.qty, 0);
    const same = net > EPS ? pool.filter(e => sameQty(e.held, net)) : [];
    if (same.length === 1) mapped.set(key, same[0].key);
  }

  const out = [];
  const keys = new Set([...[...yahoo.keys()].map(k => mapped.get(k) ?? k), ...[...app.keys()].filter(k => !k.startsWith('actions:'))]);
  for (const key of keys) {
    const ys = [...yahoo.values()].filter(y => (mapped.get(y.key) ?? y.key) === key);
    const rows = ys.flatMap(y => y.rows).filter(r => r.side !== 'watch');
    const e = app.get(key);
    // A bonus or split you added to Yahoo as its own row, near the day and at no
    // cost or so noted, is already there: it isn't applied again, and the row isn't
    // a trade to find at the broker.
    const adjRow = (r, a) => r.side === 'buy' && near(r.date, a.date, 10) && (r.price === 0 || /bonus|split/i.test(r.comment));
    const all = [...(app.get(`actions:${key}`) ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    const yRows = ys.flatMap(y => y.rows);
    const recorded = all.filter(a => yRows.some(r => adjRow(r, a)));
    const actions = all.filter(a => !recorded.includes(a));
    const signed = r => (r.side === 'sell' ? -r.qty : r.qty);
    const yQty = rows.reduce((n, r) => n + signed(r), 0);
    const yAdj = rows.reduce((n, r) => n + signed(r) * factorAfter(actions, r.date), 0);
    const held = e?.held ?? 0;
    if (!rows.length && held <= EPS) continue;
    const tol = Math.max(0.011, Math.abs(held) * 0.001);
    // Bonus ratios such as 1:3 leave fractions that the broker rounds down.
    const splitTol = Math.max(tol, actions.length && e?.market === 'IN' ? 0.999 : 0);
    const move = moves.get(key);
    let status;
    if (!rows.length) status = held > 1e-3 ? 'missing' : null;
    else if (move && Math.abs(yQty) > EPS) status = 'moved';
    else if (!e || !e.buys.length && held <= EPS) status = Math.abs(yQty) <= tol ? 'closed' : 'nobroker';
    else if (Math.abs(yQty - held) <= tol) status = Math.abs(held) <= tol ? 'closed' : 'ok';
    else if (actions.length && Math.abs(yAdj - held) <= splitTol) status = 'split';
    else if (held <= tol) status = 'sold';
    else status = 'diff';
    const base = actions.length && Math.abs(yAdj - held) < Math.abs(yQty - held) ? yAdj : yQty;
    if (!status) continue;
    const adjustments = rows.filter(r => recorded.some(a => adjRow(r, a)));
    const lots = e && rows.length && !['ok', 'closed', 'split'].includes(status) ? {
      buys: matchLots(e.buys, rows.filter(r => r.side === 'buy' && !adjustments.includes(r))),
      sells: matchLots(e.sells, rows.filter(r => r.side === 'sell')),
    } : null;
    // A buy and a sale of the same quantity, both missing from Yahoo and within three
    // months, were a round trip that never changed what you hold.
    if (lots) {
      // Shares moved in from a closed broker, such as Yes Securities, were bought
      // there: they pair with the Yahoo lots from that broker on their quantity
      // alone, however the dates and lots were typed.
      for (const tr of lots.buys.missing.filter(l => l.items.every(x => x.how === 'transfer'))) {
        const from = lots.buys.extra.filter(l => l.items.some(x => isMoved(x.comment)));
        const pick = subsetSum(from, tr.qty);
        if (!pick) continue;
        lots.buys.missing.splice(lots.buys.missing.indexOf(tr), 1);
        pick.forEach(l => lots.buys.extra.splice(lots.buys.extra.indexOf(l), 1));
        (lots.moved ??= []).push([tr, pick]);
      }
      for (const buy of [...lots.buys.missing]) {
        const sale = lots.sells.missing.find(s => s.date >= buy.date && near(s.date, buy.date, 92) && sameQty(s.qty, buy.qty));
        if (!sale) continue;
        lots.buys.missing.splice(lots.buys.missing.indexOf(buy), 1);
        lots.sells.missing.splice(lots.sells.missing.indexOf(sale), 1);
        (lots.roundTrips ??= []).push([buy, sale]);
      }
    }
    const y0 = ys[0];
    out.push({
      key, market: e?.market ?? y0?.market, symbol: e?.symbol ?? y0?.symbol, name: e?.name ?? '',
      yahooSymbols: [...new Set(ys.map(y => y.yahooSymbol))], mappedFrom: ys.filter(y => mapped.has(y.key)).map(y => y.yahooSymbol),
      buckets: [...new Set(rows.map(r => r.bucketName))], rows,
      yahooQty: yQty, yahooAdj: yAdj, held, delta: status === 'split' ? held - yQty : held - base,
      // Only where the broker bears it out: Yahoo lots you already corrected stay as typed.
      applySplits: actions.length > 0 && (status === 'split' || status === 'diff' && base === yAdj && Math.abs(yAdj - yQty) > EPS), actions: actions.filter(a => rows.some(r => r.date < a.date)), recorded, adjustments,
      move, status, lots, price: e?.price ?? rows.find(r => r.quote != null)?.quote ?? null, value: e?.value ?? 0,
      brokers: e ? [...e.brokers] : [], heldAt: e ? [...e.heldAt] : [],
      hints: [...new Set(rows.map(r => r.comment).filter(Boolean))],
    });
  }
  return out;
}

// One bucket's holdings: what Yahoo shows for each ticker, and what it should
// show once splits and bonuses after each lot are applied.
export function bucketHoldings(bucket, recon) {
  const byKey = new Map();
  for (const r of bucket.rows) {
    if (r.side === 'watch') continue;
    const k = yahooKey(r.symbol);
    if (k.market === 'FX') continue;
    const rec = recon.find(x => x.yahooSymbols.includes(r.symbol));
    const key = rec?.key ?? keyOf(k);
    const h = byKey.get(key) ?? { key, symbol: r.symbol, rec, qty: 0, adj: 0, cost: 0, bought: 0, rows: [] };
    const f = rec?.applySplits ? factorAfter(rec.actions, r.date) : 1;
    if (r.side === 'buy') {
      h.qty += r.qty; h.adj += r.qty * f; h.cost += r.qty * r.price; h.bought += r.qty;
    } else {
      // A sale takes its share of the cost at the average so far.
      const avg = h.qty > EPS ? h.cost / h.qty : 0;
      h.cost -= Math.min(r.qty, h.qty) * avg;
      h.qty -= r.qty; h.adj -= r.qty * f;
    }
    h.rows.push(r);
    byKey.set(key, h);
  }
  return [...byKey.values()].map(h => {
    const price = h.rec?.price ?? h.rows.find(r => r.quote != null)?.quote ?? null;
    const shown = price != null ? h.qty * price : null;
    const value = price != null ? h.adj * price : null;
    return { ...h, price, shown, value, gain: value != null && h.qty > EPS ? value - h.cost : null, avg: h.qty > EPS ? h.cost / h.qty : null };
  }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

export function cleanYahooBucket(x) {
  if (!x || typeof x.id !== 'string' || !Array.isArray(x.rows)) return null;
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  return {
    id: x.id.slice(0, 200), folder: String(x.folder ?? '').slice(0, 80), name: String(x.name ?? '').slice(0, 120) || 'Portfolio',
    rows: x.rows.filter(r => r && typeof r.symbol === 'string').map(r => ({
      symbol: r.symbol.slice(0, 40), date: isDate(r.date) ? r.date : null, qty: Number.isFinite(r.qty) ? r.qty : 0, price: Number.isFinite(r.price) ? r.price : 0,
      side: ['buy', 'sell', 'watch'].includes(r.side) ? r.side : 'watch', quote: Number.isFinite(r.quote) ? r.quote : null, comment: String(r.comment ?? '').slice(0, 200),
    })),
    loadedAt: Number.isFinite(x.loadedAt) ? x.loadedAt : Date.now(),
  };
}
