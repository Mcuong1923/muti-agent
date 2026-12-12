# Quy tắc xử lý agent bị treo (v1, CEO 2026-12-12)

Mục tiêu: không để một agent kẹt làm chậm cả đợt. Phát hiện sớm, dừng gọn, bàn giao đầy đủ, người sau làm tiếp chứ không làm lại.

## 1. Dấu hiệu treo
| Mã | Dấu hiệu | Ngưỡng mặc định |
|---|---|---|
| S1 | Im lặng: không có sự kiện mới từ CLI | 10 phút. Nếu tiến trình con của lượt vẫn dùng CPU >5% (đang build/test) thì nới lên 20 phút |
| S2 | Quá giờ: tổng thời gian lượt vượt time box của vai trò | Lead lập kế hoạch 15', dev/frontend/devops 30', tester 25', review 10'. Vé có `--eta` thì lấy eta × 1,5 |
| S3 | Vòng lặp | Cùng một lệnh đã chuẩn hóa chạy ≥4 lần; hoặc cùng một lỗi ≥3 lần; hoặc ≥3 lần "chạy lại" mà không có file trong scope thay đổi |
| S4 | Lỗi hạ tầng | 429/hết hạn mức; CLI thoát lỗi; output rỗng; sandbox từ chối quyền ≥2 lần |
| S5 | Đốt token không ra sản phẩm | Quá 2 triệu token (tính cả cache) mà không có diff trong scope và không có checkpoint mới |

Lưu ý: giới hạn hiện tại `runTimeoutMin` 45' chỉ là giới hạn IM LẶNG (đặt lại mỗi khi có output), nên không bắt được S2/S3. Ví dụ T-93: chạy 98 phút trong vòng lặp.

## 2. Thang xử lý
**B0. Phòng ngừa (luôn áp dụng)**
- Agent `hq checkpoint` sau mỗi mốc, tối đa 10 phút một lần: đã đạt gì, đang làm gì, tiếp theo là gì.
- Lệnh dài (build, E2E, CI) chạy bằng `hq verify` ở nền do server quản lý. Agent không ngồi chờ.
- Vé có time box (`--eta`) và lệnh nghiệm thu (`--accept`).
- QA dùng spec trong repo, không dùng script tạm. Ma trận mặc định rút gọn.

**B1. Cảnh báo** (70% time box, hoặc im lặng 6 phút)
- UI đánh dấu "chậm" và ghi note. Không can thiệp.

**B2. Dừng và đóng gói** (khi chạm S1–S5)
- Server dừng cả cây tiến trình của lượt.
- Server TỰ SINH file bàn giao `data/hq/handover/<T-id>/<R-id>.md` từ log, db và worktree, không tốn token agent. Nội dung:
  1. Mục tiêu và tiêu chí của vé.
  2. Lý do dừng (S1–S5) kèm số liệu.
  3. Đã đạt: checkpoint, mốc đã qua, các lệnh đã chạy kèm kết quả.
  4. Đang dở: lệnh cuối, lỗi cuối.
  5. Phát hiện: lỗi tìm được, quyết định đã chốt.
  6. Thay đổi trong worktree: `git diff --stat` + patch trong scope, file chưa commit.
  7. Các cách đã thử mà thất bại (KHÔNG lặp lại).
  8. Việc tiếp theo đề xuất.
- Giữ nguyên worktree và nhánh để người sau làm tiếp.

**B3. Tiếp sức** (chọn người nhận)
| Nguyên nhân | Xử lý |
|---|---|
| S4 hạn mức | Giao ngay cho agent cùng skill, ưu tiên khác CLI |
| S3 vòng lặp / S5 | Giao agent khác (ưu tiên khác model), phiên mới, prompt mở đầu bằng file bàn giao; cấm lặp lại cách đã thất bại |
| S1/S2 do vé quá to | Lead tách vé: phần đã đạt được ghi nhận, phần còn lại thành vé mới nhỏ hơn |
| S4 sandbox/quyền | `hq block` lên commander |
| Lỗi phát hiện trong lúc QA | Tạo vé sửa song song ngay, không chờ QA xong |

**B4. Leo thang**
- Một vé bị B2 lần 2: Lead tách vé hoặc đổi cách làm.
- Lần 3: báo CEO kèm chẩn đoán để CEO quyết (giảm phạm vi, hủy, hoặc đổi người).

## 3. Đo và cải tiến
- Ghi số lần B1/B2, lý do, số phút mất, số phút cứu được vào bảng hiệu suất.
- Time box theo vai trò chỉnh được trong Cài đặt. Hằng tuần CEO xem lại ngưỡng theo số liệu.
