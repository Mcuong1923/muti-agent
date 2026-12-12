const PROJECT_ID = /^(?=.{1,32}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function driveProjectIds(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !Array.from(value).every((id) => typeof id === 'string' && PROJECT_ID.test(id))) {
    throw new Error('Danh sách ID dự án Drive không hợp lệ');
  }
  return [...new Set(value)];
}

export function driveAllowed(config, projectId) {
  if (!config || config.enabled !== true || typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) return false;
  try {
    return driveProjectIds(config.projectIds).includes(projectId);
  } catch {
    return false;
  }
}
