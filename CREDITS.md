# Ghi công

Hypexus được dựng trên mã nguồn và ý tưởng của bốn dự án mã nguồn mở, đều theo giấy phép MIT:

- **My Office** — https://github.com/khanh020905/my-office — Copyright (c) 2026 khanh020905.
  Toàn bộ văn phòng 3D, server theo dõi phiên và giao diện là mã của My Office (xem `LICENSE`).
- **Paperclip** — https://github.com/paperclipai/paperclip — Copyright (c) 2025 Paperclip AI.
  Ý tưởng: công ty agent, sơ đồ tổ chức, ticket, nhận việc nguyên tử, review; tham số gọi `claude -p` / `codex exec`.
  Các biểu tượng Claude, Codex và Antigravity lấy từ `ui/public/brands/` của Paperclip. Xem `server/hq/ui/LICENSE-Paperclip.txt`.
- **Cezar** — https://github.com/open-mercato/cezar — Copyright (c) 2026 Patryk Lewczuk.
  Ý tưởng: mỗi việc một git worktree; giao thức headless stream-json của Antigravity CLI (`agy`).
- **Munder Difflin** — https://github.com/HarnessMD/munder-difflin — Copyright (c) 2026 Chaitanya Giri.
  Ý tưởng: hộp thư giữa agent, giới hạn lượt qua lại, bộ nhớ chung, chỉ một tiến trình commit.
  Không dùng hình ảnh/tài sản đồ họa của Munder Difflin (chúng có giấy phép riêng, `LICENSE-ASSETS`).

Mã điều phối trong `server/hq/`, `bin/hq.mjs` và `test/` được viết cho Hypexus.
