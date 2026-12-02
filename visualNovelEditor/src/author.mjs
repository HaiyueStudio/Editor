import { execFile } from 'node:child_process';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { encode, readAsset, relativeFile, sourceFiles } from './project.mjs';

const exec = promisify(execFile);
export const runtime = resolve(import.meta.dirname, '../artifacts/runtime');
export async function writeProjectFiles(root, projectRoot, data, shareAssets = false) {
  for (const [name, value] of sourceFiles(data)) {
    const path = join(root, relativeFile(name));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, encode(value), { flag: 'wx' });
  }
  const assets = new Set(Object.values(data.story.assets ?? {}).map(asset => relativeFile(asset.path)));
  for (const name of assets) {
    const source = await readAsset(projectRoot, name);
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    if (shareAssets) {
      try { await link(source, path); continue; }
      catch (error) { if (!['EPERM', 'EACCES', 'EXDEV', 'ENOTSUP'].includes(error.code)) throw error; }
    }
    await copyFile(source, path);
  }
}
export async function author(projectRoot, data, work, action, options = {}) {
  const temporary = await mkdtemp(join(work, 'author-'));
  try {
    let args;
    try { await writeProjectFiles(temporary, projectRoot, data, true); }
    catch (error) {
      if (error.code === 'ENOENT') return { status: 'rejected', diagnostics: [{ code: 'missing-asset', file: 'story.json', path: ['assets'], line: 1, column: 1, message: error.message }] };
      throw error;
    }
    const entry = join(temporary, 'story.json');
    const output = join(temporary, 'compiled.json');
    if (action === 'compile') args = ['compile', entry, '--out', output, '--strict'];
    else if (action === 'preview') args = ['preview', entry, '--route', options.route, ...(options.line ? ['--line', options.line] : [])];
    else args = ['check', entry, ...(options.allowWarnings ? [] : ['--strict'])];
    let stdout;
    try {
      ({ stdout } = await exec(process.execPath, [join(runtime, 'tools/author.mjs'), ...args], {
        cwd: runtime, encoding: 'utf8', signal: options.signal, maxBuffer: 8 * 1024 ** 2, windowsHide: true,
      }));
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      if (error.stdout?.trim().startsWith('{')) return JSON.parse(error.stdout);
      throw new Error((error.stderr?.trim() || error.message).slice(0, 1600));
    }
    const result = JSON.parse(stdout);
    if (action === 'compile' && result.status === 'ready') {
      delete result.output;
      result.compiled = JSON.parse(await readFile(output, 'utf8'));
    }
    return result;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

// Fast visual preview uses the same public player with a one-frame authored scene.
export function shotStory(source, shot) {
  const id = 'editor-preview';
  const nodes = {
    view: { type: 'action', name: 'visualNovel.stage', next: id + '/line' },
    line: { type: 'end', ending: 'preview', textKey: 'editorPreviewText' },
  };
  const locales = structuredClone(source.locales);
  const locale = locales[shot.locale];
  locale.messages.editorPreviewText = shot.text || '场景快照';
  const slots = shot.slots.map(({ transitionId, ...slot }) => slot);
  const definition = { ...source.definition, narrative: {
    schemaVersion: 1, id, version: '1', start: id + '/view', variables: {}, nodes: {
      [id + '/view']: nodes.view, [id + '/line']: nodes.line,
    },
  }, cues: { [id + '/view']: [[{ op: 'show', slots }]] }, replays: {} };
  return { ...source, definition, locales, defaultLocale: shot.locale, routes: {},
    lines: { preview: { nodeId: id + '/line', textKey: 'editorPreviewText', voices: {} } } };
}
