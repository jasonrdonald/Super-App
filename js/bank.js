// Bank accounts: reading a savings account statement (an HDFC .xls, or a PDF such
// as IDFC FIRST's) into end-of-day balances and interest credits, and working out
// the rate each interest credit earned on the average balance it was paid on.
// Only the account number's last four digits, the balances and the interest are
// kept: never the narrations, names, customer ID or branch.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, '0');
const DAY = 86400000;
export const isoDay = t => new Date(t).toISOString().slice(0, 10);
export const dayNum = s => Date.parse(`${s}T00:00:00Z`);
export const addDays = (s, n) => isoDay(dayNum(s) + n * DAY);
export const daysBetween = (a, b) => Math.round((dayNum(b) - dayNum(a)) / DAY);

// 01/04/26, 01/04/2026, 01-Apr-2026, 2026-04-01 or 30-JUN-2026, as an ISO date.
export function toIso(s) {
  const t = String(s ?? '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = t.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s,]*(\d{2}|\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  return null;
}

const amount = v => {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/[,\s₹]/g, '').replace(/(Cr|Dr)\.?$/i, '');
  return t === '' || Number.isNaN(Number(t)) ? null : Number(t);
};
const r2 = v => Math.round(v * 100) / 100;

const BANKS = [[/HDFC\s*BANK/i, 'HDFC Bank'], [/IDFC\s*FIRST/i, 'IDFC FIRST Bank'], [/ICICI\s*BANK/i, 'ICICI Bank'], [/STATE BANK OF INDIA|\bSBI\b/i, 'SBI'],
  [/AXIS\s*BANK/i, 'Axis Bank'], [/KOTAK/i, 'Kotak Mahindra Bank'], [/YES\s*BANK/i, 'Yes Bank'], [/INDUSIND/i, 'IndusInd Bank'], [/FEDERAL\s*BANK/i, 'Federal Bank'], [/AU SMALL FINANCE/i, 'AU Small Finance Bank']];
const bankName = text => BANKS.find(([re]) => re.test(text))?.[1] ?? 'Bank';

// An interest credit from the bank on the balance, not a company's interim dividend
// ("ACH C- … INT DIV") or interest on a deposit elsewhere.
export const isInterest = text => /\bINTEREST\b|\bINT\.?\s*(PD|PAID|CR|CREDIT)\b|\bSB\s*INT\b|\bCREDIT\s+INT\b/i.test(text) && !/\bDIV|TDS|CHARGE|REVERS|ACH\b|NEFT|UPI|IMPS|RTGS/i.test(text);

// "INTEREST PAID TILL 30-JUN-2026": the last day the credit covers.
const tillDate = text => toIso(text.match(/TILL\s+(\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})/i)?.[1]);

// The statement's own rows as { date, till, debit, credit, balance, interest }:
// turned into end-of-day balances and interest credits. The narration is read once
// to tell interest apart, then dropped.
function finish(meta, rows, opening) {
  if (!rows.length) throw new Error('no transactions were found in it');
  const days = new Map();
  const interest = [];
  for (const r of rows) {
    days.set(r.date, r2(r.balance));
    if (r.interest && r.credit > 0) interest.push({ date: r.date, till: r.till ?? r.date, amount: r2(r.credit) });
  }
  const first = rows[0];
  const open = opening ?? r2(first.balance - (first.credit || 0) + (first.debit || 0));
  const from = meta.from ?? first.date;
  const to = meta.to ?? rows.at(-1).date;
  const credits = r2(rows.reduce((n, r) => n + (r.credit || 0), 0));
  const debits = r2(rows.reduce((n, r) => n + (r.debit || 0), 0));
  const closing = r2(rows.at(-1).balance);
  return {
    bank: meta.bank, accountTail: meta.accountTail ?? '', type: meta.type ?? 'Savings',
    from, to, opening: open, closing, credits, debits,
    // Balances add up when opening + credits − debits lands on the closing balance.
    matches: Math.abs(open + credits - debits - closing) < 1,
    days: [...days].sort((a, b) => a[0].localeCompare(b[0])), interest,
  };
}

// HDFC's .xls: a header block, then Date | Narration | Chq./Ref.No. | Value Dt |
// Withdrawal Amt. | Deposit Amt. | Closing Balance, then a summary block.
function fromSheets(sheets) {
  for (const rows of Object.values(sheets)) {
    const cells = rows.map(r => (Array.isArray(r) ? r : Object.values(r)).map(c => String(c ?? '').trim()));
    const head = cells.findIndex(r => r.some(c => /^narration$/i.test(c)) && r.some(c => /closing\s*balance|^balance$/i.test(c)));
    if (head < 0) continue;
    const text = cells.slice(0, head).map(r => r.join(' ')).join('\n');
    const all = cells.map(r => r.join(' ')).join('\n');
    const col = re => cells[head].findIndex(c => re.test(c));
    const c = { date: col(/^(txn\s*)?date$/i), text: col(/narration|description|particulars/i), value: col(/value\s*d/i), out: col(/withdrawal|debit/i), in: col(/deposit|credit/i), bal: col(/balance/i) };
    const period = text.match(/From\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\s*To\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
    const tail = text.match(/Account\s*No\.?\s*:?\s*[X*\d]*?(\d{4})\b/i)?.[1];
    const out = [];
    for (const r of cells.slice(head + 1)) {
      const date = toIso(r[c.date]);
      const balance = amount(r[c.bal]);
      if (!date || balance == null) continue;
      const narration = r[c.text] ?? '';
      const interest = isInterest(narration);
      out.push({ date, balance, debit: amount(r[c.out]) ?? 0, credit: amount(r[c.in]) ?? 0, interest, till: interest ? tillDate(narration) ?? toIso(r[c.value]) : null });
    }
    // The summary: "Opening Balance | … | Debits | Credits | Closing Bal", then the figures.
    const sum = cells.findIndex(r => /^opening\s*balance$/i.test(r[0]));
    const opening = sum > 0 ? amount(cells[sum + 1]?.[0]) : null;
    return finish({ bank: bankName(all), accountTail: tail, from: period && toIso(period[1]), to: period && toIso(period[2]), type: /current/i.test(text) ? 'Current' : 'Savings' }, out, opening);
  }
  throw new Error('it isn\'t a bank statement with Narration and Balance columns');
}

// A PDF statement's lines: rows start with a date (often a value date too) and end
// with the amount and the balance after it. Whether it's a debit or a credit comes
// from the balance going down or up.
function fromLines(lines) {
  const all = lines.join('\n');
  const tail = all.match(/ACCOUNT\s*(?:NO|NUMBER)\.?\s*:?\s*[X*\d]*?(\d{4})\b/i)?.[1];
  const DATE = '(\\d{1,2}[-/][A-Za-z]{3}[-/]\\d{2,4}|\\d{1,2}/\\d{1,2}/\\d{2,4}|\\d{4}-\\d{2}-\\d{2})';
  const period = all.match(new RegExp(`(?:STATEMENT\\s*PERIOD|PERIOD|FROM)\\s*:?\\s*${DATE}\\s*(?:TO|-)\\s*${DATE}`, 'i'));
  const openLine = all.match(/Opening\s*Balance\s*:?\s*(-?[\d,]+\.\d{2})/i);
  const row = new RegExp(`^${DATE}\\s+(?:${DATE}\\s+)?(.*?)\\s*(-?[\\d,]+\\.\\d{2})\\s+(-?[\\d,]+\\.\\d{2})\\s*(Cr|Dr)?$`, 'i');
  const out = [];
  let prev = openLine ? amount(openLine[1]) : null;
  for (const line of lines) {
    const m = line.trim().match(row);
    if (!m) continue;
    const date = toIso(m[1]);
    const value = amount(m[4]);
    const balance = amount(m[5]) * (/dr/i.test(m[6] ?? '') ? -1 : 1);
    if (!date || value == null || balance == null) continue;
    const up = prev == null ? !/\bDR\b|DEBIT|WITHDRAW/i.test(m[3]) : balance > prev - 0.005;
    const interest = up && isInterest(m[3]);
    out.push({ date, balance, debit: up ? 0 : value, credit: up ? value : 0, interest, till: interest ? tillDate(m[3]) : null });
    prev = balance;
  }
  if (!out.length) throw new Error('no transactions were found in it');
  return finish({ bank: bankName(all), accountTail: tail, from: period && toIso(period[1]), to: period && toIso(period[2]), type: /current\s*account|ACCOUNT TYPE\s*:?\s*Current/i.test(all) ? 'Current' : 'Savings' }, out, openLine ? amount(openLine[1]) : null);
}

export function parseBankStatement({ sheets, lines }) {
  return sheets ? fromSheets(sheets) : fromLines(lines);
}

// Every statement of one account as one timeline: end-of-day balances by date (a
// later statement's figure wins), each statement's opening balance on the day
// before it starts, and interest credits without repeats.
export function accountTimeline(statements) {
  const list = [...statements].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const days = new Map();
  const credits = new Map();
  const covered = [];
  for (const s of list) {
    const before = addDays(s.from, -1);
    if (!days.has(before)) days.set(before, s.opening);
    for (const [d, b] of s.days) days.set(d, b);
    for (const i of s.interest) credits.set(`${i.date}|${i.amount}`, i);
    covered.push([s.from, s.to]);
  }
  const dates = [...days.keys()].sort();
  const last = list.at(-1);
  return { days, dates, interest: [...credits.values()].sort((a, b) => a.date.localeCompare(b.date)), covered, from: list[0]?.from, to: list.reduce((m, s) => (s.to > m ? s.to : m), ''), balance: last ? statementsLatest(list) : null };
}

// The balance on the latest day any statement reaches.
function statementsLatest(list) {
  const latest = [...list].sort((a, b) => a.to.localeCompare(b.to)).at(-1);
  return { amount: latest.closing, date: latest.to };
}

// End-of-day balance on a date: the last known one on or before it.
function balanceOn(t, date) {
  let lo = 0, hi = t.dates.length - 1, found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t.dates[mid] <= date) { found = t.dates[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return found == null ? null : t.days.get(found);
}

// Each interest credit, with the days it covers, the average daily balance over
// them, and the yearly rate that works out to. A credit covers the days after the
// one before it; the first covers the month or quarter before it, going by how far
// apart the credits are. The day's own interest is taken out of its balance.
export function interestPeriods(t) {
  const gaps = t.interest.slice(1).map((x, i) => daysBetween(t.interest[i].till, x.till)).sort((a, b) => a - b);
  const quarterly = gaps.length ? gaps[gaps.length >> 1] > 60 : true;
  const postedOn = new Map();
  for (const i of t.interest) postedOn.set(i.date, (postedOn.get(i.date) ?? 0) + i.amount);
  return t.interest.map((x, k) => {
    let start;
    if (k) start = addDays(t.interest[k - 1].till, 1);
    else {
      const d = new Date(`${x.till}T00:00:00Z`);
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - (quarterly ? 2 : 0));
      start = isoDay(d);
    }
    const known = t.dates[0];
    const partial = known && start <= known;
    const from = partial ? addDays(known, 1) : start;
    let sum = 0, n = 0;
    for (let d = from; d <= x.till; d = addDays(d, 1)) {
      const b = balanceOn(t, d);
      if (b == null) continue;
      sum += b - (postedOn.get(d) ?? 0);
      n++;
    }
    const days = daysBetween(start, x.till) + 1;
    const average = n ? sum / n : null;
    const rate = average > 0 ? x.amount / average / n * 365 * 100 : null;
    return { ...x, start, days, counted: n, partial, average, rate };
  });
}

// Indian financial year (April to March) of a date, by its starting year.
export const fyOf = s => (Number(s.slice(5, 7)) >= 4 ? Number(s.slice(0, 4)) : Number(s.slice(0, 4)) - 1);

// What one account adds up to: its latest balance, interest by financial year with
// the rate on the average balance, and the rate over everything loaded.
export function accountSummary(statements) {
  const t = accountTimeline(statements);
  const periods = interestPeriods(t);
  const years = new Map();
  for (const p of periods) {
    const fy = fyOf(p.date);
    const y = years.get(fy) ?? { fy, interest: 0, weighted: 0, dayCount: 0, credits: 0 };
    y.interest += p.amount;
    y.credits++;
    if (p.average != null) { y.weighted += p.average * p.counted; y.dayCount += p.counted; }
    years.set(fy, y);
  }
  const rows = [...years.values()].sort((a, b) => a.fy - b.fy).map(y => {
    const average = y.dayCount ? y.weighted / y.dayCount : null;
    return { ...y, interest: r2(y.interest), average, rate: average > 0 ? y.interest / average / y.dayCount * 365 * 100 : null };
  });
  const rated = periods.filter(p => p.average != null);
  const dayCount = rated.reduce((n, p) => n + p.counted, 0);
  const average = dayCount ? rated.reduce((n, p) => n + p.average * p.counted, 0) / dayCount : null;
  const earned = rated.reduce((n, p) => n + p.amount, 0);
  return {
    timeline: t, periods, years: rows, balance: t.balance,
    interest: r2(periods.reduce((n, p) => n + p.amount, 0)),
    average, rate: average > 0 ? earned / average / dayCount * 365 * 100 : null,
    latestRate: [...periods].reverse().find(p => p.rate != null)?.rate ?? null,
  };
}

// Interest still to come between two dates that no credit covers yet: each day's
// balance, or the last one known, at the latest credit's rate.
export function interestAhead(summary, from, to) {
  const t = summary.timeline;
  const till = t.interest.at(-1)?.till;
  if (!summary.latestRate) return 0;
  let sum = 0;
  for (let d = till && till >= from ? addDays(till, 1) : from; d <= to; d = addDays(d, 1)) sum += Math.max(0, balanceOn(t, d) ?? 0);
  return sum * summary.latestRate / 100 / 365;
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const fin = v => (Number.isFinite(v) ? v : null);

export function cleanBankAccount(x) {
  if (!x || typeof x.id !== 'string') return null;
  const t = Date.now();
  return {
    id: x.id, name: str(x.name, 80) || 'Bank account', bank: str(x.bank, 60), accountTail: str(x.accountTail, 4).replace(/\D/g, ''),
    type: x.type === 'Current' ? 'Current' : 'Savings', createdAt: Number.isFinite(x.createdAt) ? x.createdAt : t, updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : t,
  };
}

export function cleanBankStatement(x) {
  if (!x || typeof x.id !== 'string' || typeof x.accountId !== 'string' || !isDate(x.from) || !isDate(x.to)) return null;
  return {
    id: x.id, accountId: x.accountId, from: x.from, to: x.to,
    opening: fin(x.opening) ?? 0, closing: fin(x.closing) ?? 0, credits: fin(x.credits) ?? 0, debits: fin(x.debits) ?? 0, matches: !!x.matches,
    days: (Array.isArray(x.days) ? x.days : []).filter(d => Array.isArray(d) && isDate(d[0]) && Number.isFinite(d[1])).map(d => [d[0], d[1]]),
    interest: (Array.isArray(x.interest) ? x.interest : []).filter(i => i && isDate(i.date) && Number.isFinite(i.amount)).map(i => ({ date: i.date, till: isDate(i.till) ? i.till : i.date, amount: i.amount })),
    loadedAt: Number.isFinite(x.loadedAt) ? x.loadedAt : Date.now(),
  };
}
