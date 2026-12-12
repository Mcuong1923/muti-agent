import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path.cwd()
OUT = ROOT / 'qa/t-103-final'
TMP = ROOT / '.tmp-verify-164-r307'
ENV = dict(os.environ)
ENV.update(PATH='/opt/homebrew/opt/node@24/bin:' + ENV['PATH'], TMPDIR=str(TMP),
           GIT_CEILING_DIRECTORIES=str(TMP), NO_PROXY='localhost,127.0.0.1,::1',
           no_proxy='localhost,127.0.0.1,::1', NEXT_TELEMETRY_DISABLED='1')
ENV.pop('TURBOPACK', None)
ENV.update(CLANG_MODULE_CACHE_PATH=str(TMP / 'clang-cache'), SWIFT_MODULECACHE_PATH=str(TMP / 'swift-cache'))

def write(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

def snapshot(name):
    files = {}
    excluded = {'data', 'node_modules', '.git', 'dist', 'out', 'demo-site', '.demo-build',
                'test-results', 'playwright-report', '__pycache__'}
    for directory, folders, names in os.walk(ROOT, followlinks=False):
        rel = Path(directory).relative_to(ROOT)
        folders[:] = sorted(d for d in folders if d not in excluded and not d.startswith(('.next', '.tmp-', 'test-results-'))
                            and not (rel == Path('qa') and d == 't-103-final'))
        for filename in sorted(names):
            p = Path(directory) / filename
            if filename == 'next-env.d.ts' or p.is_symlink() or filename == '.git':
                continue
            content = p.read_bytes()
            files[p.relative_to(ROOT).as_posix()] = {
                'sha256': hashlib.sha256(content).hexdigest(), 'bytes': len(content),
                'blob': hashlib.sha1(b'blob ' + str(len(content)).encode() + b'\0' + content).hexdigest()}
    write(name, {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'files': files,
                 'exclusions': sorted(excluded) + ['.next*', '.tmp-*', 'next-env.d.ts', 'qa/t-103-final/']})
    print(f'{name}: {len(files)} files', flush=True)

def run(label, command, timeout=600):
    start = time.monotonic()
    proc = subprocess.run(command, shell=True, env=ENV, capture_output=True, text=True, timeout=timeout)
    log = proc.stdout + proc.stderr
    log = re.sub(r'(?i)(authorization: (?:bearer|token) )[^\s]+', r'\1[REDACTED]', log)
    log = re.sub(r'\bgh[pousr]_[A-Za-z0-9_]+', '[REDACTED]', log)
    (OUT / (label + '.log')).write_text(log)
    result = {'command': command, 'exitCode': proc.returncode, 'seconds': round(time.monotonic()-start, 3),
              'log': f'qa/t-103-final/{label}.log'}
    write(label + '.result.json', result)
    print(json.dumps(result, ensure_ascii=False), flush=True)
    print('\n'.join(line[:400] for line in log.splitlines()[-14:]), flush=True)
    return result

if __name__ == '__main__':
    mode = sys.argv[1]
    if mode == 'before':
        TMP.mkdir(exist_ok=False)
        snapshot('source-before.json')
        run('environment', 'node --version && npm --version && command -v node')
    elif mode == 'accept':
        run('unit-tests', 'node --test test/*.test.mjs tests/unit/*.test.mjs')
        run('eslint', 'npx eslint .')
        run('module-map', 'node scripts/module-map.mjs --check')
        run('regressions-t161', 'node --test test/hq-pool.test.mjs test/hq-routing.test.mjs test/hq-v2-flow.test.mjs')
        run('simulation', 'node scripts/hq-simulate.mjs')
    elif mode == 'build':
        run('build', 'OFFICE_DIST_DIR=.next-verify npm run build -- --webpack')
    elif mode == 'after':
        snapshot('source-after.json')
        before = json.loads((OUT / 'source-before.json').read_text())['files']
        after = json.loads((OUT / 'source-after.json').read_text())['files']
        changed = [p for p in sorted(before.keys() | after.keys()) if before.get(p) != after.get(p)]
        write('source-comparison.json', {'beforeCount': len(before), 'afterCount': len(after), 'changed': changed})
        print('Changed:', changed)
