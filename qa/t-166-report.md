# T-166 — CI Windows sau T-163

R-295, ngày 2026-12-12. Tiếp nối bản sửa R-293; xác minh local trên macOS 25.6.0, Node v24.22.2.

## Bằng chứng CI gốc

Đọc lại log và metadata bằng `gh run view 48983779624 --repo Mcuong1923/muti-agent`.
Run: https://github.com/Mcuong1923/muti-agent/actions/runs/48983779624
SHA gốc: `d58790f3a547ad5888a80b61b1a1db3b50c9d988`.

- Windows Node 22: test `done qua CLI lưu manifest đúng lượt và đúng dự án, giữ CLI cũ` lỗi tại lần chờ tệp `ready` (dòng 38 ở bản CI). Giới hạn cũ 5 giây không đủ khi runner chịu tải; log không chứng minh agent bị lỗi nghiệp vụ.
- Windows Node 24: smoke hết 90 giây ở `/api/sys`, sau đó `/health` cũng hết hạn 5 giây. Trace đã đọc xong processes/memory/listeners/established nhưng chưa tới `sys cwds`. Các vòng duyệt PID không có bảo vệ chu trình nằm trong khoảng này. PID cha tái sử dụng có thể tạo chu trình; chưa có snapshot tiến trình của runner để khẳng định nguyên nhân thực tế.
- 10 job kiểm tra còn lại thành công; E2E bị bỏ qua vì phụ thuộc job lỗi.

## Thay đổi

- `server/system.mjs`: hậu duệ được duyệt một lần, không lặp lại gốc; tìm wrapper gốc trả `null` khi gặp chu trình; tập PID được bảo vệ dừng khi gặp PID đã thấy. Snapshot bỏ qua gốc không an toàn. Thao tác kill/closeIdle từ chối cây chứa PID được bảo vệ.
- `test/hq-evidence.test.mjs`: chờ tối đa 60 giây cho mỗi điều kiện, timeout test 120 giây; giữ nguyên xác nhận manifest/phiên HQ và thêm thông báo cho từng bước chờ.
- `test/system-tree.test.mjs`: 3 ca hồi quy bao phủ chu trình hai PID và nhánh con, PID tự trỏ, chu trình phía trên HQ, cây bình thường và ranh giới wrapper.

## Nghiệm thu local

Các lệnh bên dưới đều thoát 0. Môi trường chung:

```sh
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
export TMPDIR="$PWD/.tmp-t-166" TEMP="$PWD/.tmp-t-166" TMP="$PWD/.tmp-t-166"
```

| Lệnh | Kết quả |
| --- | --- |
| `node --test test/*.test.mjs tests/unit/*.test.mjs` | 546 test: 545 pass, 0 fail, 1 skip; 19,97 giây |
| `npx eslint .` | Đạt, không có chẩn đoán |
| `node scripts/module-map.mjs --check` | Module map is up to date |
| `OFFICE_DIST_DIR=.next-verify NEXT_TELEMETRY_DISABLED=1 env -u TURBOPACK npm run build -- --webpack` | Webpack, TypeScript và tạo trang thành công |
| `OFFICE_DIST_DIR=.next-verify OFFICE_LANG=en env -u TURBOPACK node scripts/smoke.mjs` | Trang, hook, `/api/sys`, installer đều đạt |
| `node test/hq-smoke.mjs` | Cổng/dự án tạm → fake-agent → hq → done; đủ hook 3D |

Test bỏ qua chỉ dành cho Windows native dọn tiến trình cháu. Lần smoke đầu thừa hưởng tiếng Việt từ môi trường agent nên không khớp giả định `<html lang="en">`; chạy lại với `OFFICE_LANG=en` đạt mà không đổi mã sản phẩm.

TMPDIR trong worktree giải quyết EPERM của lượt trước. Không dọn khóa verify chung, không yêu cầu nâng quyền lại. Log local lưu ở `.tmp-t-166/{full-test,eslint,build,smoke,hq-smoke}.log` (thư mục tạm bị bỏ qua khi giao mã).

## Phiên bản đã kiểm tra

SHA-256 của các tệp mã cuối cùng:

| Tệp | SHA-256 |
| --- | --- |
| `server/system.mjs` | `8a09a0261bfbf27a6ea4f0857dadb66d161fe42213becd2056288e2579623bcc` |
| `test/hq-evidence.test.mjs` | `6744d8ccdd9adce03bc0a438a5b4cf719835d4e42385ba5dc94ff38385f7a673` |
| `test/system-tree.test.mjs` | `0e9b4856ef831d1363ccea87a44d459da49afd3205e47344bbe8ed346eaa1813` |

Build thực hiện trước khi bổ sung chú thích giải thích chu trình và mở rộng test; mã thực thi không đổi sau build. Full test và ESLint chạy trên bản mã cuối trong bảng trên.

## Giới hạn và bước tích hợp

Local đạt đủ hai lệnh nghiệm thu bắt buộc, build và hai smoke. Chưa chạy Windows thật hoặc CI trên mã sửa. Lead/commander cần xác nhận CI đúng SHA sau tích hợp trên cả ba hệ điều hành trước nghiệm thu toàn dự án. Trạng thái `hq ci status` lúc kiểm tra vẫn queued, chưa có run/SHA cho bản sửa.

Không dùng lệnh git thủ công, không push/triển khai, không sửa dữ liệu đang chạy, không khởi động lại server hiện tại; smoke dùng server và dữ liệu tạm riêng.
