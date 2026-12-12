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
  setAttribute() {}
  addEventListener() {}
}
const elements = new Map();
globalThis.document = { documentElement: { lang: 'vi', dataset: {} }, createElement: (tag) => new Element(tag), getElementById: (id) => elements.get(id) || null };
globalThis.location = { search: '' };
const { hqSection, safeHqEmail, renderAi } = await import('../src/office/ui/ai-accounts.js');
const text = (node) => [node.textContent || '', ...node.children.map(text)].join(' ');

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
  let calls = 0, resolve;
  globalThis.fetch = () => { calls++; return new Promise((r) => { resolve = r; }); };
  renderAi(); renderAi();
  assert.equal(calls, 1);
  resolve({ ok: true, json: async () => ({ ok: true, accounts: [{ kind: 'codex', windows: [{ label: '5h', pct: 33 }] }] }) });
  await new Promise((r) => setImmediate(r));
  assert.match(text(elements.get('plan-hq-accounts')), /33%/);
  renderAi(); assert.equal(calls, 1);
  state.isLocal = false; renderAi();
  assert.equal(elements.has('plan-hq-accounts'), false);
});
