export const DEFAULT_BUDGET_ORDER = ['codex', 'agy', 'claude'];

const CODEX_WINDOWS = ['5 giờ', 'Tuần'];

export function budgetRows(quota, now = Date.now()) {
  return (quota?.order || DEFAULT_BUDGET_ORDER).map((kind) => {
    const usage = quota?.usage?.[kind];
    const windows = (usage?.windows || []).filter((window) => window?.label).map(({ label, pct, resetsAt }) => {
      const reset = Number.isFinite(resetsAt) && resetsAt > 0 && !Number.isNaN(new Date(resetsAt).getTime()) ? resetsAt : null;
      if (!Number.isFinite(pct) || pct < 0 || pct > 100 || (reset !== null && reset <= now)) {
        return { label, pct: null, resetsAt: null };
      }
      return { label, pct, resetsAt: reset };
    });

    return {
      kind,
      account: usage?.account || '',
      out: usage?.until > now || quota?.outMarks?.[kind] > now,
      windows: kind === 'codex'
        ? CODEX_WINDOWS.map((label) => windows.find((window) => window.label === label && window.pct !== null)
          || { label, pct: null, resetsAt: null })
        : windows,
    };
  });
}
