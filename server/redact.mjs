// Masks secrets (API keys, tokens, passwords, credentials in URLs, IPs, long opaque strings) in anything shown in
// the UI: commands, prompts, transcripts, process labels. Shared by server.mjs and system.mjs.
// OAuth JSON dùng chung cho log cổng và scanner CI, nhận diện theo tên trường.
const OAUTH_JSON = /("(?:access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret)"\s*:\s*)"(?:\\[\s\S]|[^"\\])*"/gi;
export function hasOAuthCredential(s) {
  for (const [entry, prefix] of String(s ?? '').matchAll(OAUTH_JSON)) {
    // Giữ ngưỡng bốn ký tự của guard T-124; log vẫn che cả giá trị ngắn hơn.
    if (entry.length - prefix.length - 2 >= 4) return true;
  }
  return false;
}

const REDACT = [
  [OAUTH_JSON, '$1"•••"'],
  [/(\bbearer\s+)[^\s"']+/gi, '$1•••'],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '•••'],
  [/\bgh[pousr]_[A-Za-z0-9]{10,}/g, '•••'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/g, '•••'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g, '•••'],
  [/(\b(?:api[_-]?key|access[_-]?key|token|secret|password|passwd|pwd|authorization|cookie)\b["']?\s*[:=]\s*["']?)[^\s"'&]+/gi, '$1•••'],
  [/(\/\/)[^\s/:@]+:[^\s/@]+@/g, '$1•••@'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '•••'],
  [/[A-Za-z0-9+_-]{32,}={0,2}/g, '•••'],
];
export const redact = (s) => REDACT.reduce((acc, [re, rep]) => acc.replace(re, rep), String(s ?? ''));
