# T-155 · QA tích hợp cầu nối Drive

Ngày 12/12/2026, lượt R-362. Chromium trên Hypexus `0.1.0`, bản `f2a48e9` có T-185, đạt **6/6 ca**, 0 lỗi, 0 bỏ qua. T-157 và T-158 ở trạng thái `done` trước khi gửi shard `1/1`. Tất cả luồng Drive chạy với dữ liệu giả, thư mục tạm và HQ fixture trên cổng riêng.

## Phiên bản và nguồn ảnh

| Thành phần | Giá trị |
| --- | --- |
| Job HQ ghi ảnh | `b58c359c-b61f-48ad-8503-c6ad0075caaa` |
| SHA-256 cây nguồn khi gửi job | `d79e7c18752fc1d219812a88ef5b8a9fb8726fc7a97e469885df5188778ac052` |
| SHA-256 `tests/e2e/drive.spec.ts` | `af01ac785de6899376011fb4a1c4c1d50a8276390556dcc0192b1b310225e664` |
| Môi trường | macOS, Node `24.22.2`, Playwright `1.56.1`, Chromium `141.0.7390.37` (revision `1194`) |
| Build văn phòng 3D của job | Next.js `16.4.6`, webpack, `BUILD_ID` `9vmNKdzx9BrxvQBC59ax1` |

Log và báo cáo Playwright của job ghi đủ 6 ca đạt trong 25,7 giây. HQ đánh dấu job `stale` vì cây băm bao gồm tệp tạm được unit test tạo trong lúc Chromium chạy. Sau khi dọn tệp tạm, hàm băm của HQ trả về đúng SHA-256 ban đầu. Tệp báo cáo và ảnh cũng thuộc cây băm, nên shard xác minh cuối được gửi sau khi lưu bằng chứng. ID, SHA-256 cây nguồn sau khi lưu và trạng thái shard cuối được ghi trong bàn giao HQ của T-155.

## Lệnh và kết quả

| Lệnh | Kết quả |
| --- | --- |
| `hq task show T-157` và `hq task show T-158` | Cả hai thoát `0`, trạng thái `done` |
| `hq verify e2e --spec tests/e2e/drive.spec.ts` | CLI thoát `0`. Playwright ghi 6 đạt, 0 lỗi, 0 bỏ qua trong job ghi ảnh. |
| `node --test test/hq-drive*.test.mjs` | Thoát `0`, 45 đạt, 0 lỗi, 0 bỏ qua |
| `npx eslint tests/e2e/drive.spec.ts` | Thoát `0` |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | Thoát `0`, 606 đạt, 0 lỗi, 1 bỏ qua |
| `npx eslint .` | Thoát `0` |
| `npm run build -- --webpack` qua hàng đợi HQ | Đạt, gồm biên dịch, kiểm tra TypeScript và dựng 10 trang. |

Các lệnh Node và npm dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`. Unit dùng `TMPDIR` dưới `qa/t-78-drive-e2e/` và thư mục tạm đã được dọn. Hàng đợi đặt `OFFICE_DIST_DIR` thành `.next-verify-t-155-d79e7c18752fc1d219812a88ef5b8a9fb8726fc7a97e469885df5188778ac052`. Tên thư mục theo SHA kích hoạt bản sao `tsconfig` của repository và giữ cấu hình gốc ngoài phạm vi ghi của ticket.

## Đối chiếu sáu ca

| Ca | Quan sát và kiểm tra đã đạt |
| --- | --- |
| 1 · Cài đặt và trạng thái | Ảnh `01` hiển thị đường dẫn `Drive của tôi/Hypexus-Bridge`, cầu nối bật và chỉ dự án `du-an-drive` được chọn. POST lưu đúng cấu hình. Ảnh `02` hiển thị đồng bộ cuối `23:01:33` ngày `12/12/2026`, 0 tệp chờ và nút mở thư mục. API trả cùng trạng thái, thời điểm hợp lệ và trường lỗi rỗng. |
| 2 · Lọc bản xuất | Kiểm tra trên đĩa xác nhận chỉ xuất Markdown của dự án được chọn, giữ nội dung tiếng Việt và loại mẫu giả của khóa, PIN, SQL, mã nguồn và đường dẫn cấm. |
| 3 · Trả lời và kế hoạch | Ảnh `03` và `04` lần lượt hiển thị 2 và 0 tệp chờ sau hai lượt quét. Kiểm thử xác nhận `L-1` vào lịch sử, `T-1` về trạng thái chờ làm, tệp được lưu vào thư mục đã xử lý và kế hoạch tạo đúng một vé CTO `T-2`. |
| 4 · Phản hồi chung | Ảnh `05` hiển thị đúng một thẻ CTO `T-3` ở cột **Cần bạn**. Kiểm thử xác nhận chuyển tệp hợp lệ vào `hoi/da-giao/`, từ chối slug sai và không tạo vé trùng khi thả lại. |
| 5 · Yêu cầu và kết quả rà soát | Kiểm thử xác nhận giữ bản nháp qua SSE và polling, từ chối diff không hợp lệ hoặc chứa nội dung cấm, trả `200` cùng mã `R-<uuid>` và tạo `duyet/R-<uuid>.md` bất biến. Ảnh `06` dừng ở phần biểu mẫu và vùng kết quả nằm dưới khung ảnh. Assertion giao diện đã xác nhận mã review và đường dẫn kết quả. Ảnh `07` hiển thị đúng một vé mới `T-4` giao CTO cho `T-1`. Kiểm thử xác nhận phản hồi khớp mã được đưa vào `hoi/da-giao/`, mã lạ và bản sửa gửi lại không tạo thêm vé. |
| 6 · Đổi gốc Unicode NFD/NFC | Ảnh `08` hiển thị gốc `Drive mới kiểm thử/Hypexus-Bridge`, đồng bộ cuối `23:01:54` và 0 tệp chờ. Kiểm thử xác nhận lưu và đọc lại dạng NFD, xuất Markdown tại gốc mới, giữ danh sách dự án đã chọn và nhập phản hồi tại gốc đó đúng một lần. |

## Ảnh fixture và SHA-256

Tám ảnh PNG đều có kích thước 1440 × 900. SHA-256 của từng bản sao khớp ảnh gốc của job HQ.

| Ảnh | SHA-256 |
| --- | --- |
| [01-settings-drive-unicode.png](luot-b58c359c/01-settings-drive-unicode.png) | `0e370bf275893633d1dc364033bad6b18f277a4b635a3721e8471057c1062d98` |
| [02-lookups-drive-status.png](luot-b58c359c/02-lookups-drive-status.png) | `f57e60fa01e47554d2517f41a2a2cd547f274dbda23ef4949635fd9b5750a06e` |
| [03-lookups-pending-files.png](luot-b58c359c/03-lookups-pending-files.png) | `66a99e05a02283e5d35fc8d0b1c9932f7379546b14f4cb3248deac81eaede8a4` |
| [04-lookups-after-import.png](luot-b58c359c/04-lookups-after-import.png) | `57f2e263ec1f15d4800c680880e87b81f46c68a3ae2c5b9d4e42681d254e173d` |
| [05-tickets-phan-hoi-demo.png](luot-b58c359c/05-tickets-phan-hoi-demo.png) | `1f9ed738aa9be34fca9cbfa4ddf50314747ba7355e3920b848fcdbc608d6e425` |
| [06-lookups-review-sent.png](luot-b58c359c/06-lookups-review-sent.png) | `36fdc14e5077fdf116201d4e6e30e1a914176fc5ab17a57c66672bbecdc670a4` |
| [07-tickets-review-imported.png](luot-b58c359c/07-tickets-review-imported.png) | `13c237f659ab627e23545f384a93f40c205d8dd5e3dabcd3106fa00feb6be276` |
| [08-lookups-unicode-new-root.png](luot-b58c359c/08-lookups-unicode-new-root.png) | `69516f822388d87fd6ec743285bd5a75eedd5b689bd0dc6d0966235208a24747` |
