# T-190 · Phụ lục xác minh sau README T-189

Ngày 13/12/2026 (UTC+7), lượt R-376, worktree `<repo>` của T-190. Node **24.22.2** qua `PATH=/opt/homebrew/opt/node@24/bin:$PATH`. Chỉ bổ sung phụ lục này; không sửa nguồn sản phẩm.

**Phiên bản đối chiếu:** README khớp nguyên byte evidence T-189/R-374, SHA-256 `0b56ac9f83fea4ed445ab589b4a239061fb0f2cc3462da02631e05784fa82584`. Đối chiếu manifest T-156: 16/18 file giữ nguyên; README đổi theo tài liệu cuối, `server/hq/api.mjs` có tham số `watchdog` và truyền vào engine như khác biệt đã ghi ở T-156. Không coi SHA toàn cây QA T-155 là SHA toàn cây T-190.

## Phần kế thừa

- T-155: Chromium cuối `65191d6f-a890-40bb-bc6a-a3b761b1e696`, 6 đạt, 0 lỗi, 0 bỏ qua. Báo cáo và 8 ảnh đã được T-156 đối chiếu 9/9; không chạy lại hay tạo ảnh.
- T-156/R-367, được commander cho kế thừa tại R-371: unit 671 đạt, 0 lỗi, 1 bỏ qua Windows native; ESLint, module-map, typecheck và build webpack `.next-verify` đều exit 0. BUILD_ID `sCawGQtUiOxLUQM-2GWiy`. Xem [báo cáo T-156](bao-cao.md).
- T-181 sửa Office đã gộp lúc 22:47:02, trước lượt build T-156 lúc 23:09. T-179 và T-183 sửa server/test; T-189 chỉ sửa README. Lead xác nhận tại **M-1028**: dù không đổi bundle app/src, `tests/e2e/drive.spec.ts` import API, `tsconfig.json` có `**/*.ts` và `allowJs`, nên mã server mới là đầu vào kiểm kiểu Next; phải chạy typecheck/build mới. Kết quả được ghi ở phần xác minh mới, không đồng nhất với build kế thừa. Thay đổi engine đang làm ở T-188 thuộc vé khác, không được phụ lục này chứng nhận.

## Phần xác minh mới

- Đọc hai mục Drive vi/en: bảng chiều tệp, lịch, hướng dẫn và xử lý lỗi đều nêu hai luồng `hoi/phan-hoi-<slug>.md` và `hoi/R-<uuid>.md` tạo vé CTO ở **Cần bạn**. Slug gồm nhóm `[a-z0-9]+` nối bằng một dấu `-`, khớp regex `feedbackFile` trong `drive.mjs`.
- `assignCto` chặn riêng `kind === 'hoi'`; `ke-hoach/` và `tra-loi/` không có bước mở chặn này. Nhập review đối chiếu đúng dự án/ticket và chỉ tạo vé một lần trước khi lưu biên nhận, chuyển vào `hoi/da-giao/`.
- Đối chiếu `server/hq/ui/app.js`, `ui.js`, `workspace.js` với `engine.mjs`: `blocked` là **Cần bạn**; **Chạy lại** đưa về `todo` (**Chờ làm**); **Duyệt** gọi hoàn tất vé; **Hủy** đặt `cancelled`. README hướng dẫn mở vé, kiểm tra nội dung và chỉ cho chạy khi tin cậy, đúng hành vi hiện tại.
- Trích chính xác hai khối `diff` trong README, gọi `reviewDiff` và assert kết quả bằng chuỗi đầu vào: **2/2 đạt**, giữ nguyên byte. Chỉ xử lý chuỗi dữ liệu, không thực thi nội dung ví dụ, không gọi cầu nối hay Drive thật.
- Theo M-1028, chạy mới `npm run typecheck -- --incremental false` trên Node 24: **exit 0**. Chạy đúng một lần `env -u TURBOPACK OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: **exit 0**, Next.js 16.4.6 webpack, biên dịch và TypeScript đạt, dựng **10/10** trang; BUILD_ID mới **`RcsYGa-ZnpkKLwvPr6PAH`**. Chỉ bỏ `TURBOPACK` trong môi trường tiến trình build; giữ nguyên thư mục `.next-verify`. `tsconfig.json` giữ nguyên nội dung cấu hình đã đọc trước build.
- **Đồng bộ cuối** được cả vi/en mô tả là trạng thái cục bộ; xác nhận Drive web là bước riêng. Không kiểm Mirror/filesystem hay Drive web trong vé này.
- Đọc `.github/workflows/ci.yml`: ma trận Ubuntu/Windows/macOS × Node 20/22/24; HQ minimum Node 20.9 riêng; có lint, typecheck, test, native smoke, module-map và build webpack cách ly `.next-verify`. Đây là đối chiếu cấu hình, không phải kết quả chạy đủ ba OS.
- `hq ci status` exit 0: `queued`, ticket **T-189**, nhánh `hq/integration`, cập nhật `2026-12-12T17:05:53.561Z`; SHA rỗng, runId null, URL rỗng, error rỗng. **Chưa có URL hoặc bằng chứng CI xanh cho bản này.** Không chờ vòng lặp, push hay kích hoạt CI.

## Cổng nghiệm thu T-190

Theo yêu cầu vé, để cổng tự động chạy đúng một lượt sau khi nộp `hq done --evidence`:

- `node --test test/*.test.mjs tests/unit/*.test.mjs`
- `npx eslint .`
- `node scripts/module-map.mjs --check`

Tại thời điểm ghi phụ lục, kết quả cổng T-190 **chưa có**; chỉ các kết quả kế thừa nêu trên đã đạt. Không báo ba lệnh này đã chạy mới trong R-376; trạng thái chính thức nằm trong nhật ký cổng T-190. Không lặp suite/build cùng mã. Không dùng Git, restart, triển khai production hoặc ghi/xóa dữ liệu và các thư mục bị cấm.
