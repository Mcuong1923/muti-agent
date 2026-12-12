import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createT, LANGS } from '../../src/i18n/index.js';

function makeNode(tag = 'div', id = '') {
  const node = {
    tag,
    id,
    className: '',
    hidden: false,
    title: '',
    type: '',
    disabled: false,
    dataset: {},
    style: {},
    children: [],
    attrs: {},
    _text: '',
    classList: {
      set: new Set(),
      add(...cs) { cs.forEach((c) => this.set.add(c)); },
      remove(...cs) { cs.forEach((c) => this.set.delete(c)); },
      toggle(c, on) { if (on ?? !this.set.has(c)) this.set.add(c); else this.set.delete(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener() {},
    append(...items) {
      for (const item of items) {
        if (item != null && item !== false) this.children.push(item);
      }
    },
    replaceChildren(...items) {
      this._text = '';
      this.children = [];
      this.append(...items);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    get textContent() {
      if (!this.children.length) return this._text;
      return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(' ');
    },
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    },
  };
  return node;
}

const byId = new Map();
const getEl = (id) => {
  if (!byId.has(id)) byId.set(id, makeNode('div', id));
  return byId.get(id);
};

globalThis.document = {
  documentElement: { lang: 'en', dataset: { os: 'darwin' } },
  getElementById: (id) => getEl(id),
  createElement: (tag) => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
  createDocumentFragment: () => makeNode('#fragment'),
  addEventListener: () => {},
};
globalThis.window = globalThis;
globalThis.location = { search: '' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const { state } = await import('../../src/office/core/state.js');
const { windowLabel, liveWindows, renderLimits } = await import('../../src/office/ui/mac-drawer.js');

const future = () => Date.now() + 3_600_000;

test('windowLabel localizes session, weekly, legacy and model-week labels across vi, en, th', () => {
  const cases = [
    ['vi', '5 giờ', 'Tuần', 'Opus (tuần)', 'Sonnet (tuần)'],
    ['en', '5 h', 'Week', 'Opus (week)', 'Sonnet (week)'],
    ['th', '5 ชม.', 'สัปดาห์', 'Opus (สัปดาห์)', 'Sonnet (สัปดาห์)'],
  ];
  for (const [lang, fiveHour, week, opusWeek, sonnetWeek] of cases) {
    const tr = createT(lang);
    assert.equal(windowLabel({ key: 'session', label: '5 giờ' }, tr), fiveHour);
    assert.equal(windowLabel({ key: 'weekly', label: 'Tuần' }, tr), week);
    assert.equal(windowLabel({ key: 'weekly', label: '7 ngày' }, tr), week);
    assert.equal(windowLabel({ key: 'weekly:Opus', weekOf: 'Opus', label: 'Opus (tuần)' }, tr), opusWeek);
    assert.equal(windowLabel({ key: 'weekly:Sonnet', label: 'Sonnet (tuần)' }, tr), sonnetWeek);
    assert.equal(windowLabel({ key: 'opus', label: 'Opus (tuần)' }, tr), opusWeek);
    assert.equal(windowLabel({ key: 'opus', label: 'Opus (week)' }, tr), opusWeek);
    assert.equal(windowLabel({ key: 'opus', label: 'Opus (สัปดาห์)' }, tr), opusWeek);
    assert.equal(windowLabel({ key: 'custom', label: 'Extra' }, tr), 'Extra');
  }
});

test('renderLimits never leaks Vietnamese "Tuần" or "5 giờ" into #plan-mini, tooltip, or rows on en and th', () => {
  const resetsAt = future();
  state.limitsNote = '';
  state.ai = null;
  state.limits = {
    at: Date.now(),
    account: { plan: 'Max', org: '' },
    windows: [
      { key: 'session', label: '5 giờ', pct: 25, resetsAt },
      { key: 'weekly', label: 'Tuần', pct: 72, resetsAt },
      { key: 'weekly:Opus', weekOf: 'Opus', label: 'Opus (tuần)', pct: 40, resetsAt },
    ],
    others: [
      {
        name: 'alt',
        label: 'alt',
        windows: [
          { key: 'session', label: '5 giờ', pct: 18, resetsAt },
          { key: 'weekly', label: 'Tuần', pct: 40, resetsAt },
          { key: 'weekly:Sonnet', weekOf: 'Sonnet', label: 'Sonnet (tuần)', pct: 12, resetsAt },
        ],
      },
    ],
  };

  for (const [lang, expectedWeek, expectedFive, expectedOpus, expectedSonnet] of [
    ['en', 'Week', '5 h', 'Opus (week)', 'Sonnet (week)'],
    ['th', 'สัปดาห์', '5 ชม.', 'Opus (สัปดาห์)', 'Sonnet (สัปดาห์)'],
    ['vi', 'Tuần', '5 giờ', 'Opus (tuần)', 'Sonnet (tuần)'],
  ]) {
    document.documentElement.lang = lang;
    renderLimits();

    const mini = getEl('plan-mini').textContent;
    const title = getEl('btn-plan').title;
    const rows = getEl('plan-rows').textContent;

    assert.equal(mini, `${expectedWeek} 72% · alt 40%`);
    assert.ok(title.includes(`${expectedFive} 25%`), `${lang} title missing fiveHour: ${title}`);
    assert.ok(title.includes(`${expectedWeek} 72%`), `${lang} title missing week: ${title}`);
    assert.ok(rows.includes(expectedFive), `${lang} rows missing fiveHour: ${rows}`);
    assert.ok(rows.includes(expectedWeek), `${lang} rows missing week: ${rows}`);
    assert.ok(rows.includes(expectedOpus), `${lang} rows missing opus modelWeek: ${rows}`);
    assert.ok(rows.includes(expectedSonnet), `${lang} rows missing sonnet modelWeek: ${rows}`);

    if (lang !== 'vi') {
      for (const [where, text] of [['#plan-mini', mini], ['#btn-plan title', title], ['#plan-rows', rows]]) {
        assert.doesNotMatch(text, /\bTuần\b|tuần|5 giờ|7 ngày/u, `${lang} leaked Vietnamese in ${where}: ${text}`);
      }
    }
  }
});

test('renderLimits localizes model-week tightest window and legacy five/seven windows', () => {
  const resetsAt = future();
  state.limits = {
    at: Date.now(),
    windows: [
      { key: 'session', label: '5 giờ', pct: 10, resetsAt },
      { key: 'weekly:Opus', weekOf: 'Opus', label: 'Opus (tuần)', pct: 75, resetsAt },
    ],
  };

  for (const [lang, expected] of [
    ['en', 'Opus (week) 75%'],
    ['th', 'Opus (สัปดาห์) 75%'],
    ['vi', 'Opus (tuần) 75%'],
  ]) {
    document.documentElement.lang = lang;
    renderLimits();
    assert.equal(getEl('plan-mini').textContent, expected);
  }

  state.limits = {
    at: Date.now(),
    five: { pct: 12, resetsAt },
    seven: { pct: 64, resetsAt },
  };
  document.documentElement.lang = 'en';
  assert.deepEqual(liveWindows().map((w) => w.label), ['5 h', 'Week']);
  document.documentElement.lang = 'th';
  assert.deepEqual(liveWindows().map((w) => w.label), ['5 ชม.', 'สัปดาห์']);
});

test('src/office/ui/mac-drawer.js has no hardcoded Vietnamese strings in executable code', () => {
  const file = path.resolve(import.meta.dirname, '../../src/office/ui/mac-drawer.js');
  const src = fs.readFileSync(file, 'utf8');
  const withoutComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|[^:\\])\/\/.*$/, '$1'))
    .join('\n');

  const viDiacritics = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
  const offenders = withoutComments
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line.trim() }))
    .filter(({ text }) => viDiacritics.test(text));

  assert.deepEqual(offenders, [], `Found hardcoded Vietnamese in mac-drawer.js: ${JSON.stringify(offenders)}`);
});

test('mac.plan window label keys exist across en, vi, th with matching slots', () => {
  for (const lang of ['en', 'vi', 'th']) {
    const plan = LANGS[lang]?.dict?.mac?.plan;
    assert.ok(plan?.fiveHour, `${lang} missing mac.plan.fiveHour`);
    assert.ok(plan?.week, `${lang} missing mac.plan.week`);
    assert.ok(plan?.modelWeek?.includes('{model}'), `${lang} missing {model} in mac.plan.modelWeek`);
  }
});
