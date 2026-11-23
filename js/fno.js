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
    let bought = 0, sold = 0, boughtQty = 0, soldQty = 0, shortFirst = null;
    for (const t of list) {
      const sign = t.side === 'buy' ? 1 : -1;
      if (sign > 0) { bought += t.qty * t.price; boughtQty += t.qty; } else { sold += t.qty * t.price; soldQty += t.qty; }
      shortFirst ??= sign < 0;
      let left = t.qty;
      while (left > EPS && open.length && Math.sign(open[0].qty) !== sign) {
        const lot = open[0];
        const take = Math.min(left, Math.abs(lot.qty));
        events.push({ date: t.date, amount: take * (sign < 0 ? t.price - lot.price : lot.price - t.price) });
        lot.qty -= Math.sign(lot.qty) * take;
        left -= take;
        if (Math.abs(lot.qty) < EPS) open.shift();
      }
      if (left > EPS) open.push({ qty: sign * left, price: t.price });
    }
    const openQty = open.reduce((n, l) => n + l.qty, 0);
    const expired = c.expiry && c.expiry < today;
    let status = Math.abs(openQty) < EPS ? 'Closed' : 'Open';
    if (status === 'Open' && expired) {
      const sheet = statements.find(s => s.accountId === accountId && s.from <= c.expiry && c.expiry <= s.to && s.lines.some(l => l.symbol === symbol));
      if (sheet) {
        const line = sheet.lines.find(l => l.symbol === symbol);
        const before = events.filter(e => e.date >= sheet.from && e.date <= sheet.to).reduce((n, e) => n + e.amount, 0);
        events.push({ date: c.expiry, amount: line.realized - before });
        status = 'Settled at expiry';
      } else if (c.kind === 'CE' || c.kind === 'PE') {
        events.push({ date: c.expiry, amount: open.reduce((n, l) => n - l.qty * l.price, 0) });
        status = 'Expired worthless';
      } else {
        status = 'Settlement missing';
      }
    }
    out.push({
      accountId, symbol, ...c, bought, sold, boughtQty, soldQty, openQty: status === 'Open' || status === 'Settlement missing' ? openQty : 0,
      openCost: open.reduce((n, l) => n + l.qty * l.price, 0), position: shortFirst ? 'Short' : 'Long',
      events, pnl: events.reduce((n, e) => n + e.amount, 0), status,
      first: list[0].date, last: events.at(-1)?.date ?? list.at(-1).date, trades: list.length,
    });
  }
  const byKey = new Map(out.map(c => [`${c.accountId}:${c.symbol}`, c]));
  for (const s of covered) {
    for (const e of [...s.exits].sort((a, b) => a.exit.localeCompare(b.exit))) {
      const k = `${s.accountId}:${e.symbol}`;
      let c = byKey.get(k);
      if (!c) {
        c = {
          accountId: s.accountId, symbol: e.symbol, ...parseContract(e.symbol), bought: 0, sold: 0, boughtQty: 0, soldQty: 0, openQty: 0, openCost: 0,
          position: e.buyValue ? 'Long' : 'Short', events: [], pnl: 0, status: 'Closed', first: e.entry, last: e.exit, trades: 0,
        };
        byKey.set(k, c);
        out.push(c);
      }
      c.bought += e.buyValue;
      c.sold += e.sellValue;
      c.boughtQty += e.qty;
      c.soldQty += e.qty;
      c.events.push({ date: e.exit, amount: e.profit, charges: e.charges });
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

/* ---------- storage ---------- */

const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = v => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);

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
      symbol: text(e.symbol, 60), entry: isDate(e.entry) ? e.entry : e.exit, exit: e.exit, qty: finite(e.qty), buyValue: finite(e.buyValue),
      sellValue: finite(e.sellValue), profit: e.profit, charges: finite(e.charges),
    })),
    updatedAt: finite(x.updatedAt, Date.now()),
  };
}
