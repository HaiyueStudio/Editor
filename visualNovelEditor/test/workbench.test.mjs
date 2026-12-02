import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { createWorkbench } from '../src/operations.mjs';

const home = resolve(import.meta.dirname, '..');
const workspace = resolve(home, '../..');
const example = process.env.VN_TEST_PROJECT ?? join(workspace, '霜月-视觉小说/project');
const artifactRoot = join(home, 'artifacts');
const dist = join(home, 'dist');
const read = async path => JSON.parse(await readFile(path, 'utf8'));

test('authoring, rejection, revision conflicts, recovery, shots, and actual Web package', async t => {
  await mkdir(artifactRoot, { recursive: true });
  const root = await mkdtemp(join(artifactRoot, 'workbench-test-'));
  const source = join(root, 'story');
  await cp(example, source, { recursive: true });
  const views = new Map();
  let app = createWorkbench({ work: root, roots: [root], dist, views });
  t.after(async () => { app.platform.dispose(); await rm(root, { recursive: true, force: true }); });
  let active = await app.open(source);
  const invoke = async (operation, params = {}, expectedRevision) => app.platform.operations.execute({
    apiVersion: '1', requestId: crypto.randomUUID(), operation, params, documentId: active.identity.id,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
  });
  async function value(...args) {
    const result = await invoke(...args);
    assert.equal(result.status, 'completed', JSON.stringify(result.error));
    return result.value;
  }
  const find = ref => value('vn.story.read', { chapter: ref.split('/')[0], ref }).then(result => result.items[0]);
  const edit = (edits, revision = app.active.revision) => value('vn.story.apply', { edits }, revision);

  assert.equal(active.chapters[0].nodes, 55);
  for (const route of active.routeNames) {
    const { status, preview } = await value('vn.route.run', { route });
    assert.equal(status, 'ready', route);
    assert.ok(preview.ending, route);
    assert.equal(preview.variables.sawInfant, route.endsWith('-watch'), route);
  }
  const initial = await find('prologue/baby-cover');
  const changed = '阿贝尔看见一只小脚露在襁褓外。';
  const text = { kind: 'text', key: initial.node.textKey, locale: 'zh-Hans', text: changed };
  assert.equal((await edit([text])).applied, true);
  assert.equal((await find(initial.ref)).text, changed);
  assert.equal((await invoke('vn.story.apply', { edits: [text] }, 1)).error.code, 'REVISION_CONFLICT');
  const before = app.active.revision;
  const bad = await edit([{ kind: 'node.update', ref: initial.ref, patch: { next: 'missing-target' } }, { ...text, text: '不能写入' }]);
  assert.equal(bad.applied, false);
  assert.ok(bad.diagnostics.some(item => item.path.includes('next')));
  assert.equal(app.active.revision, before);
  assert.equal((await find(initial.ref)).text, changed);
  await value('vn.history.undo', {}, app.active.revision);
  assert.equal((await find(initial.ref)).text, initial.text);
  await value('vn.history.redo', {}, app.active.revision);
  assert.equal((await find(initial.ref)).text, changed);
  const { files } = await value('vn.project.save', {}, app.active.revision);
  assert.deepEqual(files, ['zh-Hans.json']);
  assert.equal((await read(join(source, files[0]))).messages[initial.node.textKey], changed);

  const chapter = { kind: 'chapter.add', id: 'river', anchor: initial.ref, title: '河堤' };
  assert.equal((await edit([chapter])).applied, true);
  assert.equal((await find(initial.ref)).node.next, 'river/start');
  assert.ok((await value('vn.story.targets')).items.some(item => item.ref === 'river/start'));
  assert.equal((await value('vn.route.run', { route: 'late-search-watch', line: 'river.start' })).preview.nodeId, 'river/start');
  app.platform.dispose();
  app = createWorkbench({ work: root, roots: [root], dist, views });
  active = await app.open(source);
  assert.equal(active.recovery, 'available');
  await value('vn.project.recover', {}, active.revision);
  assert.equal((await find('river/start')).text, '河堤');
  const shot = await value('vn.play.open', { mode: 'shot', route: 'late-search-watch', line: 'baby-cover' });
  const scene = views.get(shot.url.split('/')[2]);
  assert.deepEqual(scene.compiled.definition.cues['editor-preview/view'][0][0].slots.map(slot => slot.assetId), ['river', 'cinders']);
  const output = await value('vn.project.export');
  assert.match(await readFile(join(output.directory, 'index.html'), 'utf8'), /player\.js/);
  assert.equal((await read(join(output.directory, 'compiled.json'))).definition.narrative.nodes[initial.ref].next, 'river/start');
  assert.deepEqual(await readFile(join(output.directory, 'project/assets/river.hya.json')), await readFile(join(source, 'assets/river.hya.json')));

  await writeFile(join(source, 'zh-Hans.json'), '{}\n');
  const external = await invoke('vn.project.save', {}, app.active.revision);
  assert.notEqual(external.status, 'completed');
  assert.equal(await readFile(join(source, 'zh-Hans.json'), 'utf8'), '{}\n');
});

test('create a playable project from the template', async t => {
  await mkdir(artifactRoot, { recursive: true });
  const root = await mkdtemp(join(artifactRoot, 'new-story-test-'));
  const app = createWorkbench({ work: root, roots: [root], dist, views: new Map() });
  t.after(async () => { app.platform.dispose(); await rm(root, { recursive: true, force: true }); });
  const { identity } = await app.create(join(root, 'new'), 'new-story', '新故事');
  const result = await app.platform.operations.execute({ apiVersion: '1', requestId: 'validate-template',
    documentId: identity.id, operation: 'vn.project.validate', params: {} });
  assert.equal(result.status, 'completed', JSON.stringify(result));
  assert.equal(result.value.status, 'ready', JSON.stringify(result.value));
});

test('MCP edits through the same RPC and history, with stale and read-only writes rejected', async t => {
  await mkdir(artifactRoot, { recursive: true });
  const root = await mkdtemp(join(artifactRoot, 'mcp-test-'));
  const editor = spawn(process.execPath, [join(home, 'src/server.mjs'), '--empty', '--port', '0', '--root', root, '--work', root], { windowsHide: true });
  const children = [editor];
  t.after(async () => {
    for (const child of children.toReversed()) {
      if (child.exitCode === null && child.signalCode === null) {
        const done = new Promise(resolve => child.once('exit', resolve));
        child.kill();
        await done;
      }
    }
    await rm(root, { recursive: true, force: true });
  });
  const output = createInterface({ input: editor.stdout });
  const line = await new Promise((resolve, reject) => {
    editor.stderr.once('data', data => reject(new Error(String(data))));
    editor.once('exit', code => reject(new Error('Editor exit ' + code)));
    output.once('line', resolve);
  });
  assert.match(line, /127\.0\.0\.1:/);
  const pointer = join(root, 'editor.json');
  const { url, token } = await read(pointer);
  const post = async (path, data) => (await fetch(url + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token },
    body: JSON.stringify(data) })).json();
  await post('/project', { mode: 'new', id: 'rpc-story', title: '调用验收', path: join(root, 'new') });
  function client(...args) {
    const tool = spawn(process.execPath, [join(workspace, 'VisualNovelMcp/server.mjs'), '--endpoint', pointer, ...args], { windowsHide: true });
    children.push(tool);
    const interfaceLines = createInterface({ input: tool.stdout });
    const responses = interfaceLines[Symbol.asyncIterator]();
    let id = 1;
    return async (method, params) => {
      tool.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }) + '\n');
      const item = await responses.next();
      assert.equal(item.done, false);
      const result = JSON.parse(item.value);
      assert.ok(result.result, JSON.stringify(result));
      return result.result;
    };
  }
  const readOnly = client();
  const readWrite = client('--write');
  for (const call of [readOnly, readWrite]) assert.equal((await call('initialize', { protocolVersion: '2025-06-18' })).protocolVersion, '2025-06-18');
  assert.equal((await readOnly('tools/list')).tools.some(tool => tool.name === 'vn_story_apply'), false);
  assert.equal((await readOnly('tools/call', { name: 'vn_story_apply', arguments: {} })).isError, true);
  const document = (await readWrite('tools/call', { name: 'vn_project_query', arguments: {} })).structuredContent;
  const args = { expectedRevision: document.revision, edits: [{ kind: 'text', locale: 'zh-Hans', key: 'start', text: '由工具改写。' }] };
  const applied = await readWrite('tools/call', { name: 'vn_story_apply', arguments: args });
  assert.equal(applied.structuredContent.applied, true, JSON.stringify(applied.structuredContent));
  assert.equal((await readWrite('tools/call', { name: 'vn_story_apply', arguments: args })).structuredContent.code, 'REVISION_CONFLICT');
  assert.equal((await post('/status', {})).history.canUndo, true);
  assert.equal((await readOnly('tools/call', { name: 'vn_story_read', arguments: {} })).structuredContent.items[0].text, '由工具改写。');
  await post('/project', { mode: 'new', id: 'other-story', title: '另一项目', path: join(root, 'other') });
  assert.equal((await readWrite('tools/call', { name: 'vn_project_query', arguments: {} })).isError, true);
});
