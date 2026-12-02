/** Build transient preview packs for the existing I18n resolver. Source packs and saves stay untouched. */
export function previewText(template, expansion = 0.3) {
  const literal = template.replace(/\{[\w.]+\}/gu, '');
  if (!literal.trim()) return template;
  // Put padding at word boundaries to exercise line wrapping in short buttons as well as long dialogue.
  const padding = Math.ceil(Array.from(literal).length * expansion);
  return '⟦' + template + ' ' + '～'.repeat(padding) + '⟧';
}

export function previewPack(pack, primary) {
  const messages = Object.create(null);
  for (const [key, value] of Object.entries(pack.messages)) {
    const text = source => (pack.locale === primary ? '' : '↩' + pack.locale + '·' + key + ' ') + previewText(source);
    messages[key] = typeof value === 'string' ? text(value) :
      Object.fromEntries(Object.entries(value).map(([rule, source]) => [rule, text(source)]));
  }
  return { ...pack, messages };
}
