# T-94 · U6 — Xác minh cuối T-77

Ba cổng bắt buộc đạt trên worktree T-94. Không sửa mã nguồn. Đây là báo cáo xác minh cục bộ; Lead quyết định nghiệm thu T-77 dựa thêm vào bằng chứng trình duyệt của các vé phụ thuộc.

- Môi trường: macOS arm64, Node `v24.22.2`; `PATH=/opt/homebrew/opt/node@24/bin:$PATH`.
- Thời gian ghi fingerprint: `2026-12-12T12:43:46.491Z` đến `2026-12-12T12:45:46.786Z` (19:43–19:45, Asia/Ho_Chi_Minh).
- Phiên bản nội dung: SHA-256 cây nguồn `64d830e01625835a80d8e3f8cd888d960f1c038c8324877abc49db8639dd4043`.
- 707 tệp trước/sau giống nhau, không thêm/xóa/sửa tệp nguồn; `tsconfig.json` giữ nguyên.
- Build ID: `yJo8yOoXUr-AQt3GouMSu`; SHA-256 `.next-verify/BUILD_ID`: `9e2e5075a0a4e8a019fe94fd3ba09e16f4ae8048ce31e33598b12b718169c4b4`.

## Kết quả thực chạy

| Lệnh | Kết quả | Bằng chứng |
| --- | --- | --- |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | Exit 0; 477 ca: 476 đạt, 1 bỏ qua, 0 lỗi; 22.102 giây | `unit-tests.log` |
| `npx eslint .` | Exit 0; không có chẩn đoán | `eslint-final.log` |
| `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | Exit 0; Next.js 16.4.6; webpack biên dịch 7.7 giây; TypeScript 2.5 giây; sinh 10/10 trang | `build.log` |
| `node scripts/module-map.mjs --check` (bổ sung theo M-572) | Exit 0; `Module map is up to date.` | `module-map.log` |

Ca bỏ qua là `Windows native dọn tiến trình cháu giả sau khi CLI thoát và khi commander dừng`, đúng điều kiện nền tảng macOS. Ca `Codex RPC đọc đồng thời hai CODEX_HOME, lấy số giây hoặc ms, bỏ cửa sổ đã reset` của T-119 đạt; lỗi fixture thời gian trong báo cáo T-93 không tái hiện trên nội dung T-94.

Lượt ESLint đầu chạy đồng thời với test gặp `ENOENT` khi fixture đang được dọn, lưu tại `eslint.log`. Đã chạy lại nguyên lệnh sau khi test kết thúc và đạt, lưu riêng `eslint-final.log`. Không sửa cấu hình lint hay test để xử lý lỗi này.

Các lệnh dùng `TMPDIR`, `TEMP`, `TMP`, `GIT_CEILING_DIRECTORIES` trỏ vào thư mục tạm riêng của lượt verify trong worktree; bỏ `TURBOPACK`, build dùng `NEXT_TELEMETRY_DISABLED=1`. Fixture tạm đã được dọn sau khi hoàn tất. Giữ nguyên `.next-verify`; Next sinh `next-env.d.ts` theo quy trình build.

## Đối chiếu U0/U1–U4/U5

Đã đọc `hq task show T-77 --full`, T-94, báo cáo U0/U5 và xem đủ ba ảnh CEO tại `attachments/ceo-2026-12-12/{1,2,3}.png` bằng thao tác chỉ đọc. Đã kiểm tra sự hiện diện của thay đổi avatar CLI/Unicode, meter đúng tài khoản, thẻ quota /hq, topbar và bộ hồi quy nav trong nội dung hiện tại. Các kiểm tra cục bộ ở trên chạy trên toàn bộ nội dung hiện tại.

- **U0, T-88:** `t77-before/SUMMARY.md` khớp SHA-256 vé cha công bố: `7b531ccb89c479a3d0f593527b24d818456ec1faed96ea819126e3769600d033`. Có 40 PNG với chữ ký tệp hợp lệ. Báo cáo ghi nguồn ảnh là server 4320 sau restart, trước sửa; T-94 không truy cập server đó.
- **U1:** Có logo CLI, ghép nhóm và fallback chữ/số Unicode. U5 có ảnh kênh chat vi/en/th ở 1440/390 và luồng tin nhắn; báo cáo xác nhận lỗi 404 logo T-109 đã hết.
- **U2:** Có meter/tab Gói chọn đúng tài khoản và phân biệt thiếu dữ liệu, hết hạn, 0% thật. Đã xem ảnh meter tiếng Thái 390px: Codex 5 giờ thiếu dữ liệu, Antigravity có cả 0% thật và dữ liệu thiếu.
- **U3:** Có thẻ quota ba CLI và giờ đặt lại trực tiếp. Đã xem ảnh `hq-budget-390.png`, xác nhận đủ Codex, Antigravity, Claude Code và trạng thái thiếu dữ liệu.
- **U4:** `tests/e2e/hq-nav.spec.ts` có SHA-256 `a149e8bd3dd4d0061eaaae9e5d494dd076026ed77ad56bee91af0f5f9cec11ad`, khớp bằng chứng T-92. Vé T-92 báo 3/3 ca vi/en/th đạt với 1680/1440/1024/768/390, hover ghim toolbar thực, popover và phone sheet. Đã xem ảnh U5 nav mở rộng 1440px: nút Hypexus nằm trên topbar, tách khỏi thanh camera.
- **U5, T-93:** `t77-after/SUMMARY.md` khớp SHA-256 vé cha công bố: `894b3b665b5fbbb167173a361e81e863dd11670c26da2a29594ad50356c03ddb`. Có 38 PNG hợp lệ; 38/38 SHA-256 khớp `report.json`. Báo cáo ghi 4/4 `t93-hq-th`, 2/2 `t109-regressions`, 2/2 `ai-accounts` đạt trên build cô lập; hai lỗi T-109 đã hết.

Giới hạn cần giữ khi tổng hợp: U5 ghi rõ ma trận rút gọn theo chỉ đạo CEO: 1440/390, vi đầy đủ, en/th chủ yếu kênh chat + meter và có dùng lại ảnh nav/usage lượt trước. U5 chạy lại nav với hai worker SwiftShader bị timeout ca vi; không được diễn đạt thành toàn bộ ma trận nav đã chạy lại thành công ở U5. Ma trận rộng dựa trên kết quả T-92. U5 còn ghi lỗi `#plan-mini` hiển thị chuỗi `Tuần 62%` ở en/th, đã tách U8 và được ghi là không chặn T-93.

Ảnh U5 tự khai baseline `0f5a489`; T-94 không dùng Git để xác nhận mã đó và không chạy lại trình duyệt. Phiên bản thực kiểm của T-94 được xác định bằng manifest và SHA-256 cây nguồn ở trên. Không suy ra rằng ảnh U5 được chụp từ build ID mới của T-94.

## CI và ranh giới công việc

Đã đọc cấu hình `.github/workflows/ci.yml`: ma trận Linux/Windows/macOS với Node 20.x/22.x/24.x, cổng HQ tối thiểu Node 20.9.0 trên ba hệ điều hành và E2E Ubuntu. Không sửa workflow và không kích hoạt CI.

Chưa có kết quả CI từ xa được xác minh: CLI HQ được cấp không nhận `ci status` (exit 2); `node bin/hq.mjs ci status` trong worktree gửi op `ci-status` nhưng HQ đang chạy trả `Lệnh không hỗ trợ: ci-status` (exit 1, `ci-status.log`). Kết quả Node 24 macOS cục bộ không thay thế kết quả ma trận GitHub Actions.

Không gọi Git để thao tác worktree, không push, không khởi động server hoặc restart, không chạy `start.sh`/`npm start`, không truy cập hay sửa dữ liệu chạy. Bộ test dùng các fixture cô lập của dự án. Không sửa `node_modules/`, `.next-hypexus/`, `.next-e2e/` hoặc tệp của vé khác.

Đã đọc inbox trước bàn giao. M-572 từ Lead báo module map lệch ở lượt review T-114 và yêu cầu đối chiếu T-115. Trong phạm vi T-94, đã kiểm bổ sung nguyên lệnh `node scripts/module-map.mjs --check`: exit 0, bản đồ mô-đun cập nhật. Kết quả này áp dụng nội dung T-94 có fingerprint trên; không truy cập hay kết luận thay cho worktree T-115.

## Tệp bằng chứng và cách xác định phiên bản

- `source-before.json`, `source-after.json`: đường dẫn và SHA-256 của 707 tệp; bỏ dữ liệu chạy, phụ thuộc, `.git`, thư mục build, kết quả test, bằng chứng và `next-env.d.ts` do build sinh.
- SHA-256 cây nguồn tính từ từng dòng `path + NUL + sha256 + LF`, theo thứ tự đường dẫn trong manifest; thời gian ghi không tham gia hash.
- `verification.json`: số test, mã thoát, build ID và so sánh nguồn trước/sau.
- `qa-evidence-check.json`: kiểm tệp PNG, SHA-256 U0/U5 và fingerprint hồi quy U4.
- `unit-tests.log`, `eslint.log`, `eslint-final.log`, `build.log`, `ci-status.log`, `module-map.log`: log nguyên bản các lệnh.
- `tsconfig-before.txt`: bản đối chiếu cấu hình trước build.
- `SHA256SUMS`: SHA-256 mọi tệp bằng chứng của T-94, gồm báo cáo này; tệp checksum không tự chứa hash của chính nó.

Có thể kiểm lại bằng `shasum -a 256 -c SHA256SUMS` từ thư mục bằng chứng. Lead nhận báo cáo qua `hq msg send --act inform --to gpt-6-3-astra`; T-94 chỉ bàn giao xác minh, không nghiệm thu tổng hợp hoặc triển khai production.
