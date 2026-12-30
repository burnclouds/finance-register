// Google Drive: the settings, sign-in, and the calls that list, read and change files. No register logic and no page.
// Nothing of Google is requested until connect() is called. The permission is drive.file: only files this app made
// are seen. The access token is held in this object only: never stored, exported or written to a log.
//
// Version 2 of the Drive API, for every call: it gives each file an ETag, and a write sent with If-Match is reported
// to be refused when the file has moved on. Version 3 has no such field. Google documents neither, so app/js/drivefile.js
// also checks the file after writing.

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SIGN_IN = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com';

// An action starts only with this much of the sign-in left.
const TIME_NEEDED = 5 * 60 * 1000;
// A request that hangs would hold the app's lock.
const REQUEST_LIMIT = 60000;
// Far above any register: a mistaken choice must not load a video.
const LARGEST = 50e6;

const MESSAGES = {
  signin: 'Google needs you to sign in, and sign-in did not finish. Try again.',
  popup: 'The browser blocked Google’s sign-in window. Try again; if it is blocked again, allow pop-ups for this site.',
  scope: 'Google was not given permission to use the file. Try again and leave the Google Drive box ticked.',
  offline: 'Google could not be reached. Check that this device is online and that nothing blocks Google, then try again.',
  busy: 'Google Drive is busy. Wait a moment, then try again.',
  refused: 'This Google account may not do that with this file.',
  missing: 'The file was not found with this Google account. It may have been deleted, or this may be another account.',
  trashed: 'The file is in Google Drive’s trash. Restore it there, or choose another.',
  document: 'That is a Google document, not a register file.',
  large: 'That file is too large to be a register.',
  full: 'This Google Drive is full.',
  setup: 'Google Drive is not set up correctly for this site.',
  changed: 'The file changed at the same moment.',
  exists: 'The file is already there.',
  unavailable: 'Google Drive cannot be used now: this site’s Drive settings are absent or could not be read. '
    + 'Check that this device is online, then try again.',
  other: 'Google Drive refused the request.',
};

// `message` is for the person; `detail` is what Google said.
export class DriveError extends Error {
  constructor(kind, detail = '') {
    super(MESSAGES[kind]);
    this.name = 'DriveError';
    this.kind = kind;
    this.detail = detail;
  }
}

function kindOf(status, reason) {
  if (status === 401) return 'signin';
  if (status === 429 || status >= 500 || /rateLimitExceeded/i.test(reason)) return 'busy';
  if (/storageQuotaExceeded/i.test(reason)) return 'full';
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason)) return 'setup';
  return { 403: 'refused', 404: 'missing', 409: 'exists', 412: 'changed' }[status] ?? 'other';
}

// {clientId}, or null when Drive is not set up (no file, or a blank value). Throws when that cannot be told.
export async function readConfig(fetch, limit = 10000) {
  let timer;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The site did not answer.')), limit);
  });
  const read = async () => {
    const response = await fetch('drive-config.json', { cache: 'no-cache' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('The site did not give out its Google Drive settings.');
    const found = await response.json();
    const clientId = typeof found?.clientId === 'string' ? found.clientId.trim() : '';
    return clientId ? { clientId } : null;
  };
  try {
    return await Promise.race([read(), late]);
  } finally {
    clearTimeout(timer);
  }
}

let loading = null;

function addScript() {
  // Google checks which site is asking, so from now on it may see the site's address, without the path.
  document.querySelector('meta[name=referrer]')?.setAttribute('content', 'strict-origin');
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SIGN_IN;
    script.onload = resolve;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new DriveError('offline', SIGN_IN));
    };
    document.head.append(script);
  });
  return loading;
}

export function createDrive(config, {
  fetch = (...args) => globalThis.fetch(...args), loadScript = addScript,
  google = () => globalThis.google, now = Date.now,
} = {}) {
  let token = null;
  let expires = 0;

  function ask() {
    return new Promise((resolve, reject) => {
      google().accounts.oauth2.initTokenClient({
        client_id: config.clientId,
        scope: SCOPE,
        callback: answer => {
          if (answer.error || !answer.access_token) {
            reject(new DriveError('signin', answer.error_description || answer.error));
          } else if (answer.scope !== undefined && !answer.scope.split(' ').includes(SCOPE)) {
            reject(new DriveError('scope'));
          } else {
            token = answer.access_token;
            expires = now() + (Number(answer.expires_in) || 3600) * 1000;
            resolve();
          }
        },
        error_callback: error => reject(
          new DriveError(error?.type === 'popup_failed_to_open' ? 'popup' : 'signin', error?.type)),
      }).requestAccessToken({ prompt: '' });
    });
  }

  // Call straight from a click: Google's window opens only while that counts. With Google's script already there,
  // the window is asked for before anything is awaited.
  async function connect() {
    if (token && now() < expires - TIME_NEEDED) return;
    if (!google()?.accounts?.oauth2) {
      await loadScript(SIGN_IN);
      if (!google()?.accounts?.oauth2) throw new DriveError('offline', SIGN_IN);
    }
    await ask();
  }

  // Never asks for a sign-in itself: in the middle of a save there is no click to open the window.
  async function call(path, { headers, ...init } = {}, read = response => response.json()) {
    if (!token) throw new DriveError('signin');
    try {
      const response = await fetch(`${API}${path}`, {
        cache: 'no-store', signal: AbortSignal.timeout(REQUEST_LIMIT), ...init,
        headers: { Authorization: `Bearer ${token}`, ...headers },
      });
      if (response.ok) return await read(response);
      const said = (await response.json().catch(() => null))?.error;
      if (response.status === 401) token = null;
      const reasons = [said?.status, ...[said?.errors, said?.details].flat().map(e => e?.reason)].join(' ');
      throw new DriveError(kindOf(response.status, reasons), `${response.status} ${said?.message ?? ''}`.trim());
    } catch (error) {
      if (error instanceof DriveError) throw error;
      throw new DriveError('offline', error.message);
    }
  }

  const at = id => `/drive/v2/files/${encodeURIComponent(id)}`;
  const asText = response => response.text();

  // Metadata and content in one request, so that neither can arrive without the other.
  function multipart(metadata, text) {
    const boundary = `finance-register-${crypto.randomUUID()}`;
    return {
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
        + `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`,
    };
  }

  async function pages(path, fields) {
    const found = [];
    let page = '';
    do {
      const answer = await call(`${path}${path.includes('?') ? '&' : '?'}maxResults=1000&fields=nextPageToken,items(${
        fields})${page && `&pageToken=${encodeURIComponent(page)}`}`);
      found.push(...answer.items ?? []);
      page = answer.nextPageToken ?? '';
    } while (page);
    return found;
  }

  async function head(id) {
    const file = await call(`${at(id)}?fields=id,title,etag,headRevisionId,mimeType,fileSize,labels(trashed)`);
    if (file.labels?.trashed) throw new DriveError('trashed');
    if (/^application\/vnd\.google-apps\./.test(file.mimeType)) throw new DriveError('document');
    if (Number(file.fileSize) > LARGEST) throw new DriveError('large');
    return { id: file.id, name: file.title, etag: file.etag, revision: file.headRevisionId };
  }

  return {
    connect,
    signedIn: () => token !== null,
    // This page's sign-in only.
    forget() {
      token = null;
    },

    // Every JSON file the app can see that is not in the trash, newest first: [{id, name, modified}].
    async list() {
      const found = await pages(`/drive/v2/files?q=${encodeURIComponent('trashed = false')}`,
        'id,title,mimeType,modifiedDate,fileSize');
      return found
        .filter(f => !/^application\/vnd\.google-apps\./.test(f.mimeType)
          && (f.mimeType === 'application/json' || /\.json$/i.test(f.title)) && !(Number(f.fileSize) > LARGEST))
        .map(f => ({ id: f.id, name: f.title, modified: f.modifiedDate }))
        .sort((a, b) => (Date.parse(b.modified) || 0) - (Date.parse(a.modified) || 0));
    },

    head,

    // {head, text}. Looked at on both sides of the download: the same revision means the text is that revision's,
    // and the later ETag allows for a download itself changing it.
    async read(id) {
      const before = await head(id);
      const text = await call(`${at(id)}?alt=media`, {}, asText);
      const after = await head(id);
      if (!after.revision || after.revision !== before.revision) throw new DriveError('changed');
      return { head: after, text };
    },

    // Replaces the content only if the file is still as `found` (a head) had it. Returns the new revision's ID.
    async update(found, text) {
      if (!/^"[^"]+"$/.test(found.etag ?? '')) throw new DriveError('other', 'no usable ETag');
      const { headers, body } = multipart({ title: found.name }, text);
      const file = await call(`/upload/drive/v2/files/${encodeURIComponent(found.id)}`
        + '?uploadType=multipart&fields=id,title,headRevisionId', {
        method: 'PUT', headers: { ...headers, 'If-Match': found.etag }, body,
      });
      return file.headRevisionId;
    },

    newId: async () => (await call('/drive/v2/files/generateIds?maxResults=1&space=drive')).ids[0],

    // The ID is chosen first, so that trying again cannot make a second file.
    async create(id, name, text) {
      await call('/upload/drive/v2/files?uploadType=multipart&fields=id,title,headRevisionId', {
        method: 'POST', ...multipart({ id, title: name, mimeType: 'application/json' }, text),
      });
    },

    // Oldest first: {id, modifiedDate, pinned}.
    revisions: id => pages(`${at(id)}/revisions`, 'id,modifiedDate,pinned'),
    readRevision: (id, revision) => call(`${at(id)}/revisions/${encodeURIComponent(revision)}?alt=media`, {}, asText),
    // Google keeps a pinned revision for good.
    pin: (id, revision) => call(`${at(id)}/revisions/${encodeURIComponent(revision)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }),
    }),
  };
}

// Whether Drive is set up: 'loading', 'on', 'off' (no client ID) or 'unknown' (the settings could not be read, as
// offline). Only the site's own drive-config.json is requested here.
export function openDriveSetup({ fetch, ...options }) {
  let state = fetch ? 'loading' : 'off';
  let client = null;
  let running = null;
  const listeners = [];
  function load() {
    if (!fetch || state === 'on') return Promise.resolve();
    running ??= readConfig(fetch)
      .then(config => {
        client = config && createDrive(config, { ...options, fetch });
        state = client ? 'on' : 'off';
      }, () => { state = 'unknown'; })
      .finally(() => {
        running = null;
        for (const run of listeners) run();
      });
    return running;
  }
  return { ready: load(), load, state: () => state, client: () => client, onChange: run => { listeners.push(run); } };
}
