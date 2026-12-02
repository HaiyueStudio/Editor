import { writeFile, mkdtemp, copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { EditorPlatform } from '@haiyue/editor-platform';
import { author, shotStory, writeProjectFiles } from './author.mjs';
import { applyChanges } from './edits.mjs';
import { encode, makeProject, openProject, own, readAsset } from './project.mjs';

const kind = 'haiyue.visual-novel';
const string = { type: 'string', maxLength: 240 };
const json = { type: 'json' };
const object = (properties = {}, required = []) => ({ type: 'object', properties, required });
const titleFor = (state, chapter, id) => state.layout.scenes?.[chapter + '/' + id]?.title ?? id;
const describe = project => {
  const { state, identity, revision, root, dirty, history, recovery } = project;
  return { identity, root, revision, dirty, recovery: recovery ? (recovery === 'conflict' ? 'conflict' : 'available') : null,
    history: { canUndo: history.canUndo, canRedo: history.canRedo }, title: state.layout.title ?? state.story.id,
    storyId: state.story.id, start: state.story.start, variables: state.story.variables, locales: Object.keys(state.locales),
    defaultLocale: state.story.defaultLocale, routeNames: Object.keys(state.story.routes ?? {}),
    assets: state.story.assets ?? {}, presets: state.story.presets ?? {},
    chapters: Object.entries(state.chapters).map(([id, { name, data }]) => ({
      id, name, title: state.layout.chapterTitles?.[id] ?? id, nodes: Object.keys(data.nodes).length,
    })),
  };
};
function readStory(project, params) {
  const { state } = project;
  const chapter = params.chapter ?? Object.keys(state.chapters)[0];
  const file = own(state.chapters, chapter);
  const locale = params.locale ?? state.story.defaultLocale;
  const language = own(state.locales, locale);
  if (!file || !language) throw new Error('Unknown chapter or language.');
  const messages = language.data.messages;
  const results = Object.entries(file.data.nodes).flatMap(([id, node]) => {
    const ref = chapter + '/' + id;
    const scene = state.layout.scenes?.[ref] ?? null;
    const text = messages[node.textKey] ?? '';
    const speaker = messages[node.speakerKey] ?? '';
    const choices = (node.options ?? []).map(item => ({ ...item, text: messages[item.textKey] ?? '' }));
    const search = params.search?.trim().toLocaleLowerCase();
    if (params.ref && ref !== params.ref) return [];
    if (search && ![id, text, speaker, scene?.title, scene?.viewpoint, ...choices.map(choice => choice.text)]
      .some(value => value?.toLocaleLowerCase().includes(search))) return [];
    return [{ id, ref, node, text, speaker, scene, choices, title: titleFor(state, chapter, id) }];
  });
  const offset = params.offset ?? 0;
  return { revision: project.revision, chapter, locale, path: file.name, total: results.length,
    items: results.slice(offset, offset + (params.limit ?? 120)), routes: state.story.routes ?? {},
  };
}
const viewKey = result => result.status === 'ready' && result.preview;

export function createWorkbench({ work, roots, dist, views }) {
  const platform = new EditorPlatform();
  let active = null;
  const ops = platform.operations;
  function register(id, title, access, input, prepare, commit = value => value) {
    const writes = access === 'write';
    return ops.register({ ownerId: 'visual-novel', descriptor: { id, version: 1, title, access, target: 'document',
      documentKinds: [kind], input, output: json },
    prepare(params, context) { return prepare(platform.documents.get(context.document.id), params, context.signal); },
    commit(prepared, context) { return commit(prepared, platform.documents.get(context.document.id)); },
    ...(writes ? { rollback() { /* Project mutation and disk transactions restore inside commit on failure. */ } } : {}),
    });
  }
  register('vn.project.query', '读取工程概况', 'read', object(), describe);
  register('vn.story.read', '读取章节和对白', 'read', object({
    chapter: string, locale: string, ref: string, search: string, offset: { type: 'integer', minimum: 0, maximum: 100000 },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
  }), readStory);
  register('vn.story.targets', '读取跨章跳转目标', 'read', object(), project => ({
    items: Object.entries(project.state.chapters).flatMap(([id, { data }]) => Object.keys(data.nodes).map(key => ({
      ref: id + '/' + key, title: titleFor(project.state, id, key),
    }))),
  }));
  register('vn.story.apply', '应用批量改稿', 'write', object({ edits: { type: 'array', items: json, maxItems: 40 }, label: string }, ['edits']),
    async (project, params, signal) => {
      const { data, changed } = applyChanges(project.state, params.edits);
      const result = await author(project.root, data, work, 'check', { signal, allowWarnings: true });
      return { data, changed, diagnostics: result.diagnostics ?? [], ready: result.status === 'ready', label: params.label || '改稿' };
    }, (value, project) => {
      if (value.ready && encode(value.data) !== encode(project.state)) project.commit(value.data, value.label);
      return { applied: value.ready, revision: project.revision, changed: value.changed, diagnostics: value.diagnostics };
    });
  register('vn.project.validate', '检查台本', 'read', object(), (project, _params, signal) =>
    author(project.root, project.state, work, 'check', { signal }));
  register('vn.route.run', '模拟剧情路线', 'read', object({ route: string, line: string }, ['route']),
    async (project, params, signal) => ({ mode: 'simulation', ...await author(project.root, project.state, work, 'preview', { ...params, signal }) }));
  register('vn.project.save', '保存工程', 'write', object(), project => project.prepareSave(),
    (entries, project) => ({ files: project.save(entries), revision: project.revision }));
  for (const key of ['undo', 'redo']) {
    register('vn.history.' + key, key === 'undo' ? '撤销' : '重做', 'write', object(), () => null,
      (_value, project) => ({ changed: project.history.runAtomic(() => project.history[key]()), revision: project.revision }));
  }
  register('vn.project.recover', '恢复草稿', 'write', object(), async (project, _params, signal) => {
    if (!project.recovery || project.recovery === 'conflict') throw new Error('No recoverable draft.');
    const candidate = project.recovery;
    const result = await author(project.root, candidate, work, 'check', { signal });
    if (result.status !== 'ready') throw new Error('Draft validation failed.');
    return candidate;
  }, (candidate, project) => {
    project.commit(candidate, '恢复草稿');
    project.recovery = null;
    return { revision: project.revision };
  });
  register('vn.play.open', '打开真实播放器', 'read', object({ route: string, line: string, mode: { type: 'string', enum: ['play', 'shot'] } }, ['mode']),
    async (project, params, signal) => {
      const built = await author(project.root, project.state, work, 'compile', { signal });
      if (!built.compiled) return built;
      let { compiled } = built;
      if (params.mode === 'shot') {
        const tested = await author(project.root, project.state, work, 'preview', { ...params, signal });
        const shot = viewKey(tested);
        if (!shot) return tested;
        compiled = shotStory(compiled, shot);
      }
      const id = crypto.randomUUID();
      const allowedAssets = new Set(Object.values(compiled.definition.assets).map(asset => asset.path));
      views.set(id, { compiled, root: project.root, allowedAssets, mode: params.mode, route: params.route ?? null });
      while (views.size > 16) views.delete(views.keys().next().value);
      return { status: 'ready', url: '/play/' + id + '/', revision: project.revision, mode: params.mode };
    });
  register('vn.project.export', '导出 Web 试玩包', 'read', object(), async (project, _params, signal) => {
    const built = await author(project.root, project.state, work, 'compile', { signal });
    if (!built.compiled) return built;
    const out = await mkdtemp(join(work, 'web-'));
    try {
      for (const name of ['player.html', 'player.js', 'player.css']) await copyFile(join(dist, name), join(out, name === 'player.html' ? 'index.html' : name));
      await writeFile(join(out, 'compiled.json'), encode(built.compiled));
      const assets = new Set(Object.values(project.state.story.assets ?? {}).map(asset => asset.path));
      const projectDir = join(out, 'project');
      await mkdir(projectDir);
      await writeProjectFiles(projectDir, project.root, project.state);
      for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE-ASSETS.md']) {
        try { await copyFile(await readAsset(project.root, name), join(projectDir, name)); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      await writeFile(join(out, 'README.txt'), 'Serve this directory over local HTTP, then open index.html in a WebGPU browser.\n');
      return { status: 'ready', directory: out, assets: assets.size, revision: project.revision };
    } catch (error) {
      await rm(out, { recursive: true, force: true });
      throw error;
    }
  });
  async function attach(project) {
    if (active && active.root === project.root) { project.dispose(); return describe(active); }
    if (active) await platform.documents.close(active.identity.id);
    active = project;
    platform.documents.attach(active);
    views.clear();
    return describe(active);
  }
  return {
    platform,
    get active() { return active; },
    status: () => active && describe(active),
    async open(path) { return attach(await openProject(path, roots)); },
    async create(path, id, title) { return attach(await makeProject(path, id, title, roots)); },
  };
}
