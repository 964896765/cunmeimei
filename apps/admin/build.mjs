import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, '../../backend/admin');
const output = join(here, 'dist/admin');
const markup = await readFile(join(source, 'index.html'), 'utf8');
const assetReference = /((?:src|href)="\/admin\/)([a-z][a-z-]*\.(?:css|js|png|webp))(?:\?[^"#]*)?"/g;
const assets = [...new Set([...markup.matchAll(assetReference)].map(([, ,name]) => name))];
if (!assets.includes('accounts.js') || !assets.includes('app.js') || !assets.includes('app.css')) {
  throw Error('The administration entry point is missing an asset');
}
await mkdir(output, {recursive:true});
const versions = new Map(await Promise.all(assets.map(async name => {
  const bytes = await readFile(join(source, name));
  await writeFile(join(output, name), bytes);
  return [name, createHash('sha256').update(bytes).digest('hex').slice(0, 16)];
})));
await writeFile(join(output, 'index.html'), markup.replace(assetReference, (match, prefix, name) =>
  /\.(?:css|js)$/.test(name) ? `${prefix}${name}?v=${versions.get(name)}"` : match));
console.log(`Built the administration website in ${join(here, 'dist')}`);
