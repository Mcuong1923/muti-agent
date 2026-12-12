import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initials, cliLogo, groupMembers } from '../../src/office/ui/chat-logo.js';

test('fallback initials retain Unicode letters and numbers, never punctuation', () => {
  assert.equal(initials('Neon (High)'), 'NH');
  assert.equal(initials('  Đặng 🐱 Minh '), 'ĐM');
  assert.equal(initials('ไทย'), 'ไท');
  assert.equal(initials('𐐀9'), '𐐀9');
  assert.match(initials('!!!'), /^[\p{L}\p{N}]+$/u);
});

test('CLI logos use local assets and unknown kinds fall back', async () => {
  const old = globalThis.document;
  globalThis.document = { createElement: (tag) => ({ tag, style: {}, setAttribute() {}, append(child) { this.child = child; } }) };
  try {
    for (const kind of ['claude', 'codex', 'agy']) {
      const logo = cliLogo(kind, 32);
      assert.equal(logo.child.src, `/hq-logos/${kind}.svg`);
      assert.equal(logo.child.alt, '');
      assert.match(await readFile(`public${logo.child.src}`, 'utf8'), /<svg\b/);
    }
    assert.equal(cliLogo('unknown', 32), null);
    assert.equal(cliLogo('toString', 32), null);
  } finally { globalThis.document = old; }
});

test('group collage uses actual members and represents available CLI types', () => {
  const members = [{ id: 'commander', kind: 'me' }, { id: 'a', kind: 'codex' }, { id: 'b', kind: 'codex' }, { id: 'c', kind: 'agy' }, { id: 'd', kind: 'claude' }];
  assert.deepEqual(groupMembers(members).map((m) => m.id), ['a', 'c', 'd', 'commander']);
  assert.deepEqual(groupMembers([]), []);
  assert.deepEqual(groupMembers([members[1]]), [members[1]]);
});
