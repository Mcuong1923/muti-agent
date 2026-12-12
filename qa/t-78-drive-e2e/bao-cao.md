# T-155 · QA tích hợp cầu nối Drive

Ngày 12/12/2026, lượt R-355. T-157 và T-158 đều ở trạng thái `done` trước khi gửi Chromium. Kết quả nghiệm thu E2E **chưa đạt**. Trong 6 ca, 3 đạt, 1 lỗi và 2 bị bỏ qua do bộ ca chạy tuần tự.

## Phiên bản đã kiểm tra

| Thành phần | Phiên bản hoặc định danh |
| --- | --- |
| Hypexus | `0.1.0` |
| SHA-256 nguồn do hàng đợi HQ ghi nhận | `644c2fba903aaaf50a4c1d5780a11bf361550d7c09abb0c18812c4caa787b367` |
| SHA-256 riêng của `tests/e2e/drive.spec.ts` | `e549a91417b6e08eb18259acad295e50c67cda55d99f0293f715d894e3267206` |
| Node dùng cho unit và ESLint | `24.22.2` |
| Trình chạy E2E | Playwright `1.56.1`, Chromium trên macOS. Phiên bản Chromium đi kèm Playwright là `141.0.7390.37`, revision `1194`. |
| Bản build văn phòng 3D | Next.js `16.4.6` (webpack), `BUILD_ID` `vXEIJanOvZaU7P0pFfvtk` |

## Lệnh và kết quả

| Lệnh | Kết quả |
| --- | --- |
| `hq task show T-157 --full` và `hq task show T-158 --full` | Cả hai thoát `0`, trạng thái `done` |
| `hq verify e2e --spec tests/e2e/drive.spec.ts` | CLI nhận vào hàng đợi. Job `11aadfb6-1185-4206-940b-6a6303940ed0`, shard `1/1`, tiến trình Playwright thoát `1`. Tệp `summary.json` và báo cáo Playwright đều ghi trạng thái lỗi. |
| `node --test test/hq-drive*.test.mjs` | Thoát `0`, 45 đạt, 0 lỗi, 0 bỏ qua |
| `npx eslint tests/e2e/drive.spec.ts` | Thoát `0` |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | Thoát `0`, 605 đạt, 0 lỗi, 1 bỏ qua trên macOS |
| `npx eslint .` | Thoát `0` |
| `npm run build -- --webpack` qua hàng đợi E2E | Đạt trên cùng SHA nguồn. Hàng đợi đặt `OFFICE_DIST_DIR` thành `.next-verify-t-155-644c2fba903aaaf50a4c1d5780a11bf361550d7c09abb0c18812c4caa787b367` và dùng bản sao `tsconfig` để giữ phạm vi ghi. |

Các lệnh Node và npm dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`. Hai lệnh unit chạy đạt với `TMPDIR` đặt vào thư mục tạm dưới `qa/t-78-drive-e2e/` sau khi sandbox từ chối `mkdtemp` ở thư mục tạm của macOS. Lần chạy ESLint toàn dự án đạt sau khi hoàn tất dọn thư mục tạm. Bản build được xác minh ở thư mục riêng do hàng đợi HQ chọn. Lệnh với đúng tên `OFFICE_DIST_DIR=.next-verify` còn chưa chạy vì Next.js có thể ghi lại `tsconfig.json` ở gốc worktree, ngoài phạm vi ticket.

## Đối chiếu sáu ca

| Ca | Kết quả | Đối chiếu |
| --- | --- | --- |
| 1 · Cài đặt và trạng thái | Đạt | Ảnh `01` cho thấy cầu nối bật, đường dẫn `Drive của tôi/Hypexus-Bridge` và chỉ `du-an-drive` được chọn. POST cài đặt trả `200` và lưu đúng danh sách. Ảnh `02` cho thấy trạng thái **Đang bật**, thời điểm đồng bộ cuối `22:53:16` và 0 tệp chờ. API khớp trạng thái, thời điểm là số và trường lỗi rỗng. |
| 2 · Lọc nội dung xuất | Đạt | Các kiểm tra trên đĩa xác nhận chỉ xuất Markdown của dự án được chọn, giữ văn bản tiếng Việt hữu ích và loại mẫu giả API key, PIN, SQL, mã nguồn và đường dẫn cấm. |
| 3 · Nhập trả lời và kế hoạch | Đạt | Ảnh `03` và `04` lần lượt hiển thị 2 và 0 tệp chờ. Assertion xác nhận trả lời `L-1` vào lịch sử, `T-1` về `todo`, tệp được lưu vào thư mục đã xử lý và kế hoạch tạo đúng một vé CTO `T-2`. |
| 4 · Nhập phản hồi chung | Lỗi ở kiểm tra giao diện | Assertion đã xác nhận đúng một vé CTO `T-3`, tệp hợp lệ được chuyển vào `hoi/da-giao/`, slug sai bị loại và thả lại nội dung không tạo vé thứ hai. Ảnh lỗi cho thấy `T-3` ở cột **Cần bạn**. Locator tìm đồng thời thẻ đó và nút thông báo mở cùng vé. |
| 5 · Gửi diff và nhập review | Bỏ qua sau lỗi ca 4 | Chưa xác minh tạo `duyet/R-<uuid>.md`, giữ bản xuất, hoặc nhập đúng một vé CTO từ kết quả review. |
| 6 · Chuyển gốc Drive Unicode NFD/NFC | Bỏ qua sau lỗi ca 4 | Ca 1 xác nhận hiển thị đường dẫn có dấu. Việc đổi sang gốc NFD và xuất, nhập ở gốc mới còn cần lượt E2E đạt. |

## Tái hiện lỗi

Chạy `hq verify e2e --spec tests/e2e/drive.spec.ts` trên bản nguồn nêu trên. Trong ca 4, sau khi nhập `hoi/phan-hoi-demo.md` và mở `/hq#tickets`, `tests/e2e/drive.spec.ts` dòng 422 gọi `toBeVisible()` với `[data-open="T-3"]`. Playwright báo `strict mode violation` vì có hai phần tử phù hợp. Kỳ vọng là xác nhận thẻ vé trong `#t-board`. Ca 5 cũng dùng locator toàn trang cho vé review nên cần đối chiếu khi sửa spec. Đã gửi bước tái hiện cho gpt-6-3-astra qua M-965.

## Ảnh fixture và SHA-256

Năm ảnh dưới đây đều có kích thước 1440 × 900. Bản sao trong `luot-11aadfb6/` đã được đối chiếu SHA-256 với tệp gốc do hàng đợi tạo.

| Ảnh | SHA-256 |
| --- | --- |
| [01-settings-drive-unicode.png](luot-11aadfb6/01-settings-drive-unicode.png) | `af1ec8cd6d941743057185e0c6c603cd62733b32440791285d69a968ffcb95a6` |
| [02-lookups-drive-status.png](luot-11aadfb6/02-lookups-drive-status.png) | `50199afabb67e802511489dd12e0c30008cc9153816b86452a53f7d0a0fcfc68` |
| [03-lookups-pending-files.png](luot-11aadfb6/03-lookups-pending-files.png) | `f89456b630d2d9770386ece1520f29cd1e6ec92c19d25109c26913ddf4177dba` |
| [04-lookups-after-import.png](luot-11aadfb6/04-lookups-after-import.png) | `77a94a1ce649c5563d9e77d99a37ea2584eff4e0dbd709796452de4245f64cad` |
| [test-failed-1.png](luot-11aadfb6/test-failed-1.png) | `c9a2c7e4ca9d329cbd703476687ee6bf45c3aff13fbad2ec3cfbfdda94b6bb6a` |
