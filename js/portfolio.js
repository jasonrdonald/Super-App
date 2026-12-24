// Portfolio arithmetic, without any UI. Trades and corporate actions replay in
// date order into FIFO lots, which is how Indian brokers and tax rules match
// sells to buys. Dates are 'YYYY-MM-DD' strings. Quantities and prices are in the
// units current at each point of the replay, so a split rewrites open lots.

import { CORPORATE_ACTIONS, PUBLIC_ISSUES, NOT_SPLITS } from './corporate-actions.js';

const EPS = 1e-9; // Below the 0.00000001 a coin can be credited in.

export const ISSUE_LABEL = { rights: 'Rights issue', ipo: 'IPO allotment', transfer: 'Broker transfer', other: 'Other' };

/* ---------- symbols ---------- */

// Zerodha adds the trading series to some holdings symbols, e.g. GOLDBEES-E.
export const baseSymbol = s => s.replace(/-(E|BL|BE|F|SM|ST|BZ|T)$/, '');

// Trades keep the symbol of their day, so a later rename shows up as a different
// symbol on the same ISIN. The holdings file has today's name for that ISIN.
export function symbolMap(trades, holdings) {
  const byIsin = new Map(holdings.filter(h => h.isin).map(h => [h.isin, baseSymbol(h.symbol)]));
  const map = new Map();
  for (const t of trades) {
    const to = byIsin.get(t.isin);
    if (to && to !== baseSymbol(t.symbol)) map.set(t.symbol, to);
  }
  return map;
}

/* ---------- lots ---------- */

const qtyOf = lots => lots.reduce((n, l) => n + l.qty, 0);
const costOf = lots => lots.reduce((n, l) => n + l.qty * l.price, 0);

// Divides the lots a send took: what arrived comes first in FIFO order, and the
// rest went on fees.
export function splitTaken(taken, arrived) {
  const kept = [], rest = [];
  let left = arrived;
  for (const lot of taken) {
    const take = Math.min(lot.qty, Math.max(left, 0));
    left -= take;
    if (take > EPS) kept.push({ ...lot, qty: take });
    if (lot.qty - take > EPS) rest.push({ ...lot, qty: lot.qty - take });
  }
  return { kept, rest, restCost: costOf(rest), restQty: qtyOf(rest), keptCost: costOf(kept) };
}

// Whole shares only, so a holding rounds down. Brokers keep the full cost through
// a split or bonus, but in a merger the fraction leaves with its share of the
// cost, because it is paid out in cash.
// Each lot remembers how its shares changed: `factor` gives back the shares
// originally bought, and `steps` says why.
function rescale(lots, ratio, keepCost, step, fractional) {
  const before = qtyOf(lots);
  if (!before) return lots;
  // US brokers hold fractions of a share, so nothing rounds there.
  const target = fractional ? before * ratio : Math.floor(before * ratio + EPS);
  if (!target) return [];
  const k = target / before;
  return lots.map(l => ({
    ...l, qty: l.qty * k, price: l.price / (keepCost ? k : ratio),
    factor: (l.factor ?? 1) * k, steps: [...(l.steps ?? []), step],
  }));
}

export const originalShares = lot => lot.qty / (lot.factor ?? 1);

function takeFifo(p, want, onTake) {
  let left = want;
  while (left > EPS && p.lots.length) {
    const lot = p.lots[0];
    const take = Math.min(lot.qty, left);
    onTake?.(lot, take);
    lot.qty -= take;
    left -= take;
    if (lot.qty <= EPS) p.lots.shift();
  }
  return left;
}

const newPosition = symbol => ({ symbol, lots: [], realized: [], events: [], unmatched: 0, dividends: 0, dividendEvents: [] });

function positionOf(state, symbol) {
  if (!state.has(symbol)) state.set(symbol, newPosition(symbol));
  return state.get(symbol);
}

/* ---------- replay ---------- */

function applyAction(state, a, fractional) {
  const p = positionOf(state, a.symbol);
  const held = qtyOf(p.lots);
  const ratio = a.num && a.den ? `${a.num}:${a.den}` : '';
  const log = (pos, extra) => pos.events.push({ kind: a.type, date: a.date, ratio, note: a.note ?? '', ...extra });

  if (a.type === 'allot') {
    const source = `${ISSUE_LABEL[a.issue]}${a.party ? ` ${a.direction === 'out' ? 'to' : 'from'} ${a.party}` : ''}`;
    if (a.direction === 'out') {
      // A transfer moves shares and their cost away, so only a priced exit is a sale.
      const sold = a.issue === 'other' && a.price > 0;
      takeFifo(p, a.qty, sold ? (lot, take) => p.realized.push({ buyDate: lot.date, sellDate: a.date, qty: take, cost: lot.price, price: a.price }) : null);
      log(p, { qty: -a.qty, price: a.price, source });
      return;
    }
    p.lots.push({ qty: a.qty, price: a.price, date: a.date, origin: a.symbol, source });
    p.lots.sort((x, y) => x.date.localeCompare(y.date));
    log(p, { qty: a.qty, price: a.price, source, auto: !!a.auto });
    return;
  }
  if (a.type === 'arrive') {
    // Coins from a linked transfer keep the date and cost they were bought at.
    p.lots.push(...a.lots.map(l => ({ ...l, source: a.source })));
    p.lots.sort((x, y) => x.date.localeCompare(y.date));
    log(p, { qty: qtyOf(a.lots), source: a.source, cost: costOf(a.lots), lots: a.lots.map(l => ({ date: l.date, qty: l.qty, price: l.price })) });
    return;
  }
  if (a.type === 'adjust') {
    // Brings a position to what the broker reports, for what no file records.
    const delta = a.qty - held;
    // Some brokers don't report a cost, so only the shares added get one, chosen by you.
    if (a.avg == null) {
      if (delta > EPS) p.lots.push({ qty: delta, price: a.price ?? 0, date: a.date, origin: a.symbol, source: 'Broker adjustment' });
      else if (delta < -EPS) takeFifo(p, -delta);
      log(p, { qty: delta, price: a.price ?? 0 });
      return;
    }
    const target = a.qty * a.avg;
    if (delta > EPS) {
      const price = Math.max(0, (target - costOf(p.lots)) / delta);
      p.lots.push({ qty: delta, price, date: a.date, origin: a.symbol, source: 'Broker adjustment' });
      log(p, { qty: delta, price });
    } else {
      if (delta < -EPS) takeFifo(p, -delta);
      log(p, { qty: delta });
    }
    const cost = costOf(p.lots);
    if (cost > 0) p.lots.forEach(l => { l.price *= target / cost; });
    return;
  }
  if (!held) return;
  if (a.type === 'split' || a.type === 'bonus') {
    const label = a.type === 'bonus' ? 'Bonus' : 'Split';
    p.lots = rescale(p.lots, a.num / a.den, true, `${label} ${ratio} on ${a.date}${a.note ? ` (${a.note})` : ''}`, fractional);
    log(p, { qty: qtyOf(p.lots) - held });
  } else if (a.type === 'rename' || a.type === 'merger') {
    const to = positionOf(state, a.to);
    const moved = a.type === 'merger' ? rescale(p.lots, a.num / a.den, false, `Merger ${ratio} from ${a.symbol} into ${a.to} on ${a.date}`, fractional) : p.lots;
    p.lots = [];
    to.lots = [...to.lots, ...moved].sort((x, y) => x.date.localeCompare(y.date));
    log(p, { qty: -held, to: a.to });
    log(to, { qty: qtyOf(moved), from: a.symbol, cost: costOf(moved), lots: moved.map(l => ({ date: l.date, qty: l.qty, price: l.price })) });
  } else if (a.type === 'demerger') {
    const to = positionOf(state, a.to);
    const share = `${(a.costShare * 100).toFixed(2)}%`;
    const split = rescale(p.lots.map(l => ({ ...l, price: l.price * a.costShare })), a.num / a.den, false, `Demerger ${ratio} from ${a.symbol} on ${a.date}, took ${share} of its cost`, fractional);
    p.lots.forEach(l => {
      l.price *= 1 - a.costShare;
      l.steps = [...(l.steps ?? []), `Demerger of ${a.to} on ${a.date}, ${share} of cost moved to it`];
    });
    to.lots = [...to.lots, ...split].sort((x, y) => x.date.localeCompare(y.date));
    log(p, { qty: 0, to: a.to });
    log(to, { qty: qtyOf(split), from: a.symbol, cost: costOf(split), lots: split.map(l => ({ date: l.date, qty: l.qty, price: l.price })) });
  }
}

// Same-day buys and sells pair with each other first, so an intraday round trip
// never touches the delivery lots. This also covers selling before buying.
function settleDay(p, date, trades) {
  const buys = trades.filter(t => t.side === 'buy').map(t => ({ t, left: t.qty }));
  const sells = trades.filter(t => t.side === 'sell').map(t => ({ t, left: t.qty, gain: 0, intraday: 0 }));
  let b = 0;
  for (const s of sells) {
    while (s.left > EPS && b < buys.length) {
      const take = Math.min(s.left, buys[b].left);
      p.realized.push({ buyDate: date, sellDate: date, qty: take, cost: buys[b].t.price, price: s.t.price, intraday: true });
      s.gain += take * (s.t.price - buys[b].t.price);
      s.intraday += take;
      s.left -= take;
      buys[b].left -= take;
      if (buys[b].left <= EPS) b++;
    }
  }
  for (const { t, left } of buys) {
    if (left > EPS) p.lots.push({ qty: left, price: t.price, date, origin: t.symbol, source: t.note || undefined });
    p.events.push({ kind: 'buy', date, qty: t.qty, price: t.price, exchange: t.exchange, origin: t.origin, tradeId: t.id, manual: t.manual, intraday: t.qty - left, source: t.note || undefined });
  }
  // Coins sent elsewhere or paid as fees leave with their cost, and aren't a sale.
  // `taken` keeps the lots, so a linked transfer can carry them to the other account.
  for (const t of trades.filter(x => x.side === 'out')) {
    const taken = [];
    takeFifo(p, t.qty, (lot, take) => taken.push({ ...lot, qty: take }));
    p.events.push({ kind: 'out', date, qty: -t.qty, origin: t.origin, source: t.note || undefined, tradeId: t.id, manual: t.manual, taken });
  }
  for (const s of sells) {
    const taken = [];
    const short = takeFifo(p, s.left, (lot, take) => {
      p.realized.push({ buyDate: lot.date, sellDate: date, qty: take, cost: lot.price, price: s.t.price });
      s.gain += take * (s.t.price - lot.price);
      taken.push({ date: lot.date, price: lot.price, qty: take, factor: lot.factor ?? 1 });
    });
    // Nothing left to match means the shares were bought before the tradebooks start.
    p.unmatched += short;
    // `taken` and `kept` let a report see which lots a sale used and which it left.
    const kept = p.lots.map(l => ({ date: l.date, price: l.price, qty: l.qty, factor: l.factor ?? 1 }));
    p.events.push({ kind: 'sell', date, qty: s.t.qty, price: s.t.price, exchange: s.t.exchange, origin: s.t.origin, tradeId: s.t.id, manual: s.t.manual, gain: s.gain, intraday: s.intraday, unmatched: short > EPS ? short : 0, taken, kept });
  }
}

// Yahoo quotes dividends in today's share units, so each one is multiplied back
// by the splits that came after it.
function creditDividends(state, date, divs, actions) {
  for (const d of divs) {
    const p = state.get(d.symbol);
    const held = p ? qtyOf(p.lots) : 0;
    if (held <= EPS) continue;
    const later = actions.filter(a => (a.type === 'split' || a.type === 'bonus') && a.symbol === d.symbol && a.date > date);
    const perShare = later.reduce((v, a) => v * a.num / a.den, d.amount);
    const amount = held * perShare;
    p.dividends += amount;
    p.dividendEvents.push({ date, qty: held, perShare, amount });
    p.events.push({ kind: 'dividend', date, qty: held, price: perShare, amount });
  }
}

// `dividends` is a list of { symbol, date, amount }.
export function replay(trades, actions, dividends = [], fractional = false) {
  const group = (list, key) => list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map());
  const tradeDays = group(trades, t => t.date);
  const actionDays = group(actions, a => a.date);
  const divDays = group(dividends, d => d.date);
  const dates = [...new Set([...tradeDays.keys(), ...actionDays.keys(), ...divDays.keys()])].sort();
  const state = new Map();
  for (const date of dates) {
    // On an ex-date the dividend goes to whoever held the day before, and a
    // split applies before that day's trades.
    creditDividends(state, date, divDays.get(date) ?? [], actions);
    for (const a of actionDays.get(date) ?? []) applyAction(state, a, fractional);
    const bySymbol = group(tradeDays.get(date) ?? [], t => t.symbol);
    for (const [symbol, list] of bySymbol) {
      settleDay(positionOf(state, symbol), date, [...list].sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '')));
    }
  }
  return state;
}

/* ---------- returns ---------- */

const dayNumber = s => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 864e5;

// Annual return on dated cash flows, as a percentage: money in is negative, money
// out positive. Null when there's nothing to solve, such as all flows on one day.
export function xirr(flows) {
  const list = flows.filter(f => f.amount);
  if (!list.some(f => f.amount > 0) || !list.some(f => f.amount < 0)) return null;
  const days = list.map(f => dayNumber(f.date));
  const first = Math.min(...days);
  if (Math.max(...days) === first) return null;
  const terms = list.map((f, i) => [f.amount, (days[i] - first) / 365]);
  const npv = rate => terms.reduce((n, [amount, years]) => n + amount / (1 + rate) ** years, 0);
  let low = -0.9999, high = 100;
  let atLow = npv(low);
  if (atLow * npv(high) > 0) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const at = npv(mid);
    if (atLow * at > 0) { low = mid; atLow = at; } else high = mid;
  }
  return (low + high) / 2 * 100;
}

// What went in and came out of a holding. Lots are used rather than trades, so a
// merger or demerger keeps the original dates and cost.
function cashFlows(p, value) {
  const flows = [];
  if (value != null) {
    p.lots.forEach(l => flows.push({ date: l.date, amount: -l.qty * l.price }));
    if (value) flows.push({ date: new Date().toISOString().slice(0, 10), amount: value });
  }
  p.realized.forEach(r => {
    flows.push({ date: r.buyDate, amount: -r.qty * r.cost }, { date: r.sellDate, amount: r.qty * r.price });
  });
  p.dividendEvents.forEach(d => flows.push({ date: d.date, amount: d.amount }));
  return flows;
}

/* ---------- holdings ---------- */

// The curated list plus Yahoo Finance's splits. A curated entry wins over a Yahoo
// one for the same event. A curated split with a guessed date (`approx`) gives way
// to any Yahoo split of the same ratio for that ticker, so it is never counted twice.
export function allActions(market) {
  const yahoo = market.flatMap(m => (m.splits ?? []).map(s => ({ type: 'split', symbol: m.symbol, date: s.date, num: s.num, den: s.den, note: 'From Yahoo Finance' })));
  const ratio = (a, b) => a.symbol === b.symbol && a.num === b.num && a.den === b.den;
  const same = (a, b) => ratio(a, b) && a.date === b.date;
  const real = yahoo.filter(y => !NOT_SPLITS.some(n => n.symbol === y.symbol && n.date === y.date));
  const curated = CORPORATE_ACTIONS.filter(c => !(c.approx && real.some(y => ratio(c, y))));
  return [...real.filter(y => !curated.some(c => same(c, y))), ...curated];
}

const isWhole = n => Math.abs(n - Math.round(n)) < 1e-3;

// Works out which published rights issues and IPOs explain a shortfall. Tradebooks
// miss these, so the test is strict: a rights issue must equal what the shares
// held on the record date were entitled to, and an IPO must be whole lots.
// Anything else stays a difference to review. `own` allotments replace these.
function issuesFor(named, holdings, actions, first, own) {
  const out = [];
  for (const issue of PUBLIC_ISSUES) {
    if (own.some(a => a.type === 'allot' && a.symbol === issue.symbol && a.issue === issue.kind)) continue;
    const p = first.get(issue.symbol);
    const row = holdings.find(h => baseSymbol(h.symbol) === issue.symbol);
    if (!p && !row) continue;
    // Shortfalls are in today's shares and allotments in the shares of their day.
    const later = actions
      .filter(a => (a.type === 'split' || a.type === 'bonus') && a.symbol === issue.symbol && a.date > issue.date)
      .reduce((n, a) => n * a.num / a.den, 1);
    const short = row ? (row.qty - qtyOf(p?.lots ?? [])) / later : 0;
    let qty = 0;
    if (issue.kind === 'rights') {
      const before = replay(named.filter(t => t.date <= issue.record), actions.filter(a => a.date <= issue.record));
      const held = qtyOf(before.get(issue.symbol)?.lots ?? []);
      const entitled = Math.floor(held * issue.num / issue.den + EPS);
      if (entitled && Math.abs(short - entitled) < 1e-3) qty = entitled;
    } else {
      const need = short + (p?.unmatched ?? 0);
      if (need > EPS && isWhole(need / issue.lot)) qty = need;
    }
    if (!qty) continue;
    const terms = issue.kind === 'rights' ? `${issue.num}:${issue.den} rights at ₹${issue.price}, record date ${issue.record}` : `IPO at ₹${issue.price}, lot of ${issue.lot}`;
    out.push({ type: 'allot', issue: issue.kind, symbol: issue.symbol, date: issue.date, qty, price: issue.price, auto: true, note: `${terms}, from published terms` });
  }
  return out;
}

// Takes `qty` off a list of trades, last first. False, changing nothing, if they
// don't hold that much.
function deduct(list, qty, left) {
  if (list.reduce((n, t) => n + left.get(t), 0) < qty - 1e-6) return false;
  let rest = qty;
  for (const t of [...list].reverse()) {
    const take = Math.min(left.get(t), rest);
    left.set(t, left.get(t) - take);
    rest -= take;
  }
  return true;
}

// Takes each cost reset's in-between trade out of the trades: the recent buys the
// sale left, and that much of the sale. The long-held shares then stay with their
// first cost and date. The trade's own result leaves with it, and is listed.
function dropResets(named, state, us) {
  const left = new Map(named.map(t => [t, t.qty]));
  const dropped = [];
  for (const p of state.values()) {
    for (const x of basisResets(p, us)) {
      const trial = new Map(left);
      const sells = named.filter(t => t.symbol === p.symbol && t.side === 'sell' && t.date === x.date);
      // Kept lots are in the shares of the sale's day, and trades in the shares of
      // their own day, so a split in between is undone first.
      const buys = x.tradeLots.map(l => ({ l, list: named.filter(t => t.symbol === p.symbol && t.side === 'buy' && t.date === l.date)
        .sort((a, b) => Math.abs(b.price - (l.price * (l.factor ?? 1))) - Math.abs(a.price - (l.price * (l.factor ?? 1)))) }));
      if (!deduct(sells, x.tradeQty, trial) || !buys.every(({ l, list }) => deduct(list, l.qty / (l.factor ?? 1), trial))) continue;
      trial.forEach((v, k) => left.set(k, v));
      const cost = costOf(x.tradeLots);
      dropped.push({ symbol: p.symbol, date: x.date, qty: x.tradeQty, price: x.price, buys: x.tradeLots, cost, gain: x.tradeQty * x.price - cost });
    }
  }
  const trades = named.map(t => (left.get(t) === t.qty ? t : { ...t, qty: left.get(t) })).filter(t => t.qty > EPS);
  return { trades, dropped };
}

// `skipResets` leaves out the in-between trades behind cost resets, repeating
// until none are left, as one taken out can show another. The trades left out are
// on the result as `dropped`.
export function buildPositions({ trades, holdings = [], market = [], own = [], fractional = false, skipResets = false }) {
  const map = symbolMap(trades, holdings);
  let named = trades.map(t => {
    const symbol = map.get(t.symbol) ?? baseSymbol(t.symbol);
    return { ...t, symbol, origin: t.symbol };
  });
  const dividends = market.flatMap(m => (m.dividends ?? []).map(d => ({ symbol: m.symbol, date: d.date, amount: d.amount })));
  // The account's own adjustments run last on a date, once everything else has landed.
  const actions = [...allActions(market), ...own];
  const issues = issuesFor(named, holdings, actions, replay(named, actions, [], fractional), own);
  let state = replay(named, [...issues, ...actions], dividends, fractional);
  const dropped = [];
  for (let pass = 0; skipResets && pass < 5; pass++) {
    const out = dropResets(named, state, fractional);
    if (!out.dropped.length) break;
    dropped.push(...out.dropped);
    named = out.trades;
    state = replay(named, [...issues, ...actions], dividends, fractional);
  }
  state.dropped = dropped;
  return state;
}

// The periods a change in value is shown over. 1D is the day's change; the rest come
// from each quote's percentage change over the period.
// All is since you bought: what today's holding has gained on its cost.
export const CHANGE_PERIODS = ['1d', '5d', '1m', '6m', 'ytd', '1y', 'all'];

// A stock quote saved before period changes were kept still has its own returns.
const storedPerf = f => f && { '5d': f.perf1w, '1m': f.perf1m, '6m': f.perf6m, ytd: f.perfYtd, '1y': f.perf1y };

// One line of the holdings table, with `quote` as { price, change, changePct, perf }.
export function summarizePosition(p, quote) {
  const qty = qtyOf(p.lots);
  const cost = costOf(p.lots);
  const soldCost = p.realized.reduce((n, r) => n + r.qty * r.cost, 0);
  const sold = p.realized.reduce((n, r) => n + r.qty * r.price, 0);
  const price = quote?.price ?? null;
  const value = price == null ? null : qty * price;
  const gain = value == null ? null : value - cost;
  const prev = price == null || quote.change == null ? null : price - quote.change;
  const dayGain = prev == null ? null : qty * quote.change;
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const dividends12m = p.dividendEvents.filter(d => d.date >= yearAgo).reduce((n, d) => n + d.amount, 0);
  const flows = cashFlows(p, value);
  // What today's holding gained over each period, as if held throughout it.
  const changes = Object.fromEntries(CHANGE_PERIODS.map(k => {
    if (k === '1d') return [k, dayGain];
    if (k === 'all') return [k, gain];
    const start = quote?.starts?.[k];
    const pct = start > 0 && price ? (price / start - 1) * 100 : (quote?.perf ?? storedPerf(quote?.f))?.[k];
    return [k, value == null || !Number.isFinite(pct) || pct <= -100 ? null : value - value / (1 + pct / 100)];
  }));
  return {
    changes,
    flows, xirr: xirr(flows),
    dividends12m, yieldOnCost: cost > 0 ? dividends12m / cost * 100 : null,
    symbol: p.symbol, qty, avg: qty > EPS ? cost / qty : 0, price, cost, value,
    dividends: p.dividends,
    dayGain,
    dayPct: prev ? quote.change / prev * 100 : null,
    gain,
    gainPct: gain != null && cost > 0 ? gain / cost * 100 : null,
    soldCost,
    realized: sold - soldCost,
    realizedPct: soldCost > 0 ? (sold - soldCost) / soldCost * 100 : null,
  };
}

export function summarizeAll(rows) {
  const sum = key => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
  const priced = rows.filter(r => r.value != null);
  const value = sum('value');
  const pricedCost = priced.reduce((n, r) => n + r.cost, 0);
  const gain = value - pricedCost;
  const dayGain = sum('dayGain');
  const prevValue = value - dayGain;
  const soldCost = sum('soldCost');
  return {
    xirr: xirr(rows.flatMap(r => r.flows ?? [])),
    // Dividends on what's sold are in here too, so this runs a little high after a big sale.
    yieldOnCost: sum('cost') ? sum('dividends12m') / sum('cost') * 100 : null,
    realizedPct: soldCost ? sum('realized') / soldCost * 100 : null,
    // Invested covers only what has a price, so it compares with the total shown.
    value, cost: pricedCost, gain,
    gainPct: pricedCost ? gain / pricedCost * 100 : 0,
    dayGain, dayPct: prevValue ? dayGain / prevValue * 100 : 0,
    dividends: sum('dividends'), realized: sum('realized'),
    unpriced: rows.filter(r => r.qty > EPS && r.value == null).length,
    // Each period's change on the holdings that have one, its share of their value then,
    // and how many priced holdings go without.
    changes: Object.fromEntries(CHANGE_PERIODS.map(k => {
      const known = priced.filter(r => r.qty > EPS && r.changes?.[k] != null);
      const amount = known.reduce((n, r) => n + r.changes[k], 0);
      const before = known.reduce((n, r) => n + r.value, 0) - amount;
      return [k, { amount: known.length ? amount : null, pct: known.length && before ? amount / before * 100 : null, missing: priced.filter(r => r.qty > EPS).length - known.length }];
    })),
  };
}

// The cost of the shares held at the end of `date`: lots bought by then, plus
// sold lots that hadn't been sold yet. Splits don't change a lot's total cost.
export function costHeldAt(p, date) {
  const open = p.lots.filter(l => l.date <= date).reduce((n, l) => n + l.qty * l.price, 0);
  const later = p.realized.filter(r => r.buyDate <= date && r.sellDate > date).reduce((n, r) => n + r.qty * r.cost, 0);
  return open + later;
}

export const positionQty = p => qtyOf(p.lots);
export const positionCost = p => costOf(p.lots);

/* ---------- stored shapes ---------- */

// Backups come from outside the app, and one bad number would poison every
// total, so rows that don't fit are dropped.
const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = v => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);

export function cleanAccount(x) {
  if (!isId(x?.id)) return null;
  const t = Date.now();
  return {
    id: x.id, name: text(x.name, 80) || 'Broker account', broker: text(x.broker, 80) || 'Other',
    kind: ['stock', 'mf', 'crypto'].includes(x.kind) ? x.kind : 'stock', clientId: text(x.clientId, 40),
    currency: x.currency === 'USD' ? 'USD' : 'INR',
    // Tickers this account holds that the bucket reconciliation leaves out.
    ...(Array.isArray(x.bucketIgnore) && x.bucketIgnore.length ? { bucketIgnore: [...new Set(x.bucketIgnore.map(s => text(s, 120)).filter(Boolean))].slice(0, 100) } : {}),
    // Tickers no longer active, left out of holdings, totals and public data.
    ...(Array.isArray(x.ignoreTickers) && x.ignoreTickers.length ? { ignoreTickers: [...new Set(x.ignoreTickers.map(s => text(s, 120)).filter(Boolean))].slice(0, 500) } : {}),
    // An inactive broker, kept off the Portfolio page.
    ...(x.hidden === true ? { hidden: true } : {}),
    createdAt: finite(x.createdAt, t), updatedAt: finite(x.updatedAt, t),
  };
}

export function cleanTrade(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !x.symbol || !isDate(x.date)) return null;
  if (!['buy', 'sell', 'out'].includes(x.side) || !(x.qty > 0) || !Number.isFinite(x.qty) || !(x.price >= 0) || !Number.isFinite(x.price)) return null;
  return {
    id: text(x.id, 300), accountId: x.accountId, symbol: text(x.symbol, 120), isin: text(x.isin, 20), date: x.date, side: x.side,
    qty: x.qty, price: x.price, exchange: text(x.exchange, 20), series: text(x.series, 20), tradeId: text(x.tradeId, 60), time: text(x.time, 30),
    kind: x.kind === 'mf' ? 'mf' : 'stock', manual: !!x.manual, note: text(x.note, 80), updatedAt: finite(x.updatedAt, Date.now()),
  };
}

export function cleanHoldingsFile(x) {
  if (!isId(x?.id) || !isDate(x.asOf) || !Array.isArray(x.rows)) return null;
  const rows = x.rows.filter(r => r && r.symbol && Number.isFinite(r.qty)).map(r => ({
    symbol: text(r.symbol, 120), isin: text(r.isin, 20), kind: r.kind === 'mf' ? 'mf' : 'stock', sector: text(r.sector, 80),
    qty: r.qty, avg: finite(r.avg), close: finite(r.close),
  }));
  return { id: x.id, asOf: x.asOf, rows, updatedAt: finite(x.updatedAt, Date.now()) };
}

export function cleanAdjustment(x) {
  if (!isId(x?.id) || !isId(x.accountId) || !['adjust', 'allot'].includes(x.type) || !x.symbol || !isDate(x.date) || !(x.qty >= 0)) return null;
  const t = Date.now();
  return {
    id: x.id, accountId: x.accountId, type: x.type, symbol: text(x.symbol, 120), date: x.date, qty: finite(x.qty),
    avg: x.avg >= 0 && x.avg !== null ? x.avg : null, price: finite(x.price), issue: x.issue in ISSUE_LABEL ? x.issue : 'rights',
    direction: x.direction === 'out' ? 'out' : 'in', party: text(x.party, 80), note: text(x.note), createdAt: finite(x.createdAt, t), updatedAt: finite(x.updatedAt, t),
  };
}

export function cleanContract(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !x.coin || !isDate(x.start)) return null;
  return {
    id: text(x.id, 200), accountId: x.accountId, coin: text(x.coin, 20), contract: text(x.contract, 60), start: x.start,
    maturity: isDate(x.maturity) ? x.maturity : '', rate: text(x.rate, 20), tenure: text(x.tenure, 20), principal: finite(x.principal),
    earned: finite(x.earned), status: text(x.status, 40), updatedAt: finite(x.updatedAt, Date.now()),
  };
}

export function cleanTransfer(x) {
  if (typeof x?.id !== 'string' || typeof x.tradeId !== 'string' || !isId(x.fromAccountId) || !x.coin || !isDate(x.date)) return null;
  return {
    id: text(x.id, 340), tradeId: text(x.tradeId, 300), coin: text(x.coin, 20), date: x.date, fromAccountId: x.fromAccountId,
    toAccountId: isId(x.toAccountId) ? x.toAccountId : '', received: finite(x.received), networkFee: finite(x.networkFee), note: text(x.note), updatedAt: finite(x.updatedAt, Date.now()),
  };
}

export function cleanFee(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !isDate(x.date) || !x.kind) return null;
  return {
    id: text(x.id, 400), accountId: x.accountId, date: x.date, kind: text(x.kind, 40), coin: text(x.coin, 20), qty: finite(x.qty),
    amount: finite(x.amount), tradeId: text(x.tradeId, 300), updatedAt: finite(x.updatedAt, Date.now()),
  };
}

export function cleanNote(x) {
  if (typeof x?.id !== 'string' || !isId(x.accountId) || !x.symbol) return null;
  return { id: text(x.id, 300), accountId: x.accountId, symbol: text(x.symbol, 120), reviewed: !!x.reviewed, comment: text(x.comment, 2000), updatedAt: finite(x.updatedAt, Date.now()) };
}

export function cleanMarket(x) {
  if (!x?.symbol) return null;
  const list = v => (Array.isArray(v) ? v : []);
  const out = {
    symbol: text(x.symbol, 120),
    splits: list(x.splits).filter(s => isDate(s?.date) && s.num > 0 && s.den > 0).map(s => ({ date: s.date, num: s.num, den: s.den })),
    dividends: list(x.dividends).filter(d => isDate(d?.date) && Number.isFinite(d.amount)).map(d => ({ date: d.date, amount: d.amount })),
  };
  if (x.name) out.name = text(x.name, 120);
  if (x.f && typeof x.f === 'object') {
    out.f = Object.fromEntries(Object.entries(x.f).filter(([, v]) => Number.isFinite(v) || typeof v === 'string').map(([k, v]) => [text(k, 40), typeof v === 'string' ? text(v, 80) : v]));
  }
  if (Number.isFinite(x.schemeCode)) out.schemeCode = x.schemeCode;
  if (Number.isFinite(x.eventsAt)) out.eventsAt = x.eventsAt;
  if (x.starts && typeof x.starts === 'object') {
    const starts = Object.fromEntries(CHANGE_PERIODS.filter(k => Number.isFinite(x.starts[k]) && x.starts[k] > 0).map(k => [k, x.starts[k]]));
    if (Object.keys(starts).length) out.starts = starts;
  }
  if (Number.isFinite(x.longAt)) out.longAt = x.longAt;
  if (Number.isFinite(x.startsAt)) out.startsAt = x.startsAt;
  // A market strip ticker's first monthly price, for its All change.
  if (Number.isFinite(x.allStart) && x.allStart > 0) out.allStart = x.allStart;
  if (typeof x.allFrom === 'string') out.allFrom = text(x.allFrom, 10);
  // Nifty index member lists, by index id, for the Index grouping.
  if (x.members && typeof x.members === 'object') {
    const members = Object.fromEntries(Object.entries(x.members).filter(([, l]) => Array.isArray(l)).map(([id, l]) => [text(id, 20), l.filter(s => typeof s === 'string').map(s => text(s, 40))]));
    if (Object.keys(members).length) out.members = members;
  }
  if (typeof x.coinId === 'string') out.coinId = text(x.coinId, 80);
  if (x.perf && typeof x.perf === 'object') {
    const perf = Object.fromEntries(CHANGE_PERIODS.filter(k => Number.isFinite(x.perf[k])).map(k => [k, x.perf[k]]));
    if (Object.keys(perf).length) out.perf = perf;
  }
  if (Number.isFinite(x.price)) Object.assign(out, { price: x.price, change: Number.isFinite(x.change) ? x.change : null, changePct: Number.isFinite(x.changePct) ? x.changePct : null, quotedAt: finite(x.quotedAt) });
  return out;
}

/* ---------- reconciliation ---------- */

// Compares the replay with the broker's holdings file, line by line.
/* ---------- cost basis resets ---------- */

// The date `years` before or after a 'YYYY-MM-DD' date.
const shiftYears = (date, years) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;

// Takes `qty` from the end of a list of lots, newest last, keeping their order.
function tail(lots, qty) {
  const out = [];
  let left = qty;
  for (let i = lots.length - 1; i >= 0 && left > EPS; i--) {
    const take = Math.min(lots[i].qty, left);
    out.unshift({ ...lots[i], qty: take });
    left -= take;
  }
  return out;
}

// Sales are matched to the oldest shares first. So when a long-term holding is
// topped up for a short trade and that trade is sold, the sale takes the long-held
// shares and leaves the new ones: the trade looks closed, but the holding now
// carries the newer, usually higher, cost and a new purchase date.
// Each reset says how many long-term shares went in place of recent ones: the
// smaller of the long-term shares the sale took and the recent shares it left.
// Had the sale taken the recent shares first, it would have used the newest of
// them, and the oldest long-term shares would have gone anyway, so the shares
// counted are the newest of the long-term ones taken.
// A day's sales count together, as a later sale that day can take the recent
// shares an earlier one left. `us` uses the 24-month long-term rule for US shares.
export function basisResets(p, us = false) {
  const years = us ? 2 : 1;
  const longTerm = (buy, sell) => sell > shiftYears(buy, years);
  const days = new Map();
  for (const e of p.events) {
    if (e.kind !== 'sell' || !e.taken) continue;
    const d = days.get(e.date) ?? { date: e.date, taken: [], kept: [], sold: 0, proceeds: 0 };
    const qty = e.qty - (e.intraday ?? 0);
    d.taken.push(...e.taken);
    d.kept = e.kept;
    d.sold += qty;
    d.proceeds += qty * e.price;
    days.set(e.date, d);
  }
  const out = [];
  for (const e of days.values()) {
    if (!e.sold) continue;
    e.price = e.proceeds / e.sold;
    const old = e.taken.filter(l => longTerm(l.date, e.date));
    const recent = e.kept.filter(l => !longTerm(l.date, e.date) && l.date <= e.date);
    const qty = Math.min(qtyOf(old), qtyOf(recent));
    if (qty <= EPS) continue;
    const oldLots = tail(old, qty);
    const newLots = tail(recent, qty);
    // The whole in-between trade: as much of the sale as the recent shares held
    // before it cover, newest first, whichever shares the sale actually took.
    const recentAll = [...e.taken.filter(l => !longTerm(l.date, e.date)), ...recent].sort((a, b) => a.date.localeCompare(b.date));
    const tradeQty = Math.min(e.sold, qtyOf(recentAll));
    const tradeLots = tail(recentAll, tradeQty);
    const oldCost = costOf(oldLots), newCost = costOf(newLots);
    const lastNew = newLots.reduce((d, l) => (l.date > d ? l.date : d), '');
    out.push({
      symbol: p.symbol, date: e.date, price: e.price, qty, sold: e.sold,
      oldLots, newLots, oldCost, newCost,
      // The rise in the holding's cost, and the long-term gain this sale took.
      costRaise: newCost - oldCost,
      longGain: qty * e.price - oldCost,
      // What the sale would have made on the recent shares instead.
      shortGain: qty * e.price - newCost,
      // The day the replacing shares count as long term again.
      longAgain: shiftYears(lastNew, years),
      // Whether the replacing shares are still held, going by purchase date.
      held: newLots.some(n => p.lots.some(l => l.date === n.date)),
      tradeQty, tradeLots,
    });
  }
  return out;
}

export function reconcile(positions, holdings) {
  const out = [];
  const seen = new Set();
  for (const h of holdings) {
    const symbol = baseSymbol(h.symbol);
    seen.add(symbol);
    const p = positions.get(symbol);
    const qty = p ? qtyOf(p.lots) : 0;
    const avg = qty > EPS ? costOf(p.lots) / qty : 0;
    // Holdings files round fund units, some to two decimals.
    const qtyOk = Math.abs(qty - h.qty) < 0.006;
    // A broker that reports no cost can only be checked on quantity.
    const avgOk = !h.avg || Math.abs(avg - h.avg) / h.avg < 0.005;
    out.push({ symbol, qty, avg, fileQty: h.qty, fileAvg: h.avg, close: h.close, status: !p || !qty ? 'missing' : !qtyOk ? 'qty' : !avgOk ? 'cost' : 'ok' });
  }
  for (const [symbol, p] of positions) {
    const qty = qtyOf(p.lots);
    if (!seen.has(symbol) && qty > EPS) out.push({ symbol, qty, avg: costOf(p.lots) / qty, fileQty: 0, fileAvg: 0, status: 'extra' });
  }
  return out;
}
