# T-77 · Nghiệm thu giao diện Hypexus

Ngày 12/12/2026, lượt R-240. Lead duyệt ba hạng mục trên bản tích hợp cục bộ. HQ ghi nhận **7/7 vé T-88 đến T-94 đã hoàn tất và đã gộp**, không có vé bị hủy hoặc còn vướng. Hai vé bổ sung T-109 và T-133 đã được commander duyệt. Lượt này chỉ bổ sung bằng chứng nghiệm thu.

## Đối chiếu ảnh

[T-88](../t77-before/SUMMARY.md) có 40 ảnh trên server 4320 sau khi CEO khởi động lại. [T-93](../t77-after/SUMMARY.md) có 38 ảnh trên build cô lập, phiên bản QA ghi nhận là `0f5a489`. Tài khoản, phần trăm và giờ trong ảnh sau là dữ liệu mẫu. Không dùng các con số đó để báo hạn mức hiện tại. Đã đọc được cả 78 PNG và kiểm SHA-256 của 38/38 ảnh sau với [danh sách của QA](../t77-after/report.json).

| Hạng mục | Trước | Sau và quyết định |
| --- | --- | --- |
| T-89 · Chat | [Nhóm dự án còn chữ KT, BP, HY](../t77-before/office-channels-390-vi.png) | [Ghép logo thành viên](../t77-after/office-channels-390-vi.png), [logo ba CLI và Neon (High) → NH](../t77-after/office-chat-feed-390-vi.png). T-109 đã sửa đường dẫn ảnh. QA xác nhận ảnh tải được. |
| T-90 · Văn phòng 3D | [Thiếu Codex 5 giờ, hai dòng Antigravity quá hạn vẫn hiện 0%](../t77-before/office-mac-meters-390-vi.png) | [Meter 390](../t77-after/office-mac-meters-390-vi.png) và [tab Codex](../t77-after/office-usage-1440-vi-codex.png) chọn tài khoản đang dùng. Thiếu kỳ 5 giờ hoặc hết hạn hiện “Chưa có dữ liệu”. Giá trị 0% hợp lệ và giờ đặt lại được giữ. |
| T-91 · /hq | [Chưa có kỳ 5 giờ, giờ đặt lại chỉ hiện khi rê chuột](../t77-before/hq-budget-390.png) | [Thẻ 390](../t77-after/hq-budget-390.png) và [1440](../t77-after/hq-budget-1440.png) có ba CLI, Codex đủ hai kỳ, Antigravity theo model và giờ đặt lại ngay trên thẻ khi có dữ liệu. |
| T-92 · Điều hướng | [Nút che 106 × 35 px của thanh camera](../t77-before/office-nav-1440-vi.png) và bị ẩn trên điện thoại | [1440 mở rộng](../t77-after/office-nav-expanded-1440-vi.png) và [390 mở rộng](../t77-after/office-nav-expanded-390-vi.png) có nút trên thanh trên cùng, thu gọn thành HQ ở 390. |

### Phạm vi kiểm tra trình duyệt

- T-92, R-137 và duyệt R-141, [Playwright nav](../../hq-nav.spec.ts) đạt 3/3 ngôn ngữ vi/en/th ở 1440, 1024, 768, 390 và thêm 1680 px. Đã kiểm rê chuột thật, chờ nhãn mở, đo vùng giao và thử bấm. Ở 390 đã kiểm các bảng Tổng quan và Hoạt động. Lượt chạy lại của T-93 với hai worker bị quá giờ ca vi. Kết luận về ma trận rộng dựa trên T-92.
- T-93 theo phạm vi commander chốt 19:22, vi đầy đủ ở 1440/390, en/th chụp kênh chat và meter ở cả hai cỡ. Đạt 4/4 `t93-hq-th`, 2/2 `t109-regressions`, 2/2 `ai-accounts`. Đã kiểm lại logo và [tab Gói trên 2D 390](../t77-after/office-pop-plan-2d-390-vi.png). Báo cáo ảnh không ghi nhận HTTP 429.
- T-133 đã sửa chữ “Tuần” trên `#plan-mini` còn thấy trong lượt QA trước. Đã kiểm lại bằng 5 ca bản địa hóa thuộc bộ 17 ca bên dưới. R-240 không chụp lại trình duyệt.

| Ảnh sau | Tiếng Việt | Tiếng Anh | Tiếng Thái |
| --- | --- | --- | --- |
| Chat 1440 | [vi](../t77-after/office-channels-1440-vi.png) | [en](../t77-after/office-channels-1440-en.png) | [th](../t77-after/office-channels-1440-th.png) |
| Chat 390 | [vi](../t77-after/office-channels-390-vi.png) | [en](../t77-after/office-channels-390-en.png) | [th](../t77-after/office-channels-390-th.png) |
| Meter 1440 | [vi](../t77-after/office-mac-meters-1440-vi.png) | [en](../t77-after/office-mac-meters-1440-en.png) | [th](../t77-after/office-mac-meters-1440-th.png) |
| Meter 390 | [vi](../t77-after/office-mac-meters-390-vi.png) | [en](../t77-after/office-mac-meters-390-en.png) | [th](../t77-after/office-mac-meters-390-th.png) |

## Xác minh bản tích hợp

[T-94](../t77-verify/SUMMARY.md) đạt 476 ca và bỏ qua 1 ca Windows. Đã kiểm 12/12 checksum của T-94. So với [manifest T-94](../t77-verify/source-after.json), worktree hiện tại có 11 tệp thay đổi và thêm một tệp test. Cả 32 tệp mã, tài nguyên và kiểm thử UI trong [SHA256SUMS](SHA256SUMS) vẫn khớp T-94. Lead đã chạy lại trên Node v24.22.2, macOS arm64, dùng thư mục tạm riêng trong worktree cho TMPDIR, TMP, TEMP và GIT_CEILING_DIRECTORIES, bỏ TURBOPACK.

| Lệnh | Kết quả R-240 |
| --- | --- |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | 480 ca, 479 đạt, 0 lỗi. Một ca dọn tiến trình chỉ dành cho Windows được bỏ qua. Ca Codex RPC từng lỗi mốc thời gian ở T-93 đã đạt. |
| `npx eslint .` | Mã thoát 0, không có chẩn đoán |
| `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | Mã thoát 0, 10/10 trang, giữ build `yyUyt3knu1EUBahJSz_dX`. Cấu hình tsconfig.json giữ nguyên. |
| `node scripts/module-map.mjs --check` | Đạt |
| `node --test tests/unit/{chat-logo,usage-meters,hq-budget,mac-drawer-i18n}.test.mjs` | 17/17 đạt, đã tính trong bộ toàn dự án |
| `shasum -a 256 -c tests/e2e/evidence/t77-lead/SHA256SUMS` | 118/118 khớp khi chạy từ gốc worktree |

[Kết quả và danh sách tệp khác T-94](verification.json) ghi phiên bản theo 708 tệp nguồn trong các thư mục và tệp gốc của manifest T-94, loại trừ tests/e2e/evidence. SHA-256 tính trên các dòng đường dẫn + NUL + SHA-256 tệp + LF theo thứ tự mặc định của JavaScript. Giá trị là `480b60234cfa437916c9a602534e710710bc1d8d9c91465578b7a3d55b07221b`. SHA-256 của SHA256SUMS là `6efe3c3681a07d6f6d6c4ffa7bddb3ae99d69a418d930646ef60311cfeb042f3`.

Chưa có liên kết CI xác minh đúng phiên bản này. Lead không push, không triển khai và không khởi động lại server 4320. Commander quyết định thời điểm triển khai.
