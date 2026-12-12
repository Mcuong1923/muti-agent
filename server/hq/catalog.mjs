// Danh mục model của từng CLI và gợi ý model theo vai trò.
//  - Claude Code: danh sách cố định, khớp menu chọn model của app Claude (model cũ hơn vẫn chọn được).
//  - Codex: đọc danh mục mà chính Codex CLI lưu ở ~/.codex/models_cache.json (chỉ model hiển thị cho tài khoản).
//  - Antigravity: hỏi `agy models` (xem adapters.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveEffort } from './roles.mjs';
import { antigravityModels } from './adapters.mjs';

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', note: 'cần tín dụng sử dụng' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', note: 'cần tín dụng sử dụng' },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
  { id: 'claude-opus-5', label: 'Claude Opus 5' },
  { id: 'claude-fable-5', label: 'Claude Fable 5', note: 'cần tín dụng sử dụng' },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
  { id: 'claude-opus-4-7', label: 'Claude Opus 4.7' },
  { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', note: 'khả dụng đến 17/12' },
];

/** Khi chưa đọc được danh mục của Codex */
export const CODEX_FALLBACK = [
  { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6-astra', label: 'GPT-6-Astra' },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
  { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
  { id: 'gpt-6-luna', label: 'GPT-6-Luna' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' },
];

/** Bí danh cũ → model đầy đủ (dữ liệu tạo trước khi có danh mục) */
export const MODEL_ALIASES = {
  claude: { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' },
};

export function parseCodexCatalog(json) {
  const list = Array.isArray(json?.models) ? json.models : [];
  return list.filter((m) => m && typeof m.slug === 'string' && m.visibility !== 'hide')
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
    .map((m) => ({ id: m.slug, label: String(m.display_name || m.slug) }));
}

const codexCache = { mtime: 0, list: CODEX_FALLBACK };
export function codexModels(file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json')) {
  try {
    const { mtimeMs } = fs.statSync(file);
    if (mtimeMs !== codexCache.mtime) {
      const list = parseCodexCatalog(JSON.parse(fs.readFileSync(file, 'utf8')));
      codexCache.mtime = mtimeMs;
      codexCache.list = list.length ? list : CODEX_FALLBACK;
    }
  } catch { /* chưa đăng nhập Codex hoặc tệp hỏng: dùng danh sách dự phòng */ }
  return codexCache.list;
}

export function modelCatalog(settings = {}, onUpdate) {
  return { claude: CLAUDE_MODELS, codex: codexModels(), agy: antigravityModels(settings, onUpdate) };
}

export const modelLabel = (catalog, kind, id) => catalog[kind]?.find((m) => m.id === id)?.label || id;

// Gợi ý theo vai trò: mỗi CLI xếp model ưu tiên trước. Lý do ngắn để CEO cân nhắc.
// Codex: Astra (6.3 mới nhất) mạnh nhất cho suy luận sâu, Sol nhanh cho việc hằng ngày, Terra giỏi đọc hình ảnh, Luna rẻ cho việc nhẹ.
// Antigravity: Carbon suy luận sâu, Neon cân bằng, Hydrogen nhanh; Orchestrator ghép model lập kế hoạch với model thực thi.
const pick = (codex, claude, agy, why) => ({ codex, claude, agy, why });
export const RECOMMEND = {
  cto: pick(['gpt-6.3-astra', 'gpt-6.2-astra'], ['claude-opus-5-5', 'claude-fable-5-2'], ['gemini-4-carbon-medium', 'gemini-pro-orchestrator'],
    'Điều phối nhiều dự án cần suy luận sâu và giữ ngữ cảnh dài.'),
  lead: pick(['gpt-6.3-astra', 'gpt-6.2-astra'], ['claude-opus-5-5'], ['gemini-4-carbon-medium', 'gemini-pro-orchestrator-neon'],
    'Thiết kế giải pháp và chia việc cho đội, cần model mạnh.'),
  pm: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5'], ['gemini-4-neon-medium'],
    'Theo dõi tiến độ và ưu tiên, model cân bằng là đủ.'),
  ba: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5', 'claude-opus-5-5'], ['gemini-4-neon-high'],
    'Phân tích yêu cầu và viết tiêu chí nghiệm thu rõ ràng.'),
  designer: pick(['gpt-6.1-terra'], ['claude-opus-5-5'], ['gemini-4-neon-high'],
    'Thiết kế giao diện cần hiểu hình ảnh và bố cục tốt.'),
  researcher: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5'], ['gemini-4-carbon-high'],
    'Đọc nhiều tài liệu và mã nguồn, cần ngữ cảnh dài.'),
  dev: pick(['gpt-6.2-sol', 'gpt-6.3-astra'], ['claude-opus-5-5'], ['gemini-4-neon-high'],
    'Viết code chính, nên dùng model lập trình mạnh nhất.'),
  frontend: pick(['gpt-6.1-terra', 'gpt-6.2-sol'], ['claude-opus-5-5', 'claude-sonnet-5-5'], ['gemini-4-neon-high'],
    'Giao diện cần đọc ảnh chụp màn hình và viết UI chuẩn.'),
  backend: pick(['gpt-6.3-astra', 'gpt-6.2-sol'], ['claude-opus-5-5'], ['gemini-4-carbon-high'],
    'API và logic nghiệp vụ cần suy luận chặt chẽ.'),
  data: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5'], ['gemini-4-neon-medium'],
    'Lược đồ và migration, model cân bằng là đủ.'),
  tester: pick(['gpt-6.2-sol', 'gpt-6-luna'], ['claude-sonnet-5-5', 'claude-haiku-5-5'], ['gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-neon-medium'],
    'Chạy kiểm thử lặp lại nhiều lần, ưu tiên model nhanh và rẻ.'),
  reviewer: pick(['gpt-6.3-astra', 'gpt-6.2-astra'], ['claude-opus-5-5'], ['gemini-4-carbon-medium'],
    'Duyệt code độc lập cần model mạnh để bắt lỗi.'),
  devops: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5'], ['gemini-4-neon-medium'],
    'CI/CD và cấu hình, model cân bằng là đủ.'),
  sre: pick(['gpt-6.2-sol'], ['claude-sonnet-5-5'], ['gemini-4-neon-medium'],
    'Giám sát và quy trình sự cố, model cân bằng là đủ.'),
  security: pick(['gpt-6.3-astra', 'gpt-6.2-astra'], ['claude-opus-5-5'], ['gemini-4-carbon-high'],
    'Rà soát bảo mật cần suy luận sâu để không bỏ sót.'),
};

/** Gợi ý còn dùng được với danh mục hiện tại */
export function recommendations(catalog) {
  return Object.fromEntries(Object.entries(RECOMMEND).map(([role, r]) => [role, {
    why: r.why, effort: resolveEffort({ role }),
    ...Object.fromEntries(['codex', 'claude', 'agy'].map((kind) => [kind, r[kind].filter((id) => catalog[kind]?.some((m) => m.id === id))])),
  }]));
}
