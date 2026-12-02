import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '../..');
const dst = join(root, 'artifacts', 'runtime');
const kitPath = join(repo, 'Engine/artifacts/engine-0.2.4/g06/qualification-final/last-lantern-kit.tar.gz');
const uiPath = join(repo, 'UI/.artifacts/packages/haiyue-ui-0.2.3.tgz');
const { values } = parseArgs({ options: { kit: { type: 'string' }, ui: { type: 'string' }, cache: { type: 'string' }, offline: { type: 'boolean' } } });
const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const kit = resolve(values.kit ?? kitPath);
const ui = resolve(values.ui ?? uiPath);
const kitHash = await sha(kit);
if (kitHash !== '6215e216b2f21203ccb1719b80a8aeea1e54fa4f1fe0845bb7b3f6c9f8cf08f1') {
  throw new Error('The authoring kit does not match the verified G06 delivery.');
}
const uiHash = await sha(ui);
if (uiHash !== '8e11f7de34f83772b24048205c88a57084e320d304f7819059992d32d7e0f79a') {
  throw new Error('The UI package does not match the selected @haiyue/ui@0.2.3 delivery.');
}
const receipt = join(dst, 'prepared.json');
try {
  const existing = JSON.parse(await readFile(receipt, 'utf8'));
  if (existing.kit === kitHash && existing.ui === uiHash) {
    await access(join(dst, 'node_modules/@haiyue/ui/dist/button.js'));
    console.log('Authoring and UI packages are ready.');
    process.exit(0);
  }
} catch { /* Prepare a new local package set. */ }
await mkdir(dst, { recursive: true });
execFileSync('tar', ['-xf', kit, '-C', dst, 'package.json', 'package-lock.json', 'vendor', 'tools/author.mjs'], { stdio: 'inherit' });
await copyFile(ui, join(dst, 'vendor/ui-0.2.3.tgz'));
const cli = process.env.npm_execpath ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const npmArgs = ['ci', '--ignore-scripts', '--no-audit', '--no-fund'];
if (values.cache) npmArgs.push('--cache', resolve(values.cache));
if (values.offline) npmArgs.push('--offline');
execFileSync(process.execPath, [cli, ...npmArgs], { cwd: dst, stdio: 'inherit' });
const uiTemp = join(dst, 'ui-package');
await mkdir(uiTemp, { recursive: true });
execFileSync('tar', ['-xf', join(dst, 'vendor/ui-0.2.3.tgz'), '-C', uiTemp], { stdio: 'inherit' });
const uiManifest = JSON.parse(await readFile(join(uiTemp, 'package/package.json'), 'utf8'));
if (uiManifest.name !== '@haiyue/ui' || uiManifest.version !== '0.2.3' || Object.keys(uiManifest.dependencies ?? {}).length) {
  throw new Error('Expected the standalone @haiyue/ui@0.2.3 package.');
}
await rename(join(uiTemp, 'package'), join(dst, 'node_modules/@haiyue/ui'));
await writeFile(receipt, JSON.stringify({ kit: kitHash, ui: uiHash }, null, 2) + '\n');
console.log('Authoring kit, Engine/Extensions and @haiyue/ui@0.2.3 are ready.');
