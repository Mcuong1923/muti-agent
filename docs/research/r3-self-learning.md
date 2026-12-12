# R3 · Agent tự học từ lịch sử vé (T-213)

## 1. Bài toán, ràng buộc Hypexus & cơ chế tự chỉnh bảng phân việc
- **Hiện trạng HQ (300 lượt gần nhất)**: Lead Astra 4,7M token/vé (tổng hợp 987k); Terra 0,9M/vé (trả lại 23%); Sol 2,7M/vé (trả lại 37%); Gemini Hydrogen 10,4M/vé (15,9 phút/lượt); Gemini Neon trả lại 50%; Antigravity Claude/GPT chỉ ~2 lượt/tuần; Codex chưa từng hết hạn mức.
- **Ràng buộc bộ nhớ**: `server/hq/prompt.mjs` (dòng 58–61) chỉ đưa **4 mục cuối**, mỗi mục **≤120 ký tự** từ `project.memory` vào prompt. Nếu chỉ nối đuôi FIFO, bài học quý dễ bị trôi và bài học sai gây nhiễu lặp lại.
- **Quy tắc bài học có chọn lọc**:
  1. **Ngắn & chuẩn hóa**: `[{skill}:{scopePrefix}] Tránh X -> làm Y` (≤120 ký tự), lọc đúng `ticket.skill` và `ticket.scope` thay vì lấy 4 mục cuối bất kỳ.
  2. **Hạn dùng (TTL)**: Mỗi mục có `ttlRuns = 25` (hoặc 14 ngày); không khớp vé mới sẽ tự hết hạn khỏi prompt, giữ lịch sử lạnh trong `db`.
  3. **Loại bài học sai**: Gắn bộ đếm `helpful / harmful`. Vé nạp bài học qua gate ngay lần đầu (`rejects === 0`) → `helpful++`; vé vẫn bị gate/reviewer trả lại cùng nhóm lỗi → `harmful++`. Khi `harmful >= 2` hoặc `harmful > helpful` sau 5 lần nạp → tự động gắn `disabled: true`.
- **Tự chỉnh bảng phân việc theo bảng chấm (T-208)**:
  - Trong `server/hq/pool.mjs` (`poolOrder`), thay thứ tự tĩnh bằng trọng số cộng điểm phạt từ `server/hq/scorecard.mjs` (T-208) theo từng cặp `(agentId, skill)`: phạt vàng `+1`, đỏ `+3` (dựa trên tỉ lệ trả lại >15%/30%, vượt ngân sách token cỡ S/M/L, phút/lượt >8/15).
  - Agent bị đỏ ở một `skill` (ví dụ Gemini Neon trả lại 50%, Hydrogen 10,4M/vé) tự lùi xuống sau Codex dự phòng còn hạn mức; prompt của Lead/CTO (`prompt.mjs`) chỉ nhận ≤8 dòng cảnh báo vàng/đỏ để chuyển việc nặng sang Codex.

## 2. Đo "giỏi hơn" bằng chỉ số nào sau 50 lượt?
So sánh cửa sổ trượt **50 lượt sau** với baseline **50 lượt trước** (lấy từ `metrics.mjs` và `scorecard.mjs`), đạt mục tiêu khi đồng thời thỏa 4 chỉ số mà không tăng lỗi cổng:
1. **Tỉ lệ vé bị trả lại (`rejectRate` / First-pass Gate Rate)**: Giảm ≥30% tương đối (ví dụ Sol 37% → ≤25%, Terra 23% → ≤16%, Neon 50% → ≤30%).
2. **Trung vị token I/U/O trên mỗi vé xong (`tokensPerDoneTicket`)**: Giảm ≥20% nhờ bớt vòng sửa lại (`reject -> rework`) và chỉ nạp thẻ bài học ≤250 token.
3. **Thời gian mỗi lượt (`minutesPerRun`) & số lượt/vé (`runsPerTicket`)**: Giảm trung bình `runsPerTicket` từ ~1,4–1,8 về ≤1,25; `minutesPerRun` về ngưỡng xanh (≤8 phút cho vé S/M).
4. **Tỉ lệ thắng của bài học (`lessonHitRate`)**: `helpful / (helpful + harmful) >= 70%` trên các lượt có nạp bài học/skill và tỉ lệ tái phạm cùng mã lỗi gate giảm ≥50%.

## Đề xuất

### 1. ACE (`ace-agent/ace`) — Sổ tay bài học tiến hóa & bộ đếm loại bài học sai
- **Tên & Link**: ACE – Agentic Context Engineering ([github.com/ace-agent/ace](https://github.com/ace-agent/ace))
- **License**: Apache-2.0 · **Số sao & cập nhật**: ~1,5k sao, cập nhật 08/2025 (nhánh cộng đồng `kayba-ai/agentic-context-engine` Apache-2.0, ~3,0k sao, cập nhật 2026).
- **Đúng phần cần lấy**: Cấu trúc mục bài học (bullet metadata gồm `id`, `tag/skill`, `text ≤120 ký tự`, `helpful`, `harmful`, `ttl`) và logic **Curator** gộp delta / cắt tỉa định hướng trong `playbook_utils.py` (chuyển sang ~80 dòng JS thuần, không gọi LLM khi gộp).
- **Phần KHÔNG lấy**: Toàn bộ runtime Python, `uv.lock`, LLM wrapper (`llm.py`), multi-agent Generator/Reflector chạy vòng lặp riêng, embedding vector deduplication và bộ benchmark AppWorld/Finance.
- **Cách gắn vào Hypexus**:
  - `server/hq/lessons.mjs` (module mới nhỏ) hoặc mở rộng `project.memory` trong `server/hq/engine.mjs`: khi `hq review reject` hoặc gate fail (`server/hq/gate.mjs`), trích 1 dòng lỗi chuẩn hóa (≤120 ký tự) làm ứng viên bài học; khi vé `done` lần đầu, cập nhật `helpful/harmful` và trừ `ttl`.
  - `server/hq/prompt.mjs`: thay `.slice(-4)` (dòng 60) bằng hàm chọn tối đa 4 mục còn hạn, khớp `ticket.skill` + `ticket.scope`, điểm `helpful - 2*harmful` cao nhất, bơm vào prompt của **Worker** (`dev`, `frontend`, `backend`, `tester`) và **Reviewer**.
- **Chi phí token ước tính mỗi lượt**: **+100 đến +160 token/lượt** (4 dòng × ≤120 ký tự), bằng 0 token gọi phụ vì Curator chạy bằng quy tắc tất định từ kết quả gate/reject.
- **Rủi ro**: Không cài gói ngoài nên rủi ro chuỗi cung ứng bằng 0; Apache-2.0 an toàn thương mại; rủi ro bài học sai tự khóa sau 2 lần `harmful`.
- **Cách đo hiệu quả bằng số liệu HQ**: Giảm `rejectRate` trong `metrics.mjs`, giảm `tokens/vé` của Sol (2,7M) và Terra (0,9M), theo dõi tỉ lệ mục bị khóa `harmful >= 2`.

### 2. Reflexion (`noahshinn/reflexion`) — Rút câu phản tư ngắn ngay khi vé bị trả lại
- **Tên & Link**: Reflexion ([github.com/noahshinn/reflexion](https://github.com/noahshinn/reflexion))
- **License**: MIT · **Số sao & cập nhật**: ~3,5k sao, cập nhật 01/2025.
- **Đúng phần cần lấy**: Mẫu cấu trúc phản tư ngắn khi test/gate thất bại trong `programming_runs/generators/py_generate.py` (ý tưởng ép tóm tắt *Nguyên nhân gốc → Quy tắc tránh lặp lại 1 dòng* từ stderr của test/lint và nhận xét reject, giới hạn 1–2 mục nhớ ngắn hạn).
- **Phần KHÔNG lấy**: Toàn bộ mã Python, môi trường HotPotQA/AlfWorld/WebShop, vòng lặp tự sinh test nội bộ tốn nhiều lượt LLM.
- **Cách gắn vào Hypexus**:
  - `server/hq/engine.mjs` & `server/hq/gate.mjs`: khi vé bị trả lại (`rejects` tăng từ 0 → 1), đính trường `reflection` (≤160 ký tự) rút từ dòng lỗi đầu tiên của `gate` (eslint/node --test/scope) + lý do `hq review reject`.
  - `server/hq/prompt.mjs` (dòng 87–88, mục `Phản hồi cần xử lý` của **Worker** nhận lại vé, hoặc model mạnh hơn khi `rejects === 2` theo `QUY_TRINH.md`): chỉ nạp chẩn đoán chuẩn hóa + lệnh `--accept` từng trượt, không nạp log thô dài.
- **Chi phí token ước tính mỗi lượt**: **0 token** ở lượt đầu; **+80 đến +140 token/lượt** ở lượt làm lại vé bị trả; không tốn lượt gọi model riêng.
- **Rủi ro**: MIT tự do; không phụ thuộc thư viện ngoài; cần cắt cứng 160 ký tự và chạy qua `redact.mjs` để tránh lộ chuỗi nhạy cảm từ stderr.
- **Cách đo hiệu quả bằng số liệu HQ**: Tỉ lệ vé bị trả lần 2 (`rejects >= 2` phải đổi model), số `phút/lượt` ở lượt sửa lại và tổng `token/vé` của nhóm hay bị trả (Neon 50%, Sol 37%).

### 3. Anthropic `skill-creator` (`anthropics/skills`) — Khuôn thẻ kỹ năng siêu gọn từ vé làm tốt
- **Tên & Link**: `skills/skill-creator` trong Anthropic Skills ([github.com/anthropics/skills/tree/main/skills/skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator))
- **License**: Apache-2.0 (`skills/skill-creator/LICENSE.txt`) · **Số sao & cập nhật**: ~205k sao toàn repo, cập nhật liên tục 2026.
- **Đúng phần cần lấy**: Quy ước frontmatter kích hoạt chính xác (`name`, `description` nêu rõ điều kiện nạp/không nạp) và nguyên tắc progressive disclosure trong `skills/skill-creator/SKILL.md` để đóng gói vé đạt chuẩn (`rejects === 0`, token <70% ngân sách cỡ, lặp ≥3 vé cùng mẫu `scope`) thành tệp `.md` ≤25 dòng trong `docs/skills/<skill>-<slug>.md`.
- **Phần KHÔNG lấy**: Các thư mục skill khác trong repo (đặc biệt nhóm `document-skills` docx/pdf/pptx có license riêng), các script benchmark Python nặng tiêu tốn hàng trăm nghìn token eval.
- **Cách gắn vào Hypexus**:
  - `server/hq/prompt.mjs`: chỉ nạp **chỉ mục 1 dòng/skill** (≤30 token/skill, lọc theo `ticket.skill` thuộc `ui|server|test|docs|ci`) vào prompt của **Worker** và **Tech Lead**; worker chỉ đọc tệp `docs/skills/*.md` khi scope vé trùng khớp.
  - `server/hq/engine.mjs`: khi `hq merge` vé xuất sắc lặp mẫu (ví dụ thêm route `server/hq/api.mjs` hoặc viết test `test/hq-*.test.mjs`), gợi ý Lead/Codex cập nhật thẻ skill qua vé cỡ S có kiểm duyệt, gắn `ttlRuns = 50`.
- **Chi phí token ước tính mỗi lượt**: **+60 đến +150 token/lượt** cho danh mục khớp `ticket.skill`; khi worker mở đọc 1 tệp skill nhỏ chỉ tốn thêm **~250–350 token**.
- **Rủi ro**: Tránh trộn license bằng cách chỉ tham chiếu `skill-creator` (Apache-2.0), tự viết thẻ skill nội bộ; chặn prompt injection bằng cách chỉ tạo/sửa `docs/skills/` qua vé có cổng `gate.mjs` duyệt, không cho agent tự ghi thẳng ngoài scope.
- **Cách đo hiệu quả bằng số liệu HQ**: Giảm `tokens/vé` và `phút/lượt` cho các vé cùng `skill` (`ui`, `server`, `test`) sau 50 lượt; tăng tỉ lệ qua cổng lần đầu của Worker cỡ vừa (Antigravity/Codex).

## Không nên lấy

| Ứng viên & Link | License · Sao · Cập nhật | Lý do KHÔNG lấy vào Hypexus (chỉ giữ ý tưởng nếu có) |
| :--- | :--- | :--- |
| **Voyager** ([github.com/MineDojo/Voyager](https://github.com/MineDojo/Voyager)) | MIT · ~7,4k sao · 07/2023 (ngừng cập nhật) | Kéo theo ChromaDB, Python + Mineflayer và gọi GPT-4 liên tục để sinh/kiểm skill; quá tốn token và lệch kiến trúc worktree. *Chỉ mượn ý tưởng*: chỉ lưu skill sau khi đã qua cổng nghiệm thu (`gate.mjs` thoát 0). |
| **Mem0** ([github.com/mem0ai/mem0](https://github.com/mem0ai/mem0)) | Apache-2.0 · ~70k sao · 2026 | Đòi Vector DB, Graph DB và gọi LLM trích xuất/gộp bộ nhớ mỗi lượt (tốn thêm vài nghìn token + độ trễ mạng + chuỗi cung ứng nặng), trái mục tiêu tiết kiệm token của CEO. |
| **Letta / MemGPT** ([github.com/letta-ai/letta](https://github.com/letta-ai/letta)) | Apache-2.0 · ~25,7k sao · 2026 | Kiến trúc server stateful tự quản lý context bằng tool-call phân trang bộ nhớ; xung đột trực tiếp với mô hình lượt chạy ngắn, đóng gói theo worktree của `server/hq/engine.mjs`, làm phình token/lượt. |
| **DSPy (MIPROv2 / GEPA)** ([github.com/stanfordnlp/dspy](https://github.com/stanfordnlp/dspy)) | MIT · ~39k sao · 2026 | Tối ưu hóa prompt bằng hàng chục/trăm lượt chạy thử nghiệm (rollouts) trên tập validation; đốt hàng chục triệu token mỗi đợt tune, không hợp học trực tuyến từng vé. |
| **LangMem** ([github.com/langchain-ai/langmem](https://github.com/langchain-ai/langmem)) | MIT · ~1,8k sao · 2026 | Phụ thuộc hệ sinh thái Python LangGraph/LangChain và gọi background LLM để cô đọng bộ nhớ; dư thừa so với backend Node 24 gọn nhẹ của Hypexus. |
