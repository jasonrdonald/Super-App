// Which NSE stocks trade in futures and options, and which are under a surveillance
// measure. NSE's files refuse a browser, so a scheduled job reads them and keeps the
// whole market's list with the app, in data/public/labels/india-stocks.json.

export const LABELS_PATH = 'data/public/labels/india-stocks.json';
export const LABELS_KIND = 'superapp-public-labels';
export const FNO_NAME = 'F&O stocks';

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI'];
// Each measure: its column in NSE's surveillance file, a short label, whether its code
// is a stage worth showing, how strong it is, and what it means.
export const MEASURES = {
  gsm: { column: /^GSM$/, label: 'GSM', stage: true, level: 'high', about: 'Graded Surveillance Measure: for companies whose price is out of line with their financial health. Higher stages add deposits and limit trading.' },
  ltAsm: { column: /Long Term ASM/, label: 'LT-ASM', stage: true, level: 'high', about: 'Long-term Additional Surveillance Measure: for unusual price, volume or volatility over months. Trading needs higher margins.' },
  stAsm: { column: /Short Term ASM/, label: 'ST-ASM', stage: true, level: 'high', about: 'Short-term Additional Surveillance Measure: for unusual price or volume over days. Trading needs higher margins.' },
  esm: { column: /^ESM$/, label: 'ESM', stage: true, level: 'high', about: 'Enhanced Surveillance Measure: for very small companies. Trading is trade-for-trade, with tight price bands.' },
  irp: { column: /Insolvency/, label: 'Insolvency', level: 'high', about: 'Flagged for insolvency proceedings under the bankruptcy code.' },
  ica: { column: /^ICA$/, label: 'ICA', level: 'mid', about: 'Flagged for an inter-creditor agreement, where lenders are working out a resolution of its debt.' },
  pledge: { column: /^Pledge$/, label: 'Pledge', level: 'mid', about: 'Flagged for high pledging of promoters\' shares.' },
  totalPledge: { column: /^Total Pledge$/, label: 'Total pledge', level: 'mid', about: 'Flagged for high total pledging of its shares.' },
  encumbered: { column: /encumbered share/, label: 'Encumbered 50%+', level: 'mid', about: 'More than half of its shares are encumbered.' },
  loss: { column: /^Loss making$/, label: 'Loss-making', level: 'mid', about: 'Flagged by NSE as loss-making.' },
  zSeries: { column: /BZ\/SZ/, label: 'Z series', level: 'high', about: 'Moved to the BZ or SZ series, for companies that don\'t meet listing rules. Trades are trade-for-trade.' },
  fees: { column: /listing fee/, label: 'Fee unpaid', level: 'mid', about: 'The company hasn\'t paid its annual listing fee.' },
  leavingFno: { column: /moved out of F and O/, label: 'Leaving F&O', level: 'mid', about: 'Its futures and options are to be withdrawn.' },
};
// The code NSE writes when a measure doesn't apply.
const NOT_APPLICABLE = '100';

// The stock symbols in NSE's F&O lot size file: those after its second heading row,
// as the first part lists the indices.
export function parseFno(text) {
  const rows = text.split(/\r?\n/).map(line => line.split(',').map(c => c.trim()));
  const start = rows.findIndex(r => r[1] === 'Symbol');
  if (start < 0) return [];
  return [...new Set(rows.slice(start + 1).map(r => r[1]).filter(s => /^[A-Z0-9&_.-]+$/.test(s ?? '')))].sort();
}

// NSE's daily surveillance file as { symbol: { measure: code } }, flagged stocks only.
// Null when a heading the app relies on is missing, rather than calling stocks clean.
export function parseSurveillance(text) {
  const rows = text.trim().split(/\r?\n/).map(line => line.split(',').map(c => c.trim()));
  const head = rows[0] ?? [];
  const at = Object.entries(MEASURES).map(([id, m]) => [id, head.findIndex(h => m.column.test(h))]);
  const symbol = head.indexOf('Symbol');
  if (symbol < 0 || at.some(([id, i]) => i < 0 && MEASURES[id].stage)) return null;
  const out = {};
  for (const r of rows.slice(1)) {
    for (const [id, i] of at) {
      if (i < 0 || !/^\d+$/.test(r[i] ?? '') || r[i] === NOT_APPLICABLE) continue;
      (out[r[symbol]] ??= {})[id] = Number(r[i]);
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/* ---------- the list in use ---------- */

let data = null;
let fno = new Set();

const usable = d => d?.kind === LABELS_KIND && Array.isArray(d.fno) && d.surveillance && typeof d.surveillance === 'object';
export function setLabels(d) {
  if (!usable(d)) return false;
  data = d;
  fno = new Set(d.fno);
  return true;
}
export const labelsAsOf = () => data?.asOf ?? '';
export const labelCounts = () => ({ fno: fno.size, surveillance: Object.keys(data?.surveillance ?? {}).length });

// Broker files can add the trading series to a symbol, as in ABC-BE.
const plain = s => s.replace(/-(E|BL|BE|F|SM|ST|BZ|T)$/, '');
export const isFno = symbol => fno.has(symbol) || fno.has(plain(symbol));

// The measures a stock is under, as { id, label, level, about }.
export function measuresOf(symbol) {
  const codes = data?.surveillance[symbol] ?? data?.surveillance[plain(symbol)] ?? {};
  return Object.keys(MEASURES).filter(id => codes[id] != null).map(id => {
    const m = MEASURES[id];
    const stage = m.stage ? ROMAN[codes[id]] ?? String(codes[id]) : '';
    return { id, label: `${m.label}${stage ? ` ${stage}` : ''}`, level: m.level, about: `${stage ? `Stage ${stage}. ` : ''}${m.about}` };
  });
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The chips after an Indian stock's ticker. Nothing for a stock with neither.
export function labelChips(symbol) {
  const asOf = data ? ` NSE list of ${data.asOf}.` : '';
  return `${isFno(symbol) ? ` <span class="sl-chip sl-fno" title="${esc(`Has futures and options on NSE.${asOf}`)}">F&amp;O</span>` : ''}${measuresOf(symbol).map(m => ` <span class="sl-chip sl-${m.level}" title="${esc(`Under NSE surveillance. ${m.about}${asOf}`)}">${esc(m.label)}</span>`).join('')}`;
}
