# Mô phỏng T-111: kết quả sơ bộ

Chạy Node 24: `node --test test/hq-simulate.test.mjs` và `node scripts/hq-simulate.mjs`. Lệnh sau xuất JSON thô: từng vé, từng lượt, thời điểm sẵn sàng/bắt đầu/kết thúc, dữ liệu đầu vào và kết quả `computeMetrics`. Mốc thời gian giả bắt đầu tại 1.000.000 ms; một phút logic bằng 60.000 ms. Không dùng thời gian thực hoặc token.

| Chỉ số | Trước | Sau |
| --- | ---: | ---: |
| Thời gian đợt, phút | 125 | 82 |
| Phút agent tổng | 400 | 330 |
| Ghế bận trung bình / 7 | 3,2 | 4,0244 |
| Phút máy (tổng công việc, có thể song song) | 0 | 44 |
| Review: tổng phút chờ / thực hiện | 96 / 48 | 0 / 8 |
| Review: vé được review / chờ trung bình mỗi vé, phút | 20 / 4,8 | 4 / 0 |
| Cổng: lượt / tổng phút máy | 0 / 0 | 24 / 24 |
| Lỗi được cổng bắt | 0 | 4 |
| Vé bị reviewer trả lại / tổng vé | 4/20 (20%) | 0/20 (0%) |
| Phút agent theo vai trò | dev 312, lead 48, tester 40 | dev 312, reviewer 8, tester 10 |

Sau mô phỏng không đạt 60–70 phút và không vượt 5 ghế; tổng thời gian thực hiện review 8 phút dưới 15, tỷ lệ vé bị trả lại 0% dưới 15%. Nếu hiểu mục tiêu review là thời gian chờ, tổng thời gian chờ cũng là 0. Không suy ra đạt mục tiêu vận hành từ mô phỏng này.

## Giả định và giới hạn

Hai lượt dùng cùng 20 vé, mỗi vé 12–18 phút theo chu kỳ, 10 vé sau phụ thuộc tương ứng 10 vé trước; bốn vé rủi ro cao, bốn vé có lỗi ban đầu và mỗi lỗi sửa mất 3 phút. Có 7 ghế. Trước: 5 dev cố định, lead review từng lượt 2 phút và review lại sau mỗi lần trả về; một tester kiểm thủ công 2 phút/vé sau khi hoàn thành hết vé. Sau: 6 ghế chia pool, review rủi ro cao bởi người khác tác giả và không phải lead, 2 phút; cổng một phút mỗi lần và bắt mọi lỗi được định trước; bốn shard chạy song song 5 phút máy mỗi shard và kiểm nhìn 10 phút-agent. Thời gian máy không cộng vào thời gian agent; các cổng và shard giả định đủ tài nguyên chạy đồng thời. Lỗi cổng được sửa tại chỗ không tính là reviewer trả vé.

Đây là bộ tác nhân giả *trong mô hình*, không gọi fixture `test/fake-agent.mjs`, engine, gate, pool hoặc Playwright thực tế. Bộ lập lịch đặt trước tài nguyên theo thứ tự vé, không mô phỏng chính xác hàng đợi, stealing, quota, CPU hay chi phí khởi động; kết quả chỉ là phép thử giả định chứ không đo hệ thống. Cần nghiệm thu riêng bằng fake-agent thật và engine sau tích hợp. Dữ liệu tổng, tải và lịch đầy đủ tái tạo bằng lệnh trên; các thông số không được hiệu chỉnh để đạt mục tiêu.
