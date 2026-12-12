// A queued switch and the order of saved accounts do not change which account owns the readings.
export function currentAiAccount(tool) {
  return tool?.now == null ? null : tool.list?.find((account) => account?.id === tool.now) || null;
}

export const aiAccountName = (a) => a.label || String(a.email || '').split('@')[0] || a.name || a.id;

function reading(row, now) {
  const reset = row?.resetsAt;
  const futureReset = Number.isFinite(reset) && reset > now;
  const live = reset == null || reset === 0 || futureReset;
  const valid = live && Number.isFinite(row?.pct) && row.pct >= 0 && row.pct <= 100;
  return { pct: valid ? row.pct : null, resetsAt: futureReset ? reset : null };
}

function planRows(windows, tr, now) {
  return [['session', 'mac.plan.fiveHour'], ['weekly', 'mac.plan.week']].map(([key, label]) => ({
    label: tr(label), ...reading(windows?.find((w) => w?.key === key), now),
  }));
}

export function codexRows(account, tr, now = Date.now()) {
  return planRows(account?.note === 'signedOut' ? [] : account?.windows, tr, now);
}

export function antigravityRows(account, picked, now = Date.now()) {
  const rows = (account?.rows || []).filter((r) => r?.label).map((r) => ({
    label: r.label, picked: r.picked, ...reading(r, now),
  }));
  if (account && picked && !rows.some((r) => r.label === picked)) {
    rows.unshift({ label: picked, picked: true, pct: null, resetsAt: null });
  }
  return rows;
}

export function usageMeters(limits, ai, tr, now = Date.now()) {
  const meters = [];
  function addRows(tool, account, rows) {
    for (const { label, pct, resetsAt } of rows) {
      meters.push({ title: label ? `${tool} · ${label}` : tool, account, pct, resetsAt });
    }
  }
  const slug = limits?.auto?.now;
  const claude = slug ? limits.others?.find((a) => a.name === slug) : limits;
  const claudeName = claude?.label || slug || '';
  const windows = claude?.expired ? [] : claude?.windows || [
    { ...claude?.five, key: 'session' }, { ...claude?.seven, key: 'weekly' },
  ];
  const claudeRows = planRows(windows, tr, now);
  for (const row of windows) {
    if (row?.label && row.key !== 'session' && row.key !== 'weekly') claudeRows.push({ label: row.label, ...reading(row, now) });
  }

  addRows('Claude', claudeName, claudeRows);
  const codex = currentAiAccount(ai?.codex);
  addRows('Codex', codex ? aiAccountName(codex) : '', codexRows(codex, tr, now));

  const ag = currentAiAccount(ai?.ag);
  const rows = antigravityRows(ag, ai?.ag?.picked, now);
  addRows('Antigravity', ag ? aiAccountName(ag) : '', rows.length ? rows : [{ pct: null, resetsAt: null }]);
  return meters;
}
