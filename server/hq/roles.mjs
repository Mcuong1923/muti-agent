// Vai trò và quyền. Người ra lệnh tổng ("commander") đặt vai trò cho từng agent; mỗi vai trò là một bộ quyền mặc định,
// sửa được từng ô trong trang Agent. Ý tưởng sơ đồ tổ chức (reportsTo) lấy từ Paperclip.
//
// perms.assign: danh sách người agent này được giao việc cho:
//   '*'            mọi agent
//   'self'         chỉ chính mình (tách việc lớn thành việc con cho mình)
//   'reports'      các agent báo cáo cho mình (reportsTo = mình)
//   'role:dev'     mọi agent có vai trò dev
//   'department:engineering' mọi agent trong phòng Phát triển
//   '<agentId>'    một agent cụ thể
export const DEPARTMENTS = {
  leadership: { label: 'Điều hành kỹ thuật', icon: 'branch' },
  product: { label: 'Sản phẩm & Thiết kế', icon: 'edit' },
  engineering: { label: 'Phát triển phần mềm', icon: 'terminal' },
  quality: { label: 'Chất lượng', icon: 'check' },
  platform: { label: 'Hạ tầng & Vận hành', icon: 'pulse' },
  security: { label: 'An toàn thông tin', icon: 'shield' },
  knowledge: { label: 'Tri thức & Nội dung', icon: 'search' },
};

const worker = { createTicket: true, assign: ['self'] };
const permissions = (extra) => ({
  plan: false, createTicket: false, assign: [], review: false, merge: false, message: true,
  ...extra,
});

export const ROLES = {
  cto: {
    defaultEffort: 'medium',
    department: 'leadership', label: 'CTO', commandPriority: 3,
    desc: 'Chuyển lệnh tổng thành kế hoạch kỹ thuật, phân việc theo chuyên môn, theo dõi phụ thuộc và tổng hợp kết quả cho bạn.',
    perms: permissions({ plan: true, createTicket: true, assign: ['*'], review: true, merge: true }),
  },
  lead: {
    defaultEffort: 'medium',
    department: 'leadership', label: 'Tech Lead', commandPriority: 2,
    desc: 'Thiết kế giải pháp, chia việc kỹ thuật, quản lý phụ thuộc và nghiệm thu kết quả tổng hợp.',
    perms: permissions({ plan: true, createTicket: true, assign: ['self', 'reports', 'department:engineering'], review: true, merge: true }),
  },
  pm: {
    defaultEffort: 'low',
    department: 'leadership', label: 'Project Manager', commandPriority: 1,
    desc: 'Xếp ưu tiên, theo dõi mốc bàn giao và báo các vướng mắc cho người ra lệnh.',
    perms: permissions({ plan: true, createTicket: true, assign: ['self', 'reports', 'department:product'] }),
  },
  ba: {
    department: 'product', label: 'Business Analyst (BA)',
    desc: 'Làm rõ yêu cầu, mô tả luồng nghiệp vụ, ngoại lệ và tiêu chí nghiệm thu cho Dev và Tester.',
    perms: permissions(),
  },
  designer: {
    department: 'product', label: 'UX/UI Designer',
    desc: 'Thiết kế luồng sử dụng, giao diện, trạng thái và yêu cầu khả năng tiếp cận. Bàn giao chi tiết cho Frontend.',
    perms: permissions(worker),
  },
  researcher: {
    department: 'product', label: 'Nghiên cứu / Phân tích',
    desc: 'Đọc tài liệu và mã nguồn, so sánh phương án rồi báo cáo kèm bằng chứng.',
    perms: permissions(),
  },
  dev: {
    defaultEffort: 'high',
    department: 'engineering', label: 'Lập trình viên',
    desc: 'Triển khai tính năng từ giao diện đến máy chủ, viết kiểm thử và bàn giao thay đổi trong worktree của ticket.',
    perms: permissions(worker),
  },
  frontend: {
    department: 'engineering', label: 'Frontend Developer',
    desc: 'Xây dựng giao diện, tích hợp dữ liệu, kiểm tra hiển thị trên nhiều màn hình và khả năng tiếp cận.',
    perms: permissions(worker),
  },
  backend: {
    defaultEffort: 'high',
    department: 'engineering', label: 'Backend Developer',
    desc: 'Triển khai API, logic nghiệp vụ, lưu trữ dữ liệu và kiểm thử các trường hợp lỗi.',
    perms: permissions(worker),
  },
  data: {
    department: 'engineering', label: 'Data Engineer',
    desc: 'Thiết kế lược đồ, viết migration và kiểm tra tính toàn vẹn dữ liệu bằng dữ liệu thử.',
    perms: permissions(worker),
  },
  tester: {
    defaultEffort: 'low',
    department: 'quality', label: 'QA Tester',
    desc: 'Dựa vào tiêu chí nghiệm thu để lập ca kiểm thử, chạy kiểm thử hồi quy và báo kết quả có bằng chứng.',
    perms: permissions(),
  },
  reviewer: {
    defaultEffort: 'medium',
    department: 'quality', label: 'Code Reviewer',
    desc: 'Duyệt diff độc lập, kiểm tra chất lượng và độ bao phủ kiểm thử rồi duyệt hoặc trả lại kèm nhận xét.',
    perms: permissions({ ...worker, review: true }),
  },
  devops: {
    department: 'platform', label: 'DevOps Engineer',
    desc: 'Bảo trì CI/CD, cấu hình build, môi trường thử và tài liệu triển khai. Báo bạn trước thay đổi trên production.',
    perms: permissions(worker),
  },
  sre: {
    department: 'platform', label: 'SRE',
    desc: 'Theo dõi độ tin cậy, thiết kế cảnh báo, kiểm tra khả năng khôi phục và viết quy trình xử lý sự cố.',
    perms: permissions(worker),
  },
  security: {
    department: 'security', label: 'Security Auditor', readOnly: true,
    desc: 'Rà soát tĩnh mã nguồn và cấu hình của dự án. Báo vị trí, ảnh hưởng và đề xuất vá. Phạm vi chỉ gồm kiểm tra phòng thủ tại chỗ, không quét mục tiêu, viết exploit hay thử xâm nhập.',
    perms: permissions(),
  },
  librarian: {
    department: 'knowledge', label: 'Tra cứu & Tạo ảnh', readOnly: true, desk: true,
    desc: 'Bàn tra cứu dùng chung của phòng ban: agent gửi câu hỏi tài liệu/kiến thức hoặc yêu cầu tạo ảnh bằng hq ask / hq image. Trả lời qua Gemini API, hoặc CEO chuyển tay qua Gemini/ChatGPT web, nên không tốn token của CLI lập trình.',
    perms: permissions({ message: false }),
  },
};

export const KINDS = {
  claude: { label: 'Claude Code' },
  codex: { label: 'Codex' },
  agy: { label: 'Antigravity' },
};

// projectRoster đã chọn mức của vị trí trước mức của agent.
export function resolveEffort({ role, effort }) {
  return effort || ROLES[role]?.defaultEffort || '';
}

export function defaultPerms(role) {
  return structuredClone((Object.hasOwn(ROLES, role) ? ROLES[role] : ROLES.dev).perms);
}

export const reportsTo = (agent, manager) => agent.reportsTo === manager.id || Boolean(
  manager.deputyOf && agent.teamId === manager.teamId && agent.reportsTo === manager.deputyOf);

/** agent `from` có được giao việc cho agent `to` không */
export function canAssign(from, to) {
  if (!from || !to) return false;
  if (!from.perms?.createTicket) return false;
  const list = from.perms.assign || [];
  if (list.includes('*')) return true;
  if (from.id === to.id) return list.includes('self');
  if (list.includes(to.id)) return true;
  if (list.includes(`role:${to.role}`)) return true;
  const department = ROLES[to.role]?.department;
  if (department && list.includes(`department:${department}`)) return true;
  if (list.includes('reports') && reportsTo(to, from)) return true;
  return false;
}

/** agent có làm việc trong dự án này không */
export const inProject = (agent, projectId) => !agent.projects?.length || agent.projects.includes('*') || agent.projects.includes(projectId);

export function chooseCoordinator(agents, projectId) {
  return agents.filter((agent) => agent.enabled !== false && inProject(agent, projectId))
    .sort((a, b) => (ROLES[b.role]?.commandPriority || 0) - (ROLES[a.role]?.commandPriority || 0))[0];
}

export function slug(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}
