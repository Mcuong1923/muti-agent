# Mô phỏng T-111 và T-162

Chạy `node scripts/hq-simulate.mjs` bằng Node 24 để xuất tải, kết quả fake-agent, lịch sự kiện và số liệu `computeMetrics`. Chạy `node --test test/hq-simulate.test.mjs` để kiểm tra các bất biến và thứ tự giao vé. Mốc giả là 1.000.000 ms, mỗi phút logic bằng 60.000 ms.

| Chỉ số | Trước | Sau, FIFO T-111 | Sau, lịch T-162 |
| --- | ---: | ---: | ---: |
| Thời gian đợt, phút | 115 | 84 | 84 |
| Phút agent | 400 | 330 | 330 |
| Ghế bận trung bình / 7 | 3,4783 | 3,9286 | 3,9286 |
| Phút máy, tổng công việc có thể chạy song song | 0 | 44 | 44 |
| Review, tổng phút chờ / thực hiện | 31 / 48 | 18 / 8 | 8 / 8 |
| Vé có review / phút chờ trung bình mỗi vé có review | 20 / 1,55 | 4 / 4,5 | 4 / 2 |
| Cổng, số lượt / tổng phút máy | 0 / 0 | 24 / 24 | 24 / 24 |
| Vé bị cổng trả lại | 0/20 | 4/20 | 4/20 |
| Vé bị reviewer trả lại | 4/20 | 0/20 | 0/20 |
| Vé duy nhất bị trả lại, theo `computeMetrics` | 4/20 (20%) | 4/20 (20%) | 4/20 (20%) |
| Phút agent theo vai trò | dev 312, lead 48, tester 40 | dev 312, reviewer 8, tester 10 | dev 312, reviewer 8, tester 10 |

Cả gate fail và reviewer reject đều tăng `ticket.rejects`, khớp quy tắc engine. Trong JSON, `rejectedBy.gate` và `rejectedBy.reviewer` đếm số vé theo từng nguồn. `rejectedBy.uniqueTickets` lấy trực tiếp từ `computeMetrics().rejectedTickets`, đếm mỗi vé có `rejects > 0` một lần. Tỷ lệ trả lại dùng mẫu số 20 vé. Cột FIFO giữ nguyên lịch tham chiếu T-111 và áp dụng cách đếm đã sửa.

Lịch T-162 giảm tổng chờ review từ 18 xuống 8 phút. Tổng chờ và tổng thực hiện review đều dưới 15 phút khi xét từng chỉ số. Ba chỉ tiêu còn hụt gồm 60–70 phút cho cả đợt (84 phút), trên 5/7 ghế bận trung bình (3,93/7) và dưới 15% vé bị trả lại (20%). Reviewer trả 0 vé trong chính sách sau vì cổng đã trả cả 4 vé lỗi để sửa.

## Fixture và giả định

Hai lượt fixture gọi tiến trình `test/fake-agent.mjs` qua `writeFakeAgent` cho đủ 20 vé mỗi lượt, xen kẽ Codex và Antigravity. Mỗi tiến trình phải thoát 0, phát frame hoàn tất, ghi đúng tệp và gửi đúng `hq done` đến endpoint loopback dùng token riêng. Thư mục riêng của fixture nằm dưới `os.tmpdir()` và được dọn sau lượt chạy. Hai lịch sau dùng chung kết quả của lượt fixture thứ hai. Gate, sửa lỗi, review, shard và QA trong báo cáo sử dụng đồng hồ logic. Kiểm thử tích hợp engine bằng fake-agent qua các bước thực nằm ở T-112.

Cả ba lịch dùng 20 vé, mỗi vé mất 12–18 phút theo chu kỳ. Mười vé sau phụ thuộc tương ứng vào mười vé đầu. Bốn vé rủi ro cao, bốn vé có lỗi ban đầu và mỗi lỗi tốn 3 phút sửa trên ghế tác giả. Có 7 ghế.

- Lịch trước dùng 5 dev cố định. Lead review 2 phút mỗi lượt, kể cả khi vé đã sửa. Sau khi hoàn tất toàn bộ vé, tester kiểm thủ công 2 phút mỗi vé.
- Hai lịch sau dùng pool 6 ghế. Cổng mất 1 phút mỗi lượt, bao gồm cả lần chạy lại sau khi sửa. Vé rủi ro cao đã qua cổng được peer khác tác giả review trong 2 phút. Sau khi hoàn tất toàn bộ vé ở phút 69, bốn shard chạy song song trên bản cuối tới phút 74, rồi tester kiểm nhìn 10 phút. Gate và shard giả định đủ tài nguyên máy chạy đồng thời.

Lịch trước và lịch FIFO giao việc theo thời điểm sẵn sàng rồi thứ tự đầu vào. Lịch T-162 xét priority giảm dần trước. Trong cùng priority, peer đang chờ được xét trước, tiếp theo là vé mới mở phụ thuộc. Lead xếp các vé mở phụ thuộc theo ETA nhánh dài nhất, bằng tổng thời lượng công việc đã biết của vé và các vé trên nhánh đó. Các vé còn lại dùng thứ tự FIFO. Mỗi bước chỉ xét việc đã sẵn sàng và ghế phù hợp đang rảnh. ETA sử dụng đồ thị phụ thuộc và thời lượng công việc ban đầu. Lỗi chỉ được phát hiện khi gate hoặc reviewer hoàn tất.

Đồng hồ logic bỏ qua quota, CPU, chi phí khởi động và thời gian thực chạy fake-agent. Các chỉ số mô phỏng đo kết quả dưới bộ giả định này.
