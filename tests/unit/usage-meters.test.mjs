import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createT } from '../../src/i18n/index.js';
import { quotaRows } from '../../server/antigravity-accounts.mjs';
import { antigravityRows, codexRows, usageMeters } from '../../src/office/ui/usage-meters.js';

const now = 2_000_000_000_000;
const later = now + 5000;
const tr = createT('vi');
const forTool = (cards, tool) => cards.filter((card) => card.title.split(' · ')[0] === tool);

test('Codex keeps both windows and replaces the readings and name when the seat switches', () => {
  const list = [
    { id: 'a', label: 'Pro', windows: [{ key: 'weekly', pct: 62, resetsAt: later }] },
    { id: 'b', email: 'dev@example.test', windows: [{ key: 'session', pct: 0, resetsAt: later }] },
  ];
  const cards = (id) => forTool(usageMeters(null, { codex: { now: id, list } }, tr, now), 'Codex');
  assert.deepEqual(cards('a'), [
    { title: 'Codex · 5 giờ', account: 'Pro', pct: null, resetsAt: null },
    { title: 'Codex · Tuần', account: 'Pro', pct: 62, resetsAt: later },
  ]);
  assert.deepEqual(cards('b'), [
    { title: 'Codex · 5 giờ', account: 'dev', pct: 0, resetsAt: later },
    { title: 'Codex · Tuần', account: 'dev', pct: null, resetsAt: null },
  ]);
  for (const id of [null, 'removed']) {
    assert.ok(cards(id).every((c) => c.pct === null && c.account === '' && c.resetsAt === null));
  }
});

test('expired, absent and invalid percentages stay unknown, including exactly at reset', () => {
  const card = (row) => forTool(usageMeters(null, {
    codex: { now: 'a', list: [{ id: 'a', windows: [null, { key: 'weekly', ...row }] }] },
  }, tr, now), 'Codex')[1];
  for (const pct of [null, undefined, '', false, NaN, Infinity, -1, 101]) {
    assert.equal(card({ pct, resetsAt: later }).pct, null);
  }
  for (const resetsAt of [now - 1, now]) {
    assert.deepEqual(card({ pct: 0, resetsAt }), { title: 'Codex · Tuần', account: 'a', pct: null, resetsAt: null });
  }
  assert.equal(card({ pct: 0 }).pct, 0);
  assert.equal(card({ pct: 28, resetsAt: null }).resetsAt, null);
});

test('Antigravity shows each model of the active account through a pending and completed switch', () => {
  const models = [
    { id: 1, name: 'Gemini Flash', left: 1, resetsAt: later },
    { id: 2, name: 'Gemini Pro', left: 0.25, resetsAt: now },
  ];
  const list = [
    { id: 'a', rows: quotaRows(models, 1, now) },
    { id: 'b', rows: [{ label: 'Sol', pct: 19, resetsAt: later }] },
  ];
  const cards = (seat, picked, pending) => forTool(usageMeters(null, {
    ag: { now: seat, pending, picked, list },
  }, tr, now), 'Antigravity');
  assert.deepEqual(cards('a', 'Gemini Flash', 'b'), [
    { title: 'Antigravity · Gemini Flash', account: 'a', pct: 0, resetsAt: later },
    { title: 'Antigravity · Gemini Pro', account: 'a', pct: null, resetsAt: null },
  ]);
  assert.deepEqual(cards('b', 'Sol', null), [{ title: 'Antigravity · Sol', account: 'b', pct: 19, resetsAt: later }]);
  assert.equal(cards('b', 'Unmeasured', null)[0].pct, null);
  assert.deepEqual(cards(null, '', null), [{ title: 'Antigravity', account: '', pct: null, resetsAt: null }]);
});

test('Claude retains legacy windows, model quotas and the chosen account', () => {
  const limits = { five: { pct: 10, resetsAt: later }, seven: { pct: 25, resetsAt: later } };
  const cards = () => forTool(usageMeters(limits, null, tr, now), 'Claude');
  assert.deepEqual(cards().map((c) => c.pct), [10, 25]);
  limits.auto = { now: 'alt' };
  limits.others = [{ name: 'alt', label: 'Studio', windows: [
    { key: 'weekly', pct: 0 }, { key: 'opus', label: 'Opus (tuần)', pct: 36, resetsAt: later },
  ] }];
  assert.deepEqual(cards().map((c) => [c.account, c.pct]), [['Studio', null], ['Studio', 0], ['Studio', 36]]);
  assert.equal(cards()[2].title, 'Claude · Opus (tuần)');
});

test('account rows distinguish expired and unmeasured models from a fresh zero', () => {
  const ag = { rows: [
    { label: 'Flash', pct: 0, resetsAt: now },
    { label: 'Pro', pct: 0, resetsAt: later },
  ] };
  const rows = antigravityRows(ag, 'Sol', now);
  assert.deepEqual(rows.map((r) => [r.label, r.pct, r.resetsAt]), [
    ['Sol', null, null], ['Flash', null, null], ['Pro', 0, later],
  ]);
  assert.ok(rows[0].picked);
  const empty = usageMeters(null, { ag: { now: 'a', list: [{ id: 'a', label: 'Studio', rows: [] }] } }, tr, now);
  assert.deepEqual(forTool(empty, 'Antigravity'), [{ title: 'Antigravity', account: 'Studio', pct: null, resetsAt: null }]);
  const signedOut = { note: 'signedOut', windows: [{ key: 'session', pct: 0, resetsAt: later }] };
  assert.ok(codexRows(signedOut, tr, now).every((r) => r.pct === null));
});

test('missing snapshots keep identifiable meters and localized empty and reset states', () => {
  for (const [lang, noData, unknown] of [
    ['vi', 'Chưa có dữ liệu', 'Chưa có giờ đặt lại'],
    ['en', 'No data yet', 'Reset time unavailable'],
    ['th', 'ยังไม่มีข้อมูล', 'ยังไม่มีเวลารีเซ็ต'],
  ]) {
    const translate = createT(lang);
    const cards = usageMeters(null, null, translate, now);
    assert.deepEqual(cards.map((c) => c.title), [
      ...['Claude', 'Codex'].flatMap((tool) => ['mac.plan.fiveHour', 'mac.plan.week'].map((key) => `${tool} · ${translate(key)}`)),
      'Antigravity',
    ]);
    assert.ok(cards.every((c) => c.pct === null));
    assert.equal(translate('mac.meter.noData'), noData);
    assert.equal(translate('mac.meter.resetUnknown'), unknown);
  }
});
