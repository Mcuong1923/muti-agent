import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../src/office/core/state.js';

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.style = { setProperty() {} }; this.dataset = {}; this.classList = { toggle() {} }; this.hidden = false; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  after(node) { elements.set(node.id, node); }
  remove() { elements.delete(this.id); }
  contains() { return false; }
  setAttribute(name, value) { (this.attributes ||= {})[name] = value; }
  addEventListener(name, fn) { (this.listeners ||= {})[name] = fn; }
}
const elements = new Map();
globalThis.document = { documentElement: { lang: 'vi', dataset: {} }, createElement: (tag) => new Element(tag), createElementNS: (_ns, tag) => new Element(tag), getElementById: (id) => elements.get(id) || null };
globalThis.location = { search: '' };
const { hqSection, safeHqEmail, renderAi } = await import('../src/office/ui/ai-accounts.js');
const text = (node) => [node.textContent || '', ...node.children.map(text)].join(' ');

test('HQ quota localizes API window keys while preserving safe model labels', () => {
  const windows = [
    { key: 'session', label: '5 giờ', pct: 40, resetsAt: 0 },
    { key: 'weekly', label: 'Tuần', pct: 50, resetsAt: 0 },
    { key: 'quota-2', label: 'Hạn mức 2', pct: 60, resetsAt: 0 },
    { key: 'Opus', label: 'Opus <model>', pct: 70, resetsAt: 0 },
    { key: 'safe-model', label: 'secret@example.test', pct: 80, resetsAt: 0 },
  ];
  for (const [lang, labels] of Object.entries({ vi: ['5 giờ', 'Tuần', 'Hạn mức 2'], en: ['5 h', 'Week', 'Quota 2'], th: ['5 ชม.', 'สัปดาห์', 'โควตา 2'] })) {
    document.documentElement.lang = lang;
    const content = text(hqSection([{ kind: 'claude', windows }]));
    for (const label of labels) assert.ok(content.includes(label));
    assert.ok(content.includes('Opus <model>'));
    assert.ok(content.includes('safe-model'));
    assert.doesNotMatch(content, /secret@example\.test/);
    if (lang !== 'vi') assert.doesNotMatch(content, /5 giờ|Tuần|Hạn mức 2/);
  }
});

test('HQ quota renders masked identities, valid windows and localized missing data', () => {
  assert.equal(safeHqEmail('real@example.test'), '');
  assert.equal(safeHqEmail('r***@example.test'), 'r***@example.test');
  for (const [lang, missing] of [['vi', 'chưa có'], ['en', 'no data'], ['th', 'ไม่มี']]) {
    document.documentElement.lang = lang;
    const content = text(hqSection([
      { kind: 'codex', maskedEmail: 'r***@example.test', windows: [{ label: '5h', pct: 42 }] },
      { kind: 'agy', maskedEmail: 'real@example.test', windows: [{ label: 'week', pct: 105 }] },
      { kind: 'claude' },
    ]));
    assert.match(content, /r\*\*\*@example\.test/);
    assert.doesNotMatch(content, /real@example\.test|105%/);
    assert.match(content, /42%/);
    assert.ok(content.toLowerCase().includes(missing));
  }
});

test('loads local HQ profiles without IDE seats and coalesces redraws', async () => {
  document.documentElement.lang = 'vi';
  elements.clear();
  for (const id of ['plan-ai', 'pop-plan', 'plan-tabs', 'plan-card', 'plan-pane-claude']) elements.set(id, new Element('div'));
  state.isLocal = true; state.ai = null; state.limits = null;
  let now = Date.now(), calls = 0, resolve;
  const originalNow = Date.now;
  Date.now = () => now;
  globalThis.fetch = (url, options) => {
    calls++;
    assert.equal(url, '/hq/api/accounts');
    assert.equal(options.headers['X-HQ'], '1');
    assert.equal(options.cache, 'no-store');
    return new Promise((r) => { resolve = r; });
  };
  try {
    renderAi(); renderAi();
    assert.equal(calls, 1);
    resolve({ ok: true, json: async () => ({ ok: true, accounts: [{ kind: 'codex', windows: [{ label: '5h', pct: 33 }] }] }) });
    await new Promise((r) => setImmediate(r));
    assert.match(text(elements.get('plan-hq-accounts')), /33%/);
    state.ai = { codex: { cli: true, list: [] } };
    renderAi();
    const tabs = elements.get('plan-tabs');
    tabs.children[1].listeners.click();
    assert.equal(tabs.children[1].attributes['aria-selected'], 'true');
    const heading = elements.get('plan-hq-accounts').children[0].children[0];
    assert.equal(heading.children[0].tag, 'span');
    assert.match(text(heading), /HQ/);
    now += 60000; renderAi();
    assert.equal(calls, 2);
    resolve({ ok: true, json: async () => ({ ok: true, accounts: [{ kind: 'codex', windows: [{ label: '5h', pct: 44 }] }] }) });
    await new Promise((r) => setImmediate(r));
    assert.match(text(elements.get('plan-hq-accounts')), /44%/);
    assert.equal(tabs.children[1].attributes['aria-selected'], 'true');
    state.isLocal = false; renderAi();
    assert.equal(elements.has('plan-hq-accounts'), false);
  } finally { Date.now = originalNow; }
});
