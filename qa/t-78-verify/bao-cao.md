# T-156 · Xác minh toàn dự án sau QA Drive

Ngày 12/12/2026, lượt R-371 kế thừa R-367. **Các kiểm tra cục bộ của snapshot T-156 đạt.** Chromium T-155 đạt 6/6; unit toàn dự án đạt 671, lỗi 0, bỏ qua 1. CI vẫn chờ, chưa có bằng chứng GitHub Actions xanh. Đây là báo cáo xác minh snapshot trong worktree T-156, không phải nghiệm thu Drive cloud hay toàn bộ checkout máy chủ mới hơn.

Theo chỉ đạo commander lúc 23:54:01: kế thừa build.log đã biên dịch thành công, chỉ chạy phần thiếu. Lượt này hoàn tất đối chiếu SHA và báo cáo; không chạy lại full suite, build hoặc Chromium. Node đã kiểm lại: **24.22.2**, từ `/opt/homebrew/opt/node@24/bin`.

## Lệnh và bằng chứng

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| `hq verify test --background` → `node --test test/*.test.mjs tests/unit/*.test.mjs` | R-367: exit 0; 672 tổng, 671 đạt, 0 lỗi, 1 bỏ qua, 0 hủy, 0 todo; 23,094 giây | [test-ke-thua-R-367.log](test-ke-thua-R-367.log); nhật ký HQ T-156 xác nhận test đạt lúc 23:08:32 |
| `hq verify status` | Đã dùng ở R-367 theo bàn giao. R-371 trả chưa có lượt nền vì trạng thái gắn với lượt, không phủ định kết quả R-367 | [verify-status-R-371.log](verify-status-R-371.log) |
| `npx eslint .` | R-367: exit 0 | [eslint.log](eslint.log) |
| `node scripts/module-map.mjs --check` | R-367: exit 0, module map cập nhật | [module-map.log](module-map.log) |
| `npm run typecheck -- --incremental false` | R-367: exit 0, TypeScript không sinh tệp incremental | [typecheck.log](typecheck.log) |
| `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | R-367: exit 0; Next.js 16.4.6 webpack, biên dịch và TypeScript đạt, dựng 10/10 trang | [build.log](build.log) |
| `hq ci status` | CLI exit 0; `queued`, ticket T-183, nhánh `hq/integration`; SHA rỗng, runId null, URL rỗng, không có kết quả xanh | [ci-status.log](ci-status.log) |

Ca bỏ qua của unit là kiểm thử Windows native dọn tiến trình cháu giả sau khi CLI thoát và khi commander dừng, trên môi trường macOS. QA T-155 trước đó ghi 606 đạt, 0 lỗi, 1 bỏ qua; R-367 có thêm các bài toàn dự án nên số đạt tăng thành 671. Hai con số thuộc hai lần kiểm tra khác nhau.

Build đầu của R-367 lỗi do biến môi trường kế thừa `TURBOPACK=auto` xung đột `--webpack`, lưu tại [build-inherited-env.log](build-inherited-env.log). Lần đạt bỏ biến này riêng khỏi môi trường tiến trình build; không đổi script hay cấu hình nguồn. Lead đã nhận M-997 và M-1000. `BUILD_ID` đọc từ `.next-verify/BUILD_ID` ở cả R-367 và R-371: **`sCawGQtUiOxLUQM-2GWiy`**. Giữ nguyên `.next-verify`; bằng chứng này không bị thay bằng thư mục build theo SHA của HQ.

## QA Chromium T-155

T-155, T-157 và T-158 đều `done`; các writer T-147..153, T-157, T-158 và T-160 đã được gộp theo thông tin vé cha T-78. T-185 sửa selector ca 4/5 đã được commander duyệt, sau đó T-155 chạy shard cuối.

- Job cuối: `65191d6f-a890-40bb-bc6a-a3b761b1e696`, shard `1/1`, spec `tests/e2e/drive.spec.ts`, trạng thái **passed**.
- Cây nguồn QA: `6b157a00eae308894e3c668a7974c5feab8e34f3f7c3b4953b6cd4fd92af2605`.
- Log job ghi **6 passed (22.5s)**; T-155 xác nhận 0 lỗi, 0 bỏ qua. Build QA cuối có ID `LRSLwRhYchMQck5fR0fZP` theo kết quả HQ T-155; đây là build cách ly khác với build bắt buộc `.next-verify` của T-156.
- SHA báo cáo QA `1ddb3e6c1e2ff436578ba35379c19da67252f31e8e646ec87b8c3b747aca3e79` và **8/8 ảnh** đều khớp tài liệu T-155. Tổng 9/9 artifact khớp; không tạo lại ảnh.

Bằng chứng đã lọc đường dẫn: [summary](chromium-t155-summary.json), [số ca](chromium-t155-counts.log), [SHA báo cáo và ảnh](sha256-qa-t155.json). Báo cáo gốc: [T-155](../t-78-drive-e2e/bao-cao.md). Ảnh thuộc job ghi ảnh `b58c359c-b61f-48ad-8503-c6ad0075caaa`; kết quả cuối thuộc job `65191d6f…`, không trộn hai job này.

## Đối chiếu SHA-256 toàn phạm vi T-78

Đã lấy hợp của file nguồn được ghi trong evidence các vé con T-78 và bổ sung config E2E: **18 file**, không bỏ file trùng giữa các writer. SHA đầy đủ từng file nằm trong [SHA256SUMS](SHA256SUMS), cùng SHA kỳ vọng/thực tế và trạng thái so khớp tại [sha256-doi-chieu.json](sha256-doi-chieu.json).

| Vé / phiên bản cuối | File đã đối chiếu | Kết quả và nguồn mốc |
| --- | --- | --- |
| T-147 R-334 | `server/hq/drive-filter.mjs`, `test/hq-drive-filter.test.mjs` | 2/2 khớp SHA trong log R-334; commander duyệt d4238a8. Evidence R-321 trong trường kết quả vé là phiên bản cũ, đã được R-334 thay thế. |
| T-148 → T-158 R-278 | `server/hq/ui/app.js`, `server/hq/ui/lookups.js` | 2/2 khớp SHA R-278; SHA T-148 cũ khác đúng chuỗi sửa sau đó. |
| T-149 → T-158 → T-160 R-285 | `README.md` | Khớp SHA T-160/R-285 `30c38e5e…`; các SHA T-149 và T-158 trước khi thêm lịch không còn là bản cuối. |
| T-150 R-269 | `scripts/check-drive.mjs`, `test/hq-drive-check.test.mjs` | 2/2 khớp SHA R-269; script khớp evidence vé. |
| T-151 → T-185 → T-155 | `tests/e2e/drive.spec.ts`, `tests/e2e/drive.config.ts` | Spec khớp SHA báo cáo QA cuối `af01ac78…`; SHA spec T-151 cũ khác do T-185 sửa selector. Config khớp SHA R-311 `6f803aac…`. |
| T-152 R-254 | `server/hq/drive-path.mjs`, `test/hq-drive-path.test.mjs` | 2/2 khớp SHA R-254 và evidence vé. |
| T-153 R-347 | `server/hq/drive.mjs`, `server/hq/api.mjs`, `server/hq/prompt.mjs`, `test/hq-drive.test.mjs`, `test/hq-drive-review.test.mjs` | Review test khớp evidence T-153. Drive, prompt và hai test khớp checkout máy chủ; API khác ở hai dòng truyền watchdog, xem giới hạn bên dưới. Vé không cung cấp SHA riêng của bốn file còn lại; manifest này ghi rõ SHA snapshot, không giả định vé có đủ năm SHA độc lập. |
| T-157 R-268/R-272 | `server/hq/drive-projects.mjs`, `test/hq-drive-projects.test.mjs` | 2/2 khớp SHA trong log review R-268 và R-272. Evidence vé là SHA log kiểm thử, không phải SHA module. |

Đối chiếu đọc với checkout máy chủ lúc lập báo cáo: **16/18 file giống byte**. Hai file còn lại:

1. `README.md`: checkout máy chủ thêm một mục hướng dẫn tài khoản CLI song ngữ trước mục “Luồng một lệnh”; không sửa các mục Drive. SHA checkout `0e1f7bcb…`, SHA snapshot `30c38e5e…`.
2. `server/hq/api.mjs`: checkout máy chủ thêm tham số `watchdog = {}` cho `createHq` và truyền `watchdog` vào `createEngine`; không đổi handler Drive. SHA checkout `8e209a36…`, SHA snapshot `937e3a94…`.

Đây là khác biệt giữa hai snapshot, không phải khẳng định toàn cây nguồn hiện tại khớp cây QA T-155. Đã báo Lead ngay qua M-1019. T-179 đã được commander xác nhận gộp; các kết quả full suite/build trong báo cáo vẫn thuộc worktree T-156 của R-367, không chứng nhận lại toàn bộ checkout máy chủ sau mọi lần gộp ngoài Drive. Không đồng nhất hash toàn cây QA với manifest 18 file hoặc hash báo cáo T-156.

## Phạm vi hoàn tất

R-371 chỉ bổ sung báo cáo, manifest SHA và log đã lọc vào `qa/t-78-verify/`; không sửa nguồn sản phẩm, không dùng Git, push, restart hay Drive thật. Không ghi/xóa `data/`, `node_modules/`, `.next-hypexus/`, `.next-e2e/`, không xóa `.next-verify`. Đã đọc hộp thư mới trước khi nộp; không có tin mới. Nghiệm thu Mirror/cloud và CI xanh vẫn thuộc bước điều phối/CEO riêng.
