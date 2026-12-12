// Reuse the same CLI marks as the HQ dashboard. Unknown people keep readable initials.
const LOGOS = { claude: '/hq-logos/claude.svg', codex: '/hq-logos/codex.svg', agy: '/hq-logos/agy.svg' };

export function initials(name) {
  const words = String(name || '').match(/[\p{L}\p{N}]+/gu) || [];
  const chars = words.length > 1 ? [Array.from(words[0])[0], Array.from(words[1])[0]] : Array.from(words[0] || '').slice(0, 2);
  return chars.join('').toUpperCase().match(/[\p{L}\p{N}]/gu)?.slice(0, 2).join('') || 'A';
}

export function cliLogo(kind, size) {
  if (!Object.hasOwn(LOGOS, kind)) return null;
  const el = document.createElement('span');
  el.className = 'zc-av zc-cli-logo';
  el.style.width = el.style.height = `${size}px`;
  el.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.src = LOGOS[kind]; img.alt = '';
  el.append(img);
  return el;
}

// Show different CLI types first, then fill remaining slots with actual members.
export function groupMembers(members = []) {
  const agents = members.filter((m) => m.kind !== 'me' && m.id !== 'commander');
  const chosen = [], kinds = new Set();
  for (const m of agents) if (Object.hasOwn(LOGOS, m.kind) && !kinds.has(m.kind)) { chosen.push(m); kinds.add(m.kind); }
  for (const m of members) if (!chosen.includes(m)) chosen.push(m);
  return chosen.slice(0, 4);
}
