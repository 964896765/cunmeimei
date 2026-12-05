import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, '../../backend/admin');
const output = join(here, 'dist/admin');
const markup = await readFile(join(source, 'index.html'), 'utf8');
const assets = [...new Set([...markup.matchAll(/(?:src|href)="\/admin\/([a-z][a-z-]*\.(?:css|js|png))"/g)].map(([,name]) => name))];
if (!assets.includes('accounts.js') || !assets.includes('app.js') || !assets.includes('app.css')) {
  throw Error('The administration entry point is missing an asset');
}
await mkdir(output, {recursive:true});
await Promise.all(['index.html', ...assets].map(name => copyFile(join(source, name), join(output, name))));
console.log(`Built the administration website in ${join(here, 'dist')}`);
