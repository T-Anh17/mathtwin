// Frozen six-pair val-dev staging for matched eval:mvp. No sealed-directory fallback.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSplit } from './src/data-policy.ts';

if (process.argv.length !== 2) throw new Error('Val-dev roots are fixed; no input overrides');
const here = dirname(fileURLToPath(import.meta.url));
const split = JSON.parse(await readFile(join(here, 'split.json'), 'utf8')); assertSplit(split);
const destination = resolve('D:/work_place/mathtwin-train/lo-8.3/val-pairs');
const allowed = await realpath(split.allowedRoot);
await mkdir(destination, { recursive: true });
const existing = await readdir(destination);
if (existing.some((id) => !split.valDev.includes(id))) throw new Error('Staging directory contains unexpected entries');
const hashes = [];
for (const id of split.valDev) {
  const source = await realpath(join(allowed, id));
  if (!source.toLowerCase().startsWith(allowed.toLowerCase() + sep)) throw new Error('Source escaped val-dev root');
  const names = (await readdir(source)).filter((name) => /^(?:bai|de)-\d+\.(?:jpg|jpeg|png)$/iu.test(name)
    || ['truth.json', 'lines.json', 'ket-qua-giao-vien.json', 'meta.json', 'work.json'].includes(name));
  const folder = join(destination, id);
  await mkdir(folder, { recursive: true });
  if ((await readdir(folder)).some((name) => !names.includes(name))) throw new Error('Unexpected staged file');
  for (const name of names) {
    const file = await realpath(join(source, name));
    if (!file.toLowerCase().startsWith(allowed.toLowerCase() + sep)) throw new Error('Source file escaped val-dev root');
    await copyFile(file, join(folder, name));
    const hash = createHash('sha256').update(await readFile(file)).digest('hex');
    if (hash !== createHash('sha256').update(await readFile(join(folder, name))).digest('hex')) throw new Error('Staging copy differs');
    hashes.push({ id, file: name, sha256: hash });
  }
}
await writeFile(resolve(destination, '../val-input-hashes.json'), JSON.stringify({ source: allowed, destination, ids: split.valDev, hashes }, null, 2));
console.log(JSON.stringify({ destination, pairs: split.valDev.length, files: hashes.length }));
