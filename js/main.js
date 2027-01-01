// The page: the store on this device's browser storage, and the app on it.

import { indexedDBBackend, openStore } from '../kit/store.js';
import { APP_ID, manifest } from './schema.js';
import { startApp } from './ui/start.js';
import { applyTheme, themeChoice } from './theme.js';

applyTheme(themeChoice());

const folder = new URL('.', location.href).pathname;
const store = openStore({ manifest, backend: indexedDBBackend({ app: APP_ID, folder }) });

startApp({ root: document.getElementById('app'), store, env: window, folder });
