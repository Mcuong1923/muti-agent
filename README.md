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

### Tài khoản CLI trong HQ

1. Trên máy chạy Hypexus, mở [Cài đặt → Tài khoản](http://localhost:4320/hq/#settings). Nếu HQ chưa tìm thấy CLI, vào **Agent & vai trò → Đặt đường dẫn**.
2. Chọn **+ Đăng nhập thêm** bên cạnh **Codex**, **Claude** hoặc **Antigravity**. Hoàn tất đăng nhập trong trình duyệt do CLI mở và chờ **Đã đăng nhập**. Với Codex, hoàn tất từng lần đăng nhập trước khi thêm tài khoản tiếp theo. Nếu thất bại, kiểm tra CLI rồi bấm **Thử lại** trên chính thẻ đó.
3. Tài khoản mới mặc định được bật. Trên từng thẻ, chọn hoặc bỏ chọn **Cho phép sử dụng**, đặt **Số lượt đồng thời** từ **1 đến 8** (mặc định **1**) rồi bấm **Lưu**. Tắt tài khoản sẽ ngừng giao lượt mới và giữ phiên đăng nhập. Hai tài khoản Codex cùng bật, mỗi tài khoản giới hạn 1, có thể chạy hai việc độc lập cùng một agent.

| CLI | Điều kiện để HQ nhận phiên riêng | Hạn mức hiển thị khi có dữ liệu |
| --- | --- | --- |
| Codex | Đăng nhập ChatGPT trong `CODEX_HOME` riêng | 5 giờ và tuần |
| Claude Code | `claude auth status` xác nhận đúng `CLAUDE_CONFIG_DIR` và tài khoản Claude.ai | 5 giờ, tuần và từng model nếu có |
| Antigravity | HQ yêu cầu `agy` từ 1.5.28, `HOME` riêng, tệp đăng nhập cục bộ và `agy login --status` thành công | Các nhóm do `agy usage --json` trả về |

**Đọc hạn mức.** Phần trăm là mức **đã dùng**. Xem giờ đặt lại trên thẻ hoặc trong **Văn phòng 3D → Hạn mức gói → HQ** trên máy này. Mở lại Cài đặt để cập nhật.

- **Tạm hết hạn mức đến** cho biết thời điểm sớm nhất HQ có thể giao lượt mới. Nếu giờ mở lại sau lỗi 429 khác với giờ đặt lại của hạn mức đã cạn, HQ dùng mốc muộn hơn.
- **Chưa có dữ liệu** nghĩa là chưa đọc được số liệu. HQ vẫn có thể chọn tài khoản này khi không còn tài khoản phù hợp có số liệu.

**Dùng chung với Office.** Mục HQ trong văn phòng chỉ dùng để xem. Thêm tài khoản tại HQ tạo hồ sơ riêng và giữ nguyên tài khoản IDE. Khi một CLI đã có hồ sơ HQ, tắt tất cả hồ sơ sẽ ngừng cấp lượt mới cho CLI đó. Xem [điều kiện liên kết hồ sơ Codex và Claude của Office](docs/ra-soat/T-117.md#dùng-lại-hồ-sơ-office). Không sao chép tệp đăng nhập vào dự án.

**Khi chạm hạn mức.** HQ ưu tiên tài khoản còn chỗ và có tỷ lệ đã dùng thấp nhất. Từ **97%** ở một cửa sổ còn hiệu lực, HQ bỏ qua tài khoản đó. Nếu CLI báo hết hạn mức giữa lượt (429), HQ lưu bàn giao, mở phiên mới trên tài khoản khác cùng CLI và chờ nếu tài khoản đó đang bận. Khi hết tài khoản dùng được, HQ tìm người thay thế trên CLI mà dự án cho phép. Nếu không có người phù hợp, vé có thể bị chặn.

### HQ CLI accounts (English)

1. On the machine running Hypexus, open [Settings → Accounts](http://localhost:4320/hq/#settings) under **Cài đặt → Tài khoản**. Select **English** in the account panel. If a CLI is missing, set its path in **Agent & vai trò → Đặt đường dẫn**.
2. Choose **+ Add account** for **Codex**, **Claude** or **Antigravity**. Complete sign-in in the browser opened by the CLI and wait for **Signed in**. Finish one Codex sign-in before starting another. If sign-in fails, check the CLI and select **Try again** on the same card.
3. New accounts are enabled by default. Check or clear **Enabled**, set **Concurrent runs** to **1–8** (default **1**) and click **Save** on each card. Disabling an account stops new assignments and keeps it signed in. Two enabled Codex accounts with one slot each can run two independent tasks for the same agent.

| CLI | How HQ checks the profile | Usage shown when available |
| --- | --- | --- |
| Codex | ChatGPT sign-in in a separate `CODEX_HOME` | Five-hour and weekly limits |
| Claude Code | `claude auth status` confirms the expected `CLAUDE_CONFIG_DIR` and Claude.ai sign-in | Five-hour, weekly and model-specific limits |
| Antigravity | HQ requires `agy` 1.5.28 or later, a separate `HOME`, a local sign-in file and a successful `agy login --status` | Groups reported by `agy usage --json` |

**Reading usage.** Percentages show how much you have **used**. Check reset times on the card or in **3D Office → Plan limits → HQ** on the same machine. Reopen Settings to refresh.

- **Limit reached until** shows the earliest time HQ can assign work to the account again. If the retry time after a 429 differs from the reset time for an exhausted limit, HQ uses the later time.
- **No data** means usage is unknown. HQ can still select that account if no suitable account with known usage is available.

**Using Office alongside HQ.** The Office HQ section is read-only. Adding an account in HQ creates a separate profile and leaves your IDE account unchanged. Once a CLI has HQ profiles, disabling all of them stops new runs for that CLI. The local API can link eligible Codex and Claude profiles from Office. Keep sign-in files out of the project.

**When a limit is reached.** HQ prefers the available account with the lowest reported usage and skips accounts at **97%** or more in any active window. If the CLI reports a quota error (429) during a run, HQ saves a handover and starts a fresh session on another account for that CLI, waiting if it is busy. Once no usable accounts remain, HQ looks for an eligible agent on another CLI allowed by the project. The ticket may be blocked if none is available.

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

### Cầu nối Gemini ↔ Antigravity (Google Drive · Markdown thủ công)

Cầu nối trao đổi **chỉ tệp Markdown (`.md`)** qua một thư mục Google Drive riêng, tin cậy tên `Hypexus-Bridge`. **Không** đưa thư mục repo mã nguồn, `.git/`, `data/`, `node_modules/` hay `.next*` lên Google Drive. Mọi thao tác trên Gemini web đều là **thủ công** — Hypexus không tự điều khiển trình duyệt hay tự động gọi Gemini web, và tài liệu này không khẳng định việc nhân đôi quota hay hạn mức giữa các dịch vụ.

#### 1. Cài đặt và bật cầu nối

1. Cài Google Drive for desktop (khuyến nghị chế độ **Mirror** để tệp luôn có sẵn trên đĩa) và tạo một thư mục cầu nối riêng chỉ chứa Markdown:
   - macOS: `/Users/<ten-nguoi-dung>/Library/CloudStorage/GoogleDrive-<tai-khoan-cua-ban>/Drive của tôi/Hypexus-Bridge` (hoặc `.../My Drive/Hypexus-Bridge`)
   - Windows: `G:\My Drive\Hypexus-Bridge`
   - Tên thư mục có dấu tiếng Việt và khoảng trắng (như `Drive của tôi`) được hỗ trợ cùng chuẩn hóa Unicode NFC/NFD trên macOS. Không dùng symlink làm thư mục gốc/tệp trao đổi và không chọn thư mục gốc là `.git`, `data`, `node_modules` hoặc `.next*`.
2. Trong Hypexus (`/hq`), vào **Cài đặt → Cầu nối Drive**, nhập đường dẫn tuyệt đối tới `Hypexus-Bridge`, chỉ chọn các dự án định chia sẻ trong **Dự án được trao đổi qua Drive**, bật **Bật cầu nối Drive** và bấm **Lưu cài đặt**. Mặc định không chọn dự án nào, kể cả với cấu hình cũ; danh sách trống không trao đổi dự án nào. Thay đổi hoặc thu hồi quyền không xóa các tệp đã xuất trước đó. Nếu muốn câu hỏi `hq ask` luôn chờ chuyển tay, chọn chế độ chuyển tay trong phần **Bàn Tra cứu**.
3. Mở trang **Tra cứu** để xem trạng thái bật/tắt, đường dẫn, **Đồng bộ cuối**, số tệp đầu vào đang chờ, lỗi gần nhất, hướng dẫn theo tệp và nút **Mở thư mục**. **Đồng bộ cuối** là trạng thái cục bộ của cầu nối, không xác nhận tệp đã lên đám mây; hãy kiểm tra riêng trên Google Drive web.

#### 2. Cấu trúc thư mục và tránh tranh chấp theo hướng tệp

Trong thư mục gốc `Hypexus-Bridge`, mỗi dự án có một thư mục riêng `<mã-dự-án>/`. Quyền ghi tách biệt theo từng tệp để hai bên không bao giờ sửa đè cùng một tệp (mã nguồn vẫn nằm hoàn toàn cục bộ trong worktree, không đồng bộ lên Drive):

| Đường dẫn trong `<mã-dự-án>/` | Ai ghi | Mục đích & lưu trữ sau khi xử lý |
| --- | --- | --- |
| `brief.md` | Hypexus (chỉ đọc phía bạn) | Tóm tắt mục tiêu, yêu cầu, kế hoạch đã lưu, ticket mở và báo cáo gần đây (đã lọc bí mật và mã nguồn). |
| `hoi/L-<số>.md` | Hypexus (chỉ đọc phía bạn) | Câu hỏi tra cứu đang chờ từ agent (`hq ask`). Yêu cầu tạo ảnh (`hq image`) vẫn trả trực tiếp tại trang **Tra cứu**. |
| `duyet/R-<uuid>.md` | Hypexus (bất biến) | Gói yêu cầu rà soát diff có mã riêng `R-<uuid>` cho từng đợt review. Không sửa đè tệp này. |
| `tra-loi/L-<số>.md` | Bạn (từ Gemini web) | Câu trả lời khớp mã `L-<số>` đang chờ → nhập xong chuyển vào `tra-loi/da-xu-ly/`. |
| `ke-hoach/<tên>.md` | Bạn (từ Gemini web) | Kế hoạch mới (dòng đầu làm tiêu đề) → tạo ticket giao CTO mang danh `commander`, chuyển vào `ke-hoach/da-giao/`. |
| `hoi/phan-hoi-<slug>.md` | Bạn (từ Gemini web) | Phản hồi/góp ý tự do (`<slug>` gồm các nhóm `[a-z0-9]+` nối bằng một dấu `-`) → tạo ticket giao CTO ở **Cần bạn** (`blocked`), chuyển vào `hoi/da-giao/`. |
| `hoi/R-<uuid>.md` | Bạn (từ Gemini web) | Kết quả rà soát khớp mã `R-<uuid>` → chỉ nhận **1 lần duy nhất**, tạo ticket giao CTO ở **Cần bạn** (`blocked`), gắn mã ticket gốc (`T-…`), chuyển vào `hoi/da-giao/`. |

Quy tắc tránh xung đột:

- Không sửa trực tiếp các tệp chiều đi (`brief.md`, `hoi/L-*.md`, `duyet/R-*.md`); chỉ tạo tệp mới đúng thư mục chiều về.
- Soạn hoàn chỉnh nội dung rồi mới lưu vào thư mục đồng bộ (tránh vừa gõ vừa lưu liên tục vào cùng tệp đầu vào).
- Hypexus quét mỗi **30 giây** và chỉ nhập tệp không rỗng có kích thước/thời gian **ổn định qua ít nhất 2 lượt quét liên tiếp** (~60 giây sau khi Drive đồng bộ xong).
- Mỗi gói `duyet/R-<uuid>.md` là bất biến và tệp trả về `hoi/R-<uuid>.md` chỉ được tiếp nhận đúng một lần để tránh tạo lặp ticket.

**Lịch mẫu lệch giờ** (giờ Việt Nam, UTC+7; phối hợp thủ công):

- 09:00: Gemini web tra cứu và lập kế hoạch; người dùng kiểm tra rồi lưu kế hoạch mới vào `ke-hoach/ke-hoach-drive.md`.
- 09:10: Sau khi kế hoạch được đồng bộ và nhập, CTO phân công; Antigravity rà soát kế hoạch trước khi code và test cục bộ. Nếu có điểm nghi ngờ, gửi lại qua câu hỏi.
- 10:00: Tạm dừng sửa các tệp liên quan, gửi diff đã lọc qua `duyet/R-<uuid>.md`; Gemini nhận xét và người dùng lưu kết quả đúng mã vào `hoi/R-<uuid>.md`. Sau khi nhập, mở ticket ở **Cần bạn**, kiểm tra nội dung và chỉ bấm **Chạy lại** khi tin cậy; sau đó CTO giao xử lý và Antigravity kiểm thử lại.

Mỗi tệp chỉ có một bên ghi theo bảng trên. Nếu một bước bị trễ, chờ xác nhận đồng bộ và nhập xong trước khi đổi lượt; lịch này không tạo khóa tự động.

#### 3. Thao tác Gemini web thủ công từng bước (kèm ví dụ ngắn)

**A. Tra cứu kiến thức (`hoi/L-<số>.md` → `tra-loi/L-<số>.md`)**

1. Mở `<mã-dự-án>/brief.md` và `hoi/L-12.md`, tự sao chép câu hỏi cùng ngữ cảnh phù hợp sang phiên chat Gemini web.
2. Kiểm tra kỹ câu trả lời của Gemini, rồi lưu văn bản Markdown vào `tra-loi/L-12.md` (khớp chính xác mã `L-12`).
3. Chờ Google Drive đồng bộ về máy và qua 2 lượt quét; khi thành công tệp sẽ chuyển sang `tra-loi/da-xu-ly/`.

```markdown
<!-- Ví dụ ngắn: tra-loi/L-12.md -->
Nên chuẩn hóa đường dẫn bằng `String.prototype.normalize('NFC')` khi so sánh tên thư mục
trên macOS vì APFS/HFS+ có thể trả về dạng NFD, nhưng vẫn giữ đường dẫn thật khi gọi `fs`.
```

**B. Giao kế hoạch (`ke-hoach/*.md`) hoặc gửi phản hồi nhanh (`hoi/phan-hoi-<slug>.md`)**

1. Thảo luận với Gemini web dựa trên `brief.md`, tự rà soát lại yêu cầu.
2. Để giao kế hoạch lớn cho CTO, lưu tệp vào `ke-hoach/ke-hoach-drive.md` (dòng đầu làm tiêu đề). Khi nhập xong, tệp chuyển sang `ke-hoach/da-giao/`.
3. Để gửi một phản hồi hoặc yêu cầu chỉnh sửa lẻ cho CTO, lưu tệp vào `hoi/phan-hoi-sua-trang-tra-cuu.md` (`<slug>` gồm các nhóm `[a-z0-9]+` nối bằng một dấu `-`). Khi nhập xong, tệp chuyển sang `hoi/da-giao/` và tạo ticket CTO ở **Cần bạn**.

```markdown
<!-- Ví dụ ngắn: hoi/phan-hoi-sua-trang-tra-cuu.md -->
# Rút gọn mô tả trạng thái Drive trên màn hình nhỏ

Hiển thị đường dẫn dài theo dạng tự xuống dòng để không tràn khung trên trang Tra cứu.
```

**C. Gửi diff nhờ Gemini web rà soát (`duyet/R-<uuid>.md` → `hoi/R-<uuid>.md`)**

1. Trên máy cục bộ, chuẩn bị unified diff sạch đã tự kiểm tra (đúng định dạng `diff --git a/... b/...` kèm các dòng `---`, `+++`, `@@`; không chứa bí mật hay tệp thuộc `node_modules/`, `.next*`, `data/`, `.git/`).
2. Mở trang **Tra cứu** trong Hypexus, chọn đúng ticket cần rà soát, dán unified diff vào biểu mẫu rà soát, kiểm tra và xác nhận gửi.
   - Biểu mẫu gọi `POST /hq/api/drive/review` với `{ ticketId, diff }` và nhận `{ ok: true, id }` (mã `R-<uuid>`), đồng thời xuất tệp bất biến `duyet/R-<uuid>.md` kèm mã và tên tệp ngay trên giao diện.
3. Mở `duyet/R-<uuid>.md`, tự sao chép sang Gemini web để xin nhận xét kỹ thuật.
4. Rà lại nhận xét rồi lưu kết quả vào `hoi/R-<uuid>.md` (khớp chính xác mã `R-<uuid>`). Hypexus nhận một lần duy nhất, tạo ticket giao CTO ở **Cần bạn**, gắn kèm mã ticket gốc (`T-…`) và chuyển tệp sang `hoi/da-giao/`.

**Xử lý ticket phản hồi:** Với `hoi/phan-hoi-<slug>.md` và `hoi/R-<uuid>.md`, vào **Ticket**, mở vé CTO trong cột **Cần bạn** (hoặc từ **Bảng lệnh → Cần bạn xử lý**) và kiểm tra nội dung. Chỉ khi tin cậy nội dung, bấm **Chạy lại** để đưa vé về **Chờ làm** cho CTO xử lý. **Duyệt** chốt vé thay vì cho chạy; bạn cũng có thể **Hủy**. Bước này không áp dụng cho `ke-hoach/` hay `tra-loi/`.

```diff
diff --git a/server/hq/example.mjs b/server/hq/example.mjs
--- a/server/hq/example.mjs
+++ b/server/hq/example.mjs
@@ -1,3 +1,4 @@
 export function formatLabel(name) {
+  if (!name) return '';
   return String(name).trim();
 }
```

```markdown
<!-- Ví dụ ngắn: hoi/R-550e8400-e29b-41d4-a716-446655440000.md -->
# Nhận xét rà soát T-149

- Cần kiểm tra thêm trường hợp chuỗi chỉ có khoảng trắng.
- Thêm unit test cho đầu vào `null` và `undefined`.
```

#### 4. Bộ lọc an toàn, kiểm tra trên Drive web và script smoke

- **Bộ lọc `server/hq/drive-filter.mjs`**: Export `summary(value, secrets)` và `reviewDiff(diff, secrets)` (trong đó `secrets` là mảng chuỗi bí mật; trả về chuỗi đã lọc hoặc ném lỗi khi vi phạm). `summary` lọc API key, token, mật khẩu, PIN, private key, SQL nhạy cảm (kể cả nhiều dòng) và mã nguồn khỏi `brief.md` / `hoi/L-*.md`. `reviewDiff` chỉ chấp nhận unified diff hợp lệ có giới hạn kích thước và từ chối trọn diff nếu chứa bí mật hoặc đường dẫn nhạy cảm / bị loại trừ (`node_modules`, `.next*`, `data`, `.git` kể cả lồng ở hai phía `a/` và `b/`). Dù có bộ lọc, bạn vẫn cần tự kiểm tra nội dung trước khi đưa lên Drive hoặc Gemini web, và chỉ dùng thư mục mà mọi người có quyền ghi đều đáng tin vì tệp chiều về tạo ticket mang danh `commander`.
- **Kiểm tra trên Google Drive web**: Mở https://drive.google.com → `Drive của tôi` / `My Drive` → `Hypexus-Bridge/<mã-dự-án>/` để xác nhận:
  1. Chỉ có tệp `.md`, hoàn toàn không có repo mã nguồn, `node_modules/`, `.next*`, `data/` hay `.git/`.
  2. `brief.md`, `hoi/L-*.md` và `duyet/R-*.md` xuất hiện đúng mốc thời gian mới nhất.
  3. Các tệp đầu vào sau khi xử lý đã được chuyển vào `tra-loi/da-xu-ly/`, `ke-hoach/da-giao/` hoặc `hoi/da-giao/`.
- **Kiểm tra một vòng bằng script (Node 24)**:

```bash
node scripts/check-drive.mjs --path "<đường dẫn tuyệt đối tới Hypexus-Bridge>"
```

Script tạo một dự án mẫu trong thư mục `Hypexus-Bridge` đã có và một store tạm bên ngoài Drive. Store này chỉ cho phép dự án mẫu, nên bạn không cần chọn thêm dự án trong Cài đặt để chạy script. Script xuất `brief.md` và câu hỏi mẫu, kiểm tra bộ lọc, rồi nhập câu trả lời và kế hoạch qua hai lượt quét. Script giữ lại cả hai thư mục và ghi đường dẫn vào báo cáo JSON. Để xác nhận đồng bộ lên đám mây, mở thư mục dự án mẫu trên Drive web.

#### 5. Tắt cầu nối và xử lý lỗi thường gặp

- **Tắt cầu nối**: Vào **Cài đặt → Cầu nối Drive**, bỏ chọn **Bật cầu nối Drive** và bấm **Lưu cài đặt**. Hypexus ngừng ngay việc xuất và quét định kỳ; tệp Markdown đã tạo trong `Hypexus-Bridge` được giữ nguyên để bạn tự kiểm tra hoặc dọn dẹp.
- **Lỗi thường gặp**:
  - *Đường dẫn không hợp lệ / không an toàn*: Phải là đường dẫn tuyệt đối, không phải symlink, và không trỏ vào `.git`, `data`, `node_modules`, `.next*`.
  - *Tệp đã lưu nhưng chưa được nhập*: Kiểm tra đúng định dạng tên tệp (`tra-loi/L-<số>.md`, `ke-hoach/*.md`, `hoi/phan-hoi-<slug>.md` với slug gồm các nhóm `[a-z0-9]+` nối bằng một dấu `-`, `hoi/R-<uuid>.md` khớp đúng mã review), tệp không rỗng, UTF-8 hợp lệ, không vượt giới hạn độ dài (trả lời tối đa 30.000 ký tự, kế hoạch tối đa 20.000 ký tự), Drive đã đồng bộ xong về máy và đã qua ít nhất 2 lượt quét (~60 giây). Xem chi tiết tại mục **Lỗi** trên trang **Tra cứu**.
  - *Gửi diff rà soát bị từ chối*: Diff phải là unified diff hợp lệ (`diff --git a/... b/...` kèm `---`, `+++`, `@@`), hữu hạn kích thước, không chứa bí mật và không chạm đường dẫn bị loại trừ (`node_modules`, `.next*`, `data`, `.git`).
  - *Sửa lại `hoi/R-<uuid>.md` nhưng không tạo ticket mới*: Đây là hành vi chống lặp chủ ý — mỗi mã `R-<uuid>` chỉ nhập đúng 1 lần; hãy gửi một đợt rà soát mới từ trang **Tra cứu** để nhận mã `R-<uuid>` mới.
  - *Báo "Chưa có CTO đang bật cho dự án"*: Bật một agent vai trò CTO trong **Agent & vai trò** rồi chờ lượt quét tiếp theo.

### Gemini ↔ Antigravity Drive Bridge (English)

The Drive bridge exchanges **Markdown (`.md`) files only** inside a dedicated, trusted Google Drive folder named `Hypexus-Bridge`. **Never** sync your source code repository, `.git/`, `data/`, `node_modules/`, or `.next*` to Google Drive. Every interaction with Gemini web is **strictly manual** — Hypexus does not automate the browser or call Gemini web on your behalf, and this workflow makes no claim of doubling quotas across services.

#### 1. Setup and enabling the bridge

1. Install Google Drive for desktop (**Mirror** mode is recommended so files are always available locally) and create a dedicated bridge folder:
   - macOS: `/Users/<your-user>/Library/CloudStorage/GoogleDrive-<your-account>/My Drive/Hypexus-Bridge` (or `.../Drive của tôi/Hypexus-Bridge`)
   - Windows: `G:\My Drive\Hypexus-Bridge`
   - Folder paths with spaces and Vietnamese/Unicode characters (NFC/NFD normalization on macOS) are supported. Do not use symlinks for the root or exchange files, and do not select `.git`, `data`, `node_modules`, or `.next*` as the root folder.
2. In Hypexus (`/hq`), open **Settings → Drive Bridge** (**Cài đặt → Cầu nối Drive**), enter the absolute path to `Hypexus-Bridge`, select only the projects you intend to share under **Dự án được trao đổi qua Drive**, enable the bridge, and click **Save**. No projects are selected by default, including for older configurations; an empty selection exchanges nothing. Changing or revoking access does not delete previously exported files. To keep `hq ask` requests waiting for manual transfer, choose manual mode under **Lookup Desk**.
3. Open **Lookups** (**Tra cứu**) to inspect bridge status, configured path, last sync time (**Đồng bộ cuối**), pending inbound files, any recent error, file-direction guidance, and the **Open folder** button. **Đồng bộ cuối** is the bridge's local status, not confirmation of cloud sync; verify separately on Google Drive web.

#### 2. Folder contract and file-direction conflict avoidance

Under `Hypexus-Bridge/<project-id>/`, write ownership is split by file so neither side overwrites the other (all source edits remain local in agent worktrees):

| Path under `<project-id>/` | Writer | Purpose & archive location after import |
| --- | --- | --- |
| `brief.md` | Hypexus (read-only for you) | Sanitized summary of objectives, requirements, saved plans, open tickets, and recent reports. |
| `hoi/L-<num>.md` | Hypexus (read-only for you) | Pending text lookup questions from `hq ask`. Image requests (`hq image`) are still answered directly on the **Lookups** page. |
| `duyet/R-<uuid>.md` | Hypexus (immutable) | Immutable diff-review bundle with a unique `R-<uuid>` per review round. Do not edit in place. |
| `tra-loi/L-<num>.md` | You (from Gemini web) | Answer matching a pending `L-<num>` lookup → moved to `tra-loi/da-xu-ly/` after import. |
| `ke-hoach/<name>.md` | You (from Gemini web) | New plan (first line becomes the title) → creates a CTO ticket on behalf of `commander`, moved to `ke-hoach/da-giao/`. |
| `hoi/phan-hoi-<slug>.md` | You (from Gemini web) | Standalone feedback (`<slug>` is groups of `[a-z0-9]+` joined by single `-` characters) → creates a CTO ticket in **Cần bạn** (`blocked`), moved to `hoi/da-giao/`. |
| `hoi/R-<uuid>.md` | You (from Gemini web) | Review response matching `duyet/R-<uuid>.md` → imported **once only**, creates a CTO ticket in **Cần bạn** (`blocked`) linked to the original ticket (`T-…`), moved to `hoi/da-giao/`. |

Conflict-avoidance rules:

- Treat outbound files (`brief.md`, `hoi/L-*.md`, `duyet/R-*.md`) as read-only; only write new inbound files in their designated folders.
- Finish drafting before saving into the synced folder so Google Drive does not sync partial edits repeatedly.
- Hypexus scans every **30 seconds** and imports a non-empty file only after its size and timestamps remain **stable across two consecutive scans** (~60 seconds after local sync finishes).
- Each `duyet/R-<uuid>.md` is immutable and its matching `hoi/R-<uuid>.md` is accepted only once to prevent duplicate tickets.

**Example staggered schedule** (Vietnam time, UTC+7; manual coordination):

- 09:00: Gemini web researches and drafts a plan; the user reviews it and saves the new plan to `ke-hoach/ke-hoach-drive.md`.
- 09:10: Once the plan is synced and imported, the CTO assigns work; Antigravity reviews the plan before coding and testing locally. Send any uncertainties back as questions.
- 10:00: Pause edits to the relevant files and send a filtered diff via `duyet/R-<uuid>.md`; Gemini reviews it and the user saves the response with the matching ID to `hoi/R-<uuid>.md`. After import, open the ticket in **Cần bạn**, inspect its content, and click **Chạy lại** only if you trust it; the CTO then assigns the follow-up and Antigravity retests.

Only one side writes each file, as shown above. If a step is delayed, wait for sync and import to be confirmed before switching turns; this schedule does not provide automatic locking.

#### 3. Step-by-step manual Gemini web workflow (with short examples)

**A. Lookup Q&A (`hoi/L-<num>.md` → `tra-loi/L-<num>.md`)**

1. Open `<project-id>/brief.md` and `hoi/L-12.md`, manually copy the question and relevant context into Gemini web.
2. Verify Gemini's answer, then save the Markdown response to `tra-loi/L-12.md` (exact `L-12` match).
3. Wait for Drive sync and two scan cycles; once imported, the file moves to `tra-loi/da-xu-ly/`.

```markdown
<!-- Short example: tra-loi/L-12.md -->
Normalize directory names with NFC when comparing Unicode paths on macOS, while keeping
the real filesystem path intact for `fs` calls.
```

**B. Plans (`ke-hoach/*.md`) and ad-hoc feedback (`hoi/phan-hoi-<slug>.md`)**

1. Discuss next steps with Gemini web using `brief.md` and review the output yourself.
2. To submit a plan for the CTO, save `ke-hoach/phase-2-plan.md` (first line is the ticket title) → archived to `ke-hoach/da-giao/`.
3. To send standalone feedback for the CTO, save `hoi/phan-hoi-lookup-layout.md` (`<slug>` is groups of `[a-z0-9]+` joined by single `-` characters) → archived to `hoi/da-giao/` and creates a CTO ticket in **Cần bạn**.

```markdown
<!-- Short example: hoi/phan-hoi-lookup-layout.md -->
# Wrap long Drive paths on narrow screens

Ensure long Unicode folder paths wrap cleanly inside the Drive status card on the Lookups page.
```

**C. Manual diff review with Gemini web (`duyet/R-<uuid>.md` → `hoi/R-<uuid>.md`)**

1. Locally prepare and inspect a clean unified diff (`diff --git a/... b/...` with `---`, `+++`, and `@@` headers; no secrets and no `node_modules/`, `.next*`, `data/`, or `.git/` paths).
2. On the Hypexus **Lookups** page, select the target ticket, paste the unified diff into the review form, and confirm before sending.
   - The UI sends `POST /hq/api/drive/review` with `{ ticketId, diff }`, receives `{ ok: true, id }` (`R-<uuid>`), and writes the immutable file `duyet/R-<uuid>.md` while displaying the ID and filename.
3. Open `duyet/R-<uuid>.md`, manually paste it into Gemini web for review feedback.
4. Review Gemini's comments and save them to `hoi/R-<uuid>.md` (exact `R-<uuid>` match). Hypexus imports it once, creates a CTO ticket in **Cần bạn** referencing the original ticket (`T-…`), and moves the file to `hoi/da-giao/`.

**Handling feedback tickets:** For `hoi/phan-hoi-<slug>.md` and `hoi/R-<uuid>.md`, open **Ticket** and select the CTO ticket in **Cần bạn** (or use **Bảng lệnh → Cần bạn xử lý**) to inspect its content. Only if you trust it, click **Chạy lại** to move it to **Chờ làm** for the CTO to handle. **Duyệt** closes the ticket rather than running it; you can also choose **Hủy**. This step does not apply to `ke-hoach/` or `tra-loi/`.

```diff
diff --git a/server/hq/example.mjs b/server/hq/example.mjs
--- a/server/hq/example.mjs
+++ b/server/hq/example.mjs
@@ -1,3 +1,4 @@
 export function formatLabel(name) {
+  if (!name) return '';
   return String(name).trim();
 }
```

```markdown
<!-- Short example: hoi/R-550e8400-e29b-41d4-a716-446655440000.md -->
# Review notes for T-149

- Handle whitespace-only strings explicitly.
- Add unit tests covering `null` and `undefined` inputs.
```

#### 4. Safety filter, Drive web verification, and smoke script

- **Filter module (`server/hq/drive-filter.mjs`)**: Exports `summary(value, secrets)` and `reviewDiff(diff, secrets)` (where `secrets` is an array of secret strings; returns a sanitized string or throws on violation). `summary` strips API keys, tokens, passwords, PINs, private keys, sensitive SQL (including multi-line), and source code before writing `brief.md` / `hoi/L-*.md`. `reviewDiff` accepts only valid, bounded unified diffs and rejects the entire diff if it contains secrets or sensitive/excluded paths (`node_modules`, `.next*`, `data`, `.git`, including nested paths on either side). Even with filtering, always review content before placing it in Drive or Gemini web, and use only a folder where every writer is trusted because inbound files create tickets as `commander`.
- **Verify on Google Drive web**: Open https://drive.google.com → `My Drive` / `Drive của tôi` → `Hypexus-Bridge/<project-id>/` and confirm that only `.md` files are present (no source repo, `node_modules/`, `.next*`, `data/`, or `.git/`), outbound files (`brief.md`, `hoi/L-*.md`, `duyet/R-*.md`) show updated timestamps, and processed inbound files have moved into `tra-loi/da-xu-ly/`, `ke-hoach/da-giao/`, or `hoi/da-giao/`.
- **One-round smoke script (Node 24)**:

```bash
node scripts/check-drive.mjs --path "<absolute path to Hypexus-Bridge>"
```

The script creates a sample project in the existing `Hypexus-Bridge` folder and a temporary store outside Drive. The store allows only that project, so you can run the script without selecting any additional projects in Settings. It exports `brief.md` and a sample question, checks the filter, and imports a sample answer and plan over two scans. It keeps both folders and records their locations in its JSON report. To confirm cloud sync, open the sample project folder in Drive on the web.

#### 5. Disabling the bridge and troubleshooting

- **Disable**: Open **Settings → Drive Bridge**, uncheck **Enable Drive bridge**, and click **Save**. Hypexus immediately stops exporting and polling; existing Markdown files remain in `Hypexus-Bridge` until you archive or remove them manually.
- **Common errors**:
  - *Unsafe or invalid path*: Must be an absolute path, not a symlink, and must not target `.git`, `data`, `node_modules`, or `.next*`.
  - *Inbound file not imported*: Check exact filename rules (`tra-loi/L-<num>.md`, `ke-hoach/*.md`, `hoi/phan-hoi-<slug>.md` with a slug of `[a-z0-9]+` groups joined by single `-` characters, `hoi/R-<uuid>.md` matching an unused review ID), non-empty valid UTF-8 content, size limits (up to 30,000 characters for answers and 20,000 for plans), local Drive sync completion, and at least two 30-second scan cycles. Check the **Error** banner on the **Lookups** page.
  - *Review diff rejected*: Ensure the input is a valid, bounded unified diff (`diff --git a/... b/...` with `---`, `+++`, `@@`), contains no secrets, and does not touch excluded paths (`node_modules`, `.next*`, `data`, `.git`).
  - *Editing `hoi/R-<uuid>.md` does not re-create a ticket*: Expected anti-duplication behavior — each `R-<uuid>` is accepted once; submit a new review request from **Lookups** to obtain a fresh `R-<uuid>`.
  - *No active CTO error*: Enable an agent with the CTO role under **Agents & Roles** before submitting plans or feedback.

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
