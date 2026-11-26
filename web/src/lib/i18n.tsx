import { Fragment, createElement, type ReactNode } from 'react';

/**
 * Interface language: English or Tamil.
 *
 * The English text in the code is the key. `tr('Save')` returns the Tamil entry from
 * src/i18n/ta (or the English text when there is none), so nothing is ever blank.
 * The Tamil dictionary is a separate chunk, downloaded only by people who choose Tamil, and it is
 * loaded before the app's modules run (see main.tsx). Changing the language reloads the page, so
 * every label, list and status name is translated consistently, including module-level constants.
 *
 * - tr(text, ...args)        static text; {0} {1} or {name} placeholders are filled from args
 * - trn(text, { name: <x/> }) the same, but placeholders may be React elements (rich text)
 * - trs(text)                text that arrives at run time (server errors, notifications, toasts):
 *                            exact match first, then the dictionary's placeholder entries as patterns
 */
export type Lang = 'en' | 'ta';
const STORE = 'po.lang';

function detect(): Lang {
  try {
    const v = localStorage.getItem(STORE);
    if (v === 'ta' || v === 'en') return v;
    if (v) localStorage.removeItem(STORE); // a language that is no longer offered
  } catch {
    /* storage unavailable */
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ta') ? 'ta' : 'en';
}

let current: Lang = typeof window === 'undefined' ? 'en' : detect();
let dict: Record<string, string> = {};
let patterns: { re: RegExp; keys: string[]; out: string }[] | null = null;
const missing = new Set<string>();

export const getLang = (): Lang => current;
export const isTamil = () => current === 'ta';
/** Locale for dates and numbers. */
export const locale = () => (current === 'ta' ? 'ta-IN' : 'en-IN');

/** Loads the dictionary for the chosen language. Call once, before importing the app. */
export async function loadLanguage() {
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  if (current !== 'ta') return;
  try {
    const m = await import('../i18n/ta');
    dict = m.default;
  } catch {
    current = 'en';
    if (typeof document !== 'undefined') document.documentElement.lang = 'en';
  }
}

/** For tests: install a dictionary directly. */
export function __setDictionary(lang: Lang, d: Record<string, string>) {
  current = lang;
  dict = d;
  patterns = null;
}

export function setLang(l: Lang) {
  if (l === current) return;
  try {
    localStorage.setItem(STORE, l);
  } catch {
    /* ignore */
  }
  window.location.reload();
}

type Args = (string | number | null | undefined)[] | [Record<string, string | number | null | undefined>];

function fill(s: string, args: Args) {
  if (!args.length) return s;
  const named = args.length === 1 && args[0] !== null && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : null;
  return s.replace(/\{(\w+)\}/g, (m, k) => {
    const v = named ? named[k] : (args as unknown[])[Number(k)];
    return v === undefined || v === null ? (named || /^\d+$/.test(k) ? '' : m) : String(v);
  });
}

function lookup(s: string): string {
  if (current === 'en' || !s) return s;
  const hit = dict[s];
  if (hit !== undefined) return hit;
  // keys are stored trimmed: " Once approved…" finds "Once approved…" and keeps its spaces
  const t = s.trim();
  if (t !== s && dict[t] !== undefined) return s.replace(t, dict[t]);
  if (import.meta.env?.DEV && !missing.has(s) && /[a-z]/i.test(s)) {
    missing.add(s);
    (window as any).__missingTa = [...missing];
  }
  return s;
}

/** Translate static text. */
export function tr(s: string, ...args: Args): string {
  return fill(lookup(s), args);
}

/** Translate text whose placeholders are React nodes, e.g. trn('{n} waiting', { n: <b>4</b> }). */
export function trn(s: string, parts: Record<string, ReactNode>): ReactNode {
  const out = lookup(s);
  const nodes: ReactNode[] = [];
  let last = 0;
  out.replace(/\{(\w+)\}/g, (m, k, at: number) => {
    if (at > last) nodes.push(out.slice(last, at));
    nodes.push(k in parts ? parts[k] : m);
    last = at + m.length;
    return m;
  });
  if (last < out.length) nodes.push(out.slice(last));
  return createElement(Fragment, null, ...nodes.map((n, i) => createElement(Fragment, { key: i }, n)));
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile() {
  patterns = [];
  for (const [k, v] of Object.entries(dict)) {
    if (!k.includes('{')) continue;
    // only specific templates act as patterns: "{0} for {1}" would swallow unrelated messages
    if (k.replace(/\{\w+\}/g, '').replace(/[^A-Za-z]/g, '').length < 8) continue;
    const keys: string[] = [];
    let src = '';
    let last = 0;
    k.replace(/\{(\w+)\}/g, (m, name: string, at: number) => {
      src += `${esc(k.slice(last, at))}(.+?)`;
      keys.push(name);
      last = at + m.length;
      return m;
    });
    src += esc(k.slice(last));
    patterns.push({ re: new RegExp(`^${src}$`, 's'), keys, out: v });
  }
  // longer (more specific) templates first
  patterns.sort((a, b) => b.re.source.length - a.re.source.length);
}

/** Translate text produced at run time (server messages, notifications). Unknown text stays English. */
export function trs(s: string | null | undefined): string {
  if (!s) return s ?? '';
  if (current === 'en') return s;
  const hit = dict[s];
  if (hit !== undefined) return hit;
  // "Message — details": translate both halves
  const dash = s.indexOf(' — ');
  if (dash > 0) return `${trs(s.slice(0, dash))} — ${trs(s.slice(dash + 3))}`;
  if (!patterns) compile();
  for (const p of patterns!) {
    const m = p.re.exec(s);
    if (!m) continue;
    const vals: Record<string, string> = {};
    p.keys.forEach((k, i) => {
      const v = m[i + 1];
      vals[k] = dict[v] ?? v;
    });
    return p.out.replace(/\{(\w+)\}/g, (mm, k) => vals[k] ?? mm);
  }
  return s;
}

/** Kept for components that read the language from a hook. */
export const useI18n = () => ({ lang: current, setLang, t: tr });

export function LangSwitch({ compact }: { compact?: boolean }) {
  return (
    <div className={`lang-switch${compact ? ' compact' : ''}`} role="group" aria-label="English or Tamil / ஆங்கிலம் அல்லது தமிழ்">
      <button type="button" lang="en" aria-pressed={current === 'en'} onClick={() => setLang('en')}>
        EN
      </button>
      <button type="button" lang="ta" aria-pressed={current === 'ta'} onClick={() => setLang('ta')}>
        தமிழ்
      </button>
    </div>
  );
}
