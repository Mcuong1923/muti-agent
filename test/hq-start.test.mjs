import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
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
