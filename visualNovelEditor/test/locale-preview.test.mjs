import test from 'node:test';
import assert from 'node:assert/strict';
import { previewPack, previewText } from '../web/locale-preview.mjs';

test('layout preview expands literals while preserving placeholders, plurals, fallback identity and source assets', () => {
  const source = { locale:'en', messages:{ line:'Hello {player.name}', count:{one:'{count} item',other:'{count} items'} }, assets:{ voice:'a.wav' } };
  const pack = previewPack(source,'en');
  assert.equal(pack.messages.line,'⟦Hello {player.name} ～～⟧');
  assert.match(pack.messages.count.other,/\{count\}/u);
  assert.equal(previewText('{name}'),'{name}');
  assert.equal(previewPack(source,'zh-Hans').messages.line,'↩en·line '+pack.messages.line);
  assert.equal(pack.assets,source.assets); assert.equal(source.messages.line,'Hello {player.name}');
});
