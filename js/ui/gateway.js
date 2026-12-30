// The one way the screens write. A write can take seconds on a large file, so while one runs the page takes no input,
// but for the part that `keep` names: the "New entry" window stays open for the next entry, and what it submits waits
// its turn.

import { run } from '../register.js';
import { refusal } from '../wording.js';
import { dialog, el } from './dom.js';

// The busy notice gets drawn before the work blocks the page. A hidden tab draws no frames, hence the timer.
const painted = () => new Promise(resolve => {
  const timer = setTimeout(resolve, 100);
  requestAnimationFrame(() => setTimeout(() => {
    clearTimeout(timer);
    resolve();
  }));
});

// Everything on the page but `node` and what it is inside.
function around(node) {
  const found = [];
  for (let one = node; one !== document.body && one.parentElement; one = one.parentElement) {
    found.push(...[...one.parentElement.children].filter(other => other !== one));
  }
  return found;
}

// `register()` is the fileId of the data on show: a write is not applied to any other.
export function createGateway({ store, onData, onReadOnly, onWarnings, onOtherRegister, register = () => null }) {
  // Writes asked for and not yet done, and the last of them.
  let pending = 0;
  let tail = Promise.resolve();
  let finishedAt = 0;
  const notice = el('p', { class: 'busy', role: 'status', hidden: true });

  // A late Enter or space, typed while the page was busy, must not press whatever button now has the focus. The
  // new-entry form takes input all along, so there such a key was meant for it.
  document.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.tagName === 'BUTTON'
      && event.timeStamp < finishedAt && !event.target.closest('form.quick')) event.preventDefault();
  }, true);
  // The new-entry form is emptied before its entry is stored.
  globalThis.addEventListener?.('beforeunload', event => {
    if (pending) event.preventDefault();
  });

  function write(command, input, doing, options) {
    pending += 1;
    const meant = register();
    // Another tab can put another register here before this one hears of it.
    const same = (data, ...rest) => (meant && data.fileId !== meant
      ? { ok: false, code: 'other-register', message: 'The register was changed in another tab, so this was not done.' }
      : command(data, ...rest));
    const done = tail.then(() => perform(same, input, doing, options)).finally(() => { pending -= 1; });
    tail = done.catch(() => {});
    return done;
  }

  // For writes made elsewhere (merging and saving): they take turns with entry writes. The work must not write through
  // this gateway, or it waits for itself.
  function enqueue(work) {
    pending += 1;
    const done = tail.then(work).finally(() => { pending -= 1; });
    tail = done.catch(() => {});
    return done;
  }

  async function perform(command, input, doing = 'Working…', { keep } = {}) {
    const focused = document.activeElement;
    // A modal window escapes what its parent refuses, so it is told too.
    const open = [...document.querySelectorAll('dialog[open]')];
    // A window on top of the part kept takes it with everything else.
    const alone = keep?.isConnected && open.every(box => box === keep);
    const still = (alone ? around(keep) : [document.body, ...open]).filter(node => !node.inert);
    for (const node of still) node.inert = true;
    ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(notice);
    notice.textContent = doing;
    notice.hidden = false;
    let result;
    try {
      await painted();
      result = await run(store, command, input);
    } catch (error) {
      result = { ok: false, code: 'storage', message: `The change was not kept: ${error?.message ?? error}` };
    } finally {
      // Keys pressed while the page was busy are older than this.
      finishedAt = performance.now();
      for (const node of still) node.inert = false;
      notice.hidden = true;
      notice.remove();
      // Only where the focus was lost: someone typing on must not be moved.
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && focused?.isConnected) focused.focus({ preventScroll: true });
    }
    if (result.ok) {
      onData(result.data, result.written);
      if (result.warnings?.length) onWarnings(result.warnings);
    } else if (result.code === 'read-only') {
      onReadOnly();
    } else if (result.code === 'other-register') {
      onOtherRegister?.(result.message);
    }
    return result;
  }

  // As `write`, asking the user wherever the command needs a yes. `describe(result)` gives the lines to show.
  async function writeAsking(command, input, { doing, title, action, describe = () => [], keep }) {
    let result = await write(command, input, doing, { keep });
    while (result.code === 'needs-confirmation') {
      const asked = result;
      const yes = await dialog({
        title, action, danger: true,
        body: [el('p', {}, asked.message), (await describe(asked)).map(line => el('p', { class: 'dropped' }, line))],
      });
      if (!yes) return { ok: false, code: 'cancelled', message: '' };
      result = await write(command, { ...input, confirm: asked.confirm }, doing, { keep });
    }
    return result;
  }

  return {
    write,
    writeAsking,
    enqueue,
    refusal,
    busy: () => pending > 0,
    finishedAt: () => finishedAt,
  };
}
