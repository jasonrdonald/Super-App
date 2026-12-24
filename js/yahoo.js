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
// `i` is each row's place in the file, so an export can keep every original row as
// it was and drop only the ones you chose to remove.
export function parseYahooFile(text) {
  const [head, ...body] = parseCsv(text.replace(/^﻿/, ''));
  const col = name => head?.findIndex(h => h.trim().toLowerCase() === name);
  const c = { symbol: col('symbol'), price: col('current price'), date: col('trade date'), buy: col('purchase price'), qty: col('quantity'), comment: col('comment'), type: col('transaction type') };
  if (c.symbol < 0 || c.date < 0 || c.qty < 0) throw new Error('it isn\'t a Yahoo Finance portfolio export, with Symbol, Trade Date and Quantity columns');
  const rows = [];
  body.forEach((r, i) => {
    const symbol = String(r[c.symbol] ?? '').trim();
    if (!symbol) return;
    const date = isoOf(r[c.date]);
    const qty = num(r[c.qty]);
    const type = String(r[c.type] ?? '').trim().toUpperCase();
    rows.push({
      i, symbol, date, qty: date && qty ? Math.abs(qty) : 0, price: num(r[c.buy]) ?? 0,
      side: !date || !qty ? 'watch' : type === 'SELL' || type === 'SHORT' ? 'sell' : 'buy',
      quote: num(r[c.price]), comment: cleanComment(r[c.comment]),
    });
  });
  return { head, raw: body.filter(r => r.length > 1 || r[0]), rows };
}
export const parseYahooCsv = text => parseYahooFile(text).rows;

// A bucket as Yahoo will have it once your changes are in: its own rows less the
// ones removed, plus the rows added.
export const effectiveRows = b => [...b.rows.filter(r => !(b.removed ?? []).some(x => x.i === r.i)).map(r => ({ ...r, ref: `r${r.i}` })), ...(b.added ?? []).map((r, k) => ({ ...r, ref: `a${k}` }))];

// The file to import back into Yahoo: the header and every original row exactly as
// exported, less those removed, then the added rows in the same columns. Yahoo
// writes plain LF lines and quotes only fields that need it.
export function toYahooCsv(b) {
  const head = b.head ?? ['Symbol', 'Current Price', 'Date', 'Time', 'Change', 'Open', 'High', 'Low', 'Volume', 'Trade Date', 'Purchase Price', 'Quantity', 'Commission', 'High Limit', 'Low Limit', 'Comment', 'Transaction Type'];
  const col = name => head.findIndex(h => h.trim().toLowerCase() === name);
  const cell = v => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const line = cells => cells.map(c => cell(String(c ?? ''))).join(',');
  const gone = new Set((b.removed ?? []).map(x => x.i));
  const number = v => (Number.isInteger(v) ? v.toFixed(1) : String(Number(v.toFixed(8))));
  const made = (b.added ?? []).map(r => {
    const c = head.map(() => '');
    c[col('symbol')] = r.symbol;
    c[col('trade date')] = r.date.replace(/-/g, '');
    c[col('purchase price')] = number(r.price);
    c[col('quantity')] = number(r.qty);
    if (col('comment') >= 0) c[col('comment')] = r.comment;
    if (col('transaction type') >= 0) c[col('transaction type')] = r.side === 'sell' ? 'SELL' : 'BUY';
    return c;
  });
  return [head, ...(b.raw ?? []).filter((_, i) => !gone.has(i)), ...made].map(line).join('\n');
}

// Coins Yahoo knows under another ticker. Its numbered IDs for coins whose short
// ticker another coin took, and renamed coins Yahoo has no rupee pair for, so
// your rows stay under the old ticker and count as the new coin.
export const YAHOO_COINS = { A36462: 'A', POL28321: 'POL', EOS: 'A', MATIC: 'POL' };

// Where a Yahoo ticker trades, and the symbol the app knows it by.
export function yahooKey(symbol) {
  if (/^0P[0-9A-Z]+\.BO$/i.test(symbol)) return { market: 'MF', symbol };
  if (/=X$/i.test(symbol)) return { market: 'FX', symbol };
  let m = symbol.match(/^(.+)-(INR|USD)$/i);
  if (m) { const coin = m[1].toUpperCase(); return { market: 'CR', symbol: YAHOO_COINS[coin] ?? coin }; }
  m = symbol.match(/^(.+)\.(NS|BO)$/i);
  if (m) return { market: 'IN', symbol: baseSymbol(m[1].toUpperCase()) };
  return { market: 'US', symbol: symbol.toUpperCase().replace(/-/g, '.') };
}
export const keyOf = k => `${k.market}:${k.symbol}`;

// Indian tickers the exchange renamed, which Yahoo keeps under the old name.
const RENAMED = { 'MCDOWELL-N': 'UNITDSPR', KOTAKNIFTY: 'NIFTY1' };

// The ticker a Yahoo row's shares trade under now: a known rename, or one your
// comment gives, such as "ticker changed to UNITDSPR".
export function renamedTo(row) {
  const k = yahooKey(row.symbol);
  if (k.market !== 'IN') return null;
  const base = row.symbol.replace(/\.(NS|BO)$/i, '').toUpperCase();
  const said = String(row.comment ?? '').match(/(?:ticker|symbol)\s+(?:changed|renamed)\s+to\s+([A-Za-z0-9&-]+)/i)?.[1]?.toUpperCase();
  const to = RENAMED[base] ?? said;
  return to && to !== base && baseSymbol(to) !== k.symbol ? baseSymbol(to) : null;
}

// Splits and bonuses after a date multiply the shares Yahoo still shows as bought.
const factorAfter = (actions, date) => actions.filter(a => a.date > date).reduce((n, a) => n * a.ratio, 1);
// The splits a bucket hasn't had entered yet.
const pendingIn = (actions, bucket) => actions.filter(a => !a.doneIn?.includes(bucket));

const near = (a, b, days = 3) => Math.abs(Date.parse(a) - Date.parse(b)) <= days * 864e5;
// Quantities within rounding: 0.002 of the lot, and up to 0.011 for shares typed to two
// places, but never more than 5% of the lot, so tiny crypto lots stay apart.
const sameQty = (a, b) => Math.abs(a - b) <= Math.max(Math.min(0.011, Math.abs(b) * 0.05), Math.abs(b) * 0.002);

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

// How a bucket is reconciled: in full, lot by lot (the default); by its total
// shares only, for a bucket kept with less care, such as rewards added as one
// row; or not at all, for a bucket kept only for its history.
export const MODES = { full: 'Every transaction', total: 'Total shares only', skip: "Don't reconcile" };
export const modeOf = b => (MODES[b?.mode] ? b.mode : 'full');
export const LEFT_OUT = "-";

// Every ticker in the buckets and at the brokers, side by side. `sources` is each
// broker account's positions; `actions` the splits, bonuses, mergers and renames.
export function reconcileBuckets(buckets, sources) {
  const app = new Map();
  const ignoredHeld = [];
  for (const src of sources) {
    for (const p of src.positions) {
      // A holding you chose to ignore at this broker, such as coins you never bought.
      if ((src.ignore ?? []).includes(p.symbol)) {
        const held = p.lots.reduce((n, l) => n + l.qty, 0);
        ignoredHeld.push({ key: `${src.market === 'IN' && src.lines.find(l => l.symbol === p.symbol)?.mutualFund ? 'MF' : src.market}:${p.symbol}`, symbol: p.symbol, held, broker: src.account.name, accountId: src.account.id, skipped: !!src.skipped?.includes(p.symbol) });
        continue;
      }
      const line = src.lines.find(l => l.symbol === p.symbol);
      const market = src.market === 'IN' && line?.mutualFund ? 'MF' : src.market;
      const key = `${market}:${p.symbol}`;
      const e = app.get(key) ?? { key, market, symbol: p.symbol, name: line?.name || '', held: 0, value: 0, price: null, buys: [], sells: [], openLots: [], brokers: new Set(), heldAt: new Set(), heldBy: {}, actions: [], rate: src.rate ?? 1 };
      const held = p.lots.reduce((n, l) => n + l.qty, 0);
      for (const l of p.lots) if (l.qty > EPS) e.openLots.push({ date: l.date, qty: l.qty, price: l.price, broker: src.account.name });
      e.held += held;
      if (held > EPS) e.heldBy[src.account.name] = (e.heldBy[src.account.name] ?? 0) + held;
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
        else if (['merger', 'rename'].includes(ev.kind) && ev.from && ev.qty > 0) {
          // A rename or merger moves the old ticker's shares across: Yahoo has them as
          // the buys you made under the old ticker, so those are carried over, at the
          // exchange ratio, rather than counted as new shares on the day.
          const old = src.positions.find(q => q.symbol === ev.from);
          const before = (old?.events ?? []).filter(x => x.date <= ev.date && ['buy', 'sell'].includes(x.kind));
          const net = before.reduce((n, x) => n + (x.kind === 'sell' ? -1 : 1) * (x.qty - (x.intraday || 0)), 0);
          if (net > EPS) {
            const k = ev.qty / net;
            for (const x of before) {
              const q = (x.qty - (x.intraday || 0)) * k;
              if (q > EPS) (x.kind === 'buy' ? e.buys : e.sells).push({ date: x.date, qty: q, price: (x.price ?? 0) / k, broker: src.account.name, how: '' });
            }
          } else add(e.buys, ev, ev.qty, ev.kind);
        } else if (ev.kind === 'demerger' && ev.from) add(e.buys, ev, ev.qty, ev.kind);
      }
      app.set(key, e);
    }
    for (const a of src.actions ?? []) {
      if (a.type !== 'split' && a.type !== 'bonus') continue;
      const market = src.market;
      const key = `${market}:${a.symbol}`;
      const list = (app.get(`actions:${key}`) ?? []);
      if (!list.some(x => x.date === a.date && x.ratio === a.num / a.den)) list.push({ date: a.date, ratio: a.num / a.den, num: a.num, den: a.den, type: a.type, note: a.note ?? '' });
      app.set(`actions:${key}`, list);
    }
  }
  const moves = new Map();
  for (const src of sources) for (const a of src.actions ?? []) if (a.type === 'merger' || a.type === 'rename') moves.set(`${src.market}:${a.symbol}`, a);

  // Buckets you skip stay out, and so do their tickers, with what they became.
  const live = buckets.filter(b => modeOf(b) !== 'skip');
  const skippedKeys = new Map();
  for (const b of buckets.filter(b => modeOf(b) === 'skip')) for (const r of effectiveRows(b)) {
    const k0 = yahooKey(r.symbol);
    if (k0.market === 'FX' || r.side === 'watch') continue;
    const to = renamedTo(r);
    const key = keyOf(to ? { market: k0.market, symbol: to } : k0);
    for (const k of [key, moves.get(key)?.to && `${k0.market}:${moves.get(key).to}`].filter(Boolean)) skippedKeys.set(k, [...new Set([...(skippedKeys.get(k) ?? []), b.name])]);
  }
  // Old entries Yahoo no longer has a price for, such as delisted, merged or
  // renamed shares, are left out; the list says which.
  const priced = new Set(), plain = new Map(), ownRows = new Set();
  for (const b of live) {
    for (const r of b.rows) { if (r.quote > 0) priced.add(r.symbol); plain.set(r.symbol, [...new Set([...(plain.get(r.symbol) ?? []), b.name])]); }
    for (const r of b.added ?? []) ownRows.add(r.symbol);
  }
  const aliased = s => { const m = s.match(/^(.+)-(INR|USD)$/i); return !!(m && YAHOO_COINS[m[1].toUpperCase()]); };
  const ignored = [...plain].filter(([s]) => !priced.has(s) && !ownRows.has(s) && !aliased(s)).map(([symbol, names]) => ({ symbol, buckets: names }));
  const ignoredSyms = new Set(ignored.map(x => x.symbol));
  const modeById = new Map(buckets.map(b => [b.id, modeOf(b)]));

  // Yahoo's lots by ticker, each with its bucket. Buckets you don't reconcile are
  // tried too: a ticker that matches counts as matching, and one that doesn't is
  // only listed as not reconciled.
  const yahoo = new Map();
  for (const b of buckets) {
    for (const r of effectiveRows(b)) {
      if (ignoredSyms.has(r.symbol)) continue;
      const k0 = yahooKey(r.symbol);
      if (k0.market === 'FX') continue;
      const to = renamedTo(r);
      const k = to ? { market: k0.market, symbol: to } : k0;
      const key = keyOf(k);
      if (ignoredHeld.some(x => x.key === key)) continue;
      const e = yahoo.get(key) ?? { key, ...k, yahooSymbol: r.symbol, rows: [] };
      // The ticker to write new rows under is the current one, not a renamed one.
      if (!to && e.renamedOnly !== false) { e.yahooSymbol = r.symbol; e.renamedOnly = false; } else if (to) e.renamedOnly ??= true;
      e.rows.push({ ...r, bucket: b.id, bucketName: b.name, ...(to ? { renamed: to } : {}) });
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

  const out = [], skipped = [], closedHeld = [];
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
    // A split row you added covers the bucket it is in; other buckets holding the
    // ticker before the date still need theirs.
    const withDone = all.map(a => ({ ...a, doneIn: [...new Set(yRows.filter(r => adjRow(r, a)).map(r => r.bucket))] }));
    const recorded = withDone.filter(a => a.doneIn.length);
    const actions = withDone.filter(a => rows.some(r => r.date < a.date && !a.doneIn.includes(r.bucket)));
    const signed = r => (r.side === 'sell' ? -r.qty : r.qty);
    const yQty = rows.reduce((n, r) => n + signed(r), 0);
    const yAdj = rows.reduce((n, r) => n + signed(r) * factorAfter(pendingIn(actions, r.bucket), r.date), 0);
    const held = e?.held ?? 0;
    if (!rows.length && held <= EPS) continue;
    if (!rows.length && skippedKeys.has(key)) { skipped.push({ key, symbol: e?.symbol ?? key.split(':')[1], held, heldAt: e ? [...e.heldAt] : [], buckets: skippedKeys.get(key) }); continue; }
    // In a bucket reconciled by total shares, only the total has to agree.
    const total = rows.some(r => modeById.get(r.bucket) === 'total');
    // Shares round to two places. Coins must agree to at least four decimals.
    const tol = (e?.market ?? ys[0]?.market) === 'CR' ? 0.00005 : Math.max(0.011, Math.abs(held) * 0.001);
    // Bonus ratios such as 1:3 leave fractions that the broker rounds down.
    const splitTol = Math.max(tol, actions.length && e?.market === 'IN' ? 0.999 : 0);
    const move = moves.get(key);
    let status;
    if (!rows.length) status = held > 1e-3 ? 'missing' : null;
    // A position closed in Yahoo stays closed there, whatever a broker still holds.
    else if (Math.abs(yQty) <= tol) { status = 'closed'; if (held > tol) closedHeld.push({ key, symbol: e?.symbol ?? key.split(':')[1], held, heldAt: e ? [...e.heldAt] : [], buckets: [...new Set(rows.map(r => r.bucketName))] }); }
    else if (move && Math.abs(yQty) > EPS) status = 'moved';
    else if (!e || !e.buys.length && held <= EPS) status = Math.abs(yQty) <= tol ? 'closed' : 'nobroker';
    else if (Math.abs(yQty - held) <= tol) status = Math.abs(held) <= tol ? 'closed' : 'ok';
    else if (actions.length && Math.abs(yAdj - held) <= splitTol) status = 'split';
    else if (held <= tol) status = 'sold';
    else status = 'diff';
    const base = actions.length && Math.abs(yAdj - held) < Math.abs(yQty - held) ? yAdj : yQty;
    if (!status) continue;
    // A ticker held only in buckets you don't reconcile counts when it matches,
    // and otherwise is only listed as not reconciled, never as a problem.
    if (rows.every(r => modeById.get(r.bucket) === 'skip') && !(status === 'ok' || status === 'closed' && held <= tol)) {
      if (closedHeld.at(-1)?.key === key) closedHeld.pop();
      if (held > EPS) skipped.push({ key, symbol: e?.symbol ?? key.split(':')[1], held, heldAt: e ? [...e.heldAt] : [], buckets: [...new Set(rows.map(r => r.bucketName))] });
      continue;
    }
    const adjustments = rows.filter(r => recorded.some(a => adjRow(r, a)));
    // A lot under a renamed ticker that you already listed again under the new one.
    const relisted = rows.filter(r => r.renamed && rows.some(x => !x.renamed && x.side === r.side && x.date === r.date && sameQty(x.qty, r.qty)));
    // The same lot typed into two buckets, where your brokers have it fewer times.
    // The copy kept is in the bucket whose other lots are nearest its date.
    const duplicates = [];
    if (e) {
      const groups = new Map();
      // A split or bonus row belongs to its own bucket, so the same row in two buckets
      // is each bucket's own, not a copy.
      for (const r of rows) if (!r.renamed && r.date && !adjustments.includes(r)) { const g = `${r.side}|${r.date}|${r.qty}|${r.price}`; groups.set(g, [...(groups.get(g) ?? []), r]); }
      const middle = id => { const d = rows.filter(x => x.bucket === id && x.date).map(x => Date.parse(x.date)).sort((a, b) => a - b); return d[Math.floor(d.length / 2)] ?? 0; };
      const others = id => { const b = buckets.find(x => x.id === id); const d = effectiveRows(b).filter(x => x.date).map(x => Date.parse(x.date)).sort((a, b) => a - b); return d[Math.floor(d.length / 2)] ?? middle(id); };
      for (const list of groups.values()) {
        if (list.length < 2 || new Set(list.map(r => r.bucket)).size < 2) continue;
        const r0 = list[0];
        const atBroker = (r0.side === 'sell' ? e.sells : e.buys).filter(x => near(x.date, r0.date)).reduce((n, x) => n + x.qty, 0);
        const keep = Math.max(1, Math.min(list.length, Math.round(atBroker / r0.qty)));
        if (keep >= list.length) continue;
        const sorted = [...list].sort((a, b) => Math.abs(others(a.bucket) - Date.parse(a.date)) - Math.abs(others(b.bucket) - Date.parse(b.date)));
        duplicates.push(...sorted.slice(keep).map(r => ({ row: r, keptIn: sorted[0].bucketName })));
      }
    }
    const skip = new Set([...adjustments, ...relisted, ...duplicates.map(d => d.row)]);
    const lots = e && rows.length && !total && !['ok', 'closed', 'split'].includes(status) ? {
      buys: matchLots(e.buys, rows.filter(r => r.side === 'buy' && !skip.has(r))),
      sells: matchLots(e.sells, rows.filter(r => r.side === 'sell' && !skip.has(r))),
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
      yahooSymbols: [...new Set([...ys.map(y => y.yahooSymbol), ...rows.map(r => r.symbol)])], relisted, duplicates, renamedRows: rows.filter(r => r.renamed && !relisted.includes(r)), mappedFrom: ys.filter(y => mapped.has(y.key)).map(y => y.yahooSymbol),
      buckets: [...new Set(rows.map(r => r.bucketName))], rows,
      yahooQty: yQty, yahooAdj: yAdj, held, delta: status === 'split' ? held - yQty : held - base,
      // Only where the broker bears it out: Yahoo lots you already corrected stay as typed.
      applySplits: actions.length > 0 && (status === 'split' || status === 'diff' && base === yAdj && Math.abs(yAdj - yQty) > EPS), actions: actions.filter(a => rows.some(r => r.date < a.date)), recorded, adjustments,
      move, status, lots, price: e?.price ?? rows.find(r => r.quote != null)?.quote ?? null, value: e?.value ?? 0,
      brokers: e ? [...e.brokers] : [], heldAt: e ? [...e.heldAt] : [], heldBy: e?.heldBy ?? {}, brokerBuys: e?.buys ?? [], brokerSells: e?.sells ?? [], openLots: e?.openLots ?? [],
      hints: [...new Set(rows.map(r => r.comment).filter(Boolean))], mode: total ? 'total' : 'full',
    });
  }
  out.skipped = skipped.sort((a, b) => a.symbol.localeCompare(b.symbol));
  out.ignored = ignored.sort((a, b) => a.symbol.localeCompare(b.symbol));
  out.ignoredHeld = ignoredHeld.filter(x => x.held > EPS);
  out.closedHeld = closedHeld;
  return out;
}

// One bucket's holdings: what Yahoo shows for each ticker, and what it should
// show once splits and bonuses after each lot are applied.
// The broker behind each transaction in the buckets, as a map from `bucket|ref` to
// [{ broker, share }] (an empty broker for shares no broker holds). Buys and sales
// go to the broker whose trade they match; a split or bonus row follows the lots it
// grew, at the brokers holding them before the date; the rest fill what each broker
// still holds, so its transactions add up to its holding where they can.
export function rowBrokers(recon) {
  const out = new Map();
  const keyOfRow = r => `${r.bucket}|${r.ref}`;
  const main = lot => { const by = new Map(); for (const x of lot.items) by.set(x.broker, (by.get(x.broker) ?? 0) + x.qty); return [...by].sort((p, q) => q[1] - p[1])[0]?.[0]; };
  for (const rec of recon) {
    const factor = r => (rec.applySplits ? factorAfter(pendingIn(rec.actions, r.bucket), r.date) : 1);
    const signed = r => (r.side === 'sell' ? -1 : 1) * r.qty * factor(r);
    const isAdj = r => r.side === 'buy' && !r.price && /split|bonus/i.test(r.comment ?? '');
    const set = (r, parts) => out.set(keyOfRow(r), parts.filter(p => p.share > EPS));
    const done = new Set();
    for (const [y, b] of matchLots(rec.brokerBuys ?? [], rec.rows.filter(r => r.side === 'buy' && !isAdj(r))).matched) {
      const broker = main(b);
      if (broker) for (const r of y.items) { set(r, [{ broker, share: 1 }]); done.add(r); }
    }
    for (const [y, b] of matchLots(rec.brokerSells ?? [], rec.rows.filter(r => r.side === 'sell')).matched) {
      const broker = main(b);
      if (broker) for (const r of y.items) { set(r, [{ broker, share: 1 }]); done.add(r); }
    }
    // What a bucket's assigned rows hold at each broker before a date.
    const heldBefore = (bucket, date) => {
      const m = new Map();
      for (const r of rec.rows) {
        if (r.bucket !== bucket || !done.has(r) || r.date >= date) continue;
        for (const p of out.get(keyOfRow(r))) m.set(p.broker, (m.get(p.broker) ?? 0) + signed(r) * p.share);
      }
      return [...m].filter(([, q]) => q > EPS);
    };
    const held = Object.entries(rec.heldBy ?? {}).filter(([, q]) => q > EPS);
    const spread = list => { const total = list.reduce((n, [, q]) => n + q, 0); return total > EPS ? list.map(([broker, q]) => ({ broker, share: q / total })) : []; };
    for (const r of rec.rows.filter(r => isAdj(r) && !done.has(r))) {
      const parts = spread(heldBefore(r.bucket, r.date));
      set(r, parts.length ? parts : spread(held).length ? spread(held) : [{ broker: '', share: 1 }]);
      done.add(r);
    }
    // What each broker holds beyond the rows already given to it.
    const left = new Map(held);
    for (const r of done) for (const p of out.get(keyOfRow(r))) if (p.broker) left.set(p.broker, (left.get(p.broker) ?? 0) - signed(r) * p.share);
    for (const r of rec.rows.filter(r => r.side === 'buy' && !done.has(r)).sort((p, q) => q.qty - p.qty)) {
      let need = r.qty * factor(r);
      const parts = [];
      for (const broker of [...left.keys()].sort((p, q) => left.get(q) - left.get(p))) {
        const q = Math.min(need, left.get(broker));
        if (q <= EPS) continue;
        parts.push({ broker, share: q / (r.qty * factor(r)) });
        left.set(broker, left.get(broker) - q);
        need -= q;
      }
      if (need > 1e-4 * Math.max(1, r.qty)) parts.push({ broker: '', share: need / (r.qty * factor(r)) });
      set(r, parts);
      done.add(r);
    }
    // A sale no broker shows comes out of the broker the bucket held the most at.
    for (const r of rec.rows.filter(r => r.side === 'sell' && !done.has(r))) {
      const top = heldBefore(r.bucket, r.date).sort((p, q) => q[1] - p[1])[0]?.[0] ?? held.sort((p, q) => q[1] - p[1])[0]?.[0] ?? '';
      set(r, [{ broker: top, share: 1 }]);
      done.add(r);
    }
    // Lots matched by date alone can land at the wrong broker, such as shares bought
    // at one broker and moved to another. Where a broker ends up with more than it
    // holds and another with less, the extra moves across, whole lots first.
    const owned = new Map(held);
    const assigned = new Map();
    for (const r of rec.rows) for (const p of out.get(keyOfRow(r)) ?? []) assigned.set(p.broker, (assigned.get(p.broker) ?? 0) + signed(r) * p.share);
    const short = () => [...owned].map(([b, q]) => [b, q - (assigned.get(b) ?? 0)]).filter(([, d]) => d > 1e-6).sort((p, q) => q[1] - p[1]);
    for (const [from, has] of [...assigned].sort((p, q) => (p[0] === '') - (q[0] === ''))) {
      let extra = has - (owned.get(from) ?? 0);
      if (extra <= 1e-6) continue;
      const lots = rec.rows.filter(r => r.side === 'buy' && (out.get(keyOfRow(r)) ?? []).some(p => p.broker === from))
        .map(r => ({ r, q: signed(r) * out.get(keyOfRow(r)).find(p => p.broker === from).share }))
        .sort((p, q) => (q.q <= extra + 1e-6) - (p.q <= extra + 1e-6) || q.q - p.q);
      for (const { r } of lots) {
        // What no broker can take stays as not at your brokers.
        for (const [to, gap] of [...short(), ...(from ? [['', Infinity]] : [])]) {
          const left = (out.get(keyOfRow(r)).find(p => p.broker === from)?.share ?? 0) * signed(r);
          const move = Math.min(left, extra, gap);
          if (move <= 1e-6 || extra <= 1e-6) continue;
          const parts = out.get(keyOfRow(r));
          const total = signed(r);
          const src = parts.find(p => p.broker === from);
          src.share -= move / total;
          const dst = parts.find(p => p.broker === to);
          if (dst) dst.share += move / total; else parts.push({ broker: to, share: move / total });
          out.set(keyOfRow(r), parts.filter(p => p.share > 1e-9));
          assigned.set(from, assigned.get(from) - move);
          assigned.set(to, (assigned.get(to) ?? 0) + move);
          extra -= move;
          if (!out.get(keyOfRow(r)).some(p => p.broker === from)) break;
        }
        if (extra <= 1e-6) break;
      }
    }
  }
  return out;
}

export function bucketHoldings(bucket, recon, weight = () => 1) {
  const byKey = new Map();
  for (const row of effectiveRows(bucket)) {
    if (row.side === 'watch') continue;
    const w = weight(row);
    if (w <= EPS) continue;
    const r = w === 1 ? row : { ...row, qty: row.qty * w };
    const k = yahooKey(r.symbol);
    if (k.market === 'FX') continue;
    const rec = recon.find(x => x.yahooSymbols.includes(r.symbol));
    const key = rec?.key ?? keyOf(k);
    const h = byKey.get(key) ?? { key, symbol: r.symbol, rec, qty: 0, adj: 0, cost: 0, bought: 0, rows: [],
      left: modeOf(bucket) === 'skip' && !rec ? 'skip' : recon.ignored?.some(x => x.symbol === r.symbol) ? 'ignored' : null };
    const f = rec?.applySplits ? factorAfter(pendingIn(rec.actions, bucket.id), r.date) : 1;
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

// A bucket's holdings broker by broker, each built from the transactions (or the
// share of them) at that broker: broker → holdings, as bucketHoldings gives them.
export function bucketByBroker(bucket, recon, rb) {
  // Rows outside the reconciliation, in a bucket you skip or for a ticker left out, form their own group.
  const partsOf = r => rb.get(`${bucket.id}|${r.ref}`) ?? [{ broker: LEFT_OUT, share: 1 }];
  const brokers = new Set();
  for (const r of effectiveRows(bucket)) for (const p of partsOf(r)) brokers.add(p.broker);
  return new Map([...brokers].map(br => [br, bucketHoldings(bucket, recon, r => partsOf(r).find(p => p.broker === br)?.share ?? 0)]));
}

/* ---------- fixes to send back to Yahoo ---------- */

const DAY = 864e5;
const isoDay = t => new Date(t).toISOString().slice(0, 10);
const roundQty = (v, market) => (market === 'IN' ? Math.floor(v + 1e-9) : Number(v.toFixed(6)));

// The ticker Yahoo would know a broker holding by, where it can be told.
function yahooSymbolFor(rec) {
  const current = rec.yahooSymbols?.find(s => !rec.rows?.some(r => r.symbol === s && r.renamed));
  if (current) return current;
  if (rec.market === 'IN') return `${rec.symbol}.NS`;
  if (rec.market === 'US') return rec.symbol.replace(/\./g, '-');
  if (rec.market === 'CR') return `${rec.symbol}-INR`;
  return null; // a fund's Morningstar code can't be guessed
}

// Each bucket's market and the span of its trade dates, to place a new lot.
function bucketInfo(buckets) {
  return buckets.map(b => {
    const rows = effectiveRows(b).filter(r => r.date);
    const markets = rows.map(r => yahooKey(r.symbol).market).filter(m => m !== 'FX');
    const count = m => markets.filter(x => x === m).length;
    const market = ['IN', 'US', 'MF', 'CR'].sort((x, y) => count(y) - count(x))[0];
    const dates = rows.map(r => r.date).sort();
    return { b, market: markets.length ? market : null, from: dates[0], to: dates[dates.length - 1], symbols: new Set(rows.map(r => r.symbol)) };
  });
}

// The bucket a new lot belongs in: one of the same market whose lots span its date,
// preferring one that already holds the ticker and the narrowest; else the latest
// bucket holding the ticker; else the latest bucket of that market.
export function chooseBucket(info, rec, date) {
  const market = rec.market === 'MF' ? 'MF' : rec.market;
  const same = info.filter(x => x.market === market && x.from);
  const holds = x => rec.yahooSymbols?.some(s => x.symbols.has(s));
  const span = x => Date.parse(x.to) - Date.parse(x.from);
  const covering = same.filter(x => Date.parse(date) >= Date.parse(x.from) - 15 * DAY && Date.parse(date) <= Date.parse(x.to) + 15 * DAY);
  const pick = list => list.sort((a, b) => (holds(b) - holds(a)) || span(a) - span(b))[0];
  const latest = list => list.sort((a, b) => b.to.localeCompare(a.to))[0];
  return (pick(covering.filter(holds)) ?? latest(same.filter(holds)) ?? pick(covering) ?? latest(same) ?? latest(info.filter(x => x.from)))?.b.id ?? null;
}

const ratioWords = a => {
  if (a.type === 'bonus') {
    const extra = a.ratio - 1;
    const den = [1, 2, 3, 4, 5, 10].find(d => Math.abs(extra * d - Math.round(extra * d)) < 1e-6) ?? 1;
    return `bonus ${Math.round(extra * den)}:${den}`;
  }
  return a.num && a.den ? `split ${a.num}:${a.den}` : `split ×${Number(a.ratio.toFixed(4))}`;
};
const pretty = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// What to change in Yahoo, ticker by ticker. Automatic fixes are the sure ones:
// splits and bonuses your brokers bear out, as a row of the extra shares at no
// cost on the day in each bucket holding the ticker then, and plain buys from the
// last year that Yahoo is missing. The rest wait for your review: older or moved-in
// buys, sales, holdings in no bucket, renamed tickers and lots no broker has.
export function proposeFixes(buckets, recon, today = new Date().toISOString().slice(0, 10)) {
  const info = bucketInfo(buckets);
  const recent = isoDay(Date.parse(today) - 365 * DAY);
  const out = [];
  for (const rec of recon) {
    const sym = yahooSymbolFor(rec);
    const base = { key: rec.key, symbol: rec.symbol, name: rec.name, market: rec.market, status: rec.status };

    if (rec.applySplits && rec.actions.length) {
      const changes = [];
      for (const b of buckets) {
        const rows = effectiveRows(b).filter(r => r.side !== 'watch' && rec.yahooSymbols.includes(r.symbol));
        if (!rows.length) continue;
        const added = [];
        for (const a of pendingIn(rec.actions, b.id)) {
          const q = [...rows, ...added].filter(r => r.date < a.date).reduce((n, r) => n + (r.side === 'sell' ? -r.qty : r.qty), 0);
          const extra = roundQty(q * (a.ratio - 1), rec.market);
          if (extra <= EPS) continue;
          const row = { symbol: rows[0].symbol, date: a.date, price: 0, qty: extra, side: 'buy', comment: `SuperApp: ${ratioWords(a)} on ${pretty(a.date)}, extra shares at no cost` };
          added.push(row);
          changes.push({ bucket: b.id, add: row });
        }
      }
      if (changes.length) out.push({ ...base, id: `split:${rec.key}`, kind: 'split', auto: true, changes, text: `${rec.actions.map(a => `${ratioWords(a)[0].toUpperCase()}${ratioWords(a).slice(1)} on ${pretty(a.date)}`).join('; ')}` });
    }

    const L = rec.lots;
    // A ticker sold in full at your brokers that Yahoo keeps for its history, such
    // as a bucket of sold funds with the sales but not the buys: when the missing
    // trades bring Yahoo to exactly zero, they are sure, so they go in automatically,
    // into the bucket that holds its lots.
    const sum = list => (list ?? []).reduce((n, l) => n + l.qty, 0);
    const closes = !!L && rec.held <= 1e-3 && !L.buys.extra.length && !L.sells.extra.length && (L.buys.missing.length + L.sells.missing.length) > 0
      && Math.abs(rec.yahooQty + sum(L.buys.missing) - sum(L.sells.missing)) <= Math.max(0.011, sum(L.buys.missing) * 0.001);
    const home = closes && rec.buckets.length === 1 ? buckets.find(b => b.name === rec.buckets[0] && effectiveRows(b).some(r => rec.yahooSymbols.includes(r.symbol)))?.id : null;
    const closing = closes ? ', which closes it at zero as at your brokers' : '';
    if (L && sym) {
      for (const l of L.buys.missing) {
        const how = l.items.find(x => x.how)?.how ?? '';
        const auto = closes || !how && l.date >= recent;
        const bucket = home ?? chooseBucket(info, rec, l.date);
        const brokers = [...new Set(l.items.map(x => x.broker).filter(Boolean))].join(', ');
        const what = how ? `got from a ${how}` : 'bought';
        out.push({ ...base, id: `buy:${rec.key}:${l.date}:${l.qty}`, kind: 'buy', auto, choose: true, date: l.date, qty: l.qty, price: l.price, broker: brokers,
          changes: [{ bucket, add: { symbol: sym, date: l.date, price: Number(l.price.toFixed(4)), qty: l.qty, side: 'buy', comment: `SuperApp: ${what}${brokers ? ` at ${brokers}` : ''}` } }],
          text: `${what[0].toUpperCase()}${what.slice(1)} ${l.qty} on ${pretty(l.date)}${brokers ? ` at ${brokers}` : ''}${l.price ? `, ${l.price.toFixed(2)} each` : ''}${closing}` });
      }
      for (const l of L.sells.missing) {
        const brokers = [...new Set(l.items.map(x => x.broker).filter(Boolean))].join(', ');
        // The sale goes to the bucket holding the most of the ticker then.
        const held = buckets.map(b => ({ b, q: effectiveRows(b).filter(r => rec.yahooSymbols.includes(r.symbol) && r.date && r.date <= l.date).reduce((n, r) => n + (r.side === 'sell' ? -r.qty : r.qty), 0) })).sort((a, b) => b.q - a.q)[0];
        const bucket = home ?? (held?.q > EPS ? held.b.id : chooseBucket(info, rec, l.date));
        const out_ = l.items[0]?.how === 'out';
        out.push({ ...base, id: `sell:${rec.key}:${l.date}:${l.qty}`, kind: 'sell', auto: closes, choose: true, date: l.date, qty: l.qty, price: l.price, broker: brokers,
          changes: [{ bucket, add: { symbol: sym, date: l.date, price: Number(l.price.toFixed(4)), qty: l.qty, side: 'sell', comment: `SuperApp: ${out_ ? 'moved out' : 'sold'} at ${brokers}` } }],
          text: `${out_ ? 'Moved out' : 'Sold'} ${l.qty} on ${pretty(l.date)} at ${brokers}${l.price ? `, ${l.price.toFixed(2)} each` : ''}` });
      }
      for (const l of [...L.buys.extra, ...L.sells.extra]) {
        const changes = l.items.filter(x => Number.isInteger(x.i)).map(x => ({ bucket: x.bucket, remove: x.i }));
        if (!changes.length) continue;
        const sold = L.sells.extra.includes(l);
        out.push({ ...base, id: `drop:${rec.key}:${l.date}:${l.qty}:${sold ? 's' : 'b'}`, kind: 'remove', auto: false, changes,
          text: `Remove Yahoo's ${sold ? 'sale' : 'lot'} of ${l.qty} on ${pretty(l.date)} in ${[...new Set(l.items.map(x => x.bucketName))].join(', ')}; no broker has it${l.items.some(x => isMoved(x.comment)) ? ' (noted as bought at Yes Securities)' : ''}` });
      }
    }

    for (const r of rec.relisted ?? []) {
      if (!Number.isInteger(r.i)) continue;
      out.push({ ...base, id: `relist:${r.bucket}:${r.i}`, kind: 'remove', auto: true, changes: [{ bucket: r.bucket, remove: r.i }],
        text: `Old ticker ${r.symbol}: its lot of ${r.qty} on ${pretty(r.date)} in ${r.bucketName} is already listed as ${r.renamed}, so remove it` });
    }
    for (const r of rec.renamedRows ?? []) {
      if (!Number.isInteger(r.i) || r.side === 'watch') continue;
      const newSym = r.symbol.replace(/^[^.]+/, r.renamed);
      out.push({ ...base, id: `rename:${r.bucket}:${r.i}`, kind: 'rename', auto: true,
        changes: [{ bucket: r.bucket, remove: r.i }, { bucket: r.bucket, add: { symbol: newSym, date: r.date, price: r.price, qty: r.qty, side: r.side, comment: `${r.comment ? `${r.comment} · ` : ''}SuperApp: moved from ${r.symbol}` } }],
        text: `Old ticker ${r.symbol}: list its ${r.side === 'sell' ? 'sale' : 'lot'} of ${r.qty} on ${pretty(r.date)} as ${newSym}` });
    }
    for (const { row: r, keptIn } of rec.duplicates ?? []) {
      if (!Number.isInteger(r.i)) continue;
      out.push({ ...base, id: `dup:${r.bucket}:${r.i}`, kind: 'remove', auto: true, changes: [{ bucket: r.bucket, remove: r.i }],
        text: `Duplicate: the ${r.side === 'sell' ? 'sale' : 'lot'} of ${r.qty} on ${pretty(r.date)} in ${r.bucketName} is also in ${keptIn}, and your brokers have it once` });
    }

    if (rec.status === 'missing' && sym && rec.openLots.length) {
      const date = rec.openLots.map(l => l.date).sort().pop();
      const bucket = chooseBucket(info, rec, date);
      const lots = byDay(rec.openLots);
      out.push({ ...base, id: `hold:${rec.key}`, kind: 'missing', auto: false, choose: true, qty: rec.held, broker: rec.heldAt.join(', '),
        changes: lots.map(l => ({ bucket, add: { symbol: sym, date: l.date, price: Number(l.price.toFixed(4)), qty: Number(l.qty.toFixed(6)), side: 'buy', comment: `SuperApp: held at ${[...new Set(l.items.map(x => x.broker))].join(', ')}` } })),
        text: `${rec.held} held at ${rec.heldAt.join(', ')}, in no bucket: add its ${lots.length === 1 ? 'lot' : `${lots.length} open lots`}` });
    }

    if (rec.status === 'moved' && rec.move) {
      const to = rec.move.to;
      const k = rec.move.num ? rec.move.num / rec.move.den : 1;
      const changes = [];
      for (const b of buckets) for (const r of effectiveRows(b)) {
        if (!rec.yahooSymbols.includes(r.symbol) || !Number.isInteger(r.i)) continue;
        const newSym = r.symbol.replace(/^[^.\-]+/, to.replace(/\./g, rec.market === 'US' ? '-' : '.'));
        changes.push({ bucket: b.id, remove: r.i });
        if (r.side !== 'watch') changes.push({ bucket: b.id, add: { symbol: newSym, date: r.date, price: Number((r.price / k).toFixed(4)), qty: roundQty(r.qty * k, rec.market), side: r.side, comment: `${r.comment ? `${r.comment} · ` : ''}SuperApp: ${rec.symbol} became ${to}` } });
      }
      if (changes.length) out.push({ ...base, id: `move:${rec.key}`, kind: 'rename', auto: false, changes, text: `${rec.move.type === 'rename' ? 'Renamed' : 'Merged'} into ${to} on ${pretty(rec.move.date)}: list the lots under ${to}` });
    }

    // By total shares: one row brings the total to what your brokers hold.
    if (rec.mode === 'total' && sym && ['diff', 'sold'].includes(rec.status) && Math.abs(rec.delta) > EPS) {
      const home = buckets.filter(b => modeOf(b) === 'total').map(b => ({ b, n: effectiveRows(b).filter(r => rec.yahooSymbols.includes(r.symbol)).length })).sort((a, b) => b.n - a.n)[0]?.b;
      const qty = Number(Math.abs(rec.delta).toFixed(6));
      const side = rec.delta > 0 ? 'buy' : 'sell';
      if (home) out.push({ ...base, id: `total:${rec.key}`, kind: side, auto: false, changes: [{ bucket: home.id, add: { symbol: sym, date: today, price: side === 'buy' ? 0 : Number((rec.price ?? 0).toFixed(4)), qty, side, comment: `SuperApp: brings the total to ${+rec.held.toFixed(6)}, as at ${rec.heldAt.join(', ') || 'your brokers'}` } }],
        text: `Total ${+rec.yahooAdj.toFixed(6)} in Yahoo, ${+rec.held.toFixed(6)} at your brokers: ${side === 'buy' ? 'add' : 'take off'} ${qty} in one row` });
    }

    if (rec.status === 'nobroker') {
      const changes = [];
      for (const b of buckets) for (const r of b.rows) if (rec.yahooSymbols.includes(r.symbol) && r.side !== 'watch' && !(b.removed ?? []).some(x => x.i === r.i)) changes.push({ bucket: b.id, remove: r.i });
      if (changes.length) out.push({ ...base, id: `drop:${rec.key}`, kind: 'remove', auto: false, changes, text: `In Yahoo but no broker file has it: remove its ${changes.length === 1 ? 'lot' : `${changes.length} lots`}${rec.hints[0] ? ` (“${rec.hints[0]}”)` : ''}` });
    }
  }
  return out;
}

// Puts a fix into its buckets, or takes it out again. `bucket` overrides where an
// added lot goes. Returns the buckets changed.
export function applyFix(buckets, fix, bucket) {
  const changed = new Set();
  for (const c of fix.changes) {
    const b = buckets.find(x => x.id === (c.add && fix.choose && bucket ? bucket : c.bucket));
    if (!b) continue;
    if (c.add) (b.added ??= []).push({ ...c.add, fix: fix.id, auto: fix.auto, note: fix.text, ticker: fix.symbol, ...(fix.broker ? { broker: fix.broker } : {}) });
    else (b.removed ??= []).push({ i: c.remove, fix: fix.id, note: fix.text, ticker: fix.symbol });
    changed.add(b);
  }
  return [...changed];
}
export function undoFix(buckets, id) {
  const changed = [];
  for (const b of buckets) {
    const before = (b.added?.length ?? 0) + (b.removed?.length ?? 0);
    b.added = (b.added ?? []).filter(x => x.fix !== id);
    b.removed = (b.removed ?? []).filter(x => x.fix !== id);
    if (b.added.length + b.removed.length !== before) changed.push(b);
  }
  return changed;
}

export function cleanYahooBucket(x) {
  if (!x || typeof x.id !== 'string' || !Array.isArray(x.rows)) return null;
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const row = r => ({
    symbol: r.symbol.slice(0, 40), date: isDate(r.date) ? r.date : null, qty: Number.isFinite(r.qty) ? r.qty : 0, price: Number.isFinite(r.price) ? r.price : 0,
    side: ['buy', 'sell', 'watch'].includes(r.side) ? r.side : 'watch', quote: Number.isFinite(r.quote) ? r.quote : null, comment: String(r.comment ?? '').slice(0, 200),
  });
  const cells = a => (Array.isArray(a) ? a.slice(0, 40).map(c => String(c ?? '').slice(0, 400)) : null);
  return {
    id: x.id.slice(0, 200), folder: String(x.folder ?? '').slice(0, 80), name: String(x.name ?? '').slice(0, 120) || 'Portfolio',
    rows: x.rows.filter(r => r && typeof r.symbol === 'string').map(r => ({ ...(Number.isInteger(r.i) ? { i: r.i } : {}), ...row(r) })),
    // The file as Yahoo exported it, so a corrected copy can go back in its format.
    ...(cells(x.head) ? { head: cells(x.head) } : {}),
    ...(Array.isArray(x.raw) ? { raw: x.raw.map(cells).filter(Boolean) } : {}),
    added: Array.isArray(x.added) ? x.added.filter(r => r && typeof r.symbol === 'string' && isDate(r.date)).map(r => ({ ...row(r), fix: String(r.fix ?? '').slice(0, 200), auto: !!r.auto, note: String(r.note ?? '').slice(0, 300), ticker: String(r.ticker ?? '').slice(0, 40), ...(r.broker ? { broker: String(r.broker).slice(0, 120) } : {}) })) : [],
    removed: Array.isArray(x.removed) ? x.removed.filter(r => r && Number.isInteger(r.i)).map(r => ({ i: r.i, fix: String(r.fix ?? '').slice(0, 200), note: String(r.note ?? '').slice(0, 300), ticker: String(r.ticker ?? '').slice(0, 40) })) : [],
    ...(x.created ? { created: true } : {}),
    ...(MODES[x.mode] && x.mode !== 'full' ? { mode: x.mode } : {}),
    loadedAt: Number.isFinite(x.loadedAt) ? x.loadedAt : Date.now(),
  };
}

// Rewards and other coins or units credited free, such as earn interest. Yahoo
// often has them added together in one row on any date, so they are compared by
// their totals rather than lot by lot.
const CREDIT = /reward|credit|interest|earn|cashback|airdrop/i;
// Shares from a demerger or merger, at no cost in Yahoo, aren't credits: the
// broker has them as such, within six weeks, as they are often credited later.
const isYahooCredit = (r, rec) => r.side === 'buy' && !(rec.adjustments ?? []).includes(r) && !/bonus|split|demerg|merg|spin/i.test(r.comment ?? '')
  && (r.price === 0 || CREDIT.test(r.comment ?? '')) && !(rec.brokerBuys ?? []).some(l => l.how && r.date && near(l.date, r.date, 45));
const isBrokerCredit = l => l.price === 0 && !l.how;

// Lots that pair on quantity but were entered on another day than the broker's.
export function lotDates(recon) {
  const out = [];
  for (const rec of recon) {
    if (!rec.rows?.length || !rec.brokerBuys) continue;
    for (const side of ['buy', 'sell']) {
      const ys = rec.rows.filter(r => r.side === side && r.date && !(rec.adjustments ?? []).includes(r) && !(side === 'buy' && isYahooCredit(r, rec)));
      const bs = (side === 'buy' ? rec.brokerBuys : rec.brokerSells).filter(l => !(side === 'buy' && isBrokerCredit(l)));
      for (const [y, b] of matchLots(bs, ys).matched) {
        if (y.date === b.date) continue;
        out.push({ key: rec.key, symbol: rec.symbol, market: rec.market, side, qty: y.qty, yahooDate: y.date, brokerDate: b.date,
          days: Math.round((Date.parse(b.date) - Date.parse(y.date)) / DAY), buckets: [...new Set(y.items.map(x => x.bucketName))], brokers: [...new Set(b.items.map(x => x.broker).filter(Boolean))] });
      }
    }
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.yahooDate.localeCompare(b.yahooDate));
}

// Each ticker's credits at the brokers against the credit rows in Yahoo.
export function creditTotals(recon) {
  const out = [];
  for (const rec of recon) {
    const b = (rec.brokerBuys ?? []).filter(isBrokerCredit);
    const y = (rec.rows ?? []).filter(r => isYahooCredit(r, rec));
    if (!b.length && !y.length) continue;
    const sum = list => list.reduce((n, x) => n + x.qty, 0);
    const days = list => list.map(x => x.date).filter(Boolean).sort();
    const tol = rec.market === 'CR' ? 0.00005 : 0.011;
    out.push({ key: rec.key, symbol: rec.symbol, market: rec.market,
      broker: { n: b.length, qty: sum(b), first: days(b)[0], last: days(b).at(-1), brokers: [...new Set(b.map(x => x.broker))] },
      yahoo: { n: y.length, qty: sum(y), rows: y.map(r => ({ date: r.date, qty: r.qty, bucket: r.bucketName, comment: r.comment })) },
      diff: sum(b) - sum(y), matches: Math.abs(sum(b) - sum(y)) <= tol });
  }
  return out.sort((a, b) => a.matches - b.matches || a.symbol.localeCompare(b.symbol));
}

// One ticker's records, bucket against broker, for checking them one by one: lots
// on the same day and quantity match; the same quantity on another day, within six
// weeks, is a date mismatch; the same day with another quantity is a quantity
// mismatch; one row adding up several trades is combined; the rest are missing on one side. Yahoo often holds a day's fills as
// one row, so each side is taken day by day. Split and bonus rows, lots listed again
// under a new ticker and copies in a second bucket aren't trades, so they stay apart.
export function recordCheck(rec) {
  const apart = [
    ...(rec.adjustments ?? []).map(row => ({ row, why: 'Split or bonus row' })),
    ...(rec.relisted ?? []).map(row => ({ row, why: 'Listed again under the new ticker' })),
    ...(rec.duplicates ?? []).map(d => ({ row: d.row, why: `Copy of a lot kept in ${d.keptIn}` })),
  ];
  const skip = new Set(apart.map(x => x.row));
  const out = { matched: [], dates: [], qty: [], combined: [], noBroker: [], noBucket: [], apart, undated: [] };
  for (const side of ['buy', 'sell']) {
    const rows = rec.rows.filter(r => r.side === side && !skip.has(r));
    out.undated.push(...rows.filter(r => !r.date).map(row => ({ side, row })));
    const m = matchLots(side === 'buy' ? rec.brokerBuys ?? [] : rec.brokerSells ?? [], rows.filter(r => r.date));
    for (const [y, b] of m.matched) (y.date === b.date ? out.matched : out.dates).push({ side, y, b, days: Math.round(Math.abs(Date.parse(y.date) - Date.parse(b.date)) / 864e5) });
    const extra = [...m.extra], missing = [...m.missing];
    for (const y of [...extra]) {
      const b = missing.find(x => x.date === y.date) ?? missing.find(x => near(x.date, y.date));
      if (!b) continue;
      out.qty.push({ side, y, b, diff: b.qty - y.qty, days: Math.round(Math.abs(Date.parse(y.date) - Date.parse(b.date)) / 864e5) });
      extra.splice(extra.indexOf(y), 1);
      missing.splice(missing.indexOf(b), 1);
    }
    // One bucket row typed for several trades: the broker's lots up to its day, or a
    // few days after, whose quantities add up to it.
    for (const y of [...extra]) {
      const before = missing.filter(b => Date.parse(b.date) <= Date.parse(y.date) + 3 * 864e5).sort((a, b) => b.date.localeCompare(a.date));
      const pick = before.length > 1 ? subsetSum(before, y.qty) : null;
      if (!pick || pick.length < 2) continue;
      out.combined.push({ side, y, bs: pick.sort((a, b) => a.date.localeCompare(b.date)) });
      extra.splice(extra.indexOf(y), 1);
      for (const b of pick) missing.splice(missing.indexOf(b), 1);
    }
    out.noBroker.push(...extra.map(y => ({ side, y })));
    out.noBucket.push(...missing.map(b => ({ side, b })));
  }
  // A buy and a sale of the same quantity within three months, both missing from the
  // buckets, were a round trip that never changed what you held.
  for (const x of out.noBucket.filter(x => x.side === 'buy')) {
    const s = out.noBucket.find(o => o.side === 'sell' && !o.round && o.b.date >= x.b.date && near(o.b.date, x.b.date, 92) && sameQty(o.b.qty, x.b.qty));
    if (s) { x.round = true; s.round = true; }
  }
  const byDate = (a, b) => ((a.y ?? a.b ?? a.row).date ?? '').localeCompare((b.y ?? b.b ?? b.row).date ?? '');
  for (const k of ['matched', 'dates', 'qty', 'combined', 'noBroker', 'noBucket']) out[k].sort(byDate);
  return out;
}
