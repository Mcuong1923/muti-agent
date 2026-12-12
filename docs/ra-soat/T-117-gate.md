# T-121 — Rà soát bảo vệ tài khoản ở cổng nghiệm thu T-117

Ngày kiểm: 12/12/2026, macOS arm64, Node **24.22.2**. Người thực hiện: `gpt-6-1-sol`, lượt R-209.
Chỉ sửa `test/hq-accounts-gate.test.mjs` và báo cáo này trong worktree T-121.

**Chưa đạt nghiệm thu bảo mật tích hợp.** Đã thêm 26 ca: 11 ca chạy được, 15 ca chờ mã T-124.
Toàn suite cuối có **375 đạt, 1 lỗi, 16 bỏ qua**. Không coi test bị bỏ qua hoặc log đã che là bằng chứng cổng chặn commit.
Không gọi `hq done` khi suite còn đỏ. Cần Lead ghép đúng các phụ thuộc và kiểm lại.

## Phát hiện trên bản đang kiểm

| Mức | Phát hiện | Bằng chứng và nơi xử lý |
| --- | --- | --- |
| Cao | Chưa có quét nội dung trước commit | `server/hq/git.mjs:213`: `commitAll` chỉ gọi status, add và commit. `server/hq/engine.mjs:837` gọi commit trước cổng `runGate` ở dòng 966; chưa truyền scope. Cần T-124 nối guard, T-123 truyền scope. Đã báo Astra qua M-508. |
| Cao | Không thể xác nhận bảo vệ kho tài khoản mới | Worktree chưa có `server/hq/accounts.mjs`, `accounts-login.mjs`, `accounts-guard.mjs`; cũng chưa có scanner CI trong `server/hq/ci.mjs` của T-105. Không đọc kho tài khoản thật để kiểm thay thế. Chờ T-118/T-124 và nền T-105. |
| Cao | Bộ che log bỏ sót tên trường token với giá trị ngắn | `server/redact.mjs` chưa nhận đầy đủ `access_token`, `refresh_token`, `id_token`, `accessToken`, `refreshToken`. Đã tái hiện bằng dữ liệu tổng hợp, chỉ in kết quả boolean, không in giá trị. Chuỗi opaque dài có thể được che bởi quy tắc chung nên test dài không chứng minh các tên trường đều an toàn. Đã báo Astra M-515; không sửa redact ngoài scope. |
| Giới hạn | Ignore và đánh dấu rủi ro chưa phải hàng rào commit | `.gitignore` có `data/`; `gate.mjs` kiểm scope, liên kết, tên file nhạy cảm và chạy kiểm tra. Hàm này không đọc nội dung file để tìm credential. Ignore không chứng minh từ chối file đã được theo dõi hoặc credential sao chép ra ngoài data. |

Vì module kho tài khoản chưa vào bản này, **chưa kiểm chứng** quyền 0700/0600, metadata trả API, cô lập login hoặc bảo đảm không ghi credential vào database/prompt. Các phần đó cần kiểm trên mã T-118/T-122 sau tích hợp, chỉ dùng fixture giả.

## Test đã bổ sung

Tệp `test/hq-accounts-gate.test.mjs` sinh dữ liệu giả trong lúc chạy, không đọc credential hoặc gọi CLI tài khoản của người dùng.

- 1 ca kiểm cấu hình ignore có `data/`; không gọi Git để suy diễn trạng thái tracked.
- 9 ca kiểm log gate với cấu trúc credential giả dài của Codex, Claude và Antigravity: output lỗi, exception runner, output exit 0. Kiểm giá trị không xuất hiện trong kết quả; lệnh lỗi dừng ngay; log nằm trong giới hạn.
- 1 ca kiểm allowlist env của tiến trình nghiệm thu: không truyền các biến profile, API key, phiên HQ, HOME và USERPROFILE. Khôi phục mọi biến đã đặt sau ca thử.
- 15 ca theo hợp đồng T-124: blob sạch; commit sạch và thứ tự scan trước commit; credential ba CLI sao chép vào docs bị từ chối ở scanner và ở commit; năm tên trường token có giá trị ngắn; kho tài khoản/đường dẫn nhạy cảm/tạm; ngoài scope và lỗi đọc blob phải từ chối, không echo credential.

Các assertion kiểm rò rỉ dùng boolean và thông báo chung, tránh để TAP in giá trị credential khi test thất bại. Ca từ chối guard còn bắt stdout/stderr trong lúc chạy và kiểm không có giá trị nhạy cảm, rồi khôi phục stream. Fixture chỉ chứa giá trị tổng hợp.
`execFile` native bị mock thành lỗi trong toàn bộ tệp test này, nên quên nối hook cũng không thể gọi Git thật.
Test sạch và kiểm đã gọi `cat-file` ngăn ca từ chối vô tình đạt chỉ vì fake runner sai giao thức.

Hợp đồng do Sol Lead xác nhận ở **M-519**:

```js
guardStagedCommit(dir, { scope, runGit }) // server/hq/accounts-guard.mjs
commitAll(dir, message, { scope, runGit }) // server/hq/git.mjs
// runGit(dir, args, options) -> { code, out, err }
// options.encoding === 'buffer': out là Buffer
```

Runner giả trả diff raw NUL và blob tương ứng; mọi nội dung kiểm scanner đến từ blob staged, không từ file credential thật.
Khi module chưa có, 15 ca được ghi **skip có lý do**, không dùng mock scanner để thay bằng kết quả giả đạt.
Khi module xuất hiện, test tự chạy; lỗi import của module hiện hữu không bị che.
Hợp đồng fake runner chưa thể đối chiếu với triển khai T-124 trong worktree này. Sol Lead báo M-531 rằng hợp đồng giữ nguyên và 10/10 ca riêng T-124 đã đạt; đây là thông tin bàn giao, không thay thế chạy độc lập 15 ca tại T-121.

Để QA tích hợp không bỏ sót phụ thuộc, dùng chế độ bắt buộc:

```sh
HQ_ACCOUNTS_GUARD_REQUIRED=1 node --test test/hq-accounts-gate.test.mjs
```

Đã chạy đối chứng trên bản thiếu guard: **exit 1, 11 đạt, 15 lỗi, 0 bỏ qua**, đúng dự kiến.
Đây là phép thử âm xác nhận chế độ bắt buộc không báo xanh khi thiếu module; không phải kết quả nghiệm thu guard.
Sau T-124, lệnh này phải đạt đủ **26/26**, không bỏ qua.

## Kết quả xác minh

Các lệnh Node/npm/npx đều dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`.
Thư mục tạm của test: `.next-verify/cache/t-121/tmp`; đặt `TMPDIR`, `TEMP`, `TMP` về đường dẫn tuyệt đối này.
Astra M-520 xác nhận các fixture cũ trong toàn suite được phép dùng Git trong cây tạm cô lập; không chạy Git trên repo hay worktree công việc.

| Kiểm tra | Kết quả |
| --- | --- |
| `node --test test/hq-accounts-gate.test.mjs test/hq-gate.test.mjs test/hq-gate-flow.test.mjs` | Exit 0; 40 ca, 25 đạt, 15 bỏ qua vì thiếu T-124. Lượt cuối toàn suite cũng chạy bản test hoàn chỉnh cùng kết quả cho các ca này. |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` — lượt cuối | **Exit 1; 392 ca, 375 đạt, 1 lỗi, 16 bỏ qua**, 0 hủy, 0 TODO. 15 ca bỏ qua thuộc T-124; 1 ca Windows native có sẵn bỏ qua trên macOS. |
| `node --test test/hq-verify.test.mjs` — chạy riêng | Exit 1; tái hiện timeout độc lập, không chỉ do tải khi build đồng thời. |
| `npx eslint .` | Exit 0, không có output cảnh báo/lỗi. Đã chạy lại sau thay đổi test cuối. |
| `node scripts/module-map.mjs --check` | Exit 0; module map còn đồng bộ. Không sửa `docs/ARCHITECTURE.md`. |
| `env -u TURBOPACK OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | Exit 0; BUILD_ID `wgviEDo8lqF3cGtImHlKb`. Giữ nguyên thư mục `.next-verify`. |

Build đầu tiên với nguyên env bị từ chối vì `TURBOPACK=auto` xung đột `--webpack`; chỉ gỡ biến ở tiến trình build và chạy lại đúng Webpack. Không đổi cấu hình server.
SHA-256 của `next.config.mjs` và `tsconfig.json` giữ nguyên trước/sau build.

Lỗi toàn suite: `test/hq-verify.test.mjs:20`, timeout tại dòng 66 đợi `build.started` và `ready`.
Rà tĩnh cho thấy fixture còn yêu cầu E2E chạy trực tiếp qua CLI, trong khi `bin/hq.mjs:207–212` từ chối nhánh fallback này và đòi server hỗ trợ shard bất đồng bộ.
Baseline chưa có `server/hq/shards.mjs`; `engine.mjs:1285` vẫn có nhánh trả thông tin fallback. Đây là các phần ngoài scope T-121, cần nền T-105 và CLI/test đồng bộ.
Đã báo Astra M-525, M-528, M-532; không sửa hoặc bỏ qua ca lỗi để làm xanh suite. Astra M-535 xác nhận đã kiểm 57/57 trên T-105 và yêu cầu giữ scope, kiểm lại toàn bộ trên nền ghép T-105 cùng CLI/engine.

Log kiểm tra tại `.next-verify/cache/t-121/`: `target.log`, `full.log`, `full-final.log`, `verify-recheck.log`, `required-guard.log`, `eslint.log`, `build.log`.
Các log là đầu ra cục bộ được ignore, không phải tài liệu phải đưa vào commit.

## Dấu vân tay bản đã kiểm

| Tệp | SHA-256 |
| --- | --- |
| `test/hq-accounts-gate.test.mjs` | `5df1e26f1e3f6e9f8cf3754c657a4213bdf50f46c59349677e4e9b0b9b37079d` |
| `server/hq/gate.mjs` | `a9f2410c31d64d2ad431c08509875d0cf31807b1b1aecd6c6252d01064536445` |
| `server/hq/git.mjs` | `af248095e516c4d8dde565ef36bf80ad77bd8c9018f2d797aa537abeccec9c96` |
| `server/redact.mjs` | `6aec68daee93200e17456b1d306551b014f4bcaca528b2c0e6163479f8d99539` |
| `server/hq/engine.mjs` | `20b52c770e8aec12260489584a89b4d2ebcb905c395444ffb09e0e392bd9a6a7` |
| `.gitignore` | `c1c5ea87fe6549428f00f0c2a799d14181d4602eaf125158d7b899cdb7bb43ab` |
| `next.config.mjs` | `c671536f0c45201de3c804daefd880d9630753088cb6079f69b4b1ce29281ae5` |
| `tsconfig.json` | `17af2672b79f270bcf558f7830a47d1fe822f76c98afc78c61cad74fe9b7ac6e` |

SHA-256 của chính báo cáo được gửi riêng trong evidence sau khi ghi xong, tránh tự tham chiếu hash.

## Bàn giao và việc còn lại

1. T-124 nối guard vào commit, giữ lỗi an toàn, đóng khi quét lỗi; đối chiếu các ca và fake runner theo M-519/M-527. T-123 truyền scope từ engine.
2. Lead xử lý khoảng trống che log các tên trường token; kiểm riêng giá trị ngắn và giá trị dài. Giới hạn này còn tồn tại trên bản đã kiểm.
3. Ghép T-105 và CLI/test tương thích, chạy lại toàn suite tới khi exit 0; chạy guard ở chế độ bắt buộc 26/26. T-126/T-128 cần kiểm trên nền tích hợp đầy đủ, không dùng kết quả skip làm nghiệm thu.
4. Kiểm quyền kho tài khoản/API/prompt/database trên T-118/T-122 bằng fixture tổng hợp; CI ba hệ điều hành cần commander kích hoạt sau tích hợp.

Không đọc/sửa/xóa `data/` thật; không sửa dependency hoặc build đang phục vụ; không chạy start/restart, không push, không triển khai production. Không yêu cầu commander mở production cho công việc rà soát này.
