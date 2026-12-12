import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export function testFiles(mode, base = root) {
  if (mode !== 'all' && mode !== 'hq') throw new Error('Dùng: node bin/run-tests.mjs all|hq');
  const dirs = mode === 'all' ? ['test', 'tests/unit'] : ['test'];
  return dirs.flatMap((dir) => readdirSync(path.join(base, dir))
    .filter((name) => name.endsWith('.test.mjs') && (mode !== 'hq' || /^hq(?:-|\.)/.test(name)))
    .sort().map((name) => path.join(base, dir, name)));
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isEntryPoint()) {
  try {
    const files = testFiles(process.argv[2]);
    if (!files.length) throw new Error('Không tìm thấy tệp kiểm thử');
    const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.signal) console.error(`Kiểm thử dừng bởi tín hiệu ${result.signal}`);
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
