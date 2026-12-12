# Mô phỏng T-111, T-162 và T-170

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

## T-170 · Tự kiểm trước bàn giao và QA theo phạm vi UI

Chạy bằng Node 24 với một thư mục tạm riêng trong worktree. Tệp JSON là stdout của fixture T-169.

```sh
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
export TMPDIR="$PWD/.tmp-verify-t-170"
mkdir -p "$TMPDIR"
node scripts/hq-preflight-fixture.mjs > "$TMPDIR/preflight.json"
node scripts/hq-simulate.mjs --preflight "$TMPDIR/preflight.json"
```

Đầu vào phải có đủ 20 hàng theo thứ tự T-1 đến T-20. Mỗi hàng có `id`, `checks` là `[0]` hoặc `[1, 0]` đúng theo bốn lỗi đã gieo, `gatePassed: true` xác nhận cổng đã qua sau khi tự kiểm thành công, và `peer` là boolean khớp với mức rủi ro. CLI thoát với mã 1 nếu log thiếu, sai thứ tự, có cổng chưa qua hoặc kết quả lệch tải gốc. Fixture T-169 và bộ xếp lịch trao đổi qua JSON. Kiểm thử T-170 tự tạo mẫu độc lập theo hợp đồng này.

JSON xuất `lockedUi` và `unlockedUi`. Mỗi lịch có các lượt `preflight-check` và `fix` trong `events`, các cổng và shard trong `machine`, cùng `metrics` từ `computeMetrics`. Shard mang `stage: "ui"` cho bản khóa UI hoặc `stage: "final"` cho bản cuối. Mỗi lệnh tự kiểm chiếm ghế tác giả 1 phút. Lệnh lỗi giữ ghế đó 3 phút để sửa rồi chạy lại lệnh. Cổng 1 phút chỉ bắt đầu sau khi lệnh thoát 0. Sau cổng, vé rủi ro cao có peer 2 phút trên một trong 6 ghế làm việc, loại tác giả và Lead. Thứ tự cấp ghế xét priority, peer cùng priority, ETA nhánh dài nhất gồm thời lượng riêng của vé lá, rồi chỉ số đầu vào. Bộ xếp lịch chỉ đọc kết quả của từng lệnh khi phút tự kiểm kết thúc.

Lịch khóa UI giả định 10 vé đầu bao phủ toàn bộ UI. Sau khi cả nhóm và các phụ thuộc hoàn tất, bốn shard UI chạy song song trong 5 phút. Khi shard xong, QA nhìn 10 phút trên ghế 6 ngay lúc ghế rảnh, trước khi cấp việc mới cho ghế này. Bốn shard bản cuối vẫn chạy đủ sau khi tất cả 20 vé hoàn tất. Lịch chưa khóa UI thực hiện QA nhìn sau bốn shard bản cuối.

| Chỉ số của mẫu T-170 | UI đã khóa | UI chưa khóa |
| --- | ---: | ---: |
| Thời gian đợt, phút | 68 | 78 |
| Phút agent | 354 | 354 |
| Ghế bận trung bình / 6 ghế làm việc | 5,21 | 4,54 |
| Tự kiểm, số lệnh / phút agent | 24 / 24 | 24 / 24 |
| Sửa trước bàn giao, số vé / phút agent | 4 / 12 | 4 / 12 |
| Review, tổng phút chờ / thực hiện | 4 / 8 | 4 / 8 |
| Vé trả lại sau bàn giao, theo `computeMetrics` | 0/20 | 0/20 |
| Phút máy cho cổng và shard | 60 | 40 |
| Shard UI, phút của đợt | 34–39 | — |
| QA nhìn, phút của đợt | 47–57 | 68–78 |
| Shard bản cuối, phút của đợt | 63–68 | 63–68 |

Hai lịch đều sửa 4 lỗi trước bàn giao. Lịch khóa UI giảm 10 phút lịch đợt và dùng thêm 20 phút máy cho bốn shard sớm. QA đã sẵn sàng ở phút 39, chờ ghế 6 tới phút 47. Phút máy trong bảng tính cổng và shard chạy song song. Tự kiểm được tính vào phút agent. Các số T-170 là số mô phỏng theo thời lượng logic, đủ máy chạy shard đồng thời và pool lý tưởng gồm 6 ghế đủ kỹ năng cho mọi lượt được xét. Thực tế còn phụ thuộc quota, kỹ năng từng ghế và ngưỡng chờ 5 phút để pool chuyển vé. Bảng T-111 và T-162 ở trên ghi các kết quả tham chiếu và KPI của các lịch chuẩn.

Khi tổ chức một đợt thật, Lead tạo các vé bao phủ UI trước, ghi rõ `scope` của từng vé và khai báo `depends` đến mọi vé có thể ảnh hưởng bản nhìn. Cùng priority, engine xét peer rồi `createdAt`. Lead áp dụng ETA nhánh đã biết khi chọn thứ tự tạo vé. Lead chỉ giao QA sớm sau khi xác nhận phạm vi UI, dữ liệu và API liên quan đã khóa và các phụ thuộc đã hoàn tất. Nếu phạm vi thay đổi sau mốc đó, Lead chạy lại shard và QA nhìn trên bản cập nhật. Cả đợt vẫn chạy đủ bốn shard cuối trên bản cuối cùng.

### Kiểm chứng trên worktree T-170

- `node --test test/hq-simulate.test.mjs` đạt 9/9, gồm mẫu độc lập, lịch ghế, phụ thuộc và CLI với log sai.
- `npx eslint scripts/hq-simulate.mjs test/hq-simulate.test.mjs`, `npx eslint .` và `node scripts/module-map.mjs --check` đều đạt.
- `node --test test/*.test.mjs tests/unit/*.test.mjs` đạt 566 ca và bỏ qua một ca chỉ chạy trên Windows. `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` thành công.
- JSON của lệnh không cờ có SHA-256 `0af4961fd435665aae70c211209cebf2134d14f04224294bb943d2f5494e3f47`, khớp báo cáo T-162. T-171 chạy ghép với fixture thực của T-169 trên bản tích hợp.
