# T-164 — Kiểm toàn dự án sau T-161–163

- Bản đã kiểm: **82475ff4dc5d85932a2e5cbb97a51e3c4e2f37b3**, 858/858 blob khớp GitHub API; SHA256 trước/sau 858 tệp không đổi.
- Node 24.22.2: toàn suite **555 đạt, 1 bỏ qua Windows, 0 lỗi**; ESLint, module-map, 19/19 hồi quy và build webpack `.next-verify` đều thoát 0. Giữ nguyên dist.
- Lần đầu Swift không ghi cache Cocoa ngoài sandbox; chuyển cache vào TMP riêng rồi chạy lại đầy đủ thành công, không sửa nguồn.

| Lịch | Phút đợt | Ghế bận / 7 | Chờ / chạy review | Gate / reviewer / vé duy nhất bị trả |
|---|---:|---:|---:|---:|
| Trước | 115 | 3,4783 | 31 / 48 | 0 / 4 / 4 |
| Sau FIFO | 84 | 3,9286 | 18 / 8 | 4 / 0 / 4 |
| Sau ưu tiên peer | 84 | 3,9286 | 8 / 8 | 4 / 0 / 4 |

Hai lần gọi script cho JSON trùng byte, mỗi lần chạy 40 tiến trình fake-agent Codex/Antigravity. Mẫu giữ 20 vé, 4 lỗi, 7 ghế. Bốn shard logic 69–74, QA nhìn 74–84. Khớp docs và quy tắc engine: gate fail cũng tăng rejects; tổng vé duy nhất bị trả là 4/20 = 20%. Đạt chờ review <15 phút; hụt đích 60–70 phút, >5/7 ghế và <15% trả lại. Đây là mô phỏng đồng hồ logic, không đo quota, token, CPU, spawn hay thời gian engine thực.

Hai hồi quy T-161 qua trên engine hiện tại: burst tận dụng ghế rảnh và peer cùng priority có lượt trước việc mới. Các đối chứng priority cao hơn, gate đang nạp, peer bận, direct, work stealing, 429 và gate/review cũng qua. Không tái sửa engine để chạy bản cũ; bằng chứng đỏ trước sửa lấy từ nhật ký T-161.

Đã xem ảnh desktop 1440 và mobile 390 được CEO kiểm ở T-163, sao chép nguyên byte vào phạm vi ticket. CSS hiện tại khớp blob CSS bản T-163. Khoảng cách 16/16/12px, kết quả rỗng 12px, không tràn và focus-visible là số đo kế thừa từ CEO; ảnh mới bị macOS chặn Chromium. Hệ thống duyệt tự động từ chối chạy ngoài sandbox (`approval request failed`). Ảnh là fixture, không phải UI live; các con số trong ảnh chỉ minh họa.

Chưa có run CI cho đúng SHA 82475ff4 (gh run list --commit trả []). CI mới thuộc các bản T-122/T-167 khác snapshot local, đã lưu đối chiếu blob từng tệp và tình trạng job. Không dùng fcc1a055 hoặc run xanh cũ thay thế. Đã báo Lead theo dõi CI đúng phiên bản và đủ 3 OS trước aggregate; không push, restart hay triển khai production.

Chi tiết và hash bằng chứng: `report.json`, `SHA256SUMS`; số đo: `simulation-comparison.json`; trạng thái CI tại thời điểm chốt: `ci-summary.json`; nguồn ảnh và giới hạn: `ui-provenance.json`.
