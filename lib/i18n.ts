import type { Page } from '@playwright/test';
import type { Lang } from '../config/sites';

/**
 * Words that only belong to one of the three languages. A text segment made
 * mostly of another language's words is reported as untranslated / mixed.
 * Words shared by the languages (casino, bonus, slots, depositar, para, ...)
 * are deliberately left out.
 */
const MARKERS: Record<Lang, Set<string>> = {
  en: new Set(
    `the and your you welcome quest quests deposit withdraw withdrawal login sign play now free spins claim more back
     close loading error success balance history settings search games game bet bets win wins winner winners new
     popular available active details terms conditions privacy account profile logout register cancel confirm save
     continue next previous show hide see view get all my rewards reward missions mission shop level levels points`
      .split(/\s+/)
      .filter(Boolean),
  ),
  es: new Set(
    `el los las del y tu tus usted juego juegos apuesta apuestas cuenta ganar iniciar sesión registrarse tragamonedas
     ganadores retiro bono bonos términos privacidad ayuda también más ahora gratis giros jugar historial misiones
     tienda nivel puntos recompensas contraseña olvidaste regístrate`
      .split(/\s+/)
      .filter(Boolean),
  ),
  pt: new Set(
    `jogo jogos aposta apostas conta ganhe você vocês saque cadastro cadastre bônus não são também mais ganhadores os
     das dos do da com em seu sua jogar histórico missões loja recompensas senha esqueceu agora rodadas grátis`
      .split(/\s+/)
      .filter(Boolean),
  ),
};

const OTHER: Record<Lang, Lang[]> = { es: ['en', 'pt'], pt: ['en', 'es'], en: ['es', 'pt'] };

export interface TextIssue {
  text: string;
  problem: string;
}

function words(text: string): string[] {
  return text.toLowerCase().match(/\p{L}+/gu) ?? [];
}

/** Placeholders and raw keys that leaked into the UI. */
const LEAK = /%[sd]|\{\{?\s*[\w.]+\s*\}?\}|\bundefined\b|\bNaN\b|\[object Object\]/;
const RAW_KEY = /^[a-z0-9]+(?:[._][a-z0-9]+){2,}$/;

export function detectTextIssues(segments: string[], lang: Lang): TextIssue[] {
  const issues: TextIssue[] = [];
  for (const text of segments) {
    if (LEAK.test(text)) issues.push({ text, problem: 'placeholder or technical value in UI' });
    if (RAW_KEY.test(text.trim())) issues.push({ text, problem: 'looks like an untranslated key' });
    const w = words(text);
    if (!w.length) continue;
    const own = w.filter((x) => MARKERS[lang].has(x)).length;
    for (const other of OTHER[lang]) {
      const foreign = w.filter((x) => MARKERS[other].has(x)).length;
      if (foreign > own && foreign / w.length >= 0.5) {
        issues.push({ text, problem: `looks like ${other}, page language is ${lang}` });
        break;
      }
    }
  }
  return issues;
}

/** Visible text nodes, skipping scripts, hidden elements and game tiles (game names are not translated). */
export async function visibleTextSegments(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('script,style,noscript,iframe,[aria-hidden="true"],a[href*="/game/"]')) continue;
      const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (t.length < 2 || !/\p{L}/u.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      out.add(t);
    }
    return [...out];
  });
}

// ---------- translation dictionaries (/apg/v0/widgets/translations/widget/<lang>/<widget>) ----------

export const TRANSLATION_URL = /\/widgets\/translations\/widget\/([a-z]{2})(?:-[A-Za-z]+)?\/([\w-]+)/;
export type Dict = Record<string, string>;
/** lang → widget → dictionary */
export type DictSet = Map<string, Map<string, Dict>>;

export interface DictIssue {
  severity: 'error' | 'warning';
  lang: string;
  widget: string;
  key?: string;
  problem: string;
}

const PLACEHOLDER = /%[sd]|\{\{?\s*[\w.]+\s*\}?\}/g;
const placeholders = (s: string) => (s.match(PLACEHOLDER) ?? []).sort().join(' ');

/** Compares each language's dictionaries with the reference language (normally en). */
export function compareDictionaries(dicts: DictSet, reference: string): DictIssue[] {
  const issues: DictIssue[] = [];
  const ref = dicts.get(reference);
  if (!ref) return issues;
  for (const [lang, widgets] of dicts) {
    if (lang === reference) continue;
    for (const [widget, refDict] of ref) {
      const dict = widgets.get(widget);
      if (!dict) continue; // widget not loaded on this language's pages
      const refKeys = Object.keys(refDict);
      if (refKeys.length && !Object.keys(dict).length) {
        issues.push({ severity: 'error', lang, widget, problem: `dictionary is empty (${refKeys.length} keys in ${reference})` });
        continue;
      }
      for (const key of refKeys) {
        const v = dict[key];
        const r = refDict[key];
        if (v === undefined) issues.push({ severity: 'error', lang, widget, key, problem: 'missing key' });
        else if (!v.trim()) issues.push({ severity: 'error', lang, widget, key, problem: 'empty value' });
        else if (placeholders(v) !== placeholders(r)) {
          issues.push({ severity: 'error', lang, widget, key, problem: `placeholders differ: "${v}" vs "${r}"` });
        } else if (v === r && words(r).length >= 3) {
          issues.push({ severity: 'warning', lang, widget, key, problem: `same text as ${reference}: "${v}"` });
        }
      }
    }
  }
  return issues;
}
