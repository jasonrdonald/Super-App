// The Bank accounts section: savings accounts built from the statements you load,
// their balances, and the interest each pays, with the rate it works out to on the
// average balance. Balances count in Net worth as cash. Amounts follow Portfolio's
// privacy switch and the app's Short amounts setting.

import { icon } from './icons.js';
import * as db from './db.js';
import { CONFIG } from './config.js';
import { shortAmounts, shortMoney } from './format.js';
import { pdfLines } from './pdf-text.js';
import { logImport } from './import-log.js';
import { readWorkbook, readLegacyWorkbook } from './xlsx.js';
import { parseBankStatement, accountSummary, fyOf } from './bank.js';

const HOME = '#/s/banks';
const MASK = '••••••';
let A;

export function initBanks(helpers) { A = helpers; }

const isPrivate = () => A.ls.get('pfPrivate', false);
const full = new Intl.NumberFormat(CONFIG.locale, { style: 'currency', currency: CONFIG.currency, maximumFractionDigits: 0 });
const money = v => (v == null ? '–' : isPrivate() ? MASK : shortAmounts() ? shortMoney(v) : full.format(v));
const day = s => A.fmt(new Date(`${s}T00:00:00`), { dateStyle: 'medium' });
const short = s => A.fmt(new Date(`${s}T00:00:00`), { day: 'numeric', month: 'short' });
const fyName = y => `${y}-${String(y + 1).slice(2)}`;
const rate = v => (v == null ? '–' : `${v.toFixed(2)}%`);
const accountPath = id => `${HOME}/a/${id}`;
const todayIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

const accounts = () => [...A.S.bankAccounts].sort((a, b) => a.createdAt - b.createdAt);
const accountById = id => A.S.bankAccounts.find(a => a.id === id);
const statementsOf = id => A.S.bankStatements.filter(s => s.accountId === id);
const label = a => [a.bank, a.accountTail && `…${a.accountTail}`].filter(Boolean).join(' ');

// Each account with its summary, leaving out any with no statement left.
const summaries = () => accounts().map(a => ({ a, st: statementsOf(a.id) })).filter(x => x.st.length).map(x => ({ ...x, s: accountSummary(x.st) }));

export const banksNav = () => [
  { id: 'home', name: 'Overview', icon: 'pie', href: HOME },
  { id: 'interest', name: 'Interest income', icon: 'chart', href: `${HOME}/interest` },
  ...accounts().map(a => ({ id: a.id, name: a.name, icon: 'bank', href: accountPath(a.id) })),
  { id: 'imports', name: 'Data imports', icon: 'clock', href: '#/s/portfolio/imports', foot: true },
];

export const banksRouteValid = r => r.page !== 'account' || !!accountById(r.id);

export function banksTileText() {
  const list = summaries();
  return list.length ? `${money(list.reduce((n, x) => n + (x.s.balance?.amount ?? 0), 0))} in banks` : '';
}

// Each account for Net worth: its latest balance, the day it's from, and its rate.
export function bankParts() {
  return summaries().map(({ a, s }) => ({ id: a.id, name: a.name, value: s.balance?.amount ?? 0, date: s.balance?.date, href: accountPath(a.id), rate: s.rate, kind: 'cash' }));
}

function hero(title, sub, up, extra = '') {
  const eye = isPrivate();
  return `<header class="topbar hero">
    ${A.upButton(up)}
    <span class="hero-icon">${icon('bank')}</span>
    <div class="titles"><h1>${A.esc(title)}</h1><p>${A.esc(sub)}</p></div>
    <button class="icon-btn" data-act="bank-privacy" aria-pressed="${eye}" aria-label="${eye ? 'Show amounts' : 'Hide amounts'}" title="${eye ? 'Show amounts' : 'Hide amounts'}">${icon(eye ? 'eyeOff' : 'eye')}</button>
    ${extra}${A.menuButton}
  </header>`;
}

const stat = (lbl, value, note = '') => `<div class="stat"><span class="stat-label">${lbl}</span><span class="stat-value">${value}</span><span class="stat-note">${note}</span></div>`;
const loadButton = (text = 'Load statements') => `<label class="btn sm primary">${icon('upload')}<span>${text}</span><input id="bank-files" type="file" multiple accept=".pdf,.xls,.xlsx,application/pdf" hidden></label>`;
const METHOD = 'The rate is the interest over the average end-of-day balance of the days it was paid for, made yearly. Banks work interest out on each day\'s balance, so it comes close to the rate the bank pays; where the rate steps up with the balance, it\'s the blend across the steps.';

// Interest earned in the current financial year, over every account.
const thisFy = list => {
  const fy = fyOf(todayIso());
  return list.reduce((n, x) => n + x.s.periods.filter(p => fyOf(p.date) === fy).reduce((m, p) => m + p.amount, 0), 0);
};

function homeView() {
  const list = summaries();
  if (!list.length) {
    A.view.innerHTML = `${hero('Bank accounts', 'Savings balances and interest', '#/')}
      <div class="scroll"><div class="empty">${icon('bank')}<p>Load your savings account statements: HDFC's Excel statement (.xls) or a PDF statement such as IDFC FIRST's. You see each account's balance, the interest it pays and the rate that works out to, and the balances count as cash in Net worth.</p>
      <div class="pf-start"><div class="btn-row">${loadButton()}</div></div>
      <p class="muted small">Only the account number's last four digits, the daily balances and the interest credits are kept, never the narrations, your name, customer ID or branch.</p></div></div>`;
    return bindFiles();
  }
  const cash = list.reduce((n, x) => n + (x.s.balance?.amount ?? 0), 0);
  const all = list.flatMap(x => x.s.periods.filter(p => p.average != null));
  const dayCount = all.reduce((n, p) => n + p.counted, 0);
  const avg = dayCount ? all.reduce((n, p) => n + p.average * p.counted, 0) / dayCount : null;
  const blended = avg ? all.reduce((n, p) => n + p.amount, 0) / avg / dayCount * 365 * 100 : null;
  const latest = list.map(x => x.s.balance?.date).filter(Boolean).sort();
  A.view.innerHTML = `${hero('Bank accounts', A.plural(list.length, 'account'), '#/')}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="btn-row">${loadButton()}<a class="btn sm" href="${HOME}/interest">${icon('chart')}<span>Interest income</span></a></div>
      <div class="stats five">
        ${stat('Cash in banks', money(cash), latest.length ? `Latest statements, ${latest[0] === latest.at(-1) ? day(latest[0]) : `${short(latest[0])} to ${day(latest.at(-1))}`}` : '')}
        ${stat(`Interest in ${fyName(fyOf(todayIso()))}`, money(thisFy(list)), 'Credited so far this financial year')}
        ${stat('Interest loaded', money(list.reduce((n, x) => n + x.s.interest, 0)), A.plural(list.reduce((n, x) => n + x.s.periods.length, 0), 'credit'))}
        ${stat('Rate earned', rate(blended), avg ? `On an average ${money(avg)} across accounts` : '')}
      </div>
      <div class="rows pf-accounts">${list.map(({ a, s }) => `<a class="sub pf-account" href="${accountPath(a.id)}">
        <span class="sub-main"><span class="sub-text"><span class="card-title">${A.esc(a.name)}</span>
        <span class="card-meta">${[label(a), a.type, s.balance && `as of ${day(s.balance.date)}`].filter(Boolean).join(' · ')}</span></span></span>
        <span class="pay-side"><span class="pay-amount">${money(s.balance?.amount)}</span><span class="pf-delta">${s.rate != null ? `${rate(s.rate)} earned` : 'No interest yet'}</span></span>
      </a>`).join('')}</div>
      <p class="muted small chart-note">Balances are each account's closing balance on its latest statement, and count as cash in Net worth. ${METHOD}</p>
    </div></div>`;
  bindFiles();
}

// Interest by financial year and account, then every credit.
function interestView() {
  const list = summaries();
  if (!list.length) return homeView();
  const fys = [...new Set(list.flatMap(x => x.s.years.map(y => y.fy)))].sort((a, b) => b - a);
  const credits = list.flatMap(({ a, s }) => s.periods.map(p => ({ a, p }))).sort((x, y) => y.p.date.localeCompare(x.p.date) || x.a.name.localeCompare(y.a.name));
  const yearRows = fys.map(fy => {
    const rows = list.map(({ a, s }) => ({ a, y: s.years.find(y => y.fy === fy) })).filter(x => x.y);
    const interest = rows.reduce((n, x) => n + x.y.interest, 0);
    const dayCount = rows.reduce((n, x) => n + x.y.dayCount, 0);
    const avg = dayCount ? rows.reduce((n, x) => n + (x.y.average ?? 0) * x.y.dayCount, 0) / dayCount : null;
    const r = avg ? interest / avg / dayCount * 365 * 100 : null;
    return `<tr class="nw-group"><th scope="row">${fyName(fy)}${fy === fyOf(todayIso()) ? ' <span class="muted small">so far</span>' : ''}</th><td class="num">${rows.reduce((n, x) => n + x.y.credits, 0)}</td><td class="num">${money(avg)}</td><td class="num">${money(interest)}</td><td class="num">${rate(r)}</td></tr>
      ${rows.length > 1 ? rows.map(({ a, y }) => `<tr class="nw-sub"><th scope="row"><a href="${accountPath(a.id)}">${A.esc(a.name)}</a></th><td class="num">${y.credits}</td><td class="num">${money(y.average)}</td><td class="num">${money(y.interest)}</td><td class="num">${rate(y.rate)}</td></tr>`).join('') : ''}`;
  }).join('');
  const byAccount = list.map(({ a, s }) => `<tr><th scope="row"><a href="${accountPath(a.id)}">${A.esc(a.name)}</a></th><td>${A.esc(label(a))}</td><td class="num">${s.periods.length}</td><td class="num">${money(s.average)}</td><td class="num">${money(s.interest)}</td><td class="num">${rate(s.rate)}</td><td class="num">${rate(s.latestRate)}</td></tr>`).join('');
  const total = list.reduce((n, x) => n + x.s.interest, 0);
  A.view.innerHTML = `${hero('Interest income', 'Savings interest and the rate it works out to', HOME)}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="stats five">
        ${stat('Interest loaded', money(total), `${A.plural(credits.length, 'credit')} from ${A.plural(list.length, 'account')}`)}
        ${stat(`Interest in ${fyName(fyOf(todayIso()))}`, money(thisFy(list)), 'Taxable as income from other sources')}
        ${stat('Best rate', rate(Math.max(...list.map(x => x.s.rate ?? -Infinity)) > -Infinity ? Math.max(...list.map(x => x.s.rate ?? -Infinity)) : null), A.esc(list.filter(x => x.s.rate != null).sort((p, q) => q.s.rate - p.s.rate)[0]?.a.name ?? ''))}
        ${stat('Lowest rate', rate(list.filter(x => x.s.rate != null).sort((p, q) => p.s.rate - q.s.rate)[0]?.s.rate ?? null), A.esc(list.filter(x => x.s.rate != null).sort((p, q) => p.s.rate - q.s.rate)[0]?.a.name ?? ''))}
      </div>
      <section class="panel"><h2>By financial year</h2>
        <div class="holdings-wrap"><table class="holdings pf-summary nw-sheet">
          <thead><tr><th>Year</th><th class="num">Credits</th><th class="num">Average balance</th><th class="num">Interest</th><th class="num">Rate earned</th></tr></thead>
          <tbody>${yearRows}</tbody>
        </table></div>
        <p class="muted small chart-note">Financial years, April to March, by the day the interest was credited. Savings interest counts as income from other sources; under the old regime, section 80TTA lets up to ₹10,000 of it a year go untaxed.</p>
      </section>
      <section class="panel"><h2>By account</h2>
        <div class="holdings-wrap"><table class="holdings pf-summary">
          <thead><tr><th>Account</th><th>Bank</th><th class="num">Credits</th><th class="num">Average balance</th><th class="num">Interest</th><th class="num">Rate earned</th><th class="num">Latest rate</th></tr></thead>
          <tbody>${byAccount}</tbody>
        </table></div>
      </section>
      <section class="panel"><h2>Every interest credit</h2>
        ${creditTable(credits, true)}
        <p class="muted small chart-note">${METHOD}</p>
      </section>
    </div></div>`;
}

function creditTable(credits, withAccount) {
  return `<div class="holdings-wrap"><table class="holdings lots">
    <thead><tr><th>Credited</th>${withAccount ? '<th>Account</th>' : ''}<th>For</th><th class="num">Days</th><th class="num">Average balance</th><th class="num">Interest</th><th class="num">Rate</th></tr></thead>
    <tbody>${credits.map(({ a, p }) => `<tr><td>${day(p.date)}</td>${withAccount ? `<td><a href="${accountPath(a.id)}">${A.esc(a.name)}</a></td>` : ''}<td>${short(p.start)} to ${day(p.till)}${p.partial ? ' <span class="muted small" title="The statements start partway through these days, so the average covers only the days they show.">part shown</span>' : ''}</td><td class="num">${p.days}</td><td class="num">${money(p.average)}</td><td class="num">${money(p.amount)}</td><td class="num">${rate(p.rate)}</td></tr>`).join('')}</tbody>
  </table></div>`;
}

// End-of-day balance as a line, with a dot on each interest credit.
function balanceChart(s) {
  const t = s.timeline;
  const dates = t.dates;
  if (dates.length < 2) return '';
  const W = 640, H = 170, top = 10, bottom = 4;
  const t0 = Date.parse(dates[0]), t1 = Date.parse(dates.at(-1)) || t0 + 1;
  const max = Math.max(...dates.map(d => t.days.get(d))) || 1;
  const x = d => (Date.parse(d) - t0) / (t1 - t0 || 1) * W;
  const y = v => H - bottom - v / max * (H - top - bottom);
  // A step line: each balance holds until the next day with one.
  let path = '';
  dates.forEach((d, i) => { path += `${i ? `H${x(d).toFixed(1)}V` : `M${x(d).toFixed(1)},`}${y(t.days.get(d)).toFixed(1)}`; });
  const dots = s.periods.map(p => `<circle class="bank-dot" cx="${x(p.date).toFixed(1)}" cy="${y(t.days.get(p.date) ?? 0).toFixed(1)}" r="3.5" vector-effect="non-scaling-stroke"><title>${A.esc(`${day(p.date)}: ${money(p.amount)} interest, ${rate(p.rate)}`)}</title></circle>`).join('');
  return `<div class="loan-legend"><span><i class="sw bank-line"></i>Balance at the end of each day</span><span><i class="sw bank-dot-key"></i>Interest credited</span></div>
    <svg class="bank-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="The account's balance over the statements, with each interest credit marked. The tables below have every figure.">
      <path class="bank-path" d="${path}" vector-effect="non-scaling-stroke"></path>${dots}
    </svg>
    <div class="loan-progress-key"><span>${day(dates[0])}</span><span>Highest ${money(max)}</span><span>${day(dates.at(-1))}</span></div>`;
}

function accountView(r) {
  const a = accountById(r.id);
  const st = statementsOf(a.id).sort((p, q) => q.from.localeCompare(p.from));
  if (!st.length) {
    A.view.innerHTML = `${hero(a.name, label(a), HOME, `<button class="icon-btn" data-act="bank-menu" data-id="${a.id}" aria-label="Account options">${icon('more')}</button>`)}
      <div class="scroll"><div class="empty">${icon('bank')}<p>No statements left for this account.</p><div class="btn-row">${loadButton()}</div></div></div>`;
    return bindFiles();
  }
  const s = accountSummary(st);
  const fy = fyOf(todayIso());
  const credits = [...s.periods].reverse().map(p => ({ a, p }));
  A.view.innerHTML = `${hero(a.name, [label(a), a.type].filter(Boolean).join(' · '), HOME, `<button class="icon-btn" data-act="bank-menu" data-id="${a.id}" aria-label="Account options">${icon('more')}</button>`)}
    <div class="scroll"><div class="pay-page pf-page">
      <div class="btn-row">${loadButton('Load more statements')}</div>
      <div class="stats five">
        ${stat('Balance', money(s.balance?.amount), s.balance ? `As of ${day(s.balance.date)}` : '')}
        ${stat(`Interest in ${fyName(fy)}`, money(s.years.find(y => y.fy === fy)?.interest ?? 0), 'Credited so far this financial year')}
        ${stat('Interest loaded', money(s.interest), `${A.plural(s.periods.length, 'credit')}, ${day(s.timeline.from)} to ${day(s.timeline.to)}`)}
        ${stat('Rate earned', rate(s.rate), s.average ? `On an average ${money(s.average)}` : 'No interest credits yet')}
        ${stat('Latest rate', rate(s.latestRate), s.periods.length ? `For ${short(s.periods.at(-1).start)} to ${day(s.periods.at(-1).till)}` : '')}
      </div>
      <section class="panel"><h2>Balance and interest</h2>${balanceChart(s)}</section>
      ${s.years.length ? `<section class="panel"><h2>By financial year</h2>
        <div class="holdings-wrap"><table class="holdings pf-summary">
          <thead><tr><th>Year</th><th class="num">Credits</th><th class="num">Average balance</th><th class="num">Interest</th><th class="num">Rate earned</th></tr></thead>
          <tbody>${[...s.years].reverse().map(y => `<tr><th scope="row">${fyName(y.fy)}</th><td class="num">${y.credits}</td><td class="num">${money(y.average)}</td><td class="num">${money(y.interest)}</td><td class="num">${rate(y.rate)}</td></tr>`).join('')}</tbody>
        </table></div></section>` : ''}
      <section class="panel"><h2>Interest credits</h2>
        ${s.periods.length ? creditTable(credits, false) : '<p class="muted">No interest credits in these statements.</p>'}
        <p class="muted small chart-note">${METHOD}</p>
      </section>
      <section class="panel"><h2>Statements</h2>
        <div class="holdings-wrap"><table class="holdings lots">
          <thead><tr><th>Period</th><th class="num">Opening</th><th class="num">Money in</th><th class="num">Money out</th><th class="num">Closing</th><th>Adds up</th><th></th></tr></thead>
          <tbody>${st.map(x => `<tr><td>${day(x.from)} to ${day(x.to)}</td><td class="num">${money(x.opening)}</td><td class="num">${money(x.credits)}</td><td class="num">${money(x.debits)}</td><td class="num">${money(x.closing)}</td>
            <td>${x.matches ? `<span class="up">${icon('check')} Yes</span>` : '<span class="down">No</span>'}</td><td><button class="btn sm" data-act="bank-statement-del" data-id="${A.esc(x.id)}" aria-label="Remove the statement for ${day(x.from)} to ${day(x.to)}">${icon('trash')}</button></td></tr>`).join('')}</tbody>
        </table></div>
        <p class="muted small chart-note">Adds up means the opening balance, plus money in, less money out, comes to the closing balance. Only daily balances and interest credits are kept from each statement.</p>
      </section>
    </div></div>`;
  bindFiles();
}

// A statement goes to the account with the same bank and last four digits, or a new one.
async function saveStatement(p) {
  const now = Date.now();
  let acct = A.S.bankAccounts.find(a => a.bank === p.bank && a.accountTail === p.accountTail);
  if (!acct) {
    acct = { id: A.uid(), name: `${p.bank.replace(/ Bank$/, '')} ${p.type === 'Current' ? 'current' : 'savings'}${p.accountTail ? ` ${p.accountTail}` : ''}`, bank: p.bank, accountTail: p.accountTail, type: p.type, createdAt: now, updatedAt: now };
    A.S.bankAccounts = [...A.S.bankAccounts, acct];
    await db.put('bankAccounts', acct);
  }
  const rec = { id: `${acct.id}:${p.from}:${p.to}`, accountId: acct.id, from: p.from, to: p.to, opening: p.opening, closing: p.closing, credits: p.credits, debits: p.debits, matches: p.matches, days: p.days, interest: p.interest, loadedAt: now };
  A.S.bankStatements = [...A.S.bankStatements.filter(s => s.id !== rec.id), rec];
  await db.put('bankStatements', rec);
  return { acct, rec };
}

// PDFs with a password can't be read in the browser without it.
const encrypted = bytes => {
  const head = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 4096)));
  return /\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096))));
};

async function loadFiles(files) {
  const saved = [];
  const problems = [];
  for (const file of files) {
    try {
      let p;
      if (/\.xlsx?$/i.test(file.name)) {
        const sheets = /\.xlsx$/i.test(file.name) ? await readWorkbook(file) : readLegacyWorkbook(await file.arrayBuffer());
        p = parseBankStatement({ sheets });
      } else {
        const buf = await file.arrayBuffer();
        if (encrypted(new Uint8Array(buf))) throw new Error('it\'s password protected. Open it, save or print a copy without the password, and load that, or download the statement as Excel');
        const lines = await pdfLines(buf);
        if (!lines.length) throw new Error('it has no text to read, so it may be a scan');
        p = parseBankStatement({ lines });
      }
      saved.push(await saveStatement(p));
    } catch (e) {
      problems.push(`${file.name}: ${e.message}`);
    }
  }
  A.markDirty();
  const accts = [...new Set(saved.map(x => x.acct))];
  if (accts.length === 1 && A.S.route?.page !== 'account') A.go(accountPath(accts[0].id));
  else A.refresh();
  const credits = saved.reduce((n, x) => n + x.rec.interest.length, 0);
  const unmatched = saved.filter(x => !x.rec.matches).length;
  if (saved.length) {
    logImport({ category: 'banks', source: accts.map(a => a.name).join(', '), what: A.plural(saved.length, 'bank statement'), points: saved.reduce((n, x) => n + x.rec.days.length, 0) + credits, detail: `${saved.map(x => `${x.acct.name}, ${x.rec.from} to ${x.rec.to}`).join('; ')}. ${A.plural(credits, 'interest credit')}, ${unmatched ? `${unmatched} not adding up to the closing balance` : 'balances adding up'}.`, dataTo: saved.map(x => x.rec.to).sort().at(-1) });
  }
  A.toast([saved.length && `Loaded ${A.plural(saved.length, 'statement')} with ${A.plural(credits, 'interest credit')}${unmatched ? `, ${unmatched} not adding up` : ''}`, problems.length && `Couldn't use ${problems.join('; ')}`].filter(Boolean).join('. '));
}

function bindFiles() {
  A.view.querySelector('#bank-files')?.addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) loadFiles(files);
  });
}

export function banksView(r) {
  if (r.page === 'account') accountView(r);
  else if (r.page === 'interest') interestView();
  else homeView();
}

export async function banksAction(b) {
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'bank-privacy':
      A.ls.set('pfPrivate', !isPrivate());
      return A.refresh();
    case 'bank-statement-del': {
      const s = A.S.bankStatements.find(x => x.id === id);
      if (!s || !(await A.confirmDlg('Remove this statement?', `The balances and interest from ${day(s.from)} to ${day(s.to)} are removed from this device. You can load the file again later.`, 'Remove'))) return undefined;
      await db.del('bankStatements', id);
      A.S.bankStatements = A.S.bankStatements.filter(x => x.id !== id);
      A.markDirty();
      return A.refresh();
    }
    case 'bank-menu': {
      const a = accountById(id);
      const pick = await A.choose(a.name, [
        { icon: 'edit', label: 'Rename account' },
        { icon: 'trash', label: 'Remove account', danger: true },
      ]);
      if (pick === 0) {
        const value = (await A.ask('Rename account', a.name))?.trim();
        if (!value) return undefined;
        Object.assign(a, { name: value.slice(0, 80), updatedAt: Date.now() });
        await db.put('bankAccounts', a);
        A.markDirty();
        return A.refresh();
      }
      if (pick !== 1 || !(await A.confirmDlg(`Remove “${a.name}”?`, 'Its statements are removed from this device. You can load them again later.', 'Remove'))) return undefined;
      for (const s of statementsOf(id)) await db.del('bankStatements', s.id);
      await db.del('bankAccounts', id);
      A.S.bankStatements = A.S.bankStatements.filter(x => x.accountId !== id);
      A.S.bankAccounts = A.S.bankAccounts.filter(x => x.id !== id);
      A.markDirty();
      return A.go(HOME, true);
    }
    default:
      return undefined;
  }
}
