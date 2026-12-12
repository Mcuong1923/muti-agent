# T-115 R-231 — Kiểm toàn dự án tích hợp T-103 A–G

Đã hoàn thành kiểm tra trên worktree T-115 bằng Node v24.22.2, macOS. **796/796 tệp khớp bản tích hợp công khai `066d9172da8837a51d84461eca765ac347d99e58`**, có đủ T-112/T-114, chưa có T-141. Không sửa mã nguồn, không chạy git, push, CI hoặc khởi động lại server. Chỉ thêm bằng chứng trong `qa/t-115-r231/` và đầu ra kiểm tra trong `.next-verify/`; giữ các vùng cấm.

## Kết quả lệnh

| Lệnh | Exit | Kết quả |
| --- | ---: | --- |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | 0 | 479 tests, 478 pass, 1 skip Windows native, 0 fail/cancelled/todo; 20.266 giây |
| `npx eslint .` | 0 | Không có lỗi hoặc cảnh báo |
| `node scripts/module-map.mjs --check` | 0 | `Module map is up to date.` |
| `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack` | 0 | Next.js 16.4.6 webpack, TypeScript và 10/10 trang đạt |
| `node scripts/hq-simulate.mjs` | 0 | 20 vé/lượt, 40/40 fixture fake-agent đạt; khớp báo cáo T-111 |

Build cuối có `BUILD_ID=EXbdK9V0C7Zre1x8oEd-7`. Log tương ứng: `unit-tests.log`, `eslint.log`, `module-map.log`, `build.log`, `simulation.log`; JSON thô: `simulation.json`.

Mọi lệnh dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`. Bộ test và mô phỏng dùng `NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost`; thư mục tạm là `$PWD/.next-verify/cache/t-115-r231/tmp`. Build dùng `env -u TURBOPACK` vì phiên kế thừa `TURBOPACK=auto` làm lượt đầu thoát 1 với thông báo `Multiple bundler flags set: TURBOPACK=auto, --webpack.` Không sửa cấu hình để xử lý biến môi trường này.

Log đầu được đặt trong `.next-verify/t-115-r231/` và bị quá trình build dọn đầu ra. Đã chạy lại toàn bộ năm lệnh, lưu log cuối ngoài dist tại thư mục báo cáo này. Không tự xóa `.next-verify`.

## Phiên bản và SHA-256

`source-before.json` và `source-after.json` chứa cùng 796 tệp, không khác hash nào trong lượt kiểm cuối. Manifest bao gồm mã, test, cấu hình và tài liệu; loại `.git`, `node_modules`, `data`, các thư mục `.next*`, bằng chứng của chính T-115 và `next-env.d.ts` do Next sinh. Baseline được tạo lại sau lượt build đầu, trước khi chạy lại toàn bộ năm lệnh có log bền.

Hai tệp bảo vệ T-102 khớp báo cáo QA T-114 và giữ nguyên trước/sau:

- `server/hq/git.mjs`: `f0dd6de80c900992b69cb3df75afbcc3e60c159d13c63bd205e07bc0d6254c59`.
- `test/hq-windows-paths.test.mjs`: `cdc5c396746da3067b9a67b1b2a2f4c9af519f046b20ffbb7783f856cc81c7f0`.
- `tsconfig.json` giữ hash `17af2672b79f270bcf558f7830a47d1fe822f76c98afc78c61cad74fe9b7ac6e`.

`evidence-comparison.json` ghi 17 phép đối chiếu trực tiếp: 14 khớp, 3 khác bằng chứng cũ:

- Khớp báo cáo T-104, bốn tệp metrics/UI/test của T-104, tài liệu mô phỏng T-111, báo cáo và năm ảnh QA T-114, hai tệp bảo vệ T-102.
- `server/hq/api.mjs` hiện `053488675f8990454035e4e2335621f74de46cd011e93f939289376400d192f1` và `server/hq/ui/app.js` hiện `12b1287d9c4cec072bb513a4cf6748366a6f83732f27589119285a4d25b8f461` khác bản T-104. QA T-114 đã ghi nhận hai cập nhật tích hợp với các tiền tố tương ứng; báo cáo QA không cung cấp hash đầy đủ mới.
- `test/hq-gate-flow.test.mjs` hiện `72cea29b51b28b3b9494d50273103ceddfb44ae2b7aad85eb6729122e64de1ed`, khác bằng chứng T-107/T-114 `6a37e8b56e22f38f8fb3b92a100550102573e9b9350f4d1d4c798463ae1d1b4e`. T-135 R-222 có phạm vi sửa chính tệp này và checkpoint sửa test phụ thuộc thứ tự stdout/stderr, được commander duyệt 19:44:19 và gộp 19:44:20. `server/hq/gate.mjs` hiện `7be5246e7580f8180bded4160a76a5c60eefef6b0a9e4f36e8c0ac80072cf7d9`; comment hash trong test là bản T-107 cũ. Lead xác nhận SHA mới tại M-595; hai tệp đều khớp blob công khai của bản tích hợp chỉ định. Hợp đồng và lịch sử T-135 được lưu tại `T-135-contract.txt`; không tuyên bố đã khôi phục báo cáo T-135 gốc.

Không tìm thấy năm báo cáo gốc dưới đây trong worktree hoặc thư mục HQ gốc; các worktree phụ thuộc đã được dọn. Lead xác nhận M-591 rằng hồ sơ T-94 cũng không có chúng, yêu cầu ghi rõ giới hạn khi bàn giao:

| Ticket | Báo cáo thiếu | SHA-256 đã khai báo trong T-103 |
| --- | --- | --- |
| T-105 | `.next-verify/cache/t-105-r194/report.json` | `a6dfa32778b5d966d2511b2f34dd55e3782fc06bdbbae338bdd7b937c7c08603` |
| T-106 | `.next-verify/t-106-report.json` | `106d20bcd5ee23cefc60a63a8666547a4914a7afae54deb386707ad4c8e4fc1a` |
| T-108 | `.next-verify/t-108-r183-report.json` | `710ad6dc9029f19993fcb62eedaa2c7b96e819323a04601fe7c207244116eb68` |
| T-110 | `.next-verify/T-110-report.json` | `ced1a6d8c5265300932a75d4c125f9f0eee1f6e20613dffe505f302b2f0deab5` |
| T-112 | `.next-verify/T-112-report.json` | `61678c0cfd57a615091282e0bd15a4d03bedab7816bfc2bfe8c3d5c14af2216b` |

Vì vậy, kết quả này xác nhận hành vi của bản tích hợp hiện tại qua kiểm lại toàn bộ và manifest mới; không xác nhận đầy đủ SHA-256 từng tệp so với mọi báo cáo gốc đã mất. Đã báo Lead M-579/M-582/M-592/M-594, hỏi tác giả T-135 tại M-587. Không tự coi thiếu bằng chứng là đã khớp.

## Đối chiếu đúng bản tích hợp công khai

Đã dùng `gh api` chỉ đọc trên `Mcuong1923/muti-agent`. Tự tính SHA-1 theo định dạng blob (`blob <độ dài>\0<nội dung>`) để nối nội dung công khai với SHA-256 của manifest đã kiểm, không chạy lệnh git. Các cây trả về đều không bị cắt.

| Ref kiểm | Blob công khai | Kết quả |
| --- | ---: | --- |
| `bfa0d4448c6adca5ca96efb4559b1c9542a4e67d` (M-595) | 796 | 793 khớp; 3 tệp đã cập nhật bởi T-141 |
| `e984416073ee6872ed3d9555b64eee85550312a0` (M-599) | 789 | 789 khớp; thiếu test T-112 và 6 tệp bằng chứng QA T-114 |
| **`066d9172da8837a51d84461eca765ac347d99e58`** (first-parent của merge T-141) | **796** | **796 blob khớp; 796 SHA-256 khớp manifest đã kiểm; không tệp dư/thiếu** |

Xác nhận cuối qua assertion thoát 0, lưu tại `verified-tree.json` và `verified-comparison.json`. API commit `bfa0d444...` xác nhận thông điệp gộp T-141, first-parent `066d9172...`, chỉ thay đổi ba tệp dưới; lưu tại `integration-commit.json`. Bản đúng có đủ T-112/T-114 và chưa có T-141. Kết quả đã gửi Lead M-606. Không khẳng định đã kiểm bản HEAD mới sau T-141.

Ba tệp bản T-115 đã kiểm, khác HEAD công khai sau T-141:

| Tệp | SHA-256 bản cục bộ đã kiểm |
| --- | --- |
| `server/hq/verify.mjs` | `b8a3b119396b7391e62736669eb436b0c897c0785f4bfd16b476223c70846489` |
| `test/hq-lanes.test.mjs` | `99d7fa6619609ba0dcb1c50bc85258ccac78b7fbccf71657913445d73f71e080` |
| `test/hq-watchdog.test.mjs` | `1142241e07463169d54b84418b8f1a3c0b3f734aa3449eb3a5a4f4e4228b5130` |

T-141 sửa retry cổng EACCES/EADDRINUSE và thời hạn watchdog Windows, được commander duyệt/gộp 19:52:58. Baseline T-115 được lập 19:52:44, trước lúc gộp; mã cục bộ chưa có các sửa đổi T-141. Lịch sử lưu tại `T-141-contract.txt`.

Giữ các log đối chiếu mốc không khớp để truy xuất. Đã đính chính với Lead: M-597 quy sai chiều khác biệt T-141; M-601 gửi tóm tắt 796 trước khi đọc kết quả assertion thực tế 789 của mốc e984. M-603 sửa ngay số liệu; M-606 chỉ báo đạt sau assertion 796/796 thoát 0 tại mốc đúng 066d9172. Báo cáo này dùng kết quả cuối đã xác minh.

## Mô phỏng so với T-111

`simulation-comparison.json` đối chiếu toàn bộ số liệu công bố trong `docs/hq-simulation.md` (SHA-256 `deb79dff1988a75d92055e2572eee9dd7f2842a3bd46b09ef769193c2051fae4`). Hai lượt dùng cùng tải 20 vé và mỗi lượt có 20/20 tiến trình fake-agent đạt.

| Chỉ số | Trước | Sau |
| --- | ---: | ---: |
| Phút đợt | 115 | 84 |
| Phút agent | 400 | 330 |
| Ghế bận trung bình / 7 | 3,4783 | 3,9286 |
| Phút máy | 0 | 44 |
| Review: chờ / thực hiện, phút | 31 / 48 | 18 / 8 |
| Vé được review / chờ trung bình, phút | 20 / 1,55 | 4 / 4,5 |
| Lượt cổng / phút máy của cổng | 0 / 0 | 24 / 24 |
| Lỗi cổng bắt phải sửa | 0 | 4 |
| Vé bị reviewer trả lại | 4/20 (20%) | 0/20 (0%) |
| Phút theo vai trò | dev 312, lead 48, tester 40 | dev 312, reviewer 8, tester 10 |

Chưa đạt mục tiêu 60–70 phút và trên 5/7 ghế. Review thực hiện 8 phút đạt dưới 15, nhưng tổng chờ review 18 phút vượt 15 nếu mục tiêu áp dụng cho chờ. Tỷ lệ reviewer trả lại 0% đạt dưới 15%; vẫn có bốn lỗi phải sửa do cổng bắt. Fixture và lịch logic không chứng minh hiệu suất engine thực; test tích hợp T-112 được chạy trong toàn suite hiện tại.

## Bàn giao

Đã hoàn tất kiểm bản tích hợp **066d9172...**, chưa có T-141, với giới hạn không khôi phục được năm báo cáo gốc. T-103 chưa đủ điều kiện nghiệm thu tổng: mô phỏng chưa đạt hai mục tiêu chính và chưa xác nhận CI ba hệ điều hành cho đúng bản cuối sau T-141. Lead tổng hợp sau QA bản mới theo M-599. Không tự kích hoạt CI hay triển khai production.
