import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewDiff, summary } from '../server/hq/drive-filter.mjs';

const lines = (...rows) => rows.join('\n');
const pemMarker = (type, prefix = 'BEGIN') => ['-----' + prefix, type, 'PRIVATE', 'KEY-----'].filter(Boolean).join(' ');
const fakePin = String(270000 + 53);
const fakeApiKey = 'AIza' + '0123456789abc';
const fakeAccessToken = 'ghp_' + '0123456789abc';
const patch = ({ before = 'src/app.mjs', after = before, old = 'Giá trị cũ', next = 'Giá trị mới' } = {}) =>
  lines(`diff --git a/${before} b/${after}`, `--- a/${before}`, `+++ b/${after}`, '@@ -1 +1 @@', `-${old}`, `+${next}`, '');

test('summary giữ văn bản thường và che chính xác bí mật được cung cấp', () => {
  const output = summary(lines('T-147 Rà soát chất lượng dữ liệu', 'Tìm tài liệu về tuổi thọ pin điện thoại.',
    'Dung lượng pin 5000 mAh.',
    'Select the display language from the menu.', 'Update docs', 'Export the report.', 'Expose the token count in the UI.',
    'Giá trị riêng example-pass và example-pass-long đã xử lý.', 'Recueillir les données publiques.'),
  ['', 'example-pass', 'example-pass-long']);
  assert.equal(output, 'T-147 Rà soát chất lượng dữ liệu Tìm tài liệu về tuổi thọ pin điện thoại. Dung lượng pin 5000 mAh. ' +
    'Select the display language from the menu. Update docs Export the report. Expose the token count in the UI. ' +
    'Giá trị riêng [đã ẩn] và [đã ẩn] đã xử lý. Recueillir les données publiques.');
  assert.equal(summary(null), '');
  assert.equal(summary(2026), '2026');
  assert.equal(summary('ộ'.repeat(2000)).length, 1200);
  assert.equal(summary('ộ'.repeat(1199) + '🚀'), 'ộ'.repeat(1199));
  assert.equal(summary('Đã xử lý known-part\r\nknown-two.', ['known-part\nknown-two']), 'Đã xử lý [đã ẩn].');
  assert.equal(summary('> Đã xử lý known-part\n> known-two.', ['known-part\n> known-two']), 'Đã xử lý [đã ẩn].');
});

test('summary loại PIN, giá trị cấu hình nhiều dòng, khóa PEM và đường dẫn nhạy cảm', () => {
  const output = summary(lines('Mục tiêu công khai', 'pin=' + fakePin, 'Mã PIN ' + fakePin, 'Mật khẩu:',
    '  gia-tri-rieng-1', '  gia-tri-rieng-2', 'OPENAI_API_KEY', '  =', 'gia-tri-rieng-3',
    'privateKey: |-', '  dong-rieng-1', '  dong-rieng-2', 'Le premier point est public.',
    'client_secret = "gia-tri-rieng-4', 'gia-tri-rieng-5"', 'database_url: postgres://user:pass@local/test',
    'Chuỗi nhận diện ' + fakeAccessToken, pemMarker('OPENSSH'), '', 'NOI DUNG KHOA',
    pemMarker('OPENSSH', 'END'), 'Đã xem data/hq/run.json', 'Đã xem config/.env.local',
    'Đã xem local/db.json.', 'Đã xem private/client.pem', 'Đã xem dist/node_modules/example',
    'Đã xem src/.next-verify/example', 'Đã xem source/.git/config', 'Tổng hợp cuối ngày.'));
  assert.equal(output, 'Mục tiêu công khai Le premier point est public. Tổng hợp cuối ngày.');
  assert.equal(summary(lines('Một phần công khai', pemMarker(), 'NỘI DUNG')), 'Một phần công khai');
});

test('summary kiểm cấu hình trên nguyên văn và giữ thụt lề trong trích dẫn Markdown', () => {
  const output = summary(lines('Mở đầu.', '> authToken: |', '>   dong-gia-lap-1', '>',
    '>   dong-gia-lap-2', '> Kết quả công khai.', 'process.env["ENTRY_PIN"] = "demo-only"',
    '**Mã PIN**: ' + fakePin, '**PIN**', '', fakePin, 'clientSecret', '', '  = "gia-tri-gia-lap', 'phan-tiep-theo"',
    'Kết thúc.'), ['authToken', 'clientSecret']);
  assert.equal(output, 'Mở đầu. Kết quả công khai. Kết thúc.');
});

test('summary và reviewDiff nhận diện mã PIN trong câu và giữ mô tả pin', () => {
  for (const value of ['Mã PIN là ' + fakePin, 'PIN is ' + fakePin, 'Mã PIN: ' + fakePin,
    'Mã PIN: ' + fakePin + ' mAh', 'Mã PIN ' + fakePin + ' mAh', 'PIN: ' + fakePin + '%',
    'ENTRY_PIN = ' + fakePin + ' mAh']) {
    assert.equal(summary(lines('Đầu.', value, 'Cuối.')), 'Đầu. Cuối.', value);
    for (const change of [{ old: value }, { next: value }]) {
      assert.throws(() => reviewDiff(patch(change)), /bí mật/);
    }
  }
  assert.equal(summary(lines('Đầu.', 'Mã PIN là', fakePin, 'Cuối.')), 'Đầu. Cuối.');
  assert.equal(summary(lines('Đầu.', 'mã pin', 'là ' + fakePin, 'Cuối.')), 'Đầu. Cuối.');
  const split = patch().replace('+1 @@', '+1,2 @@').replace('+Giá trị mới', `+Mã PIN là\n+${fakePin}`);
  assert.throws(() => reviewDiff(split), /bí mật/);

  for (const battery of ['Pin 5000 mAh dùng cả ngày.', 'Pin: 5000 mAh dùng cả ngày.', 'Phần trăm pin: 80%.',
    'Pin: 4,5 Ah.', 'Pin: 100%.', 'PIN 100%.']) {
    assert.equal(summary(lines('Đầu.', battery, 'Cuối.')), `Đầu. ${battery} Cuối.`);
    for (const change of [{ old: battery }, { next: battery }]) {
      const diff = patch(change);
      assert.equal(reviewDiff(diff), diff);
    }
  }
  const mixed = 'Pin: 5000 mAh. Mã PIN: ' + fakePin;
  assert.equal(summary(lines('Đầu.', mixed, 'Cuối.')), 'Đầu. Cuối.');
  assert.throws(() => reviewDiff(patch({ next: mixed })), /bí mật/);
});

test('summary loại SQL và mã nhiều dòng, giữ các đoạn văn xung quanh', () => {
  const output = summary(lines('Tra cứu tài liệu cập nhật', 'select', '  confidential_field,', '  email AS private_name',
    'FROM', 'internal_records', 'WHERE notes = \'dòng bí mật;', '', 'vẫn trong dấu nháy\';',
    'Báo cáo bước một.', 'Ví dụ: select email from employees', 'UPDATE records', 'SET active = 1;',
    'WITH stage AS (', 'SELECT name FROM private_people', ')', 'SELECT * FROM stage;',
    'COPY reports FROM stdin;', 'chuỗi dữ liệu xuất trực tiếp', '\\.', 'Báo cáo bước hai.',
    '> ~~~~js', '> ví dụ không công khai', '> ~~~', '> vẫn đang trong hàng rào', '> ~~~~~',
    'const list = [', '  "Mã nội bộ chưa công bố",', '];', 'import "./internal.mjs";',
    'const example =', '  "nội dung dòng sau của mã";',
    'privateCall();', 'Nêu kết quả `privateCall()` trong báo cáo.', patch(), 'Kết luận về pin điện thoại.'));
  assert.equal(output, 'Tra cứu tài liệu cập nhật Báo cáo bước một. Báo cáo bước hai. ' +
    'Nêu kết quả  trong báo cáo. Kết luận về pin điện thoại.');
});

test('summary loại SQL trong danh sách, khối COPY và mã Markdown thụt lề', () => {
  const output = summary(lines('Bắt đầu.', '- select', '  distinct', '  customer_name', '',
    '  from', '  sample_records;', 'Xong.', 'COPY sample_records', '', 'FROM', 'STDIN;',
    '    \\.', 'dòng dữ liệu giả', '\\.', 'Đã xử lý.', '',
    '    {"signoff":"nội dung ví dụ"}', '    print("nội dung ví dụ")', '', 'Kết thúc.'));
  assert.equal(output, 'Bắt đầu. Xong. Đã xử lý. Kết thúc.');
});

test('summary loại SELECT có bí danh ngầm trên một hoặc nhiều dòng', () => {
  for (const query of ['SELECT p.name product_name FROM products p;',
    'select name product_name from products p', 'SELECT p.name AS product_name FROM products p;',
    lines('SELECT p.name product_name,', '  p.price item_price', 'FROM products p;')]) {
    assert.equal(summary(lines('Đầu.', query, 'Cuối.')), 'Đầu. Cuối.', query);
  }
  for (const prose of ['Select a language from the menu.', 'Please select a language from the available options.']) {
    assert.equal(summary(lines('Đầu.', prose, 'Cuối.')), `Đầu. ${prose} Cuối.`);
  }
});

test('summary loại SELECT tính toán trên một hoặc nhiều dòng', () => {
  for (const query of ['SELECT price * quantity AS total FROM items;',
    'select items.price*items.quantity-total discount from items;',
    'SELECT price / 2 AS half, price + fee AS total FROM items;',
    'SELECT price * (quantity + 1) AS total FROM items;',
    lines('SELECT price * quantity AS total,', '      name', 'FROM items;'),
    lines('SELECT price * quantity AS total', '     , name', 'FROM items;')]) {
    assert.equal(summary(lines('Đầu.', query, 'Cuối.')), 'Đầu. Cuối.', query);
  }
});

test('summary loại SELECT có lời gọi hàm ở mọi vị trí danh sách, kể cả dòng tiếp', () => {
  for (const query of ['SELECT category, COUNT(*) AS total FROM items GROUP BY category;',
    'SELECT category, SUM(price * quantity) AS total FROM items GROUP BY category;',
    lines('SELECT category, COUNT(*) AS total FROM items', 'GROUP BY category;'),
    lines('SELECT category, SUM(price * quantity) AS total', 'FROM items', 'GROUP BY category;'),
    lines('SELECT category,', '  COUNT(*) AS total', 'FROM items', 'GROUP BY category;'),
    lines('SELECT category, COUNT(*) AS total FROM items GROUP BY category', 'HAVING COUNT(*) > 1;'),
    'select name, round(sum(price), 2) total from items group by name;',
    'SELECT COALESCE(ROUND(SUM(price), 2), 0) AS total, category FROM items;',
    'SELECT category, COUNT(DISTINCT id) FROM items GROUP BY category;',
    'SELECT id, UPPER(name) AS label, price * 1.1 AS vat FROM items WHERE id > 3;',
    'SELECT category, COUNT (*) AS total FROM items GROUP BY category;', 'SELECT count (*) FROM items;']) {
    assert.equal(summary(lines('Đầu.', query, 'Cuối.'), []), 'Đầu. Cuối.', query);
  }
  for (const prose of ['Please select item(s) from the list.', 'Select option (A) from the menu.',
    'Hãy chọn mục (A) rồi bấm Lưu.', 'Count(*) shows the total, select carefully.']) {
    assert.equal(summary(lines('Đầu.', prose, 'Cuối.'), []), `Đầu. ${prose} Cuối.`);
  }
});

test('summary loại khai báo destructuring, import Python và khối điều kiện JavaScript', () => {
  for (const block of ['const { name } = item;', lines('let [', '  first, second', '] = items;'),
    lines('import math', 'print(math.pi)'), "import pathlib as paths, sys # Don't export this",
    lines('if (ok) {', '  showMessage();', '}'),
    lines('if (', '  ok', ') {', '  showMessage();', '}'),
    lines("if (ok) { // Don't show code", '  showMessage();', '} else {', '  showFallback();', '}')]) {
    assert.equal(summary(lines('Đầu.', block, 'Cuối.')), 'Đầu. Cuối.', block);
  }
  for (const prose of ['Import public data.', 'if (applicable), write a summary.', 'Chọn mục {tên} từ biểu mẫu.']) {
    assert.equal(summary(lines('Đầu.', prose, 'Cuối.')), `Đầu. ${prose} Cuối.`);
  }
});

test('summary loại thân hàm Python theo thụt lề và giữ văn bản sau khối', () => {
  for (const block of [lines('def add(x, y):', '    return x + y'),
    lines('  async def add(', '      x, y', '  ):', '    if x:', '        return x + y', '', '    return y'),
    lines(`def demo(password='fake'):  # Don't export the body`, '    return "ví dụ"'),
    lines('class Example:', '\tdef add(self, x, y):', '\t\treturn x + y')]) {
    assert.equal(summary(lines('Đầu.', block, 'Cuối.')), 'Đầu. Cuối.', block);
  }
});

test('reviewDiff giữ nguyên diff Unicode nhiều tệp, nhiều hunk, có tệp thêm và xóa', () => {
  const modified = lines('diff --git a/src/tài liệu.md b/src/tài liệu.md', 'index 1234abcd..3456abcd 100644',
    '--- a/src/tài liệu.md\t', '+++ b/src/tài liệu.md\t', '@@ -1,2 +1,2 @@ tiêu đề', ' Đầu trang',
    '-Tiếng Việt cũ', '+Tiếng Việt mới', '@@ -20 +20,2 @@', '-Cũ', '+Mới', '+Tiếp theo');
  const added = lines('diff --git a/src/moi.mjs b/src/moi.mjs', 'new file mode 100644', 'index 0000000..1234abc',
    '--- /dev/null', '+++ b/src/moi.mjs', '@@ -0,0 +1 @@', '+export const newest = 42;');
  const removed = lines('diff --git a/src/cu.mjs b/src/cu.mjs', 'deleted file mode 100755',
    '--- a/src/cu.mjs', '+++ /dev/null', '@@ -1 +0,0 @@', '-export const oldest = 10;', '\\ No newline at end of file');
  const diff = lines(modified, added, removed, '');
  assert.equal(reviewDiff(diff), diff);
  assert.equal(reviewDiff(diff.trimEnd()), diff.trimEnd());
  const crlf = diff.replaceAll('\n', '\r\n');
  assert.equal(reviewDiff(crlf), crlf);
});

test('reviewDiff xử lý tên tệp Git có escape và đổi tên kèm sửa nội dung', () => {
  const a = String.raw`a/doc/t\303\240i cu.md`;
  const b = String.raw`b/doc/t\303\240i moi.md`;
  const diff = lines(`diff --git "${a}" "${b}"`, 'similarity index 75%',
    `rename from "${a.slice(2)}"`, `rename to "${b.slice(2)}"`,
    `--- "${a}"`, `+++ "${b}"`, '@@ -1 +1 @@', '-Nội dung cũ', '+Nội dung mới');
  assert.equal(reviewDiff(diff), diff);
  const spaced = patch({ before: 'doc/name b/ example.md' });
  assert.equal(reviewDiff(spaced), spaced);
  const ordinary = patch({ before: 'doc/.github/env-config.md', old: 'Tuổi thọ pin', next: 'Public schema and public data' });
  assert.equal(reviewDiff(ordinary), ordinary);
  const migration = patch({ before: 'src/migrations/example.sql', old: 'SELECT 1;', next: 'SELECT 2;' });
  assert.equal(reviewDiff(migration), migration);
});

test('reviewDiff từ chối đường dẫn nhạy cảm lồng nhau trên cả hai phía', () => {
  for (const path of ['data/report.md', 'src/DATA/report.md', 'nested/node_modules/pkg/index.js',
    'nested/.next-e2e/cache.txt', 'nested/.next/cache.txt', 'nested/.git/config', 'src/.env', 'src/.env.local',
    'data.json/db.json', 'src/db.json.bak', 'src/client.pem', 'src/id_ed25519', 'local/private.key', 'nested/.aws/credentials',
    'src/office-data/report.md', 'src/oauth_creds.json',
    'src/ data/report.md',
    'src/../file.md', 'src/.git./config', 'src/∕/ＤＡＴＡ/report.md']) {
    assert.throws(() => reviewDiff(patch({ before: path, after: 'safe.md' })), /đường dẫn nhạy cảm/);
    assert.throws(() => reviewDiff(patch({ before: 'safe.md', after: path })), /đường dẫn nhạy cảm/);
  }
  const quoted = String.raw`"b/src/d\141ta/out.md"`;
  assert.throws(() => reviewDiff(lines(`diff --git a/src/ok.md ${quoted}`, '--- a/src/ok.md', `+++ ${quoted}`,
    '@@ -1 +1 @@', '-old', '+new')), /đường dẫn nhạy cảm/);
  const hiddenRename = patch().replace('\n---', '\nrename from private/.env\nrename to src/app.mjs\n---');
  assert.throws(() => reviewDiff(hiddenRename), /đường dẫn nhạy cảm/);
  const safe = patch();
  assert.throws(() => reviewDiff(safe.replace('diff --git a/src/app.mjs', 'diff --git a/private/db.json')));
  assert.throws(() => reviewDiff(safe.replace(' b/src/app.mjs\n', ' b/private/.env\n')));
});

test('reviewDiff từ chối toàn bộ diff nếu bí mật nằm ở dòng thêm, xóa, ngữ cảnh hoặc tên tệp', () => {
  const values = ['Mã PIN: QA_ONLY_123', 'PIN ' + fakePin, 'OPENAI_API_KEY="dummy-value"',
    '"account_token": "dummy-value"', 'refreshToken: dummy-value', 'settings["loginPin"] = "dummy-value"',
    'database_url: invalid-as-a-url', 'Authorization: Bearer dummy-token',
    pemMarker('EC'), fakeApiKey, fakeAccessToken, 'https://user:test@localhost',
    'known-dummy-secret'];
  const known = ['', 'known-dummy-secret'];
  for (const value of values) {
    for (const options of [{ old: value }, { next: value }]) {
      assert.throws(() => reviewDiff(patch() + patch({ before: 'src/next.mjs', ...options }), known),
        { message: 'Diff chứa bí mật hoặc đường dẫn nhạy cảm' });
    }
    const context = patch().replace('@@ -1 +1 @@', `@@ -1,2 +1,2 @@\n ${value}`);
    assert.throws(() => reviewDiff(context, known), /bí mật/);
  }
  assert.throws(() => reviewDiff(patch({ before: 'src/known-dummy-secret.md' }), known), /bí mật/);
  const added = lines('diff --git a/src/settings.yml b/src/settings.yml', '--- a/src/settings.yml',
    '+++ b/src/settings.yml', '@@ -1,2 +1,2 @@', '-name: alpha', '+GEMINI_API_KEY', '-desc: brief', '+  = dummy');
  assert.throws(() => reviewDiff(added), /bí mật/);
  assert.throws(() => reviewDiff(added.replace('-desc: brief', '-desc: brief\n+').replace('+1,2', '+1,3')), /bí mật/);
  assert.throws(() => reviewDiff(added.replace('GEMINI_API_KEY', 'PIN').replace('  = dummy', fakePin)), /bí mật/);
  const splitSecret = lines('diff --git a/src/file.txt b/src/file.txt', '--- a/src/file.txt', '+++ b/src/file.txt',
    '@@ -1,0 +2 @@', '+cụm-một', '@@ -1,0 +3 @@', '+cụm-hai');
  assert.throws(() => reviewDiff(splitSecret, ['cụm-một\ncụm-hai']), /bí mật/);
});

test('reviewDiff từ chối đầu vào vượt giới hạn, thiếu hunk hoặc sai cấu trúc', () => {
  const valid = patch();
  for (const invalid of [null, {}, '', 'văn bản thường', '\n' + valid, valid + '\n', valid + 'payload', valid + '\0',
    valid.replace('Giá trị mới', '\ud800'), valid.replace('Giá trị mới', 'invalid\u2028line'),
    valid.replace('Giá trị mới', 'invalid\rline'), valid.replace('Giá trị mới', 'ế'.repeat(24000)),
    valid.replace('Giá trị mới', 'a'.repeat(65536)), valid.replace('--- a/src/app.mjs\n', ''),
    valid.replace('+++ b/src/app.mjs\n', ''), valid.split('@@')[0], valid.replace('@@ -1 +1 @@', '@@ -1,2 +1 @@'),
    valid.replace('@@ -1 +1 @@', '@@ -1 +2 @@'), valid + '@@ -4 +5 @@\n-x\n+y\n',
    valid.replace('@@ -1 +1 @@', '@@ -0 +1 @@'), valid.replace('@@ -1 +1 @@', '@@ -1 +2147483648 @@'),
    valid.replace('@@ -1 +1 @@', '@@ -1 +999999999999999999 @@'),
    valid.replace('@@ -1 +1 @@', '@@@ -1 -1 +1 @@@'), valid + '@@ -1 +1 @@\n-x\n+y\n',
    valid.replace('-Giá trị cũ\n+Giá trị mới', ' Chỉ có ngữ cảnh'), valid.replace('+++ b/src/app.mjs', '+++ /dev/null'),
    valid.replace('--- a/src/app.mjs', 'Binary files a/src/app.mjs and b/src/app.mjs differ\n--- a/src/app.mjs'),
    valid.replace('--- a/src/app.mjs', 'index 1234abcd..3456abcd 120000\n--- a/src/app.mjs'),
    valid.replace('--- a/src/app.mjs', 'extra-field harmless\n--- a/src/app.mjs'),
    valid.replace('@@ -1 +1 @@', '@@ -1 +1 @@\n\\ No newline at end of file')]) {
    assert.throws(() => reviewDiff(invalid), /Diff không hợp lệ/);
  }
});
