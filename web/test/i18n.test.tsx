import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { __setDictionary, tr, trn, trs } from '../src/lib/i18n';
import ta from '../src/i18n/ta';

describe('interface language', () => {
  afterAll(() => __setDictionary('en', {}));

  it('returns English unchanged and fills placeholders', () => {
    __setDictionary('en', {});
    expect(tr('Save')).toBe('Save');
    expect(tr('Change your {0}', 'name')).toBe('Change your name');
    expect(tr('Hello {name}', { name: 'Asha' })).toBe('Hello Asha');
  });

  it('translates to Tamil, keeps unknown text, and keeps surrounding spaces', () => {
    __setDictionary('ta', { Save: 'சேமி', 'Once approved': 'ஒப்புதல் கிடைத்ததும்' });
    expect(tr('Save')).toBe('சேமி');
    expect(tr('Not in the dictionary')).toBe('Not in the dictionary');
    expect(tr(' Once approved')).toBe(' ஒப்புதல் கிடைத்ததும்');
  });

  it('reorders placeholders, including React nodes', () => {
    __setDictionary('ta', { 'On this demo network: {0} waiting for a heart, {1} transplanted.': 'இதயத்துக்காக {0} பேர் காத்திருக்கிறார்கள், {1} பேருக்கு உறுப்பு மாற்று நடந்துள்ளது.' });
    const html = renderToStaticMarkup(<p>{trn('On this demo network: {0} waiting for a heart, {1} transplanted.', { 0: <b>45</b>, 1: <b>13</b> })}</p>);
    expect(html).toBe('<p>இதயத்துக்காக <b>45</b> பேர் காத்திருக்கிறார்கள், <b>13</b> பேருக்கு உறுப்பு மாற்று நடந்துள்ளது.</p>');
  });

  it('translates server messages by pattern, translating known values inside them', () => {
    __setDictionary('ta', { '{0} not found': '{0} கிடைக்கவில்லை', Case: 'கேஸ்', 'Unit {0} is {1}, request is for {2}': 'அலகு {0}: {1}, கோரிக்கை {2}-க்கு', '{0} {1}': '{0} {1}', '{0} for {1}': '{1} க்கு {0}' });
    expect(trs('Case not found')).toBe('கேஸ் கிடைக்கவில்லை');
    expect(trs('Unit A12 is O+, request is for B+')).toBe('அலகு A12: O+, கோரிக்கை B+-க்கு');
    // generic templates never act as patterns, so unrelated text is left alone
    expect(trs('Something else entirely')).toBe('Something else entirely');
    expect(trs('Organ is reserved for X')).toBe('Organ is reserved for X');
    expect(trs('Validation failed — mobile: Required')).toBe('Validation failed — mobile: Required');
  });

  it('the Tamil dictionary keeps every placeholder it uses from the English key', () => {
    const bad = Object.entries(ta).filter(([k, v]) => [...v.matchAll(/\{(\w+)\}/g)].some((m) => !k.includes(`{${m[1]}}`)));
    expect(bad).toEqual([]);
    expect(Object.keys(ta).length).toBeGreaterThan(2500);
  });

  it('every English string in the app and the server messages has a Tamil translation', () => {
    const scripts = path.resolve(__dirname, '..', 'scripts');
    execFileSync(process.execPath, [path.join(scripts, 'i18n-extract.mjs')], { stdio: 'pipe' });
    const out = execFileSync(process.execPath, [path.join(scripts, 'i18n-check.mjs')], { stdio: 'pipe' }).toString();
    expect(out).toMatch(/web: \d+ keys, 0 missing/);
  }, 120_000);
});
