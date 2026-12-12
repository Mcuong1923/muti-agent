# T-121 — Bảo vệ tài khoản ở cổng nghiệm thu T-117

Ngày kiểm: 12/12/2026, macOS arm64, Node **24.22.2**. Người thực hiện: `gpt-6-1-sol`, lượt sửa **R-239** theo phản hồi R-230.
Chỉ sửa `test/hq-accounts-gate.test.mjs` và báo cáo này. Commander đồng bộ nền T-105/T-124 theo **M-622**, giữ hai tệp của ticket; agent không dùng Git để đồng bộ.

**Đã xử lý lỗi test báo đạt giả ở R-230.** Bộ T-121 đạt **28/28, không skip**: giữ đủ 26 ca gốc và thêm hai ca đối chứng helper.
Toàn suite cuối: **508 ca, 507 đạt, 0 lỗi, 1 bỏ qua Windows native trên macOS**. ESLint, module-map và build Webpack đều exit 0.
Kết quả này xác nhận phạm vi kiểm scanner/commit của T-121; không phải nghiệm thu toàn bộ T-117 hoặc production.

## Sửa lỗi test theo review

Trước sửa, `rejectedSafely` nhận mọi `Error`; runner sai giao thức có thể bị tính thành guard chặn credential. Bản mới:

- Runner giả ghi lỗi giao thức vào danh sách riêng trước khi ném lỗi. Helper kiểm danh sách **ngoài khối catch**, kể cả guard đã bọc lỗi runner.
- Chỉ nhận đúng lớp công khai `CommitGuardError`, đúng nguyên văn lý do từ chối đã đối chiếu từ T-124/M-626, không nhận lỗi quét thay cho lỗi credential.
- Kiểm error stack và console không chứa giá trị giả, không giữ `cause` nhạy cảm. Assertion chỉ đưa boolean/thông báo chung vào TAP.
- Mọi ca kiểm nội dung đều xác nhận đã đọc **đúng OID và nội dung blob fixture**, gồm ba CLI ở scanner/commit và cả năm tên trường token ngắn.
- Runner kiểm Buffer, đối số blob, và index snapshot dùng chung ở read-tree, scan, commit. Lỗi fake protocol không được coi là kết quả bảo mật.
- Bỏ toàn bộ skip do thiếu module: thiếu guard hoặc import hỏng phải làm test lỗi. `HQ_ACCOUNTS_GUARD_REQUIRED=1` vẫn dùng trong lệnh nghiệm thu theo review.

Hai ca đối chứng mới chứng minh helper từ chối: runner lỗi bị bọc thành thông báo credential; Error sai lớp; sai lý do; không đọc blob; console in credential giả.
Những tình huống này phải làm assertion helper lỗi, và các ca đối chứng kiểm đúng lỗi assertion tương ứng.

Trong khi xác minh R-239, phát hiện mock trực tiếp stdout/stderr có thể nuốt sự kiện báo cáo của `node:test`, gây đếm thiếu ca. Đã bỏ mock stream, chỉ bắt các phương thức console trong lúc gọi guard.
Đọc log tiến trình độc lập sau khi chạy xác nhận không có marker credential tổng hợp. **Chỉ dùng số 28/28 và 507 đạt của các lượt cuối sau sửa này làm bằng chứng.**

## Phạm vi 28 ca

| Nhóm | Số ca | Nội dung |
| --- | ---: | --- |
| Cấu hình ignore | 1 | Có `data/`; không suy diễn trạng thái tracked từ cấu hình ignore. |
| Log gate ba CLI | 9 | Credential giả dài trong output lỗi, exception runner và output exit 0; lỗi dừng cổng. |
| Env nghiệm thu | 1 | Không kế thừa biến profile/API key/phiên HQ/HOME/USERPROFILE; khôi phục env fixture. |
| Scanner và commit sạch | 2 | Blob sạch được phép; scan xảy ra trước commit và dùng cùng index tạm. |
| Credential ba CLI | 6 | Codex/Claude/Antigravity sao chép vào docs bị scanner từ chối, commit không được gọi. |
| Tên trường ngắn | 5 | `access_token`, `refresh_token`, `id_token`, `accessToken`, `refreshToken` bị chặn đúng lý do credential sau khi đọc đúng blob. |
| Đường dẫn cấm | 1 | Kho tài khoản ba CLI, .env, vapid, thư mục E2E tạm và office-data bị chặn dù scope rộng. |
| Scope và lỗi đọc blob | 1 | Phân biệt lý do ngoài scope với lỗi quét; lỗi cat-file có dữ liệu giả trong stderr vẫn trả lỗi an toàn. |
| Đối chứng helper | 2 | Không nhận lỗi runner, sai lớp/lý do/thiếu blob hoặc console lộ giá trị làm kết quả đạt. |

Chỉ sinh credential giả khi test chạy. Runner dùng raw diff NUL và Buffer từ blob staged giả; không đọc kho tài khoản thật, không gọi CLI tài khoản hoặc Git thật trong tệp test này.
`execFile` native bị mock thành lỗi để quên truyền hook cũng không thể rơi về Git thật.

## Rà tĩnh trên nền đã đồng bộ

- `accounts-guard.mjs` xuất `CommitGuardError`, `guardStagedCommit(dir, { scope, runGit })`; chặn đường dẫn trước đọc blob, nhận Buffer, tìm credential ba CLI và trả thông báo cố định khi quét lỗi.
- `git.mjs` nối guard vào `commitAll(dir, message, { scope, runGit })`: kiểm status/path trước stage, tạo snapshot, quét blob và commit cùng `GIT_INDEX_FILE` tạm. Các ca sạch và credential đã thực thi hợp đồng này bằng runner giả.
- `accounts.mjs` tạo/sửa quyền thư mục 0700, metadata 0600 trên POSIX, ghi metadata qua tệp tạm độc quyền; chỉ nhận các trường metadata cho phép. `accounts-login.mjs` kiểm tệp thường/liên kết cứng, kích thước, inode/device và O_NOFOLLOW trước đọc credential, áp dụng 0600 cho profile HQ.
- `.gitignore` có `data/`; đây là lớp cấu hình, không thay thế guard chặn nội dung.
- Không đọc credential thật hoặc gọi login để chứng minh các nhận xét trên; quyền Windows/native login/Keychain và hợp đồng API/prompt/database đầy đủ cần QA chuyên biệt của T-117.

Các giới hạn ngoài scope còn được bàn giao Lead, **không sửa gate/redact/CI/engine trong T-121**:

1. `redact.mjs` vẫn để nguyên giá trị OAuth JSON ngắn ở các tên trường token đã báo M-515. Guard T-124 chặn credential trước commit, nhưng điều đó không chứng minh mọi nguồn log được che.
2. Scanner CI `scanCIDiff` hiện chưa phát hiện trường OAuth JSON ngắn. Đã chạy hàm thuần với fixture giả: `ciBlocksShortOAuth=false`, `redactMasksShortOAuth=false`; không in giá trị. Báo Astra **M-635** để xử lý riêng.
3. Điểm gọi `G.commitAll` trong engine hiện chưa truyền scope; phần nối thuộc T-123. Test T-121 truyền scope trực tiếp, chưa chứng minh luồng engine thực tế đã có scope.
4. CI live ba hệ điều hành, tài khoản thật, chuyển quota/429 và production không thuộc bằng chứng này.

## Lệnh và kết quả cuối

Tất cả Node/npm/npx dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`.
Thư mục tạm riêng: `.next-verify/cache/t-121/r239/tmp`; đặt `TMPDIR`, `TEMP`, `TMP` về đường dẫn tuyệt đối trước các lệnh test.
Các fixture cũ của toàn suite được phép dùng Git chỉ trong cây tạm cô lập theo M-520; agent không chạy Git trên repo/worktree công việc.

| Lệnh | Kết quả |
| --- | --- |
| `HQ_ACCOUNTS_GUARD_REQUIRED=1 node --test test/hq-accounts-gate.test.mjs` | **Exit 0; 28/28, 0 skip, 0 TODO**, gồm đủ 26 ca gốc. |
| `node --test test/hq-accounts-gate.test.mjs test/hq-accounts-guard.test.mjs test/hq-gate.test.mjs test/hq-gate-flow.test.mjs` | **Exit 0; 54/54, 0 skip**. |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | **Exit 0; 508 ca, 507 đạt, 1 bỏ qua Windows native, 0 lỗi/hủy/TODO**. |
| `npx eslint .` | Exit 0, không cảnh báo/lỗi. |
| `node scripts/module-map.mjs --check` | Exit 0, module map đồng bộ. |
| `env -u TURBOPACK OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | Exit 0; BUILD_ID **647r93TvrFsHwjL7plz43**. Không xóa .next-verify. |
| Đọc ba log bằng Node, tái tạo các marker giả rồi kiểm `includes` | Exit 0; `leaked=false` ở required-guard, target và full-final; không in marker. |

Giữ cách bỏ `TURBOPACK` chỉ trong tiến trình build vì env máy có thể đặt auto; không đổi cấu hình đang chạy.
SHA-256 của Next config và tsconfig giữ nguyên trước/sau build. Mã guard/git/accounts/engine/CI dùng để kiểm cũng giữ nguyên trong lượt R-239 sau khi commander đồng bộ.

Log cuối nằm trong `.next-verify/cache/t-121/r239/`: `required-guard.log`, `target.log`, `full-final.log`, `eslint-final.log`, `build.log`, `log-privacy.log`.
Không dùng `full.log` của lượt trung gian để xác nhận số ca vì lượt đó còn mock stream.
Các log là đầu ra QA được ignore; tài liệu bàn giao là báo cáo này.

## SHA-256 bản đã kiểm

| Tệp | SHA-256 |
| --- | --- |
| `test/hq-accounts-gate.test.mjs` | `39f05cf31c0f9d0245d93d04abd32e2aa0daab186a52de48d08c9ca6d6654704` |
| `server/hq/accounts-guard.mjs` | `b68a14833c8c38fa723c6dc79530fc16f3651ba73001bfe81ba9227bee98e412` |
| `server/hq/git.mjs` | `f0dd6de80c900992b69cb3df75afbcc3e60c159d13c63bd205e07bc0d6254c59` |
| `server/hq/gate.mjs` | `7be5246e7580f8180bded4160a76a5c60eefef6b0a9e4f36e8c0ac80072cf7d9` |
| `server/hq/accounts.mjs` | `6953908b6edcc26633bd9ff77feb6d7d5322801947c5565691a85762fe3d10ae` |
| `server/hq/accounts-login.mjs` | `9605f66476611cec9e48cc637bd001d04d77acbb8e4396a67369a919cb98a8ae` |
| `server/hq/ci.mjs` | `762cb32cb1be30e6c08f7432bfb05afa0c4170fc38d3a29fb8b70079a2367eeb` |
| `server/hq/engine.mjs` | `528023f93ca894dc5578733d7402a02578e3f00cfdbd1ed334b4ddb5a361da2d` |
| `server/redact.mjs` | `6aec68daee93200e17456b1d306551b014f4bcaca528b2c0e6163479f8d99539` |
| `next.config.mjs` | `c671536f0c45201de3c804daefd880d9630753088cb6079f69b4b1ce29281ae5` |
| `tsconfig.json` | `17af2672b79f270bcf558f7830a47d1fe822f76c98afc78c61cad74fe9b7ac6e` |

SHA-256 của chính báo cáo được gửi trong evidence sau khi ghi xong để không tự tham chiếu.

Không sửa/xóa data thật, dependency, .next-hypexus hoặc .next-e2e; không start/restart, push hoặc triển khai production. Commander/Lead tiếp tục nghiệm thu tích hợp T-117 và theo dõi các giới hạn đã báo riêng.
