import path from 'node:path';
import { normalizeScope } from './lanes.mjs';

const decodePath = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const protectedPart = /^(?:data|office-data|\.env(?:\..*)?|\.?tokens?(?:\.json)?|vapid\.json|\.claude\.json|\.?credentials\.json|auth\.json|oauth_creds\.json|antigravity-oauth-token(?:\.json)?)$/;
const credentialPatterns = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\b(?:AIza[A-Za-z0-9_-]{35}|ya29\.[A-Za-z0-9_-]{16,})\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/]{16,}/,
  /"(?:access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret)"\s*:\s*"[^"\s]{4,}"/i,
  /\b(?:access|refresh|id|oauth)[_-]?token["']?\s*[:=]\s*["'][A-Za-z0-9._~+/=-]{12,}["']/i,
  /\b(?:OPENAI_API_KEY|CODEX_API_KEY|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|GEMINI_API_KEY|GOOGLE_API_KEY|ANTIGRAVITY_API_KEY|ANTIGRAVITY_OAUTH_TOKEN)["']?\s*[:=]\s*(?:["'][A-Za-z0-9._~+/=-]{12,}["']|[A-Za-z0-9_~+/-]{12,}(?=\s|$))/,
];

export class CommitGuardError extends Error {}

function scanError() {
  return new CommitGuardError('Không thể xác minh an toàn các thay đổi trước commit tự động.');
}

function credentialError() {
  return new CommitGuardError('Commit tự động bị chặn vì phát hiện dấu hiệu thông tin đăng nhập.');
}

function matchesCredential(text) {
  return credentialPatterns.some(pattern => pattern.test(text));
}

export function guardCommitMessage(message) {
  if (typeof message !== 'string') throw scanError();
  if (matchesCredential(message)) throw credentialError();
}

// Chỉ trả lỗi cố định. Cả đường dẫn lẫn stderr đều có thể chứa thông tin đăng nhập.
export async function commitGit(runGit, dir, args, options) {
  try {
    const result = await runGit(dir, args, options);
    if (result?.code === 0) return result.out;
  } catch {
    // Không giữ lỗi gốc trong thông báo gửi tới nhật ký HQ.
  }
  throw scanError();
}

function records(out) {
  if (!Buffer.isBuffer(out)) throw scanError();
  if (!out.length) return [];
  try {
    const fields = decodePath.decode(out).split('\0');
    if (fields.pop() === '' && fields.every(Boolean)) return fields;
  } catch {
    // Không đoán tên tệp khi Git trả về đường dẫn không giải mã được.
  }
  throw scanError();
}

// Cùng ngữ nghĩa với scope ở cổng nghiệm thu: đường dẫn thư mục bao các con,
// ** đi qua nhiều cấp, và * / ? cũng khớp các tên bắt đầu bằng dấu chấm.
function inScope(parts, patterns) {
  return patterns.some(pattern => {
    let offsets = new Set([0]);
    for (const segment of pattern.replace(/\/$/, '').split('/')) {
      if (!offsets.size) return false;
      if (segment === '**') {
        for (let i = Math.min(...offsets); i <= parts.length; i++) offsets.add(i);
      } else {
        offsets = new Set([...offsets].filter(i =>
          i < parts.length && path.posix.matchesGlob('x' + parts[i], 'x' + segment)).map(i => i + 1));
      }
    }
    return offsets.size > 0;
  });
}

function checkPaths(files, scope) {
  let patterns;
  try { patterns = normalizeScope('', scope); }
  catch { throw new CommitGuardError('Scope của commit tự động không hợp lệ.'); }

  for (const file of files) {
    const parts = file.split('/');
    if (/[\\:\x00-\x1f\x7f]/u.test(file) || parts.some(part => !part || part === '.' || part === '..')) throw scanError();
    const names = parts.map(part => part.normalize('NFKC').toLowerCase().replace(/[. ]+$/, ''));
    if (names.some(part => protectedPart.test(part)) ||
        names[0] === 'tests' && names[1] === 'e2e' && names[2]?.endsWith('-tmp')) {
      throw new CommitGuardError('Commit tự động bị chặn vì có đường dẫn dữ liệu riêng, tệp tạm hoặc tệp thông tin đăng nhập.');
    }
    if (matchesCredential(file)) throw credentialError();
    if (patterns.length && !inScope(parts, patterns)) {
      throw new CommitGuardError('Commit tự động bị chặn vì có tệp ngoài scope.');
    }
  }
}

export function guardCommitStatus(out, scope) {
  const files = records(out).map(record => {
    if (!/^(?:\?\?|[ MTADU]{2}) /.test(record) || record.startsWith('   ')) throw scanError();
    return record.slice(3);
  });
  checkPaths(files, scope);
  return files.length > 0;
}

function containsCredential(blob) {
  // latin1 giữ ký tự ASCII ngay cả trong blob nhị phân. Xét cả bản UTF-16 có BOM.
  if (matchesCredential(blob.toString('latin1'))) return true;
  if (blob[0] === 0xff && blob[1] === 0xfe) return matchesCredential(blob.toString('utf16le', 2));
  if (blob[0] === 0xfe && blob[1] === 0xff) {
    return matchesCredential(new TextDecoder('utf-16be').decode(blob));
  }
  return false;
}

export async function guardStagedCommit(dir, { scope, runGit }) {
  const binary = { encoding: 'buffer' };
  const out = await commitGit(runGit, dir, [
    'diff', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', '--no-relative', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '--',
  ], binary);
  const fields = records(out), files = [], blobs = new Set();
  if (fields.length % 2) throw scanError();
  for (let i = 0; i < fields.length; i += 2) {
    const entry = /^:[0-7]{6} ([0-7]{6}) [0-9a-f]+ ([0-9a-f]+) ([ADMT])$/.exec(fields[i]);
    if (!entry) throw scanError();
    const [, mode, oid, status] = entry;
    files.push(fields[i + 1]);
    if (status === 'D' && mode === '000000' && /^0+$/.test(oid)) continue;
    if (!/^(?:100644|100755)$/.test(mode) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid) || /^0+$/.test(oid)) throw scanError();
    blobs.add(oid);
  }
  checkPaths(files, scope);
  for (const oid of blobs) {
    const blob = await commitGit(runGit, dir, ['cat-file', 'blob', oid], binary);
    if (!Buffer.isBuffer(blob)) throw scanError();
    if (containsCredential(blob)) throw credentialError();
  }
  return files.length > 0;
}
