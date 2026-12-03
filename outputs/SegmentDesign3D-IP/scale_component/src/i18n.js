import catalog from '../../ui_en.json' with {type: 'json'};

let locale = 'ja', dynamic = {};
const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;
const field = /\{(\d+)\}/g;
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const templates = Object.entries(catalog).filter(([j]) => /\{\d+\}/.test(j))
  .sort((a, b) => b[0].replace(field, '').length - a[0].replace(field, '').length)
  .map(([j, e]) => [new RegExp('^' + j.split(/(\{\d+\})/).map(s => /^\{\d+\}$/.test(s) ? '([\\s\\S]*?)' : escape(s)).join('') + '$'), e]);
const fragments = Object.entries(catalog).filter(([j]) => !/\{\d+\}/.test(j)).sort((a,b) => b[0].length-a[0].length);

export function setLanguage(language, translations = {}) {
  locale = language === 'en' ? 'en' : 'ja';
  dynamic = translations ?? {};
}

export function translate(value, depth = 0) {
  if (locale !== 'en' || typeof value !== 'string' || !japanese.test(value)) return value;
  if (typeof dynamic[value] === 'string') return dynamic[value];
  if (catalog[value]) return catalog[value];
  if (depth < 4) for (const [pattern, english] of templates) {
    const match = value.match(pattern);
    if (match) return english.replace(field, (_, index) => translate(match[Number(index) + 1], depth + 1));
  }
  let output = value;
  for (const [j, e] of fragments) output = output.replaceAll(j, e);
  return japanese.test(output) ? 'Translation pending.' : output;
}

export function localizedText(element, source) {
  if (element.dataset) element.dataset.uiText = source;
  element.textContent = translate(source);
}

export function localizedAttribute(element, attribute, source) {
  if (element.dataset) element.dataset[attribute === 'title' ? 'uiTitle' : 'uiAria'] = source;
  if (attribute === 'title') element.title = translate(source);
  else element.setAttribute(attribute, translate(source));
}

export function localizeDocument(document) {
  for (const element of document.querySelectorAll('[data-ui-text], [data-ui-title], [data-ui-aria]')) {
    if (element.dataset.uiText != null) element.textContent = translate(element.dataset.uiText);
    if (element.dataset.uiTitle != null) element.title = translate(element.dataset.uiTitle);
    if (element.dataset.uiAria != null) element.setAttribute('aria-label', translate(element.dataset.uiAria));
  }
}
