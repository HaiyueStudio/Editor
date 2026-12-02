import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EditorHistoryService } from '@haiyue/editor-platform';

const manifest = 'story.json';
const metadata = '.visual-novel-editor.json';
const draftFile = '.visual-novel-editor.draft.json';
const journalFile = '.visual-novel-editor.save.json';
const layoutTemplate = { scenes: {} };
const hash = bytes => bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
export const encode = value => JSON.stringify(value, null, 2) + '\n';
export const own = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;
export function inside(base, target) {
  const offset = relative(base, target);
  return !isAbsolute(offset) && offset !== '..' && !offset.startsWith('..' + sep);
}
export function relativeFile(path) {
  if (typeof path !== 'string' || !path || /[\\:\0]/u.test(path) ||
      path.split('/').some(part => part === '.' || part === '..' || !part)) throw new Error('Expected a project-relative file.');
  return path;
}
async function localFile(root, name) {
  const path = await realpath(join(root, relativeFile(name)));
  if (!inside(root, path) || !(await stat(path)).isFile()) throw new Error('File is outside the project or unavailable: ' + name);
  return path;
}
export async function readAsset(root, name) { return localFile(root, name); }
const solidId = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,95}$/u;
export function identifier(id) {
  if (typeof id !== 'string' || !solidId.test(id) || ['constructor', 'prototype', '__proto__'].includes(id)) throw new Error('Invalid identifier.');
  return id;
}
const readOptional = path => {
  try { return readFileSync(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};
function writableFile(root, name) {
  const path = join(root, relativeFile(name));
  if (!inside(root, realpathSync(dirname(path)))) throw new Error('The file parent is outside the project: ' + name);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || !inside(root, realpathSync(path)))) throw new Error('Expected an ordinary project file: ' + name);
  return path;
}
function atomicFile(path, bytes) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, bytes, { encoding: 'utf8', flag: 'wx' });
    renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); }
}
async function recoverSave(root) {
  const location = writableFile(root, journalFile);
  const saved = readOptional(location);
  if (saved === null) return;
  const { entries } = JSON.parse(saved);
  if (!Array.isArray(entries) || entries.length > 512) throw new Error('Invalid save journal.');
  const work = [];
  for (const entry of entries) {
    // A journal may only restore clearly identifiable versions of authoring files.
    const name = relativeFile(entry.name);
    const path = writableFile(root, name);
    if (!name.endsWith('.json') || [journalFile, draftFile].includes(name) ||
        ![entry.before, entry.after].every(value => typeof value === 'string' || value === null)) throw new Error('Invalid file in the save journal.');
    const current = readOptional(path);
    if (![hash(entry.before), hash(entry.after)].includes(hash(current))) throw new Error('An external edit prevents automatic save recovery.');
    work.push({ path, before: entry.before });
  }
  for (const { path, before } of work) {
    if (before === null) rmSync(path, { force: true });
    else atomicFile(path, before);
  }
  rmSync(location);
}
export async function openProject(path, permittedRoots) {
  const chosen = await realpath(path);
  const selected = (await stat(chosen)).isDirectory()
    ? existsSync(join(chosen, manifest)) ? join(chosen, manifest) : join(chosen, 'project', manifest)
    : chosen;
  const file = await realpath(selected);
  if (file.split(sep).at(-1).toLowerCase() !== manifest ||
      !permittedRoots.some(base => inside(base, chosen) && inside(base, file))) throw new Error('Choose an authorized story.json or project directory.');
  const root = dirname(file);
  await recoverSave(root);
  const buffers = new Map();
  const json = async name => {
    const raw = await readFile(await localFile(root, name), 'utf8');
    buffers.set(name, raw);
    return JSON.parse(raw);
  };
  const story = await json(manifest);
  if (story.schemaVersion !== 1 || !Array.isArray(story.chapters) || !story.locales) throw new Error('Unsupported visual novel authoring format.');
  const chapters = {};
  for (const name of story.chapters) {
    const data = await json(name);
    if (!data.nodes || own(chapters, identifier(data.id))) throw new Error('Chapter is missing nodes or has a duplicate ID.');
    chapters[data.id] = { name, data };
  }
  const locales = {};
  for (const [id, name] of Object.entries(story.locales)) {
    const data = await json(name);
    if (!data.messages) throw new Error('Language file is missing messages.');
    locales[identifier(id)] = { name, data };
  }
  let layout = structuredClone(layoutTemplate);
  if (existsSync(join(root, metadata))) layout = await json(metadata);
  else buffers.set(metadata, null);
  return new Project(root, { story, chapters, locales, layout }, buffers);
}
function sourceFiles(state) {
  return new Map([
    [manifest, state.story],
    ...Object.values(state.chapters).map(file => [file.name, file.data]),
    ...Object.values(state.locales).map(file => [file.name, file.data]),
    [metadata, state.layout],
  ]);
}
const fingerprints = files => Object.fromEntries([...files].map(([name, bytes]) => [name, hash(bytes)]));
class Project {
  constructor(root, state, buffers) {
    this.root = root;
    this.identity = Object.freeze({ id: randomUUID(), kind: 'haiyue.visual-novel', name: state.story.title ?? state.story.id });
    this.state = state;
    this.saved = state;
    this.buffers = buffers;
    this.revision = 1;
    this.savedRevision = 1;
    this.listeners = new Set();
    this.history = new EditorHistoryService();
    this.recovery = null;
    const raw = readOptional(writableFile(root, draftFile));
    if (raw) {
      try {
        const draft = JSON.parse(raw);
        if (encode(draft.base) === encode(fingerprints(buffers))) this.recovery = draft.state;
        else this.recovery = 'conflict';
      } catch { this.recovery = 'conflict'; }
    }
  }
  subscribe(listener) { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  emit() { for (const listener of this.listeners) listener(); }
  serialize() { return null; }
  markSaved() { this.savedRevision = this.revision; this.saved = this.state; }
  dispose() { this.listeners.clear(); this.history.dispose(); }
  get dirty() { return this.state !== this.saved; }
  change(next) {
    const path = writableFile(this.root, draftFile);
    if (next === this.saved) rmSync(path, { force: true });
    else atomicFile(path, encode({ base: fingerprints(this.buffers), state: next }));
    this.state = next;
    this.revision++;
    if (!this.dirty) this.savedRevision = this.revision;
    this.emit();
  }
  commit(next, label) {
    const previous = this.state;
    const size = encode(next).length + encode(previous).length;
    this.history.runAtomic(() => this.history.execute({
      label, estimatedBytes: size,
      execute: () => this.change(next), undo: () => this.change(previous), redo: () => this.change(next),
    }));
  }
  prepareSave() {
    const saved = sourceFiles(this.saved);
    const entries = [];
    for (const [name, value] of sourceFiles(this.state)) {
      relativeFile(name);
      if (encode(saved.get(name)) === encode(value)) continue;
      const path = writableFile(this.root, name);
      const before = readOptional(path);
      if (hash(before) !== hash(this.buffers.get(name) ?? null)) throw new Error('External edit detected. Reload the document before saving: ' + name);
      entries.push({ name, before, after: encode(value) });
    }
    return entries;
  }
  save(entries) {
    const journal = writableFile(this.root, journalFile);
    for (const entry of entries) {
      if (hash(readOptional(writableFile(this.root, entry.name))) !== hash(entry.before)) throw new Error('External edit detected: ' + entry.name);
    }
    if (entries.length) {
      atomicFile(journal, encode({ entries }));
      const committed = [];
      try {
        for (const entry of entries) {
          atomicFile(join(this.root, entry.name), entry.after);
          committed.push(entry);
        }
        rmSync(journal);
      } catch (error) {
        for (const entry of committed.reverse()) {
          const path = join(this.root, entry.name);
          if (entry.before === null) rmSync(path, { force: true });
          else atomicFile(path, entry.before);
        }
        rmSync(journal, { force: true });
        throw error;
      }
      for (const entry of entries) this.buffers.set(entry.name, entry.after);
    }
    this.markSaved();
    this.recovery = null;
    try { rmSync(join(this.root, draftFile), { force: true }); } catch { /* A stale draft fails its base check on reopening. */ }
    this.emit();
    return entries.map(entry => entry.name);
  }
}
export async function makeProject(path, id, storyTitle, permittedRoots) {
  identifier(id);
  if (typeof storyTitle !== 'string' || !storyTitle.trim() || storyTitle.length > 240) throw new Error('Enter a project title.');
  const target = resolve(path);
  const parent = await realpath(dirname(target));
  if (!permittedRoots.some(base => inside(base, parent) && inside(base, target))) throw new Error('Choose a location within the authorized project roots.');
  await mkdir(target);
  const story = { schemaVersion: 1, id, version: '1', start: 'chapter/start', variables: {},
    chapters: ['chapter.json'], defaultLocale: 'zh-Hans', locales: { 'zh-Hans': 'zh-Hans.json' },
    assets: {}, presets: {}, actions: [], routes: { main: { locale: 'zh-Hans', steps: [] } } };
  const chapter = { id: 'chapter', nodes: {
    start: { type: 'dialogue', lineId: 'start', textKey: 'start', next: 'end' },
    end: { type: 'end', lineId: 'end', textKey: 'end', ending: 'complete' },
  } };
  await Promise.all([
    writeFile(join(target, manifest), encode(story), { flag: 'wx' }),
    writeFile(join(target, 'chapter.json'), encode(chapter), { flag: 'wx' }),
    writeFile(join(target, 'zh-Hans.json'), encode({ schemaVersion: 1, locale: 'zh-Hans', messages: { start: '第一句对白', end: '故事完' } }), { flag: 'wx' }),
    writeFile(join(target, metadata), encode({ title: storyTitle, scenes: {} }), { flag: 'wx' }),
  ]);
  return openProject(target, permittedRoots);
}
export { sourceFiles };
