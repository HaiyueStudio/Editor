import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
for (const dir of ['src', 'web', 'scripts', 'test']) {
  for (const file of await readdir(join(root, dir))) {
    if (file.endsWith('.mjs')) execFileSync(process.execPath, ['--check', join(root, dir, file)], { stdio: 'inherit' });
  }
}
