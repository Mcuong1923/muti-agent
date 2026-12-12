const SKILLS = {
  ui: ['frontend', 'dev', 'designer'],
  server: ['backend', 'dev', 'data'],
  test: ['tester', 'dev', 'frontend', 'backend'],
  docs: ['ba', 'researcher', 'dev', 'frontend', 'backend', 'designer', 'devops', 'tester'],
  ci: ['devops', 'sre'],
};

export const STEAL_AFTER_MS = 5 * 60_000;
export const validSkill = skill => typeof skill === 'string' && Object.hasOwn(SKILLS, skill);

export function poolOrder(members, skill, cliOrder) {
  const roles = SKILLS[skill] || [];
  return members.filter(member => roles.includes(member.role)).sort((a, b) =>
    Number(Boolean(a.standby)) - Number(Boolean(b.standby)) ||
    roles.indexOf(a.role) - roles.indexOf(b.role) ||
    cliOrder.indexOf(a.kind) - cliOrder.indexOf(b.kind));
}
