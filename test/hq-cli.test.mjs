import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { HELP, buildCommand, parse } from '../bin/hq.mjs';

const execFileAsync = promisify(execFile);
const hqBin = fileURLToPath(new URL('../bin/hq.mjs', import.meta.url));

async function withMockServer(handler, fn) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    calls.push({ url: req.url, pass: req.headers['x-hq-pass'], body });
    const reply = await handler({ url: req.url, body, calls });
    res.writeHead(reply.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply.json));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const runCli = async (...args) => {
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [hqBin, ...args], {
        env: { ...process.env, HQ_URL: base, HQ_RUN_PASS: 'test-pass' },
      });
      return { code: 0, stdout, stderr };
    } catch (err) {
      return { code: err.code ?? 1, stdout: err.stdout || '', stderr: err.stderr || '' };
    }
  };
  try {
    return await fn({ runCli, calls });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('parse giữ đủ các cờ lặp và không rơi giá trị --accept', () => {
  const parsed = parse([
    'task', 'create',
    '--skill', 'server',
    '--title', 'Kiểm cổng',
    '--scope', '["server/hq/gate.mjs"]',
    '--accept', 'node --test test/hq-gate.test.mjs',
    '--accept=npx eslint server/hq/gate.mjs',
    '--risk', 'high',
  ]);
  assert.deepEqual(parsed.multi.accept, [
    'node --test test/hq-gate.test.mjs',
    'npx eslint server/hq/gate.mjs',
  ]);
  const cmd = buildCommand([
    'task', 'create',
    '--skill', 'server',
    '--title', 'Kiểm cổng',
    '--scope', '["server/hq/gate.mjs"]',
    '--accept', 'node --test test/hq-gate.test.mjs',
    '--accept=npx eslint server/hq/gate.mjs',
    '--risk', 'high',
  ]);
  assert.equal(cmd.op, 'task-create');
  assert.equal(cmd.args.to, undefined);
  assert.equal(cmd.args.skill, 'server');
  assert.equal(cmd.args.risk, 'high');
  assert.deepEqual(cmd.args.scope, ['server/hq/gate.mjs']);
  assert.deepEqual(cmd.args.accept, [
    'node --test test/hq-gate.test.mjs',
    'npx eslint server/hq/gate.mjs',
  ]);
  assert.match(HELP, /--accept/);
  assert.match(HELP, /--skill/);
  assert.match(HELP, /--risk/);
  assert.match(HELP, /hq ci status/);
  assert.match(HELP, /--shard i\/n/);
});

test('hq task create gửi accept lặp, scope, skill, risk và cho phép bỏ --to khi có --skill', async () => {
  await withMockServer(({ url, body }) => {
    if (url === '/hq/agent/task-create' && !body.scope) {
      return { status: 400, json: { ok: false, error: 'Thiếu --scope bắt buộc' } };
    }
    return { json: { ok: true, out: 'Đã tạo T-99 → pool' } };
  }, async ({ runCli, calls }) => {
    const pool = await runCli(
      'task', 'create',
      '--skill', 'ui',
      '--title', 'Bảng hiệu suất',
      '--scope', '["server/hq/ui/app.js"]',
      '--scope=["server/hq/ui/metrics-ui.js"]',
      '--accept', 'node --test test/hq-ui.test.mjs',
      '--accept', 'npx eslint server/hq/ui/app.js',
      '--risk', 'low',
    );
    assert.equal(pool.code, 0, pool.stderr);
    assert.match(pool.stdout, /Đã tạo T-99/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/hq/agent/task-create');
    assert.equal(calls[0].pass, 'test-pass');
    assert.equal('to' in calls[0].body, false);
    assert.equal(calls[0].body.skill, 'ui');
    assert.equal(calls[0].body.risk, 'low');
    assert.deepEqual(calls[0].body.scope, ['server/hq/ui/app.js', 'server/hq/ui/metrics-ui.js']);
    assert.deepEqual(calls[0].body.accept, [
      'node --test test/hq-ui.test.mjs',
      'npx eslint server/hq/ui/app.js',
    ]);

    const direct = await runCli(
      'task', 'create',
      '--to', 'sol-lead',
      '--skill', 'server',
      '--title', 'Ghép engine',
      '--scope=["server/hq/engine.mjs"]',
      '--accept=node --test test/hq-pool.test.mjs',
      '--risk=high',
    );
    assert.equal(direct.code, 0, direct.stderr);
    assert.equal(calls[1].body.to, 'sol-lead');
    assert.equal(calls[1].body.skill, 'server');
    assert.equal(calls[1].body.risk, 'high');
    assert.deepEqual(calls[1].body.accept, ['node --test test/hq-pool.test.mjs']);

    assert.equal(calls.length, 2);
  });
});

test('máy chủ kiểm scope và accept của worktree; direct và vé thay thế giữ tương thích', async () => {
  // Mô phỏng hợp đồng server: CLI không biết chế độ dự án hay scope kế thừa.
  await withMockServer(({ body }) => {
    const direct = body.title === 'Direct';
    const inherited = body.replaces === 'T-42';
    if (!direct && !inherited && !body.scope) return { status: 400, json: { ok: false, error: 'Thiếu --scope' } };
    if (!direct && !body.accept) return { status: 400, json: { ok: false, error: 'Thiếu --accept' } };
    return { json: { ok: true, out: 'Đã tạo' } };
  }, async ({ runCli, calls }) => {
    const missingScope = await runCli('task', 'create', '--to', 'dev', '--title', 'Worktree', '--accept', 'node --test');
    assert.equal(missingScope.code, 1);
    assert.match(missingScope.stderr, /Thiếu --scope/);
    const missingAccept = await runCli('task', 'create', '--to', 'dev', '--title', 'Worktree', '--scope', '["a.js"]');
    assert.equal(missingAccept.code, 1);
    assert.match(missingAccept.stderr, /Thiếu --accept/);
    const direct = await runCli('task', 'create', '--to', 'dev', '--title', 'Direct');
    assert.equal(direct.code, 0, direct.stderr);
    assert.equal('scope' in calls[2].body, false);
    assert.equal('accept' in calls[2].body, false);
    const replacement = await runCli('task', 'create', '--to', 'dev', '--title', 'Thay thế', '--replaces', 'T-42', '--accept', 'node --test');
    assert.equal(replacement.code, 0, replacement.stderr);
    assert.equal('scope' in calls[3].body, false);
    assert.equal(calls[3].body.replaces, 'T-42');
  });
});

test('hq task reassign gửi mã vé và người nhận', async () => {
  await withMockServer(() => ({ json: { ok: true, out: 'Đã giao lại' } }), async ({ runCli, calls }) => {
    const result = await runCli('task', 'reassign', 't-42', '--to', 'agent');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(calls[0].url, '/hq/agent/task-reassign');
    assert.deepEqual(calls[0].body, { id: 'T-42', to: 'agent' });
    assert.equal((await runCli('task', 'reassign', 'T-42')).code, 2);
    assert.equal(calls.length, 1);
  });
});

test('hq task create kiểm cú pháp --to/--skill/--risk/--scope/--accept trước khi gọi server', async () => {
  await withMockServer(() => ({ json: { ok: true, out: 'ok' } }), async ({ runCli, calls }) => {
    for (const [args, pattern] of [
      [['task', 'create', '--title', 'Thiếu đích', '--scope', '["a.js"]'], /Thiếu --to hoặc --skill/],
      [['task', 'create', '--skill', 'mobile', '--title', 'Sai skill'], /--skill chỉ nhận/],
      [['task', 'create', '--to', 'dev', '--risk', 'medium', '--title', 'Sai risk'], /--risk chỉ nhận/],
      [['task', 'create', '--to', 'dev', '--scope', 'not-json', '--title', 'Sai scope'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', '{}', '--title', 'Scope object'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', '[]', '--title', 'Scope trống'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', '[""]', '--title', 'Scope rỗng'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', 'invalid', '--scope', '["b.js"]', '--title', 'Scope đầu sai'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', '[]', '--scope', '["b.js"]', '--title', 'Scope đầu trống'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--scope', '["a.js"]', '--scope', '--title', 'Scope sau thiếu'], /--scope phải là mảng JSON/],
      [['task', 'create', '--to', 'dev', '--accept', '', '--title', 'Accept rỗng'], /--accept cần lệnh kiểm tra/],
      [['task', 'create', '--to', 'dev', '--accept', '--risk', 'high', '--title', 'Accept thiếu giá trị'], /--accept cần lệnh kiểm tra/],
    ]) {
      const r = await runCli(...args);
      assert.equal(r.code, 2, `kỳ vọng exit 2 cho ${args.join(' ')}`);
      assert.match(r.stderr, pattern);
    }
    assert.equal(calls.length, 0);
  });
});

test('hq ci status gọi op ci-status và in kết quả', async () => {
  await withMockServer(({ url }) => {
    if (url === '/hq/agent/ci-status') {
      return { json: { ok: true, out: 'CI xanh: hq/integration (3 OS)' } };
    }
    return { status: 404, json: { ok: false, error: 'not found' } };
  }, async ({ runCli, calls }) => {
    const ok = await runCli('ci', 'status');
    assert.equal(ok.code, 0, ok.stderr);
    assert.match(ok.stdout, /CI xanh: hq\/integration/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/hq/agent/ci-status');
    assert.deepEqual(calls[0].body, {});

    const bad = await runCli('ci', 'unknown');
    assert.equal(bad.code, 2);
    assert.equal(calls.length, 1);
  });
});

test('hq verify e2e --shard i/n trả ngay khi server nhận shard và không chạy cục bộ hay gọi verify-end', async () => {
  await withMockServer(({ url, body }) => {
    if (url === '/hq/agent/verify' && body.kind === 'e2e' && !body.shard) {
      return { json: { ok: true, out: { queued: true, shard: '1/1' } } };
    }
    if (url === '/hq/agent/verify' && body.shard === '2/4') {
      return {
        json: {
          ok: true,
          out: { queued: true, id: 'S-1', ticket: 'T-106', shard: '2/4', outputDir: 'test-results-s1', distDir: '.next-verify-s1' },
        },
      };
    }
    if (url === '/hq/agent/verify' && body.shard === '1/2') {
      return { json: { ok: true, out: 'Đã xếp hàng shard 1/2' } };
    }
    if (url === '/hq/agent/verify' && body.shard === '1/3') {
      return { json: { ok: true, out: { cwd: '/tmp/work', ticket: 'T-106' } } };
    }
    return { json: { ok: true, out: 'Đã kết thúc' } };
  }, async ({ runCli, calls }) => {
    const queued = await runCli('verify', 'e2e', '--shard', '2/4');
    assert.equal(queued.code, 0, queued.stderr);
    const parsed = JSON.parse(queued.stdout.trim());
    assert.equal(parsed.queued, true);
    assert.equal(parsed.shard, '2/4');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/hq/agent/verify');
    assert.deepEqual(calls[0].body, { kind: 'e2e', shard: '2/4' });

    const spec = await runCli('verify', 'e2e', '--shard', '2/4', '--spec', 'office.spec.js');
    assert.equal(spec.code, 0, spec.stderr);
    assert.deepEqual(calls[1].body, { kind: 'e2e', shard: '2/4', spec: 'office.spec.js' });

    const textReply = await runCli('verify', 'e2e', '--shard=1/2');
    assert.equal(textReply.code, 0, textReply.stderr);
    assert.match(textReply.stdout, /Đã xếp hàng shard 1\/2/);
    assert.equal(calls.length, 3);

    // Nếu server cũ không trả queued thì không tự chạy e2e cục bộ và giải phóng verify-end
    const unsupported = await runCli('verify', 'e2e', '--shard', '1/3');
    assert.equal(unsupported.code, 1);
    assert.match(unsupported.stderr, /chưa hỗ trợ chạy shard/);
    assert.equal(calls[3].url, '/hq/agent/verify');
    assert.equal(calls[4].url, '/hq/agent/verify-end');

    const defaultShard = await runCli('verify', 'e2e');
    assert.equal(defaultShard.code, 0, defaultShard.stderr);
    assert.equal(JSON.parse(defaultShard.stdout).shard, '1/1');
    assert.deepEqual(calls[5].body, { kind: 'e2e' });
    assert.equal(calls.length, 6);

    // Kiểm cú pháp shard không hợp lệ không gửi lên server
    const before = calls.length;
    for (const args of [
      ['verify', 'test', '--shard', '1/2'],
      ['verify', 'test', '--spec', 'office.spec.js'],
      ['verify', 'e2e', '--shard', '0/2'],
      ['verify', 'e2e', '--shard', '3/2'],
      ['verify', 'e2e', '--shard', 'abc'],
      ['verify', 'e2e', '--shard'],
    ]) {
      const bad = await runCli(...args);
      assert.equal(bad.code, 2, `kỳ vọng exit 2 cho ${args.join(' ')}`);
    }
    assert.equal(calls.length, before);
  });
});
