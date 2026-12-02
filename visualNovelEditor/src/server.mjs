import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { access, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createWorkbench } from './operations.mjs';
import { readAsset } from './project.mjs';

const home = resolve(import.meta.dirname, '..');
const workspace = resolve(home, '../..');
const { values } = parseArgs({ options: {
  port: { type: 'string' }, project: { type: 'string' }, root: { type: 'string', multiple: true },
  empty: { type: 'boolean' }, work: { type: 'string' }, open: { type: 'boolean' },
} });
const port = Number(values.port ?? 4185);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid local port.');
const work = resolve(values.work ?? join(home, 'artifacts', 'workspace'));
const dist = join(home, 'dist');
await mkdir(work, { recursive: true });
await access(join(dist, 'app.js'));
const roots = await Promise.all((values.root?.length ? values.root : [workspace]).map(root => realpath(root)));
const views = new Map();
const editor = createWorkbench({ work, roots, dist, views });
if (!values.empty) {
  if (values.project) await editor.open(values.project);
  else {
    try { await editor.open(join(workspace, '霜月-视觉小说/project')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
const token = randomBytes(32).toString('hex');
const descriptor = join(work, 'editor.json');
let owner = Promise.resolve();
let origin;
const extensions = new Map(Object.entries({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.webm': 'video/webm', '.svg': 'image/svg+xml',
}));
function send(response, status, data, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  response.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}
async function body(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 1024 * 1024) throw new Error('Request is too large.');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
const publicPages = new Map([['/', 'index.html'], ['/style.css', 'style.css'], ['/app.js', 'app.js']]);
const previewPages = new Map([['', 'player.html'], ['player.js', 'player.js'], ['player.css', 'player.css']]);
function stream(response, path) {
  response.writeHead(200, { 'Content-Type': extensions.get(extname(path).toLowerCase()) ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(path).on('error', () => response.destroy()).pipe(response);
}
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'SAMEORIGIN');
  try {
    if (request.headers.host !== new URL(origin).host ||
        request.headers['sec-fetch-site'] === 'cross-site' || request.headers['sec-fetch-site'] === 'same-site' ||
        (request.headers.origin && request.headers.origin !== origin)) return send(response, 403, { error: 'Local origin required.' });
    const { pathname } = new URL(request.url, origin);
    if (request.method === 'GET') {
      if (publicPages.has(pathname)) return stream(response, join(dist, publicPages.get(pathname)));
      if (pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
      if (pathname === '/connect.js') return send(response, 200, 'export const token=' + JSON.stringify(token) + ';', 'text/javascript');
      const match = /^\/play\/([a-f\d-]{36})\/(.*)$/u.exec(pathname);
      if (match) {
        const [, id, suffix] = match;
        const view = views.get(id);
        if (!view) return send(response, 404, { error: 'Preview has expired.' });
        if (previewPages.has(suffix)) return stream(response, join(dist, previewPages.get(suffix)));
        if (suffix === 'compiled.json') return send(response, 200, view.compiled);
        if (suffix === 'session.json') return send(response, 200, { mode: view.mode, route: view.route, authoring: true });
        if (suffix.startsWith('project/')) {
          const asset = decodeURIComponent(suffix.slice(8));
          if (view.allowedAssets.has(asset)) {
            response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
            return stream(response, await readAsset(view.root, asset));
          }
        }
      }
      return send(response, 404, { error: 'Not found.' });
    }
    if (request.method !== 'POST' || request.headers.authorization !== 'Bearer ' + token) return send(response, 403, { error: 'Editor connection required.' });
    const data = await body(request);
    if (pathname === '/status') return send(response, 200, editor.status());
    if (pathname === '/rpc') {
      const client = request.headers['x-editor-session'] ?? 'browser';
      const result = await editor.platform.rpc.request(client, data);
      return send(response, 200, result);
    }
    if (pathname === '/project') {
      const pending = owner.then(() => data.mode === 'new'
        ? editor.create(data.path, data.id, data.title) : editor.open(data.path));
      owner = pending.catch(() => {});
      return send(response, 200, await pending);
    }
    if (pathname === '/disconnect') {
      await editor.platform.rpc.close(request.headers['x-editor-session'] ?? 'browser');
      return send(response, 200, { status: 'closed' });
    }
    return send(response, 404, { error: 'Not found.' });
  } catch (error) { if (!response.headersSent) send(response, 400, { error: error.message }); }
});
await new Promise((resolveListen, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', resolveListen);
});
origin = 'http://127.0.0.1:' + server.address().port;
await writeFile(descriptor, JSON.stringify({ url: origin, token, pid: process.pid, apiVersion: '1' }) + '\n', { mode: 0o600 });
console.log('视觉小说编辑器 ' + origin);
if (values.open && process.platform === 'win32') {
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', origin], { windowsHide: true }, error => {
    if (error) console.error('请手动在浏览器打开 ' + origin);
  });
}
async function stop() {
  server.close();
  server.closeAllConnections();
  await editor.platform.dispose();
  try {
    const { readFile } = await import('node:fs/promises');
    if (JSON.parse(await readFile(descriptor, 'utf8')).pid === process.pid) await rm(descriptor);
  } catch { /* Closing with an already removed descriptor is safe. */ }
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
