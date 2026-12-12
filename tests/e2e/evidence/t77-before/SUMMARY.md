# T-88 (U0) — Bằng chứng hiện trạng trên `http://127.0.0.1:4320` trước khi sửa T-77

- **Thời điểm chụp ban đầu**: `2026-12-12T08:02:42.189Z` (15:02–15:03 giờ địa phương)
- **Thời điểm chụp bổ sung (xử lý phản hồi review R-105)**: `2026-12-12T08:38:17.042Z` (15:38–15:50 giờ địa phương)
- **Bundle trang Văn phòng 3D đang phục vụ (chỉ đọc)**: `app/page-8535c2befb5caa45.js`
- **Phạm vi kiểm tra trình duyệt thật (Chromium 141, context ẩn danh riêng, chỉ đọc)**:
  - Văn phòng 3D (`/?lang=vi`, `/?lang=en`, `/?lang=th`) ở `1440x900` và `390x844`
  - Trang điều phối `/hq#teams` (Phòng ban IT & Ngân sách token) ở `1440x900` và `390x844`
- **HTTP 429 / Page error**: `0` lỗi `429`, `0` lỗi `pageerror` (cả đợt chụp đầu và đợt chụp bổ sung).
- **Bảo mật & che thông tin riêng tư**:
  - Đã che mờ cố định bằng CSS (`filter: blur(9px)`) theo phần tử trên cả `.ai-sub` và `.acct-name` (kể cả `.acct-name b`) ở mọi ngôn ngữ (`vi`, `en`, `th`), mọi tab (`Claude`, `Codex`, `Antigravity`) và mọi kích thước (`1440`, `390`), cũng như dòng tài khoản `#team-budget .budget-kind .row .grow.faint` trên `/hq#teams`.
  - Đã rà soát toàn bộ 18 ảnh `office-usage-*.png`, các ảnh `hq-*.png` và `report.json`: `0` email/tên đăng nhập bị lộ (thay bằng `<redacted-account>` trong `report.json`).

## Khắc phục bổ sung theo R-105
1. **Che kín `.ai-sub` và `.acct-name` ở mọi ngôn ngữ**: Chụp lại toàn bộ 18 ảnh `office-usage-{1440,390}-{vi,en,th}-{claude,codex,ag}.png` với quy tắc CSS theo phần tử, xác nhận `office-usage-1440-th-codex.png` (`sha256: e4a232ef5f8b27bf7186f3bc27705e1aae0d68930fc2586815d946fb225ba020`) và `office-usage-390-th-codex.png` (`sha256: 3f4f67ee0993cda4e7ef251affac5e852dc48f18601bcdfb36fc786be65dfb23`) không còn lộ tên đăng nhập.
2. **Mở đúng danh sách kênh chat ở `390 th`**: Chụp lại `office-channels-390-th.png` (`sha256: 990662e28584d7a7b163d5d009355ed98f1aee96a2f6c186fa6d6ca96b86864e`) bằng cách chọn `.ph-tab[data-tab="chat"]`, đợi `#zchat.is-list .zc-chats .zc-chat-row .zc-av` hiển thị; cập nhật `report.json` (`office-390-th.chatInfo`: `opened: true`, `isList: true`, `hasList: true`, `channelCount: 5`).
3. **Chụp trọn `#team-budget` ở `390`**: Cuộn `#team-budget` vào giữa khung nhìn và chụp phần tử trọn vẹn `hq-budget-390.png` (`358x486 px`, `sha256: 9f525311c73396d4db0027b0a9d99d157bc6aa1a2eb1d246f4ff15676853d29e`), hiển thị đầy đủ cả hai thanh `5 giờ` và `Tuần` của `Claude Code` ở đáy.

## Đối chiếu 3 lỗi với ảnh CEO (trên bản build sau restart)

### 1. Logo / Avatar kênh chat (ảnh `1.png`)
- **Phần đã hết**: Danh sách kênh chat (`NHÓM CỦA BẠN` / `YOUR GROUPS` / `กลุ่มของคุณ`) không còn lưới 2x2 chữ cái lỗi kiểu `"B C S N("`. `Cty Hypexus` dùng logo SVG Hypexus; `Văn phòng Claude Code` (`My Office team` / `ทีม My Office`) dùng logo `*` Claude; các dự án dùng 2 chữ cái viết tắt (`KT`, `BP`, `HY`).
- **Phần còn tồn tại**: Avatar của các nhóm dự án (`Kiểm tra Antigravity` -> `KT`, `bot_page` -> `BP`, `Hypexus` -> `HY`) vẫn hiển thị chữ cái viết tắt tên dự án (`avatarMediaCount: 0`), chưa ghép logo CLI của các thành viên trong nhóm.
- **Bằng chứng**: `office-channels-1440-{vi,en,th}.png`, `office-channels-390-{vi,en,th}.png`, `report.json`.

### 2. Usage / Hạn mức gói (ảnh `2.png`)
- **Văn phòng 3D (`#btn-plan` / `#pop-plan`)**:
  - **Phần đã có**: Đã có 3 tab `Claude`, `Codex`, `Antigravity` trong popover `Hạn mức gói`.
  - **Phần còn lỗi / thiếu**:
    1. **Lỗi i18n ở `en` và `th`**: Nhãn `Tuần 45%` và `5 giờ 34%` (tới `37–39%` lúc chụp bổ sung) của Claude vẫn giữ tiếng Việt khi đổi sang `?lang=en` và `?lang=th` (ví dụ `en`: `"5 giờ 39% resets at 18:50"`, `th`: `"5 giờ 39% รีเซ็ต เวลา 18:49"`).
    2. **Codex**: Chỉ hiện `Tuần 5%` (đợt bổ sung: `Tuần 6%`, `đặt lại T7 19/12 11:01`), thiếu hàng `5 giờ`.
    3. **Antigravity**: Hiện `1 tài khoản · model đang chọn: Claude Sonnet 5.5` và `Claude Sonnet 5.5 0%`, `Claude Opus 5.5 0%` (`đặt lại lúc 10:04`). Cần rà theo tiêu chí hiển thị model/tài khoản đang dùng và trạng thái thiếu dữ liệu.
- **Trang `/hq#teams` (`#team-budget` — Ngân sách token)**:
  - `Antigravity` hiện `"Chưa đọc được hạn mức"` (trong khi Văn phòng 3D hiện `0% đặt lại lúc 10:04`).
  - `Codex` chỉ có `Tuần 5%` (đợt bổ sung: `Tuần 6%`), thiếu `5 giờ`.
  - Giờ đặt lại (`đặt lại ...`) đang nằm trong thuộc tính `title` (chỉ thấy khi rê chuột), không hiển thị trực tiếp trên thẻ như ở Văn phòng 3D.
- **Bằng chứng**: `office-usage-{1440,390}-{vi,en,th}-{claude,codex,ag}.png`, `hq-teams-{1440,390}.png`, `hq-budget-{1440,390}.png`.

### 3. Nút nổi `🎯 Hypexus` đè thanh nav (ảnh `3.png`)
- **Desktop `1440x900` (`vi`, `en`, `th`)**: **Lỗi vẫn còn nguyên**. `#hq-link` (`667..773 x 849..886`, `106x37`) đè trực tiếp lên `.toolbar` (`top: 830..884`), vùng chồng lấn **`106 x 35 px`** ngay giữa cụm nút zoom `- 100% +`.
- **Mobile `390x844` (`vi`, `en`, `th`)**: `#hq-link` đang bị ẩn (`display: none` qua `.is-phone #hq-link` / `@media (max-width: 640px)`), không đè lên `.toolbar` (`top: 722..776`) hay `.ph-tabs` (`top: 786..844`).
- **Bằng chứng**: `office-nav-{1440,390}-{vi,en,th}.png`, `report.json` (`overlaps.hqVsToolbar`).

## Kiểm tra xác minh trên worktree (`Node v24.22.2`)
- `PATH=/opt/homebrew/opt/node@24/bin:$PATH unset TURBOPACK http_proxy https_proxy HTTP_PROXY HTTPS_PROXY && node --test test/*.test.mjs tests/unit/*.test.mjs`: **281/281 đạt** (`0` fail).
- `npx eslint .`: **đạt** (mã thoát `0`).
- `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: **đạt** (mã thoát `0`).
- `report.json` SHA-256: `c03b7d1dc72449f7d4414093b9a5b9dc1dc72e20bf13e9c22b135e783539ba47`.
- Toàn bộ 34/34 ảnh PNG hợp lệ (đã kiểm chữ ký PNG + kích thước).
