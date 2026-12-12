# Kiểm tra T-81

Ngày 12-12-2026, macOS, Node 24.22.2. Không khởi động server thật.

- `node --test test/hq-start.test.mjs`: 3/3, gồm entry qua symlink và import khi argv thiếu hoặc không tồn tại.
- `node --test test/*.test.mjs tests/unit/*.test.mjs`: 296/296.
- `npm test`: 296/296; `npm run hq:test`: 100/100.
- `npx eslint .`: đạt.
- `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: đạt, sau khi bỏ `TURBOPACK` khỏi môi trường.

Các lệnh test dùng `TMPDIR=$PWD/.next-verify/cache` và `GIT_CEILING_DIRECTORIES=$TMPDIR`. Chưa kiểm tra trực tiếp trên Windows hoặc Node 20; test sử dụng junction khi chạy trên Windows.

SHA-256 của các tệp được kiểm tra:

```text
89ffdd81002b3127779bddecdaf8d9b37b9649bd25ad76fdcf7ebf0c6acbeac2  bin/start.mjs
e5ed7b2d803597d048bf96276c9e0632ede8e01b1306f48dac7c22b94c07f0b0  bin/run-tests.mjs
92691471bf7b35833670c4958c6fb25aff288b4cd80b9b06b84f9bb071565478  start.cmd
895060951846c56cc39b6d7ec316c220adc2d657fd4549f56ed23e170dc7ec67  start.ps1
7c49dbb2f2ba6f14adfff67b32cace88f4d49d9d4594cbb9e83ce9b4d0709c03  package.json
fe99a8c09d1cd5a0e09584373857eafee7b68f2c17d989e2dbe50bb3d2ac8596  README.md
d85ff159e45d9d136d702d37062bfe322303099e7d40ab4bf6210cdb16ae12a8  test/hq-start.test.mjs
```
