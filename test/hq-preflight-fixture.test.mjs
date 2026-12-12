import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runPreflightFixture } from '../scripts/hq-preflight-fixture.mjs';
import { workload } from '../scripts/hq-simulate.mjs';

const defects = ['T-4', 'T-9', 'T-14', 'T-19'];
const peers = ['T-3', 'T-8', 'T-13', 'T-18'];

// Bằng chứng T-169, Node 24.22.2 trên macOS. Lượt đủ 20 vé theo thứ tự T-162:
// 16 vé [0], bốn vé defects [1,0], 20 gate đạt, bốn vé peers chuyển review.
// SHA-256 của scripts/hq-preflight-fixture.mjs đã chạy:
// e99181ab57881c02070fecc303600434baabb9e300d41b68851c5d9596d4f529
// SHA-256 stdout của node scripts/hq-preflight-fixture.mjs (JSON có newline):
// 9824d3dc467cced22928d0443394c99bb4f9966ff3dc2aa7503b333cd1787579
test('T-162 giữ đúng 20 vé, bốn lỗi gốc và bốn vé cần peer', () => {
  assert.equal(workload.length, 20);
  assert.deepEqual(workload.filter(item => item.defect).map(item => item.id), defects);
  assert.deepEqual(workload.filter(item => item.highRisk).map(item => item.id), peers);
});

// CI chạy hai đại diện qua fake-agent và gate thật. Đặt PREFLIGHT_FULL=1 để
// nghiệm thu toàn tải với cùng phép so sánh cho từng vé, theo thứ tự T-162.
test('accept trước done bắt lỗi trên đĩa, gate phân luồng peer sau khi nộp', async () => {
  const full = process.env.PREFLIGHT_FULL === '1';
  const input = full ? workload : workload.slice(2, 4);
  const rows = full ? await runPreflightFixture() : await runPreflightFixture(input);
  assert.deepEqual(rows, input.map(({ id }) => ({
    id, checks: defects.includes(id) ? [1, 0] : [0], gatePassed: true, peer: peers.includes(id),
  })));
});
