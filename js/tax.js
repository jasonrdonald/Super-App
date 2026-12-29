// Estimates a resident individual's Indian income tax for a year from the kinds of
// income a portfolio and bank deposits make. Pure sums: the report gathers the figures.
//
// Rates are those for FY2025-26, which FY2026-27 kept. A later year uses them too,
// and the report says so.

export const TAX_YEARS = { first: 2025, last: 2026 };
export const LTCG_EXEMPT = 125000;
export const ADVANCE_TAX_FROM = 10000;
export const US_WITHHELD = 0.25;
const CESS = 0.04;
// The old regime leaves this much savings interest (not fixed deposits) untaxed.
export const SAVINGS_EXEMPT = 10000;
const LAKH = 1e5, CRORE = 1e7;

export const REGIMES = {
  new: {
    label: 'New regime', standard: 75000, basic: 4 * LAKH,
    slabs: [[4 * LAKH, 0], [8 * LAKH, 0.05], [12 * LAKH, 0.1], [16 * LAKH, 0.15], [20 * LAKH, 0.2], [24 * LAKH, 0.25], [Infinity, 0.3]],
    rebate: { upTo: 12 * LAKH, most: 60000, relief: true },
    surcharge: [[50 * LAKH, 0.1], [CRORE, 0.15], [2 * CRORE, 0.25]],
  },
  old: {
    label: 'Old regime', standard: 50000, basic: 2.5 * LAKH,
    slabs: [[2.5 * LAKH, 0], [5 * LAKH, 0.05], [10 * LAKH, 0.2], [Infinity, 0.3]],
    rebate: { upTo: 5 * LAKH, most: 12500 },
    surcharge: [[50 * LAKH, 0.1], [CRORE, 0.15], [2 * CRORE, 0.25], [5 * CRORE, 0.37]],
  },
};

// The heads of market and bank income. `slab` ones join your other income; the rest have
// their own rate. `days` of holding are settled by the report's own classing.
export const HEADS = {
  dividends: { label: 'Dividends', rate: 'Slab' },
  savings: { label: 'Savings account interest', rate: 'Slab' },
  fd: { label: 'Fixed deposit interest', rate: 'Slab' },
  cryptoInterest: { label: 'Crypto interest', rate: 'Slab' },
  fno: { label: 'F&O trading', rate: 'Slab' },
  intraday: { label: 'Intraday trading', rate: 'Slab' },
  stcg: { label: 'Short-term gains: shares and equity funds', short: 'STCG, equity', rate: '20%' },
  stcgSlab: { label: 'Short-term gains: US shares, gold, debt and overseas funds', short: 'STCG, other', rate: 'Slab' },
  ltcg: { label: 'Long-term gains: shares and equity funds', short: 'LTCG, equity', rate: '12.5%' },
  ltcgOther: { label: 'Long-term gains: US shares, gold and overseas funds', short: 'LTCG, other', rate: '12.5%' },
  crypto: { label: 'Crypto gains', rate: '30%' },
};
export const HEAD_KEYS = Object.keys(HEADS);

const pos = v => Math.max(0, v || 0);

export function slabTax(income, regime) {
  let tax = 0, from = 0;
  for (const [to, rate] of REGIMES[regime].slabs) {
    if (income > from) tax += (Math.min(income, to) - from) * rate;
    from = to;
  }
  return tax;
}

// A regime's taxed slabs as { from, to, rate, rebated }: what total income each
// covers, and whether the rebate cancels the slab tax of anyone within it.
export const slabBands = regime => REGIMES[regime].slabs.slice(1).map(([to, rate], i) => ({ from: REGIMES[regime].slabs[i][0], to, rate, rebated: to <= REGIMES[regime].rebate.upTo }));

// The slab an income just over `from` falls in, so a pick carries between regimes.
export const slabAt = (from, regime) => slabBands(regime).find(b => from < b.to);

// The rough way: everything at one slab's rate, with no other income known. So
// there's no tax-free band to use up and no surcharge.
function flat(x, band) {
  return {
    parts: { slab: band.rebated ? 0 : x.slab * band.rate, stcg: x.stcg * 0.2, ltcg: pos(x.ltcg - LTCG_EXEMPT) * 0.125, ltcgOther: x.ltcgOther * 0.125, crypto: x.crypto * 0.3 },
    rebate: 0, doubt: 0, total: x.slab + x.stcg + x.ltcg + x.ltcgOther + x.crypto,
  };
}

// Takes a loss out of the gains named, in order; returns what's left of the loss.
function setOff(loss, gains, keys) {
  for (const k of keys) {
    const used = Math.min(pos(gains[k]), loss);
    gains[k] -= used;
    loss -= used;
  }
  return loss;
}

// Tax before cess, with surcharge, on income already set off. `x.slab` is what the
// slabs tax, of which `x.dividends` is dividends; the rest are at special rates.
function charge(x, regime) {
  const R = REGIMES[regime];
  // What the slab income leaves of the tax-free band covers capital gains, not crypto.
  let room = pos(R.basic - x.slab);
  const cover = v => { const used = Math.min(room, v); room -= used; return v - used; };
  const special = {
    stcg: cover(x.stcg) * 0.2,
    ltcgOther: cover(x.ltcgOther) * 0.125,
    ltcg: cover(pos(x.ltcg - LTCG_EXEMPT)) * 0.125,
    crypto: x.crypto * 0.3,
  };
  let slab = slabTax(x.slab, regime);
  const capital = x.stcg + x.ltcg + x.ltcgOther;
  // The limit is tested on slab income in the new regime and on everything in the old.
  // Sources differ on the new regime; `doubt` is the rebate lost if all income counts.
  const tested = R.rebate.relief ? x.slab : x.slab + capital + x.crypto;
  let rebate = 0;
  if (tested <= R.rebate.upTo) rebate = Math.min(slab, R.rebate.most);
  // Just past the limit, the tax can't be more than the income past it.
  else if (R.rebate.relief) rebate = pos(slab - (tested - R.rebate.upTo));
  const total = x.slab + capital + x.crypto;
  const strict = total <= R.rebate.upTo ? rebate : Math.min(rebate, pos(slab - (total - R.rebate.upTo)));
  const doubt = R.rebate.relief ? rebate - strict : 0;
  slab -= rebate;
  const rateAt = income => R.surcharge.reduce((r, [from, rate]) => (income > from ? rate : r), 0);
  const withSurcharge = rate => {
    const low = Math.min(rate, 0.15);
    // Dividends and capital gains never bear more than 15%.
    const share = x.slab > 0 ? Math.min(1, x.dividends / x.slab) : 0;
    return {
      slab: slab * (1 + rate * (1 - share) + low * share),
      stcg: special.stcg * (1 + low), ltcg: special.ltcg * (1 + low), ltcgOther: special.ltcgOther * (1 + low),
      crypto: special.crypto * (1 + rate),
    };
  };
  const add = p => p.slab + p.stcg + p.ltcg + p.ltcgOther + p.crypto;
  let parts = withSurcharge(rateAt(total));
  // Past a surcharge step, the extra tax can't be more than the extra income.
  const step = R.surcharge.filter(([from]) => total > from).at(-1)?.[0];
  if (step && x.slab >= total - step) {
    const over = total - step;
    const most = add(charge({ ...x, slab: x.slab - over, dividends: Math.min(x.dividends, x.slab - over) }, regime).parts) + over;
    const now = add(parts);
    if (now > most) parts = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v * most / now]));
  }
  return { parts, rebate, doubt, total };
}

function once(i, regime, shortFirst) {
  const R = REGIMES[regime];
  const g = Object.fromEntries(HEAD_KEYS.map(k => [k, pos(i[k])]));
  g.other = pos(i.other);
  const past = i.past ?? {};
  const shorts = shortFirst === 'stcg' ? ['stcg', 'stcgSlab'] : ['stcgSlab', 'stcg'];
  const longs = ['ltcgOther', 'ltcg'];
  // A long-term loss goes only against long-term gains, so it's used first; a
  // short-term one goes against either. This year's losses come before earlier ones.
  const longLoss = setOff(pos(-i.ltcg) + pos(-i.ltcgOther), g, longs);
  const shortLoss = setOff(pos(-i.stcg) + pos(-i.stcgSlab), g, [...shorts, ...longs]);
  const longPast = setOff(pos(past.long), g, longs);
  const shortPast = setOff(pos(past.short), g, [...shorts, ...longs]);
  // Intraday is speculative: its loss waits for intraday profit. An F&O loss goes
  // against anything but salary and crypto; an earlier one only against trading.
  const intradayLoss = pos(-i.intraday);
  const intradayPast = setOff(pos(past.intraday), g, ['intraday']);
  const fnoLoss = setOff(pos(-i.fno), g, ['intraday', 'dividends', 'fd', 'savings', 'cryptoInterest', 'other', ...shorts, ...longs]);
  const fnoPast = setOff(pos(past.fno), g, ['fno', 'intraday']);
  const salary = pos(pos(i.salary) - R.standard);
  const gross = salary + g.other + g.dividends + g.savings + g.fd + g.cryptoInterest + g.fno + g.intraday + g.stcgSlab;
  const slab = pos(gross - (regime === 'old' ? pos(i.deductions) + Math.min(SAVINGS_EXEMPT, g.savings) : 0));
  const sums = { slab, dividends: Math.min(g.dividends, slab), stcg: g.stcg, ltcg: g.ltcg, ltcgOther: g.ltcgOther, crypto: g.crypto };
  const c = i.band ? flat(sums, i.band) : charge(sums, regime);
  const parts = Object.fromEntries(Object.entries(c.parts).map(([k, v]) => [k, v * (1 + CESS)]));
  const before = Object.values(parts).reduce((a, b) => a + b, 0);
  // US tax held back is credited up to the Indian tax on the same dividends.
  const usShown = Math.min(pos(i.usDividends), g.dividends);
  const credit = Math.min(pos(i.usDividends) * US_WITHHELD, slab > 0 ? usShown * parts.slab / slab : 0);
  return {
    total: before - credit, before, credit, parts, taxable: g, slab, income: c.total, rebate: c.rebate, doubt: c.doubt * (1 + CESS),
    carry: { short: shortLoss + shortPast, long: longLoss + longPast, fno: fnoLoss + fnoPast, intraday: intradayLoss + intradayPast },
  };
}

// `i` holds each head of HEADS as a net gain or loss, plus salary, other,
// deductions, usDividends (a part of dividends) and past losses. Short-term losses
// may go against either kind of short-term gain, so the cheaper way is taken.
// With `band`, one of slabBands, it's a rough estimate at that slab's rate.
export function incomeTax(i, regime = 'new') {
  const a = once(i, regime, 'stcg'), b = once(i, regime, 'stcgSlab');
  return b.total < a.total - 0.005 ? b : a;
}

// What market and bank income adds to the tax on everything else, and how much each head
// adds. Special rates are each head's own; the rest is shared by size.
export function marketTax(i, regime = 'new') {
  const all = incomeTax(i, regime);
  const base = incomeTax({ salary: i.salary, other: i.other, deductions: i.deductions, band: i.band }, regime);
  const total = all.total - base.total;
  const byHead = Object.fromEntries(HEAD_KEYS.map(k => [k, 0]));
  for (const k of ['stcg', 'ltcg', 'ltcgOther', 'crypto']) byHead[k] = all.parts[k];
  const rest = all.before - base.before - byHead.stcg - byHead.ltcg - byHead.ltcgOther - byHead.crypto;
  const slabHeads = ['dividends', 'savings', 'fd', 'cryptoInterest', 'fno', 'intraday', 'stcgSlab'];
  const size = slabHeads.reduce((n, k) => n + all.taxable[k], 0);
  // A trading loss that shelters other income shows as tax saved on that loss.
  if (size > 0 && rest >= 0) slabHeads.forEach(k => { byHead[k] = rest * all.taxable[k] / size; });
  else byHead.fno = rest;
  return { all, base, total, byHead };
}

// Advance tax falls due in four parts, each a share of the year's total so far.
export const instalments = y => [[`${y}-06-15`, 0.15], [`${y}-09-15`, 0.45], [`${y}-12-15`, 0.75], [`${y + 1}-03-15`, 1]];

const after = (date, years) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
const OVERSEAS = /\b(nasdaq|s\s*(&|and)\s*p\s*500|u\.?\s?s\.?|american?|hang\s*seng|global|international|overseas|world|china|japan|europe)(?=\W|$)/i;

// Which head a sale falls under. `x`: us, crypto, group, mutualFund, name.
export function gainHead(sale, x) {
  if (x.crypto) return 'crypto';
  if (sale.intraday) return 'intraday';
  const held = years => sale.sellDate > after(sale.buyDate, years);
  if (x.us) return held(2) ? 'ltcgOther' : 'stcgSlab';
  // A fund mostly in debt, bought from April 2023, is short term however long it's held.
  if (x.group === 'Debt') return sale.buyDate < '2023-04-01' && held(x.mutualFund ? 2 : 1) ? 'ltcgOther' : 'stcgSlab';
  const fund = x.mutualFund || x.group === 'ETFs';
  if (x.group === 'Commodities' || (fund && OVERSEAS.test(x.name))) return held(x.mutualFund ? 2 : 1) ? 'ltcgOther' : 'stcgSlab';
  return held(1) ? 'ltcg' : 'stcg';
}
