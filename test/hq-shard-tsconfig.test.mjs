import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildDist, fingerprint } from '../server/hq/shards.mjs';

const build = 'phase-production-build';
const server = 'phase-production-server';
const original = '{"include":["src/**/*.ts"]}\n';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-tsconfig-'));
  const cwd = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync('tsconfig.json', original);
  return dir;
}

async function loadConfig(dist) {
  // Cấu hình đọc OFFICE_DIST_DIR khi import, nên nạp riêng theo dist.
  const env = process.env;
  try {
    process.env = { ...env, OFFICE_DIST_DIR: dist, OFFICE_STATIC: '0' };
    return (await import('../next.config.mjs?dist=' + encodeURIComponent(dist))).default;
  } finally {
    process.env = env;
  }
}

test('Build và server dùng tsconfig riêng cho từng hash, giữ nguyên fingerprint nguồn', async (t) => {
  const dir = fixture(t);
  const sourceHash = fingerprint(dir);
  const a = buildDist('T-169', 'a'.repeat(64));
  const b = buildDist('T-169', 'b'.repeat(64));
  for (const dist of [a, b]) {
    const config = await loadConfig(dist);
    const copy = dist + '.tsconfig.json';
    assert.equal(config(server).typescript?.tsconfigPath, copy);
    assert.ok(!fs.existsSync(copy));
    assert.equal(config(build).typescript?.tsconfigPath, copy);
    assert.equal(fs.readFileSync(copy, 'utf8'), original);

    // Mô phỏng Next bổ sung include, rồi nạp lại cấu hình ở phase server.
    const generated = JSON.stringify({ include: ['src/**/*.ts', dist + '/types/**/*.ts', dist + '/dev/types/**/*.ts'] });
    fs.writeFileSync(copy, generated);
    assert.equal(config(server).typescript.tsconfigPath, copy);
    assert.equal(fs.readFileSync(copy, 'utf8'), generated);
    assert.equal(fs.readFileSync('tsconfig.json', 'utf8'), original);
    assert.equal(fingerprint(dir), sourceHash);
  }
  assert.ok(JSON.parse(fs.readFileSync(a + '.tsconfig.json')).include.includes(a + '/types/**/*.ts'));
});

test('Tên shard cũ vẫn dùng bản sao, dist chung và tên gần giống giữ cấu hình mặc định', async (t) => {
  const dir = fixture(t);
  const legacy = '.next-verify-t-169';
  const config = await loadConfig(legacy);
  const copy = legacy + '.tsconfig.json';
  assert.equal(config(build).typescript.tsconfigPath, copy);
  assert.equal(config(server).typescript.tsconfigPath, copy);
  assert.equal(fs.readFileSync(copy, 'utf8'), original);

  const valid = buildDist('T-169', 'c'.repeat(64));
  for (const dist of ['.next-verify', legacy + '-', valid.slice(0, -1), valid + '0',
    legacy + '-' + 'A'.repeat(64), valid.slice(0, -1) + 'g', valid.replace('169', 'x'),
    '../' + valid, './' + valid, valid + '/child', valid + '\n']) {
    const other = await loadConfig(dist);
    for (const phase of [server, build]) {
      const result = other(phase);
      assert.equal(result.distDir, dist);
      assert.equal(result.typescript?.tsconfigPath, undefined, dist);
    }
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), [copy, 'tsconfig.json']);
});
