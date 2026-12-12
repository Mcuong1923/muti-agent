# Quy trình chuẩn Hypexus v4: đúng người, đúng việc, ít token, không treo

Áp dụng từ 13/12/2026. Dựa trên số liệu thật: 300 lượt chạy, 193 vé.
Người duyệt quy trình: CEO. Người thực thi: lead GPT-6.3-Astra.

## 1. Năm nguyên tắc

1. **Chọn model rẻ nhất mà làm được việc.** Chỉ nâng lên model mạnh hơn khi vé bị trả lại 2 lần.
2. **Mức suy luận mặc định là `medium`.** Chỉ lead, logic server khó và CI/Windows dùng `high`.
3. **Mỗi vé có cỡ S/M/L và ngân sách token tương ứng.** Vượt ngân sách thì dừng, bàn giao gọn, rồi làm tiếp. Không để chạy dài.
4. **Bằng chứng chỉ là kết quả của lệnh nghiệm thu.** Không log, không ảnh (trừ vé giao diện), không SHA-256, không chạy lại toàn bộ test khi cổng kiểm tra đã chạy.
5. **Không thăm dò, không chờ trong lượt.** Hệ thống tự đánh thức. Lỗi môi trường thì báo một lần, không lặp lại.

## 2. Bảng phân việc

| Loại việc | Giao chính | Dự phòng | Suy luận | Cỡ thường gặp |
|---|---|---|---|---|
| Điều phối, chia vé, tổng hợp vé cha | `gpt-6-3-astra` | `sol-lead` | high | — |
| Logic server khó, engine, sửa vé bị trả lại | `sol-lead` (GPT-6.2 Sol) | `gpt-6-1-sol` | high | M/L |
| CI, Windows, E2E, môi trường, git | `gpt-6-1-sol` | `sol-lead` | high | M |
| Giao diện, đọc ảnh, việc nhỏ có tiêu chí rõ | `gpt-6-1-terra` | `gemini-4-neon` | medium | S |
| Code vừa khi Codex bận | `gemini-4-neon` (medium) | `gpt-6-1-terra` | medium | S/M |
| QA ngoài sandbox (Chromium, Drive thật, chạy tay) | `gemini-4-hydrogen` (medium) | `gpt-6-1-sol` | medium | S |
| Review bảo mật, quyết định khó | `gemini-4-carbon-high` | `agy-opus-5-5` | high | S |
| Review ngắn, terminal, config | `agy-sonnet-5-5` | `gemini-4-neon` | — | S |
| Review rủi ro cao (auth, dữ liệu, push) | `agy-opus-5-5` | `gemini-4-carbon-high` | — | S |
| Tài liệu, BA, mô tả yêu cầu | `gemini-4-carbon-low` | `gemini-4-neon` | low | S |
| **Không giao** | Claude Code trực tiếp, `gpt-6-2-astra` (tắt theo yêu cầu người dùng), `codex` và `antigravity` (agent chung, không đặt model) | | | |

Ghi chú về hạn mức:
- Opus và Sonnet dùng chung nhóm hạn mức Claude/GPT của Antigravity, mà nhóm này rất nhỏ (khoảng 2 lượt/tuần). Chỉ dùng cho review.
- Khi một nhóm hết hạn mức, chuyển sang dự phòng ngay.

**Nâng cấp khi bị trả lại 2 lần:** Terra hoặc Neon → `sol-lead`. `sol-lead` → `gpt-6-3-astra`. Khi đổi người, ghi rõ lý do bị trả lại vào `note`.

## 3. Tiêu chí token

### Ngân sách mỗi lượt
Đếm token đầu vào, tính cả cache, vì Codex gửi lại ngữ cảnh ở mỗi bước.

| Cỡ / loại lượt | Ví dụ | Ngân sách | Vượt 1× | Vượt 2× |
|---|---|---:|---|---|
| Tin nhắn | Trả lời, chuyển tiếp | 150k | cảnh báo | dừng |
| Tổng hợp / điều phối | Lead tổng hợp vé cha | 600k | dừng, bàn giao | — |
| S | Sửa 1–2 tệp, test sẵn có | 1,5M | dừng, bàn giao | báo lead |
| M | 3–5 tệp, thêm test | 3M | dừng, bàn giao | báo lead |
| L | Nhiều module, đổi kiến trúc | 6M | dừng, bàn giao | lead chia nhỏ vé |
| Review | Chỉ đọc diff | 500k | dừng | — |

### Chấm hiệu quả từng agent
Tính lại sau mỗi 50 lượt và hiển thị cho lead.

| Chỉ số | Xanh | Vàng | Đỏ |
|---|---|---|---|
| Token đầu vào / vé xong | ≤ ngân sách theo cỡ | ≤ 1,5× | > 1,5× |
| Tỉ lệ bị trả lại | ≤ 15% | ≤ 30% | > 30% |
| Phút / lượt | ≤ 8 | ≤ 15 | > 15 |
| Dừng nhầm (S3) + bị chặn commit / 20 lượt | 0–1 | 2–3 | > 3 |
| Lỗi hạn mức / 20 lượt | 0 | 1 | ≥ 2 |

Hai chỉ số liên tiếp ở mức đỏ: lead ngừng giao loại việc đó cho agent này và chuyển sang dự phòng trong bảng phân việc.

## 4. Tiêu chuẩn một vé

Mỗi vé phải có đủ:
- **Tiêu đề và cỡ:** S, M hoặc L.
- **Phạm vi hẹp:** liệt kê tệp hoặc thư mục cụ thể. **Cấm dùng `**`.**
- **Lệnh nghiệm thu chính xác,** ví dụ `node --test test/x.test.mjs` cộng `npx eslint <tệp>`.
- **`dependsOn`** khi phạm vi trùng với vé khác đang mở.
- Không có lệnh nghiệm thu thì không giao.

## 5. Luồng chạy

1. **Lead chia vé** theo bảng ở mục 2, ghi đủ các mục ở mục 4.
2. **Dev làm và tự kiểm tra:** chạy đúng lệnh nghiệm thu, dọn tệp tạm, rồi `hq done` với tóm tắt tối đa 5 dòng gồm số đạt/lỗi.
3. **Cổng kiểm tra tự động** chạy lệnh nghiệm thu. Lỗi thì trả lại ngay, không cần review.
4. **Review chéo:** một người, khác hãng hoặc khác model, chỉ đọc diff. Chỉ trả lại khi có lỗi cụ thể, ghi tệp và dòng.
5. **Tự gộp** vào `hq/integration`. CI chạy theo đợt.
6. **CEO chỉ nghiệm thu vé cha** và vé có dấu hiệu bất thường (vé đỏ, bị trả lại 2 lần, có thay đổi bảo mật). Vé con đã qua cổng thì CEO không kiểm lại.

### Các bước bỏ để tiết kiệm token
- CEO kiểm lại từng vé con.
- Reviewer chạy lại toàn bộ test hoặc build.
- Vé "kiểm lại" hoặc "kiểm CI" riêng.
- Log, ảnh, SHA-256 trong commit.
- Lead đọc lại toàn bộ bằng chứng khi tổng hợp. Chỉ đọc tóm tắt vé con.
- Vé sửa CI trùng lặp. Mỗi lần CI lỗi chỉ được có một vé sửa.
- Lead chờ trong lượt hoặc nhắn hỏi tiến độ.

## 6. Chống treo

| Dấu hiệu | Cách xử lý |
|---|---|
| Im lặng hoặc quá giờ (S1/S2) | Dừng, bàn giao, chạy lại một lần. Lần hai thì đổi agent |
| Lỗi môi trường: khóa verify đang bận, `fetch failed`, gọi sai lệnh `bin/hq` | **Tự thử lại có giãn cách** (1, rồi 3, rồi 10 phút). Không tính là lặp lỗi S3. Sau 3 lần mới chặn |
| Lặp cùng một lỗi code (S3) | Chặn, ghi lỗi. Lead đổi cách làm hoặc đổi agent |
| Hết hạn mức (S4) | Chuyển sang nhóm hạn mức hoặc agent dự phòng ngay |
| Bị chặn commit vì tệp tạm | **Hệ thống tự dọn** các mẫu tệp tạm đã biết. Riêng tệp chứa thông tin đăng nhập vẫn chặn |
| Bị chặn 2 lần cùng một nguyên nhân | Lead đổi sang model khác hãng |
