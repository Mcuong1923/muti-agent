# Rà soát server (T-30, GPT-6.1 Terra · Codex): tóm tắt

Sandbox không cho ghi báo cáo đầy đủ, nên CEO chép các phát hiện từ tin nhắn cuối của lượt R-38. Người làm T-29 cần đọc lại code để xác nhận file:dòng.

1. **[cao]** Khóa của chế độ direct chỉ theo dự án và chỉ nằm trong bộ nhớ (`engine.mjs` `projectBusy`). Hai dự án có thư mục lồng nhau (ví dụ hq và hq/server) không khóa lẫn nhau. Khi server khởi động lại thì khóa mất. T-34 (làn song song) xử lý phần này.
2. **[cao]** Lỗi commit (chế độ git) chỉ được ghi lại, ticket vẫn có thể được tính là hoàn tất (`engine.mjs` `G.commitAll` khi hoàn tất). Cần coi là lỗi hoặc blocked.
3. **[vừa]** Ticket review không có reviewer (`t.reviewer === ''`) chờ mãi mà không có thông báo. Cần báo CEO, hoặc tự gán reviewer, hoặc hết hạn chờ.
4. **[vừa]** Tin nhắn broadcast có thể bị mất với một số người nhận (msg-send / sendMessage).
5. **[chưa rõ]** Chưa tìm ra nguồn tạo file rác `T-25.txt` và `undefined.txt` trong thư mục dự án. Nghi do hook hoặc lệnh của agent: cần đối chiếu `data/hq/runs/R-30.log` (T-25) và `hooks/`.

Lỗi do CEO phát hiện thêm (đã ghi vào T-29):
- Gemini ở vai trò chỉ đọc (`--mode plan --sandbox`) bị chặn mọi lệnh shell ở chế độ headless.
- Lượt chạy trả về rỗng vẫn bị tính là done.
- Sandbox Codex không ghi được ra ngoài cwd của dự án con.

## Nguồn gốc file rác (CEO đã truy ra)
Nguồn là `test/fake-agent.mjs:55-56`: nhánh mặc định ghi `${HQ_TICKET}.txt` với nội dung `${HQ_AGENT} ${HQ_TICKET}` vào `process.cwd()`.
- Khi agent thật chạy `node --test`, có test gọi fake-agent mà không xóa biến `HQ_*` thừa hưởng từ lượt chạy thật và không đặt cwd tạm. Kết quả: file `T-25.txt` (lượt của Terra) rơi vào gốc hq.
- Nếu không có biến môi trường thì sinh ra `undefined.txt`.

Cách sửa:
- Mọi test spawn engine hoặc fake-agent phải dùng env sạch (xóa `HQ_AGENT`, `HQ_TICKET`, `HQ_RUN`, `HQ_RUN_PASS`, `HQ_URL`) và cwd tạm (`fs.mkdtemp`).
- fake-agent từ chối ghi khi cwd là gốc repo hoặc khi thiếu `HQ_TICKET`.
