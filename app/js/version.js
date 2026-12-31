// The app's version, set by hand here and nowhere else. The build ID after it is written by tools/sw-version.mjs.

import { BUILD } from './build.js';

export const APP_VERSION = '0.0.1';
export const versionLine = () => `Version ${APP_VERSION}.${BUILD}`;
