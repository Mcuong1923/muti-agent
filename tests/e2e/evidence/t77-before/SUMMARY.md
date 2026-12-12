# T-88 (U0) — Bằng chứng hiện trạng trên `http://127.0.0.1:4320` trước khi sửa T-77

- **Thời điểm chụp ban đầu**: `2026-12-12T08:02:42.189Z` (15:02–15:03 giờ địa phương)
- **Thời điểm chụp bổ sung R-105**: `2026-12-12T08:38:17.042Z` (15:38–15:50 giờ địa phương)
- **Thời điểm chụp bổ sung R-121 (`#mac-body .meters` & `hq-teams-*`)**: `2026-12-12T09:06:57.593Z` (16:06–16:10 giờ địa phương)
- **Bundle trang Văn phòng 3D đang phục vụ (chỉ đọc)**: `app/page-8535c2befb5caa45.js`
- **Phạm vi kiểm tra trình duyệt thật (Chromium 141, context ẩn danh riêng, chỉ đọc)**:
  - Văn phòng 3D (`/?lang=vi`, `/?lang=en`, `/?lang=th`) ở `1440x900` và `390x844` — cả popover `#pop-plan` (thẻ Gói) và ngăn kéo `#dr-mac` (`#btn-mac` → `#mac-body .meters`)
  - Trang điều phối `/hq#teams` (Phòng ban IT & Ngân sách token) ở `1440x900` và `390x844`
- **HTTP 429 / Page error**: `0` lỗi `429`, `0` lỗi `pageerror` qua cả 3 đợt chụp.
- **Bảo mật & che thông tin riêng tư**:
  - Đã che mờ cố định bằng CSS (`filter: blur(9px)`) theo phần tử trên cả `.ai-sub` và `.acct-name` (gồm `.acct-name b`) ở mọi ngôn ngữ (`vi`, `en`, `th`), mọi tab (`Claude`, `Codex`, `Antigravity`) và mọi kích thước (`1440`, `390`).
  - Trên `/hq#teams`, đã che mờ cả `#team-budget .budget-kind .row .grow.faint` (tài khoản) lẫn `.team-project small.mono` (đường dẫn thư mục dự án chứa tên người dùng trong `hq-teams-1440.png`).
  - Trong `report.json`: `0` email/tên đăng nhập bị lộ (thay bằng `<redacted-account>`).

## Khắc phục bổ sung theo R-121 & R-105
1. **Bổ sung 6 ảnh `#mac-body .meters` (theo ảnh `2.png` của CEO, `renderMac`) — `2026-12-12T09:06:57.593Z`**:
   - Giữ nguyên 18 ảnh `office-usage-*.png` của `#pop-plan`, đồng thời mở `#btn-mac`, đợi `#mac-at` và `#mac-body .meters` tải xong, chụp riêng `#mac-body .meters` ở `1440x900` và `390x844` cho cả 3 ngôn ngữ (`vi`, `en`, `th`):
     - `office-mac-meters-1440-vi.png` (`sha256: b1f553412696ad7b3658a1d1f6274762df7b9c4254d1cc1c5141c904453f2391`)
     - `office-mac-meters-1440-en.png` (`sha256: 6d5220a237df45ffaf5437a43b1947204000c33fb17105cbd7a8d34b053ab40b`)
     - `office-mac-meters-1440-th.png` (`sha256: 9fee1fec8c02f8e1bf99abf9c7f200a8203843b1a67ff587cc1375ccadcaa840`)
     - `office-mac-meters-390-vi.png` (`sha256: 6a9b66b242b76c72c197ef88418b2bc8d0a9bfcff3382ce56bdf21b4d266bacf`)
     - `office-mac-meters-390-en.png` (`sha256: 3f178833251774b855815c02680ec362a0c710b7e10c3e707de98de0c685c757`)
     - `office-mac-meters-390-th.png` (`sha256: 8982a6ef74df58c605ab2b2dc370971d2c63cb582ebdbcd7a1832a8d88d1fbc2`)
2. **Che đường dẫn chứa tên người dùng trên `/hq#teams`**:
   - Chụp lại `hq-teams-1440.png` (`sha256: b2de55ccf1d364709f2acab8598c9433a0c4903c8a00bd5819ecb81f034ad2b9`) và `hq-teams-390.png` (`sha256: c5a0788493499a12b20772e04e482688bf097b4dd72362fd3b1117b5dbf9336d`), che cả `.team-project small.mono` và `#team-budget .budget-kind .row .grow.faint`.
3. **Các ảnh bổ sung từ R-105 giữ nguyên hiệu lực**:
   - `office-channels-390-th.png` (`sha256: 990662e28584d7a7b163d5d009355ed98f1aee96a2f6c186fa6d6ca96b86864e`): mở từ `.ph-tab[data-tab="chat"]`, `opened: true`, `channelCount: 5`.
   - `hq-budget-390.png` (`358x486 px`, `sha256: 9f525311c73396f4db0027b0a9d99d157bc6aa1a2eb1d246f4ff15676853d29e`): chụp trọn `#team-budget` đủ cả 2 hàng của `Claude Code`.
   - Toàn bộ 18 ảnh `office-usage-*.png` che kín `.ai-sub` và `.acct-name` ở mọi ngôn ngữ.

## Đối chiếu 3 lỗi với ảnh CEO (trên bản build sau restart)

### 1. Logo / Avatar kênh chat (ảnh `1.png`)
- **Phần đã hết**: Danh sách kênh chat (`NHÓM CỦA BẠN` / `YOUR GROUPS` / `กลุ่มของคุณ`) không còn lưới 2x2 chữ cái lỗi kiểu `"B C S N("`. `Cty Hypexus` dùng logo SVG Hypexus; `Văn phòng Claude Code` (`My Office team` / `ทีม My Office`) dùng logo `*` Claude; các dự án dùng 2 chữ cái viết tắt (`KT`, `BP`, `HY`).
- **Phần còn tồn tại**: Avatar của các nhóm dự án (`Kiểm tra Antigravity` -> `KT`, `bot_page` -> `BP`, `Hypexus` -> `HY`) vẫn hiển thị chữ cái viết tắt tên dự án (`avatarMediaCount: 0`), chưa ghép logo CLI của các thành viên trong nhóm.
- **Bằng chứng**: `office-channels-1440-{vi,en,th}.png`, `office-channels-390-{vi,en,th}.png`, `report.json`.

### 2. Usage / Hạn mức gói (ảnh `2.png`)
- **Trong `#mac-body .meters` (`#btn-mac`, nơi xuất phát ảnh `2.png` của CEO — tổng 9 thẻ meter, đo lúc `2026-12-12T09:06:57.593Z`)**:
  - **Claude**:
    - **Thẻ thực có**: `Gói · 5 giờ` (`42%`, đặt lại lúc `18:50`) và `Gói · Tuần` (`46%`, đặt lại `T6 18/12 00:00` / `Fri 12/18 00:00` / `ศ. 18/12 00:00`).
    - **Thẻ thiếu / lỗi**: Đủ 2 thẻ nhưng **lỗi i18n** — nhãn `5 giờ` và `Tuần` giữ nguyên tiếng Việt ở `?lang=en` (`Plan · 5 giờ`, `Plan · Tuần`) và `?lang=th` (`แพลน · 5 giờ`, `แพลน · Tuần`).
  - **Codex**:
    - **Thẻ thực có**: `Codex · Tuần` / `Codex · Week` / `Codex · สัปดาห์` (`6%`, đặt lại `T7 19/12 11:01` / `Sat 12/19 11:01` / `ส. 19/12 11:01`).
    - **Thẻ thiếu**: **Thiếu thẻ `Codex · 5 giờ`** (cửa sổ `session` không có trong snapshot).
  - **Antigravity**:
    - **Thẻ thực có**: `Antigravity · Claude Sonnet 5.5` (`0%`, đặt lại lúc `10:04`) và `Antigravity · Claude Opus 5.5` (`0%`, đặt lại lúc `10:04`).
    - **Vấn đề hiển thị**: Trên UI thực tế ở cả `1440` và `390`, tiêu đề cả 2 thẻ đều bị cắt chữ giống hệt nhau thành `"Antigravity · Claude ..."` (`0%`, đặt lại `10:04`), và không phân biệt trạng thái chưa có/quá hạn dữ liệu so với `0%`.
- **Trong `#pop-plan` (`#btn-plan`)**:
  - Có 3 tab `Claude`, `Codex`, `Antigravity`; giữ nguyên các lỗi tương ứng: i18n `5 giờ` / `Tuần` ở `en` và `th`, Codex thiếu hàng `5 giờ`, Antigravity hiển thị `0%` đặt lại `10:04`.
- **Trang `/hq#teams` (`#team-budget` — Ngân sách token)**:
  - `Antigravity` hiện `"Chưa đọc được hạn mức"` (trong khi Văn phòng 3D hiện `0% đặt lại lúc 10:04`).
  - `Codex` chỉ có `Tuần` (`5%` ban đầu, `6%` lúc chụp lại), thiếu `5 giờ`.
  - Giờ đặt lại (`đặt lại ...`) đang nằm trong thuộc tính `title` (chỉ thấy khi rê chuột), không hiển thị trực tiếp trên thẻ như ở Văn phòng 3D.
- **Bằng chứng**: `office-mac-meters-{1440,390}-{vi,en,th}.png`, `office-usage-{1440,390}-{vi,en,th}-{claude,codex,ag}.png`, `hq-teams-{1440,390}.png`, `hq-budget-{1440,390}.png`, `report.json` (`macMetersSummary`).

### 3. Nút nổi `🎯 Hypexus` đè thanh nav (ảnh `3.png`)
- **Desktop `1440x900` (`vi`, `en`, `th`)**: **Lỗi vẫn còn nguyên**. `#hq-link` (`667..773 x 849..886`, `106x37`) đè trực tiếp lên `.toolbar` (`top: 830..884`), vùng chồng lấn **`106 x 35 px`** ngay giữa cụm nút zoom `- 100% +`.
- **Mobile `390x844` (`vi`, `en`, `th`)**: `#hq-link` đang bị ẩn (`display: none` qua `.is-phone #hq-link` / `@media (max-width: 640px)`), không đè lên `.toolbar` (`top: 722..776`) hay `.ph-tabs` (`top: 786..844`).
- **Bằng chứng**: `office-nav-{1440,390}-{vi,en,th}.png`, `report.json` (`overlaps.hqVsToolbar`).

## Kiểm tra xác minh trên worktree (`Node v24.22.2`)
- `PATH=/opt/homebrew/opt/node@24/bin:$PATH unset TURBOPACK http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && node --test test/*.test.mjs tests/unit/*.test.mjs`: **281/281 đạt** (`0` fail).
- `npx eslint .`: **đạt** (mã thoát `0`).
- `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: **đạt** (mã thoát `0`).
- `report.json` SHA-256: `a3a4b08cf19bbe2503437b7c9235cc1bfa9e9d8bafab9f441d6ada8c0b734142`.
- Toàn bộ 40/40 ảnh PNG hợp lệ (34 ảnh cũ/cập nhật + 6 ảnh `office-mac-meters-*`, tổng 42 tệp trong `tests/e2e/evidence/t77-before/`).
