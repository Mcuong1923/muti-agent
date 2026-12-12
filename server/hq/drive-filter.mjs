import { redact } from '../redact.mjs';

const SUMMARY_LIMIT = 1200;
const DIFF_LIMIT = 64 * 1024;
const MAX_LINE = 2 ** 31 - 1;
const blockedSegment = /^(?:data|node_modules|\.git|\.next.*|\.env(?:[.-].*|rc)?|\.aws|\.ssh|\.gnupg|\.kube|\.npmrc|\.netrc|\.pypirc|\.htpasswd|db\.json|(?:credentials?|secrets?|service[-_]?account)(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|.+\.(?:db|sqlite[23]?|pem|key|p12|pfx|jks|kdbx)(?:[-.].*)?)$/iu;
const pathMention = /(?:^|[^\p{L}\p{N}_.-])(?:data(?=[/\\])|(?:node_modules|\.git|\.next[\w.-]*|\.aws|\.ssh|\.gnupg|\.kube|\.env(?:[.-][\w.-]+|rc)?|db\.json|[\w.-]+\.(?:pem|key|p12|pfx|sqlite[23]?|db)|id_(?:rsa|dsa|ecdsa|ed25519))(?=$|[^\p{L}\p{N}_-]))/iu;
const privateKey = /-----BEGIN [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----|$)/gi;
const credential = /-----BEGIN [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----|\b(?:AIza[\w-]{12,}|(?:sk|pk|rk)-[\w-]{8,}|gh[pousr]_[\w]{10,}|github_pat_[\w_]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[\w-]{10,}|eyJ[\w-]+\.eyJ[\w-]+)|:\/\/[^\s/:@]+:[^\s/@]+@/i;
const secretAssignment = /(?:^|[^\p{L}\p{N}_-])(?:[\w-]{0,64}?(?:api[_ -]?key|access[_ -]?key|secret[_ -]?key|private[_ -]?key|ssh[_ -]?key|password|passwd|credential|authorization|database[_ -]?url)[\w-]{0,32}|(?:[\w-]{1,64}[_-])?(?:pwd|secret|token|cookie|pin)(?:s|[_-][\w-]{1,32}|code|number)?|mật\s+khẩu|mã\s+pin)["']?[ \t]*(?::(?!:)|=)(?!=)/iu;
const secretPhrase = /(?:^|[^\p{L}\p{N}_-])(?:bearer\s+(?:[\w./+=-]{16,}|[\w./+=-]*[0-9./+=-][\w./+=-]{5,})|(?:mã\s+pin|pin)["']?[ \t]+[0-9]{3,}\b)/iu;
const assignmentBreak = /(?:^|[^\p{L}\p{N}_-])(?:[\w-]+(?:api[_-]?key|password|secret|token|pin)|api[_ -]?key|password|secret|token|pin|mật\s+khẩu|mã\s+pin)["']?[ \t]*\n[ \t]*(?::|=)(?!=)/iu;
const sqlStart = /\b(?:(?:insert|replace|merge)\s+into\b|delete\s+from\b|update\s+\S+\s+set\b|(?:create|alter|drop|truncate)\s+(?:(?:or\s+replace|temporary|unique)\s+)?(?:table|view|index|database|schema|function|procedure|trigger)\b|with\s+(?:recursive\s+)?[\w."-]+\s+as\s*\(|copy\s+\S[^\n;]*\s+from\s+stdin\b|select\s+(?:distinct\s+)?(?:\*|[^;\n]+?\s+from\b|['"(0-9]|\w+\s*\()|(?:grant|revoke)\s+.+\s+on\s+|set\s+(?:search_path|role)\b|begin\s+transaction\b)/iu;
const sqlLead = /^\s*(?:SELECT|INSERT|REPLACE|MERGE|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|TRUNCATE|COPY)\s*$|^\s*(?:SELECT|UPDATE)\s+(?:[\w."*]+(?:\s*,\s*[\w."*]+)*,?)\s*;?\s*$/u;
const sqlContinuation = /^\s*(?:[(),;'"`$]|--|\/\*|(?:from|into|values|where|set|as|join|inner|left|right|cross|full|on|and|or|order|group|having|limit|offset|union|returning|select|commit|rollback|end)\b|[\w.*]+(?:[,;)]\s*|\s*(?:=|<>|!=|<=|>=|::).*)$|[\w.*]+$)/iu;
const sourceLine = /(?:^|\s)(?:(?:const|let|var)\s+[\p{L}_$][\w$]*(?:\s*[:=]|;)|(?:export\s+(?:default\s+)?|(?:async\s+)?function\s*\w*\s*\(|class\s+\w+\s*(?:extends\s+\w+\s*)?\{|from\s+[\w.]+\s+import\s+|import\s+(?:[\w.*{}, ]+\s+from\s+|["'])|def\s+\w+\(|return\s+[^\s].*;))|=>|^\s*(?:[\w.$-]+\s*=|\$\s+\S|#!|[\w.$]+\([^)]*\)\s*;?$|[{}\[\];]+[,;]?\s*$)|<\/?[a-z][\w.-]*(?:\s+[^>]*|\/?)>/iu;
const fence = /^\s*(`{3,}|~{3,})(.*)$/u;
const pastedDiff = /^(?:diff --git |index [\da-f]+\.\.[\da-f]+|--- |\+\+\+ |@@ |[ +-]|\\ No newline at end of file)/u;

const normalizeLines = (s) => s.replace(/\r\n?/g, '\n');
const knownSecrets = (secrets) => [...new Set(secrets.filter(s => typeof s === 'string' && s).map(normalizeLines))]
  .sort((a, b) => b.length - a.length);

function containsSecret(text, secrets) {
  return secrets.some(secret => text.includes(secret)) || credential.test(text) || secretAssignment.test(text) ||
    secretPhrase.test(text) || assignmentBreak.test(text);
}

// Theo dõi giá trị nhiều dòng để các dòng thân khối không lọt qua bộ lọc từng dòng.
function scanBlock(line, state, sql = false) {
  const tokens = sql ? /--|\/\*|\*\/|\$[\w]*\$|\\.|''|""|``|['"`(){}\[\];]/g : /\\.|['"`(){}\[\]]/g;
  for (const [token] of line.matchAll(tokens)) {
    if (state.quote) {
      if (state.quote === token || (state.quote === '/*' && token === '*/')) state.quote = '';
    } else if (token === '--') {
      break;
    } else if (/^(?:['"`]|\/\*|\$[\w]*\$)$/u.test(token)) {
      state.quote = token;
    } else if (/^[([{]$/u.test(token)) {
      state.depth++;
    } else if (/^[)\]}]$/u.test(token)) {
      state.depth = Math.max(0, state.depth - 1);
    } else if (token === ';' && state.depth === 0) {
      return true;
    }
  }
  return false;
}

const openBlock = (state) => state.quote || state.depth;

export function summary(value, secrets = []) {
  const known = knownSecrets(secrets);
  const replacement = known.some(s => '[đã ẩn]'.includes(s)) ? '' : '[đã ẩn]';
  const mask = (text) => known.reduce((result, secret) => result.replaceAll(secret, replacement), text);
  const lines = mask(normalizeLines(String(value ?? '')).replace(privateKey, '')).split('\n');
  const safe = [];
  let fenced, sql, source, setting, copied = false, diff = false;

  for (const [index, raw] of lines.entries()) {
    const markdown = raw.replace(/^\s*(?:>\s*)+/u, '');
    const tick = fence.exec(markdown.replace(/^\s*(?:[-+*]|\d+[.)])\s+/u, ''));
    if (fenced) {
      if (tick && tick[1][0] === fenced[0] && tick[1].length >= fenced.length && !tick[2].trim()) fenced = null;
      continue;
    }
    if (tick) { fenced = tick[1]; continue; }

    if (diff && pastedDiff.test(raw)) continue;
    diff = /^(?:diff --git |@@ -\d)/u.test(markdown);
    if (diff) continue;

    if (copied) {
      if (raw.trim() === '\\.') copied = false;
      continue;
    }
    if (setting) {
      const indented = raw.search(/\S/u) > setting.indent;
      if (setting.next && !raw.trim()) continue;
      if (setting.next || openBlock(setting) || (setting.indented && indented)) {
        scanBlock(raw, setting);
        setting.next = /\\\s*$|^\s*[:=]\s*$/u.test(raw);
        if (!setting.next && !openBlock(setting) && !setting.indented) setting = null;
        continue;
      }
      setting = null;
    }
    const label = secretAssignment.exec(markdown);
    const next = lines[index + 1] ?? '';
    if (label || secretPhrase.test(markdown) || credential.test(markdown) ||
        (assignmentBreak.test(markdown + '\n' + next) && /^\s*[:=]/u.test(next))) {
      const tail = label ? markdown.slice(label.index + label[0].length).trim() : '';
      if (label || /^\s*[:=]/u.test(next)) {
        const state = { quote: '', depth: 0, indent: raw.search(/\S/u),
          next: !tail || /\\$/u.test(tail), indented: !tail || /^[|>][1-9+-]{0,2}(?:\s|$)/u.test(tail) };
        scanBlock(tail, state);
        if (state.next || state.indented || openBlock(state)) setting = state;
      }
      continue;
    }

    if (sql && (openBlock(sql) || /^\s/u.test(raw) || sqlContinuation.test(markdown))) {
      if (scanBlock(markdown, sql, true)) sql = null;
      continue;
    }
    sql = null;
    if (sqlStart.test(markdown) || sqlLead.test(markdown) ||
        /^\s*(?:select|update|copy)\b/iu.test(markdown) && /^\s*(?:from|set)\b/iu.test(next)) {
      copied = /\bcopy\b.+\bfrom\s+stdin\b/i.test(markdown);
      sql = { quote: '', depth: 0 };
      if (scanBlock(markdown, sql, true)) sql = null;
      continue;
    }

    if (source) {
      scanBlock(markdown, source);
      if (!openBlock(source)) source = null;
      continue;
    }
    const prose = markdown.replace(/(`+)([^\n]*?)\1(?!`)/gu, '');
    if (pathMention.test(prose)) continue;
    if (sourceLine.test(prose)) {
      source = { quote: '', depth: 0 };
      scanBlock(prose, source);
      if (!openBlock(source)) source = null;
      continue;
    }
    safe.push(redact(prose.trim()));
  }

  return mask(safe.filter(Boolean).join(' ')).slice(0, SUMMARY_LIMIT).replace(/\p{Surrogate}$/u, '');
}

const invalidDiff = () => new Error('Diff không hợp lệ hoặc vượt giới hạn 64 KiB');
const unsafeDiff = () => new Error('Diff chứa bí mật hoặc đường dẫn nhạy cảm');

function decodePath(value) {
  if (!value.startsWith('"')) return value;
  if (!/^"(?:[^"\\]|\\(?:["\\]|[0-3][0-7]{2}))*"$/u.test(value)) throw invalidDiff();
  const bytes = [];
  for (const [token] of value.slice(1, -1).matchAll(/\\[0-3][0-7]{2}|\\["\\]|[^\\]+/gu)) {
    if (token.length === 4 && token.startsWith('\\')) bytes.push(Number.parseInt(token.slice(1), 8));
    else bytes.push(...Buffer.from(token.startsWith('\\') ? token.slice(1) : token));
  }
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(bytes)); }
  catch { throw invalidDiff(); }
}

function checkPath(encoded, prefix, hasSecret) {
  if (encoded.length > 8192) throw invalidDiff();
  const decoded = decodePath(encoded);
  if (!decoded.startsWith(prefix)) throw invalidDiff();
  const relative = decoded.slice(prefix.length);
  for (const spelling of new Set([relative, relative.normalize('NFKC')])) {
    if (hasSecret(spelling) || /[\\:"\p{C}]/u.test(spelling) || spelling.split('/').some(part =>
      !part || part !== part.trim() || part.endsWith('.') || blockedSegment.test(part))) throw unsafeDiff();
  }
  return relative;
}

function checkHeader(header, before, after, hasSecret) {
  const quoted = /^"(?:[^"\\]|\\.)*"(?= )/u.exec(header);
  const first = quoted?.[0] ?? 'a/' + (before ?? after);
  const second = header.slice(first.length + 1);
  if (!header.startsWith(first + ' ') || checkPath(first, 'a/', hasSecret) !== (before ?? after) ||
      checkPath(second, 'b/', hasSecret) !== (after ?? before)) throw invalidDiff();
}

function fileHeader(lines, index, hasSecret) {
  const prefix = 'diff --git ';
  const header = lines[index];
  if (!header.startsWith(prefix)) throw invalidDiff();
  const metadata = new Map();
  while (!lines[++index]?.startsWith('--- ')) {
    const field = /^(index|new file mode|deleted file mode|old mode|new mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to) (.+)$/u.exec(lines[index] ?? '');
    if (!field || metadata.has(field[1])) throw invalidDiff();
    const [, name, value] = field;
    if (name === 'index' && !/^[\da-f]{4,64}\.\.[\da-f]{4,64}(?: 100(?:644|755))?$/u.test(value)) throw invalidDiff();
    if (name.endsWith('mode') && !/^100(?:644|755)$/u.test(value)) throw invalidDiff();
    if (name.endsWith('similarity index') && !/^(?:100|[1-9]?\d)%$/u.test(value)) throw invalidDiff();
    metadata.set(name, value);
  }
  if (!lines[index + 1]?.startsWith('+++ ')) throw invalidDiff();
  const marker = (line, side) => {
    const value = line.slice(4).replace(/\t$/u, '');
    return value === '/dev/null' ? null : checkPath(value, side + '/', hasSecret);
  };
  const before = marker(lines[index], 'a');
  const after = marker(lines[index + 1], 'b');
  if ((before === null && after === null) || (metadata.has('new file mode') && before !== null) ||
      (metadata.has('deleted file mode') && after !== null) || metadata.has('old mode') !== metadata.has('new mode')) throw invalidDiff();
  checkHeader(header.slice(prefix.length), before, after, hasSecret);
  for (const operation of ['rename', 'copy']) {
    const from = metadata.get(operation + ' from');
    const to = metadata.get(operation + ' to');
    if (from === undefined && to === undefined) continue;
    if (from === undefined || to === undefined || checkPath(from, '', hasSecret) !== before ||
        checkPath(to, '', hasSecret) !== after) throw invalidDiff();
  }
  return { index: index + 2, paths: [before, after] };
}

function range(start, count = '1') {
  const size = Number(count);
  const offset = Number(start) - Number(size > 0);
  if (offset < 0 || offset + size > MAX_LINE) throw invalidDiff();
  return { offset, size };
}

function fileHunks(lines, { index, paths }, hasSecret) {
  const sides = paths.map(path => ({ path, end: 0, chunk: [], noNewline: false }));
  function flush(side) {
    if (hasSecret(side.chunk.join('\n'))) throw unsafeDiff();
    side.chunk.length = 0;
  }
  const first = index;
  while (index < lines.length && !lines[index].startsWith('diff --git ')) {
    const hunk = /^@@ -(\d{1,10})(?:,(\d{1,10}))? \+(\d{1,10})(?:,(\d{1,10}))? @@(?: .*)?$/u.exec(lines[index++]);
    if (!hunk) throw invalidDiff();
    const ranges = [range(hunk[1], hunk[2]), range(hunk[3], hunk[4])];
    for (const [sideIndex, side] of sides.entries()) {
      const { offset, size } = ranges[sideIndex];
      if (offset < side.end || (side.path === null && (offset || size)) || (side.noNewline && size)) throw invalidDiff();
      if (offset > side.end) flush(side);
      side.end = offset + size;
    }

    const remaining = ranges.map(({ size }) => size);
    let changed = false;
    while (remaining.some(Boolean)) {
      const line = lines[index++];
      const kind = line?.[0];
      if (kind !== ' ' && kind !== '-' && kind !== '+') throw invalidDiff();
      const affected = kind === ' ' ? [0, 1] : [kind === '-' ? 0 : 1];
      const noNewline = lines[index] === '\\ No newline at end of file';
      for (const sideIndex of affected) {
        const side = sides[sideIndex];
        if (--remaining[sideIndex] < 0 || side.noNewline) throw invalidDiff();
        side.chunk.push(line.slice(1));
        side.noNewline = noNewline;
      }
      if (noNewline) index++;
      changed ||= kind !== ' ';
    }
    if (!changed) throw invalidDiff();
  }
  if (index === first) throw invalidDiff();
  sides.forEach(flush);
  return index;
}

export function reviewDiff(diff, secrets = []) {
  if (typeof diff !== 'string' || !diff.length || diff.length > DIFF_LIMIT || Buffer.byteLength(diff) > DIFF_LIMIT ||
      /\r(?!\n)|[^\P{Cc}\t\r\n]|[\u2028\u2029\u202a-\u202e\u2066-\u2069]|\p{Surrogate}/u.test(diff)) throw invalidDiff();
  const known = knownSecrets(secrets);
  const hasSecret = (text) => containsSecret(text, known);
  const normalized = normalizeLines(diff);
  if (hasSecret(normalized)) throw unsafeDiff();
  const lines = normalized.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (let index = 0; index < lines.length;) {
    index = fileHunks(lines, fileHeader(lines, index, hasSecret), hasSecret);
  }
  return diff;
}
