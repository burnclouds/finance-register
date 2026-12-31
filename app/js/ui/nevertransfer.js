// "Never a transfer" for one payer: what it covers is shown before it is saved.

import { addNotTransfer, neverCoverage } from '../nottransfers.js';
import { dialog, el } from './dom.js';

const SHOWN = 10;

// True once the payer is listed.
export async function neverDialog(app, name) {
  await app.reload();
  const found = neverCoverage(app.data(), name);
  const added = await dialog({
    title: 'Never a transfer', action: 'Never a transfer',
    body: [
      el('p', {}, found.key ? `${found.count} ${found.count === 1 ? 'entry' : 'entries'} from this payer will not be `
        + 'suggested as a transfer, now or after later imports.' : 'This has no payee or memo to go by.'),
      el('ul', { class: 'overrides' }, found.payees.slice(0, SHOWN).map(one => el('li', {}, one))),
      found.payees.length > SHOWN && el('p', { class: 'note' }, `and ${found.payees.length - SHOWN} more.`),
      found.tooGeneral && el('p', { class: 'problem' }, 'These words are too general to tell payers apart, so this may '
        + 'cover more than one.'),
      found.marked.length > 0 && el('p', { class: 'note' }, `${found.marked.length} already marked as a transfer stay `
        + 'so. Unmark them under Match transfers.'),
      el('p', { class: 'note' }, 'A transfer you typed, or one from a repeating item, is still offered when you import, '
        + 'so that the money is not counted twice. The list is under Match transfers.'),
    ],
    submit: async say => {
      const result = await app.gateway.write(addNotTransfer, { name, shownKey: found.key }, 'Saving…');
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
  if (added) app.refresh();
  return added;
}
