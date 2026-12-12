# Bằng chứng T-104

- Settings: kiểm tra `ciAutoPush` trước khi thay đổi các cài đặt; hỗ trợ tự động, bật và tắt.
- Metrics: khoảng đang mở và mẫu số thời gian không tính tương lai; hỗ trợ mốc bắt đầu 0 ms.
- Giao diện: chỉ áp dụng phản hồi hoặc lỗi của lượt tải hiệu suất mới nhất.
- Node v24.22.2: `node --test test/hq-metrics.test.mjs test/hq-ui.test.mjs test/hq-i18n.test.mjs`: 15 đạt.
- `TMPDIR=$PWD/.next-verify/cache node --test test/*.test.mjs tests/unit/*.test.mjs`: 328 đạt, 1 bỏ qua, 0 lỗi.
- `npx eslint .` và `node scripts/module-map.mjs --check`: đạt.
- Bỏ `TURBOPACK`, chạy `OFFICE_DIST_DIR=.next-verify npm run build -- --webpack`: đạt.
- Chưa đối chiếu ảnh responsive trên bản server mới; QA T-114 thực hiện sau tích hợp. Không khởi động lại server.

SHA-256 các tệp đã kiểm tra:

```
b6ac675b745afaf201c9b90ef54df377705f3da8cd2d24db19ced26337c69653  server/hq/api.mjs
ead996f1e5d0eb00dcb1a18c13a674aefbaf90ea3401ec5db7548cde43790734  server/hq/metrics.mjs
89ccb8a9215a18e4ac0a7806dcc10169b4acfb3b8c23d42f0eb143386d6c5644  server/hq/ui/app.js
45916d1f2dcf9076b80156446ba33dc117b52aba63a8c088aa7859b1aa806f28  server/hq/ui/metrics-ui.js
4313c73846b0716b73795d0e99c1d15d456b79b35b165dc19735d20565ccd06d  test/hq-metrics.test.mjs
2fe6254ea8c953bd555a83e9f2658f538d1ec56c5aace14232d6dddd9c8f46d5  test/hq-ui.test.mjs
```
