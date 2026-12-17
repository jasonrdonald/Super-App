// Futures and options: reading tradebook rows and P&L statements, and working
// out each contract's profit or loss. Kept apart from the share holdings, as a
// contract is a bet that expires rather than something owned.

const EPS = 1e-9;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// Weekly contracts name the month by one character: 1 to 9, then O, N and D.
const WEEK_MONTH = { O: 10, N: 11, D: 12 };

const pad = n => String(n).padStart(2, '0');

// Monthly contracts expire on the month's last Thursday. A holiday can move it a
// day earlier, so the tradebook's own expiry date is used when there is one.
function lastThursday(y, m) {
  const d = new Date(Date.UTC(y, m, 0));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 3) % 7));
  return d.toISOString().slice(0, 10);
}

// NIFTY24APR22500CE, BANKNIFTY24APRFUT and weekly NIFTY2441122500CE.
export function parseContract(symbol, expiry = '') {
  const s = String(symbol).toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^([A-Z0-9&-]+?)(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|[1-9OND]\d{2})(FUT|(\d+(?:\.\d+)?)(CE|PE))$/);
  if (!m) return { underlying: s, kind: 'Other', strike: null, expiry };
  const y = 2000 + Number(m[2]);
  let date = expiry;
  if (!date) {
    if (m[3].length === 3 && MONTHS.includes(m[3])) date = lastThursday(y, MONTHS.indexOf(m[3]) + 1);
    else date = `${y}-${pad(WEEK_MONTH[m[3][0]] ?? Number(m[3][0]))}-${m[3].slice(1)}`;
  }
  return { underlying: m[1], kind: m[4] === 'FUT' ? 'FUT' : m[6], strike: m[5] ? Number(m[5]) : null, expiry: date };
}

export const KIND_LABEL = { FUT: 'Futures', CE: 'Calls', PE: 'Puts', Other: 'Other' };

/* ---------- P&L statement ---------- */

const key = s => String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const num = v => (typeof v === 'number' ? v : Number(String(v).replace(/[,₹\s]/g, '')));
const isNum = v => v !== '' && v != null && Number.isFinite(num(v));

function toIso(s) {
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return s;
  const dmy = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  return dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : '';
}

// Console's P&L statement ("P&L Statement for F&O") and its Tax P&L report
// ("Taxpnl Statement for F&O") both carry a sheet like this.
const TITLE = /(P&L|Taxpnl) Statement for F&O/i;

// The F&O sheet of a Console P&L or Tax P&L export, or null.
export function fnoStatementSheet(sheets) {
  return Object.values(sheets).find(rows => rows.some(r => r.some(c => TITLE.test(String(c))))) ?? null;
}

const dayOf = v => (typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : toIso(String(v).slice(0, 10)));
// Hours and minutes, from a date-time text or an Excel serial.
export function timeOf(v) {
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(11, 16);
  return String(v ?? '').match(/\d{2}:\d{2}/)?.[0] ?? '';
}

// The Tax P&L's Tradewise Exits sheet lists each F&O round trip with its own charges.
function tradewiseExits(sheets) {
  const rows = Object.entries(sheets).find(([name]) => /^tradewise/i.test(name))?.[1];
  if (!rows) return null;
  const at = rows.findIndex(r => r.filter(c => c !== '').length === 1 && key(r.find(c => c !== '')) === 'f o');
  if (at < 0) return [];
  const head = rows.findIndex((r, i) => i > at && r.some(c => key(c) === 'symbol'));
  if (head < 0) return [];
  const cols = rows[head].map(key);
  const charged = cols.filter(c => c && !['symbol', 'entry date', 'exit date', 'quantity', 'buy value', 'sell value', 'profit', 'turnover'].includes(c));
  const exits = [];
  for (const r of rows.slice(head + 1)) {
    if (!r.some(c => c !== '')) break;
    const x = Object.fromEntries(cols.map((c, i) => [c, r[i] ?? '']));
    const exit = dayOf(x['exit date']);
    if (!x.symbol || !exit || !isNum(x.profit)) continue;
    exits.push({
      symbol: String(x.symbol).trim(), entry: dayOf(x['entry date']) || exit, exit, qty: num(x.quantity) || 0,
      entryTime: timeOf(x['entry date']), exitTime: timeOf(x['exit date']),
      buyValue: num(x['buy value']) || 0, sellValue: num(x['sell value']) || 0, profit: num(x.profit),
      charges: charged.reduce((n, c) => n + (isNum(x[c]) ? num(x[c]) : 0), 0),
    });
  }
  return exits;
}

// Totals, the charges by account head, each contract's line and, from a Tax P&L,
// each round trip.
export function parseFnoStatement(sheets) {
  const rows = fnoStatementSheet(sheets);
  const title = String(rows.flat().find(c => TITLE.test(String(c))));
  const dates = [...title.matchAll(/\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4}/g)].map(d => toIso(d[0]));
  const valueOf = (...labels) => {
    const row = rows.find(r => r.some(c => labels.includes(key(c))) && r.some(isNum));
    return row ? num(row.find(isNum)) : null;
  };
  const clientRow = rows.find(r => r.some(c => key(c) === 'client id'));
  const clientId = String(clientRow?.find(c => c !== '' && key(c) !== 'client id') ?? '');
  const head = rows.findIndex(r => r.some(c => key(c) === 'symbol'));
  const headsAt = rows.findIndex(r => r.some(c => key(c) === 'account head'));
  const heads = [];
  if (headsAt >= 0) {
    for (const r of rows.slice(headsAt + 1, head > headsAt ? head : undefined)) {
      const name = r.find(c => typeof c === 'string' && c.trim() && !isNum(c));
      const amount = [...r].reverse().find(isNum);
      if (!name || amount == null) {
        if (heads.length) break;
        continue;
      }
      if (/^total/i.test(name.trim())) continue;
      heads.push({ name: name.trim().replace(/\s+-\s+Z$/, '').slice(0, 80), amount: num(amount) });
    }
  }
  // Options and futures come as two tables with the same columns.
  const lines = [];
  if (head >= 0) {
    const cols = rows[head].map(key);
    for (const r of rows.slice(head + 1)) {
      const x = Object.fromEntries(cols.map((c, i) => [c, r[i] ?? '']));
      const symbol = String(x.symbol).trim();
      if (!symbol || !isNum(x['realized p l'])) continue;
      lines.push({
        symbol, qty: num(x.quantity) || 0, buyValue: num(x['buy value']) || 0, sellValue: num(x['sell value']) || 0,
        realized: num(x['realized p l']), openQty: num(x['open quantity']) || 0, unrealized: num(x['unrealized p l']) || 0,
      });
    }
  }
  if (!dates[0] || !dates[1]) throw new Error('The F&O statement has no period in its title.');
  // The Tax P&L has no charges total, and lists other debits apart from the heads.
  const other = valueOf('other credits debits', 'other credit debit') ?? 0;
  if (other) heads.push({ name: 'Other credits & debits', amount: other });
  const split = [valueOf('options realized profit'), valueOf('futures realized profit')];
  const exits = tradewiseExits(sheets);
  return {
    clientId,
    statement: {
      from: dates[0], to: dates[1], charges: Math.abs(valueOf('charges') ?? heads.reduce((n, h) => n + h.amount, 0)), otherCredits: other,
      realized: valueOf('realized p l') ?? (split.some(v => v != null) ? (split[0] ?? 0) + (split[1] ?? 0) : lines.reduce((n, l) => n + l.realized, 0)),
      unrealized: valueOf('unrealized p l') ?? 0, heads, lines, tradewise: !!exits, exits: exits ?? [],
    },
  };
}

/* ---------- profit and loss ---------- */

// A Tax P&L's round trips are the record for its period, as Zerodha has already
// settled expiries and split the charges. Outside those periods, each contract's
// trades are matched first in, first out, long or short. What's still open after
// expiry settles from a statement line when there is one; otherwise an option is
// taken to have expired worthless, and a future waits for its price.
export function fnoContracts(trades, statements, today = new Date().toISOString().slice(0, 10)) {
  const covered = statements.filter(s => s.tradewise);
  const inCover = t => covered.some(s => s.accountId === t.accountId && s.from <= t.date && t.date <= s.to);
  const groups = new Map();
  for (const t of trades.filter(x => !inCover(x))) {
    const k = `${t.accountId}:${t.symbol}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const out = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
    const { accountId, symbol } = list[0];
    const c = parseContract(symbol, list.find(t => t.expiry)?.expiry ?? '');
    const open = [];
    const events = [];
    const legs = [];
    const leg = (lot, qty, exit, exitTime, closePrice, amount) => {
      const long = lot.qty > 0;
      const opened = qty * lot.price;
      const closed = closePrice == null ? opened + (long ? amount : -amount) : qty * closePrice;
      legs.push({
        symbol, entry: lot.date, entryTime: lot.time, exit, exitTime, qty, side: long ? 'buy' : 'sell', charges: 0,
        buyValue: long ? opened : closed, sellValue: long ? closed : opened, profit: amount,
      });
    };
    let bought = 0, sold = 0, boughtQty = 0, soldQty = 0, shortFirst = null;
    for (const t of list) {
      const sign = t.side === 'buy' ? 1 : -1;
      if (sign > 0) { bought += t.qty * t.price; boughtQty += t.qty; } else { sold += t.qty * t.price; soldQty += t.qty; }
      shortFirst ??= sign < 0;
      let left = t.qty;
      while (left > EPS && open.length && Math.sign(open[0].qty) !== sign) {
        const lot = open[0];
        const take = Math.min(left, Math.abs(lot.qty));
        const amount = take * (sign < 0 ? t.price - lot.price : lot.price - t.price);
        events.push({ date: t.date, amount });
        leg(lot, take, t.date, timeOf(t.time), t.price, amount);
        lot.qty -= Math.sign(lot.qty) * take;
        left -= take;
        if (Math.abs(lot.qty) < EPS) open.shift();
      }
      if (left > EPS) open.push({ qty: sign * left, price: t.price, date: t.date, time: timeOf(t.time) });
    }
    const openQty = open.reduce((n, l) => n + l.qty, 0);
    const expired = c.expiry && c.expiry < today;
    let status = Math.abs(openQty) < EPS ? 'Closed' : 'Open';
    if (status === 'Open' && expired) {
      const sheet = statements.find(s => s.accountId === accountId && s.from <= c.expiry && c.expiry <= s.to && s.lines.some(l => l.symbol === symbol));
      if (sheet) {
        const line = sheet.lines.find(l => l.symbol === symbol);
        const before = events.filter(e => e.date >= sheet.from && e.date <= sheet.to).reduce((n, e) => n + e.amount, 0);
        const amount = line.realized - before;
        events.push({ date: c.expiry, amount });
        const size = open.reduce((n, l) => n + Math.abs(l.qty), 0);
        open.forEach(l => leg(l, Math.abs(l.qty), c.expiry, '', null, amount * Math.abs(l.qty) / size));
        status = 'Settled at expiry';
      } else if (c.kind === 'CE' || c.kind === 'PE') {
        events.push({ date: c.expiry, amount: open.reduce((n, l) => n - l.qty * l.price, 0) });
        open.forEach(l => leg(l, Math.abs(l.qty), c.expiry, '', 0, -l.qty * l.price));
        status = 'Expired worthless';
      } else {
        status = 'Settlement missing';
      }
    }
    out.push({
      accountId, symbol, ...c, bought, sold, boughtQty, soldQty, openQty: status === 'Open' || status === 'Settlement missing' ? openQty : 0,
      openCost: open.reduce((n, l) => n + l.qty * l.price, 0), position: shortFirst ? 'Short' : 'Long',
      events, legs, pnl: events.reduce((n, e) => n + e.amount, 0), status,
      first: list[0].date, last: events.at(-1)?.date ?? list.at(-1).date, trades: list.length,
    });
  }
  const byKey = new Map(out.map(c => [`${c.accountId}:${c.symbol}`, c]));
  // The Tax P&L doesn't say which side opened a round trip; the tradebook does. The
  // opening trade is the one on the entry date, at the entry time when both have it.
  const opener = new Map();
  for (const t of trades) {
    const k = `${t.accountId}:${t.symbol}:${t.date}`;
    if (!opener.has(k)) opener.set(k, []);
    opener.get(k).push(t);
  }
  for (const list of opener.values()) list.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  const sideFrom = (accountId, e) => {
    const list = opener.get(`${accountId}:${e.symbol}:${e.entry}`);
    if (!list) return null;
    return (e.entryTime && list.find(t => timeOf(t.time) === e.entryTime) || list[0]).side;
  };
  for (const s of covered) {
    for (const e of [...s.exits].sort((a, b) => a.exit.localeCompare(b.exit))) {
      const k = `${s.accountId}:${e.symbol}`;
      let c = byKey.get(k);
      if (!c) {
        c = {
          accountId: s.accountId, symbol: e.symbol, ...parseContract(e.symbol), bought: 0, sold: 0, boughtQty: 0, soldQty: 0, openQty: 0, openCost: 0,
          position: e.buyValue ? 'Long' : 'Short', events: [], legs: [], pnl: 0, status: 'Closed', first: e.entry, last: e.exit, trades: 0,
        };
        byKey.set(k, c);
        out.push(c);
      }
      c.bought += e.buyValue;
      c.sold += e.sellValue;
      c.boughtQty += e.qty;
      c.soldQty += e.qty;
      c.events.push({ date: e.exit, amount: e.profit, charges: e.charges });
      // Which side opened comes from the tradebook, or else is known only when the
      // other side was worth nothing at expiry.
      const side = e.buyValue === 0 && e.sellValue > 0 ? 'sell' : e.sellValue === 0 && e.buyValue > 0 ? 'buy' : sideFrom(s.accountId, e);
      c.legs.push({ ...e, entryTime: e.entryTime ?? '', exitTime: e.exitTime ?? '', side });
      c.pnl += e.profit;
      c.trades++;
      if (e.entry < c.first) c.first = e.entry;
      if (e.exit > c.last) c.last = e.exit;
      // One side worth nothing means the option ran to expiry.
      c.status = e.buyValue === 0 || e.sellValue === 0 ? 'Expired worthless' : 'Closed';
    }
  }
  return out;
}

// Statements can overlap, such as a year and a quarter inside it. One lying
// inside another of the same account is left out, so charges aren't counted twice.
export function outerStatements(statements) {
  return statements.filter(s => !statements.some(o => o !== s && o.accountId === s.accountId
    && o.from <= s.from && s.to <= o.to && (o.from < s.from || s.to < o.to || o.id < s.id)));
}

/* ---------- strategies ---------- */

export const STRATEGY_NAMES = [
  'Long call', 'Short call', 'Long put', 'Short put', 'Long future', 'Short future',
  'Bull call spread', 'Bear call spread', 'Bull put spread', 'Bear put spread',
  'Long straddle', 'Short straddle', 'Long strangle', 'Short strangle',
  'Short iron condor', 'Long iron condor', 'Short iron butterfly', 'Long iron butterfly',
  'Long butterfly', 'Short butterfly', 'Calendar spread', 'Diagonal spread', 'Ratio spread',
  'Covered call', 'Protective put', 'Hedged future', 'Unknown',
];

const flip = s => (s === 'buy' ? 'sell' : s === 'sell' ? 'buy' : null);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const named = (...parts) => ({ name: cap(parts.filter(Boolean).join(' ')), known: true });
const UNKNOWN = { name: 'Unknown', known: false };

// Every closed position as a leg, keyed so a review still finds it when the
// same files are loaded again. Identical rows are told apart by their order.
export function fnoLegs(contracts) {
  const seen = new Map();
  return contracts.flatMap(c => c.legs.map(l => {
    const base = `${l.symbol}|${l.entry}|${l.exit}|${+l.qty.toFixed(4)}|${l.buyValue.toFixed(2)}|${l.sellValue.toFixed(2)}`;
    const n = (seen.get(`${c.accountId}:${base}`) ?? 0) + 1;
    seen.set(`${c.accountId}:${base}`, n);
    return { ...l, key: `${base}#${n}`, accountId: c.accountId, underlying: c.underlying, kind: c.kind, strike: c.strike, expiry: c.expiry };
  }));
}

// Names a set of legs by its shape. A side not known is left out of the name, as
// with "Iron condor" rather than "Short iron condor".
export function detectStrategy(raw) {
  const merged = new Map();
  for (const l of raw) {
    const k = `${l.symbol}|${l.side ?? '?'}`;
    const x = merged.get(k) ?? { ...l, qty: 0 };
    x.qty += l.qty;
    merged.set(k, x);
  }
  const legs = [...merged.values()];
  if (!legs.length || new Set(legs.map(l => l.symbol)).size !== legs.length) return UNKNOWN;
  if (legs.some(l => !['CE', 'PE', 'FUT'].includes(l.kind))) return UNKNOWN;
  const word = l => (l.kind === 'FUT' ? 'future' : l.kind === 'CE' ? 'call' : 'put');
  const dir = side => (side === 'buy' ? 'long' : side === 'sell' ? 'short' : '');
  if (legs.length === 1) return named(dir(legs[0].side), word(legs[0]));
  const expiries = new Set(legs.map(l => l.expiry));
  const byStrike = [...legs].sort((a, b) => a.strike - b.strike);
  // Butterfly: one kind, three strikes the same distance apart, quantities 1:2:1.
  if (legs.length === 3 && expiries.size === 1 && legs.every(l => l.kind === legs[0].kind && l.kind !== 'FUT')) {
    const [a, b, c] = byStrike;
    if (b.strike - a.strike === c.strike - b.strike && Math.abs(a.qty - c.qty) < EPS && Math.abs(b.qty - 2 * a.qty) < EPS) {
      const wing = a.side ?? c.side ?? flip(b.side);
      return named(dir(wing), 'butterfly');
    }
    return UNKNOWN;
  }
  if (legs.some(l => Math.abs(l.qty - legs[0].qty) > EPS)) {
    return legs.length === 2 && legs[0].kind === legs[1].kind && expiries.size === 1 ? named('ratio spread') : UNKNOWN;
  }
  const futs = legs.filter(l => l.kind === 'FUT');
  if (futs.length) {
    if (legs.length !== 2 || futs.length !== 1) return UNKNOWN;
    const [f] = futs, o = legs.find(l => l !== f);
    if (f.side === 'buy' && o.kind === 'CE' && o.side === 'sell') return named('covered call');
    if (f.side === 'buy' && o.kind === 'PE' && o.side === 'buy') return named('protective put');
    return named('hedged future');
  }
  if (legs.length === 2) {
    const [a, b] = byStrike;
    if (a.kind === b.kind) {
      if (a.side && b.side && a.side === b.side) return UNKNOWN;
      if (a.strike === b.strike) return expiries.size > 1 ? named('calendar spread') : UNKNOWN;
      if (expiries.size > 1) return named('diagonal spread');
      // A spread buys one strike and sells the other; buying the lower is bullish.
      const low = a.side ?? flip(b.side);
      return named(low === 'buy' ? 'bull' : low === 'sell' ? 'bear' : '', word(a), 'spread');
    }
    if (expiries.size > 1) return UNKNOWN;
    if (a.side && b.side && a.side !== b.side) return UNKNOWN;
    return named(dir(a.side ?? b.side), a.strike === b.strike ? 'straddle' : 'strangle');
  }
  if (legs.length === 4 && expiries.size === 1) {
    const puts = byStrike.filter(l => l.kind === 'PE'), calls = byStrike.filter(l => l.kind === 'CE');
    if (puts.length !== 2 || calls.length !== 2 || puts[1].strike > calls[0].strike) return UNKNOWN;
    const [wingPut, innerPut] = puts, [innerCall, wingCall] = calls;
    const inner = [innerPut.side, innerCall.side, flip(wingPut.side), flip(wingCall.side)].filter(Boolean);
    if (new Set(inner).size > 1) return UNKNOWN;
    return named(dir(inner[0]), innerPut.strike === innerCall.strike ? 'iron butterfly' : 'iron condor');
  }
  return UNKNOWN;
}

// An estimate of the money a strategy tied up, from its legs. Bought options use
// the premium paid, which is exact. Sets whose loss is capped use their largest
// loss at expiry, close to the margin a broker blocks for them. Futures and options
// sold without a hedge get an estimate of the exchange margin: the units left
// unhedged, times the price, times a rate (`rates`, in percent, for index and stock
// underlyings), plus any premium paid. Option sets with more than one expiry add up
// each expiry's estimate. Returns { capital, basis } or { reason }.
export const INDEX_UNDERLYINGS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX'];
export const MARGIN_RATES = { index: 12, stock: 20 };

export function estimateCapital(raw, rates = MARGIN_RATES) {
  const merged = new Map();
  for (const l of raw) {
    const k = `${l.symbol}|${l.side ?? '?'}`;
    const x = merged.get(k) ?? { ...l, qty: 0, buyValue: 0, sellValue: 0 };
    x.qty += l.qty;
    x.buyValue += l.buyValue;
    x.sellValue += l.sellValue;
    merged.set(k, x);
  }
  const legs = [...merged.values()];
  if (legs.some(l => !['CE', 'PE', 'FUT'].includes(l.kind))) return { reason: 'Contract not recognised' };
  if (legs.some(l => !l.side)) return { reason: 'Set each leg\'s side in Review' };
  const futs = legs.filter(l => l.kind === 'FUT'), opts = legs.filter(l => l.kind !== 'FUT');
  if (!futs.length && new Set(opts.map(l => l.expiry)).size > 1) {
    const parts = [...new Set(opts.map(l => l.expiry))].map(x => estimateCapital(opts.filter(l => l.expiry === x), rates));
    const missing = parts.find(p => !p.capital);
    return missing ? missing : { capital: parts.reduce((n, p) => n + p.capital, 0), basis: 'Each expiry added up' };
  }
  // Bought to open, the buy value was paid at the start; sold to open, the sell value came in.
  const paid = opts.filter(l => l.side === 'buy').reduce((n, l) => n + l.buyValue, 0);
  const received = opts.filter(l => l.side === 'sell').reduce((n, l) => n + l.sellValue, 0);
  if (!futs.length && opts.every(l => l.side === 'buy')) return { capital: paid, basis: 'Premium paid' };
  const signed = l => (l.side === 'buy' ? l.qty : -l.qty);
  const net = kind => legs.filter(l => l.kind === kind).reduce((n, l) => n + signed(l), 0);
  const entry = l => (l.side === 'buy' ? l.buyValue : l.sellValue) / l.qty;
  // Units that lose without limit as the price rises, and units exposed to a fall.
  const up = Math.max(-(net('CE') + net('FUT')), 0), down = Math.max(net('FUT') - net('PE'), 0);
  const naked = Math.max(up, down);
  const rate = INDEX_UNDERLYINGS.includes(legs[0].underlying) ? rates.index : rates.stock;
  if (naked > EPS) {
    // The price the margin is on: the future's, or else the sold options' strikes.
    const basisLegs = futs.length ? futs : opts.filter(l => l.side === 'sell');
    const units = basisLegs.reduce((n, l) => n + l.qty, 0);
    const price = basisLegs.reduce((n, l) => n + (l.kind === 'FUT' ? entry(l) : l.strike) * l.qty, 0) / units;
    return { capital: naked * price * rate / 100 + paid, basis: `Margin est., ${rate}% of value` };
  }
  const payoff = price => received - paid + legs.reduce((n, l) => {
    const value = l.kind === 'FUT' ? (price - entry(l)) * l.qty : Math.max(l.kind === 'CE' ? price - l.strike : l.strike - price, 0) * l.qty;
    return n + (l.side === 'buy' ? value : -value);
  }, 0);
  const worst = Math.min(payoff(0), ...opts.map(l => payoff(l.strike)), ...futs.map(l => payoff(entry(l))));
  // A hedged future still carries the exchange's exposure margin, about 3% of its value.
  const floor = futs.reduce((n, l) => n + entry(l) * l.qty * 0.03, 0);
  const capital = Math.max(-worst, paid - received, floor, 0);
  return capital > 0 ? { capital, basis: 'Largest loss at expiry' } : { reason: 'No loss possible at expiry' };
}

const minutes = t =>(t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);

// Legs a review has claimed form its strategy. The rest are grouped by account,
// trade date and underlying, then split where entries are over five minutes
// apart, so two separate trades on one day stay apart.
export function fnoStrategies(legs, saved) {
  const claimed = new Set();
  const groups = [];
  const summary = (g, list) => ({
    ...g, legs: list, entry: list[0].entry, underlying: list[0].underlying,
    exit: list.reduce((d, l) => (l.exit > d ? l.exit : d), ''),
    gross: list.reduce((n, l) => n + l.profit, 0), charges: list.reduce((n, l) => n + (l.charges ?? 0), 0),
    time: list.map(l => l.entryTime).filter(Boolean).sort()[0] ?? '',
  });
  for (const s of saved) {
    const list = legs.filter(l => l.accountId === s.accountId && s.legs.includes(l.key)).map(l => ({ ...l, side: s.sides?.[l.key] ?? l.side }));
    if (!list.length) continue;
    list.forEach(l => claimed.add(`${l.accountId}:${l.key}`));
    const auto = detectStrategy(list);
    groups.push(summary({ id: s.id, accountId: s.accountId, saved: s, name: s.name || auto.name, status: 'reviewed', note: s.note ?? '' }, list));
  }
  const buckets = new Map();
  for (const l of legs.filter(x => !claimed.has(`${x.accountId}:${x.key}`))) {
    const k = `${l.accountId}|${l.entry}|${l.underlying}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(l);
  }
  for (const list of buckets.values()) {
    list.sort((a, b) => (a.entryTime || '').localeCompare(b.entryTime || ''));
    const clusters = [];
    for (const l of list) {
      const last = clusters.at(-1);
      const gap = last ? minutes(l.entryTime) - minutes(last.at(-1).entryTime) : null;
      if (last && !(gap > 5)) last.push(l);
      else clusters.push([l]);
    }
    for (const c of clusters) {
      const found = detectStrategy(c);
      groups.push(summary({ id: `auto|${c[0].accountId}|${c[0].key}`, accountId: c[0].accountId, name: found.name, status: found.known ? 'auto' : 'unknown', note: '' }, c));
    }
  }
  return groups.sort((a, b) => b.entry.localeCompare(a.entry) || b.time.localeCompare(a.time));
}

/* ---------- storage ---------- */

const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = v => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);
const hhmm = v => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : '');

export function cleanFnoTrade(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !x.symbol || !isDate(x.date)) return null;
  if (!['buy', 'sell'].includes(x.side) || !(x.qty > 0) || !Number.isFinite(x.qty) || !(x.price >= 0) || !Number.isFinite(x.price)) return null;
  return {
    id: text(x.id, 300), accountId: x.accountId, symbol: text(x.symbol, 60), date: x.date, side: x.side, qty: x.qty, price: x.price,
    exchange: text(x.exchange, 20), tradeId: text(x.tradeId, 60), time: text(x.time, 30), expiry: isDate(x.expiry) ? x.expiry : '',
    updatedAt: finite(x.updatedAt, Date.now()),
  };
}

export function cleanFnoStatement(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !isDate(x.from) || !isDate(x.to)) return null;
  const list = v => (Array.isArray(v) ? v : []);
  return {
    id: text(x.id, 200), accountId: x.accountId, from: x.from, to: x.to, charges: finite(x.charges), otherCredits: finite(x.otherCredits),
    realized: finite(x.realized), unrealized: finite(x.unrealized),
    heads: list(x.heads).filter(h => h?.name && Number.isFinite(h.amount)).slice(0, 40).map(h => ({ name: text(h.name, 80), amount: h.amount })),
    lines: list(x.lines).filter(l => l?.symbol && Number.isFinite(l.realized)).slice(0, 5000).map(l => ({
      symbol: text(l.symbol, 60), qty: finite(l.qty), buyValue: finite(l.buyValue), sellValue: finite(l.sellValue),
      realized: l.realized, openQty: finite(l.openQty), unrealized: finite(l.unrealized),
    })),
    tradewise: !!x.tradewise,
    exits: list(x.exits).filter(e => e?.symbol && isDate(e.exit) && Number.isFinite(e.profit)).slice(0, 20000).map(e => ({
      symbol: text(e.symbol, 60), entry: isDate(e.entry) ? e.entry : e.exit, exit: e.exit, entryTime: hhmm(e.entryTime), exitTime: hhmm(e.exitTime),
      qty: finite(e.qty), buyValue: finite(e.buyValue),
      sellValue: finite(e.sellValue), profit: e.profit, charges: finite(e.charges),
    })),
    updatedAt: finite(x.updatedAt, Date.now()),
  };
}

// A reviewed strategy: which legs, its name, and the side of any leg set by hand.
export function cleanFnoStrategy(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !Array.isArray(x.legs)) return null;
  const legs = x.legs.filter(k => typeof k === 'string' && k).slice(0, 60).map(k => text(k, 200));
  if (!legs.length) return null;
  const sides = Object.fromEntries(Object.entries(x.sides && typeof x.sides === 'object' ? x.sides : {})
    .filter(([k, v]) => legs.includes(k) && (v === 'buy' || v === 'sell')));
  return {
    id: text(x.id, 200), accountId: x.accountId, date: isDate(x.date) ? x.date : '', underlying: text(x.underlying, 40),
    legs, sides, name: text(x.name, 60), note: text(x.note, 300), ...(x.capital > 0 && Number.isFinite(x.capital) ? { capital: x.capital } : {}), updatedAt: finite(x.updatedAt, Date.now()),
  };
}
