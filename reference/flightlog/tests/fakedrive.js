// A pretend Google Drive: files with revisions and ETags, answering the calls app/js/drive.js makes.
// It never reaches the network. Invented data only.

const json = (status, value) => ({ status, body: JSON.stringify(value) });
const refuse = (status, reason) => json(status, { error: { message: `fake ${reason}`, errors: [{ reason }] } });

export function fakeDrive({ now = () => Date.parse('2026-03-01T00:00:00Z') } = {}) {
  const files = new Map();
  let next = 0;
  const drive = {
    files,
    calls: [],
    token: 'token-1',
    // How many files one page of the list holds: small, so that paging is always exercised.
    pageSize: 2,
    // Called before each request; return a response to give that one instead.
    before: () => null,
    // Called after a request has taken effect; return a response to replace the real answer.
    after: () => null,
    // `hidden` is a file this app neither made nor was given: drive.file does not show it at all.
    add(id, title, text, extra = {}) {
      files.set(id, { id, title, mimeType: 'application/json', trashed: false, etag: 0, revisions: [], ...extra });
      drive.write(id, text);
      return files.get(id);
    },
    // Someone else saves the file.
    write(id, text) {
      const file = files.get(id);
      file.etag += 1;
      file.revisions.push({ id: `rev-${next += 1}`, text, modifiedDate: new Date(now()).toISOString(), pinned: false });
      return file.revisions.at(-1);
    },
    // Revision IDs the list leaves out.
    unlisted: new Set(),
    text: id => files.get(id).revisions.at(-1).text,
    puts: () => drive.calls.filter(c => c.method === 'PUT'),
    handle(call) {
      drive.calls.push(call);
      return drive.before(call) ?? answer(call);
    },
    fetch: async (url, init = {}) => {
      const call = { method: init.method ?? 'GET', url, headers: init.headers ?? {}, body: init.body };
      const { status, body } = drive.handle(call);
      if (status === 0) throw new TypeError('Failed to fetch');
      return { ok: status < 300, status, json: async () => JSON.parse(body), text: async () => body };
    },
  };

  function parts(call) {
    const boundary = /boundary=(\S+)/.exec(call.headers['Content-Type'])[1];
    const [, meta, content] = call.body.split(`--${boundary}`);
    const inside = part => part.slice(part.indexOf('\r\n\r\n') + 4, -2);
    return { meta: JSON.parse(inside(meta)), text: inside(content) };
  }

  // Version 2 names its parameters and fields differently from version 3; the other names are refused.
  function list(query) {
    if (['pageSize', 'files'].some(name => query.has(name))) return refuse(400, 'invalidParameter');
    const shown = [...files.values()].filter(f => !f.hidden && !(f.trashed && query.get('q') === 'trashed = false'));
    const from = Number(query.get('pageToken') ?? 0);
    const to = from + Math.min(drive.pageSize, Number(query.get('maxResults') ?? 100));
    return json(200, {
      items: shown.slice(from, to).map(f => ({
        id: f.id, title: f.title, mimeType: f.mimeType, modifiedDate: f.revisions.at(-1).modifiedDate,
        fileSize: String(f.size ?? f.revisions.at(-1).text.length),
      })),
      ...(to < shown.length && { nextPageToken: String(to) }),
    });
  }

  function answer(call) {
    const url = new URL(call.url);
    if (url.origin !== 'https://www.googleapis.com') throw new Error(`Unexpected host ${url.origin}`);
    if (call.headers.Authorization !== `Bearer ${drive.token}`) return refuse(401, 'authError');
    const path = url.pathname;
    if (path === '/drive/v2/files/generateIds') return json(200, { ids: [`new-${next += 1}`] });
    if (path === '/drive/v2/files' && call.method === 'GET') return list(url.searchParams);
    if (path === '/upload/drive/v2/files' && call.method === 'POST') {
      const { meta, text } = parts(call);
      if (files.has(meta.id)) return refuse(409, 'fileIdInUse');
      const file = drive.add(meta.id, meta.title, text);
      return drive.after(call) ?? json(200, { id: file.id, title: file.title, headRevisionId: file.revisions.at(-1).id });
    }
    const [, api, id, revisions, revision] = /^(?:\/upload)?\/drive\/(v\d)\/files\/([^/]+)(?:\/(revisions)(?:\/([^/]+))?)?$/.exec(path) ?? [];
    const file = files.get(id);
    if (!file || file.hidden) return refuse(404, 'notFound');
    if (call.method === 'PUT') {
      if (!drive.ignoreMatch && call.headers['If-Match'] !== `"${file.etag}"`) return refuse(412, 'conditionNotMet');
      const { meta, text } = parts(call);
      file.title = meta.title;
      const written = drive.write(id, text);
      return drive.after(call) ?? json(200, { id, title: file.title, headRevisionId: written.id });
    }
    // The two versions of the API name revisions differently here, so mixing them shows.
    if (revisions && api === 'v3') return json(200, { revisions: file.revisions.map(r => ({ id: `v3-${r.id}` })) });
    if (revisions && !revision) {
      return json(200, { items: file.revisions.filter(r => !drive.unlisted.has(r.id)).map(({ text, ...rest }) => rest) });
    }
    if (revision) {
      const found = file.revisions.find(r => r.id === revision);
      if (!found) return refuse(404, 'notFound');
      if (call.method === 'PATCH') {
        found.pinned = JSON.parse(call.body).pinned;
        return json(200, {});
      }
      return { status: 200, body: found.text };
    }
    if (url.searchParams.get('alt') === 'media') {
      // Real Drive may count a download as a change to the file's details, and so to its ETag.
      file.etag += 1;
      return { status: 200, body: drive.text(id) };
    }
    const headRevisionId = file.revisions.at(-1).id;
    return json(200, api === 'v2'
      ? { id, title: file.title, etag: `"${file.etag}"`, headRevisionId, mimeType: file.mimeType,
        fileSize: String(file.size ?? drive.text(id).length), labels: { trashed: file.trashed } }
      : { id, headRevisionId: `v3-${headRevisionId}` });
  }
  return drive;
}

// Google's sign-in object.
export function fakeGoogle({ token = 'token-1', scope } = {}) {
  const google = {
    asked: 0, revoked: [], answer: null,
    accounts: { oauth2: {
      initTokenClient: options => ({
        requestAccessToken() {
          google.asked += 1;
          google.options = options;
          if (google.answer) google.answer(options);
          else options.callback({ access_token: token, expires_in: 3600, scope: scope ?? options.scope });
        },
      }),
      revoke: (value, done) => { google.revoked.push(value); done?.(); },
    } },
  };
  return google;
}
