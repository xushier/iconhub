import path from 'node:path';

const EXT_RE = /\.(svg|png|jpe?g|webp|gif|ico|bmp|avif)$/i;
const CJK = '\\u3400-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7af';

/** 将任意文件名/标题规范为图标命名：小写、中文保留、空格与下划线转 - */
export function sanitizeName(raw, maxLength = 60) {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(EXT_RE, '');
  s = s.replace(/@\d+(?:\.\d+)?x\b/g, '');
  s = s.replace(/[（(]\s*\d+\s*[)）]/g, '');
  s = s.replace(/[\s_]+/g, '-');
  s = s.replace(new RegExp(`[^a-z0-9\\-${CJK}]`, 'g'), '-');
  s = s.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (!s) s = 'icon';
  s = s.slice(0, maxLength).replace(/-+$/g, '');
  return s || 'icon';
}

/** 从 URL / 路径推断命名 */
export function nameFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const base = decodeURIComponent(path.posix.basename(u.pathname));
    if (base && base !== '/' && !/^index\./i.test(base)) return sanitizeName(base);
    return sanitizeName(u.hostname.replace(/^www\./, '').split('.')[0]);
  } catch {
    return 'icon';
  }
}

export const UNGROUPED = '未分组';

/** 依据命名前缀（第一个 - 之前）归类文件夹 */
export function folderOf(name) {
  const s = String(name || '').trim();
  if (!s) return UNGROUPED;
  const idx = s.indexOf('-');
  if (idx > 0) return s.slice(0, idx);
  return UNGROUPED;
}

export function nextAvailable(base, taken) {
  if (!taken.has(base)) return base;
  for (let i = 1; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

export function isNameTaken(base, taken) {
  return taken.has(base);
}
