// Portfolio's Yahoo buckets: your Yahoo Finance portfolios, one CSV each, shown as
// buckets the way Yahoo lists them, each ticker checked against what your brokers
// hold. Yahoo never applies splits, bonuses, mergers or renames, so the screen says
// what Yahoo should show and which trades are missing from it.

import { labelChips } from './stock-labels.js';
import { icon } from './icons.js';
import * as db from './db.js';
import { CONFIG } from './config.js';
import { shortAmounts, shortMoney } from './format.js';
import { logImport } from './import-log.js';
import { parseYahooFile, reconcileBuckets, bucketHoldings, proposeFixes, applyFix, undoFix, toYahooCsv, effectiveRows, rowBrokers, bucketByBroker, MODES, modeOf, LEFT_OUT, lotDates, creditTotals, recordCheck } from './yahoo.js';
import { zipFiles } from './public-data.js';

const HOME = '#/s/portfolio/buckets';
const MASK = '••••••';
const EPS = 1e-6;

const STATUS = {
  ok: ['Matches', 'up'], closed: ['Closed', 'muted'], split: ['Apply split', 'warn'], diff: ['Qty differs', 'warn'],
  sold: ['Sold at broker', 'warn'], missing: ['Not in Yahoo', 'warn'], nobroker: ['Not at brokers', 'muted'], moved: ['Renamed', 'warn'],
};

// What a ticker is, for the page's categories. US ETFs sit with the other ETFs.
const CATEGORIES = { stocks: 'Stocks', us: 'Stocks (US)', crypto: 'Crypto', commodities: 'Commodities', etf: 'ETF', mf: 'MF', debt: 'Debt' };
const GROUP_CATEGORY = { ETFs: 'etf', Commodities: 'commodities', Debt: 'debt', 'Mutual funds': 'mf', Crypto: 'crypto' };
// Portfolio's own asset type where a broker has traded it, else what its market and
// ticker say, as for one sold before your broker files start.
function categoryOf(market, symbol, group) {
  if (market === 'CR') return 'crypto';
  if (GROUP_CATEGORY[group]) return GROUP_CATEGORY[group];
  if (market === 'US') return 'us';
  if (market === 'MF') return 'mf';
  if (group) return 'stocks';
  if (/^(GOLD|SILVER)(BEES|ETF|CASE|IETF|\d)|^(HDFC|AXIS|SBI|KOTAK)(GOLD|SILVER)/.test(symbol)) return 'commodities';
  if (/^(LIQUID|GILT|EBBETF|BBETF)/.test(symbol)) return 'debt';
  return /(BEES|ETF|CASE)$|^NIFTY|NIFTY$|^MON\d/.test(symbol) ? 'etf' : 'stocks';
}

export function bucketsView(r, kit) {
  const { A } = kit;
  const isPrivate = () => A.ls.get('pfPrivate', false);
  const fmt = cur => new Intl.NumberFormat(cur === 'USD' ? 'en-US' : CONFIG.locale, { style: 'currency', currency: cur, maximumFractionDigits: cur === 'USD' ? 2 : 0 });
  const money = (v, cur = 'INR') => (v == null ? '–' : isPrivate() ? MASK : cur === 'INR' && shortAmounts() ? shortMoney(v) : fmt(cur).format(v));
  const price = (v, cur = 'INR') => (v == null ? '–' : isPrivate() ? MASK : fmt(cur).format(v).replace(/\.00$/, ''));
  // Coins show up to 8 decimals, as they are bought in tiny amounts; shares and fund units fewer.
  const isCoin = at => (at?.market ?? String(at?.key ?? '').split(':')[0]) === 'CR';
  const qty = (v, at) => (isCoin(at)
    ? (Math.abs(v) < 5e-9 ? '0' : v.toLocaleString(CONFIG.locale, { maximumFractionDigits: 8 }))
    : Math.abs(v) < EPS ? '0' : Number(v.toFixed(Math.abs(v) < 10 && v % 1 ? 4 : 3)).toLocaleString(CONFIG.locale));
  const day = s => A.fmt(new Date(`${s}T00:00:00`), { dateStyle: 'medium' });
  const pct = v => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
  const tone = v => (v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'down');
  const curOf = rec => (rec?.market === 'US' ? 'USD' : 'INR');

  const buckets = [...A.S.yahooBuckets].sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const sources = kit.sources();
  const usd = sources.find(s => s.market === 'US')?.rate ?? null;
  const recon = reconcileBuckets(buckets, sources);
  const toInr = (v, cur) => (v == null ? null : cur === 'USD' ? (usd ? v * usd : null) : v);
  const bucketPath = b => `${HOME}/${encodeURIComponent(b.id)}`;
  const tab = r.tab ?? '';
  // A ticker's record-by-record check, from a bucket or, with no bucket, the reconciliation.
  const recordPath = (b, rec) => `${HOME}/~t/${encodeURIComponent(b?.id ?? '~')}/${encodeURIComponent(rec.key)}`;
  // F&O and surveillance chips, for Indian stocks only.
  const chips = (rec, symbol) => (rec?.market === 'IN' ? labelChips(symbol) : '');
  const symLink = (b, rec, text) => (rec ? `<a class="yb-sym yb-sym-link" href="${recordPath(b, rec)}" title="Check its records against your brokers">${A.esc(text)}</a>${chips(rec, rec.symbol ?? text)}` : `<span class="yb-sym">${A.esc(text)}</span>`);

  const loadButtons = `<label class="btn sm primary">${icon('upload')}<span>Load folder</span><input id="yb-folder" type="file" webkitdirectory multiple hidden></label>
    <label class="btn sm">${icon('file')}<span>Load CSVs</span><input id="yb-files" type="file" multiple accept=".csv,text/csv" hidden></label>`;

  const LEFT = { skip: ['Not reconciled', 'This bucket is set not to be reconciled.'], ignored: ['Ignored', 'Yahoo has no current price for it, so it is left out of the reconciliation.'] };
  const leftBadge = k => `<span class="yb-badge yb-muted" title="${A.esc(LEFT[k][1])}">${LEFT[k][0]}</span>`;
  // How a bucket is reconciled, as an icon: Σ for total shares only, a crossed eye for not at all.
  const MODE_ICON = { full: 'check', total: 'sigma', skip: 'eyeOff' };
  const modeIcon = m => `<span class="yb-mode-icon" title="${A.esc(MODES[m])}" aria-label="${A.esc(MODES[m])}" role="img">${icon(MODE_ICON[m])}</span>`;
  const modeBadge = b => (modeOf(b) === 'full' ? '' : ` ${modeIcon(modeOf(b))}`);
  // A bucket's age: the years of its first and last buy or sale. Corporate actions
  // (splits, bonuses, mergers and demergers, and renames fixed here), whether a row added in
  // Yahoo or a fix applied here, aren't trades, so they don't count; nor do rows at
  // no price, other than rewards.
  const isTrade = r => (r.side === 'buy' || r.side === 'sell') && /^\d{4}-/.test(r.date ?? '')
    && !/^(split|rename|relist):/.test(String(r.fix ?? ''))
    && !/\b(split|bonus|demerg\w*|merger|merged|amalgamat\w*)\b/i.test(`${r.comment ?? ''} ${r.note ?? ''}`)
    && (r.price > 0 || /reward|airdrop|stak|cashback|referr|interest/i.test(`${r.comment ?? ''} ${r.note ?? ''}`));
  const spanOf = b => {
    const dates = effectiveRows(b).filter(isTrade).map(r => r.date).sort();
    if (!dates.length) return null;
    const from = Number(dates[0].slice(0, 4)), to = Number(dates.at(-1).slice(0, 4));
    return { from, to, last: dates.at(-1), active: to >= new Date().getFullYear() };
  };
  const spanText = b => { const x = spanOf(b); return x ? `${x.from === x.to ? x.from : `${x.from}–${x.to}`}, ${x.active ? 'active' : 'older'}` : ''; };
  const ageBadge = b => {
    const x = spanOf(b);
    if (!x) return '';
    const years = x.from === x.to ? String(x.from) : `${x.from}–${x.to}`;
    const tip = x.active ? `Active: trades this year, the last on ${x.last}` : `Older bucket: no trades this year, the last on ${x.last}`;
    return ` <span class="yb-age${x.active ? ' yb-active' : ' yb-old'}" title="${A.esc(tip)}" aria-label="${A.esc(`${years}. ${tip}`)}" role="img">${x.active ? '<span class="yb-live"></span>' : icon('archive')}<span>${years}</span></span>`;
  };
  const foot = cells => `<tfoot><tr><th scope="row">Total</th>${cells.map(c => (c == null ? '<td></td>' : c.startsWith('<td') ? c : `<td class="num">${c}</td>`)).join('')}</tr></tfoot>`;
  const badge = rec => { const [l, c] = STATUS[rec?.status] ?? ['–', 'muted']; return `<span class="yb-badge yb-${c}" title="${A.esc(describe(rec))}">${l}</span>`; };
  const ratioText = a => `shares ×${Number(a.ratio.toFixed(4))}`;
  const brokerHint = rec => {
    const yes = rec.hints.some(h => /\byes\b/i.test(h));
    return yes ? '. Its comments say it was bought at Yes Securities; that account closed and its shares moved, so check the broker they went to has them, entered as a broker transfer' : rec.hints.length ? `. Comment: “${rec.hints[0]}”` : '';
  };

  function describe(rec) {
    if (!rec) return '';
    const at = rec.heldAt.length ? rec.heldAt.join(', ') : rec.brokers.join(', ');
    switch (rec.status) {
      case 'ok': return `Matches the ${qty(rec.held, rec)} held at ${at}.`;
      case 'closed': return 'Sold, and the sale is in Yahoo too.';
      case 'split': return `${rec.actions.map(a => `${a.type === 'bonus' ? 'Bonus' : 'Split'} on ${day(a.date)}, ${ratioText(a)}`).join('; ')}. Yahoo shows ${qty(rec.yahooQty, rec)}; it should show ${qty(rec.held, rec)}.`;
      case 'diff': return `Your brokers hold ${qty(rec.held, rec)}; Yahoo shows ${qty(rec.yahooQty, rec)}${Math.abs(rec.yahooAdj - rec.yahooQty) > EPS ? ` (${qty(rec.yahooAdj, rec)} after splits)` : ''}, so ${qty(Math.abs(rec.delta), rec)} ${rec.delta > 0 ? 'more' : 'fewer'} at your brokers.`;
      case 'sold': return rec.yahooQty < 0 ? `Yahoo has the sale of ${qty(-rec.yahooQty, rec)} but not the buys before it.` : `Sold at ${rec.brokers.join(', ')}; Yahoo still shows ${qty(rec.yahooQty, rec)}.`;
      case 'missing': return `${qty(rec.held, rec)} held at ${at}, in no Yahoo portfolio.`;
      case 'nobroker': return `Yahoo shows ${qty(rec.yahooQty, rec)}, but no broker file you loaded has it${brokerHint(rec)}.`;
      case 'moved': return `${rec.move.type === 'rename' ? 'Renamed' : 'Merged'} into ${rec.move.to} on ${day(rec.move.date)}${rec.move.num ? ` at ${rec.move.num}:${rec.move.den}` : ''}. Yahoo still lists ${qty(rec.yahooQty, rec)} under the old ticker.`;
      default: return '';
    }
  }

  // The trades behind a difference, each with what to do in Yahoo.
  function lotLines(rec) {
    const L = rec.lots;
    if (!L) return '';
    const cur = curOf(rec);
    const cap = (list, f) => list.slice(0, 12).map(f).join('') + (list.length > 12 ? `<li class="muted">and ${list.length - 12} more</li>` : '');
    const how = l => (l.items?.[0]?.how ? ` from a ${l.items[0].how}` : '');
    const brokers = l => [...new Set(l.items.map(x => x.broker).filter(Boolean))].join(', ');
    const items = [
      cap(L.buys.missing, l => `<li><b>Add to Yahoo:</b> ${qty(l.qty, rec)} ${how(l) ? `got${how(l)}` : `bought at ${price(l.price, cur)}`} on ${day(l.date)}${brokers(l) ? `, ${A.esc(brokers(l))}` : ''}</li>`),
      cap(L.sells.missing, l => `<li><b>Record the sale:</b> ${qty(l.qty, rec)} ${l.items[0]?.how === 'out' ? 'moved out' : `sold at ${price(l.price, cur)}`} on ${day(l.date)}${brokers(l) ? `, ${A.esc(brokers(l))}` : ''}</li>`),
      cap(L.buys.extra, l => `<li><b>${l.items.some(x => /\byes\b/i.test(x.comment)) ? 'Bought at Yes Securities, no transfer of it at your brokers:' : 'Not at your brokers:'}</b> Yahoo lot of ${qty(l.qty, rec)} at ${price(l.price, cur)} on ${day(l.date)} in ${A.esc([...new Set(l.items.map(x => x.bucketName))].join(', '))}${l.items[0]?.comment ? ` (“${A.esc(l.items[0].comment)}”)` : ''}</li>`),
      cap(L.sells.extra, l => `<li><b>No broker sale:</b> Yahoo sale of ${qty(l.qty, rec)} on ${day(l.date)} in ${A.esc([...new Set(l.items.map(x => x.bucketName))].join(', '))}</li>`),
    ].join('');
    const trips = L.roundTrips?.length ? `<li class="muted">${A.plural(L.roundTrips.length, 'round trip')} bought and sold within three months, not in Yahoo, left out as they don't change what you hold.</li>` : '';
    const moved = (L.moved ?? []).map(([tr, from]) => `<li class="muted">Moved from Yes Securities: ${qty(tr.qty, rec)} entered as a broker transfer on ${day(tr.date)} at ${A.esc(brokers(tr))}, matching Yahoo's ${from.map(l => `${qty(l.qty, rec)} on ${day(l.date)}`).join(' and ')}.</li>`).join('');
    return items || trips || moved ? `<ul class="yb-lots">${items}${moved}${trips}</ul>` : '';
  }

  // Grids shown one at a time under a row of tabs; the tab you pick is remembered for
  // that kind of page. With one grid there are no tabs.
  function tabbed(group, items) {
    if (items.length < 2) return items.map(x => x.html).join('');
    const saved = A.ls.get(`ybTab:${group}`, '');
    const on = items.some(x => x.id === saved) ? saved : items[0].id;
    return `<div class="seg pf-assets yb-tabs" role="tablist" aria-label="Grids">${items.map(x => `<button role="tab" data-yb-group="${A.esc(group)}" data-yb-tab="${A.esc(x.id)}" aria-pressed="${x.id === on}" aria-selected="${x.id === on}">${A.esc(x.label)}${x.count != null ? ` <span class="muted small">${x.count}</span>` : ''}</button>`).join('')}</div>
      ${items.map(x => `<div class="yb-tab-panel" role="tabpanel" data-yb-panel="${A.esc(x.id)}"${x.id === on ? '' : ' hidden'}>${x.html}</div>`).join('')}`;
  }

  function bind() {
    for (const t of A.view.querySelectorAll('[data-yb-tab]')) {
      t.addEventListener('click', () => {
        const bar = t.parentElement;
        for (const b of bar.children) { const sel = b === t; b.setAttribute('aria-pressed', sel); b.setAttribute('aria-selected', sel); }
        for (const p of bar.parentElement.querySelectorAll(':scope > [data-yb-panel]')) p.hidden = p.dataset.ybPanel !== t.dataset.ybTab;
        A.ls.set(`ybTab:${t.dataset.ybGroup}`, t.dataset.ybTab);
      });
    }
    for (const s of A.view.querySelectorAll('.yb-cat-pick')) {
      s.addEventListener('change', () => { A.ls.set('ybCategory', s.value); A.refresh(); });
    }
    for (const id of ['#yb-folder', '#yb-files']) {
      A.view.querySelector(id)?.addEventListener('change', e => {
        const files = [...e.target.files].filter(f => /\.csv$/i.test(f.name));
        e.target.value = '';
        if (files.length) loadFiles(files);
        else A.toast('No CSV files there');
      });
    }
  }

  async function loadFiles(files) {
    const saved = [], problems = [];
    for (const file of files) {
      try {
        const path = (file.webkitRelativePath || '').split('/');
        const folder = path.length > 1 ? path[path.length - 2] : '';
        const name = file.name.replace(/\.csv$/i, '');
        const { head, raw, rows } = parseYahooFile(await file.text());
        const id = `${folder}/${name}`;
        // The same file loaded again keeps the fixes you chose; a changed file, such as
        // one exported from Yahoo after you imported the fixes, starts afresh.
        const old = A.S.yahooBuckets.find(b => b.id === id);
        const same = old && JSON.stringify(old.rows.map(r => [r.symbol, r.date, r.qty, r.side])) === JSON.stringify(rows.map(r => [r.symbol, r.date, r.qty, r.side]));
        const prev = old ?? A.S.yahooBuckets.find(b => b.name === name);
        const rec = { id, folder, name, head, raw, rows, added: same ? old.added ?? [] : [], removed: same ? old.removed ?? [] : [], ...(prev?.mode ? { mode: prev.mode } : {}), loadedAt: Date.now() };
        A.S.yahooBuckets = [...A.S.yahooBuckets.filter(b => b.id !== rec.id), rec];
        await db.put('yahooBuckets', rec);
        saved.push(rec);
      } catch (e) {
        problems.push(`${file.name}: ${e.message}`);
      }
    }
    A.markDirty();
    const lots = saved.reduce((n, b) => n + b.rows.filter(x => x.side !== 'watch').length, 0);
    if (saved.length) logImport({ category: 'broker', source: 'Yahoo Finance portfolios', what: A.plural(saved.length, 'Yahoo portfolio'), points: lots, detail: `${A.plural(saved.length, 'bucket')} with ${A.plural(lots, 'lot')}, checked against your brokers.`, dataTo: '' });
    A.toast([saved.length && `Loaded ${A.plural(saved.length, 'Yahoo portfolio')} with ${A.plural(lots, 'lot')}`, problems.length && `Couldn't use ${problems.join('; ')}`].filter(Boolean).join('. '));
    A.refresh();
  }

  if (!buckets.length) {
    A.view.innerHTML = `${kit.hero('Yahoo buckets', 'Your Yahoo Finance portfolios', '#/s/portfolio')}
      <div class="scroll"><div class="empty">${icon('columns')}<p>Export each portfolio from Yahoo Finance as a CSV and load the folder. Each portfolio becomes a bucket named by its file, laid out as Yahoo lists it, and every ticker is checked against your brokers: splits and bonuses Yahoo hasn't applied, trades missing from Yahoo, and sales it still shows.</p>
      <div class="pf-start"><div class="btn-row">${loadButtons}</div></div>
      <p class="muted small">Only tickers, dates, quantities, prices and your comments are kept.</p></div></div>`;
    return bind();
  }

  const holdingsOf = new Map(buckets.map(b => [b.id, bucketHoldings(b, recon)]));

  // Each bucket's holdings broker by broker, built from the transactions at each
  // broker: a buy or sale goes to the broker whose trade it matches, a split row
  // follows the lots it grew, and the rest fill what each broker still holds.
  const rb = rowBrokers(recon);
  const NONE = 'Not at your brokers', OUT = 'Not reconciled';
  const last = x => (x === OUT ? 2 : x === NONE ? 1 : 0);
  const sumOf = (list, k) => list.reduce((n, h) => n + (h[k] ?? 0), 0);
  const byBroker = b => [...bucketByBroker(b, recon, rb)]
    .map(([broker, list]) => { const open = list.filter(h => h.qty > EPS); return { broker: broker === LEFT_OUT ? OUT : broker || NONE, holdings: open, cost: sumOf(open, 'cost'), value: sumOf(open, 'value'), shown: sumOf(open, 'shown') }; })
    .filter(x => x.holdings.length)
    .sort((a, b) => last(a.broker) - last(b.broker) || b.value - a.value);
  const brokerPath = name => `${HOME}/~broker/${encodeURIComponent(name)}`;
  const issuesIn = b => holdingsOf.get(b.id).filter(h => h.rec && !h.left && !['ok', 'closed'].includes(h.rec.status) && Math.abs(h.qty) > EPS);
  const groupByKey = new Map(sources.flatMap(s => s.lines.map(l => [`${s.market}:${l.symbol}`, l.group])));
  const marketOf = h => h.key.slice(0, h.key.indexOf(':'));
  const catOf = h => categoryOf(marketOf(h), h.key.slice(marketOf(h).length + 1), groupByKey.get(h.key));
  // A bucket's figures, for one category of its holdings when `cat` is given.
  const totals = (b, cat) => {
    const mine = holdingsOf.get(b.id).filter(h => !cat || catOf(h) === cat);
    const cur = mine.length && mine.every(h => h.rec?.market === 'US') ? 'USD' : 'INR';
    const open = mine.filter(h => h.qty > EPS);
    const sum = k => open.reduce((n, h) => n + (h[k] ?? 0), 0);
    const priced = open.filter(h => h.value != null);
    const cost = priced.reduce((n, h) => n + h.cost, 0);
    return { cur, count: open.length, cost: sum('cost'), shown: sum('shown'), value: sum('value'), gain: priced.length ? sum('value') - cost : null, gainPct: cost > 0 ? (sum('value') - cost) / cost * 100 : null };
  };

  /* ---------- by asset category ---------- */
  const categoryPath = id => `${HOME}/~cat/${id}`;
  // Each category's open holdings, one row a ticker across every bucket, in the
  // ticker's own currency; the totals are in rupees, US at today's rate.
  const categories = () => {
    const out = new Map(Object.keys(CATEGORIES).map(id => [id, new Map()]));
    for (const b of buckets) for (const h of holdingsOf.get(b.id)) {
      if (h.qty <= EPS) continue;
      const market = marketOf(h), symbol = h.key.slice(market.length + 1);
      const list = out.get(catOf(h));
      const row = list.get(h.key) ?? { key: h.key, symbol: h.rec?.symbol ?? symbol, rec: h.rec, cur: market === 'US' ? 'USD' : 'INR', price: h.price, qty: 0, adj: 0, cost: 0, value: null, gain: null, pricedCost: 0, buckets: [] };
      row.qty += h.qty; row.adj += h.adj; row.cost += h.cost;
      if (h.value != null) { row.value = (row.value ?? 0) + h.value; row.gain = (row.gain ?? 0) + h.value - h.cost; row.pricedCost += h.cost; }
      row.buckets.push(b);
      list.set(h.key, row);
    }
    return [...out].map(([id, map]) => {
      const rows = [...map.values()].sort((a, b) => (toInr(b.value, b.cur) ?? 0) - (toInr(a.value, a.cur) ?? 0));
      const sum = k => rows.reduce((n, x) => n + (toInr(x[k], x.cur) ?? 0), 0);
      const pricedCost = sum('pricedCost');
      return { id, label: CATEGORIES[id], rows, buckets: new Set(rows.flatMap(x => x.buckets.map(b => b.id))), cost: sum('cost'), value: sum('value'), pricedCost,
        gain: rows.some(x => x.gain != null) ? sum('gain') : null, unpriced: rows.filter(x => x.value == null).length };
    });
  };
  const gainPct = x => (x.gain != null && x.pricedCost > 0 ? x.gain / x.pricedCost * 100 : null);

  if (tab.startsWith('~cat/') && CATEGORIES[tab.slice(5)]) {
    const c = categories().find(x => x.id === tab.slice(5));
    A.view.innerHTML = `${kit.hero(c.label, `${A.plural(c.rows.length, 'ticker')} in ${A.plural(c.buckets.size, 'bucket')}`, HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats four">
          ${kit.stat('Value', money(c.value), c.unpriced ? `${A.plural(c.unpriced, 'ticker')} without a price left out` : c.rows.some(x => x.cur === 'USD') ? 'US at today\'s rate' : 'At the latest prices')}
          ${kit.stat('Gain', money(c.gain), `${pct(gainPct(c))} on ${money(c.pricedCost)} cost in Yahoo`, tone(c.gain))}
          ${kit.stat('Tickers', String(c.rows.length), 'Open in Yahoo')}
          ${kit.stat('Buckets', String(c.buckets.size), 'With holdings here')}
        </div>
        ${c.rows.length ? `<section class="panel"><h2>${c.label}</h2><div class="holdings-wrap"><table class="holdings pf-summary yb-table">
          <thead><tr><th>Ticker</th><th class="num">Qty</th><th class="num">Avg cost</th><th class="num">Cost</th><th class="num">Price</th><th class="num">Value</th><th class="num">Gain</th><th class="num">Gain %</th><th>Buckets</th></tr></thead>
          <tbody>${c.rows.map(x => `<tr><th scope="row">${symLink({ id: `~cat/${c.id}` }, x.rec, x.symbol)}${x.rec?.name ? `<span class="muted small yb-name">${A.esc(x.rec.name)}</span>` : ''}</th><td class="num">${qty(x.adj, x)}</td><td class="num">${price(x.cost / x.adj, x.cur)}</td><td class="num">${money(x.cost, x.cur)}</td><td class="num">${price(x.price, x.cur)}</td><td class="num">${money(x.value, x.cur)}</td><td class="num ${tone(x.gain)}">${money(x.gain, x.cur)}</td><td class="num ${tone(x.gain)}">${pct(gainPct(x))}</td><td class="yb-in">${x.buckets.map(b => `<a href="${bucketPath(b)}">${A.esc(b.name)}</a>`).join(', ')}</td></tr>`).join('')}</tbody>
          ${foot([null, null, money(c.cost), null, money(c.value), `<td class="num ${tone(c.gain)}">${money(c.gain)}</td>`, `<td class="num ${tone(c.gain)}">${pct(gainPct(c))}</td>`, null])}
        </table></div>${c.rows.some(x => x.cur === 'USD') ? '<p class="muted small chart-note">US tickers are in dollars; the total is in rupees at today\'s rate.</p>' : ''}</section>` : '<p class="muted">Nothing in your buckets is in this category.</p>'}
      </div></div>`;
    return bind();
  }

  /* ---------- one ticker, record by record ---------- */
  // ~t/<bucket id or ~>/<ticker key>: the bucket it was opened from, for the way back
  // and to mark that bucket's rows; the check covers every bucket holding the ticker.
  if (tab.startsWith('~t/')) {
    const rest = tab.slice(3), cut = rest.lastIndexOf('/');
    const fromId = rest.slice(0, cut);
    const from = buckets.find(b => b.id === fromId) ?? null;
    const rec = recon.find(x => x.key === rest.slice(cut + 1));
    const up = from ? bucketPath(from) : fromId.startsWith('~cat/') ? `${HOME}/${fromId}` : `${HOME}/~recon`;
    if (!rec) {
      A.view.innerHTML = `${kit.hero('Ticker not found', 'It may have left your buckets', up)}<div class="scroll"><div class="empty">${icon('info')}<p>This ticker isn't in your buckets or at your brokers any more.</p></div></div>`;
      return bind();
    }
    const chk = recordCheck(rec);
    const cur = curOf(rec);
    const SIDE = { buy: 'Buy', sell: 'Sale' };
    const list = xs => [...new Set(xs.filter(Boolean))].join(', ');
    const mine = y => !!from && y.items.some(x => x.bucket === from.id);
    const yTip = y => list(y.items.map(x => x.comment));
    const howOf = b => list(b.items.map(x => x.how)).replace(/\btransfer\b/, 'broker transfer').replace(/\bout\b/, 'moved out');
    const fills = n => (n > 1 ? ` <span class="muted small">· ${n} rows</span>` : '');
    const hl = on => (on ? ' yb-hl' : '');
    const yCells = (y, h = {}) => `<td class="${hl(h.date)}">${day(y.date)}</td>
      <td title="${A.esc(yTip(y))}">${A.esc(list(y.items.map(x => x.bucketName)))}${mine(y) ? ' <span class="yb-badge yb-muted">This bucket</span>' : ''}${fills(y.items.length)}</td>
      <td class="num${hl(h.qty)}">${qty(y.qty, rec)}</td><td class="num">${price(y.price, cur)}</td>`;
    const bCells = (b, h = {}) => `<td class="${hl(h.date)}">${day(b.date)}</td>
      <td>${A.esc(list(b.items.map(x => x.broker)))}${howOf(b) ? ` <span class="muted small">· ${A.esc(howOf(b))}</span>` : ''}${fills(b.items.length)}</td>
      <td class="num${hl(h.qty)}">${qty(b.qty, rec)}</td><td class="num">${howOf(b) ? '<span class="muted">–</span>' : price(b.price, cur)}</td>`;
    const empty = '<td></td><td></td><td></td><td></td>';
    const head = (extra = '') => `<thead><tr><th rowspan="2">Side</th><th colspan="4" class="yb-grp">In the buckets</th><th colspan="4" class="yb-grp">At the brokers</th>${extra ? `<th rowspan="2" class="num">${extra}</th>` : ''}</tr>
      <tr>${['Date', 'Bucket', 'Qty', 'Price'].map((h, i) => `<th${i > 1 ? ' class="num"' : ''}>${h}</th>`).join('')}${['Date', 'Broker', 'Qty', 'Price'].map((h, i) => `<th${i > 1 ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>`;
    const table = (rows, extra, body, note) => `${note ? `<p class="muted small chart-note">${note}</p>` : ''}${rows.length
      ? `<div class="holdings-wrap"><table class="holdings lots yb-records">${head(extra)}<tbody>${rows.map(body).join('')}</tbody></table></div>`
      : `<p class="muted yb-none">${icon('check')} None.</p>`}`;
    const rowClass = x => (x.y && mine(x.y) ? ' class="yb-here"' : '');
    const sections = [
      { id: 'qty', label: 'Quantity mismatch', rows: chk.qty, html: () => table(chk.qty, 'Difference', x => `<tr${rowClass(x)}><th scope="row">${SIDE[x.side]}</th>${yCells(x.y, { qty: true, date: x.days > 0 })}${bCells(x.b, { qty: true, date: x.days > 0 })}<td class="num ${tone(x.diff)}">${x.diff > 0 ? '+' : ''}${qty(x.diff, rec)}</td></tr>`,
        'On the same day, or within three days, but the quantities differ. The difference is what the brokers have more than the buckets.') },
      { id: 'dates', label: 'Date mismatch', rows: chk.dates, html: () => table(chk.dates, 'Days apart', x => `<tr${rowClass(x)}><th scope="row">${SIDE[x.side]}</th>${yCells(x.y, { date: true })}${bCells(x.b, { date: true })}<td class="num">${x.days}</td></tr>`,
        'The same quantity, typed on another day: up to three days usually means a settlement or order date, more means a different date was entered.') },
      { id: 'combined', label: 'Combined in one row', rows: chk.combined, html: () => table(chk.combined, 'Broker total', x => x.bs.map((b, i) => `<tr${i ? '' : rowClass(x)}>${i ? `<th scope="row"></th>${empty}` : `<th scope="row" rowspan="1">${SIDE[x.side]}</th>${yCells(x.y, { date: true })}`}${bCells(b, { date: b.date !== x.y.date })}<td class="num">${i === x.bs.length - 1 ? `<b>${qty(x.bs.reduce((n, l) => n + l.qty, 0), rec)}</b>` : ''}</td></tr>`).join(''),
        'One bucket row that adds up several broker trades made on or before its day, such as a month of small buys typed in as one lot. The quantities agree; the dates and prices are the bucket\'s own.') },
      { id: 'noBroker', label: 'Missing at brokers', rows: chk.noBroker, html: () => table(chk.noBroker, '', x => `<tr${rowClass(x)}><th scope="row">${SIDE[x.side]}</th>${yCells(x.y, { qty: true, date: true })}${empty}</tr>`,
        'In the buckets, with no trade at your brokers on or near the day. Often a broker whose files aren\'t loaded, or a lot typed twice.') },
      { id: 'noBucket', label: 'Missing in buckets', rows: chk.noBucket, html: () => table(chk.noBucket, '', x => `<tr><th scope="row">${SIDE[x.side]}${x.round ? ' <span class="yb-badge yb-muted" title="Bought and sold the same quantity within three months, so it never changed what you held">Round trip</span>' : ''}</th>${empty}${bCells(x.b, { qty: !x.round, date: !x.round })}</tr>`,
        'Trades at your brokers that no bucket has. Round trips, bought and sold within three months, don\'t change what you hold.') },
      { id: 'matched', label: 'Matching', rows: chk.matched, html: () => table(chk.matched, '', x => `<tr${rowClass(x)}><th scope="row">${SIDE[x.side]}</th>${yCells(x.y)}${bCells(x.b)}</tr>`,
        'The same day and quantity in the buckets and at the brokers.') },
    ];
    const apart = [...chk.apart, ...chk.undated.map(x => ({ row: x.row, why: 'No date' }))];
    if (apart.length) sections.push({ id: 'apart', label: 'Not checked', rows: apart, html: () => `<p class="muted small chart-note">Bucket rows that aren't trades, so they aren't paired.</p>
      <div class="holdings-wrap"><table class="holdings lots yb-records"><thead><tr><th>Side</th><th>Date</th><th>Bucket</th><th class="num">Qty</th><th class="num">Price</th><th>Why</th></tr></thead>
      <tbody>${apart.map(x => `<tr${from && x.row.bucket === from.id ? ' class="yb-here"' : ''}><th scope="row">${SIDE[x.row.side] ?? A.esc(x.row.side)}</th><td>${x.row.date ? day(x.row.date) : '–'}</td><td title="${A.esc(x.row.comment ?? '')}">${A.esc(x.row.bucketName)}</td><td class="num">${qty(x.row.qty, rec)}</td><td class="num">${price(x.row.price, cur)}</td><td>${A.esc(x.why)}</td></tr>`).join('')}</tbody></table></div>` });
    const problems = chk.qty.length + chk.dates.length + chk.noBroker.length + chk.noBucket.filter(x => !x.round).length;
    // Opens on the first kind of mismatch there is, or on the matches.
    A.ls.set('ybTab:rec', (sections.find(s => !['matched', 'combined'].includes(s.id) && s.rows.length && !(s.id === 'noBucket' && s.rows.every(x => x.round))) ?? sections.find(s => s.id === 'matched')).id);
    A.view.innerHTML = `${kit.hero(rec.symbol, [rec.name, from ? from.name : 'All buckets'].filter(Boolean).join(' · '), up)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats five">
          ${kit.stat('In the buckets', qty(rec.yahooQty, rec), A.esc(rec.buckets.join(', ')) || 'None')}
          ${kit.stat('At the brokers', qty(rec.held, rec), A.esc(rec.heldAt.join(', ')) || 'Not held')}
          ${kit.stat('Status', badge(rec), A.esc(describe(rec)))}
          ${kit.stat('Matching records', String(chk.matched.length), `${A.plural(chk.matched.length + chk.dates.length + chk.qty.length + chk.combined.length, 'pair')} found`)}
          ${kit.stat('To check', String(problems), problems ? 'Records that differ' : 'Every record lines up')}
        </div>
        ${rec.mode === 'total' ? `<div class="banner">${icon('info')}<span>A bucket holding this ticker is reconciled by total shares only, so its single records don't have to match.</span></div>` : ''}
        ${rec.status === 'split' || rec.applySplits ? `<div class="banner">${icon('info')}<span>Quantities are as typed, before splits and bonuses Yahoo hasn't applied, on both sides.</span></div>` : ''}
        <div class="yb-recs">${tabbed('rec', sections.filter(s => s.rows.length || s.id === 'matched').map(s => ({ id: s.id, label: s.label, count: s.rows.length, html: `<section class="panel"><h2>${s.label} · ${s.rows.length}</h2>${s.html()}</section>` })))}</div>
        <p class="muted small chart-note">Each side is taken day by day, as Yahoo often holds a day's fills as one row. Broker trades are as made, before later splits and bonuses, and intraday trades are left out. Hover over a bucket to see its comments.</p>
      </div></div>`;
    return bind();
  }

  /* ---------- one bucket ---------- */
  const bucket = tab && !tab.startsWith('~') ? buckets.find(b => b.id === tab) : null;
  if (bucket) {
    const t = totals(bucket);
    const list = holdingsOf.get(bucket.id);
    const open = list.filter(h => Math.abs(h.qty) > EPS);
    const closed = list.filter(h => Math.abs(h.qty) <= EPS);
    const issues = issuesIn(bucket);
    const watch = bucket.rows.filter(x => x.side === 'watch').length;
    const edits = (bucket.added?.length ?? 0) + (bucket.removed?.length ?? 0);
    const row = h => {
      const cur = curOf(h.rec);
      const adjusted = Math.abs(h.adj - h.qty) > EPS;
      return `<tr><th scope="row">${symLink(bucket, h.rec, h.symbol)}${h.rec?.name ? `<span class="muted small yb-name">${A.esc(h.rec.name)}</span>` : ''}</th>
        <td class="num">${qty(h.qty, h.rec ?? h)}</td><td class="num">${price(h.avg, cur)}</td><td class="num">${money(h.cost, cur)}</td><td class="num">${price(h.price, cur)}</td>
        <td class="num">${money(h.shown, cur)}</td><td class="num">${adjusted ? `<b>${qty(h.adj, h.rec ?? h)}</b>` : '<span class="muted">same</span>'}</td><td class="num">${money(h.value, cur)}</td>
        <td class="num ${tone(h.gain)}">${h.gain == null ? '–' : money(h.gain, cur)}</td><td>${h.left ? leftBadge(h.left) : badge(h.rec)}</td></tr>`;
    };
    const mode = modeOf(bucket);
    const modeHelp = { full: 'Each buy and sale is matched to your brokers\' trades.', total: 'Only the total of each ticker has to match your brokers; single rows, such as rewards added together, aren\'t checked.', skip: 'Left out of the reconciliation, such as a bucket kept for its history.' };
    A.view.innerHTML = `${kit.hero(bucket.name, [bucket.folder, spanText(bucket), A.plural(t.count, 'holding')].filter(Boolean).join(' · '), HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats five">
          ${kit.stat('Cost', money(t.cost, t.cur), 'What Yahoo has as paid, less sales')}
          ${kit.stat('As Yahoo shows', money(t.shown, t.cur), 'Its quantities at today\'s price')}
          ${kit.stat('Corrected value', money(t.value, t.cur), Math.abs(t.value - t.shown) > 0.5 ? `${money(t.value - t.shown, t.cur)} from splits and bonuses Yahoo hasn't applied` : 'No splits or bonuses missing')}
          ${kit.stat('Gain', money(t.gain, t.cur), pct(t.gainPct), tone(t.gain))}
          ${kit.stat('To check', mode === 'skip' ? '–' : String(issues.length), mode === 'skip' ? 'Not reconciled' : issues.length ? 'Tickers that don\'t match your brokers' : 'Everything matches')}
        </div>
        <div class="pf-period-row yb-mode" role="group" aria-label="Reconcile this bucket"><span class="muted small">Reconcile</span>${Object.entries(MODES).map(([k, l]) => `<button class="yb-badge yb-muted" data-act="pf-yb-mode" data-id="${A.esc(bucket.id)}" data-mode="${k}" aria-pressed="${k === mode}">${icon(MODE_ICON[k])}${A.esc(l)}</button>`).join('')}<span class="muted small">${A.esc(modeHelp[mode])}</span></div>
        ${edits ? `<div class="btn-row"><span class="muted small">Includes your fixes: ${[bucket.added?.length && `${A.plural(bucket.added.length, 'row')} added`, bucket.removed?.length && `${A.plural(bucket.removed.length, 'row')} removed`].filter(Boolean).join(', ')}.</span><button class="btn sm" data-act="pf-yb-export-one" data-id="${A.esc(bucket.id)}">${icon('download')}<span>Download corrected CSV</span></button><a class="btn sm" href="${HOME}/~fix">${icon('check')}<span>Fix Yahoo</span></a></div>` : ''}
        ${tabbed('bucket', byBroker(bucket).map(g => { const gain = g.value - g.cost; return { id: g.broker, label: g.broker, count: g.holdings.length, html: `<section class="panel"><h2>${g.broker === OUT ? A.esc(g.broker) : `<a href="${brokerPath(g.broker)}">${A.esc(g.broker)}</a>`} · ${A.plural(g.holdings.length, 'holding')}</h2>
          <p class="muted small yb-grid-sum">Cost ${money(g.cost, t.cur)} · As Yahoo shows ${money(g.shown, t.cur)} · Value ${money(g.value, t.cur)} · Gain <span class="${tone(gain)}">${money(gain, t.cur)}${g.cost > 0 ? ` (${pct(gain / g.cost * 100)})` : ''}</span></p>
          <div class="holdings-wrap"><table class="holdings pf-summary yb-table">
            <thead><tr><th>Ticker</th><th class="num">Qty in Yahoo</th><th class="num">Avg cost</th><th class="num">Cost</th><th class="num">Price</th><th class="num">As Yahoo shows</th><th class="num">Should show</th><th class="num">Value</th><th class="num">Gain</th><th>Status</th></tr></thead>
            <tbody>${g.holdings.map(row).join('')}</tbody>
            ${foot([null, null, money(g.cost, t.cur), null, money(g.shown, t.cur), null, money(g.value, t.cur), `<td class="num ${tone(gain)}">${money(gain, t.cur)}</td>`, null])}
          </table></div></section>` }; }))}
        <p class="muted small chart-note">Each grid is one broker's part of this bucket, built from the bucket's transactions at that broker: a buy or sale goes to the broker whose trade it matches, a split or bonus row follows the lots it grew, and the rest go to the broker still holding the shares. Qty, cost and As Yahoo shows are Yahoo's own lots; Should show applies the splits and bonuses since each lot, and Value uses that. Status checks each ticker across all your buckets against all your brokers; hover it for why.${watch ? ` ${A.plural(watch, 'watch-only row')} with no trade date ${watch === 1 ? 'is' : 'are'} left out.` : ''}</p>
        ${issues.length ? `<section class="panel"><h2>To fix in Yahoo</h2><ul class="yb-issues">${issues.map(h => `<li><div><b>${A.esc(h.symbol)}</b> ${badge(h.rec)} ${A.esc(describe(h.rec))}</div>${lotLines(h.rec)}</li>`).join('')}</ul></section>` : ''}
        ${closed.length ? `<section class="panel"><details class="pf-details"><summary>Closed in this bucket · ${closed.length}</summary><p class="muted small">${closed.map(h => A.esc(h.symbol)).join(', ')}</p></details></section>` : ''}
      </div></div>`;
    return bind();
  }

  /* ---------- fixes to send back to Yahoo ---------- */
  if (tab === '~fix') {
    const fixes = proposeFixes(buckets, recon);
    const auto = fixes.filter(f => f.auto);
    const review = fixes.filter(f => !f.auto);
    const changed = buckets.filter(b => b.added?.length || b.removed?.length);
    const noFile = changed.filter(b => !b.raw && !b.created);
    const nameOf = id => { const b = buckets.find(x => x.id === id); return b ? `${b.folder ? `${b.folder} › ` : ''}${b.name}` : 'no bucket'; };
    const where = f => [...new Set(f.changes.map(c => c.bucket))].map(nameOf).join(', ');
    const rowsText = f => { const a = f.changes.filter(c => c.add).length, r = f.changes.filter(c => c.remove != null).length; return [a && `+${a}`, r && `−${r}`].filter(Boolean).join(' '); };
    const pick = f => `<select class="yb-pick" data-fix="${A.esc(f.id)}" aria-label="Bucket for ${A.esc(f.symbol)}">${buckets.map(b => `<option value="${A.esc(b.id)}"${b.id === f.changes[0]?.bucket ? ' selected' : ''}>${A.esc(nameOf(b.id))}</option>`).join('')}</select>`;
    const KINDS = [['buy', 'Buys missing from Yahoo', 'Older buys, and shares that came from a transfer, merger or demerger. Pick the bucket, then add.'], ['sell', 'Sales missing from Yahoo', 'Recorded in the bucket that held the most of the ticker then.'], ['missing', 'Held at your brokers, in no bucket', 'Adds the open lots as your brokers have them.'], ['rename', 'Renamed or merged tickers', 'Swaps the old ticker\'s lots for the new one\'s, keeping dates, cost and your comments.'], ['remove', 'In Yahoo, not at your brokers', 'Only remove what you are sure you no longer hold: these may be held somewhere not loaded here.']];
    const fixRow = f => `<tr><th scope="row"><span class="yb-sym">${A.esc(f.symbol)}</span>${f.name ? `<span class="muted small yb-name">${A.esc(f.name)}</span>` : ''}</th>
      <td>${A.esc(f.text)}</td><td>${f.choose ? pick(f) : A.esc(where(f))}</td><td class="num">${rowsText(f)}</td>
      <td><button class="btn sm" data-act="pf-yb-apply" data-id="${A.esc(f.id)}">${icon('plus')}<span>Apply</span></button></td></tr>`;
    const table = (list, last = 'Bucket') => `<div class="holdings-wrap"><table class="holdings lots yb-recon yb-fix"><thead><tr><th>Ticker</th><th>Fix</th><th>${last}</th><th class="num">Rows</th><th></th></tr></thead><tbody>${list.map(fixRow).join('')}</tbody></table></div>`;
    const appliedGroups = changed.map(b => {
      const byFix = new Map();
      for (const x of [...(b.added ?? []), ...(b.removed ?? [])]) {
        const g = byFix.get(x.fix) ?? { fix: x.fix, note: x.note, ticker: x.ticker, auto: x.auto, add: 0, remove: 0 };
        if (x.i != null && x.symbol == null) g.remove++; else g.add++;
        byFix.set(x.fix, g);
      }
      return `<li><div class="yb-fix-head"><b>${A.esc(nameOf(b.id))}</b> <span class="muted small">${[b.added?.length && `${A.plural(b.added.length, 'row')} added`, b.removed?.length && `${A.plural(b.removed.length, 'row')} removed`].filter(Boolean).join(', ')}</span>
        ${b.raw || b.created ? `<button class="btn sm" data-act="pf-yb-export-one" data-id="${A.esc(b.id)}">${icon('download')}<span>CSV</span></button>` : '<span class="yb-badge yb-warn">Load the folder again to export</span>'}</div>
        <ul class="yb-lots">${[...byFix.values()].map(g => `<li><b>${A.esc(g.ticker)}</b> ${A.esc(g.note)} <span class="muted small">${[g.add && `+${g.add}`, g.remove && `−${g.remove}`].filter(Boolean).join(' ')}${g.auto ? ' · automatic' : ''}</span> <button class="linkish" data-act="pf-yb-undo" data-id="${A.esc(g.fix)}">Undo</button></li>`).join('')}</ul></li>`;
    }).join('');
    const okNow = recon.filter(x => x.status === 'ok' || x.status === 'closed').length;
    A.view.innerHTML = `${kit.hero('Fix Yahoo', 'Corrections to import back into Yahoo Finance', HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats four">
          ${kit.stat('Automatic', String(auto.length), auto.length ? 'Splits, bonuses, recent buys, sold tickers closing at zero' : 'None left to apply')}
          ${kit.stat('Need your review', String(review.length), 'Older trades, sales, renames, removals')}
          ${kit.stat('Applied', String(changed.reduce((n, b) => n + (b.added?.length ?? 0) + (b.removed?.length ?? 0), 0)), `Row changes in ${A.plural(changed.length, 'bucket')}`)}
          ${kit.stat('Matching your brokers', `${okNow} <small class="muted">of ${recon.length}</small>`, 'Tickers, with your fixes in')}
        </div>
        <div class="btn-row">
          ${auto.length ? `<button class="btn sm primary" data-act="pf-yb-auto">${icon('check')}<span>Apply all ${auto.length} automatic fixes</span></button>` : ''}
          ${changed.length ? `<button class="btn sm${auto.length ? '' : ' primary'}" data-act="pf-yb-export"${changed.length === noFile.length ? ' disabled' : ''}>${icon('download')}<span>Download ${A.plural(changed.length - noFile.length, 'corrected CSV')}</span></button><button class="btn sm" data-act="pf-yb-undo-all">${icon('restore')}<span>Undo all</span></button>` : ''}
        </div>
        ${noFile.length ? `<p class="muted small chart-note">${A.plural(noFile.length, 'bucket')} was loaded before files were kept whole. Load the folder again to export ${noFile.length === 1 ? 'it' : 'them'}; your fixes stay.</p>` : ''}
        ${auto.length ? `<section class="panel"><h2>Automatic fixes · ${auto.length}</h2><p class="muted small chart-note">Splits and bonuses your brokers bear out go in as a row of the extra shares at no cost on the day, in each bucket that held the ticker then, so the quantity is right and the cost stays as you paid. Buys from the last year that Yahoo is missing go into the bucket whose lots span that date. A ticker sold in full whose missing trades bring Yahoo exactly to zero, such as a bucket of sold funds kept for their gains, gets them all, in its own bucket. Each row's comment says SuperApp added it.</p>${table(auto)}</section>` : ''}
        ${KINDS.map(([k, title, help]) => { const list = review.filter(f => f.kind === k); return list.length ? `<section class="panel"><h2>${title} · ${list.length}</h2><p class="muted small chart-note">${help}</p>${table(list)}</section>` : ''; }).join('')}
        ${changed.length ? `<section class="panel"><h2>Applied · ${A.plural(changed.length, 'bucket')}</h2><ul class="yb-issues">${appliedGroups}</ul></section>` : ''}
        <section class="panel"><h2>Putting them into Yahoo</h2><ol class="muted small yb-steps">
          <li>Download the corrected CSVs. Each is the file Yahoo exported, every row and column as it was, with the rows you removed left out and the new rows added at the end.</li>
          <li>In Yahoo Finance, open My Portfolios and use Import to load a corrected file. Yahoo imports a file as a new portfolio, so check it against this app's bucket page, then delete the old portfolio and give the new one its name.</li>
          <li>Export the portfolios from Yahoo again and load the folder here. The fixed tickers then show as matching.</li></ol></section>
      </div></div>`;
    return bind();
  }

  /* ---------- one broker across the buckets ---------- */
  if (tab.startsWith('~broker/')) {
    const name = tab.slice(8);
    const parts = buckets.map(b => ({ b, t: totals(b), x: byBroker(b).find(y => y.broker === name) })).filter(p => p.x);
    const total = parts.reduce((n, p) => n + (toInr(p.x.value, p.t.cur) ?? 0), 0);
    const totalCost = parts.reduce((n, p) => n + (toInr(p.x.cost, p.t.cur) ?? 0), 0);
    const tickers = new Set(parts.flatMap(p => p.x.holdings.map(h => h.key)));
    A.view.innerHTML = `${kit.hero(name, `${A.plural(tickers.size, 'ticker')} in ${A.plural(parts.length, 'bucket')}`, HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats four">
          ${kit.stat('Value', money(total), 'In your buckets, US at today\'s rate')}
          ${kit.stat('Gain', money(total - totalCost), `On ${money(totalCost)} cost in Yahoo`, tone(total - totalCost))}
          ${kit.stat('Tickers', String(tickers.size), name === NONE ? 'In Yahoo, not held at a broker' : 'Held here, across your buckets')}
          ${kit.stat('Buckets', String(parts.length), 'With holdings here')}
        </div>
        ${tabbed('broker', parts.map(({ b, t, x }) => ({ id: b.id, label: b.name, count: x.holdings.length, html: `<section class="panel"><h2><a href="${bucketPath(b)}">${A.esc(b.name)}</a> <span class="muted small">${A.esc(b.folder)} · cost ${money(x.cost, t.cur)} · value ${money(x.value, t.cur)}</span></h2>
          <div class="holdings-wrap"><table class="holdings pf-summary yb-table">
            <thead><tr><th>Ticker</th><th class="num">Qty</th><th class="num">Avg cost</th><th class="num">Cost</th><th class="num">Price</th><th class="num">Value</th><th class="num">Gain</th></tr></thead>
            <tbody>${x.holdings.map(h => `<tr><th scope="row"><span class="yb-sym">${A.esc(h.symbol)}</span>${chips(h.rec, h.rec?.symbol ?? h.symbol)}${h.rec?.name ? `<span class="muted small yb-name">${A.esc(h.rec.name)}</span>` : ''}</th><td class="num">${qty(h.adj, h.rec ?? h)}</td><td class="num">${price(h.avg, t.cur)}</td><td class="num">${money(h.cost, t.cur)}</td><td class="num">${price(h.price, t.cur)}</td><td class="num">${money(h.value, t.cur)}</td><td class="num ${tone(h.gain)}">${h.gain == null ? '–' : money(h.gain, t.cur)}</td></tr>`).join('')}</tbody>
            ${foot([null, null, money(x.cost, t.cur), null, money(x.value, t.cur), `<td class="num ${tone(x.value - x.cost)}">${money(x.value - x.cost, t.cur)}</td>`])}
          </table></div></section>` }))) || '<p class="muted">Nothing in your buckets is held here.</p>'}
      </div></div>`;
    return bind();
  }

  // Lots Yahoo has on another day than the broker, and free credits compared by total.
  const datePanel = () => {
    const all = lotDates(recon);
    if (!all.length) return '';
    // Dates within the tolerance you pick count as the same day.
    const tol = Math.min(5, Math.max(0, Number(A.ls.get('ybDateTol', 1)) || 0));
    const list = all.filter(x => Math.abs(x.days) > tol);
    const within = all.length - list.length;
    const pick = `<div class="pf-period-row yb-mode" role="group" aria-label="Date tolerance"><span class="muted small">Tolerance</span>${[0, 1, 2, 3, 4, 5].map(n => `<button class="yb-badge yb-muted" data-act="pf-yb-datetol" data-days="${n}" aria-pressed="${n === tol}">${n ? `±${n} day${n === 1 ? '' : 's'}` : 'None'}</button>`).join('')}</div>`;
    const note = tol ? `${A.plural(within, 'trade')} within ±${tol} day${tol === 1 ? '' : 's'}, such as one entered on its settlement day, ${within === 1 ? 'is' : 'are'} left out.` : 'Every date difference is shown.';
    const tr = x => `<tr><th scope="row">${symLink(null, recon.find(r => r.key === x.key) ?? recon.find(r => r.symbol === x.symbol), x.symbol)}</th><td>${x.side === 'sell' ? 'Sale' : 'Buy'}</td><td class="num">${qty(x.qty, x)}</td><td>${day(x.yahooDate)}</td><td>${day(x.brokerDate)}</td>
      <td class="num ${Math.abs(x.days) > 5 ? 'down' : 'muted'}">${x.days > 0 ? '+' : ''}${x.days}</td><td>${A.esc(x.buckets.join(', '))}</td><td>${A.esc(x.brokers.join(', '))}</td></tr>`;
    return `<section class="panel"><details class="pf-details"${list.length ? ' open' : ''}><summary>Dates that differ · ${list.length}${tol ? ` <span class="muted small">beyond ±${tol} day${tol === 1 ? '' : 's'}, of ${all.length}</span>` : ''}</summary>
      ${pick}
      <p class="muted small chart-note">Buys and sales in your buckets that match a broker trade on quantity but carry another date. ${note} The quantities still reconcile; correct the date in Yahoo if you want them to line up. Days is the broker's date less Yahoo's.</p>
      ${list.length ? `<div class="holdings-wrap"><table class="holdings lots yb-recon">
        <thead><tr><th>Ticker</th><th>Side</th><th class="num">Qty</th><th>In Yahoo</th><th>At broker</th><th class="num">Days</th><th>Bucket</th><th>Broker</th></tr></thead>
        <tbody>${list.sort((a, b) => Math.abs(b.days) - Math.abs(a.days) || a.symbol.localeCompare(b.symbol)).map(tr).join('')}</tbody></table></div>` : '<p class="muted">No dates differ by more than that.</p>'}</details></section>`;
  };
  const creditPanel = () => {
    const list = creditTotals(recon);
    if (!list.length) return '';
    const off = list.filter(x => !x.matches).length;
    const credited = x => (x.broker.n ? `${A.plural(x.broker.n, 'credit')}, ${day(x.broker.first)}${x.broker.last !== x.broker.first ? ` to ${day(x.broker.last)}` : ''} · ${A.esc(x.broker.brokers.join(', '))}` : '<span class="muted">none</span>');
    const rows = x => x.yahoo.rows.map(r => `${qty(r.qty, x)} on ${day(r.date)} in ${A.esc(r.bucket)}`).join('<br>') || '<span class="muted">none</span>';
    const status = x => (x.matches ? '<span class="yb-badge yb-up">Matches</span>'
      : `<span class="yb-badge yb-warn" title="${A.esc(x.diff > 0 ? 'Your brokers credited more than Yahoo has as credits.' : 'Yahoo has more as credits than your brokers credited; a bought lot may be counted in with them.')}">${x.diff > 0 ? 'More at brokers' : 'More in Yahoo'}</span>`);
    const tr = x => `<tr><th scope="row">${symLink(null, recon.find(r => r.key === x.key) ?? recon.find(r => r.symbol === x.symbol), x.symbol)}</th><td class="num">${qty(x.broker.qty, x)}</td><td>${credited(x)}</td>
      <td class="num">${qty(x.yahoo.qty, x)}</td><td>${rows(x)}</td><td class="num ${x.matches ? '' : tone(x.diff)}">${x.matches ? '' : qty(x.diff, x)}</td><td>${status(x)}</td></tr>`;
    return `<section class="panel"><h2>Rewards and credits · ${list.length}</h2>
      <p class="muted small chart-note">Coins or units credited at no cost, such as rewards and earn interest, are often added to Yahoo as one row on any date, so they are compared by their totals. ${off ? `${off} ${off === 1 ? "doesn't" : "don't"} add up.` : 'All add up.'}</p>
      <div class="holdings-wrap"><table class="holdings lots yb-recon">
        <thead><tr><th>Ticker</th><th class="num">At brokers</th><th>Credited</th><th class="num">In Yahoo</th><th>Yahoo rows</th><th class="num">Difference</th><th>Status</th></tr></thead>
        <tbody>${list.map(tr).join('')}</tbody></table></div></section>`;
  };
  const leftOut = () => [
    recon.closedHeld?.length ? `<section class="panel"><h2>Closed in Yahoo · ${recon.closedHeld.length}</h2><p class="muted small chart-note">Positions your buckets show as sold in full. They count as closed, so what a broker still holds of them isn't checked.</p>
      <ul class="yb-issues">${recon.closedHeld.map(x => `<li><b>${A.esc(x.symbol)}</b> <span class="muted small">in ${A.esc(x.buckets.join(', '))}; ${qty(x.held, x)} still at ${A.esc(x.heldAt.join(', '))}</span></li>`).join('')}</ul></section>` : '',
    recon.ignoredHeld?.length ? `<section class="panel"><h2>Ignored at your brokers · ${recon.ignoredHeld.length}</h2><p class="muted small chart-note">Holdings you chose to leave out, such as coins credited to you that you never bought.</p>
      <ul class="yb-issues">${recon.ignoredHeld.map(x => `<li><b>${A.esc(x.symbol)}</b> <span class="muted small">${qty(x.held, x)} at ${A.esc(x.broker)}</span> ${x.skipped ? '<span class="muted small">Ignored on the broker\'s page</span>' : `<button class="btn sm" data-act="pf-yb-unignore" data-symbol="${A.esc(x.symbol)}" data-account="${A.esc(x.accountId)}">${icon('restore')}<span>Check it again</span></button>`}</li>`).join('')}</ul></section>` : '',
    recon.ignored?.length ? `<section class="panel"><h2>Ignored · ${recon.ignored.length}</h2><p class="muted small chart-note">Old entries Yahoo has no current price for, such as delisted, merged or renamed shares. They stay in your buckets but are left out of the reconciliation.</p>
      <ul class="yb-issues">${recon.ignored.map(x => `<li><b>${A.esc(x.symbol)}</b> <span class="muted small">in ${A.esc(x.buckets.join(', '))}</span></li>`).join('')}</ul></section>` : '',
    buckets.some(b => modeOf(b) !== 'full') ? `<section class="panel"><h2>How buckets are reconciled</h2><p class="muted small chart-note">Set on each bucket's page. Every other bucket is matched transaction by transaction.</p>
      <ul class="yb-issues">${buckets.filter(b => modeOf(b) !== 'full').map(b => `<li><a href="${bucketPath(b)}"><b>${A.esc(b.name)}</b></a> ${A.esc(MODES[modeOf(b)])}</li>`).join('')}</ul>
      ${recon.skipped?.length ? `<p class="muted small">Held at your brokers but only in buckets you don't reconcile, so not checked: ${recon.skipped.map(x => `${A.esc(x.symbol)}${x.held > EPS ? ` (${qty(x.held, x)} at ${A.esc(x.heldAt.join(', '))})` : ''}`).join(', ')}.</p>` : ''}</section>` : '',
  ].join('');

  /* ---------- reconciliation ---------- */
  const groups = [
    ['split', 'Splits and bonuses Yahoo hasn\'t applied', 'Multiply each lot bought before the date by the ratio and divide its price by the same, or add a row of the extra shares at no cost.'],
    ['diff', 'Quantity differs', 'The trades below are the likely reason: buys and sales at your brokers that Yahoo doesn\'t have, and Yahoo lots no broker file shows.'],
    ['sold', 'Sold at your brokers, still in Yahoo', 'Record the sale in Yahoo, or remove the lots.'],
    ['moved', 'Renamed or merged tickers', 'Yahoo keeps the old ticker. Remove it, and check the new ticker has the shares.'],
    ['missing', 'Held at your brokers, in no Yahoo portfolio', 'Add these to a bucket.'],
    ['nobroker', 'In Yahoo, not in your broker files', 'Held at a broker not loaded here, sold before your files start, or a ticker Yahoo knows by another name.'],
  ];
  if (tab === '~recon') {
    const mapped = recon.filter(x => x.mappedFrom.length);
    const reconRow = rec => {
      const cur = curOf(rec);
      return `<tr><th scope="row">${symLink(null, rec, rec.symbol)}${rec.name ? `<span class="muted small yb-name">${A.esc(rec.name)}</span>` : ''}${rec.yahooSymbols.length && rec.yahooSymbols[0] !== rec.symbol ? `<span class="muted small yb-name">Yahoo: ${A.esc(rec.yahooSymbols.join(', '))}</span>` : ''}</th>
        <td class="num">${qty(rec.yahooQty, rec)}</td><td class="num">${qty(rec.held, rec)}</td><td class="num ${tone(rec.delta)}">${rec.status === 'missing' || rec.status === 'nobroker' ? '' : qty(rec.delta, rec)}</td>
        <td class="num">${rec.price != null && Math.abs(rec.delta) > EPS && !['nobroker', 'moved'].includes(rec.status) ? money(Math.abs(rec.delta) * rec.price, cur) : ''}</td>
        <td>${A.esc(rec.buckets.join(', ')) || '<span class="muted">none</span>'}</td>
        <td>${A.esc(describe(rec))}${lotLines(rec)}${rec.status === 'missing' ? `<div><button class="btn sm" data-act="pf-yb-ignore" data-symbol="${A.esc(rec.symbol)}" data-brokers="${A.esc(rec.heldAt.join('|'))}">${icon('eye')}<span>Ignore at ${A.esc(rec.heldAt.join(', '))}</span></button></div>` : ''}</td></tr>`;
    };
    A.view.innerHTML = `${kit.hero('Yahoo reconciliation', 'Every ticker in your buckets against your brokers', HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="pf-period-row">${Object.entries(STATUS).map(([k, [l, c]]) => { const n = recon.filter(x => x.status === k).length; return n ? `<span class="yb-badge yb-${c}">${l} ${n}</span>` : ''; }).join('')}</div>
        ${groups.map(([k, title, help]) => {
          const list = recon.filter(x => x.status === k).sort((a, b) => Math.abs(b.delta * (b.price ?? 0)) - Math.abs(a.delta * (a.price ?? 0)));
          return list.length ? `<section class="panel"><h2>${title} · ${list.length}</h2><p class="muted small chart-note">${help}</p>
            <div class="holdings-wrap"><table class="holdings lots yb-recon">
              <thead><tr><th>Ticker</th><th class="num">Yahoo</th><th class="num">Brokers</th><th class="num">Difference</th><th class="num">Worth</th><th>Buckets</th><th>What to do</th></tr></thead>
              <tbody>${list.map(reconRow).join('')}</tbody></table></div></section>` : '';
        }).join('')}
        ${mapped.length ? `<section class="panel"><h2>Matched by their trades · ${mapped.length}</h2><p class="muted small chart-note">Yahoo knows these by another code, such as a fund's Morningstar ID, so they were paired with your broker holdings whose buys fall on the same days in the same quantities.</p>
          <ul class="yb-issues">${mapped.map(x => `<li>${A.esc(x.mappedFrom.join(', '))} → <b>${A.esc(x.name || x.symbol)}</b></li>`).join('')}</ul></section>` : ''}
        ${creditPanel()}
        ${datePanel()}
        ${leftOut()}
        <p class="muted small chart-note">Quantities are compared across all your buckets and all your brokers together. A bucket reconciled by total shares only has to match in total. Broker quantities are today's, after splits, bonuses, mergers and demergers; Yahoo's are as typed, and a bonus or split row you added near its date counts as applied. Intraday trades and coins moved between your own wallets are left out. Lots pair on the same quantity within three days, or six weeks when the date was typed differently.</p>
      </div></div>`;
    return bind();
  }

  /* ---------- all buckets ---------- */
  const all = buckets.map(b => ({ b, t: totals(b), issues: issuesIn(b).length }));
  const inr = k => all.reduce((n, x) => n + (toInr(x.t[k], x.t.cur) ?? 0), 0);
  const problem = recon.filter(x => !['ok', 'closed'].includes(x.status));
  const folders = [...new Set(buckets.map(b => b.folder))];
  const brokersOf = new Map(buckets.map(b => [b.id, byBroker(b)]));
  const brokerTotals = new Map();
  for (const { b, t } of all) for (const x of brokersOf.get(b.id)) {
    const e = brokerTotals.get(x.broker) ?? { broker: x.broker, value: 0, cost: 0, tickers: new Set(), buckets: new Set() };
    e.value += toInr(x.value, t.cur) ?? 0;
    e.cost += toInr(x.cost, t.cur) ?? 0;
    x.holdings.forEach(h => e.tickers.add(h.key));
    e.buckets.add(b.id);
    brokerTotals.set(x.broker, e);
  }
  // A folder's total, in rupees with US buckets at today's rate. Gain counts only priced
  // holdings, as each bucket's does; To check leaves out buckets not reconciled.
  const folderFoot = list => {
    const s = k => list.reduce((n, x) => n + (toInr(x.t[k], x.t.cur) ?? 0), 0);
    const gain = list.some(x => x.t.gain != null) ? s('gain') : null;
    const pricedCost = list.reduce((n, x) => n + (x.t.gain != null ? (toInr(x.t.value, x.t.cur) ?? 0) - (toInr(x.t.gain, x.t.cur) ?? 0) : 0), 0);
    const check = list.filter(x => modeOf(x.b) !== 'skip').reduce((n, x) => n + x.issues, 0);
    return foot([null, String(list.reduce((n, x) => n + x.t.count, 0)), money(s('cost')), money(s('shown')), money(s('value')),
      `<td class="num ${tone(gain)}">${money(gain)}</td>`, `<td class="num ${tone(gain)}">${pricedCost > 0 && gain != null ? pct(gain / pricedCost * 100) : '–'}</td>`, null,
      check ? `<td class="num"><span class="yb-badge yb-warn">${check}</span></td>` : null]);
  };
  // The categories each bucket holds now, and the one its folder's list is narrowed
  // to: only the buckets holding it show, with the figures of those holdings alone.
  const catsOf = new Map(buckets.map(b => { const has = new Set(holdingsOf.get(b.id).filter(h => h.qty > EPS).map(catOf)); return [b.id, Object.keys(CATEGORIES).filter(id => has.has(id))]; }));
  const savedCat = A.ls.get('ybCategory', 'all');
  const cat = CATEGORIES[savedCat] ? savedCat : null;
  const catBadges = b => catsOf.get(b.id).map(id => `<span class="yb-cat yb-cat-${id}${id === cat ? ' yb-cat-on' : ''}">${CATEGORIES[id]}</span>`).join('') || '<span class="muted" title="Everything in it is sold">–</span>';
  const folderPanel = f => {
    const inFolder = all.filter(x => x.b.folder === f);
    const list = !cat ? inFolder : inFolder.filter(x => catsOf.get(x.b.id).includes(cat)).map(x => ({ b: x.b, t: totals(x.b, cat), issues: issuesIn(x.b).filter(h => catOf(h) === cat).length }));
    const heldAt = b => brokersOf.get(b.id).filter(x => !cat || x.holdings.some(h => catOf(h) === cat));
    const count = id => inFolder.filter(x => catsOf.get(x.b.id).includes(id)).length;
    return `<section class="panel"><h2>${A.esc(f || 'Portfolios')}${cat ? ` <span class="muted small">${CATEGORIES[cat]} · ${list.length} of ${inFolder.length}</span>` : ''}</h2>
        <div class="pf-sort rt-group-row"><label>Category <select class="select yb-cat-pick"><option value="all">All (${inFolder.length})</option>${Object.entries(CATEGORIES).filter(([id]) => count(id) || id === cat).map(([id, label]) => `<option value="${id}"${id === cat ? ' selected' : ''}>${label} (${count(id)})</option>`).join('')}</select></label></div>
        ${!list.length ? `<p class="muted">No portfolio here holds ${CATEGORIES[cat]} now.</p>` : `<div class="holdings-wrap"><table class="holdings pf-summary yb-buckets">
          <thead><tr><th>Portfolio</th><th>Category</th><th class="num">Holdings</th><th class="num">Cost</th><th class="num">As Yahoo shows</th><th class="num">Corrected value</th><th class="num">Gain</th><th class="num">Gain %</th><th>Held at</th><th class="num">To check</th></tr></thead>
          <tbody>${list.map(({ b, t, issues }) => `<tr><th scope="row"><a href="${bucketPath(b)}">${A.esc(b.name)}</a>${ageBadge(b)}${modeBadge(b)}</th><td class="yb-cats">${catBadges(b)}</td><td class="num">${t.count}</td><td class="num">${money(t.cost, t.cur)}</td><td class="num">${money(t.shown, t.cur)}</td>
            <td class="num">${money(t.value, t.cur)}</td><td class="num ${tone(t.gain)}">${money(t.gain, t.cur)}</td><td class="num ${tone(t.gainPct)}">${pct(t.gainPct)}</td><td class="yb-held-at">${heldAt(b).map(x => `<span class="yb-held${x.broker === NONE ? ' yb-held-none' : ''}">${A.esc(x.broker)}</span>`).join('')}</td><td class="num">${modeOf(b) === 'skip' ? '<span class="muted">–</span>' : issues ? `<span class="yb-badge yb-warn">${issues}</span>` : `<span class="up">${icon('check')}</span>`}</td></tr>`).join('')}</tbody>
          ${folderFoot(list)}
        </table></div>${cat ? `<p class="muted small chart-note">Figures count only each portfolio's ${CATEGORIES[cat]} holdings.</p>` : ''}`}</section>`;
  };
  const brokerList = [...brokerTotals.values()].sort((a, b) => last(a.broker) - last(b.broker) || b.value - a.value);
  const brokerSum = brokerList.reduce((n, x) => n + x.value, 0);
  const brokerPanel = brokerList.length ? `<section class="panel"><h2>By broker</h2>
    <div class="holdings-wrap"><table class="holdings pf-summary yb-buckets">
      <thead><tr><th>Broker</th><th class="num">Tickers</th><th class="num">Buckets</th><th class="num">Cost</th><th class="num">Value</th><th class="num">Gain</th><th class="num">Share</th></tr></thead>
      <tbody>${brokerList.map(x => `<tr><th scope="row"><a href="${brokerPath(x.broker)}">${A.esc(x.broker)}</a></th><td class="num">${x.tickers.size}</td><td class="num">${x.buckets.size}</td><td class="num">${money(x.cost)}</td><td class="num">${money(x.value)}</td><td class="num ${tone(x.value - x.cost)}">${money(x.value - x.cost)}</td><td class="num">${brokerSum ? `${(x.value / brokerSum * 100).toFixed(1)}%` : '–'}</td></tr>`).join('')}</tbody>
      ${(() => { const cost = brokerList.reduce((n, x) => n + x.cost, 0); return foot([String(new Set(brokerList.flatMap(x => [...x.tickers])).size), String(new Set(brokerList.flatMap(x => [...x.buckets])).size), money(cost), money(brokerSum), `<td class="num ${tone(brokerSum - cost)}">${money(brokerSum - cost)}</td>`, brokerSum ? '100%' : null]); })()}
    </table></div><p class="muted small chart-note">Your buckets' transactions totalled broker by broker: each buy or sale goes to the broker whose trade it matches, and the rest to the broker still holding the shares. Open a broker to see its holdings bucket by bucket. US holdings are at today's rate.</p></section>` : '';
  const catList = categories();
  const catUsed = catList.filter(c => c.rows.length);
  const catSum = k => catList.reduce((n, c) => n + (c[k] ?? 0), 0);
  const catGain = catUsed.some(c => c.gain != null) ? catSum('gain') : null;
  const catPanel = `<section class="panel"><h2>By category</h2>
    <div class="holdings-wrap"><table class="holdings pf-summary yb-buckets">
      <thead><tr><th>Category</th><th class="num">Tickers</th><th class="num">Buckets</th><th class="num">Cost</th><th class="num">Value</th><th class="num">Gain</th><th class="num">Gain %</th><th class="num">Share</th></tr></thead>
      <tbody>${catList.map(c => `<tr><th scope="row">${c.rows.length ? `<a href="${categoryPath(c.id)}">${c.label}</a>` : c.label}</th><td class="num">${c.rows.length}</td><td class="num">${c.buckets.size}</td><td class="num">${money(c.cost)}</td><td class="num">${money(c.value)}</td><td class="num ${tone(c.gain)}">${money(c.gain)}</td><td class="num ${tone(c.gain)}">${pct(gainPct(c))}</td><td class="num">${catSum('value') ? `${(c.value / catSum('value') * 100).toFixed(1)}%` : '–'}</td></tr>`).join('')}</tbody>
      ${foot([String(catList.reduce((n, c) => n + c.rows.length, 0)), String(new Set(catList.flatMap(c => [...c.buckets])).size), money(catSum('cost')), money(catSum('value')), `<td class="num ${tone(catGain)}">${money(catGain)}</td>`, `<td class="num ${tone(catGain)}">${pct(catGain != null && catSum('pricedCost') > 0 ? catGain / catSum('pricedCost') * 100 : null)}</td>`, catSum('value') ? '100%' : null])}
    </table></div><p class="muted small chart-note">Every open holding in your buckets by what it is, with the same rules as the rest of Portfolio. Gold and silver funds are under Commodities, bond and liquid funds under Debt, and US ETFs under ETF. Open a category to see its tickers and the buckets they're in. US holdings are at today's rate.</p></section>`;
  A.view.innerHTML = `${kit.hero('Yahoo buckets', `${A.plural(buckets.length, 'portfolio')} from Yahoo Finance`, '#/s/portfolio')}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="btn-row">${loadButtons}<a class="btn sm" href="${HOME}/~recon">${icon('check')}<span>Reconciliation</span></a><a class="btn sm primary" href="${HOME}/~fix">${icon('edit')}<span>Fix Yahoo</span></a><button class="btn sm" data-act="pf-yb-clear">${icon('trash')}<span>Remove all</span></button></div>
      <div class="stats five">
        ${kit.stat('As Yahoo shows', money(inr('shown')), 'Open lots at today\'s price, US at today\'s rate')}
        ${kit.stat('Corrected value', money(inr('value')), Math.abs(inr('value') - inr('shown')) > 1 ? `${money(inr('value') - inr('shown'))} from splits and bonuses` : 'No splits or bonuses missing')}
        ${kit.stat('Cost in Yahoo', money(inr('cost')), 'What the open lots cost')}
        ${kit.stat('Matching your brokers', `${recon.filter(x => x.status === 'ok' || x.status === 'closed').length} <small class="muted">of ${recon.length}</small>`, 'Tickers, across every bucket')}
        ${kit.stat('To check', String(problem.length), `<a href="${HOME}/~recon">See the reconciliation</a>`)}
      </div>
      <div class="pf-period-row">${Object.entries(STATUS).filter(([k]) => !['ok', 'closed'].includes(k)).map(([k, [l, c]]) => { const n = recon.filter(x => x.status === k).length; return n ? `<a class="yb-badge yb-${c}" href="${HOME}/~recon">${l} ${n}</a>` : ''; }).join('')}</div>
      ${tabbed('home', [
        ...folders.map(f => ({ id: `f:${f}`, label: f || 'Portfolios', count: all.filter(x => x.b.folder === f).length, html: folderPanel(f) })),
        { id: 'categories', label: 'By category', count: catUsed.length, html: catPanel },
        ...(brokerPanel ? [{ id: 'brokers', label: 'By broker', count: brokerList.length, html: brokerPanel }] : []),
      ])}
      <p class="muted small chart-note">Each bucket is one Yahoo portfolio, named by its file, in the order Yahoo would list them. Cost and As Yahoo shows use Yahoo's own quantities, so they line up with its screen; Corrected value applies the splits and bonuses Yahoo leaves out. Prices are your Portfolio's, or Yahoo's from the file for tickers you no longer hold. US buckets are in dollars; totals are in rupees, US at today's rate. An icon by a bucket's name says how it is reconciled: Σ for total shares only, a crossed eye for not at all.</p>
    </div></div>`;
  bind();
}

export async function bucketsAction(b, A, sources) {
  const act = b.dataset.act;
  const all = () => A.S.yahooBuckets;
  const save = async list => { for (const x of new Set(list)) await db.put('yahooBuckets', x); A.markDirty(); A.refresh(); };
  const fixesNow = () => proposeFixes(all(), reconcileBuckets(all(), sources()));
  const stamp = new Date().toLocaleDateString('en-CA');
  const fileOf = x => ({ path: `${x.folder ? `${x.folder}/` : ''}${x.name}.csv`, text: toYahooCsv(x) });
  switch (act) {
    case 'pf-yb-clear': {
      if (!(await A.confirmDlg('Remove all Yahoo buckets?', 'The portfolios you loaded from Yahoo are removed from this device, with any fixes you chose. Your broker data stays. You can load the CSVs again later.', 'Remove'))) return;
      await db.clear('yahooBuckets');
      A.S.yahooBuckets = [];
      A.markDirty();
      return A.refresh();
    }
    case 'pf-yb-ignore': case 'pf-yb-unignore': {
      // The choice is kept on the broker account, so it holds when buckets are reloaded.
      const names = (b.dataset.brokers ?? '').split('|');
      const sym = b.dataset.symbol;
      const accts = A.S.brokerAccounts.filter(a => (act === 'pf-yb-ignore' ? names.includes(a.name) : a.id === b.dataset.account));
      for (const a of accts) {
        const list = new Set(a.bucketIgnore ?? []);
        if (act === 'pf-yb-ignore') list.add(sym); else list.delete(sym);
        a.bucketIgnore = [...list];
        if (!a.bucketIgnore.length) delete a.bucketIgnore;
        a.updatedAt = Date.now();
        await db.put('brokerAccounts', a);
      }
      A.markDirty();
      return A.refresh();
    }
    case 'pf-yb-datetol': A.ls.set('ybDateTol', Number(b.dataset.days) || 0); return A.refresh();
    case 'pf-yb-mode': {
      const x = all().find(y => y.id === b.dataset.id);
      if (!x || !MODES[b.dataset.mode]) return;
      if (b.dataset.mode === 'full') delete x.mode; else x.mode = b.dataset.mode;
      return save([x]);
    }
    case 'pf-yb-auto': {
      // A fix can bring others to light, such as a buy once a split is in, so this
      // goes round until no automatic fix is left.
      const touched = [];
      let n = 0;
      for (let pass = 0; pass < 4; pass++) {
        const auto = fixesNow().filter(f => f.auto);
        if (!auto.length) break;
        for (const f of auto) { touched.push(...applyFix(all(), f)); n++; }
      }
      A.toast(`Applied ${n} automatic fix${n === 1 ? "" : "es"}`);
      return save(touched);
    }
    case 'pf-yb-apply': {
      const f = fixesNow().find(x => x.id === b.dataset.id);
      if (!f) return A.refresh();
      const sel = [...A.view.querySelectorAll('select.yb-pick')].find(s => s.dataset.fix === f.id);
      A.toast(`${f.symbol}: fix applied`);
      return save(applyFix(all(), f, sel?.value));
    }
    case 'pf-yb-undo': return save(undoFix(all(), b.dataset.id));
    case 'pf-yb-undo-all': {
      if (!(await A.confirmDlg('Undo all fixes?', 'Every row added or removed here is taken back, leaving the buckets as Yahoo exported them.', 'Undo all'))) return;
      const list = all().filter(x => x.added?.length || x.removed?.length);
      list.forEach(x => { x.added = []; x.removed = []; });
      return save(list);
    }
    case 'pf-yb-export-one': {
      const x = all().find(y => y.id === b.dataset.id);
      if (!x?.raw && !x?.created) return A.toast('Load the folder again to export this bucket');
      return A.downloadFile(new File([toYahooCsv(x)], `${x.name}.csv`, { type: 'text/csv' }));
    }
    case 'pf-yb-export': {
      const list = all().filter(x => (x.added?.length || x.removed?.length) && (x.raw || x.created));
      if (!list.length) return A.toast('No corrected buckets to export');
      if (list.length === 1) return A.downloadFile(new File([toYahooCsv(list[0])], `${list[0].name}.csv`, { type: 'text/csv' }));
      const root = `Yahoo corrected ${stamp}`;
      A.downloadFile(new File([zipFiles(list.map(fileOf), root)], `${root}.zip`, { type: 'application/zip' }));
      return A.toast(`Saved ${A.plural(list.length, 'corrected CSV')} as a zip, in their folders`);
    }
    default:
  }
}
