#!/usr/bin/env node
// Lệnh `hq`: agent dùng để phối hợp với nhau qua Hypexus (giao việc, nhắn tin, báo xong, duyệt code).
// Mỗi lượt chạy có một mã riêng (HQ_RUN_PASS); server kiểm tra quyền theo vai trò commander đã đặt cho agent.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HELP = `Lệnh phối hợp Hypexus
  hq whoami
  hq team [agentId]
  hq verify test|build [--background] | e2e | status
  hq task list [--all]
  hq task show <T-id> [--full]
  hq task create --to <agentId> --title "..." [--body "..."] [--depends T-1,T-2] [--priority 1] [--eta 20] [--accept "lệnh"]... [--scope '["src/a.js"]'] [--direct-to-member] [--replaces T-id]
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

function parse(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
      const v = eq < 0 ? undefined : a.slice(eq + 1);
      if (k === 'accept') {
        const command = v ?? argv[++i];
        if (!command?.trim() || command.startsWith('--')) throw new Error('Thiếu lệnh --accept');
        (flags.accept ||= []).push(command);
      } else if (v !== undefined) flags[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { flags, pos };
}

function creds() {
  if (process.env.HQ_URL && process.env.HQ_RUN_PASS) return { url: process.env.HQ_URL, pass: process.env.HQ_RUN_PASS };
  try {
    const dir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'hq-run.json'), 'utf8'));
    return { url: j.url, pass: j.pass };
  } catch { return null; }
}

async function main() {
  const { flags, pos } = parse(process.argv.slice(2));
  const [group, sub, ...rest] = pos;
  if (!group || group === 'help' || flags.help) { console.log(HELP); return; }
  let op, args = {};
  const text = (xs) => xs.join(' ').trim();
  switch (group) {
    case 'whoami': op = 'whoami'; break;
    case 'verify':
      op = sub === 'status' ? 'verify-status' : 'verify';
      args.kind = sub;
      if (flags.background === true) args.background = true;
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
      else if (sub === 'create') { op = 'task-create'; args = { eta: flags.eta, accept: flags.accept, replaces: flags.replaces, directToMember: flags['direct-to-member'] === true, scope: flags.scope === undefined ? undefined : JSON.parse(flags.scope), to: flags.to, title: flags.title || text(rest), body: flags.body || '', depends: flags.depends || '', priority: flags.priority }; }
      break;
    case 'msg':
      op = 'msg-send';
      if (sub === 'send') args = { to: flags.to, subject: flags.subject || '', body: flags.body || text(rest), act: flags.act || 'inform' };
      else args = { to: sub, subject: flags.subject || '', body: flags.body || text(rest), act: flags.act || 'inform' };
      if (flags.scope !== undefined) args.scope = JSON.parse(flags.scope);
      break;
    case 'memory': if (sub === 'show') { op = 'memory-show'; break; } op = 'memory-add'; args.text = sub === 'add' ? text(rest) : text([sub, ...rest].filter(Boolean)); break;
    case 'bug':
      op = 'qa-bug';
      args = { title: flags.title, body: flags.body, scope: JSON.parse(flags.scope || '[]') };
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
  if (!op) { console.error(`Không hiểu lệnh.\n${HELP}`); process.exit(2); }
  const c = creds();
  if (!c) { console.error('Không tìm thấy phiên Hypexus (HQ_URL/HQ_RUN_PASS). Lệnh hq chỉ dùng được khi agent đang chạy từ Hypexus.'); process.exit(3); }
  const res = await fetch(`${c.url}/hq/agent/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Pass': c.pass }, body: JSON.stringify(args) }).catch((err) => ({ ok: false, text: async () => `Không kết nối được Hypexus: ${err.message}` }));
  const out = await res.text();
  let j = null; try { j = JSON.parse(out); } catch { /* text */ }
  if (!res.ok || (j && j.ok === false)) { console.error(j?.error || out); process.exit(1); }
  if (op === 'verify' && !args.background) {
    const { verify } = await import('../server/hq/verify.mjs');
    try { await verify(args.kind, j.out); }
    finally {
      const end = await fetch(`${c.url}/hq/agent/verify-end`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Pass': c.pass }, body: '{}' });
      if (!end.ok) throw new Error('Phiên xác minh đã đóng');
    }
  } else console.log(j?.out ?? out);
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; });
