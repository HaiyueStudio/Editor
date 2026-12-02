import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';

const root = resolve(import.meta.dirname, '..');
const runtime = join(root, 'artifacts', 'runtime');
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });
for (const name of ['index.html', 'style.css', 'player.html', 'player.css']) {
  await copyFile(join(root, 'web', name), join(dist, name));
}
await copyFile(join(root, 'web/locale-preview.mjs'), join(runtime, 'locale-preview.mjs'));
for (const name of ['app', 'player']) {
  const source = join(runtime, name + '.mjs');
  await copyFile(join(root, 'web', name + '.mjs'), source);
  const bundle = await rollup({
    input: source,
    external: id => id === '/connect.js',
    plugins: [nodeResolve({ browser: true, rootDir: runtime }), commonjs()],
    onwarn(warning, handler) {
      if (warning.code === 'UNRESOLVED_IMPORT') throw new Error(warning.message);
      handler(warning);
    },
  });
  try { await bundle.write({ file: join(dist, name + '.js'), format: 'es', inlineDynamicImports: true }); }
  finally { await bundle.close(); }
}
