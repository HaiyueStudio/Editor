import { HaiyueEngine } from '@haiyue/engine';
import { OwnerSafeAudioMixer } from '@haiyue/engine/audio';
import { I18n } from '@haiyue/extensions/i18n';
import { createVisualNovel } from '@haiyue/extensions/visual-novel';

import { previewPack, previewText } from './locale-preview.mjs';

let layoutQA = false;
const $ = id => document.getElementById(id);
const setStatus = text => { $('status').textContent = text; };
const engine = new HaiyueEngine({ canvas: $('stage'), msaaSamples: 1, renderProfile: 'simple' });
const mixer = new OwnerSafeAudioMixer();
let session, locale, configuration, story, unsubscribe, choiceSave;
let routeIndex = 0, routing = false, priorChoice = null, oldChoices = '', routeEnabled = false;
let ending = null;
const selections = [];
const base = new URL('./', location.href);
function storageNamespace() {
  const key = 'haiyue:vn:' + (location.pathname.startsWith('/play/') ? (layoutQA ? 'layout-qa:' : 'editor:') : 'player:') + story.definition.narrative.id + ':';
  return { getItem: name => localStorage.getItem(key + name), setItem: (name, value) => localStorage.setItem(key + name, value),
    removeItem: name => localStorage.removeItem(key + name) };
}
function choose(id) {
  const nodeId = session.view.reading?.nodeId;
  if (session.choose(id)) selections.push({ nodeId, choiceId: id });
}
function paint() {
  const view = session.view;
  const reading = view.reading;
  $('start-card').hidden = !!reading;
  $('toolbar').hidden = !reading || configuration.mode === 'shot';
  $('next').disabled = reading?.kind !== 'dialogue' || !!view.transitioning;
  $('save').disabled = !['dialogue', 'choice'].includes(reading?.kind);
  $('checkpoint').disabled = !choiceSave;
  $('reading').textContent = configuration.mode === 'shot' || !reading ? '' : reading.speaker ? reading.speaker + '　' + reading.text : reading.text;
  if (reading?.kind === 'choice' && reading.nodeId !== priorChoice && !view.transitioning) {
    priorChoice = reading.nodeId;
    choiceSave = session.save('last-choice').then(() => true, () => false);
    $('checkpoint').disabled = false;
  }
  if (reading?.kind !== 'choice') priorChoice = null;
  const choices = reading?.choices ?? [];
  const signature = JSON.stringify(choices);
  if (oldChoices !== signature) {
    oldChoices = signature;
    $('choices').replaceChildren(...choices.map(choice => {
      const button = document.createElement('button');
      button.textContent = choice.text;
      button.dataset.choice = choice.id;
      button.disabled = !choice.enabled;
      button.onclick = () => choose(choice.id);
      return button;
    }));
  }
  if (layoutQA && $('qa-history').open) {
    $('history-entries').replaceChildren(...view.history.map(entry => {
      const li = document.createElement('li');
      li.textContent = locale.text(entry.textKey, entry.params);
      return li;
    }));
  }
  if (reading?.kind === 'end' && ending !== reading.nodeId) {
    ending = reading.nodeId;
    routing = false;
    window.parent.postMessage({ type: 'vn-playback', nodeId: reading.nodeId, lineId: reading.lineId, selections }, location.origin);
  }
}
function advanceRoute() {
  const view = session?.view;
  if (!routing || !view?.reading || view.transitioning) return;
  const reading = view.reading;
  if (reading.kind === 'dialogue') session.advance();
  else if (reading.kind === 'choice') {
    const step = story.routes[configuration.route].steps.filter(item => item.choiceId)[routeIndex];
    if (step?.nodeId === reading.nodeId && reading.choices.some(option => option.id === step.choiceId && option.enabled)) {
      routeIndex++;
      choose(step.choiceId);
    } else {
      routing = false;
      setStatus('路线在当前选择暂停。');
    }
  }
}
async function start(useRoute = routeEnabled) {
  routeEnabled = useRoute;
  const route = useRoute && story.routes[configuration.route];
  routing = !!route;
  routeIndex = 0;
  selections.length = 0;
  priorChoice = null;
  choiceSave = undefined;
  ending = null;
  await session.start(crypto.randomUUID(), route ? route.initial : undefined);
  if (routing) session.setPreferences({ textSpeed: 0 });
}
function button(id, operation) {
  $(id).onclick = () => Promise.resolve().then(operation).catch(error => setStatus(error.message));
}
const ready = (async () => {
  story = await fetch(new URL('compiled.json', base)).then(response => {
    if (!response.ok) throw new Error('找不到编译台本。');
    return response.json();
  });
  configuration = await fetch(new URL('session.json', base))
    .then(async response => response.ok ? response.json() : { mode: 'play', route: null })
    .catch(() => ({ mode: 'play', route: null }));
  layoutQA = configuration.authoring === true && new URLSearchParams(location.search).get('layout-qa') === '1';
  await engine.init();
  const primary = story.routes[configuration.route]?.locale ?? story.defaultLocale;
  locale = new I18n({ locale: primary, fallbackLocale: story.defaultLocale });
  for (const pack of Object.values(story.locales)) locale.register(layoutQA ? previewPack(pack, primary) : pack);
  session = createVisualNovel({ engine, i18n: locale, story, mixer, assetRoot: new URL('project/', base),
    storage: storageNamespace(), manualSlots: ['user-slot', 'last-choice'],
    music: configuration.mode === 'play' ? ['music', 'wind'].find(key => story.definition.assets[key]?.kind === 'audio') : undefined,
    onError: error => setStatus(error.message),
  });
  unsubscribe = session.subscribe(paint);
  engine.run();
  routeEnabled = configuration.mode === 'play' && !!story.routes[configuration.route];
  $('play').textContent = routeEnabled ? '按路线试玩' : '开始试玩';
  $('free-play').hidden = !routeEnabled;
  if (layoutQA) {
    $('qa-history').hidden = false;
    $('qa-history').ontoggle = () => { if ($('qa-history').open) paint(); };
    for (const el of document.querySelectorAll('#toolbar button, .start-actions button')) el.textContent = previewText(el.textContent);
  }
  $('play').disabled = false;
  setStatus('');
  if (configuration.mode === 'shot') await start();
})();
const timer = setInterval(advanceRoute, 150);
button('play', async () => { await mixer.unlock(); await start(); });
button('free-play', async () => { await mixer.unlock(); await start(false); });
button('restart', start);
button('next', () => session.advance());
button('save', async () => { await session.save('user-slot'); setStatus('已保存。'); });
button('load', async () => { routing = false; setStatus(await session.load('user-slot') ? '已读取。' : '这个位置还没有存档。'); });
button('checkpoint', async () => { routing = false; if (await choiceSave) await session.load('last-choice'); });
window.addEventListener('pagehide', () => {
  clearInterval(timer); unsubscribe?.();
  void Promise.resolve(session?.dispose()).finally(() => { locale?.dispose(); mixer.dispose(); engine.destroy(); });
}, { once: true });
void ready.catch(error => setStatus(error.message));
export const player = { ready, engine, get session() { return session; } };
