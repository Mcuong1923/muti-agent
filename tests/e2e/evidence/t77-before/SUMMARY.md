# T-88 (U0) — Bằng chứng hiện trạng trên `http://127.0.0.1:4320` trước khi sửa T-77

- **Thời điểm chụp**: `2026-12-12T08:02:42.189Z` (15:02–15:03 giờ địa phương)
- **Bundle trang Văn phòng 3D đang phục vụ**: `app/page-8535c2befb5caa45.js`
- **Phạm vi kiểm tra trình duyệt thật (Chromium 141, profile tạm riêng, chỉ đọc)**:
  - Văn phòng 3D (`/?lang=vi`, `/?lang=en`, `/?lang=th`) ở `1440x900` và `390x844`
  - Trang điều phối `/hq#teams` (Phòng ban IT & Ngân sách token) ở `1440x900` và `390x844`
- **HTTP 429 / Page error**: `0` lỗi `429`, `0` lỗi `pageerror`
- **Bảo mật**: Tên tài khoản cá nhân trên UI được làm mờ trong ảnh và thay bằng `<redacted-account>` trong `report.json`.

## Đối chiếu 3 lỗi với ảnh CEO (trên bản build sau restart)

### 1. Logo / Avatar kênh chat (ảnh `1.png`)
- **Phần đã hết**: Danh sách kênh chat (`NHÓM CỦA BẠN`) không còn lưới 2x2 chữ cái lỗi kiểu `"B C S N("`. `Cty Hypexus` dùng logo SVG Hypexus; `Văn phòng Claude Code` dùng logo `*` Claude; các dự án dùng 2 chữ cái viết tắt (`KT`, `BP`, `HY`).
- **Phần còn tồn tại**: Avatar của các nhóm dự án (`Kiểm tra Antigravity` -> `KT`, `bot_page` -> `BP`, `Hypexus` -> `HY`) vẫn hiển thị chữ cái viết tắt tên dự án (`avatarMediaCount: 0`), chưa ghép logo CLI của các thành viên trong nhóm.
- **Bằng chứng**: `office-channels-1440-{vi,en,th}.png`, `office-channels-390-{vi,en,th}.png`, `report.json`.

### 2. Usage / Hạn mức gói (ảnh `2.png`)
- **Văn phòng 3D (`#btn-plan` / `#pop-plan`)**:
  - **Phần đã có**: Đã có 3 tab `Claude`, `Codex`, `Antigravity` trong popover `Hạn mức gói`.
  - **Phần còn lỗi / thiếu**:
    1. **Lỗi i18n ở `en` và `th`**: Nhãn `Tuần 45%` và `5 giờ 34%` của Claude vẫn giữ tiếng Việt khi đổi sang `?lang=en` và `?lang=th` (ví dụ `en`: `"5 giờ 34% resets at 18:50"`, `th`: `"5 giờ 34% รีเซ็ต เวลา 18:50"`).
    2. **Codex**: Chỉ hiện `Tuần 5%` (`đặt lại T7 19/12 11:01`), thiếu hàng `5 giờ`.
    3. **Antigravity**: Hiện `1 tài khoản · model đang chọn: Claude Sonnet 5.5` và `Claude Sonnet 5.5 0%`, `Claude Opus 5.5 0%` (`đặt lại lúc 10:04`). Cần rà theo tiêu chí hiển thị model/tài khoản đang dùng và trạng thái thiếu dữ liệu.
- **Trang `/hq#teams` (`#team-budget` — Ngân sách token)**:
  - `Antigravity` hiện `"Chưa đọc được hạn mức"` (trong khi Văn phòng 3D có dữ liệu `0% đặt lại lúc 10:04`).
  - `Codex` chỉ có `Tuần 5%`, thiếu `5 giờ`.
  - Giờ đặt lại (`đặt lại ...`) đang nằm trong thuộc tính `title` (chỉ thấy khi rê chuột), không hiển thị trực tiếp trên thẻ như ở Văn phòng 3D.
- **Bằng chứng**: `office-usage-{1440,390}-{vi,en,th}-{claude,codex,ag}.png`, `hq-teams-{1440,390}.png`, `hq-budget-{1440,390}.png`.

### 3. Nút nổi `🎯 Hypexus` đè thanh nav (ảnh `3.png`)
- **Desktop `1440x900` (`vi`, `en`, `th`)**: **Lỗi vẫn còn nguyên**. `#hq-link` (`667..773 x 849..886`, `106x37`) đè trực tiếp lên `.toolbar` (`top: 830..884`), vùng chồng lấn **`106 x 35 px`** ngay giữa cụm nút zoom `- 100% +`.
- **Mobile `390x844` (`vi`, `en`, `th`)**: `#hq-link` đang bị ẩn (`display: none` qua `.is-phone #hq-link` / `@media (max-width: 640px)`), không đè lên `.toolbar` (`top: 722..776`) hay `.ph-tabs` (`top: 786..844`).
- **Bằng chứng**: `office-nav-{1440,390}-{vi,en,th}.png`, `report.json` (`overlaps.hqVsToolbar`).
