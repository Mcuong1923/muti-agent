// Kho dữ liệu của bộ điều phối: một file JSON (data/hq/db.json), ghi nguyên tử (file tạm + rename).
// Chỉ tiến trình server ghi file này (ý tưởng "single writer" của Munder Difflin), nên không bao giờ có hai bên cùng ghi.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const pendingFlushes = new Set();
process.on('exit', () => { for (const flush of pendingFlushes) flush(); });

const EMPTY = () => ({
  version: 1,
  seq: { ticket: 0, msg: 0, run: 0 },
  settings: { maxConcurrent: 3, autoRun: true, autoMerge: true, bins: {} },
  projects: [],
  teams: [],
  agents: [],
  tickets: [],
  messages: [],
  runs: [],
  lookups: [],
});

export function createStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'db.json');
  let db = EMPTY();
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    db = { ...db, ...raw, seq: { ...db.seq, ...raw.seq }, settings: { ...db.settings, ...raw.settings } };
  } catch { /* lần đầu chạy */ }
  const ev = new EventEmitter();
  let timer = null;

  function flush() {
    clearTimeout(timer); timer = null;
    pendingFlushes.delete(flush);
    // giữ file gọn: 300 lượt chạy và 3000 tin nhắn gần nhất
    if (db.runs.length > 300) db.runs = db.runs.slice(-300);
    if (db.messages.length > 3000) db.messages = db.messages.slice(-3000);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
    fs.renameSync(tmp, file);
  }
  function save() {
    if (!timer) {
      pendingFlushes.add(flush);
      timer = setTimeout(flush, 120);
    }
    ev.emit('change');
  }

  return {
    get db() { return db; },
    save,
    flush,
    on: (n, f) => ev.on(n, f),
    next(kind) { db.seq[kind] = (db.seq[kind] || 0) + 1; return db.seq[kind]; },
    agent: (id) => db.agents.find((a) => a.id === id),
    project: (id) => db.projects.find((p) => p.id === id),
    ticket: (id) => db.tickets.find((t) => t.id === id),
    run: (id) => db.runs.find((r) => r.id === id),
  };
}
