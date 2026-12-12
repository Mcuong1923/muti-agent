import { randomUUID } from 'node:crypto';
import { ROLES, chooseCoordinator, canAssign, defaultPerms, inProject, reportsTo } from './roles.mjs';
import { CLAUDE_MODELS, CODEX_FALLBACK } from './catalog.mjs';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const MODELS = { codex: CODEX_FALLBACK, claude: CLAUDE_MODELS, agy: [] };

export const LIBRARIAN_POSITION = { id: 'librarian', title: 'Tra cứu & Tạo ảnh', role: 'librarian', duties: 'Trả lời câu hỏi tài liệu, kiến thức và tạo ảnh cho cả phòng ban để tiết kiệm token của CLI lập trình.' };
const DEPUTY_TITLE = 'Tech Lead phụ';

const STANDARD_POSITIONS = [
  { id: 'lead', title: 'Tech Lead', role: 'lead', duties: 'Chia việc, sắp thứ tự phụ thuộc, theo dõi tiến độ và tổng hợp kết quả gửi CTO.' },
  { id: 'ba', title: 'Business Analyst', role: 'ba', duties: 'Làm rõ yêu cầu, xác định luồng nghiệp vụ và viết tiêu chí nghiệm thu.' },
  { id: 'dev', title: 'Developer', role: 'dev', duties: 'Triển khai tính năng, viết kiểm thử và bàn giao thay đổi cho Lead.' },
  { id: 'tester', title: 'QA Tester', role: 'tester', duties: 'Kiểm thử theo tiêu chí nghiệm thu, xác nhận hồi quy và báo lỗi kèm kết quả.' },
  { id: 'devops', title: 'DevOps Engineer', role: 'devops', duties: 'Chuẩn bị môi trường thử nghiệm, kiểm tra build và duy trì CI/CD.' },
  { id: 'security', title: 'Security Auditor', role: 'security', duties: 'Rà soát tĩnh mã nguồn và cấu hình, ghi nhận phát hiện và đề xuất bản vá.' },
  LIBRARIAN_POSITION,
];

export function standardPositions() {
  return STANDARD_POSITIONS.map((position) => ({ ...position, agentId: '', effort: '' }));
}

export function parseEffort(value) {
  if (!value) return '';
  if (!EFFORTS.includes(value)) throw new Error('Mức suy luận không hợp lệ');
  return value;
}

export const teamOf = (db, project) => db.teams.find((team) => team.id === project.teamId);
/** Phòng ban của dự án có bàn Tra cứu & Tạo ảnh không */
export const deskOf = (db, project) => (project && teamOf(db, project)?.positions.find((p) => ROLES[p.role]?.desk)) || null;

export function companyCto(db) {
  const candidates = db.agents.filter((agent) => agent.role === 'cto' && agent.enabled !== false);
  return db.settings.ctoAgentId ? candidates.find((a) => a.id === db.settings.ctoAgentId) : candidates[0];
}

export function projectRoster(db, project) {
  if (!project) return [];
  const enabled = db.agents.filter((a) => a.enabled !== false);
  const team = teamOf(db, project);
  const cto = companyCto(db);
  if (!team) return enabled.filter((a) => a.id === cto?.id || (!a.teamOnly && inProject(a, project.id)));

  const byId = new Map(enabled.map((agent) => [agent.id, agent]));
  const holder = deputy => {
    const agent = byId.get(team.positions.find(p => p.role === 'lead' && Boolean(p.deputy) === deputy)?.agentId);
    return agent && inProject(agent, project.id) ? agent.id : '';
  };
  const leadId = holder(false) || holder(true);
  const roster = cto ? [{ ...cto, reportsTo: '', teamId: team.id }] : [];
  for (const position of team.positions) {
    const base = byId.get(position.agentId);
    if (!base || base.id === cto?.id || !inProject(base, project.id)) continue;
    roster.push({
      ...base,
      role: position.role,
      positionId: position.id,
      positionTitle: position.title,
      duties: position.duties,
      effort: position.effort || base.effort,
      teamId: team.id,
      reportsTo: position.role === 'lead' ? cto?.id || '' : leadId,
      ...(position.deputy && leadId !== base.id ? { deputyOf: leadId } : {}),
      perms: defaultPerms(position.role),
    });
  }
  // Nhóm dự phòng: luôn sẵn sàng cho mọi dự án có phòng ban, để nhận việc thay khi tài khoản CLI hết hạn mức
  const standby = db.teams.find((t) => t.standby && t.id !== team.id);
  for (const position of standby?.positions || []) {
    const base = byId.get(position.agentId);
    if (!base || base.id === cto?.id || roster.some((a) => a.id === base.id) || !inProject(base, project.id)) continue;
    roster.push({
      ...base, role: position.role, positionTitle: position.title, duties: position.duties, effort: position.effort || base.effort,
      teamId: team.id, standby: true, reportsTo: position.role === 'lead' ? cto?.id || '' : leadId, perms: defaultPerms(position.role),
    });
  }
  return roster;
}

export function projectCoordinator(db, project) {
  if (!project) return null;
  const roster = projectRoster(db, project);
  return roster.find((a) => a.id === companyCto(db)?.id)
    || (project.teamId ? null : chooseCoordinator(roster, project.id));
}

export function canDelegate(from, to) {
  if (!canAssign(from, to)) return false;
  if (!from.teamId) return true;
  if (from.teamId !== to.teamId) return false;
  if (from.role === 'cto') return to.role === 'lead' && to.reportsTo === from.id;
  if (from.role === 'lead') return to.id === from.id || reportsTo(to, from);
  return true;
}

export function openTickets(db, projectId) {
  return db.tickets.filter((t) => t.projectId === projectId && (t.lock || !['done', 'cancelled'].includes(t.status)));
}

export function setProjectTeam(db, project, teamId) {
  if (teamId && !db.teams.some((team) => team.id === teamId)) throw new Error('Không có phòng ban này');
  if (teamId !== (project.teamId || '') && openTickets(db, project.id).length) {
    throw new Error('Hãy hoàn tất hoặc hủy ticket đang mở trước khi chuyển phòng ban của dự án');
  }
  project.teamId = teamId;
}

export function changeOrganization(db, section, input) {
  if (section === 'cto') {
    const next = db.agents.find((a) => a.id === input.id && a.role === 'cto' && a.enabled !== false);
    if (!next) throw new Error('Chọn một agent CTO đang bật');
    if (db.teams.some((team) => team.positions.some((p) => p.agentId === next.id))) {
      throw new Error('Gỡ agent khỏi vị trí trong phòng ban trước khi bổ nhiệm CTO');
    }
    if (companyCto(db)?.id !== next.id && db.projects.some((p) => p.teamId && openTickets(db, p.id).length)) {
      throw new Error('Hãy hoàn tất hoặc hủy các ticket phòng ban đang mở trước khi đổi CTO');
    }
    db.settings.ctoAgentId = next.id;
    return next;
  }

  const teamId = section === 'team' ? input.id : input.teamId;
  let team = db.teams.find((item) => item.id === teamId);
  if (teamId && !team) throw new Error('Không có phòng ban này');
  if (section === 'team') {
    if (input.op === 'delete') {
      if (!team) throw new Error('Chọn phòng ban cần xóa');
      const projects = db.projects.filter((p) => p.teamId === team.id);
      if (projects.some((p) => openTickets(db, p.id).length)) {
        throw new Error('Hãy hoàn tất hoặc hủy ticket đang mở trước khi xóa phòng ban');
      }
      for (const p of projects) p.teamId = '';
      db.teams = db.teams.filter((item) => item !== team);
      return team;
    }
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Nhập tên phòng ban');
    if (!team) {
      team = { id: randomUUID(), positions: input.template === 'standard' ? standardPositions() : [] };
      db.teams.push(team);
    }
    team.name = name;
    team.description = String(input.description || '').trim().slice(0, 1200);
    return team;
  }

  if (!team) throw new Error('Chọn phòng ban cho vị trí');
  const current = team.positions.find((position) => position.id === input.id);
  if (input.id && !current) throw new Error('Vị trí đã được xóa hoặc thay đổi');
  const checkVacate = () => {
    const holder = current?.agentId;
    if (holder && db.projects.filter((p) => p.teamId === team.id).some((p) =>
      openTickets(db, p.id).some((t) => t.assignee === holder || t.reviewer === holder))) {
      throw new Error('Vị trí đang có ticket. Hãy giao lại hoặc hoàn tất ticket trước khi đổi người hay vai trò');
    }
  };
  if (input.op === 'delete') {
    if (!current) throw new Error('Chọn vị trí cần xóa');
    checkVacate();
    team.positions = team.positions.filter((p) => p !== current);
    return team;
  }
  const { role } = input;
  if (!Object.hasOwn(ROLES, role) || role === 'cto') throw new Error('Chọn vai trò của phòng ban');
  const title = String(input.title || '').trim().slice(0, 80);
  // Form vị trí đã có vai trò và chức danh; dùng cùng vai trò Lead để giữ quyền hiện có.
  const deputy = role === 'lead' && (typeof input.deputy === 'boolean' ? input.deputy :
    Boolean(current?.deputy) || title.normalize('NFC').toLowerCase() === DEPUTY_TITLE.toLowerCase());
  if (role === 'lead' && team.positions.some(p => p !== current && p.role === 'lead' && Boolean(p.deputy) === deputy)) {
    throw new Error(deputy ? 'Mỗi phòng ban có một Tech Lead phụ' : 'Đặt chức danh “Tech Lead phụ” để thêm vị trí Lead thứ hai');
  }
  const desk = Boolean(ROLES[role].desk);
  if (desk && team.positions.some((p) => p !== current && p.role === role)) {
    throw new Error('Mỗi phòng ban có một bàn Tra cứu & Tạo ảnh');
  }
  // Bàn tra cứu không chạy CLI: trả lời qua Gemini API hoặc CEO chuyển tay
  const agentId = desk ? '' : String(input.agentId || '');
  if (agentId) {
    if (!db.agents.some((a) => a.id === agentId)) throw new Error('Không có agent này');
    if (companyCto(db)?.id === agentId || db.settings.ctoAgentId === agentId) throw new Error('CTO phụ trách toàn công ty');
    if (team.positions.some((p) => p !== current && p.agentId === agentId)) throw new Error('Agent đã có vị trí trong phòng ban này');
  }
  if (current && (role !== current.role || agentId !== current.agentId || deputy !== Boolean(current.deputy))) checkVacate();
  const position = {
    id: current?.id || randomUUID(), role, agentId, effort: desk ? '' : parseEffort(input.effort),
    title: title || (deputy ? DEPUTY_TITLE : ROLES[role].label),
    duties: String(input.duties || '').trim().slice(0, 4000),
    deputy,
  };
  if (current) Object.assign(current, position);
  else team.positions.push(position);
  return team;
}

export function ticketPlans(store, ticket) {
  const plans = [], seen = new Set();
  for (let t = ticket; t && t.projectId === ticket.projectId && !seen.has(t.id); t = store.ticket(t.parentId)) {
    seen.add(t.id);
    if (t.plan) plans.unshift(t);
  }
  return plans;
}

export const pureGreeting = text => /^(?:hi|hello|hey|chào|xin chào|chào bạn)[.! ]*$/iu.test(String(text).trim());
export const implementationRequest = text => /^(?:(?:hãy|vui lòng)\s+)?(?:triển khai|implement|sửa|fix|viết code|thêm tính năng|cập nhật mã)(?:\s|$)/iu.test(String(text).trim());

export function effectiveTicket(store, ticket) {
  const seen = new Set();
  while (ticket?.status === 'cancelled' && ticket.replacedBy && !seen.has(ticket.id)) {
    seen.add(ticket.id);
    const next = store.ticket(ticket.replacedBy);
    if (!next || next.replaces !== ticket.id || next.projectId !== ticket.projectId || next.parentId !== ticket.parentId) break;
    ticket = next;
  }
  return ticket;
}
