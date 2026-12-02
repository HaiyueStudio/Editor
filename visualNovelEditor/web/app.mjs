import { token } from '/connect.js';
import { defineButtonComponents } from '@haiyue/ui/button';
import { defineInputComponents } from '@haiyue/ui/input';
import { defineSelectComponents } from '@haiyue/ui/select';
import { defineSegmentedComponents } from '@haiyue/ui/segmented';
import { defineTagComponents } from '@haiyue/ui/tag';
import { defineAlertComponents } from '@haiyue/ui/alert';

defineButtonComponents(); defineInputComponents(); defineSelectComponents();
defineSegmentedComponents(); defineTagComponents(); defineAlertComponents();

const $ = id => document.getElementById(id);
const names = { dialogue: '对白', choice: '选择', branch: '条件', effect: '赋值', stage: '演出', end: '结局', action: '动作' };
const tone = { dialogue: 'default', choice: 'primary', branch: 'warning', stage: 'success', end: 'error' };
const session = crypto.randomUUID();
let project, chapter, selected, language, rows = [], graphRows = [], targets = [], routes = {}, diagnostics = [];
let current, pending = false, formEdited = false;
const make = (tag, attributes = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  node.append(...children.filter(child => child !== undefined && child !== null));
  return node;
};
const button = (text, listener, variant = '') => {
  const node = make('hy-button', variant ? { variant } : {}, text);
  node.addEventListener('click', listener);
  return node;
};
const option = (value, label = value) => ({ value, label });
const tag = name => make('hy-tag', { size: 'small', label: names[name] ?? name, variant: tone[name] ?? 'default' });
const label = (text, input) => make('label', {}, text, input);
function status(message, error = false) {
  $('status').textContent = message;
  const banner = $('banner');
  banner.hidden = !error;
  if (error) { banner.type = 'error'; banner.message = message; }
}
function safe(operation) {
  return async () => {
    if (pending) return;
    pending = true;
    try { await operation(); }
    catch (error) { status(error.message, true); }
    finally { pending = false; }
  };
}
async function post(path, args = {}) {
  const response = await fetch(path, { method: 'POST', headers: {
    Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Editor-Session': session,
  }, body: JSON.stringify(args) });
  const data = await response.json();
  if (!response.ok || data?.error) throw new Error(data?.error?.message ?? data?.error ?? '操作失败');
  return data;
}
async function op(operation, params = {}, write = false) {
  if (!project) throw new Error('先打开一个项目。');
  const id = crypto.randomUUID();
  const data = await post('/rpc', { jsonrpc: '2.0', id, method: 'operations.execute', params: {
    apiVersion: '1', requestId: id, operation, documentId: project.identity.id,
    ...(write ? { expectedRevision: project.revision } : {}), params,
  } });
  const result = data.result;
  if (result.status !== 'completed') throw new Error(result.error.code + ' · ' + result.error.message);
  return result.value;
}
function segmented(id, options, change) {
  const field = $(id);
  field.options = options.map(([id, text]) => option(id, text));
  field.value = options[0][0];
  field.addEventListener('value-change', event => change(event.detail.value));
}
function input(value = '', placeholder = '') {
  const field = make('hy-input', { placeholder });
  field.value = value;
  return field;
}
function select(options, value, caption = '') {
  const field = make('hy-select', { label: caption });
  field.options = options;
  if (value != null) field.value = value;
  return field;
}
function textArea(value = '', code = false) {
  const field = make('textarea', code ? { class: 'code', spellcheck: 'false' } : {});
  field.value = value;
  return field;
}
function selectValue(id, values, fallback) {
  const field = $(id);
  const before = field.value;
  field.options = values;
  field.value = values.some(item => item.value === before) ? before : fallback ?? values[0]?.value ?? '';
}
function setInspector(mode) {
  $('inspector-mode').value = mode;
  for (const [id, key] of [['properties', 'fields'], ['stage-panel', 'stage'], ['checks', 'checks'], ['preview', 'preview']]) $(id).hidden = mode !== key;
}
function setModes() {
  const mode = $('workspace-mode').value;
  $('map').hidden = mode !== 'map';
  $('events').hidden = mode !== 'write';
  $('subhead').textContent = mode === 'map' ? '选择与合流' : '场景写作';
}
function readyState() {
  const live = !!project;
  $('project-title').textContent = project?.title === 'frost-moon' ? '霜月' : project?.title ?? '选择项目';
  $('project-state').hidden = !live;
  $('project-state').label = project?.dirty ? '已修改' : '已保存';
  $('project-state').variant = project?.dirty ? 'warning' : 'default';
  $('revision').textContent = project ? '修订 ' + project.revision : '';
  for (const key of ['validate', 'export', 'route-preview', 'play', 'insert']) $(key).toggleAttribute('disabled', !live);
  $('save').toggleAttribute('disabled', !project?.dirty);
  $('undo').toggleAttribute('disabled', !project?.history.canUndo);
  $('redo').toggleAttribute('disabled', !project?.history.canRedo);
  $('add-chapter').toggleAttribute('disabled', !current?.node.next);
  $('recover').hidden = project?.recovery !== 'available';
}
async function synchronize({ preserveForm = false } = {}) {
  if (!project) return readyState();
  project = await op('vn.project.query');
  if (!project.chapters.some(row => row.id === chapter)) chapter = project.chapters[0].id;
  if (!project.locales.includes(language)) language = project.defaultLocale;
  const first = await op('vn.story.read', { chapter, locale: language, limit: 200 });
  graphRows = await chapterRows(first);
  targets = (await op('vn.story.targets')).items;
  routes = first.routes;
  rows = graphRows;
  const term = $('search').value.trim();
  if (term) rows = await chapterRows(await op('vn.story.read', { chapter, locale: language, search: term, limit: 200 }), term);
  if (!graphRows.some(row => row.ref === selected)) selected = graphRows.find(row => row.node.type === 'dialogue')?.ref ?? graphRows[0]?.ref;
  current = graphRows.find(row => row.ref === selected);
  selectValue('route', project.routeNames.map(id => option(id)), project.routeNames.includes('late-search-watch') ? 'late-search-watch' : undefined);
  readyState(); renderOutline(); renderEvents(first.total); renderGraph();
  if (!preserveForm) renderProperties();
}
async function chapterRows(first, search) {
  const items = [...first.items];
  while (items.length < first.total) {
    const page = await op('vn.story.read', { chapter, locale: language, limit: 200, offset: items.length, ...(search ? { search } : {}) });
    if (page.revision !== first.revision || !page.items.length) break;
    items.push(...page.items);
  }
  return items;
}
function renderOutline() {
  const list = make('div', { class: 'nav-list' });
  for (const row of project.chapters) {
    const click = make('button', { 'aria-current': row.id === chapter }, row.title + ' · ' + row.nodes);
    click.onclick = safe(() => selectChapter(row.id));
    list.append(click);
    if (row.id === chapter) {
      const scenes = make('div', { class: 'nav-scenes' });
      for (const event of graphRows.filter(item => item.scene?.title || item.node.type === 'stage')) {
        const item = make('button', { 'aria-current': event.ref === selected }, event.scene?.title || event.node.cues?.[0]?.[0]?.presetId || event.id);
        item.onclick = () => chooseRow(event.ref);
        scenes.append(item);
      }
      list.append(scenes);
    }
  }
  $('outline').replaceChildren(list);
}
async function selectChapter(nextChapter, ref = null) {
  if (formEdited && !window.confirm('放弃当前尚未应用的修改？')) return;
  chapter = nextChapter;
  selected = ref;
  formEdited = false;
  await synchronize();
  setInspector('fields');
}
function chooseRow(ref) {
  if (formEdited && ref !== selected && !window.confirm('放弃当前尚未应用的修改？')) return;
  selected = ref;
  current = graphRows.find(row => row.ref === selected);
  readyState(); renderEvents(graphRows.length); renderOutline(); renderProperties();
  setInspector('fields');
}
function renderEvents(total) {
  $('chapter-title').textContent = (project.chapters.find(row => row.id === chapter)?.title ?? chapter) +
    ' · ' + (rows.length === total ? total : rows.length + '/' + total) + ' 项';
  $('events').replaceChildren(...rows.map(row => {
    const description = row.text || row.scene?.title || row.node.cues?.[0]?.[0]?.presetId || row.id;
    const cell = make('span', {}, description, make('small', {}, row.speaker ? row.speaker + ' · ' + row.id : row.id));
    const entry = make('button', { class: 'event', 'aria-current': row.ref === selected, 'data-node': row.ref }, tag(row.node.type), cell);
    entry.onclick = () => chooseRow(row.ref);
    return entry;
  }));
}
const reference = (value, defaultChapter = chapter) => value?.includes('/') ? value : defaultChapter + '/' + value;
function edges(node) {
  if (node.type === 'choice') return node.options.map(item => ({ id: item.id, to: item.next }));
  if (node.type === 'branch') return [{ id: '成立', to: node.then }, { id: '否则', to: node.otherwise }];
  return node.next ? [{ id: '继续', to: node.next }] : [];
}
function renderGraph() {
  const model = new Map(graphRows.map(row => [row.ref, row]));
  const keyRows = graphRows.filter((row, index) => index === 0 || row.scene?.title || ['choice', 'branch', 'stage', 'end'].includes(row.node.type));
  const keySet = new Set(keyRows.map(row => row.ref));
  function follow(next) {
    const visited = new Set();
    let ref = reference(next), count = 0;
    while (!keySet.has(ref) && model.has(ref) && !visited.has(ref)) {
      visited.add(ref);
      const row = model.get(ref);
      if (!row.node.next) break;
      ref = reference(row.node.next);
      count++;
    }
    return { ref, count };
  }
  $('map').replaceChildren(...keyRows.map(row => {
    const header = make('header', {}, tag(row.node.type), button(row.scene?.title || row.id, () => chooseRow(row.ref)));
    const outgoing = edges(row.node).map(edge => {
      const { ref, count } = follow(edge.to);
      return make('div', { class: 'graph-edge' }, row.choices.find(item => item.id === edge.id)?.text || edge.id,
        make('span', { 'aria-hidden': 'true' }, '→'), model.has(ref) ? button(model.get(ref).id, () => chooseRow(ref))
          : button(ref, safe(() => selectChapter(ref.split('/')[0], ref))),
        count ? make('small', {}, '经过 ' + count + ' 项') : null);
    });
    return make('div', { class: 'graph-section' }, make('article', { class: 'graph-card' }, header, ...outgoing));
  }));
}
function nextPicker(value) {
  const options = [...targets].sort((a, b) => Number(b.ref.startsWith(chapter + '/')) - Number(a.ref.startsWith(chapter + '/')))
    .map(row => option(row.ref, row.ref.startsWith(chapter + '/') ? row.title : row.ref + ' · ' + row.title));
  const ref = reference(value);
  if (value && !options.some(item => item.value === ref)) options.push(option(ref));
  return select(options, ref, '跳转目标');
}
function parseValue(raw) {
  try {
    const value = JSON.parse(raw);
    if (value !== null && ['number', 'boolean', 'string'].includes(typeof value)) return value;
  } catch { /* Plain strings are accepted. */ }
  return raw;
}
function expression(existing, required = false) {
  const op = existing?.op ?? 'eq';
  if (existing && !('variable' in existing)) {
    const field = textArea(JSON.stringify(existing, null, 2), true);
    return { element: label('组合条件', field), read: () => JSON.parse(field.value) };
  }
  const symbols = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'];
  const variables = Object.keys(project.variables ?? {});
  const noCondition = ':none';
  const lhs = select([...(required ? [] : [option(noCondition, '无条件')]), ...variables.map(id => option(id))], existing?.variable ?? (required ? variables[0] : noCondition), '变量');
  const comparison = select(symbols.map(key => option(key)), op, '比较');
  const rhs = input(existing && 'value' in existing ? JSON.stringify(existing.value) : 'true');
  return {
    element: make('div', { class: 'field-pair' }, label('变量', lhs),
      make('div', { class: 'fields' }, label('比较', comparison), label('值', rhs))),
    read: () => lhs.value && lhs.value !== noCondition ? { op: comparison.value, variable: lhs.value, value: parseValue(rhs.value) } : undefined,
  };
}
function renderProperties() {
  formEdited = false;
  const holder = $('properties');
  if (!current) { holder.replaceChildren(make('p', { class: 'editor-head muted' }, '选择一个事件进行编辑。')); return; }
  const { ref, node, text, choices, scene } = current;
  const edits = [];
  const patch = {};
  const collect = [];
  const heading = make('div', { class: 'editor-head' }, tag(node.type), make('h2', {}, scene?.title || current.id));
  const fields = make('div', { class: 'fields' });
  const locale = select(project.locales.map(id => option(id)), language, '台词语言');
  locale.addEventListener('value-change', safe(async () => { language = locale.value; await synchronize(); }));
  if (node.textKey) {
    const field = textArea(text);
    field.dataset.role = 'line-text';
    fields.append(label('语言', locale), label(node.type === 'dialogue' ? '对白或旁白' : '显示文字', field));
    collect.push(() => { if (field.value !== text) edits.push({ kind: 'text', key: node.textKey, locale: language, text: field.value }); });
  }
  if (node.type === 'dialogue') {
    const speaker = input(node.speakerKey ?? '', '留空为旁白');
    fields.append(label('说话人文案键', speaker));
    collect.push(() => { if (speaker.value !== (node.speakerKey ?? '')) patch.speakerKey = speaker.value || null; });
  }
  if (node.next) {
    const next = nextPicker(node.next);
    fields.append(label('下一事件', next));
    collect.push(() => { if (next.value !== reference(node.next)) patch.next = next.value; });
  }
  if (node.type === 'choice') {
    const list = make('div', { class: 'fields' });
    const controls = choices.map(choice => ({ ...choice }));
    const items = [];
    const addChoice = value => {
      const { text: original, ...source } = value;
      const choice = { ...source };
      const caption = input(original);
      const next = nextPicker(choice.next);
      const visible = expression(choice.visibleWhen);
      const allowed = expression(choice.enabledWhen);
      const effects = textArea(JSON.stringify(choice.effects ?? [], null, 2), true);
      const detail = make('details', {}, make('summary', {}, '条件与赋值'),
        make('h3', {}, '显示条件'), visible.element, make('h3', {}, '可选条件'), allowed.element, label('触发赋值', effects));
      const entry = { read: () => {
        const { visibleWhen, enabledWhen, effects: priorEffects, ...base } = choice;
        const visibleValue = visible.read(), allowedValue = allowed.read(), activeEffects = JSON.parse(effects.value);
        if (caption.value !== original || !choices.some(item => item.id === choice.id)) edits.push({ kind: 'text', key: choice.textKey, locale: language, text: caption.value });
        return { ...base, next: next.value === reference(choice.next) ? choice.next : next.value,
          ...(visibleValue ? { visibleWhen: visibleValue } : {}), ...(allowedValue ? { enabledWhen: allowedValue } : {}),
          ...(activeEffects.length || priorEffects ? { effects: activeEffects } : {}) };
      } };
      const wrapper = make('section', { class: 'record' },
        make('div', { class: 'record-head' }, make('small', {}, choice.id), button('移除', () => { items.splice(items.indexOf(entry), 1); wrapper.remove(); formEdited = true; })),
        label('选项文案', caption), label('结果跳转', next), detail);
      list.append(wrapper);
      items.push(entry);
    };
    controls.forEach(addChoice);
    fields.append(list, button('添加选项', () => {
      const id = 'option-' + crypto.randomUUID().slice(0, 6);
      addChoice({ id, textKey: current.id + '.' + id, text: '新选项', next: graphRows.find(row => row.node.type === 'end')?.ref ?? ref });
      formEdited = true;
    }));
    collect.push(() => {
      const revised = items.map(item => item.read());
      if (JSON.stringify(revised) !== JSON.stringify(node.options)) patch.options = revised;
    });
  }
  if (node.type === 'branch') {
    const condition = expression(node.condition, true), yes = nextPicker(node.then), no = nextPicker(node.otherwise);
    fields.append(condition.element, label('条件成立', yes), label('否则', no));
    collect.push(() => {
      patch.condition = condition.read();
      if (yes.value !== reference(node.then)) patch.then = yes.value;
      if (no.value !== reference(node.otherwise)) patch.otherwise = no.value;
    });
  }
  if (node.type === 'effect' || node.type === 'stage') {
    const key = node.type === 'effect' ? 'effects' : 'cues';
    const field = textArea(JSON.stringify(node[key], null, 2), true);
    fields.append(label(node.type === 'effect' ? '赋值列表' : '演出指令', field));
    collect.push(() => {
      const value = JSON.parse(field.value);
      if (JSON.stringify(value) !== JSON.stringify(node[key])) patch[key] = value;
    });
  }
  if (node.type === 'end') {
    const ending = input(node.ending);
    fields.append(label('结局 ID', ending));
    collect.push(() => { if (ending.value !== node.ending) patch.ending = ending.value; });
  }
  const savedScene = scene ?? { title: '', viewpoint: '', location: '', notes: '' };
  const inputs = [['title', '场景标题'], ['viewpoint', '视角'], ['location', '地点'], ['notes', '备注']]
    .map(([key, title]) => ({ key, title, field: input(savedScene[key] ?? '') }));
  const details = make('details', {}, make('summary', {}, '场景信息'),
    make('div', { class: 'fields' }, ...inputs.map(({ title, field }) => label(title, field))));
  fields.append(details);
  collect.push(() => {
    const metadata = Object.fromEntries(inputs.map(({ key, field }) => [key, field.value]));
    if (JSON.stringify(metadata) !== JSON.stringify(savedScene)) edits.push({ kind: 'scene', ref, ...metadata });
  });
  fields.addEventListener('input', () => { formEdited = true; });
  fields.addEventListener('value-change', () => { formEdited = true; });
  const apply = button('应用修改', safe(async () => {
    edits.length = 0;
    for (const key of Object.keys(patch)) delete patch[key];
    collect.forEach(read => read());
    if (Object.keys(patch).length) edits.push({ kind: 'node.update', ref, patch });
    if (edits.length) await applyEdits(edits);
  }), 'primary');
  apply.id = 'apply-line';
  const duplicate = button('复制事件', safe(() => insertNode(true)));
  const remove = button('删除事件…', safe(async () => {
    const input = window.prompt('将指向该事件的链接改到哪个节点？', node.next ?? '');
    if (input) await applyEdits([{ kind: 'node.remove', ref, redirect: input }], '删除事件');
  }));
  holder.replaceChildren(heading, fields, make('div', { class: 'actions editor-head' }, apply, duplicate, remove));
}
async function applyEdits(edits, name = '修改台本', focus) {
  const result = await op('vn.story.apply', { edits, label: name }, true);
  if (!result.applied) { showChecks(result.diagnostics); status('校验未通过，改稿未应用。', true); return; }
  formEdited = false;
  if (focus) selected = focus;
  await synchronize();
  if (result.diagnostics.length) showChecks(result.diagnostics);
  status('已应用修改。');
  return true;
}
async function insertNode(duplicate = false) {
  if (!current) throw new Error('先选中一个事件。');
  const id = (duplicate ? current.id + '-copy-' : 'event-') + crypto.randomUUID().slice(0, 6);
  const type = duplicate ? current.node.type : $('new-kind').value;
  const anchor = current;
  const next = anchor.ref;
  const target = graphRows.find(row => row.node.type === 'end')?.ref || next;
  const node = duplicate ? structuredClone(anchor.node) : { type };
  const edits = [];
  if (['dialogue', 'choice', 'end'].includes(type)) {
    node.lineId = id;
    node.textKey = id;
    for (const locale of project.locales) edits.push({ kind: 'text', key: id, locale, text: duplicate ? anchor.text : type === 'end' ? '新结局' : '待写' });
  }
  if (!duplicate && type === 'choice') {
    node.options = [{ id: 'continue', textKey: id + '.option', next }];
    for (const locale of project.locales) edits.push({ kind: 'text', key: id + '.option', locale, text: '继续' });
  }
  if (!duplicate && type === 'branch') {
    const variable = Object.keys(project.variables)[0];
    if (!variable) throw new Error('先在台本定义一个变量。');
    Object.assign(node, { condition: { op: 'eq', variable, value: project.variables[variable] }, then: next, otherwise: target });
  }
  if (!duplicate && type === 'effect') {
    const variable = Object.keys(project.variables)[0];
    if (!variable) throw new Error('先在台本定义一个变量。');
    node.effects = [{ op: 'set', variable, value: project.variables[variable] }];
  }
  if (!duplicate && type === 'stage') {
    const presetId = Object.keys(project.presets)[0];
    if (!presetId) throw new Error('先登记一个演出预设。');
    node.cues = [[{ op: 'show', presetId }]];
  }
  if (type === 'end') node.ending = id;
  if (!['branch', 'choice', 'end'].includes(type)) node.next = next;
  await applyEdits([...edits, { kind: 'node.insert', anchor: anchor.ref, position: 'before', id, node }], duplicate ? '复制事件' : '插入事件', chapter + '/' + id);
}
function showChecks(items, extras) {
  diagnostics = items ?? [];
  const cards = make('div', { class: 'diagnostics' }, ...diagnostics.map(issue => {
    const item = make('button', {}, (issue.file ?? '台本') + ':' + (issue.line ?? 0) + ' · ' + issue.message);
    item.onclick = () => {
      const code = issue.path?.[0] === 'nodes' ? issue.path[1] : undefined;
      const targetChapter = project.chapters.find(row => row.name === issue.file)?.id;
      if (code && targetChapter === chapter) chooseRow(chapter + '/' + code);
      else if (code && targetChapter) void safe(() => selectChapter(targetChapter, targetChapter + '/' + code))();
    };
    return item;
  }));
  $('checks').replaceChildren(make('h2', { class: 'editor-head' }, '校验与路线'), cards,
    ...(extras ? [make('pre', {}, JSON.stringify(extras, null, 2))] : []), ...(project ? [routeControls()] : []));
  setInspector('checks');
}
function routeControls() {
  const name = input($('route').value);
  const source = textArea(JSON.stringify(routes[$('route').value] ?? { locale: language, steps: [] }, null, 2), true);
  const id = input('', '变量 ID');
  const value = input('false', 'false');
  return make('div', { class: 'fields status-card' },
    make('details', {}, make('summary', {}, '编辑或复制具名路线'), make('div', { class: 'fields' },
      label('路线 ID', name), label('路线步骤', source),
      button('应用路线', safe(async () => {
        if (await applyEdits([{ kind: 'route', id: name.value, route: JSON.parse(source.value) }], '编辑路线')) {
          $('route').value = name.value;
          showChecks([]);
        }
      })))),
    make('details', {}, make('summary', {}, '登记或编辑变量'), make('div', { class: 'fields' },
      label('变量 ID', id), label('默认值', value), button('应用变量', safe(async () => {
        const initial = parseValue(value.value);
        if (await applyEdits([{ kind: 'variable', id: id.value, variable: { type: typeof initial, default: initial } }], '编辑变量')) showChecks([]);
      })))));
}
function renderStage(preferred) {
  const holder = $('stage-panel');
  if (!project) return;
  const ids = Object.keys(project.presets);
  const staging = select([...ids.map(id => option(id)), option(':new', '创建共享预设…')], preferred ?? ids[0] ?? ':new', '演出预设');
  const zone = make('div', { class: 'fields' });
  function form() {
    const id = staging.value === ':new' ? '' : staging.value;
    const slots = structuredClone(project.presets[id] ?? []);
    const newId = input(id, '预设 ID');
    const stageAssets = Object.entries(project.assets).filter(([, asset]) => asset.kind === 'hya').map(([key]) => option(key));
    if (id) newId.readOnly = true;
    const cards = make('div', { class: 'fields' });
    const fields = [];
    function addSlot(slot) {
      const slotId = input(slot.id, '槽位 ID');
      const source = select(stageAssets, slot.assetId, 'HYA 素材');
      const bounds = slot.bounds.map(value => input(String(value)));
      const order = input(String(slot.order));
      const entry = { read: () => ({ ...slot, id: slotId.value, assetId: source.value,
        bounds: bounds.map(value => Number(value.value)), order: Number(order.value) }) };
      const card = make('section', { class: 'record' },
        make('div', { class: 'record-head' }, make('h3', {}, '槽位'), button('移除', () => {
          fields.splice(fields.indexOf(entry), 1);
          card.remove();
        })),
        label('槽位 ID', slotId),
        label('HYA 素材', source), make('div', { class: 'field-pair' }, ...bounds.map((field, index) => label(['X', 'Y', '宽', '高'][index], field))),
        label('层序', order));
      fields.push(entry);
      cards.append(card);
    }
    slots.forEach(addSlot);
    zone.replaceChildren(label('预设 ID', newId), cards, make('div', { class: 'actions' },
      button('添加 HYA 槽位', () => {
        if (!stageAssets.length) { status('先登记一个 HYA 素材。', true); return; }
        addSlot({ id: 'layer-' + crypto.randomUUID().slice(0, 6), assetId: stageAssets[0].value, bounds: [0, 0, 1280, 720], order: fields.length * 10 });
      }),
      button('保存预设', safe(async () => {
        if (!id && Object.hasOwn(project.presets, newId.value)) throw new Error('请选择未使用的预设 ID。');
        if (await applyEdits([{ kind: 'preset', id: newId.value, slots: fields.map(item => item.read()) }], '更新演出预设')) {
          renderStage(newId.value); setInspector('stage');
        }
      }))));
  }
  staging.addEventListener('value-change', form);
  const assetId = input('', '素材 ID'), assetPath = input('', 'assets/...'), assetKind = select(['hya', 'image', 'audio'].map(id => option(id)), 'hya', '素材类型');
  holder.replaceChildren(make('h2', { class: 'editor-head' }, '演出预设'),
    make('div', { class: 'fields' }, staging, zone, button('当前行快照', safe(() => preview('shot'))),
      make('details', {}, make('summary', {}, '登记项目内素材'), make('div', { class: 'fields' },
        label('素材 ID', assetId), label('相对路径', assetPath), assetKind,
        button('登记', safe(async () => { await applyEdits([{ kind: 'asset', id: assetId.value, asset: { kind: assetKind.value, path: assetPath.value } }], '登记素材'); renderStage(); setInspector('stage'); }))))));
  form();
}
async function preview(mode) {
  const route = $('route').value;
  const params = { mode, ...(route ? { route } : {}), ...(mode === 'shot' && current?.node.lineId ? { line: current.node.lineId } : {}) };
  const result = await op('vn.play.open', params);
  if (!result.url) { showChecks(result.diagnostics, result.message ? result : null); status(result.message ?? '预览未通过校验。', true); return; }
  const url = new URL(result.url, location.href);
  const preflight = $('layout-qa').checked;
  if (preflight) url.searchParams.set('layout-qa', '1');
  $('frame').classList.toggle('layout-qa', preflight);
  $('frame').src = url.href;
  setInspector('preview');
  status(mode === 'shot' ? '场景快照 · 使用路线模拟的已提交画面' : '真实播放器已打开。');
}
async function changeProject(mode, path, id, title) {
  if ((project?.dirty || formEdited) && !window.confirm('当前项目还有未保存的修改。要打开另一个项目吗？')) return;
  project = await post('/project', { mode, path, ...(id ? { id, title } : {}) });
  chapter = selected = language = undefined;
  $('project-path').value = project.root;
  $('frame').removeAttribute('src');
  await synchronize();
  setInspector('fields');
  status('已打开项目。');
}
segmented('workspace-mode', [['write', '写作'], ['map', '剧情图']], setModes);
segmented('inspector-mode', [['fields', '属性'], ['stage', '演出'], ['checks', '诊断'], ['preview', '试玩']],
  mode => { if (mode === 'stage') renderStage(); if (mode === 'checks' && !$('checks').childElementCount && project) showChecks([]); setInspector(mode); });
selectValue('new-kind', ['dialogue', 'choice', 'branch', 'effect', 'stage', 'end'].map(id => option(id, names[id])));
$('open').onclick = safe(() => changeProject('open', $('project-path').value));
$('new-project').onclick = () => $('project-dialog').showModal();
$('cancel-new').onclick = () => $('project-dialog').close();
$('create').onclick = safe(async () => { await changeProject('new', $('new-path').value, $('new-id').value, $('new-title').value); $('project-dialog').close(); });
$('add-chapter').onclick = () => { if (current?.node.next) $('chapter-dialog').showModal(); };
$('cancel-chapter').onclick = () => $('chapter-dialog').close();
$('create-chapter').onclick = safe(async () => {
  const id = $('chapter-id').value.trim();
  const title = $('chapter-name').value.trim();
  if (await applyEdits([{ kind: 'chapter.add', id, anchor: current.ref, title }], '插入章节')) {
    $('chapter-dialog').close();
    await selectChapter(id, id + '/start');
  }
});
$('search').addEventListener('value-change', safe(() => synchronize({ preserveForm: true })));
$('search').addEventListener('search', safe(() => synchronize({ preserveForm: true })));
$('insert').onclick = safe(() => insertNode());
for (const key of ['undo', 'redo']) $(key).onclick = safe(async () => { await op('vn.history.' + key, {}, true); await synchronize(); status(key === 'undo' ? '已撤销。' : '已重做。'); });
$('save').onclick = safe(async () => { await op('vn.project.save', {}, true); await synchronize({ preserveForm: formEdited }); status('项目已保存。'); });
$('recover').onclick = safe(async () => { await op('vn.project.recover', {}, true); await synchronize(); status('已恢复草稿。'); });
$('validate').onclick = safe(async () => { const result = await op('vn.project.validate'); showChecks(result.diagnostics); status(result.status === 'ready' ? '校验通过。' : '校验未通过。'); });
$('route-preview').onclick = safe(async () => {
  const result = await op('vn.route.run', { route: $('route').value });
  const { mode, status: outcome, preview: route, diagnostics: issues } = result;
  showChecks(issues, route ? { mode, outcome, ending: route.ending, variables: route.variables, visited: route.visited, waiting: route.waiting } : result);
  status('路线模拟完成。');
});
$('play').onclick = safe(() => preview('play'));
$('export').onclick = safe(async () => {
  const output = await op('vn.project.export');
  if (output.directory) { showChecks([], output); status('试玩包已导出。'); }
  else showChecks(output.diagnostics);
});
window.addEventListener('message', event => {
  if (event.origin === location.origin && event.source === $('frame').contentWindow && event.data?.type === 'vn-playback') {
    status('试玩抵达 ' + event.data.nodeId + '。');
  }
});
document.addEventListener('keydown', event => {
  if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (project?.dirty) $('save').click();
  }
});
const ready = (async () => {
  project = await post('/status');
  if (project) $('project-path').value = project.root;
  await synchronize();
  status(project ? '可以开始编辑。' : '请选择项目目录。');
})();
void ready.catch(error => status(error.message, true));
const pulse = setInterval(() => {
  if (pending || !project) return;
  void post('/status').then(async next => {
    if (!next || pending || (next.identity.id === project.identity.id && next.revision === project.revision)) return;
    if (formEdited) { status('项目有外部修改。应用时将检查修订版本。'); return; }
    project = next;
    await synchronize();
    status('已同步编辑器操作。');
  }).catch(() => {});
}, 1000);
window.addEventListener('pagehide', () => { clearInterval(pulse); void post('/disconnect').catch(() => {}); }, { once: true });
export const app = { ready, get project() { return project; }, op };
