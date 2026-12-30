// A pretend Google Drive (API version 2) and sign-in object: files with revisions and ETags, answering the calls
// app/js/drive.js makes. It never reaches the network. Invented data only.

const json = (status, value) => ({ status, body: JSON.stringify(value) });
const refuse = (status, reason) => json(status, { error: { message: `fake ${reason}`, errors: [{ reason }] } });

export function fakeDrive() {
  const files = new Map();
  let next = 0;
  let clock = Date.UTC(2026, 2, 1);
  const drive = {
    files,
    calls: [],
    token: 'token-secret-1',
    offline: false,
    // Set to make If-Match count for nothing, as if Google did not enforce it.
    ignoreMatch: false,
    // Called before each request; return a response to give that one instead. Status 0 is a dropped connection.
    before: () => null,
    // Called after a write has taken effect; return a response to replace the real answer.
    after: () => null,
    add(id, title, text, extra = {}) {
      files.set(id, { id, title, mimeType: 'application/json', trashed: false, etag: 0, revisions: [], ...extra });
      drive.write(id, text);
      return files.get(id);
    },
    // Someone else saves the file.
    write(id, text) {
      const file = files.get(id);
      file.etag += 1;
      file.revisions.push({
        id: `rev-${next += 1}`, text, modifiedDate: new Date(clock += 60000).toISOString(), pinned: false,
      });
      return file.revisions.at(-1);
    },
    text: id => files.get(id).revisions.at(-1).text,
    only: () => [...files.values()][0],
    puts: () => drive.calls.filter(c => c.method === 'PUT'),
    fetch: async (url, init = {}) => {
      const call = { method: init.method ?? 'GET', url, headers: init.headers ?? {}, body: init.body };
      drive.calls.push(call);
      if (drive.offline) throw new TypeError('Failed to fetch');
      const { status, body } = drive.before(call) ?? answer(call);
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

  function answer(call) {
    const url = new URL(call.url);
    if (url.origin !== 'https://www.googleapis.com') throw new Error(`Unexpected host ${url.origin}`);
    if (call.headers.Authorization !== `Bearer ${drive.token}`) return refuse(401, 'authError');
    const path = url.pathname;
    if (path === '/drive/v2/files/generateIds') return json(200, { ids: [`new-${next += 1}`] });
    if (path === '/drive/v2/files' && call.method === 'GET') {
      return json(200, {
        items: [...files.values()].filter(f => !f.trashed).map(f => ({
          id: f.id, title: f.title, mimeType: f.mimeType, modifiedDate: f.revisions.at(-1).modifiedDate,
          fileSize: String(f.revisions.at(-1).text.length),
        })),
      });
    }
    if (path === '/upload/drive/v2/files' && call.method === 'POST') {
      const { meta, text } = parts(call);
      if (files.has(meta.id)) return refuse(409, 'fileIdInUse');
      const file = drive.add(meta.id, meta.title, text);
      return drive.after(call) ?? json(200, { id: file.id, title: file.title, headRevisionId: file.revisions.at(-1).id });
    }
    const [, id, revisions, revision] = /^(?:\/upload)?\/drive\/v2\/files\/([^/]+)(?:\/(revisions)(?:\/([^/]+))?)?$/
      .exec(path) ?? [];
    const file = files.get(id);
    if (!file) return refuse(404, 'notFound');
    if (call.method === 'PUT') {
      if (!drive.ignoreMatch && call.headers['If-Match'] !== `"${file.etag}"`) return refuse(412, 'conditionNotMet');
      const written = drive.write(id, parts(call).text);
      return drive.after(call) ?? json(200, { id, title: file.title, headRevisionId: written.id });
    }
    if (revisions && !revision) return json(200, { items: file.revisions.map(({ text, ...rest }) => rest) });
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
    return json(200, {
      id, title: file.title, etag: `"${file.etag}"`, headRevisionId: file.revisions.at(-1).id, mimeType: file.mimeType,
      fileSize: String(drive.text(id).length), labels: { trashed: file.trashed },
    });
  }
  return drive;
}

export function fakeGoogle(drive) {
  const google = {
    asked: 0,
    // Set to answer a sign-in some other way.
    answer: null,
    accounts: { oauth2: {
      initTokenClient: options => ({
        requestAccessToken() {
          google.asked += 1;
          google.clientId = options.client_id;
          google.scope = options.scope;
          if (google.answer) google.answer(options);
          else options.callback({ access_token: drive.token, expires_in: 3600, scope: options.scope });
        },
      }),
    } },
  };
  return google;
}
