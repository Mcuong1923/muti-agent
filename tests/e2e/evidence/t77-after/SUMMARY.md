# T-93 (U5) — Báo cáo QA trình duyệt sau gộp T-77 & T-109

- **Phiên bản worktree đã kiểm tra**: commit `0f5a489` (`Merge branch 'hq/integration' into hq/t-93`, đã gồm U1–U4 và T-109).
- **Build cô lập**: `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` (Node `v24.22.2`), server chạy từ fixture cô lập ở cổng riêng, không đụng `data/` và không khởi động lại server chính.
- **Ma trận kiểm tra rút gọn**: `1440x900` và `390x844`; `vi` đầy đủ (nav, kênh chat, luồng tin nhắn, Gói 2D/3D, meter, `/hq#teams`); `en`/`th` kênh chat + meter (+ bằng chứng nav/usage từ lượt trước trên cùng baseline U1–U4).
- **HTTP 429 / Page error**: `0` lỗi `429`, `0` lỗi `pageerror`, `0` ảnh `/hq-logos/*` lỗi 404.

## 1. Kiểm chứng 2 lỗi T-109 đã hết sau gộp
1. **Logo CLI `/hq-logos/{claude,codex,agy}.svg` trong kênh chat & luồng tin nhắn**:
   - Đã chạy `tests/e2e/t109-regressions.spec.ts` (2/2 đạt) và `tests/e2e/t93-hq-th.spec.ts` (4/4 đạt).
   - Toàn bộ ảnh `<img src="/hq-logos/*.svg">` ở danh sách nhóm chat (`office-channels-{1440,390}-{vi,en,th}.png`) và luồng tin nhắn kênh `Hypexus` (`office-chat-feed-{1440,390}-vi.png`) đều tải HTTP 200 với `naturalWidth > 0`.
   - Agent không thuộc 3 CLI (`Neon (High)`, `kind: "custom"`) và tài khoản người dùng hiển thị avatar fallback chữ cái đầu Unicode (`NH`, `BẠ`, `YO`, `คณ`) không có ảnh vỡ.
2. **Chế độ 2D 390px: `#pop-plan` nổi trên `#ph-home`**:
   - Trên `/?view=2d&lang=vi&layout=cozy` tại `390x844`, `#pop-plan` mở từ `#btn-plan` nằm phía trên `#ph-home` (`elementFromPoint` tại `.ph-close` và tab `codex` đều trúng `#pop-plan`), chuyển đủ 3 tab `Claude`, `Codex`, `Antigravity` và bấm đóng quay về `#ph-home` bình thường.
   - Bằng chứng: `office-pop-plan-2d-390-vi.png`, `office-usage-390-vi-{claude,codex,ag}.png`.

## 2. Đối chiếu trước/sau theo các hạng mục T-77 (U0 → U5)
- **U1 (Logo CLI chat & avatar ghép nhóm)**: Đạt. Khắc phục hoàn toàn lỗi chữ cái 2x2 cũ ở U0 (`office-channels-*`) và lỗi 404 `/hq-logos/*` ở R-143.
- **U2 (Meter Văn phòng 3D & tab Gói)**: Đạt phần lớn.
  - `#mac-body .meters` và `#pop-plan` hiển thị đúng tài khoản đang dùng (`Claude QA`, `codex-qa`, `ag-qa`), phân biệt rõ `Chưa có dữ liệu` / `No data yet` / `ยังไม่มีข้อมูล`, dữ liệu hết hạn và `0%` thật (`office-mac-meters-{1440,390}-{vi,en,th}.png`, `office-usage-*-*.png`).
  - **Ghi nhận không chặn vé (đã tách U8)**: `#plan-mini` trên topbar (`src/office/ui/mac-drawer.js:358`) vẫn giữ chuỗi `'Tuần 62%'` ở `?lang=en` và `?lang=th`.
- **U3 (Thẻ quota `/hq#teams` `#team-budget`)**: Đạt. Hiển thị đủ 3 CLI (`Codex`, `Antigravity`, `Claude Code`), giờ đặt lại trực tiếp trên thẻ và trạng thái thiếu dữ liệu (`hq-teams-{1440,390}.png`, `hq-budget-{1440,390}.png`).
- **U4 (Nút `#hq-link` và nav)**:
  - Trên ảnh chụp thực tế (`office-nav-1440-{vi,en,th}.png`, `office-nav-390-{vi,en}.png`, `office-nav-expanded-{1440,390}-vi.png`), `#hq-link` nằm gọn trên topbar, hết đè cụm nút zoom ở `1440` và vẫn bấm được ở `390`.
  - Lưu ý khi chạy lại `tests/e2e/hq-nav.spec.ts` song song 2 worker trên SwiftShader: ca `vi` bị chậm/quá hạn lúc 3.8 phút; chạy đơn lẻ các bộ nhanh (`ai-accounts.spec.ts`, `t109-regressions.spec.ts`, `t93-hq-th.spec.ts`) đều đạt 100%.

## 3. Lệnh kiểm tra đã chạy trên worktree `t-93`
- `OFFICE_DIST_DIR=.next-verify WRITE_T77_EVIDENCE=1 E2E_OUT=test-results/t93-run npx playwright test tests/e2e/t93-hq-th.spec.ts --workers=1`: **4/4 đạt**.
- `OFFICE_DIST_DIR=.next-verify E2E_OUT=test-results/t93-smoke npx playwright test tests/e2e/t109-regressions.spec.ts tests/e2e/ai-accounts.spec.ts`: **4/4 đạt** (`t109-regressions` 2/2, `ai-accounts` 2/2).
- `PATH=/opt/homebrew/opt/node@24/bin:$PATH node --test test/*.test.mjs tests/unit/*.test.mjs`: **378/380 đạt**, 1 bỏ qua, **1 lỗi ngoài phạm vi T-93** ở `test/hq-accounts-usage.test.mjs:28:1` (`Codex RPC đọc đồng thời hai CODEX_HOME...` từ nhánh gộp T-119 vì fixture dùng mốc `Date.UTC(2026, 11, 12) + 3600_000` đã qua giờ hiện tại).
- `PATH=/opt/homebrew/opt/node@24/bin:$PATH npx eslint .`: **đạt** (mã thoát `0`).
- `unset TURBOPACK ... && OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: **đạt** (mã thoát `0`).
- Tổng cộng 38 ảnh PNG hợp lệ + `report.json` + `SUMMARY.md` trong `tests/e2e/evidence/t77-after/`.
