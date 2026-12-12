# T-163 — khoảng cách thẻ hiệu suất

- CSS đặt khoảng cách trên nút 16px, trên kết quả không rỗng 16px và trên ghi chú 12px; không sửa `.accounts-card`.
- Fixture `fixture.html` tái tạo cấu trúc thẻ và dùng stylesheet thật. `check.mjs` dự kiến đo 1440×900 và 390×844, cả kết quả có nội dung và rỗng, tràn ngang và focus bàn phím; lưu ảnh tương ứng.
- Chưa có kết quả đo hoặc ảnh: Chromium headless bị sandbox macOS từ chối `bootstrap_check_in` (Permission denied). Yêu cầu chạy ngoài sandbox bị hệ thống từ chối (`approval request failed`). Không khẳng định hiển thị hay khả năng tiếp cận đã được xác minh.
- `node --test test/hq-ui.test.mjs test/hq-metrics.test.mjs`: đạt 13/13.
- `node --test test/*.test.mjs tests/unit/*.test.mjs`: đạt 542, bỏ qua 1, lỗi 0; xem `unit.log`.
- `npx eslint .`: đạt sau khi chạy lại tuần tự, xem `eslint.log`. Lần đầu chạy cùng test bị ENOENT khi test xóa thư mục tạm.
- `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: đạt; xem `build.log`.
- Node 24.22.2; dùng TMPDIR riêng, GIT_CEILING_DIRECTORIES và NO_PROXY/no_proxy theo ticket; không chạy server HQ.

Cần chạy `node qa/t-103-spacing/check.mjs` trong môi trường có thể khởi chạy Chromium, xem hai ảnh và bổ sung kết quả vào báo cáo trước khi nghiệm thu.

## Kết quả đo (CEO chạy ngoài sandbox, Node 24, Chromium headless)

| Khổ | Ô → nút | Nút → kết quả | Kết quả → ghi chú | Kết quả rỗng → ghi chú | Rộng tài liệu |
|---|---|---|---|---|---|
| 1440×900 | 16px | 16px | 12px | 12px | 1440 (không tràn) |
| 390×844 | 16px | 16px | 12px | 12px | 390 (không tràn) |

Focus bàn phím trên nút: `:focus-visible` đạt. Ảnh: `metrics-1440.png`, `metrics-390.png`.
