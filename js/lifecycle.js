// Where a company sits in its life cycle, after Aswath Damodaran's six stages, and
// a score that weighs its figures by what matters at that stage and in its
// industry. A young company is judged on growth and the cash to survive, a mature
// one on margins, returns on capital and cash paid out, and a declining one on its
// balance sheet and what it hands back.
//
// The stage comes from operating figures, not the sector's label: revenue growth,
// the operating margin, and whether growth is lasting. Industries change which
// figures count: a bank or insurer is read on book value and return on equity, as
// debt is its raw material and its earnings rest on reserves, so P/E, EV/EBITDA,
// debt-to-equity and free cash flow mean little there.
//
// Everything a person can change (weights, thresholds, the figures an industry
// skips) lives in one settings object; DEFAULTS holds the starting values.

export const STAGES = {
  startup: {
    label: 'Start-up', short: 'Start-up', icon: 'seed',
    about: 'Proving the idea. Little or no revenue, cash going out, valued on the story more than the figures.',
    drives: 'Market size, the cash to survive, gross margin as the first sign of the economics.',
    lens: 'Price-to-sales at most; survival matters more than any multiple.',
  },
  young: {
    label: 'Young growth', short: 'Young', icon: 'trendUp',
    about: 'Turning potential into revenue. Losses still, little room to borrow; it survives on its unit economics.',
    drives: 'Revenue growth, gross margin, cash in hand against the losses.',
    lens: 'EV/Sales or price-to-sales, read against growth and gross margin.',
  },
  high: {
    label: 'High growth', short: 'High', icon: 'rocket',
    about: 'Revenue scaling fast and losses turning to profit. Heavy reinvestment, priced on growth and how well it reinvests.',
    drives: 'Growth, margins as they widen, return on capital on the new money.',
    lens: 'Price-to-sales moving to P/E and PEG as earnings settle.',
  },
  matureGrowth: {
    label: 'Mature growth', short: 'Mature growth', icon: 'chart',
    about: 'Growth easing, often helped by acquisitions. Its own cash covers more of its investment and it can borrow more.',
    drives: 'Operating margin, return on capital above its cost, steady growth.',
    lens: 'P/E and EV/EBITDA, with return on capital.',
  },
  matureStable: {
    label: 'Mature stable', short: 'Stable', icon: 'shield',
    about: 'Peak cash, slow growth. Value rests on earnings and on cash returned through dividends and buybacks.',
    drives: 'Margins, return on capital, dividends, free cash flow, a fair price.',
    lens: 'P/E, EV/EBITDA, dividend and free-cash-flow yield.',
  },
  decline: {
    label: 'Decline', short: 'Decline', icon: 'trendDown',
    about: 'Revenue shrinking and assets sold. The aim is to return what cash is left and pay down debt.',
    drives: 'Balance sheet, cash flow, cash handed back, a low price against assets.',
    lens: 'Price-to-book or liquidation value, and the cash it returns.',
  },
};
export const STAGE_KEYS = Object.keys(STAGES);

// The figures each factor weighs, and the stages each counts in. A figure counts
// at a stage when it's listed for it, or when the industry adds it everywhere.
export const FACTORS = {
  growth: { label: 'Growth', metrics: {
    revenueGrowth: STAGE_KEYS,
    epsGrowth: ['high', 'matureGrowth', 'matureStable', 'decline'],
    profitGrowth: ['matureGrowth', 'matureStable', 'decline'],
  } },
  profitability: { label: 'Profitability', metrics: {
    grossMargin: ['startup', 'young', 'high'],
    operatingMargin: ['high', 'matureGrowth', 'matureStable', 'decline'],
    netMargin: ['matureGrowth', 'matureStable', 'decline'],
    roce: ['high', 'matureGrowth', 'matureStable', 'decline'],
    roic: ['matureGrowth', 'matureStable'],
    roe: ['matureGrowth', 'matureStable', 'decline'],
  } },
  health: { label: 'Financial health', metrics: {
    currentRatio: ['startup', 'young', 'high', 'decline'],
    debtEquity: STAGE_KEYS,
    fcf: ['high', 'matureGrowth', 'matureStable', 'decline'],
    piotroski: ['matureGrowth', 'matureStable', 'decline'],
  } },
  valuation: { label: 'Valuation', metrics: {
    ps: ['startup', 'young', 'high'],
    pe: ['high', 'matureGrowth', 'matureStable'],
    evEbitda: ['matureGrowth', 'matureStable', 'decline'],
    pb: ['decline'],
  } },
  payout: { label: 'Cash returned', metrics: {
    divYield: ['matureStable', 'decline'],
    payout: ['matureGrowth', 'matureStable'],
  } },
  momentum: { label: 'Momentum', metrics: {
    perf1y: STAGE_KEYS,
    vsSma200: STAGE_KEYS,
  } },
};
export const FACTOR_KEYS = Object.keys(FACTORS);
export const METRIC_LABELS = {
  revenueGrowth: 'Revenue growth', epsGrowth: 'EPS growth', profitGrowth: 'Profit growth',
  grossMargin: 'Gross margin', operatingMargin: 'Operating margin', netMargin: 'Net margin', roce: 'ROCE', roic: 'ROIC', roe: 'ROE', roa: 'ROA',
  currentRatio: 'Current ratio', debtEquity: 'Debt-to-equity', fcf: 'Free cash flow', piotroski: 'Piotroski score',
  ps: 'P/S', pe: 'P/E', evEbitda: 'EV/EBITDA', pb: 'P/B', divYield: 'Dividend yield', payout: 'Payout ratio',
  perf1y: '1-year return', vsSma200: 'Vs 200-day average',
};
const factorOf = Object.fromEntries(FACTOR_KEYS.flatMap(f => Object.keys(FACTORS[f].metrics).map(m => [m, f])));
factorOf.roa = 'profitability';

// How each kind of business is read: the multiple that fits it, the figures it
// adds at every stage, the ones that mislead for it, and any range that differs
// from the general one. Industries are matched first, then sectors.
export const SECTOR_LENSES = {
  bank: {
    label: 'Banks', lens: 'Price-to-book against ROE',
    why: 'Debt is a bank\'s raw material, so EV multiples, debt-to-equity, free cash flow and margins say little. Book value and the return earned on it drive value.',
    industries: ['Major Banks', 'Regional Banks', 'Savings Banks'],
    adds: ['pb', 'roe', 'roa'],
    ranges: { pb: { dir: 'low', good: 2, fair: 3.5, positive: true }, roa: { dir: 'high', good: 1.2, fair: 0.7, unit: '%' } },
  },
  insurance: {
    label: 'Insurers', lens: 'Price-to-book (or embedded value) against ROE',
    why: 'Reported earnings swing with reserves and the cost of writing new policies, so P/E misleads; EV multiples and margins don\'t fit a balance sheet of policy liabilities.',
    industries: ['Life/Health Insurance', 'Property/Casualty Insurance', 'Multi-Line Insurance', 'Insurance Brokers/Services', 'Specialty Insurance'],
    adds: ['pb', 'roe'],
    ranges: { pb: { dir: 'low', good: 3, fair: 6, positive: true } },
  },
  lender: {
    label: 'Lenders and NBFCs', lens: 'Price-to-book against ROE and ROA',
    why: 'Borrowing to lend is the business, so leverage, EV multiples and free cash flow don\'t compare with other companies.',
    industries: ['Finance/Rental/Leasing', 'Financial Conglomerates'],
    adds: ['pb', 'roe', 'roa'],
    ranges: { pb: { dir: 'low', good: 2.5, fair: 4.5, positive: true }, roa: { dir: 'high', good: 2, fair: 1, unit: '%' } },
  },
  capitalMarkets: {
    label: 'Brokers, exchanges and asset managers', lens: 'P/E against ROE',
    why: 'Asset-light and fee-driven, so earnings multiples work; client money on the books distorts EV and liquidity figures.',
    industries: ['Investment Banks/Brokers', 'Investment Managers'],
    adds: ['pe', 'roe'],
  },
  realEstate: {
    label: 'Real estate', lens: 'Price-to-book or net asset value',
    why: 'Revenue is booked in lumps as projects finish, so P/E and sales multiples jump about; assets on the books anchor value.',
    industries: ['Real Estate Development', 'Real Estate Investment Trusts'],
    adds: ['pb'],
  },
  cyclical: {
    label: 'Commodities and cyclicals', lens: 'EV/EBITDA and price-to-book, on normal-year earnings',
    why: 'Earnings peak and trough with the cycle: P/E looks cheapest at the top. EV/EBITDA and book value are steadier.',
    industries: ['Steel', 'Aluminum', 'Other Metals/Minerals', 'Coal', 'Integrated Oil', 'Oil Refining/Marketing', 'Oil & Gas Production', 'Construction Materials', 'Marine Shipping', 'Chemicals: Major Diversified', 'Chemicals: Agricultural'],
    sectors: ['Energy Minerals', 'Non-Energy Minerals'],
    adds: ['evEbitda', 'pb'],
  },
  utility: {
    label: 'Utilities', lens: 'Dividend yield and EV/EBITDA',
    why: 'Regulated, steady cash flows carry more debt safely and are paid out, so yield and EV multiples fit and higher leverage is normal.',
    industries: ['Electric Utilities', 'Gas Distributors', 'Water Utilities', 'Alternative Power Generation'],
    sectors: ['Utilities'],
    adds: ['divYield', 'evEbitda'],
    ranges: { debtEquity: { dir: 'low', good: 1.5, fair: 2.5 } },
  },
  infrastructure: {
    label: 'Telecom and infrastructure', lens: 'EV/EBITDA',
    why: 'Heavy depreciation and debt cloud net earnings; EV/EBITDA compares the operating cash across capital structures.',
    industries: ['Major Telecommunications', 'Wireless Telecommunications', 'Railroads', 'Engineering & Construction', 'Oilfield Services/Equipment'],
    sectors: ['Communications'],
    adds: ['evEbitda'],
    ranges: { debtEquity: { dir: 'low', good: 1, fair: 2 } },
  },
  technology: {
    label: 'Software, internet and pharma', lens: 'P/E and PEG once profitable, EV/Sales before',
    why: 'Value sits in people and IP, not on the balance sheet, so price-to-book means little; growth and margins drive it.',
    industries: ['Packaged Software', 'Internet Software/Services', 'Information Technology Services', 'Data Processing Services', 'Semiconductors', 'Pharmaceuticals: Major', 'Pharmaceuticals: Other', 'Biotechnology'],
    sectors: ['Technology Services', 'Health Technology'],
    adds: ['ps'],
  },
  retail: {
    label: 'Retail and consumer', lens: 'Price-to-sales with margins, P/E when settled',
    why: 'Thin margins and fast turnover make sales the steadier yardstick; margins show whether sales turn to profit.',
    industries: ['Internet Retail', 'Apparel/Footwear Retail', 'Specialty Stores', 'Department Stores', 'Food Retail', 'Discount Stores'],
    sectors: ['Retail Trade'],
    adds: ['ps'],
  },
  fund: {
    label: 'Funds and trusts', lens: 'Price against net asset value',
    why: 'A fund is worth what it holds, so company figures don\'t apply. Not scored.',
    industries: ['Investment Trusts/Mutual Funds'],
    sectors: ['Miscellaneous'],
    skipAll: true,
  },
  general: {
    label: 'Other businesses', lens: 'By stage: sales multiples young, P/E and EV/EBITDA mature',
    why: 'No industry quirk, so the stage alone sets which figures count.',
  },
};
export const LENS_KEYS = Object.keys(SECTOR_LENSES);

export const DEFAULTS = {
  // Percent of the score each factor carries at each stage. Each column is
  // scaled to its own total, so they needn't add to 100.
  weights: {
    startup: { growth: 45, profitability: 10, health: 30, valuation: 10, payout: 0, momentum: 5 },
    young: { growth: 40, profitability: 15, health: 25, valuation: 10, payout: 0, momentum: 10 },
    high: { growth: 30, profitability: 25, health: 10, valuation: 25, payout: 0, momentum: 10 },
    matureGrowth: { growth: 20, profitability: 30, health: 15, valuation: 25, payout: 5, momentum: 5 },
    matureStable: { growth: 10, profitability: 25, health: 15, valuation: 25, payout: 20, momentum: 5 },
    decline: { growth: 5, profitability: 15, health: 35, valuation: 25, payout: 20, momentum: 0 },
  },
  // Revenue growth and operating margin, in percent, that set the stage.
  thresholds: { startupMargin: -25, high: 20, matureGrowth: 10, decline: 0 },
  // The figures that mislead for each kind of business.
  skips: {
    bank: ['pe', 'ps', 'evEbitda', 'debtEquity', 'currentRatio', 'fcf', 'grossMargin', 'operatingMargin', 'roce', 'roic', 'piotroski'],
    insurance: ['pe', 'ps', 'evEbitda', 'debtEquity', 'currentRatio', 'fcf', 'grossMargin', 'operatingMargin', 'netMargin', 'roce', 'roic', 'piotroski', 'epsGrowth'],
    lender: ['ps', 'evEbitda', 'debtEquity', 'currentRatio', 'fcf', 'grossMargin', 'roce', 'roic'],
    capitalMarkets: ['evEbitda', 'currentRatio', 'debtEquity'],
    realEstate: ['pe', 'ps', 'currentRatio', 'epsGrowth'],
    cyclical: ['pe', 'ps', 'epsGrowth', 'profitGrowth'],
    utility: ['ps', 'currentRatio'],
    infrastructure: ['pe', 'currentRatio'],
    technology: ['pb'],
    retail: ['pb'],
    fund: [],
    general: [],
  },
};

// Settings with any gaps filled from the defaults.
export function settingsWith(saved = {}) {
  return {
    weights: Object.fromEntries(STAGE_KEYS.map(s => [s, { ...DEFAULTS.weights[s], ...saved.weights?.[s] }])),
    thresholds: { ...DEFAULTS.thresholds, ...saved.thresholds },
    skips: Object.fromEntries(LENS_KEYS.map(k => [k, saved.skips?.[k] ?? DEFAULTS.skips[k]])),
  };
}

export function lensOf(l) {
  if (!l.sector && !l.industry) return null;
  return LENS_KEYS.find(k => SECTOR_LENSES[k].industries?.includes(l.industry))
    ?? LENS_KEYS.find(k => SECTOR_LENSES[k].sectors?.includes(l.sector))
    ?? 'general';
}

// Smoothed revenue growth: this year's, averaged with the several-year rate when
// that's on revenue, so one odd year doesn't move a company between stages.
export function growthOf(l) {
  const yoy = l.revenueGrowth;
  const cagr = l.gBasis === 'Revenue' ? l.gCagr : null;
  const g = yoy != null && cagr != null ? (yoy + cagr) / 2 : yoy ?? cagr;
  return g == null ? null : Math.max(-100, Math.min(300, g));
}

// The stage, with the reason in words, or null without the figures.
export function stageOf(l, settings) {
  const t = settings.thresholds;
  const g = growthOf(l);
  const m = l.operatingMargin ?? l.netMargin;
  const lens = lensOf(l);
  if (!lens || SECTOR_LENSES[lens].skipAll) return null;
  if (g == null && m == null) return null;
  const gText = g == null ? 'growth unknown' : `revenue ${g >= 0 ? 'growing' : 'shrinking'} ${Math.abs(g).toFixed(0)}% a year`;
  // A lender's margin isn't comparable, so its stage rests on growth alone.
  const marginCounts = !['bank', 'insurance', 'lender'].includes(lens);
  const mText = m == null || !marginCounts ? '' : `, ${l.operatingMargin != null ? 'operating' : 'net'} margin ${m.toFixed(0)}%`;
  const why = text => `${text}: ${gText}${mText}.`;
  if (marginCounts && m != null && m <= t.startupMargin && (g == null || g >= t.decline)) return { key: 'startup', why: why('Deep losses while finding its model') };
  if (marginCounts && m != null && m < 0) {
    if (g != null && g >= t.matureGrowth) return { key: 'young', why: why('Still loss-making but growing') };
    return { key: 'decline', why: why('Loss-making with growth stalled') };
  }
  if (g == null) return { key: 'matureStable', why: why('Profitable; growth not known, so taken as stable') };
  // One weak year doesn't make decline; the longer run must be falling too.
  const longRun = l.gBasis === 'Revenue' ? l.gCagr : null;
  // Without the longer run, falling earnings must back it up.
  const earnings = l.epsGrowth ?? l.profitGrowth;
  if (g < t.decline && (longRun != null ? longRun < t.decline + 2 : earnings == null || earnings < 0)) return { key: 'decline', why: why('Revenue shrinking') };
  // A commodity or regulated business grows fast in a year of high prices; the
  // longer run must agree before it counts as high growth.
  if (g >= t.high && ['cyclical', 'utility'].includes(lens) && !(longRun >= t.high)) return { key: 'matureGrowth', why: why('Fast this year, but prices drive it in this industry, so taken as mature growth') };
  if (g < t.decline) return { key: 'matureStable', why: why('Revenue dipped but earnings held, so taken as stable') };
  if (g >= t.high) return { key: 'high', why: why(l.fcf != null && l.fcf < 0 ? 'Fast growth, reinvesting more than it earns' : 'Fast growth and profitable') };
  if (g >= t.matureGrowth) return { key: 'matureGrowth', why: why('Growth easing, profits steady') };
  return { key: 'matureStable', why: why('Slow growth, profits steady') };
}

// Good, fair or weak against a range.
export function levelIn(r, v) {
  if (!r || v == null || Number.isNaN(v)) return null;
  if (r.band) return v >= r.band[0] && v <= r.band[1] ? 'good' : v >= r.fair[0] && v <= r.fair[1] ? 'fair' : 'weak';
  if (r.sign) return v > 0 ? 'good' : 'weak';
  if (r.positive && v <= 0) return 'weak';
  return r.dir === 'high' ? (v >= r.good ? 'good' : v >= r.fair ? 'fair' : 'weak') : (v <= r.good ? 'good' : v <= r.fair ? 'fair' : 'weak');
}
const POINTS = { good: 1, fair: 0, weak: -1 };

// The figures that count for a company at a stage, by factor.
export function metricsFor(stage, lens, settings) {
  const skip = new Set(settings.skips[lens] ?? []);
  const adds = SECTOR_LENSES[lens]?.adds ?? [];
  return Object.fromEntries(FACTOR_KEYS.map(f => {
    const listed = Object.entries(FACTORS[f].metrics).filter(([, at]) => at.includes(stage)).map(([m]) => m);
    const extra = adds.filter(m => factorOf[m] === f && !listed.includes(m));
    return [f, [...listed, ...extra].filter(m => !skip.has(m))];
  }));
}

export const SCORE_BANDS = [[80, 'Strong'], [65, 'Good'], [50, 'Mixed'], [35, 'Weak'], [-1, 'Poor']];
export const scoreLabel = s => SCORE_BANDS.find(([min]) => s >= min)[1];

// The stage, the factors with their figures and points, and a 0 to 100 score: each
// factor is the average of its figures (good 1, fair 0, weak -1), weighted by the
// stage's weights over the factors that have figures.
export function lifecycleScore(l, settings, ranges) {
  const stage = stageOf(l, settings);
  if (!stage) return null;
  const lens = lensOf(l);
  const own = SECTOR_LENSES[lens].ranges ?? {};
  const weights = settings.weights[stage.key];
  const factors = Object.entries(metricsFor(stage.key, lens, settings)).map(([f, keys]) => {
    const value = k => (k === 'revenueGrowth' ? l.revenueGrowth ?? growthOf(l) : l[k]);
    const figures = keys.map(k => ({ key: k, value: value(k), level: levelIn(own[k] ?? ranges[k], value(k)) })).filter(x => x.level);
    const avg = figures.length ? figures.reduce((n, x) => n + POINTS[x.level], 0) / figures.length : null;
    return { key: f, weight: weights[f] ?? 0, figures, keys, score: avg == null ? null : Math.round((avg + 1) * 50) };
  });
  const used = factors.filter(f => f.score != null && f.weight > 0);
  const total = used.reduce((n, f) => n + f.weight, 0);
  const score = total ? Math.round(used.reduce((n, f) => n + f.score * f.weight, 0) / total) : null;
  return { stage: stage.key, why: stage.why, lens, growth: growthOf(l), factors, score, label: score == null ? null : scoreLabel(score) };
}
