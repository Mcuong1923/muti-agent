import assert from 'node:assert/strict';
import { test } from 'node:test';
import { descendants, protectedPids, rootOf } from '../server/system.mjs';
import { kidsOf } from '../server/platform/shared.mjs';
import { OS } from '../server/platform/index.mjs';

const proc = (pid, ppid, comm = 'node') => ({ pid, ppid, uid: OS.UID, comm });
const tree = (...rows) => {
  const procs = new Map(rows.map(p => [p.pid, p]));
  return { procs, kids: kidsOf(procs) };
};

test('cây tiến trình có chu trình không treo và không đề xuất gốc không an toàn', () => {
  const P = tree(proc(10, 11), proc(11, 10), proc(12, 11));
  assert.deepEqual(new Set(descendants(P.kids, 10)), new Set([11, 12]));
  assert.deepEqual(protectedPids(P, 10), new Set([1, 10, 11]));
  assert.equal(rootOf(P, 10), null);
  assert.equal(rootOf(P, 12), null);
});

test('PID tự trỏ và chu trình phía trên tiến trình HQ đều kết thúc', () => {
  const self = tree(proc(10, 10));
  assert.deepEqual(descendants(self.kids, 10), []);
  assert.equal(rootOf(self, 10), null);
  assert.deepEqual(protectedPids(self, 10), new Set([1, 10]));
  const P = tree(proc(10, 11), proc(11, 12), proc(12, 11));
  assert.deepEqual(protectedPids(P, 10), new Set([1, 10, 11, 12]));
});

test('cây bình thường giữ đủ hậu duệ và dừng tìm gốc ở wrapper hoặc PID 1', () => {
  const P = tree(proc(10, 1, 'npm'), proc(11, 10), proc(12, 11), proc(13, 10));
  assert.deepEqual(new Set(descendants(P.kids, 10)), new Set([11, 12, 13]));
  assert.deepEqual(descendants(P.kids, 12), []);
  assert.deepEqual(protectedPids(P, 12), new Set([1, 10, 11, 12]));
  assert.equal(rootOf(P, 12), 10);
  P.procs.get(10).comm = 'editor';
  assert.equal(rootOf(P, 12), 11);
});
