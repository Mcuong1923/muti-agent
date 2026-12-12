import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { configureStart } from '../bin/start.mjs';
import { testFiles } from '../bin/run-tests.mjs';

test('cấu hình khởi động giữ giá trị môi trường và mặc định', () => {
  const dev = {};
  assert.deepEqual(configureStart('dev', dev), ['--dev']);
  assert.deepEqual(dev, { OFFICE_PORT: '4320', OFFICE_LANG: 'vi' });
  const prod = { OFFICE_PORT: '9000', OFFICE_LANG: 'en', NODE_ENV: 'development' };
  assert.deepEqual(configureStart('start', prod), []);
  assert.deepEqual(prod, { OFFICE_PORT: '9000', OFFICE_LANG: 'en', NODE_ENV: 'production' });
  assert.throws(() => configureStart('invalid', {}));
});

test('bộ chạy chọn đủ test mà không dùng shell glob', () => {
  const expected = ['test', 'tests/unit'].flatMap((dir) => readdirSync(dir)
    .filter((name) => name.endsWith('.test.mjs')).map((name) => path.resolve(dir, name))).sort();
  assert.deepEqual(testFiles('all').sort(), expected);
  assert.deepEqual(testFiles('hq').sort(), expected.filter((name) => path.dirname(name) === path.resolve('test') && /^hq(?:-|\.)/.test(path.basename(name))).sort());
  assert.throws(() => testFiles('invalid'));
});

test('entry qua liên kết thư mục chạy main, import thiếu argv vẫn an toàn', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'hq-start-'));
  try {
    const alias = path.join(tmp, 'project link');
    symlinkSync(path.resolve('.'), alias, process.platform === 'win32' ? 'junction' : 'dir');
    for (const script of ['start.mjs', 'run-tests.mjs']) {
      const result = spawnSync(process.execPath, [path.join(alias, 'bin', script), 'invalid'], { encoding: 'utf8' });
      assert.equal(result.status, 1, result.error?.message);
      assert.match(result.stderr, /Dùng: node bin\//);
      assert.equal(result.stdout, '');
    }
    const imports = ['start.mjs', 'run-tests.mjs'].map((name) => `await import(${JSON.stringify(pathToFileURL(path.resolve('bin', name)).href)});`).join('');
    for (const argv of ['undefined', JSON.stringify(path.join(tmp, 'missing'))]) {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `process.argv[1]=${argv};${imports}`], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, '');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
