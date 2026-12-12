import { redact } from '../redact.mjs';

const SUMMARY_LIMIT = 1200;
const DIFF_LIMIT = 64 * 1024;
const MAX_LINE = 2 ** 31 - 1;
const blockedSegment = /^(?:data|office-data|node_modules|\.git|\.next.*|\.env(?:[.-].*|rc)?|\.aws|\.ssh|\.gnupg|\.kube|\.npmrc|\.netrc|\.pypirc|\.htpasswd|(?:db|auth|oauth_creds|tokens?|vapid|\.claude)\.json(?:[-.].*)?|(?:credentials?|secrets?|service[-_]?account)(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|.+\.(?:db|sqlite[23]?|pem|key|p12|pfx|jks|kdbx)(?:[-.].*)?)$/iu;
const pathMention = /(?:^|[^\p{L}\p{N}_.-])(?:(?:data|office-data)(?=[/\\])|(?:node_modules|\.git|\.next[\w.-]*|\.aws|\.ssh|\.gnupg|\.kube|\.npmrc|\.netrc|\.pypirc|\.htpasswd|\.env(?:[.-][\w.-]+|rc)?|(?:db|auth|oauth_creds|tokens?|vapid|\.claude)\.json|[\w.-]+\.(?:pem|key|p12|pfx|jks|kdbx|sqlite[23]?|db)|(?:credentials?|secrets?|service[-_]?account)\.[\w.-]+|id_(?:rsa|dsa|ecdsa|ed25519))(?=$|[^\p{L}\p{N}_-]))/iu;
const privateKey = /-----BEGIN [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----|$)/gi;
const credential = /-----BEGIN [A-Z0-9 -]*PRIVATE KEY(?: BLOCK)?-----|\b(?:AIza[\w-]{12,}|(?:sk|pk|rk)-[\w-]{8,}|gh[pousr]_[\w]{10,}|github_pat_[\w_]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[\w-]{10,}|eyJ[\w-]+\.eyJ[\w-]+)|:\/\/[^\s/:@]+:[^\s/@]+@/i;
const batteryReading = String.raw`(?:\d+(?:[.,]\d+)?[ \t]*(?:mAh|Ah|mWh|Wh|kWh|mV|V|mW|W)\b|(?:100(?:[.,]0+)?|\d{1,2}(?:[.,]\d+)?)[ \t]*%)`;
const secretName = String.raw`(?:[\w-]{0,64}?(?:api[_ -]?key|access[_ -]?key|secret[_ -]?key|private[_ -]?key|ssh[_ -]?key|password|passwd|credential|authorization|database[_ -]?url|(?:client|app)[_ -]?secret|(?:access|auth|refresh|session|bearer|id)[_ -]?token|session[_ -]?cookie|(?:entry|login|admin)[_ -]?pin)[\w-]{0,32}|(?:[\w-]{1,64}[_-])?(?:pwd|secret|token|cookie|pin)(?:s|[_-][\w-]{1,32}|code|number)?|mật\s+khẩu|mã\s+pin)`;
const secretLabel = String.raw`(?:^|[^\p{L}\p{N}_-])(?!pin\*{0,2}[ \t]*:[ \t]*${batteryReading})${secretName}["'\x60*_]{0,3}\]?[ \t]*`;
const secretAssignment = new RegExp(secretLabel + String.raw`(?::(?!:)|=)(?!=)`, 'iu');
const assignmentBreak = new RegExp(secretLabel + String.raw`\n(?:[ \t]*\n)*[ \t]*(?::(?!:)|=)(?!=)`, 'iu');
const bearer = /\bbearer\s+[\w./+=-]{8,}/iu;
const pinDecoration = String.raw`["'\x60*_]{0,3}`;
const explicitPinLabel = String.raw`(?:^|[^\p{L}\p{N}_-])[Mm][Ãã][ \t]+[Pp][Ii][Nn]${pinDecoration}`;
const pinLabel = String.raw`(?:\bPIN|^[ \t>"'\x60*_+-]*[Pp][Ii][Nn])${pinDecoration}`;
const pinCopula = String.raw`(?:[Ll][Àà]|[Ii][Ss])`;
const pinDigits = String.raw`[0-9]{3,}\b`;
const explicitPinValue = String.raw`(?:${pinCopula}[ \t]+)?${pinDigits}`;
const pinValue = String.raw`(?:${pinCopula}[ \t]+${pinDigits}|(?!${batteryReading})${pinDigits})`;
const pinLineBreak = String.raw`(?:[ \t]+${pinCopula})?[ \t]*\n(?:[ \t]*\n)*[ \t]*`;
const pinPhrase = new RegExp(String.raw`${explicitPinLabel}[ \t]+${explicitPinValue}|${pinLabel}[ \t]+${pinValue}`, 'mu');
const pinBreak = new RegExp(String.raw`${explicitPinLabel}${pinLineBreak}${explicitPinValue}|${pinLabel}${pinLineBreak}${pinValue}`, 'mu');
const sqlStart = /\b(?:(?:insert|replace|merge)\s+into\b|delete\s+from\b|update\s+\S+\s+set\b|(?:create|alter|drop|truncate)\s+(?:(?:or\s+replace|temporary|unique)\s+)?(?:table|view|index|database|schema|function|procedure|trigger)\b|with\s+(?:recursive\s+)?[\w."-]+\s+as\s*\(|copy\s+\S[^\n;]*\s+from\s+stdin\b|(?:grant|revoke)\s+.+\s+on\s+|set\s+(?:search_path|role)\b|begin\s+transaction\b)/iu;
const sqlIdentifier = String.raw`(?:[\w$]+|"[^"\n]+"|\x60[^\x60\n]+\x60|\[[^\]\n]+\])`;
const sqlColumn = String.raw`${sqlIdentifier}(?:\.${sqlIdentifier})*`;
// Lời gọi hàm SQL (COUNT(*), SUM(a * b), ROUND(SUM(x), 2)...) ở mọi vị trí trong danh sách SELECT, lồng tối đa hai cấp.
const sqlArgs = String.raw`(?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*`;
const sqlFunction = String.raw`(?:count|sum|avg|min|max|round|coalesce|nullif|ifnull|cast|concat|upper|lower|length|substr(?:ing)?|abs|date|now)\b`;
const sqlCall = String.raw`(?:${sqlColumn}|${sqlFunction}[ \t]+)\(${sqlArgs}\)`;
const sqlOperand = String.raw`(?:${sqlCall}|${sqlColumn}|'[^'\n]*'|\d+(?:\.\d+)?)`;
const sqlOperator = String.raw`[ \t]*(?:[-+*/%]|\|\|)[ \t]*`;
const sqlTerm = String.raw`(?:${sqlOperand}|\([ \t]*${sqlOperand}(?:${sqlOperator}${sqlOperand})*[ \t]*\))`;
const sqlField = String.raw`(?:\*|${sqlColumn}\.\*|${sqlTerm}(?:${sqlOperator}${sqlTerm})*)(?:[ \t]+(?:as[ \t]+)?${sqlIdentifier})?`;
const selectProse = String.raw`(?:(?:a|an|the)[ \t]+)?[\p{L}-]+(?:\(\p{L}{1,3}\))?[ \t]+from[ \t]+(?:a|an|the)[ \t]+[\p{L}-]+(?:(?:[ \t]+[\p{L}-]+)*[.!?])?[ \t]*$`;
const sqlSelect = new RegExp(String.raw`\bselect[ \t]+(?!${selectProse})(?:distinct[ \t]+)?(?:\*|['"(0-9]|[\w.]+\(|${sqlFunction}[ \t]+\(|${sqlField}(?:[ \t]*,[ \t]*${sqlField})*(?:[ \t]+from\b|[ \t]*[,;]\s*$))`, 'iu');
const sqlLead = /^\s*(?:select|insert|replace|merge|update|delete|with|create|alter|drop|truncate|copy)\s*$/iu;
const sqlContinuation = /^\s*(?:[(),;'"`$]|--|\/\*|(?:from|into|values|where|set|as|join|inner|left|right|cross|full|on|and|or|order\s+by|group\s+by|having|limit|offset|union|returning|select|commit|rollback|end)\b|[\w.*]+(?:[,;)]\s*|\s*(?:=|<>|!=|<=|>=|::).*)$)/iu;
const sqlNeedsValue = /(?:[,=]|\b(?:select|distinct|insert|into|replace|merge|update|delete|with|recursive|create|alter|drop|truncate|copy|from|where|set|as|join|on|values|by|table|view|index|function|procedure))\s*$/iu;
const sourceLine = /(?:^|\s)(?:(?:const|let|var)\s+(?:[\p{L}_$][\w$]*(?:\s*[:=]|;)|[{\[])|export\s+(?:default\s+|\{|\*\s+|type\s+\w+\s*=)|(?:async\s+)?function\s*\w*\s*\(|class\s+\w+\s*(?:extends\s+\w+\s*)?\{|from\s+[\w.]+\s+import\s+|import\s+(?:[\w.*{}, ]+\s+from\s+|[{"'])|def\s+\w+\(|return\s+[^\s].*;)|=>|^\s*(?:[\w.$-]+\s*=|\$\s+\S|#!|[\w.$]+\([^)]*\)\s*;?$|[{}\[\];]+[,;]?\s*$)|<\/?[a-z][\w.-]*(?:\s+[^>]*|\/?)>/iu;
const javascriptBlock = /^\s*(?:(?:(?:else\s+)?if|for(?:\s+await)?|while|switch|with|catch)\s*\((?:.*\)\s*\{|[ \t]*$)|(?:else|try|catch|finally|do)\s*\{)/u;
const pythonModule = String.raw`[\p{L}_][\p{L}\p{N}_.]*(?:[ \t]+as[ \t]+[\p{L}_][\p{L}\p{N}_]*)?`;
const pythonImport = new RegExp(String.raw`^[ \t]*import[ \t]+${pythonModule}(?:[ \t]*,[ \t]*${pythonModule})*[ \t]*(?:[;#]|\\[ \t]*$|$)`, 'u');
const pythonBlock = /^[ \t]*(?:(?:async[ \t]+)?def[ \t]+[\p{L}_][\p{L}\p{N}_]*[ \t]*\(|class[ \t]+[\p{L}_][\p{L}\p{N}_]*[ \t]*[(:])/u;
const fence = /^\s*(`{3,}|~{3,})(.*)$/u;
const pastedDiff = /^(?:diff --git |index [\da-f]+\.\.[\da-f]+|(?:old mode|new mode|new file mode|deleted file mode|(?:dis)?similarity index|rename from|rename to|copy from|copy to) |--- |\+\+\+ |@@ |[ +-]|\\ No newline at end of file)/u;
const stripQuote = (line) => line.replace(/^(?:[ \t]*>[ \t]?)+/u, '');
const stripListMarker = (line) => line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/u, '');
const stripInlineCode = (line) => line.replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/gu, '');

const normalizeLines = (s) => s.replace(/\r\n?/g, '\n');
const knownSecrets = (secrets) => [...new Set(secrets.filter(s => typeof s === 'string' && s).map(normalizeLines))]
  .sort((a, b) => b.length - a.length);

function containsSecret(text, secrets) {
  return secrets.some(secret => text.includes(secret)) || credential.test(text) || secretAssignment.test(text) ||
    bearer.test(text) || pinPhrase.test(text) || assignmentBreak.test(text) || pinBreak.test(text);
}

// Theo dõi giá trị nhiều dòng để các dòng thân khối không lọt qua bộ lọc từng dòng.
function scanBlock(line, state, sql = false) {
  const tokens = sql ? /--|\/\*|\*\/|\$[\w]*\$|\\.|''|""|``|['"`(){}\[\];]/g : /\/\/|\/\*|\*\/|\\.|['"`(){}\[\]#]/g;
  for (const [token] of line.matchAll(tokens)) {
    if (state.quote) {
      if (state.quote === token || (state.quote === '/*' && token === '*/')) state.quote = '';
    } else if (token === '--' || (token === '//' && state.language === 'javascript') || (token === '#' && state.language === 'python')) {
      break;
    } else if (/^(?:['"`]|\$[\w]*\$)$/u.test(token) || (token === '/*' && (sql || state.language === 'javascript'))) {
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
  const mask = (text, keepLines = false) => known.reduce((result, secret) => result.replaceAll(secret,
    replacement + (keepLines ? secret.replace(/[^\n]/gu, '') : '')), text);
  const text = normalizeLines(String(value ?? '')).replace(privateKey, '');
  const lines = text.split('\n').map(stripQuote);
  // Giữ số dòng khi che bí mật để kiểm cấu trúc theo nguyên văn và chỉ xuất dòng đã che.
  const masked = mask(mask(text, true).split('\n').map(stripQuote).join('\n'), true).split('\n');
  const safe = [];
  let fenced, sql, source, setting, copied = false, diff = false, indentedCode = false;
  let nextNonblank = 0;

  for (const [index, markdown] of lines.entries()) {
    if (copied) {
      if (markdown === '\\.') copied = false;
      continue;
    }
    if (source?.pythonIndent !== undefined) {
      if (openBlock(source)) {
        scanBlock(markdown, source);
        continue;
      }
      if (!markdown.trim() || markdown.search(/\S/u) > source.pythonIndent) continue;
      source = null;
    }
    const content = stripListMarker(markdown);
    const tick = fence.exec(content);
    if (fenced) {
      if (tick && tick[1][0] === fenced[0] && tick[1].length >= fenced.length && !tick[2].trim()) fenced = null;
      continue;
    }
    if (tick) { fenced = tick[1]; continue; }

    if (diff && pastedDiff.test(markdown)) continue;
    diff = /^(?:diff --git |@@ -\d)/u.test(markdown);
    if (diff) continue;

    if (setting) {
      const indented = markdown.search(/\S/u) > setting.indent;
      if (!markdown.trim() && (setting.next || setting.indented)) continue;
      if (setting.next || openBlock(setting) || (setting.indented && indented)) {
        scanBlock(markdown, setting);
        setting.next = /\\\s*$|^\s*[:=]\s*$/u.test(markdown);
        if (!setting.next && !openBlock(setting) && !setting.indented) setting = null;
        continue;
      }
      setting = null;
    }
    const continuingSql = sql && (openBlock(sql) || sql.needsValue || sqlContinuation.test(content));
    if (!continuingSql && !source && pythonBlock.test(content)) {
      sql = null;
      source = { quote: '', depth: 0, language: 'python', pythonIndent: markdown.search(/\S/u) };
      scanBlock(content, source);
      continue;
    }
    const label = secretAssignment.exec(markdown);
    if (nextNonblank <= index) {
      nextNonblank = index + 1;
      while (nextNonblank < lines.length && !lines[nextNonblank].trim()) nextNonblank++;
    }
    const next = lines[nextNonblank] ?? '';
    const pair = markdown + '\n' + next;
    const splitSetting = assignmentBreak.test(pair) || pinBreak.test(pair);
    if (label || pinPhrase.test(markdown) || bearer.test(markdown) || credential.test(markdown) || splitSetting) {
      const tail = label ? markdown.slice(label.index + label[0].length).trim() : '';
      if (label || splitSetting) {
        const state = { quote: '', depth: 0, indent: markdown.search(/\S/u),
          next: !tail || /\\$/u.test(tail), indented: !tail || /^[|>][1-9+-]{0,2}(?:\s|$)/u.test(tail) };
        scanBlock(tail, state);
        if (state.next || state.indented || openBlock(state)) setting = state;
      }
      continue;
    }

    if (sql && !content.trim()) continue;
    if (continuingSql || sqlStart.test(content) || sqlSelect.test(content) || sqlLead.test(content) ||
        (/^\s*(?:select|update|copy)\b/iu.test(content) && /^\s*(?:(?:from|set)\b|,)/iu.test(next))) {
      if (!continuingSql) sql = { quote: '', depth: 0, copy: /\bcopy\b/iu.test(content) };
      copied = sql.copy && (/\bfrom\s+stdin\b/iu.test(content) || (sql.from && /^\s*stdin\b/iu.test(content)));
      sql.from = /\bfrom\s*$/iu.test(content);
      sql.needsValue = sqlNeedsValue.test(content);
      if (scanBlock(content, sql, true)) sql = null;
      continue;
    }
    sql = null;

    if (source) {
      scanBlock(markdown, source);
      if (!openBlock(source) && !/(?:=|=>|\\)\s*$/u.test(markdown)) source = null;
      continue;
    }
    if (/^(?: {4}|\t)/u.test(markdown) && (indentedCode || !lines[index - 1]?.trim())) {
      indentedCode = true;
      continue;
    }
    if (!markdown.trim()) continue;
    indentedCode = false;
    const prose = stripInlineCode(content);
    if (pathMention.test(prose.normalize('NFKC'))) continue;
    const isPythonImport = pythonImport.test(prose);
    if (isPythonImport || sourceLine.test(prose) || javascriptBlock.test(prose)) {
      source = { quote: '', depth: 0, language: isPythonImport ? 'python' : 'javascript' };
      scanBlock(prose, source);
      if (!openBlock(source) && !/(?:=|=>|\\)\s*$/u.test(prose)) source = null;
      continue;
    }
    safe.push(redact(stripInlineCode(masked[index]).trim()));
  }

  const joined = safe.filter(Boolean).join(' ').replace(/(\[đã ẩn\]) (?=[.,!?;:)])/gu, '$1');
  return mask(joined).slice(0, SUMMARY_LIMIT).replace(/\p{Surrogate}$/u, '');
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
      !part || part !== part.trimEnd() || part.endsWith('.') || blockedSegment.test(part.trimStart()))) throw unsafeDiff();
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
    const skipped = ranges[0].offset - sides[0].end;
    if (skipped !== ranges[1].offset - sides[1].end) throw invalidDiff();
    for (const [sideIndex, side] of sides.entries()) {
      const { offset, size } = ranges[sideIndex];
      if (skipped < 0 || (side.path === null && (offset || size)) || (side.noNewline && (size || skipped))) throw invalidDiff();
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
