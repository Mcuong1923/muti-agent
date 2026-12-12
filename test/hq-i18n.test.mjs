import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const flatten = (obj, prefix = '') => Object.entries(obj).flatMap(([key, value]) => {
  const path = prefix ? `${prefix}.${key}` : key;
  return value && typeof value === 'object' ? flatten(value, path) : [[path, value]];
});

test('Thai translations retain English keys and interpolation parameters', async () => {
  for (const file of ['drawer', 'cli', 'server']) {
    const en = Object.fromEntries(flatten((await import(`../src/i18n/locales/en/${file}.js`)).default));
    const th = Object.fromEntries(flatten((await import(`../src/i18n/locales/th/${file}.js`)).default));
    for (const [key, value] of Object.entries(en)) {
      assert.equal(typeof th[key], 'string', `${file}.${key}`);
      const params = (text) => [...new Set(text.match(/\{\w+\}/g) || [])].sort();
      assert.deepEqual(params(th[key]), params(value), `${file}.${key}`);
    }
  }
});

test('HQ mobile progress and immersive modes retain visibility rules', async () => {
  const css = await readFile(new URL('../src/styles/group-chat.css', import.meta.url), 'utf8');
  const base = await readFile(new URL('../src/styles/base.css', import.meta.url), 'utf8');
  assert.match(css, /\.zc\.is-hq \.zc-bar\.can-send-empty \.zc-when-empty\s*\{\s*display:\s*none/);
  for (const mode of ['is-phone', 'is-photo', 'is-replay', 'is-fp']) assert.match(base, new RegExp(`\\.${mode} #hq-link`));
});
