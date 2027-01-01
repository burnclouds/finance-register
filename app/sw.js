// The offline copy of the app. It holds the files listed here and nothing else: no register data is requested
// through it, and no other request is answered or stored.
// After any change in app/, run `node tools/sw-version.mjs`; tests/sw.test.js fails until it has been.

const VERSION = 'f03e5adfb481';
const FILES = [
  './',
  'css/app.css',
  'css/help.css',
  'favicon.svg',
  'help.html',
  'index.html',
  'js/balance.js',
  'js/bankcategories.js',
  'js/bankfile.js',
  'js/btc.js',
  'js/budget.js',
  'js/budgettransfer.js',
  'js/build.js',
  'js/bulkcategory.js',
  'js/calc.js',
  'js/calculators.js',
  'js/carddirection.js',
  'js/cardpayments.js',
  'js/categorymanage.js',
  'js/csv.js',
  'js/draft.js',
  'js/drafts.js',
  'js/drive.js',
  'js/drivefile.js',
  'js/files.js',
  'js/filters.js',
  'js/forms.js',
  'js/help.js',
  'js/helpdata.js',
  'js/helplinks.js',
  'js/history.js',
  'js/importaccount.js',
  'js/importing.js',
  'js/importpreview.js',
  'js/investments.js',
  'js/learned.js',
  'js/leaving.js',
  'js/limits.js',
  'js/main.js',
  'js/matching.js',
  'js/money.js',
  'js/nottransfers.js',
  'js/paycheckcommands.js',
  'js/paycheckdraft.js',
  'js/paychecks.js',
  'js/payeegroups.js',
  'js/payeenames.js',
  'js/payees.js',
  'js/payoff.js',
  'js/reconcile.js',
  'js/recurring.js',
  'js/recurringcommands.js',
  'js/register.js',
  'js/restoring.js',
  'js/reversal.js',
  'js/review.js',
  'js/savewording.js',
  'js/saving.js',
  'js/schema.js',
  'js/setup.js',
  'js/setupguide.js',
  'js/suggest.js',
  'js/target.js',
  'js/taxyear.js',
  'js/theme.js',
  'js/transfers.js',
  'js/transferto.js',
  'js/ui/accounts.js',
  'js/ui/balances.js',
  'js/ui/bankcategories.js',
  'js/ui/budget.js',
  'js/ui/budgetchart.js',
  'js/ui/budgettransfer.js',
  'js/ui/bulkcategory.js',
  'js/ui/calculators.js',
  'js/ui/categories.js',
  'js/ui/category.js',
  'js/ui/categoryedit.js',
  'js/ui/charts.js',
  'js/ui/combo.js',
  'js/ui/dom.js',
  'js/ui/entryform.js',
  'js/ui/entrywindow.js',
  'js/ui/failed.js',
  'js/ui/gateway.js',
  'js/ui/helplink.js',
  'js/ui/history.js',
  'js/ui/importing.js',
  'js/ui/keeping.js',
  'js/ui/leave.js',
  'js/ui/matchboard.js',
  'js/ui/matching.js',
  'js/ui/menu.js',
  'js/ui/namebox.js',
  'js/ui/nevertransfer.js',
  'js/ui/newaccount.js',
  'js/ui/newentry.js',
  'js/ui/nextbudget.js',
  'js/ui/paycheckform.js',
  'js/ui/paychecks.js',
  'js/ui/payees.js',
  'js/ui/payoff.js',
  'js/ui/print.js',
  'js/ui/quantity.js',
  'js/ui/reconcile.js',
  'js/ui/records.js',
  'js/ui/recurring.js',
  'js/ui/register.js',
  'js/ui/restore.js',
  'js/ui/reverse.js',
  'js/ui/review.js',
  'js/ui/savebar.js',
  'js/ui/setup.js',
  'js/ui/start.js',
  'js/ui/suggestions.js',
  'js/ui/transferto.js',
  'js/ui/unsaved.js',
  'js/ui/update.js',
  'js/unsaved.js',
  'js/update.js',
  'js/version.js',
  'js/view.js',
  'js/wording.js',
  'kit/backends.js',
  'kit/envelopes.js',
  'kit/helptext.js',
  'kit/helpview.js',
  'kit/merge.js',
  'kit/records.js',
  'kit/store.js',
  'kit/theme.js',
  'kit/update.js',
  'kit/updatebox.js',
];

// The web address is shared with other apps, so every cache is named for the app and this folder.
const PREFIX = `finance-register:${self.registration.scope}:shell:`;
const CACHE = `${PREFIX}${VERSION}`;

const address = path => new URL(path, self.registration.scope).href;
const listed = new Set(FILES.map(address));

const same = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

// Every file of the app, fetched afresh and checked against VERSION. `moved` on the error means the server now
// holds something else.
async function fetchFiles() {
  const responses = await Promise.all(FILES.map(path => fetch(new Request(address(path), { cache: 'reload' }))));
  const bad = responses.find(r => !r.ok);
  if (bad) throw Object.assign(new Error('A file of the app could not be fetched.'), { moved: bad.status === 404 });
  const bodies = await Promise.all(responses.map(async r => new Uint8Array(await r.clone().arrayBuffer())));
  const body = path => bodies[FILES.indexOf(path)];
  const encoder = new TextEncoder();
  // js/build.js names VERSION, so it is not part of what VERSION is made from: it is compared whole instead.
  const parts = FILES.filter(path => path !== './' && path !== 'js/build.js').sort()
    .flatMap(path => [encoder.encode(`${path}\0`), body(path)]);
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((at, part) => {
    all.set(part, at);
    return at + part.length;
  }, 0);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  const hex = [...digest.slice(0, 6)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const stamp = encoder.encode(`export const BUILD = '${VERSION}';\n`);
  if (hex !== VERSION || !same(body('./'), body('index.html')) || !same(body('js/build.js'), stamp)) {
    throw Object.assign(new Error('The files do not match this version.'), { moved: true });
  }
  return responses;
}

// Nothing is stored unless the whole set checks out.
async function fill(cache) {
  const responses = await fetchFiles();
  await Promise.all(FILES.map((path, i) => cache.put(address(path), responses[i])));
}

let repairing = null;
let moved = false;

// Puts back a set the browser has lost part of. If the server has moved on, what is left is dropped, so that the
// page is loaded from one version and not two.
async function repair(cache) {
  const found = await Promise.all(FILES.map(path => cache.match(address(path))));
  if (moved || found.every(Boolean)) return;
  repairing ??= fill(cache)
    .catch(async error => {
      if (!error.moved) return;
      moved = true;
      await Promise.all(FILES.map(path => cache.delete(address(path))));
    })
    .finally(() => { repairing = null; });
  await repairing;
}

async function install() {
  await fill(await caches.open(CACHE));
}

async function activate() {
  const old = (await caches.keys()).filter(name => name.startsWith(PREFIX) && name !== CACHE);
  await Promise.all(old.map(name => caches.delete(name)));
}

// No skipWaiting here: a new version waits until the user asks for it.
self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('activate', event => event.waitUntil(activate()));
self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') url.search = '';
  if (!listed.has(url.href)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    // Looked at whole when the app is opened, and again if a file turns out to be gone.
    if (request.mode === 'navigate' || !await cache.match(url.href)) await repair(cache);
    return await cache.match(url.href) ?? fetch(request);
  }));
});
