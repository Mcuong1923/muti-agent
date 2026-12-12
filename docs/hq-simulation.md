# Mô phỏng T-111

Chạy Node 24: `node --test test/hq-simulate.test.mjs` và `node scripts/hq-simulate.mjs`. Lệnh sau xuất JSON thô gồm tải, kết quả fixture từng vé, các lượt agent, sự kiện máy và kết quả `computeMetrics`. Mốc giả 1.000.000 ms, một phút logic bằng 60.000 ms.

| Chỉ số | Trước | Sau |
| --- | ---: | ---: |
| Thời gian đợt, phút | 115 | 84 |
| Phút agent tổng | 400 | 330 |
| Ghế bận trung bình / 7 | 3,4783 | 3,9286 |
| Phút máy, tổng công việc có thể song song | 0 | 44 |
| Review: tổng phút chờ / thực hiện | 31 / 48 | 18 / 8 |
| Review: vé được review / chờ trung bình mỗi vé, phút | 20 / 1,55 | 4 / 4,5 |
| Cổng: lượt / tổng phút máy | 0 / 0 | 24 / 24 |
| Lỗi được cổng bắt và phải sửa | 0 | 4 |
| Vé bị reviewer trả lại / tổng vé | 4/20 (20%) | 0/20 (0%) |
| Phút agent theo vai trò | dev 312, lead 48, tester 40 | dev 312, reviewer 8, tester 10 |

Sau mô phỏng không đạt mục tiêu 60–70 phút và trên 5 ghế. Thời gian thực hiện review 8 phút dưới 15, tỷ lệ reviewer trả lại 0% dưới 15%; tổng thời gian chờ review là 18 phút, vượt 15 nếu mục tiêu áp dụng cho tổng thời gian chờ. Bốn lỗi bị cổng bắt vẫn cần sửa, không tính là reviewer trả vé. Không suy ra đạt mục tiêu vận hành từ mô phỏng này.

## Fixture và giả định

Mỗi lượt chạy thực `test/fake-agent.mjs` qua `writeFakeAgent` cho từng vé, xen kẽ Codex và Antigravity trong thư mục cô lập bên dưới `.next-verify`. Một endpoint HTTP cục bộ riêng chỉ nhận `hq done` đúng token và nội dung của vé. Từng tiến trình phải thoát 0, phát frame hoàn tất, ghi đúng tệp và gửi đúng `hq done`; thiếu hoặc sai thì lệnh thất bại. Thư mục fixture tạm được dọn sau mỗi lượt, không xóa `.next-verify`. Không dùng hoặc thay đổi server đang chạy. Kết quả fixture là điều kiện bắt buộc cho lịch, nhưng fixture không điều khiển lịch và không thực hiện gate, sửa lỗi, review hoặc QA thật.

Hai lượt dùng cùng 20 vé, mỗi vé 12–18 phút theo chu kỳ, 10 vé sau phụ thuộc tương ứng 10 vé trước; bốn vé rủi ro cao, bốn vé có lỗi ban đầu và mỗi lỗi sửa mất 3 phút. Có 7 ghế. Trước: 5 dev cố định, lead review từng lượt 2 phút và review lại sau mỗi lần trả về; một tester kiểm thủ công 2 phút/vé sau khi hoàn thành hết vé. Sau: 6 ghế chia pool, review rủi ro cao bởi người khác tác giả và không phải lead, 2 phút; cổng một phút mỗi lần và bắt mọi lỗi được định trước; bốn shard chạy song song 5 phút máy mỗi shard và kiểm nhìn 10 phút-agent. Thời gian máy không cộng vào thời gian agent; các cổng và shard giả định đủ tài nguyên chạy đồng thời.

Bộ lập lịch xử lý các sự kiện hoàn tất theo thời gian, giao việc đã sẵn sàng cho ghế phù hợp đang rảnh; khi nhiều việc sẵn sàng, ưu tiên thời điểm sẵn sàng rồi thứ tự vé. Không đặt trước ghế cho công việc tương lai. Lịch không mô phỏng quota, CPU, chi phí khởi động hay chính xác engine, gate, pool hoặc Playwright thực tế; fixture chạy tuần tự theo thời gian thực nên thời gian thực chạy script không phải thời gian đợt. Mô phỏng chỉ thử các giả định, không chứng minh tích hợp; kiểm thử engine toàn luồng thuộc T-112. Các thông số không được hiệu chỉnh để đạt mục tiêu.
