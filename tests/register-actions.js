// Exercise the save bar's dialog handlers directly when a readable register has no menu shortcut.
import { createSaveUI } from '../app/js/ui/savebar.js';

export function registerActions({ saving, env, root, downloads, Channel }) {
  const refresh = () => new Channel().postMessage('changed');
  const ui = createSaveUI({
    saving, env, data: () => null, reload: refresh, left: refresh,
    download: (text, name) => downloads.push({ text, name }),
  });
  root.append(ui.said);
  return ui;
}
