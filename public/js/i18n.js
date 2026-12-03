// Council: interface language.
// Author: Vugar Safarzada
import { LANGS } from '/shared/catalog.js';
import { STRINGS } from './strings.js';

let lang = 'az';
export const currentLang = () => lang;
export const locale = () => LANGS.find((l) => l.id === lang).locale;
export function setLang(next) {
  lang = LANGS.some((l) => l.id === next) ? next : 'az';
  document.documentElement.lang = lang;
}

const INDEX = Object.fromEntries(LANGS.map((l, i) => [l.id, i]));
const plural = { ru: new Intl.PluralRules('ru'), en: new Intl.PluralRules('en') };

/**
 * Looks up a string and fills {name} places. "{n|one|few|many}" picks the right Russian form,
 * "{n|one|many}" the right English one.
 */
export function t(key, params = {}) {
  const text = STRINGS[key]?.[INDEX[lang]] ?? STRINGS[key]?.[0] ?? key;
  return text.replace(/\{(\w+)(?:\|([^}]+))?\}/g, (_, name, forms) => {
    const value = params[name] ?? '';
    if (!forms) return value;
    const options = forms.split('|');
    const rule = plural[lang]?.select(Number(value)) ?? 'other';
    return options[options.length === 3 ? { one: 0, few: 1 }[rule] ?? 2 : rule === 'one' ? 0 : 1];
  });
}

/** Picks the current language from a { az, en, ru } object. Plain strings written by the user stay as they are. */
export const tr = (value) => (value && typeof value === 'object' ? value[lang] ?? value.en : value ?? '');

/** Turns a server error { code, params } into a sentence. */
export const errorText = (error) => t(`err.${error?.code ?? 'server'}`, { ...error?.params });
