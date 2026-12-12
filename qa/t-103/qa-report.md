# Báo cáo QA T-114 — Kiểm bằng mắt metrics, công tắc CI và báo cáo shard

- **Ticket:** T-114 (thuộc đợt cha T-103)
- **Người thực hiện:** Gemini 4 Hydrogen (High) (`gemini-4-hydrogen-high`, QA Tester)
- **Môi trường:** macOS, Node `v24.22.2`, Playwright `1.56.1` (Chromium headless), fixture cô lập `createHq` trong `/tmp` (không tác động server 4320 và không dùng `data/` thật).
- **Trạng thái sửa mã:** Không sửa mã nguồn; chỉ ghi bằng chứng trong `qa/t-103/`.

## 1. Đối chiếu bàn giao & Tệp bảo vệ T-102

- `server/hq/ui/t104-evidence.md`: khớp SHA-256 `10b8a128437a686de193c1bef3ec4c4947a917e1b0c3ea2f8f29d1e60afcc88e`.
- `server/hq/metrics.mjs`, `server/hq/ui/metrics-ui.js`, `test/hq-metrics.test.mjs`, `test/hq-ui.test.mjs`: khớp SHA-256 theo `t104-evidence.md`.
- `server/hq/api.mjs` (`0534886...`) và `server/hq/ui/app.js` (`12b1287...`): đã cập nhật sau tích hợp T-104.
- `test/hq-gate-flow.test.mjs` (T-107): khớp SHA-256 `6a37e8b56e22f38f8fb3b92a100550102573e9b9350f4d1d4c798463ae1d1b4e`.
- `docs/hq-simulation.md` (T-111): khớp SHA-256 `deb79dff1988a75d92055e2572eee9dd7f2842a3bd46b09ef769193c2051fae4`.
- Các báo cáo trong `.next-verify/` của worktree cũ (`T-105`, `T-108`, `T-110`) không nằm trong git worktree mới tách; đã chạy kiểm tra lại trực tiếp trên bản tích hợp.
- Hai tệp bảo vệ T-102 giữ nguyên:
  - `server/hq/git.mjs`: `f0dd6de80c900992b69cb3df75afbcc3e60c159d13c63bd205e07bc0d6254c59`
  - `test/hq-windows-paths.test.mjs`: `cdc5c396746da3067b9a67b1b2a2f4c9af519f046b20ffbb7783f856cc81c7f0`

## 2. Kết quả kiểm thử tự động, Lint và Build

1. **Nghiệm thu ticket (`node --test test/hq-metrics.test.mjs test/hq-shards.test.mjs`):**
   - Kết quả: **33/33 đạt**, 0 lỗi, 0 bỏ qua, exit `0`.
2. **UI & i18n (`node --test test/hq-ui.test.mjs test/hq-i18n.test.mjs`):**
   - Kết quả: **10/10 đạt**, 0 lỗi, exit `0`.
3. **Toàn bộ test đơn vị (`node --test test/*.test.mjs tests/unit/*.test.mjs`):**
   - Lượt mặc định (trong môi trường có `HTTP_PROXY=http://127.0.0.1:53956`): **473/477 đạt**, 1 bỏ qua (Windows), **3 lỗi** tại `tests/unit/loop-hook.test.mjs` do proxy sandbox trả `Direct IP access is not allowed` cho `curl 127.0.0.1`.
   - Kiểm chứng lại `NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost node --test tests/unit/loop-hook.test.mjs`: **6/6 đạt**, 0 lỗi, exit `0`.
4. **Lint (`npx eslint .`):**
   - Kết quả: **đạt**, exit `0`.
5. **Module map (`node scripts/module-map.mjs --check`):**
   - Kết quả: cảnh báo `docs/ARCHITECTURE.md module map is out of date: run node scripts/module-map.mjs` (ngoài phạm vi `qa/t-103/` của T-114; lưu ý `T-125` đang mở có phạm vi `docs/ARCHITECTURE.md`, chuyển Lead/T-115 xử lý).
6. **Build văn phòng 3D (`OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`):**
   - Kết quả: **đạt**, biên dịch webpack thành công, exit `0` (giữ nguyên `.next-verify` theo quy định).

## 3. Kiểm báo cáo shard tự động

1. **Kiểm `createShardQueue` (`server/hq/shards.mjs`) trên fixture cô lập 2 shard (`1/2`, `2/2`):**
   - Cả 2 shard trả trạng thái `passed`, chung `distDir` theo `srcHash` (`97c364ddc481e7de79198dc11dc96d20ea707d9859e89f686df5cd5db8ffee70`), tách riêng `outputDir`, `summary.json`, `run.log` và cổng `E2E_PORT`.
   - Chuỗi `onReport` tiếng Việt đúng định dạng: `T-114 E2E tests/e2e/sample.spec.ts shard 1/2: ĐẠT. Báo cáo: .../summary.json; log: .../run.log` (và `shard 2/2`).
2. **Chạy thật Playwright shard trên bản build `.next-verify` (`tests/e2e/t109-regressions.spec.ts`):**
   - `--shard=1/2` (`workers: 4`, `E2E_OUT` ở `/tmp`): **2/2 passed** (`33.5s`), JSON report ghi đúng `shard: { current: 1, total: 2 }`.
   - `--shard=2/2`: **0 tests** (đúng hành vi phân shard theo file spec của Playwright), JSON report ghi đúng `shard: { current: 2, total: 2 }`, exit `0`.

## 4. Kiểm bằng mắt UI (`/hq`) — Desktop (1440×900) & Mobile (390×844) tiếng Việt

Kiểm tra trên fixture cô lập với 2 dự án (`Hypexus`, `Văn phòng 3D`), ticket cha `T-103` cùng các ticket con (`T-104`, `T-105`, `T-114`), ticket ngoài `T-201` và 6 lượt chạy nhiều vai trò (`lead`, `frontend`, `devops`, `review`, `tester`, `dev`):

- **Thẻ Hiệu suất đội (`#runs`):**
  - Hiển thị đủ 6 chỉ số tiếng Việt đúng định dạng (`vi-VN`, dấu phẩy thập phân): *Ghế bận trung bình*, *Hệ số song song*, *Chờ review trung bình*, *Tỉ lệ trả lại*, *Thời gian cổng trung bình*, *Thời gian theo vai trò*.
  - Bộ lọc **Dự án**, **Ticket cha** (`T-103 · Quy trình v2...`), **Từ giờ**, **Đến giờ** hoạt động chính xác; số liệu render trên DOM khớp 100% với `computeMetrics`:
    - Tất cả: `Ghế bận trung bình: 2,29 · Hệ số song song: 2,29 · Chờ review trung bình: 10 phút (5 ticket) · Tỉ lệ trả lại: 40% (2/5 ticket) · Thời gian cổng trung bình: 3 phút (4 lần)`.
    - Lọc `Hypexus` + `T-103` + khoảng 45 phút đầu: `Ghế bận trung bình: 1,73 · Hệ số song song: 1,73 · Chờ review trung bình: 7,5 phút (4 ticket) · Tỉ lệ trả lại: 25% (1/4 ticket) · Thời gian cổng trung bình: 3 phút (4 lần)`.
  - Responsive mobile `390×844`: `docScrollWidth === 390`, `mainScrollWidth === 390`, `cardScrollWidth === 356` — không tràn ngang, các ô chọn xếp 1 cột dọc rõ ràng.
- **Công tắc `ciAutoPush` (`#settings` → `#s-ci` "Tự đẩy CI"):**
  - Hiển thị đầy đủ 3 lựa chọn tiếng Việt: `Tự động theo origin GitHub` (`auto`), `Bật` (`on`), `Tắt` (`off`).
  - Thao tác lưu lần lượt `on` → `off` → `auto` đều phản hồi `200`, cập nhật đúng `settings.ciAutoPush` (`true` → `false` → xóa khóa về tự động) và giữ trạng thái sau khi render lại tab.
  - Responsive mobile `390×844`: `docScrollWidth === 390`, `s-ci` rộng `324px`, nhãn và select rõ ràng.

### Ghi nhận thẩm mỹ phát hiện khi nhìn ảnh (không lỗi chức năng)
1. **Khoảng cách `0px` quanh nút `Xem hiệu suất` (`#metrics-load`):**
   - *Hiện trạng:* Trong thẻ `Hiệu suất đội`, nút `#metrics-load` nằm dính sát (`0px`) dưới ô `#metrics-from`/`#metrics-to` và dính sát trên dòng kết quả `Ghế bận trung bình` ở cả desktop và mobile; dòng ghi chú `<p class="faint">` cuối thẻ cũng sát ngay dưới kết quả (`02-metrics-desktop-filtered.png`, `04-metrics-mobile.png`).
   - *Bước tái hiện:* Mở `/hq#runs` trên viewport `1440×900` hoặc `390×844` → quan sát từ ô `Từ giờ`/`Đến giờ` đến `#metrics-load` (`bottom=506`, `top=506`) và `#metrics-result` (`top=541` trên mobile).
   - *Mức độ:* Nhỏ (thẩm mỹ), không che chữ, không ảnh hưởng thao tác hay số liệu.
2. **Lệch mép phải giữa 2 card trong `#settings` desktop (`03-settings-ci-desktop.png`):**
   - *Hiện trạng:* Thẻ `.accounts-card` rộng hơn `.card.settings` phía dưới trên viewport `1440×900` (vùng `accounts-card` thuộc ticket khác đang sửa `ai-accounts`, ngoài phạm vi `metrics`/`ciAutoPush`).

## 5. Đường dẫn ảnh và SHA-256 bằng chứng

| Tệp | Mô tả | SHA-256 |
|---|---|---|
| `qa/t-103/01-metrics-desktop-all.png` | Desktop 1440×900: Thẻ Hiệu suất đội (tất cả) | `6998bb0fba90349d99e91c95ffceaf18fd85ecdd09941897a0d9ca02f46f2ca7` |
| `qa/t-103/02-metrics-desktop-filtered.png` | Desktop 1440×900: Lọc theo Dự án, Ticket cha T-103 và giờ | `550a382499f9bed9a30e3aa3efcbf617e842c4224bc32561f822cae978518c81` |
| `qa/t-103/03-settings-ci-desktop.png` | Desktop 1440×900: Công tắc Tự đẩy CI (`#s-ci`) | `50ee40a1463753c95bde487d77554e73de60ffde4e272cc64d42c9aedab153c1` |
| `qa/t-103/04-metrics-mobile.png` | Mobile 390×844: Thẻ Hiệu suất đội đã lọc | `7dfbd5351d395e7fee3af14d4f246e013f7d41f45c8ab2d3b1e811a5097c2bae` |
| `qa/t-103/05-settings-ci-mobile.png` | Mobile 390×844: Công tắc Tự đẩy CI (`#s-ci`) | `b95568743b00cae1771e41451e5399eee61aa5946cec5d34c06d38f721d944c2` |
