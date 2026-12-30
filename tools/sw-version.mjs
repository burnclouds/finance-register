// Writes the list of files and the version into app/sw.js. Run after any change in app/: node tools/sw-version.mjs
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const app = new URL('../app/', import.meta.url);
// Served with the app but never asked for by the page. tests/sw.test.js holds the same list.
const NOT_SHIPPED = ['sw.js', 'drive-config.json', 'kit/KIT_HASH', 'kit/KIT_VERSION'];

const walk = dir => readdirSync(new URL(dir, app)).flatMap(name => {
  const path = `${dir}${name}`;
  return statSync(new URL(path, app)).isDirectory() ? walk(`${path}/`) : [path];
});
const shipped = walk('').filter(path => !NOT_SHIPPED.includes(path)).sort();

const hash = createHash('sha256');
for (const path of shipped) hash.update(path).update('\0').update(readFileSync(new URL(path, app)));
const version = hash.digest('hex').slice(0, 12);

const file = new URL('sw.js', app);
const before = readFileSync(file, 'utf8');
const listed = [...before.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(found => found[1]);
const list = ['./', ...shipped].map(path => `  '${path}',\n`).join('');
writeFileSync(file, before
  .replace(/const VERSION = '[^']*';/, () => `const VERSION = '${version}';`)
  .replace(/const FILES = \[[\s\S]*?\];/, () => `const FILES = [\n${list}];`));

for (const path of shipped.filter(one => !listed.includes(one))) console.log(`added: ${path}`);
for (const path of listed.filter(one => one !== './' && !shipped.includes(one))) console.log(`removed: ${path}`);
console.log(`version: ${version}`);
