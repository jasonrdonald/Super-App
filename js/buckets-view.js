// Portfolio's Yahoo buckets: your Yahoo Finance portfolios, one CSV each, shown as
// buckets the way Yahoo lists them, each ticker checked against what your brokers
// hold. Yahoo never applies splits, bonuses, mergers or renames, so the screen says
// what Yahoo should show and which trades are missing from it.

import { icon } from './icons.js';
import * as db from './db.js';
import { CONFIG } from './config.js';
import { shortAmounts, shortMoney } from './format.js';
import { logImport } from './import-log.js';
import { parseYahooCsv, reconcileBuckets, bucketHoldings } from './yahoo.js';

const HOME = '#/s/portfolio/buckets';
const MASK = '••••••';
const EPS = 1e-6;

const STATUS = {
  ok: ['Matches', 'up'], closed: ['Closed', 'muted'], split: ['Apply split', 'warn'], diff: ['Qty differs', 'warn'],
  sold: ['Sold at broker', 'warn'], missing: ['Not in Yahoo', 'warn'], nobroker: ['Not at brokers', 'muted'], moved: ['Renamed', 'warn'],
};

export function bucketsView(r, kit) {
  const { A } = kit;
  const isPrivate = () => A.ls.get('pfPrivate', false);
  const fmt = cur => new Intl.NumberFormat(cur === 'USD' ? 'en-US' : CONFIG.locale, { style: 'currency', currency: cur, maximumFractionDigits: cur === 'USD' ? 2 : 0 });
  const money = (v, cur = 'INR') => (v == null ? '–' : isPrivate() ? MASK : cur === 'INR' && shortAmounts() ? shortMoney(v) : fmt(cur).format(v));
  const price = (v, cur = 'INR') => (v == null ? '–' : isPrivate() ? MASK : fmt(cur).format(v).replace(/\.00$/, ''));
  const qty = v => (Math.abs(v) < EPS ? '0' : Number(v.toFixed(Math.abs(v) < 10 && v % 1 ? 4 : 3)).toLocaleString(CONFIG.locale));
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

  const loadButtons = `<label class="btn sm primary">${icon('upload')}<span>Load folder</span><input id="yb-folder" type="file" webkitdirectory multiple hidden></label>
    <label class="btn sm">${icon('file')}<span>Load CSVs</span><input id="yb-files" type="file" multiple accept=".csv,text/csv" hidden></label>`;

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
      case 'ok': return `Matches the ${qty(rec.held)} held at ${at}.`;
      case 'closed': return 'Sold, and the sale is in Yahoo too.';
      case 'split': return `${rec.actions.map(a => `${a.type === 'bonus' ? 'Bonus' : 'Split'} on ${day(a.date)}, ${ratioText(a)}`).join('; ')}. Yahoo shows ${qty(rec.yahooQty)}; it should show ${qty(rec.held)}.`;
      case 'diff': return `Your brokers hold ${qty(rec.held)}; Yahoo shows ${qty(rec.yahooQty)}${Math.abs(rec.yahooAdj - rec.yahooQty) > EPS ? ` (${qty(rec.yahooAdj)} after splits)` : ''}, so ${qty(Math.abs(rec.delta))} ${rec.delta > 0 ? 'more' : 'fewer'} at your brokers.`;
      case 'sold': return rec.yahooQty < 0 ? `Yahoo has the sale of ${qty(-rec.yahooQty)} but not the buys before it.` : `Sold at ${rec.brokers.join(', ')}; Yahoo still shows ${qty(rec.yahooQty)}.`;
      case 'missing': return `${qty(rec.held)} held at ${at}, in no Yahoo portfolio.`;
      case 'nobroker': return `Yahoo shows ${qty(rec.yahooQty)}, but no broker file you loaded has it${brokerHint(rec)}.`;
      case 'moved': return `${rec.move.type === 'rename' ? 'Renamed' : 'Merged'} into ${rec.move.to} on ${day(rec.move.date)}${rec.move.num ? ` at ${rec.move.num}:${rec.move.den}` : ''}. Yahoo still lists ${qty(rec.yahooQty)} under the old ticker.`;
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
      cap(L.buys.missing, l => `<li><b>Add to Yahoo:</b> ${qty(l.qty)} ${how(l) ? `got${how(l)}` : `bought at ${price(l.price, cur)}`} on ${day(l.date)}${brokers(l) ? `, ${A.esc(brokers(l))}` : ''}</li>`),
      cap(L.sells.missing, l => `<li><b>Record the sale:</b> ${qty(l.qty)} ${l.items[0]?.how === 'out' ? 'moved out' : `sold at ${price(l.price, cur)}`} on ${day(l.date)}${brokers(l) ? `, ${A.esc(brokers(l))}` : ''}</li>`),
      cap(L.buys.extra, l => `<li><b>${l.items.some(x => /\byes\b/i.test(x.comment)) ? 'Bought at Yes Securities, no transfer of it at your brokers:' : 'Not at your brokers:'}</b> Yahoo lot of ${qty(l.qty)} at ${price(l.price, cur)} on ${day(l.date)} in ${A.esc([...new Set(l.items.map(x => x.bucketName))].join(', '))}${l.items[0]?.comment ? ` (“${A.esc(l.items[0].comment)}”)` : ''}</li>`),
      cap(L.sells.extra, l => `<li><b>No broker sale:</b> Yahoo sale of ${qty(l.qty)} on ${day(l.date)} in ${A.esc([...new Set(l.items.map(x => x.bucketName))].join(', '))}</li>`),
    ].join('');
    const trips = L.roundTrips?.length ? `<li class="muted">${A.plural(L.roundTrips.length, 'round trip')} bought and sold within three months, not in Yahoo, left out as they don't change what you hold.</li>` : '';
    const moved = (L.moved ?? []).map(([tr, from]) => `<li class="muted">Moved from Yes Securities: ${qty(tr.qty)} entered as a broker transfer on ${day(tr.date)} at ${A.esc(brokers(tr))}, matching Yahoo's ${from.map(l => `${qty(l.qty)} on ${day(l.date)}`).join(' and ')}.</li>`).join('');
    return items || trips || moved ? `<ul class="yb-lots">${items}${moved}${trips}</ul>` : '';
  }

  function bind() {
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
        const rows = parseYahooCsv(await file.text());
        const rec = { id: `${folder}/${name}`, folder, name, rows, loadedAt: Date.now() };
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
  const issuesIn = b => holdingsOf.get(b.id).filter(h => h.rec && !['ok', 'closed'].includes(h.rec.status) && Math.abs(h.qty) > EPS);
  const curOfBucket = b => (holdingsOf.get(b.id).length && holdingsOf.get(b.id).every(h => h.rec?.market === 'US') ? 'USD' : 'INR');
  const totals = b => {
    const cur = curOfBucket(b);
    const open = holdingsOf.get(b.id).filter(h => h.qty > EPS);
    const sum = k => open.reduce((n, h) => n + (h[k] ?? 0), 0);
    const priced = open.filter(h => h.value != null);
    const cost = priced.reduce((n, h) => n + h.cost, 0);
    return { cur, count: open.length, cost: sum('cost'), shown: sum('shown'), value: sum('value'), gain: priced.length ? sum('value') - cost : null, gainPct: cost > 0 ? (sum('value') - cost) / cost * 100 : null };
  };

  /* ---------- one bucket ---------- */
  const bucket = tab && tab !== '~recon' ? buckets.find(b => b.id === tab) : null;
  if (bucket) {
    const t = totals(bucket);
    const list = holdingsOf.get(bucket.id);
    const open = list.filter(h => Math.abs(h.qty) > EPS);
    const closed = list.filter(h => Math.abs(h.qty) <= EPS);
    const issues = issuesIn(bucket);
    const watch = bucket.rows.filter(x => x.side === 'watch').length;
    const row = h => {
      const cur = curOf(h.rec);
      const adjusted = Math.abs(h.adj - h.qty) > EPS;
      return `<tr><th scope="row"><span class="yb-sym">${A.esc(h.symbol)}</span>${h.rec?.name ? `<span class="muted small yb-name">${A.esc(h.rec.name)}</span>` : ''}</th>
        <td class="num">${qty(h.qty)}</td><td class="num">${price(h.avg, cur)}</td><td class="num">${money(h.cost, cur)}</td><td class="num">${price(h.price, cur)}</td>
        <td class="num">${money(h.shown, cur)}</td><td class="num">${adjusted ? `<b>${qty(h.adj)}</b>` : '<span class="muted">same</span>'}</td><td class="num">${money(h.value, cur)}</td>
        <td class="num ${tone(h.gain)}">${h.gain == null ? '–' : money(h.gain, cur)}</td><td>${badge(h.rec)}</td></tr>`;
    };
    A.view.innerHTML = `${kit.hero(bucket.name, [bucket.folder, A.plural(t.count, 'holding')].filter(Boolean).join(' · '), HOME)}
      <div class="scroll"><div class="pay-page pf-page">
        <div class="stats five">
          ${kit.stat('Cost', money(t.cost, t.cur), 'What Yahoo has as paid, less sales')}
          ${kit.stat('As Yahoo shows', money(t.shown, t.cur), 'Its quantities at today\'s price')}
          ${kit.stat('Corrected value', money(t.value, t.cur), Math.abs(t.value - t.shown) > 0.5 ? `${money(t.value - t.shown, t.cur)} from splits and bonuses Yahoo hasn't applied` : 'No splits or bonuses missing')}
          ${kit.stat('Gain', money(t.gain, t.cur), pct(t.gainPct), tone(t.gain))}
          ${kit.stat('To check', String(issues.length), issues.length ? 'Tickers that don\'t match your brokers' : 'Everything matches')}
        </div>
        <section class="panel"><h2>Holdings</h2>
          <div class="holdings-wrap"><table class="holdings pf-summary yb-table">
            <thead><tr><th>Ticker</th><th class="num">Qty in Yahoo</th><th class="num">Avg cost</th><th class="num">Cost</th><th class="num">Price</th><th class="num">As Yahoo shows</th><th class="num">Should show</th><th class="num">Value</th><th class="num">Gain</th><th>Brokers</th></tr></thead>
            <tbody>${open.map(row).join('')}</tbody>
          </table></div>
          <p class="muted small chart-note">Qty, cost and As Yahoo shows are this bucket's own lots, as Yahoo has them. Should show applies the splits and bonuses since each lot, and Value uses that. The Brokers column checks each ticker across all your buckets against all your brokers; hover it for why.${watch ? ` ${A.plural(watch, 'watch-only row')} with no trade date ${watch === 1 ? 'is' : 'are'} left out.` : ''}</p>
        </section>
        ${issues.length ? `<section class="panel"><h2>To fix in Yahoo</h2><ul class="yb-issues">${issues.map(h => `<li><div><b>${A.esc(h.symbol)}</b> ${badge(h.rec)} ${A.esc(describe(h.rec))}</div>${lotLines(h.rec)}</li>`).join('')}</ul></section>` : ''}
        ${closed.length ? `<section class="panel"><details class="pf-details"><summary>Closed in this bucket · ${closed.length}</summary><p class="muted small">${closed.map(h => A.esc(h.symbol)).join(', ')}</p></details></section>` : ''}
      </div></div>`;
    return bind();
  }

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
      return `<tr><th scope="row"><span class="yb-sym">${A.esc(rec.symbol)}</span>${rec.name ? `<span class="muted small yb-name">${A.esc(rec.name)}</span>` : ''}${rec.yahooSymbols.length && rec.yahooSymbols[0] !== rec.symbol ? `<span class="muted small yb-name">Yahoo: ${A.esc(rec.yahooSymbols.join(', '))}</span>` : ''}</th>
        <td class="num">${qty(rec.yahooQty)}</td><td class="num">${qty(rec.held)}</td><td class="num ${tone(rec.delta)}">${rec.status === 'missing' || rec.status === 'nobroker' ? '' : qty(rec.delta)}</td>
        <td class="num">${rec.price != null && Math.abs(rec.delta) > EPS && !['nobroker', 'moved'].includes(rec.status) ? money(Math.abs(rec.delta) * rec.price, cur) : ''}</td>
        <td>${A.esc(rec.buckets.join(', ')) || '<span class="muted">none</span>'}</td>
        <td>${A.esc(describe(rec))}${lotLines(rec)}</td></tr>`;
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
        <p class="muted small chart-note">Quantities are compared across all your buckets and all your brokers together. Broker quantities are today's, after splits, bonuses, mergers and demergers; Yahoo's are as typed, and a bonus or split row you added near its date counts as applied. Intraday trades and coins moved between your own wallets are left out. Lots pair on the same quantity within three days, or six weeks when the date was typed differently.</p>
      </div></div>`;
    return bind();
  }

  /* ---------- all buckets ---------- */
  const all = buckets.map(b => ({ b, t: totals(b), issues: issuesIn(b).length }));
  const inr = k => all.reduce((n, x) => n + (toInr(x.t[k], x.t.cur) ?? 0), 0);
  const problem = recon.filter(x => !['ok', 'closed'].includes(x.status));
  const folders = [...new Set(buckets.map(b => b.folder))];
  A.view.innerHTML = `${kit.hero('Yahoo buckets', `${A.plural(buckets.length, 'portfolio')} from Yahoo Finance`, '#/s/portfolio')}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="btn-row">${loadButtons}<a class="btn sm" href="${HOME}/~recon">${icon('check')}<span>Reconciliation</span></a><button class="btn sm" data-act="pf-yb-clear">${icon('trash')}<span>Remove all</span></button></div>
      <div class="stats five">
        ${kit.stat('As Yahoo shows', money(inr('shown')), 'Open lots at today\'s price, US at today\'s rate')}
        ${kit.stat('Corrected value', money(inr('value')), Math.abs(inr('value') - inr('shown')) > 1 ? `${money(inr('value') - inr('shown'))} from splits and bonuses` : 'No splits or bonuses missing')}
        ${kit.stat('Cost in Yahoo', money(inr('cost')), 'What the open lots cost')}
        ${kit.stat('Matching your brokers', `${recon.filter(x => x.status === 'ok' || x.status === 'closed').length} <small class="muted">of ${recon.length}</small>`, 'Tickers, across every bucket')}
        ${kit.stat('To check', String(problem.length), `<a href="${HOME}/~recon">See the reconciliation</a>`)}
      </div>
      <div class="pf-period-row">${Object.entries(STATUS).filter(([k]) => !['ok', 'closed'].includes(k)).map(([k, [l, c]]) => { const n = recon.filter(x => x.status === k).length; return n ? `<a class="yb-badge yb-${c}" href="${HOME}/~recon">${l} ${n}</a>` : ''; }).join('')}</div>
      ${folders.map(f => `<section class="panel"><h2>${A.esc(f || 'Portfolios')}</h2>
        <div class="holdings-wrap"><table class="holdings pf-summary yb-buckets">
          <thead><tr><th>Portfolio</th><th class="num">Holdings</th><th class="num">Cost</th><th class="num">As Yahoo shows</th><th class="num">Corrected value</th><th class="num">Gain</th><th class="num">Gain %</th><th class="num">To check</th></tr></thead>
          <tbody>${all.filter(x => x.b.folder === f).map(({ b, t, issues }) => `<tr><th scope="row"><a href="${bucketPath(b)}">${A.esc(b.name)}</a></th><td class="num">${t.count}</td><td class="num">${money(t.cost, t.cur)}</td><td class="num">${money(t.shown, t.cur)}</td>
            <td class="num">${money(t.value, t.cur)}</td><td class="num ${tone(t.gain)}">${money(t.gain, t.cur)}</td><td class="num ${tone(t.gainPct)}">${pct(t.gainPct)}</td><td class="num">${issues ? `<span class="yb-badge yb-warn">${issues}</span>` : `<span class="up">${icon('check')}</span>`}</td></tr>`).join('')}</tbody>
        </table></div></section>`).join('')}
      <p class="muted small chart-note">Each bucket is one Yahoo portfolio, named by its file, in the order Yahoo would list them. Cost and As Yahoo shows use Yahoo's own quantities, so they line up with its screen; Corrected value applies the splits and bonuses Yahoo leaves out. Prices are your Portfolio's, or Yahoo's from the file for tickers you no longer hold. US buckets are in dollars.</p>
    </div></div>`;
  bind();
}

export async function bucketsAction(b, A) {
  if (b.dataset.act !== 'pf-yb-clear') return;
  if (!(await A.confirmDlg('Remove all Yahoo buckets?', 'The portfolios you loaded from Yahoo are removed from this device. Your broker data stays. You can load the CSVs again later.', 'Remove'))) return;
  await db.clear('yahooBuckets');
  A.S.yahooBuckets = [];
  A.markDirty();
  A.refresh();
}
