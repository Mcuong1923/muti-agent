# Hypexus

Điều phối **Claude Code, Codex và Antigravity** thành một đội IT. Bạn ra lệnh tổng và cấp quyền. CTO lập kế hoạch, giao ticket theo chuyên môn, theo dõi kiểm thử và tổng hợp kết quả. Mỗi lượt chạy hiển thị trong **văn phòng 3D**.

- Văn phòng 3D: http://localhost:4320
- Điều phối: http://localhost:4320/hq (hoặc bấm nút **🎯 Hypexus** trong văn phòng)

## Chạy trên macOS

```bash
./start.sh
```

Lần đầu script cài các gói còn thiếu và build giao diện vào `.next-hypexus`. Khi cổng đang chạy phiên Hypexus cũ, dùng `./start.sh --restart`. Script kiểm tra máy chủ thuộc đúng thư mục và các agent đã hoàn tất lượt chạy rồi mới dừng phiên cũ. Ứng dụng đọc lại dự án, ticket, lịch sử và cấu hình CLI trong `data/hq/`.

## Windows 10/11 (không cần WSL)

Cài Node.js 24 LTS, Git for Windows, Codex CLI và Antigravity CLI (`agy`), rồi đăng nhập các CLI cần dùng. Mở PowerShell mới và kiểm tra PATH:

```powershell
node --version
npm --version
git --version
codex --version
agy --version
```

Trong thư mục dự án, chạy `.\start.cmd` (hoặc `powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1`). Lần đầu chương trình cài gói còn thiếu và build vào `.next-hypexus`. Mở http://localhost:4320/hq; dừng bằng Ctrl+C. Để khởi động lại, dừng phiên cũ trước rồi chạy lại lệnh. Có thể đặt `$env:OFFICE_PORT`, `$env:OFFICE_LANG` và `$env:OFFICE_DIST_DIR` trước khi chạy; mặc định là `4320`, `vi` và `.next-hypexus`.

### Windows setup (English)

On Windows 10/11, install Node.js 24 LTS, Git for Windows, Codex CLI and Antigravity CLI (`agy`), and sign in to the CLIs you use. No WSL is required. Open a new PowerShell and run the five version checks above to verify PATH. In the project folder run `.\start.cmd` or `powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1`. The first run installs missing dependencies and builds `.next-hypexus`. Open http://localhost:4320/hq; stop with Ctrl+C before restarting. Optionally set `OFFICE_PORT`, `OFFICE_LANG`, and `OFFICE_DIST_DIR` in PowerShell; their defaults are `4320`, `vi`, and `.next-hypexus`.

Cần có CLI đã đăng nhập (trang **Agent → CLI trên máy** báo cái nào tìm thấy, đặt đường dẫn tay ở **Cài đặt**):

| Agent | Tự tìm ở |
| --- | --- |
| Claude Code | `claude` trên PATH, hoặc bản đi kèm app Claude desktop |
| Codex | `codex` trên PATH, hoặc bản đi kèm app ChatGPT |
| Antigravity | `agy` trên PATH hoặc `~/.gemini/bin/agy` |

## Cách dùng

1. **Dự án** → thêm thư mục repo (VD `~/testcode/botpage`). Chưa phải repo git thì bấm **Khởi tạo git**.
2. **Agent & vai trò** → đặt vai trò, quyền, ai báo cáo cho ai, ai được giao việc cho ai, dự án nào được làm.
   Đội mặc định gồm **CTO** (Claude Code), **Codex** (Dev) và **Antigravity** (Dev). Bạn có thể chọn vai trò rồi thêm các agent dùng chung một CLI.
3. **Bảng lệnh** → chọn dự án, nhập mục tiêu và tiêu chí nghiệm thu, giao cho CTO hoặc một agent cụ thể.
4. Theo dõi ở **Ticket** (bảng kanban), **Văn phòng 3D**, **Tin nhắn**. Việc cần bạn quyết định hiện ở **Bảng lệnh → Cần bạn xử lý**.
5. Kết quả được gộp vào nhánh `hq/integration`. Hài lòng thì vào **Dự án → Gộp vào main**.

### Thao tác nhanh trong bảng điều phối

- Nhấn **⌘ K** trên Mac hoặc **Ctrl K** để tìm dự án, agent, ticket và các trang. Bạn có thể gõ tiếng Việt không dấu.
- Trong **Bảng lệnh** và **Tin nhắn**, nhấn **⌘ Enter** hoặc **Ctrl Enter** để gửi. Kiểm tra người nhận và dự án trước khi gửi.
- Dưới lệnh tổng, bấm vào một việc con để xem chi tiết. Bấm mã ticket cha để quay lại. Bản nháp lệnh và nhận xét được giữ khi chuyển mục trong cùng trang, đến khi bạn tải lại.
- Dùng biểu tượng mặt trăng hoặc mặt trời ở thanh trên để đổi giao diện. Trình duyệt ghi nhớ lựa chọn của bạn.
- Trên màn hình nhỏ, mở menu ở góc trái và dùng nút **Thông tin và ticket** cạnh tên dự án để xem quyền của agent.
- Trong **Agent & vai trò**, bấm **Đặt đường dẫn** nếu thiếu CLI. Trạng thái CLI dựa trên việc tìm thấy tệp thực thi trên máy. Bạn vẫn cần đăng nhập với nhà cung cấp.

### Luồng một lệnh

1. CTO lưu mục tiêu, tiêu chí nghiệm thu, đầu việc và phụ thuộc bằng `hq plan save`. **Bảng lệnh** hiển thị kế hoạch ngay dưới lệnh gốc.
2. CTO giao việc con cho các agent có quyền trên dự án. Chẳng hạn BA làm rõ yêu cầu, Frontend và Backend triển khai song song, QA Tester kiểm thử sau khi các thay đổi cần thiết đã gộp.
3. Code Reviewer, CTO hoặc bạn duyệt thay đổi. Những ticket có yêu cầu duyệt mà thiếu người duyệt sẽ hiện trong **Cần bạn xử lý**. Khi bật tự gộp, code đã duyệt được đưa vào `hq/integration`.
4. CTO nhận kết quả các việc con để kiểm tra và gửi tổng hợp. Bạn quyết định khi nào đưa code vào nhánh gốc.

### Vai trò và quyền

| Phòng ban | Vai trò |
| --- | --- |
| Điều hành kỹ thuật | CTO, Tech Lead, Project Manager |
| Sản phẩm & Thiết kế | Business Analyst, UX/UI Designer, Nghiên cứu / Phân tích |
| Phát triển phần mềm | Lập trình viên, Frontend Developer, Backend Developer, Data Engineer |
| Chất lượng | QA Tester, Code Reviewer |
| Hạ tầng & Vận hành | DevOps Engineer, SRE |
| An toàn thông tin | Security Auditor |

Trong **Agent & vai trò**, chọn một vai trò để tạo agent với quyền mặc định. CTO có quyền lập kế hoạch, giao việc, duyệt và gộp code. Quyền giao việc có thể cấp cho chính mình, người báo cáo trực tiếp, một phòng ban, một vai trò hoặc từng agent. Mọi ticket chạy trong phạm vi dự án của người nhận.

Security Auditor rà soát tĩnh mã nguồn và cấu hình, ghi phát hiện, mức ảnh hưởng và cách vá. Vai trò này bàn giao báo cáo qua ticket.

### Quy trình v2 (A–G)

Hypexus tối ưu công suất đa agent theo 7 cơ chế phối hợp:

- **A. Cổng tự động & Peer review**: Khi lập trình viên hoặc DevOps chạy `hq done`, máy chủ tự chạy cổng nghiệm thu trong worktree gồm các lệnh `--accept`, kiểm thử liên quan tệp đổi, `eslint`, `node scripts/module-map.mjs --check` và kiểm phạm vi `--scope`. Cổng trượt sẽ trả ngay cho người làm kèm log mà không tốn lượt reviewer. Cổng đạt và vé rủi ro thấp được tự duyệt, gộp vào `hq/integration`. Vé rủi ro cao (đụng `server/hq/engine.mjs`, `git.mjs`, `api.mjs`, `organization.mjs`, `.github/`, phần auth/bí mật hoặc đặt `--risk high`) chuyển peer review cho agent rảnh khác người làm (ưu tiên khác CLI); Lead không review từng vé con mà chỉ nghiệm thu vé tổng hợp.
- **B. CI tự động (có rào chắn)**: Công tắc `ciAutoPush` trong **Cài đặt** mặc định bật cho dự án có remote GitHub (tắt bằng cách đặt `false`). Sau khi gộp vào `hq/integration`, máy chủ gom 3 phút rồi tự đẩy `hq/integration` hoặc `hq/ci/*` lên `origin` — tuyệt đối không đẩy `main`, không `--force`. Trước khi đẩy, máy chủ quét bí mật trong diff (khóa API, `PRIVATE KEY`, `data/`, `.env`); nếu phát hiện sẽ chặn đẩy và báo commander. Máy chủ theo dõi workflow bằng `gh run list/view` (lỗi thì tạo vé sửa kèm log tóm tắt; xanh thì ghi chú vào vé cha). Lead và QA kiểm trạng thái qua `hq ci status`.
- **C. QA theo tầng**: Chạy `hq verify e2e [--shard i/n] [--spec <tệp>]` để đưa Playwright vào hàng đợi chạy nền trên máy chủ; nếu bỏ shard, máy chủ dùng `1/1`. Lệnh trả ngay, kết quả có đường dẫn báo cáo và thư mục chứa ảnh, trace. QA đọc báo cáo shard và chỉ kiểm tra trực quan trong giới hạn 25 phút cho vai trò `tester`.
- **D. Giao theo pool & work-stealing**: `hq task create --skill ui|server|test|docs|ci [--to <agent>]` cho phép bỏ `--to` để máy chủ tự chọn agent rảnh còn hạn mức khớp kỹ năng. Vé `todo` chờ người đang bận quá 5 phút hoặc gặp giới hạn hạn mức (429) sẽ tự chuyển sang agent rảnh cùng kỹ năng.
- **E. Mẫu vé chuẩn**: Vé worktree mới bắt buộc có `--scope` (mảng JSON đường dẫn, có thể lặp cờ để gộp các mảng) và một hoặc nhiều cờ `--accept "<lệnh>"` (mỗi lệnh thoát 0); máy chủ giữ tương thích với vé direct và phạm vi kế thừa khi dùng `--replaces`. Người làm chạy đủ lệnh nghiệm thu trước `hq done`; cổng tự động kiểm chứng lại.
- **F. Lead nhẹ & đánh thức từ commander**: Lead không review vé con và hỗ trợ thêm Lead phụ để chạy song song nhiều đợt. Lead có quyền giao có thể dùng `hq task reassign <T-id> --to <agent>` cho vé bị chặn. Tin nhắn `act=request` từ `commander` luôn đánh thức người nhận kể cả khi đang giữ vé `todo` bị chặn bởi `dependsOn`.
- **G. Bảng hiệu suất (`/hq/api/metrics`)**: API `/hq/api/metrics` và thẻ hiệu suất trên `/hq` hiển thị theo đợt (vé cha) hoặc theo giờ: ghế bận trung bình, hệ số song song (`tổng phút agent / phút thực`), thời gian chờ review, tỉ lệ trả lại, thời gian cổng tự động và số phút theo vai trò.

### Lệnh `hq` (agent dùng)

Mỗi lượt chạy, agent nhận lời dặn gồm: mình là ai, vai trò, đội, ticket, lệnh nghiệm thu, phản hồi review, tin nhắn chưa đọc,
bộ nhớ chung của dự án, và các file ticket khác đang sửa (để tránh đè). Agent phối hợp bằng:

```
hq team · hq task list · hq task show <T-id> [--full]
hq task create [--to <id>] [--skill ui|server|test|docs|ci] --title … --scope '["src/a.js"]' [--scope '["src/b.js"]'] --accept "<lệnh>" [--accept "<lệnh>"] [--risk low|high] [--depends T-1]
hq verify test|build|e2e [--shard i/n] [--spec <tệp>] · hq ci status · hq msg send --to <id|commander> …
hq plan show · hq plan save "mục tiêu, đầu việc, phụ thuộc và tiêu chí nghiệm thu"
hq memory add "…" · hq done "tóm tắt" · hq block "lý do" · hq review approve|reject "…" · hq merge T-3
```

### Cầu nối Gemini ↔ Antigravity

Cầu nối trao đổi tệp Markdown thủ công; Hypexus không tự điều khiển Gemini hay trình duyệt. Hãy chọn một thư mục Drive **riêng, tin cậy**, được ứng dụng đồng bộ Drive trên máy đồng bộ hai chiều. Trong **Cài đặt → Bàn Tra cứu → Cầu nối Drive**, nhập đường dẫn tuyệt đối của thư mục đó, bật cầu nối và lưu. Giữ hoặc chỉnh cấu hình Gemini API theo nhu cầu; để câu hỏi chờ chuyển tay, chọn chế độ chuyển tay. Trang **Tra cứu** hiển thị đường dẫn, lần đồng bộ cuối, số tệp đầu vào đang chờ và lỗi; nút **Mở thư mục** mở thư mục đã cấu hình.

Trong thư mục gốc, mỗi dự án có thư mục theo mã dự án riêng:

1. Đọc `<mã-dự-án>/brief.md` để nắm tóm tắt mục tiêu, yêu cầu, kế hoạch, ticket và báo cáo. Agent có thể dùng `hq ask` để gửi câu hỏi; câu hỏi đang chờ xuất hiện tại `hoi/L-<số>.md` của đúng dự án.
2. CEO tự đưa câu hỏi và ngữ cảnh phù hợp vào Gemini, kiểm tra câu trả lời, rồi lưu văn bản vào `tra-loi/L-<số>.md` trong cùng dự án. Tên phải khớp chính xác mã L của yêu cầu tra cứu đang chờ. Yêu cầu ảnh được trả qua trang **Tra cứu**, không nhập bằng tệp trả lời này.
3. Để giao kế hoạch, lưu nội dung vào một tệp `.md` trong `ke-hoach/` của đúng dự án. Dòng đầu làm tiêu đề; nội dung tệp trở thành ticket do commander giao cho CTO. Chỉ dùng thư mục mà những người có quyền ghi đều đáng tin, vì tệp kế hoạch có thể tạo ticket mang danh CEO.
4. Sau khi nhập thành công, câu trả lời được chuyển vào `tra-loi/da-xu-ly/`, kế hoạch vào `ke-hoach/da-giao/`. Kiểm tra trạng thái và lỗi ở **Tra cứu** nếu tệp chưa được xử lý.

Hypexus quét đầu vào mỗi 30 giây và chỉ nhập tệp không rỗng đã ổn định qua hai lượt quét, nên cần chờ đồng bộ Drive và ít nhất hai lượt quét. Chỉ tệp `.md` trực tiếp trong hai thư mục đầu vào được xử lý; câu trả lời tối đa 30.000 ký tự, kế hoạch tối đa 20.000 ký tự. Tắt cầu nối để ngừng trao đổi tệp. Tóm tắt được lọc nhằm hạn chế mã nguồn và bí mật, nhưng vẫn cần kiểm tra nội dung trước khi chia sẻ và không đưa dữ liệu nhạy cảm vào Drive hay Gemini.

### Mức tự chủ

- **An toàn (mặc định)**: Claude chỉ được tự sửa file và gọi `hq`/`git status|diff|log`/`ls`; Codex chạy trong sandbox `workspace-write`.
- **Toàn quyền**: bỏ qua mọi hỏi quyền (chạy test, cài gói…). Bật cho từng agent ở trang Agent khi bạn tin tưởng.
- Antigravity tự duyệt công cụ cho các việc triển khai. Khi làm Security Auditor, mỗi CLI dùng chế độ rà soát phù hợp với công cụ đó.

## Lấy gì từ 4 repo

| Tính năng | Lấy từ | Ghi chú |
| --- | --- | --- |
| Văn phòng 3D, tiếng Việt, theo dõi phiên, bảng tài nguyên Mac, duyệt lệnh | **My Office** | dùng làm nền, giữ nguyên |
| Agent có vai trò, sơ đồ tổ chức (báo cáo cho ai), ticket, nhận việc nguyên tử, chờ review, đánh thức khi việc con xong | **Paperclip** | viết lại gọn trong `server/hq/` |
| Mỗi việc một git worktree, adapter headless cho Codex và Antigravity (`agy` stream-json) | **Cezar** | `server/hq/git.mjs`, `adapters.mjs` |
| Hộp thư giữa agent, giới hạn số lượt qua lại, bộ nhớ chung dự án, chỉ server commit | **Munder Difflin** | `engine.mjs` |
| Gộp vào nhánh tích hợp riêng, cảnh báo ticket sửa chung file | mới | |

**Bỏ vì trùng hoặc không cần**: giao diện văn phòng 2D của Munder Difflin và dashboard React của Paperclip (đã có
văn phòng 3D + trang /hq); app Electron/terminal pty của Munder; app mobile/relay của Cezar (My Office đã có chế độ
điện thoại); ngân sách token/công ty nhiều tầng/plugin của Paperclip; adapter cho các CLI khác (Gemini, Cursor, Kimi…).

Mã nguồn gốc của My Office giữ giấy phép MIT (`LICENSE`); README gốc: `README.my-office.vi.md`. Xem `CREDITS.md`.

## Kiểm thử

Kiểm tra giao diện, cách hiển thị việc con và cập nhật dữ liệu mà không cần mở cổng mạng.

```bash
node --test test/hq-ui.test.mjs test/hypexus-roles.test.mjs
```

Kiểm tra các tệp test HQ (bao gồm luồng điều phối đầy đủ trên cổng động).

```bash
npm run hq:test
```

Chạy toàn bộ luồng (CTO lập kế hoạch → 2 dev song song → review → gộp → tổng hợp → gộp vào main) bằng agent giả
`test/fake-agent.mjs`, không tốn token.
