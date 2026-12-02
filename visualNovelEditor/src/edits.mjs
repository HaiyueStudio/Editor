import { identifier, own, relativeFile } from './project.mjs';

function target(state, ref, fallback) {
  const parts = typeof ref === 'string' ? ref.split('/') : [];
  if (parts.length < 1 || parts.length > 2) throw new Error('Expected a node reference.');
  const [chapter, id] = parts.length === 1 ? [fallback, parts[0]] : parts;
  const file = own(state.chapters, identifier(chapter));
  const node = file && own(file.data.nodes, identifier(id));
  if (!node) throw new Error('Unknown node: ' + ref);
  return { chapter, id, file, node, ref: chapter + '/' + id };
}
const fields = (data, keys) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !keys.includes(key))) throw new Error('Unexpected edit fields.');
};
function modifyText(state, locale, key, value) {
  identifier(key);
  const language = own(state.locales, identifier(locale));
  if (!language || typeof value !== 'string' || value.length > 24_000) throw new Error('Invalid language or text.');
  language.data.messages[key] = value;
}
function redirect(state, from, to) {
  if (state.story.start === from) state.story.start = to;
  for (const [chapter, { data }] of Object.entries(state.chapters)) {
    const replace = ref => (ref?.includes('/') ? ref : chapter + '/' + ref) === from ? to : ref;
    for (const node of Object.values(data.nodes)) {
      for (const key of ['next', 'then', 'otherwise']) if (key in node) node[key] = replace(node[key]);
      for (const option of node.options ?? []) option.next = replace(option.next);
    }
  }
}
export function applyChanges(snapshot, edits) {
  if (!edits.length) throw new Error('Add at least one edit.');
  const data = structuredClone(snapshot);
  const changed = new Set();
  for (const edit of edits) {
    if (edit?.kind === 'text') {
      fields(edit, ['kind', 'key', 'locale', 'text']);
      modifyText(data, edit.locale, edit.key, edit.text);
      changed.add(edit.key);
    } else if (edit?.kind === 'node.update') {
      fields(edit, ['kind', 'ref', 'patch']);
      const entry = target(data, edit.ref);
      fields(edit.patch, ['next', 'speakerKey', 'options', 'condition', 'then', 'otherwise', 'effects', 'cues', 'ending', 'textKey']);
      const patch = structuredClone(edit.patch);
      if (patch.speakerKey === null) {
        delete entry.node.speakerKey;
        delete patch.speakerKey;
      }
      Object.assign(entry.node, patch);
      changed.add(entry.ref);
    } else if (edit?.kind === 'node.insert') {
      fields(edit, ['kind', 'anchor', 'position', 'id', 'node']);
      const { file, chapter, node: anchor, ref, id: anchorId } = target(data, edit.anchor);
      const id = identifier(edit.id);
      if (own(file.data.nodes, id) || !['before', 'after'].includes(edit.position)) throw new Error('Choose an unused node ID and an insertion position.');
      const incoming = chapter + '/' + id;
      const node = structuredClone(edit.node);
      if (!node || Array.isArray(node) || typeof node !== 'object') throw new Error('Invalid node.');
      const linear = !['choice', 'branch', 'end'].includes(node.type);
      if (edit.position === 'before') {
        redirect(data, ref, incoming);
        if (linear && !node.next) node.next = ref;
      } else {
        if (typeof anchor.next !== 'string') throw new Error('Use insert before a choice, branch or ending.');
        if (linear && !node.next) node.next = anchor.next;
        anchor.next = incoming;
      }
      const index = Object.keys(file.data.nodes).indexOf(anchorId) + Number(edit.position === 'after');
      const ordered = Object.entries(file.data.nodes);
      ordered.splice(index, 0, [id, node]);
      file.data.nodes = Object.fromEntries(ordered);
      changed.add(incoming);
    } else if (edit?.kind === 'node.remove') {
      fields(edit, ['kind', 'ref', 'redirect']);
      const entry = target(data, edit.ref);
      const replacement = target(data, edit.redirect, entry.chapter);
      if (replacement.ref === entry.ref) throw new Error('Select a different target.');
      redirect(data, entry.ref, replacement.ref);
      for (const route of Object.values(data.story.routes ?? {})) route.steps = route.steps.filter(step => step.nodeId !== entry.ref);
      if (data.story.replays && Object.values(data.story.replays).some(replay =>
        [replay.startLineId, replay.endLineId].includes(entry.node.lineId))) throw new Error('Change the replay entry before deleting this line.');
      delete entry.file.data.nodes[entry.id];
      delete data.layout.scenes?.[entry.ref];
      changed.add(entry.ref);
    } else if (edit?.kind === 'chapter.add') {
      fields(edit, ['kind', 'id', 'anchor', 'title']);
      const id = identifier(edit.id);
      const entry = target(data, edit.anchor);
      if (own(data.chapters, id) || typeof entry.node.next !== 'string') throw new Error('Choose an unused chapter ID and an event with a next step.');
      if (typeof edit.title !== 'string' || !edit.title.trim() || edit.title.length > 240) throw new Error('Enter a chapter title.');
      const name = id + '.json';
      if (data.story.chapters.includes(name) || Object.values(data.story.locales).includes(name) || name === 'story.json') {
        throw new Error('The chapter file is already in use.');
      }
      const newRef = id + '/start';
      const textKey = id + '.start';
      const next = target(data, entry.node.next, entry.chapter).ref;
      const node = { type: 'dialogue', lineId: textKey, textKey, next };
      data.chapters[id] = { name, data: { id, nodes: { start: node } } };
      data.story.chapters.push(name);
      for (const locale of Object.keys(data.locales)) modifyText(data, locale, textKey, edit.title);
      data.layout.chapterTitles ??= {};
      data.layout.chapterTitles[id] = edit.title;
      entry.node.next = newRef;
      changed.add(newRef);
    } else if (edit?.kind === 'preset') {
      fields(edit, ['kind', 'id', 'slots']);
      if (!Array.isArray(edit.slots)) throw new Error('Invalid stage slots.');
      data.story.presets[identifier(edit.id)] = structuredClone(edit.slots);
      changed.add(edit.id);
    } else if (edit?.kind === 'asset') {
      fields(edit, ['kind', 'id', 'asset']);
      fields(edit.asset, ['kind', 'path']);
      relativeFile(edit.asset.path);
      data.story.assets[identifier(edit.id)] = structuredClone(edit.asset);
      changed.add(edit.id);
    } else if (edit?.kind === 'route') {
      fields(edit, ['kind', 'id', 'route']);
      data.story.routes[identifier(edit.id)] = structuredClone(edit.route);
      changed.add(edit.id);
    } else if (edit?.kind === 'variable') {
      fields(edit, ['kind', 'id', 'variable']);
      const variable = edit.variable;
      fields(variable, ['type', 'default']);
      if (!['boolean', 'number', 'string'].includes(variable.type) || typeof variable.default !== variable.type) {
        throw new Error('The variable type must match its default value.');
      }
      data.story.variables[identifier(edit.id)] = variable.default;
      changed.add(edit.id);
    } else if (edit?.kind === 'scene') {
      fields(edit, ['kind', 'ref', 'title', 'viewpoint', 'location', 'notes']);
      const entry = target(data, edit.ref);
      const { title, viewpoint, location, notes } = edit;
      if ([title, viewpoint, location, notes].some(value => typeof value !== 'string' || value.length > 2400)) throw new Error('Invalid scene metadata.');
      data.layout.scenes ??= {};
      data.layout.scenes[entry.ref] = { title, viewpoint, location, notes };
      changed.add(entry.ref);
    } else throw new Error('Unsupported authoring change.');
  }
  return { data, changed: [...changed] };
}
