#!/usr/bin/env node
// Lệnh `hq`: agent dùng để phối hợp với nhau qua Hypexus (giao việc, nhắn tin, báo xong, duyệt code).
// Mỗi lượt chạy có một mã riêng (HQ_RUN_PASS); server kiểm tra quyền theo vai trò commander đã đặt cho agent.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SKILLS = ['ui', 'server', 'test', 'docs', 'ci'];
export const RISKS = ['low', 'high'];

export const HELP = `Lệnh phối hợp Hypexus
  hq whoami
  hq team [agentId]
  hq verify test|build [--background] | status
  hq verify e2e [--shard i/n] [--spec <tệp>]
  hq ci status
  hq task list [--all]
  hq task show <T-id> [--full]
  hq task reassign <T-id> --to <agentId>
  hq task create [--to <agentId>] [--skill ui|server|test|docs|ci] --title "..." --scope '["src/a.js"]' [--scope '["src/b.js"]'] --accept "<lệnh>" [--accept "<lệnh>"] [--risk low|high] [--body "..."] [--depends T-1,T-2] [--priority 1] [--eta 20] [--direct-to-member] [--replaces T-id]
  hq msg send --to <agentId|commander|broadcast> [--subject "..."] --body "..." [--act request|inform|query]
  hq inbox [M-id]
  hq memory show
  hq plan show
  hq plan save "kế hoạch nhiều dòng"
  hq memory add "ghi chú"
  hq ask "câu hỏi tài liệu / kiến thức"          hỏi bàn Tra cứu & Tạo ảnh (không tốn token CLI)
  hq image "mô tả ảnh" [--out assets/hinh.png]    xin bàn Tra cứu tạo ảnh, lưu vào worktree
  hq bug --title "Lỗi QA" --body "Cách tái hiện, kết quả mong đợi" --scope '["src/a.js"]'
  hq checkpoint "phạm vi, đầu ra đã đạt, việc tiếp nối"
  hq done "tóm tắt kết quả" [--aggregate] [--accept-children] [--evidence '{"files":["src/a.js"],"hooks":["render"],"impact":"Trang chính","path":"qa/report.txt","sha256":"<64 ký tự hex>"}']
  hq block "lý do cần commander"
  hq review approve|reject "nhận xét"
  hq merge <T-id>`;

export function parse(argv) {
  const flags = {}, multi = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
      const v = eq < 0 ? undefined : a.slice(eq + 1);
      let val;
      if (v !== undefined) val = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) val = argv[++i];
      else val = true;
      flags[k] = val;
      (multi[k] ||= []).push(val);
    } else pos.push(a);
  }
  return { flags, multi, pos };
}

function parseScopeFlag(raw) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new Error('--scope phải là mảng JSON chuỗi đường dẫn, ví dụ \'["src/a.js"]\'');
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('--scope phải là mảng JSON hợp lệ, ví dụ \'["src/a.js"]\''); }
  if (!Array.isArray(parsed) || !parsed.length || parsed.some((x) => typeof x !== 'string' || !x.trim())) {
    throw new Error('--scope phải là mảng JSON chuỗi đường dẫn không rỗng');
  }
  return parsed;
}

function parseAcceptFlags(list) {
  if (!list) return undefined;
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string' || !item.trim()) throw new Error('--accept cần lệnh kiểm tra không rỗng');
    out.push(item.trim());
  }
  return out;
}

function parseShardFlag(raw, kind) {
  if (raw === undefined) return undefined;
  if (kind !== 'e2e') throw new Error('--shard chỉ dùng với hq verify e2e');
  if (typeof raw !== 'string') throw new Error('--shard phải có dạng i/n với 1 <= i <= n (ví dụ 1/4)');
  const m = /^(\d+)\/(\d+)$/.exec(raw.trim());
  const i = m ? Number(m[1]) : 0, n = m ? Number(m[2]) : 0;
  if (!m || n < 1 || i < 1 || i > n) throw new Error('--shard phải có dạng i/n với 1 <= i <= n (ví dụ 1/4)');
  return `${i}/${n}`;
}

export function buildCommand(argv) {
  const { flags, multi, pos } = parse(argv);
  const [group, sub, ...rest] = pos;
  if (!group || group === 'help' || flags.help) return { help: true };
  let op, args = {};
  const text = (xs) => xs.join(' ').trim();
  switch (group) {
    case 'whoami': op = 'whoami'; break;
    case 'verify': {
      op = sub === 'status' ? 'verify-status' : 'verify';
      args.kind = sub;
      if (flags.background === true) args.background = true;
      const shard = parseShardFlag(flags.shard, sub);
      if (shard !== undefined) args.shard = shard;
      if (flags.spec !== undefined) {
        if (sub !== 'e2e' || typeof flags.spec !== 'string' || !flags.spec.trim()) throw new Error('--spec cần tên tệp cho hq verify e2e');
        args.spec = flags.spec.trim();
      }
      break;
    }
    case 'ci':
      if (sub === 'status') op = 'ci-status';
      break;
    case 'team': op = 'team'; args.id = sub; break;
    case 'inbox': op = 'inbox'; args.id = sub?.toUpperCase(); break;
    case 'plan':
      if (sub === 'show') op = 'plan-show';
      else if (sub === 'save') { op = 'plan-save'; args.text = text(rest); }
      break;
    case 'task':
      if (sub === 'list') { op = 'task-list'; args.all = !!flags.all; }
      else if (sub === 'show') { op = 'task-show'; args.id = String(rest[0] || '').toUpperCase(); args.full = flags.full === true; }
      else if (sub === 'reassign') {
        if (!rest[0] || typeof flags.to !== 'string' || !flags.to.trim()) throw new Error('Dùng hq task reassign <T-id> --to <agentId>');
        op = 'task-reassign'; args = { id: rest[0].toUpperCase(), to: flags.to.trim() };
      }
      else if (sub === 'create') {
        op = 'task-create';
        const to = flags.to === undefined ? undefined : (typeof flags.to === 'string' && flags.to.trim() ? flags.to.trim() : null);
        if (to === null) throw new Error('--to cần mã agent không rỗng');
        const skill = flags.skill === undefined ? undefined : (typeof flags.skill === 'string' ? flags.skill.trim() : '');
        if (skill !== undefined && !SKILLS.includes(skill)) throw new Error(`--skill chỉ nhận một trong: ${SKILLS.join(', ')}`);
        if (!to && !skill) throw new Error('Thiếu --to hoặc --skill');
        const risk = flags.risk === undefined ? undefined : (typeof flags.risk === 'string' ? flags.risk.trim() : '');
        if (risk !== undefined && !RISKS.includes(risk)) throw new Error(`--risk chỉ nhận: ${RISKS.join(', ')}`);
        const scope = multi.scope?.flatMap(parseScopeFlag);
        const accept = parseAcceptFlags(multi.accept);
        args = {
          replaces: flags.replaces,
          directToMember: flags['direct-to-member'] === true,
          scope,
          to,
          skill,
          risk,
          accept,
          eta: flags.eta,
          title: flags.title || text(rest),
          body: flags.body || '',
          depends: flags.depends || '',
          priority: flags.priority,
        };
      }
      break;
    case 'msg':
      op = 'msg-send';
      if (sub === 'send') args = { to: flags.to, subject: flags.subject || '', body: flags.body || text(rest), act: flags.act || 'inform' };
      else args = { to: sub, subject: flags.subject || '', body: flags.body || text(rest), act: flags.act || 'inform' };
      if (flags.scope !== undefined) args.scope = parseScopeFlag(flags.scope);
      break;
    case 'memory': if (sub === 'show') { op = 'memory-show'; break; } op = 'memory-add'; args.text = sub === 'add' ? text(rest) : text([sub, ...rest].filter(Boolean)); break;
    case 'bug':
      op = 'qa-bug';
      args = { title: flags.title, body: flags.body, scope: multi.scope?.flatMap(parseScopeFlag) };
      break;
    case 'checkpoint': op = 'checkpoint'; args.text = text([sub, ...rest].filter(Boolean)); break;
    case 'done':
      op = 'done';
      args.acceptChildren = flags['accept-children'] === true;
      args.aggregate = flags.aggregate === true;
      args.text = text([sub, ...rest].filter(Boolean)) || flags.summary || '';
      if (flags.evidence !== undefined) args.evidence = JSON.parse(flags.evidence);
      break;
    case 'block': op = 'block'; args.text = text([sub, ...rest].filter(Boolean)) || flags.reason || ''; break;
    case 'review': op = 'review'; args = { verdict: sub, text: text(rest) || flags.note || '' }; break;
    case 'merge': op = 'merge'; args.id = sub; break;
    case 'ask': op = 'ask'; args.text = text([sub, ...rest].filter(Boolean)) || flags.question || ''; break;
    case 'image': op = 'image'; args = { text: text([sub, ...rest].filter(Boolean)) || flags.prompt || '', out: typeof flags.out === 'string' ? flags.out : '' }; break;
    default: break;
  }
  if (!op) return { unknown: true };
  return { op, args };
}

function creds() {
  if (process.env.HQ_URL && process.env.HQ_RUN_PASS) return { url: process.env.HQ_URL, pass: process.env.HQ_RUN_PASS };
  try {
    const dir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'hq-run.json'), 'utf8'));
    return { url: j.url, pass: j.pass };
  } catch { return null; }
}

function printOut(val) {
  console.log(typeof val === 'string' ? val : JSON.stringify(val));
}

async function main() {
  let cmd;
  try { cmd = buildCommand(process.argv.slice(2)); }
  catch (err) { console.error(err.message); process.exit(2); }
  if (cmd.help) { console.log(HELP); return; }
  if (cmd.unknown) { console.error(`Không hiểu lệnh.\n${HELP}`); process.exit(2); }
  const { op, args } = cmd;
  const c = creds();
  if (!c) { console.error('Không tìm thấy phiên Hypexus (HQ_URL/HQ_RUN_PASS). Lệnh hq chỉ dùng được khi agent đang chạy từ Hypexus.'); process.exit(3); }
  const res = await fetch(`${c.url}/hq/agent/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Pass': c.pass }, body: JSON.stringify(args) }).catch((err) => ({ ok: false, text: async () => `Không kết nối được Hypexus: ${err.message}` }));
  const out = await res.text();
  let j = null; try { j = JSON.parse(out); } catch { /* text */ }
  if (!res.ok || (j && j.ok === false)) { console.error(j?.error || out); process.exit(1); }
  if (op === 'verify' && !args.background) {
    if (j?.out?.queued || (args.kind === 'e2e' && typeof j?.out === 'string')) {
      printOut(j.out);
      return;
    }
    if (args.kind === 'e2e' && (args.shard !== undefined || args.spec !== undefined)) {
      if (j?.out?.cwd) {
        await fetch(`${c.url}/hq/agent/verify-end`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Pass': c.pass }, body: '{}' }).catch(() => {});
      }
      console.error('Server chưa hỗ trợ chạy shard e2e bất đồng bộ');
      process.exit(1);
    }
    const { verify } = await import('../server/hq/verify.mjs');
    try { await verify(args.kind, j.out); }
    finally {
      const end = await fetch(`${c.url}/hq/agent/verify-end`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Pass': c.pass }, body: '{}' });
      if (!end.ok) throw new Error('Phiên xác minh đã đóng');
    }
  } else printOut(j?.out ?? out);
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isEntryPoint()) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
