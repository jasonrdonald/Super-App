// Offline app shell. Bump VERSION when shipping changes so clients update.
const VERSION = 'v1.66.1';
const CACHE = `notes-${VERSION}`;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/styles.css',
  'js/app.js',
  'js/config.js',
  'js/db.js',
  'js/drive.js',
  'js/icons.js',
  'js/markdown.js',
  'js/payments.js',
  'js/payments-view.js',
  'js/portfolio.js',
  'js/portfolio-import.js',
  'js/fno.js',
  'js/tax.js',
  'js/tickers.js',
  'js/ratings.js',
  'js/stock-labels.js',
  'js/disclosures.js',
  'js/portfolio-view.js',
  'js/corporate-actions.js',
  'js/market.js',
  'js/public-data.js',
  'js/format.js',
  'js/pdf-text.js',
  'js/epf.js',
  'js/lic.js',
  'js/nps.js',
  'js/ppf.js',
  'js/loan.js',
  'js/loans-view.js',
  'js/bank.js',
  'js/banks-view.js',
  'js/yahoo.js',
  'js/buckets-view.js',
  'js/milestones.js',
  'js/import-log.js',
  'js/portfolio-report.js',
  'js/xlsx-write.js',
  'js/networth-view.js',
  'js/retirals-view.js',
  'js/xlsx.js',
  'js/sections.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

// Straight from the server: the browser may still hold the last version's files for
// some minutes, and a new version must not be filled with those.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('notes-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Stale-while-revalidate for same-origin files; Google APIs and the public data copy go straight to the network.
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // The public data copy changes weekly and has its own check, so it isn't cached here.
  if (url.pathname.includes('/data/public/')) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    // Asks the server whether the file changed (a page load can't take that option).
    const network = (req.mode === 'navigate' ? fetch(req) : fetch(req, { cache: 'no-cache' }))
      .then(res => { if (res.ok) cache.put(req, res.clone()); return res; })
      .catch(() => cached);
    if (cached) { e.waitUntil(network); return cached; }
    return network;
  }));
});
