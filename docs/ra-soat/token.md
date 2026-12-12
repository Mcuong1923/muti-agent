# T-32 — Đo tiêu hao token của Hypexus

Người thực hiện: GPT-6.1-Sol / DevOps. Báo cáo cho sol-lead. Ngày 12/12/2026.
Snapshot usage: **2026-12-12T02:06:47.497Z** (09:06:47 giờ Việt Nam). Đọc 37 R-*.log và db.json; không chạy mã dự án, test/build/start, Git hoặc production. Các đường dẫn dưới đây tính từ <repo>.

## Kết quả chính và giới hạn

- 32/37 lượt có usage cuối log, gồm cả ba lượt lỗi có usage bằng 0. Năm lượt chưa có usage: R-20 stopped, R-33/R-35/R-36/R-37 running tại snapshot. Không coi dữ liệu thiếu là 0. R-36 là chính lượt rà soát này, chưa thể có usage cuối khi báo cáo được viết.
- Tổng **T = 19,723,935** token ngữ cảnh mở rộng; **I = 19,517,957**, **C = 18,177,219** cache read, **W = 219,552** cache creation, **U = 1,121,186** input mới và **O = 205,978** output. C chiếm 93.1% I. Tổng U + W + O = **1,546,716**; đây cũng không phải số tiền phải trả.
- Dữ liệu bao phủ lịch sử mọi project trong db, gồm bot_page và các làn Hypexus, không chỉ project của T-32. Không đủ mẫu để xếp hạng hiệu quả model: công việc, độ dài và cơ chế cache khác nhau.
- Antigravity báo input mới và cache riêng: tổng CLI tự báo chỉ **818,513 = 723,424 input + 95,089 output**, ngoài ra **8,000,803 cache_read_tokens**. T mở rộng của agy là **8,819,316**. Không được so tổng CLI 818,513 trực tiếp với input đã gồm cache của Codex.
- Tổng cost được log/DB ghi cho Claude là **3.9792236 USD**; Codex/agy ghi cost 0 nhưng chưa có dữ liệu giá thực. Không suy diễn miễn phí hay quy T thành tiền/hạn mức tài khoản.

## Cách đo để tránh đếm đôi

Script tạm: /private/tmp/hypex-token-audit.cjs; snapshot trung gian: /private/tmp/hypex-token-snapshot.json. Bảng chỉ trích ID, nhãn và số đếm, không chép prompt hoặc nội dung trao đổi đầy đủ. Script không sửa nguồn/DB/log. Bản script đầy đủ nằm ở phụ lục để tái lập sau khi /tmp bị dọn.

- Codex: lấy frame cuối type=turn.completed có usage. I=input_tokens; C=cached_input_tokens nằm trong I; U=I−C; T=I+O. Ví dụ data/hq/runs/R-15.log:166.
- Claude: lấy frame cuối type=result có usage; I=input_tokens+cache_creation_input_tokens+cache_read_input_tokens; U=input_tokens; W=cache_creation_input_tokens; C=cache_read_input_tokens; T=I+O. Không cộng thêm assistant usage hay iterations vào result. Ví dụ data/hq/runs/R-8.log:293. Không log nào trong mẫu cần fallback assistant.
- Agy: lấy event=result cuối có result.usage; U=input_tokens; C=cache_read_tokens; I=U+C; T=I+O theo quy ước ngữ cảnh mở rộng. Bằng chứng input tách cache: R-1.log:34 input 24,071/cache 0; R-1.log:39 input 2,444/cache 22,014; R-1.log:40 result cộng đúng input 26,515/cache 22,014. R-4.log:63 cache 44,434 lớn hơn input 28,844, nên trừ cache khỏi input sẽ cho kết quả âm sai. Đây là chuẩn hóa theo cấu trúc log, không phải xác nhận công thức tính phí của hãng.
- Không cộng thinking/reasoning hoặc nested cache_creation lần nữa vào O/W. Giữ nguyên usage thô để đối chiếu; không cộng step_update và result cùng một lượt.
- Ghép bằng run.ticketId→ticket.id; vai trò ưu tiên run.role tại thời điểm chạy, thiếu thì đọc prompt lịch sử. R-1/R-3/R-4 là dev; R-2 là “Trưởng nhóm (PM)” cũ, quy về lead, không gán ngược theo CTO hiện tại. frontend R-30 quy về dev.
- “Prompt ký tự” dùng JavaScript String.length (UTF-16) giữa ### PROMPT và ### OUTPUT, không tính dấu phân cách. Tổng 273,013 đơn vị, tương đương 273,005 Unicode code point. Chỉ đo prompt HQ ghi trong log, không đo system prompt/skill/tool schema/context bên trong CLI. Không lấy ký tự chia cho token để khẳng định tỷ lệ chính xác.
- Loại việc trong bảng lấy ticket.kind trước, rồi mode/role; review gồm rà soát security tĩnh R-34, không có lượt mode=review chính thức. Đây là nhãn vận hành: R-15 kind=msg nhưng thực tế code, nên cần đọc cùng phân tích bên dưới.

## Bảng theo CLI

I: input mở rộng; C: đọc cache (đã nằm trong I); W: tạo cache; U: input mới; O: output; T=I+O. Mọi bảng dùng cùng quy ước. Với Codex/agy không ghi cache creation riêng trong mẫu thì W=0 theo dữ liệu đã có.

| CLI | Lượt / có usage | I | C | W | U | O | T |
| --- | --- | --- | --- | --- | --- | --- | --- |
| agy | 11 / 8 | 8,724,227 | 8,000,803 | 0 | 723,424 | 95,089 | 8,819,316 |
| claude | 5 / 5 | 4,926,188 | 4,706,464 | 219,552 | 172 | 63,922 | 4,990,110 |
| codex | 21 / 19 | 5,867,542 | 5,469,952 | 0 | 397,590 | 46,967 | 5,914,509 |

## Bảng theo vai trò

| Vai trò | Lượt / có usage | I | C | W | U | O | T |
| --- | --- | --- | --- | --- | --- | --- | --- |
| dev | 10 / 9 | 6,175,054 | 5,838,251 | 205,142 | 131,661 | 71,986 | 6,247,040 |
| lead | 10 / 9 | 3,653,587 | 3,389,573 | 14,410 | 249,604 | 30,684 | 3,684,271 |
| cto | 8 / 8 | 1,086,896 | 1,015,040 | 0 | 71,856 | 9,358 | 1,096,254 |
| ba | 1 / 1 | 2,118,671 | 1,899,332 | 0 | 219,339 | 33,589 | 2,152,260 |
| tester | 6 / 4 | 6,457,074 | 6,035,023 | 0 | 422,051 | 58,386 | 6,515,460 |
| security | 1 / 1 | 26,675 | 0 | 0 | 26,675 | 1,975 | 28,650 |
| devops | 1 / 0 | — | — | — | — | — | — |

## Bảng theo loại việc

| Loại việc | Lượt / có usage | I | C | W | U | O | T |
| --- | --- | --- | --- | --- | --- | --- | --- |
| code | 7 / 6 | 5,665,758 | 5,390,829 | 176,789 | 98,140 | 66,730 | 5,732,488 |
| tin nhắn | 9 / 9 | 3,586,139 | 3,371,715 | 42,763 | 171,661 | 27,276 | 3,613,415 |
| điều phối | 12 / 11 | 1,663,640 | 1,480,320 | 0 | 183,320 | 18,022 | 1,681,662 |
| phân tích/BA | 1 / 1 | 2,118,671 | 1,899,332 | 0 | 219,339 | 33,589 | 2,152,260 |
| QA | 6 / 4 | 6,457,074 | 6,035,023 | 0 | 422,051 | 58,386 | 6,515,460 |
| review | 1 / 1 | 26,675 | 0 | 0 | 26,675 | 1,975 | 28,650 |
| đo lường/DevOps | 1 / 0 | — | — | — | — | — | — |

Nếu chuyển R-15 sang intent “code”, code tăng từ 5,732,488 lên **7,974,319 T**, tin nhắn giảm từ 3,613,415 xuống **1,371,584 T**. Không được kết luận mọi 3.61 triệu T của msg là chi phí chat lãng phí.

## Bảng từng lượt

Prompt bắt đầu ở dòng 3 của mỗi log. Cột cuối trỏ usage cuối; nếu thiếu thì trỏ cuối log tại snapshot, có thể tăng khi lượt đang chạy tiếp tục ghi. Log vật lý là JSON dài từng dòng; không dùng số dòng để suy độ dài ngữ cảnh.

| Run → ticket | CLI / vai trò | Loại / trạng thái | Prompt ký tự | I | C | W | U | O | T | Bằng chứng log:dòng |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R-1 → T-1 | agy / dev | code / ok | 1,977 | 48,529 | 22,014 | 0 | 26,515 | 384 | 48,913 | data/hq/runs/R-1.log:40 |
| R-2 → T-2 | claude / lead | tin nhắn / ok | 2,436 | 92,119 | 77,701 | 14,410 | 8 | 818 | 92,937 | data/hq/runs/R-2.log:51 |
| R-3 → T-3 | codex / dev | tin nhắn / ok | 1,823 | 67,885 | 63,232 | 0 | 4,653 | 320 | 68,205 | data/hq/runs/R-3.log:48 |
| R-4 → T-4 | agy / dev | tin nhắn / ok | 1,841 | 73,278 | 44,434 | 0 | 28,844 | 755 | 74,033 | data/hq/runs/R-4.log:63 |
| R-5 → T-5 | codex / cto | điều phối / ok | 5,338 | 113,904 | 105,088 | 0 | 8,816 | 1,405 | 115,309 | data/hq/runs/R-5.log:80 |
| R-6 → T-6 | codex / lead | điều phối / ok | 8,185 | 224,952 | 202,240 | 0 | 22,712 | 2,473 | 227,425 | data/hq/runs/R-6.log:123 |
| R-7 → T-7 | agy / ba | phân tích/BA / ok | 6,951 | 2,118,671 | 1,899,332 | 0 | 219,339 | 33,589 | 2,152,260 | data/hq/runs/R-7.log:507 |
| R-8 → T-8 | claude / dev | code / ok | 7,378 | 2,402,863 | 2,312,806 | 89,985 | 72 | 41,380 | 2,444,243 | data/hq/runs/R-8.log:293 |
| R-9 → T-9 | claude / dev | code / error | 7,332 | 2,063,073 | 1,976,201 | 86,804 | 68 | 17,543 | 2,080,616 | data/hq/runs/R-9.log:234 |
| R-10 → T-9 | claude / dev | code / error | 7,332 | 0 | 0 | 0 | 0 | 0 | 0 | data/hq/runs/R-10.log:75 |
| R-11 → T-11 | codex / cto | tin nhắn / ok | 4,044 | 145,782 | 136,320 | 0 | 9,462 | 908 | 146,690 | data/hq/runs/R-11.log:78 |
| R-12 → T-12 | codex / lead | tin nhắn / ok | 12,351 | 202,054 | 190,336 | 0 | 11,718 | 1,126 | 203,180 | data/hq/runs/R-12.log:166 |
| R-13 → T-13 | claude / dev | tin nhắn / ok | 4,327 | 368,133 | 339,756 | 28,353 | 24 | 4,181 | 372,314 | data/hq/runs/R-13.log:100 |
| R-14 → T-14 | codex / cto | tin nhắn / ok | 5,500 | 218,948 | 210,432 | 0 | 8,516 | 1,656 | 220,604 | data/hq/runs/R-14.log:95 |
| R-15 → T-15 | codex / lead | tin nhắn / ok | 8,064 | 2,225,395 | 2,130,432 | 0 | 94,963 | 16,436 | 2,241,831 | data/hq/runs/R-15.log:166 |
| R-16 → T-16 | codex / cto | điều phối / ok | 9,501 | 125,512 | 118,016 | 0 | 7,496 | 1,054 | 126,566 | data/hq/runs/R-16.log:106 |
| R-17 → T-17 | codex / lead | điều phối / ok | 8,698 | 125,165 | 115,712 | 0 | 9,453 | 1,597 | 126,762 | data/hq/runs/R-17.log:107 |
| R-18 → T-18 | agy / tester | QA / error | 6,886 | 0 | 0 | 0 | 0 | 0 | 0 | data/hq/runs/R-18.log:67 |
| R-19 → T-18 | agy / tester | QA / error | 6,886 | 0 | 0 | 0 | 0 | 0 | 0 | data/hq/runs/R-19.log:67 |
| R-20 → T-10 | agy / tester | QA / stopped | 7,160 | — | — | — | — | — | — | data/hq/runs/R-20.log:73 |
| R-21 → T-6 | codex / lead | điều phối / ok | 10,981 | 262,333 | 218,752 | 0 | 43,581 | 2,286 | 264,619 | data/hq/runs/R-21.log:149 |
| R-22 → T-5 | codex / cto | điều phối / ok | 10,743 | 110,312 | 101,504 | 0 | 8,808 | 989 | 111,301 | data/hq/runs/R-22.log:106 |
| R-23 → T-18 | agy / tester | QA / ok | 6,886 | 3,179,404 | 2,930,660 | 0 | 248,744 | 26,652 | 3,206,056 | data/hq/runs/R-23.log:872 |
| R-24 → T-17 | codex / lead | điều phối / ok | 17,835 | 161,993 | 139,136 | 0 | 22,857 | 1,416 | 163,409 | data/hq/runs/R-24.log:169 |
| R-25 → T-19 | codex / cto | tin nhắn / ok | 4,580 | 192,545 | 179,072 | 0 | 13,473 | 1,076 | 193,621 | data/hq/runs/R-25.log:86 |
| R-26 → T-20 | codex / dev | code / ok | 6,817 | 423,687 | 404,992 | 0 | 18,695 | 3,075 | 426,762 | data/hq/runs/R-26.log:110 |
| R-27 → T-22 | codex / cto | điều phối / ok | 6,905 | 86,345 | 79,744 | 0 | 6,601 | 1,285 | 87,630 | data/hq/runs/R-27.log:90 |
| R-28 → T-24 | codex / lead | điều phối / ok | 9,746 | 94,705 | 86,656 | 0 | 8,049 | 1,738 | 96,443 | data/hq/runs/R-28.log:101 |
| R-29 → T-21 | agy / tester | QA / ok | 6,488 | 3,277,670 | 3,104,363 | 0 | 173,307 | 31,734 | 3,309,404 | data/hq/runs/R-29.log:642 |
| R-30 → T-25 | codex / dev | code / ok | 8,458 | 727,606 | 674,816 | 0 | 52,790 | 4,348 | 731,954 | data/hq/runs/R-30.log:139 |
| R-31 → T-17 | codex / lead | điều phối / ok | 18,399 | 264,871 | 228,608 | 0 | 36,263 | 2,794 | 267,665 | data/hq/runs/R-31.log:185 |
| R-32 → T-16 | codex / cto | điều phối / ok | 9,482 | 93,548 | 84,864 | 0 | 8,684 | 985 | 94,533 | data/hq/runs/R-32.log:100 |
| R-33 → T-26 | agy / dev | code / running | 8,714 | — | — | — | — | — | — | data/hq/runs/R-33.log:178 |
| R-34 → T-30 | agy / security | review / ok | 5,428 | 26,675 | 0 | 0 | 26,675 | 1,975 | 28,650 | data/hq/runs/R-34.log:66 |
| R-35 → T-31 | agy / tester | QA / running | 5,064 | — | — | — | — | — | — | data/hq/runs/R-35.log:167 |
| R-36 → T-32 | codex / devops | đo lường/DevOps / running | 5,548 | — | — | — | — | — | — | data/hq/runs/R-36.log:98 |
| R-37 → T-33 | codex / lead | điều phối / running | 6,929 | — | — | — | — | — | — | data/hq/runs/R-37.log:107 |

## Độ dài prompt và phần chiếm nhiều nhất

| Vai trò | Lượt | Tổng ký tự | TB/lượt | Nhỏ nhất | Lớn nhất |
| --- | --- | --- | --- | --- | --- |
| cto | 8 | 56,093 | 7,012 | 4,044 | 10,743 |
| lead | 10 | 103,624 | 10,362 | 2,436 | 18,399 |
| dev | 10 | 55,999 | 5,600 | 1,823 | 8,714 |
| tester | 6 | 39,370 | 6,562 | 5,064 | 7,160 |
| ba | 1 | 6,951 | 6,951 | 6,951 | 6,951 |
| security | 1 | 5,428 | 5,428 | 5,428 | 5,428 |
| devops | 1 | 5,548 | 5,548 | 5,548 | 5,548 |

| Khối prompt | Tổng ký tự | Tỷ trọng | Vị trí tạo hiện tại |
| --- | --- | --- | --- |
| Dự án | 47,133 | 17.3% | server/hq/prompt.mjs:27 |
| Việc của bạn | 45,245 | 16.6% | server/hq/prompt.mjs:74 |
| Tin nhắn mới cho bạn | 39,249 | 14.4% | server/hq/prompt.mjs:93 |
| Lệnh hq | 37,242 | 13.6% | server/hq/prompt.mjs:98 |
| Kế hoạch của ticket cha | 33,669 | 12.3% | server/hq/prompt.mjs:62 |
| Quy tắc | 27,385 | 10.0% | server/hq/prompt.mjs:120 |
| Đội | 23,362 | 8.6% | server/hq/prompt.mjs:53 |
| Mở đầu / định danh | 11,485 | 4.2% | server/hq/prompt.mjs:23 |
| Kế hoạch đã lưu | 8,077 | 3.0% | server/hq/prompt.mjs:64 |
| Bộ nhớ chung của dự án (ghi chú các agent để lại) | 166 | 0.1% | server/hq/prompt.mjs:46 |

Khối “Dự án” gồm mục tiêu, yêu cầu, cwd và ràng buộc; giữ chúng khi rút gọn. Khối “Việc của bạn” gồm body và các heading phụ bên trong body; heading bên trong tin nhắn cũng được tính vào inbox. Bộ chia chỉ nhận heading mẫu của HQ, tránh nhầm tiêu đề Markdown trong nội dung thành khối hệ thống. Mã prompt hiện tại là bản tham chiếu vị trí sửa; log cũ có thể do phiên bản trước sinh ra.

Lead có prompt lớn nhất: R-31 **18,399** ký tự, inbox **7,541 (41.0%)**, kế hoạch cha+riêng **2,708**. R-24 **17,835**, inbox **7,566 (42.4%)**. R-12 **12,351**, inbox **8,058 (65.2%)**. Nguồn: data/hq/runs/R-31.log:3, R-24.log:3, R-12.log:3; cơ chế chèn đầy đủ: server/hq/prompt.mjs:62, :64, :95.

## Bảy cơ hội tối ưu có số liệu

Các phần trăm tiết kiệm dưới đây là giả thuyết để chạy đối chứng, chưa phải kết quả đã đạt. T gồm cache nên giảm T không đồng nghĩa giảm cùng tỷ lệ tiền hoặc hạn mức. Phần mã nguồn chỉ là đề xuất, chưa sửa.

### 1. QA kiểm lại toàn bộ thay vì kế thừa bằng chứng — mức cao

**Bằng chứng:** R-23 dùng 68 tool, 515.5 giây, 3,206,056 T; R-29 dùng 53 tool, 607.7 giây, 3,309,404 T. R-29 đọc lại CSS/main.js, grep toàn templates và dựng/chạy lại bộ audit tương tác. Hai lượt tổng 6,515,460 T (33.0% tổng T). T-20 chỉ sửa CSS và base.html theo báo cáo bàn giao; QA đầu tiên là cần thiết, phần lặp ở lượt sau mới là cơ hội tối ưu. Log: data/hq/runs/R-23.log:117, :137, :144; R-29.log:156, :213, :296, :307, :642.

**Cách sửa (Codex việc nặng):** server/hq/prompt.mjs:78 và :126: bàn giao QA danh sách file/hook thay đổi, tiêu chí ảnh hưởng, đường dẫn evidence và hash baseline; yêu cầu chạy delta và một smoke suite trước, mở rộng khi delta đụng vùng chung hoặc smoke thất bại. Lưu manifest/evidence do QA xác nhận trong kết quả ticket để lượt kế tiếp tái dùng.

**Ước lượng:** giảm 30–50% T của lượt tái QA như R-29 = **992,821–1,654,702 T**, trong đó U+O giảm theo giả định cùng tỷ lệ **61,512–102,521**. CSS dùng chung vẫn cần smoke toàn trang; không loại nghiệm thu bắt buộc để đạt con số.

### 2. R-15 ngữ cảnh phình do đọc nhiều và tiếp quản code qua tin nhắn — mức cao

**Bằng chứng:** data/hq/runs/R-15.log:166 ghi I=2,225,395, C=2,130,432 (**95.73% I**), U=94,963, O=16,436, T=2,241,831. Prompt HQ chỉ 8,064 ký tự; lượt này thực sự sửa 12 template, kiểm route/Jinja/pytest và thử trình duyệt bị chặn, không phải 2.2 triệu token của một prompt đầu vào. Có 34 command_execution hoàn tất với **232,666 ký tự aggregated_output**; riêng hai lệnh đọc template ở R-15.log:98 và :100 trả **25,084 + 39,816 = 64,900** ký tự. Ngữ cảnh tích lũy qua nhiều vòng làm cache/input được tính lại; log không có usage từng request nên chưa phân bổ chính xác token cho từng lệnh.

**Cách sửa (Codex việc nặng):** server/hq/prompt.mjs:75, :120 thêm hướng dẫn grep mục tiêu trước, chỉ đọc đoạn liên quan, tóm tắt kết quả kiểm tra dài; server/hq/engine.mjs:209 và :685 chuyển request triển khai thành task có scope/đầu ra, tránh ticket msg khóa quyền chia việc. Cho phép checkpoint và ticket tiếp nối khi phạm vi code vượt một lát triển khai; giữ ràng buộc xét duyệt hiện có.

**Ước lượng:** thử giảm 30–50% lượng ngữ cảnh lượt tương đương = **672,549–1,120,916 T** và **33,420–55,700 U+O**. Không quy toàn bộ chi phí triển khai này là lãng phí; cần đối chứng cùng phạm vi 12 template.

### 3. BA đọc quá sâu toàn mã triển khai để lập mốc nghiệm thu — mức cao

**Bằng chứng:** R-7 có 50 tool, 288.4 giây, 2,152,260 T, gồm 219,339 input mới và 33,589 output; log tool command trả ít nhất 48,269 ký tự, chưa gồm mọi nội dung file viewer. R-7.log:83, :86 đọc main.js; :90, :93 đọc CSS; :102 đến :160 đọc route/service và gần toàn bộ template, cả legal/static; :507 ghi usage. Đây là BA lập baseline, không phải code nên cần inventory đủ nhưng không nhất thiết mọi thân hàm.

**Cách sửa (Antigravity việc nhẹ):** server/hq/prompt.mjs:75, :126 bổ sung nhánh BA: nhận inventory route/màn hình/hook từ Lead/Dev; grep handler/form/endpoint cần đối chiếu và đọc sâu chỉ khi chưa rõ yêu cầu. Đầu ra là bảng route–form–hook–tiêu chí, giới hạn tóm tắt thay vì sao chép mã dài.

**Ước lượng:** giảm 20–35% lượt BA tương tự = **430,452–753,291 T**, **50,586–88,525 U+O**. BA vẫn phải xác minh những màn hình chưa có inventory đáng tin; mẫu chỉ có một lượt, độ tin cậy ước lượng thấp hơn QA.

### 4. CTO và Lead đều lập kế hoạch dù có thể giao trực tiếp — mức vừa

**Bằng chứng:** T-22→T-24→T-25; R-27 CTO tốn 87,630 T và 44.7 giây, R-28 Lead tốn 96,443 T và 53.3 giây rồi mới đến R-30 Dev. Tổng hai tầng điều phối **184,073 T** trước code. Không khẳng định cả hai tầng thừa cho việc nhiều vai trò: T-24 còn có BA và QA, cần commander/CTO chọn đường tắt theo phạm vi thật. Quan hệ ticket: data/hq/db.json:1932, :2037, :2124; usage: R-27.log:90, R-28.log:101.

**Cách sửa (Codex việc nặng):** server/hq/organization.mjs:89 thêm đường giao CTO→thành viên trong cùng team có điều kiện task đơn phạm vi; server/hq/prompt.mjs:32, :33, :125 cùng engine.mjs:690 dùng một kế hoạch được kế thừa, Lead chỉ ghi delta khi thực sự cần nhiều vai trò/phụ thuộc.

**Ước lượng:** nếu việc tương đương có thể bỏ riêng lượt R-28, tiết kiệm **96,443 T**, **9,787 U+O**, **53.3 giây** (52.4% token điều phối đầu vào của chuỗi). Đây là kịch bản, không đề xuất bỏ Lead khỏi mọi dự án.

### 5. Tổng hợp lại cùng kết quả qua nhiều tầng — mức vừa

**Bằng chứng:** R-21 Lead và R-22 CTO tổng kết T-6/T-5 khi QA T-18 còn chờ: **375,920 T**; R-31 Lead và R-32 CTO tổng kết nghiệm thu T-17/T-16: **362,198 T**. Riêng CTO R-22+R-32 dùng **205,834 T** để đọc/báo lại; Lead R-31 còn xác minh file nên phải giữ phần kiểm tra đó. Nguồn: data/hq/runs/R-21.log:148, R-22.log:105, R-31.log:184, R-32.log:99.

**Cách sửa (Codex việc nặng):** server/hq/engine.mjs:523, :531 tạo bản tổng hợp có cấu trúc từ kết quả con và trạng thái evidence; chỉ đánh thức tầng kế tiếp nếu cần quyết định, có lỗi hoặc thiếu nghiệm thu. server/hq/prompt.mjs:84, :128 yêu cầu báo phần thay đổi so với lần tổng hợp trước, không đọc lại toàn ticket đã xác nhận. Không tự coi cancelled là đã đáp ứng tiêu chí; phải có ticket thay thế được liên kết rõ.

**Ước lượng:** rút gọn 50–80% riêng hai lượt báo cáo CTO = **102,917–164,667 T**, **9,733–15,573 U+O**. Không cộng phần tiết kiệm của Lead nếu chưa tách chi phí review thật.

### 6. Một lời chào tạo đầy đủ lượt agent — mức vừa

**Bằng chứng:** T-2/T-3/T-4 đều có tiêu đề “Tin nhắn từ commander: hi”, chạy R-2/R-3/R-4; tổng **235,175 T**, **185,367 cache read**, **47,915 input mới+tạo cache**, **1,893 output**, 8 tool; tổng thời lượng lượt 46.7 giây, các lượt chạy chồng nhau nên không phải độ trễ thực 46.7 giây. Usage: data/hq/runs/R-2.log:51, R-3.log:48, R-4.log:63.

**Cách sửa (Codex việc nặng):** server/hq/engine.mjs:197, :199, :209 tách cờ đánh thức/intent khỏi việc người gửi là commander. Với lời chào thuần túy nhận diện chắc chắn, UI/điều phối trả lời trạng thái ngắn theo mẫu; với yêu cầu hành động hoặc nội dung mơ hồ vẫn tạo task như hiện tại. Giữ tin nhắn để người nhận xem, không tự làm mất lệnh.

**Ước lượng:** với đúng 3 lời chào mẫu, không gọi LLM sẽ tránh **235,175 T** và **49,808 U+W+O**; riêng cost Claude quan sát được **0.1476298 USD**. Không áp con số này cho tất cả ticket msg, đặc biệt R-15.

### 7. Prompt cố định dài và inbox chưa có giới hạn tổng — mức vừa

**Bằng chứng:** Đội + Lệnh hq + Quy tắc chiếm **87,989 ký tự = 32.2%** prompt; inbox **39,249 = 14.4%**. R-12 chỉ có mục việc 290 ký tự nhưng inbox 8,058 ký tự; R-31 inbox 7,541. Có kế hoạch cha 33,669 và kế hoạch riêng 8,077 ký tự qua các lượt. Đây là chi phí lặp ngữ cảnh, không chứng minh các đoạn giống hệt từng chữ; không gọi nó là duplicate đã xác nhận.

**Cách sửa (Antigravity việc nhẹ; Codex kiểm tra điều kiện quyền):** server/hq/prompt.mjs:53 chỉ hiện người liên quan và quyền cần dùng; :98 để nhóm lệnh hiếm vào hq help; :93 giới hạn tổng inbox, hiện ID/intent/tóm tắt và cho đọc đầy đủ theo ID; :62, :64 chỉ chèn delta kế hoạch đã có. Giữ nguyên yêu cầu công việc, quy tắc an toàn, quyền và ràng buộc production.

**Ước lượng:** giảm 40–50% phần Đội/Lệnh/Quy tắc và 60–75% inbox sẽ bớt khoảng **58,745–73,431 ký tự/lô 37 prompt (21.5–26.9%)**. Chưa có tokenizer và usage từng request để đổi chính xác sang token tiết kiệm; không nhân tỷ lệ prompt với tổng T vì phần lớn T là lịch sử tool/cache. Số giảm thực cần đo bằng usage ở lượt đối chứng.

## Đo lường và các nguyên nhân không nên gán nhầm thành token lãng phí

- **Mức cao — telemetry bị bỏ:** server/hq/adapters.mjs:191 chỉ giữ cost của Claude; :210 bỏ usage Codex; :236 bỏ usage agy; server/hq/engine.mjs:359 chỉ gán result/cost. Vì vậy DB thiếu usage theo lượt, cost=0 gây hiểu nhầm và không có ngưỡng cảnh báo ngữ cảnh. Codex nên chuẩn hóa event usage (giữ raw/CLI/model, cache semantic, trạng thái missing/partial), lưu run.usage và cảnh báo theo task; Antigravity bổ sung bảng theo CLI/vai trò/intent. Hiệu quả trực tiếp chưa đo được, **không cộng token tiết kiệm** cho việc thêm telemetry. budget.mjs:48 là brief hạn mức tài khoản, chưa thay được sổ usage từng run.
- **Mức thấp — retry lỗi cấu hình/quota:** R-18.log:66 và R-19.log:66 lặp lỗi --model/--effort, usage đều 0, tổng 4.804 giây; adapters.mjs:153–154 hiện đã có điều kiện bỏ effort khi model có suffix, nên không báo là lỗi chưa sửa. R-10.log:75 cũng usage=0 sau R-9 bị rate limit. Codex có thể bổ sung phân loại lỗi terminal/preflight ở engine.mjs:470 và parse rate_limit_event ở adapters.mjs:182; tiết kiệm token đo được ở ba lượt này **0**, chỉ tránh chờ/lặp, không thổi thành hàng triệu token.
- Cần đo ít nhất các nhóm lời chào, task code đơn phạm vi, QA delta, tổng hợp nhiều tầng; so cùng tiêu chí nghiệm thu. Chỉ số: I/C/W/U/O theo CLI, số request/tool, ký tự tool output, thời gian, lần retry, mức hoàn thành và lỗi bỏ sót. Không dùng mỗi cost hoặc số phần trăm hạn mức để suy token.
- Kịch bản cho các giả thuyết 1–6 trên các tập run không trùng nhau: khoảng **2.53–4.03 triệu T (12.8–20.4%)** của mẫu, phần lớn là cache context. Đây là phép cộng kịch bản có điều kiện, không cam kết tiết kiệm thực tế; mục 7 chồng tác động với nhiều mục nên không cộng. Ưu tiên đo telemetry, QA delta và scope/context trước khi triển khai đường tắt điều phối.

## Kiểm tra báo cáo và bàn giao

Đã kiểm tra dữ liệu ngoại tuyến: 37 run khớp log; 32 terminal usage; các bảng theo CLI/vai trò/loại việc cộng bằng tổng; với từng dòng I=U+W+C và T=I+O; cache không âm; phần prompt cộng đúng 273,013 ký tự. Không chạy npm test/build/start, không tạo commit/branch, không sửa CI/CD hay production. Chỉ báo cáo này được ghi trong repo; script và snapshot ở /private/tmp.

Node mặc định của shell lỗi thiếu libsimdjson.33.dylib; sử dụng binary sẵn có /opt/homebrew/Cellar/node@24/24.22.2/bin/node để đọc/đếm, không cài đặt hoặc đổi môi trường. rg không có nên dùng grep/find theo phạm vi.

Mã nguồn tham chiếu (SHA-256 khi lập báo cáo; dòng nguồn có thể đổi nếu làn code chính tiếp tục sửa):

```text
server/hq/prompt.mjs: 68c250adcad5682004a419faabbfefbb02d59bcfea7e65a6fac57259ebee15a7
server/hq/adapters.mjs: 98b66e4c7632ac0c72aa36293dd3889e7a4283fee2cc3b3ef91f7619047c3a82
server/hq/engine.mjs: 0635a1a27966d84cbee149a0fa00cb29d258cb62920658cdad41f2837d21ec71
server/hq/organization.mjs: 78ac2e8473163b805a1ede8dcbd495e68e2f1ef1d9834529c4c18cf9fabd6b77
```

## Phụ lục — script đọc/đếm tạm để tái lập

Lưu đoạn dưới vào /tmp/hypex-token-audit.cjs rồi chạy bằng Node hoạt động trên máy. Script chỉ ghi /private/tmp/hypex-token-snapshot.json, không ghi báo cáo hoặc dữ liệu dự án. Khi chạy lại, các lượt đang hoạt động có thể đã hoàn thành nên số liệu sẽ khác snapshot này.

```javascript
const fs = require('fs');
const path = require('path');
const root = '<repo>';
const d = JSON.parse(fs.readFileSync(path.join(root, 'data/hq/db.json'), 'utf8'));
const snapshotAt = new Date().toISOString();
const tickets = new Map(d.tickets.map(t => [t.id, t]));
const agents = new Map(d.agents.map(a => [a.id, a]));
const runs = [];
for (const run of d.runs) {
 const file = path.join(root, 'data/hq/runs', `${run.id}.log`);
 if (!fs.existsSync(file)) continue;
 const raw = fs.readFileSync(file, 'utf8'), lines = raw.split('\n');
 const start = lines.indexOf('### PROMPT'), end = lines.indexOf('### OUTPUT', start + 1);
 const prompt = start >= 0 && end > start ? lines.slice(start + 1, end).join('\n') : '';
 const frames = [];
 for (let i = Math.max(end + 1, 0); i < lines.length; i++) {
  try { const frame = JSON.parse(lines[i]); if (frame && typeof frame === 'object') frames.push({line:i+1, frame}); } catch {}
 }
 const ticket = tickets.get(run.ticketId) || {};
 const roleMatch = prompt.match(/vai trò: ([^,\n]+)/);
 let role = run.role || ({'Lập trình viên':'dev','Trưởng nhóm':'lead','Trưởng nhóm (PM)':'lead'}[roleMatch?.[1]]) || agents.get(run.agentId)?.role || 'unknown';
 const roleSource = run.role ? 'run' : roleMatch ? `prompt:${roleMatch[1]}` : 'agent-current';
 if (role === 'frontend' || role === 'backend') role = 'dev';
 let final;
 if (run.kind === 'codex') final = frames.filter(x => x.frame.type === 'turn.completed' && x.frame.usage).at(-1);
 if (run.kind === 'claude') final = frames.filter(x => x.frame.type === 'result' && x.frame.usage).at(-1);
 if (run.kind === 'agy') final = frames.filter(x => x.frame.event === 'result' && x.frame.result?.usage).at(-1);
 let usage = final?.frame.usage || final?.frame.result?.usage || null;
 let source = final ? 'terminal' : 'missing';
 // Không dùng step_update agy thay cho tổng result; không cộng result vào các assistant frame.
 if (!usage && run.kind === 'claude') {
  const msgs = new Map();
  for (const x of frames) if (x.frame.type === 'assistant' && x.frame.message?.usage) msgs.set(x.frame.message.id || x.line, x);
  if (msgs.size) {
   usage = {};
   for (const x of msgs.values()) for (const k of ['input_tokens','cache_creation_input_tokens','cache_read_input_tokens','output_tokens']) usage[k] = (usage[k] || 0) + (x.frame.message.usage[k] || 0);
   final = [...msgs.values()].at(-1); source = 'partial-assistant-dedup';
  }
 }
 let input = null, cache = null, creation = null, fresh = null, output = null;
 if (usage) {
  output = usage.output_tokens || 0;
  if (run.kind === 'claude') {
   fresh = usage.input_tokens || 0; cache = usage.cache_read_input_tokens || 0; creation = usage.cache_creation_input_tokens || 0;
   input = fresh + cache + creation;
  } else if (run.kind === 'agy') {
   fresh = usage.input_tokens || 0; cache = usage.cache_read_tokens || 0; creation = 0;
   input = fresh + cache;
  } else {
   input = usage.input_tokens || 0; cache = usage.cached_input_tokens ?? usage.cache_read_tokens ?? 0;
   creation = usage.cache_write_input_tokens ?? 0; fresh = input - cache;
  }
 }
 const sections = [];
 const heads = [...prompt.matchAll(/^## (Dự án:.*|Đội|Việc của bạn:.*|Kế hoạch của ticket cha|Kế hoạch đã lưu|Tin nhắn mới cho bạn|Quy tắc|Lệnh phối hợp.*|Bộ nhớ chung.*|Ngân sách token|Tránh sửa đè)$/gm)];
 if (prompt) sections.push({name:'Mở đầu / định danh',chars:heads.length ? heads[0].index : prompt.length});
 for (let i=0;i<heads.length;i++) sections.push({name:heads[i][1].replace(/^Dự án:.*/, 'Dự án').replace(/^Việc của bạn:.*/, 'Việc của bạn').replace(/^Lệnh phối hợp.*/, 'Lệnh hq'),chars:(heads[i+1]?.index ?? prompt.length)-heads[i].index});
 let category = run.mode === 'review' ? 'review' : role === 'tester' ? 'QA' : ['cto','lead'].includes(role) ? 'điều phối' : role === 'security' ? 'review' : role === 'ba' ? 'phân tích/BA' : role === 'devops' ? 'đo lường/DevOps' : 'code';
 if (ticket.kind === 'msg') category = 'tin nhắn';
 const events = frames.map(({line,frame:f}) => {
  const item=f.item || {}, step=f.step_update || {}, tool=step.tool_info || {};
  let command=item.command || (f.type==='assistant' ? f.message?.content?.filter(x=>x.type==='tool_use').map(x=>({name:x.name,input:x.input})) : null) || tool.parameters;
  return {line,type:f.type || f.event,itemType:item.type,stepType:step.step_type,state:step.state,command,outputChars:(item.aggregated_output || tool.output || '').length,usage:f.usage || f.result?.usage || step.usage};
 });
 runs.push({id:run.id,ticketId:run.ticketId,projectId:run.projectId,agentId:run.agentId,kind:run.kind,role,roleSource,status:run.status,mode:run.mode,category,ticketKind:ticket.kind,title:ticket.title,parentId:ticket.parentId,tools:run.tools,cost:run.cost,durationSeconds:run.endedAt?(run.endedAt-run.startedAt)/1000:null,promptChars:prompt.length,promptCodePoints:[...prompt].length,promptLines: end-start-1,promptLine:start+2,sections,usage,input,cache,creation,fresh,output,total:usage?input+output:null,usageLine:final?.line,usageSource:source,terminalCount:frames.filter(x=>x.frame.type==='turn.completed'||x.frame.type==='result'||x.frame.event==='result').length,logLines:lines.length,logChars:raw.length,events});
}
const result={snapshotAt,root,runs};
fs.writeFileSync('/private/tmp/hypex-token-snapshot.json',JSON.stringify(result,null,2));
const sum = rs => ({runs:rs.length,known:rs.filter(x=>x.usage).length,terminal:rs.filter(x=>x.usageSource==='terminal').length,promptChars:rs.reduce((n,r)=>n+r.promptChars,0),input:rs.reduce((n,r)=>n+(r.input||0),0),cache:rs.reduce((n,r)=>n+(r.cache||0),0),creation:rs.reduce((n,r)=>n+(r.creation||0),0),fresh:rs.reduce((n,r)=>n+(r.fresh||0),0),output:rs.reduce((n,r)=>n+(r.output||0),0),total:rs.reduce((n,r)=>n+(r.total||0),0)});
console.log('SNAPSHOT',snapshotAt,'TOTAL',sum(runs));
for (const key of ['kind','role','category']) for(const v of [...new Set(runs.map(r=>r[key]))]) console.log(key,v,sum(runs.filter(r=>r[key]===v)));
for (const r of runs) console.log(JSON.stringify({...r,sections:undefined,events:undefined}));
```
