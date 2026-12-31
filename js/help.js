// The help page. It reads no register, so it works before there is one and leaves the app's tab as it is.

import { helpView } from '../kit/helpview.js';
import { HELP } from './helpdata.js';

const view = helpView({ data: HELP, env: window, home: { href: './', label: 'Open the app' }, title: 'Finance Register help',
  example: 'transfer' });
document.getElementById('app').replaceChildren(view.node);
view.show();
