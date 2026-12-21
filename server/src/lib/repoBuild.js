import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { getConfig } from '../config.js';
import { exists, toPosix } from './util.js';
import { renderSvgBuffer } from './svg.js';

const EXT = new Set(['.png', '.svg']);
const START = '<!-- hd-icons:start -->';
const END = '<!-- hd-icons:end -->';
const CATEGORIES = ['border-radius', 'circle', 'svg'];
const CATEGORY_LABEL = { 'border-radius': '圆角矩形', circle: '圆形', svg: '矢量' };
const PREVIEW_DIR = 'docs/preview';
const PREVIEW_NAME = 'icons.png';
/** 旧版本按分类生成的合图，重建时清理 */
const LEGACY_SHEET_RE = /^(border-radius|circle|svg)(-\d+)?\.png$/i;
/** 项目根目录的手工预览图 */
const LEGACY_ROOT_RE = /^_icons\.(png|jpe?g|webp|gif|svg)$/i;
const MARKER_RE = /<!--\s*hd-icons:start\s*-->[\s\S]*?<!--\s*hd-icons:end\s*-->/i;

function log(onLog, level, message) {
  if (typeof onLog === 'function') onLog(level, message);
}

function listIcons(root, dirName) {
  const dir = path.join(root, dirName);
  if (!exists(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && EXT.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => ({
      name: path.basename(entry.name, path.extname(entry.name)),
      file: path.join(dir, entry.name),
      ext: path.extname(entry.name).toLowerCase(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function iconThumb(icon, size) {
  if (icon.ext === '.svg') {
    const buffer = await fsp.readFile(icon.file);
    if (!buffer.length) throw new Error(`SVG 文件为空: ${path.basename(icon.file)}`);
    return renderSvgBuffer(buffer, size);
  }
  return sharp(icon.file)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

// 单张合图的尺寸参数：格子更小、每行更多，图标统一缩到 64px
const TILE = 96;
const GAP = 10;
const ICON = 64;
const PAD = 24;
const GROUP_GAP = 24;

/**
 * 把所有分类的图标合成到一张白底总览图里：
 * 分类之间留出更大的间距并单独起行，图标之间的格子用浅色描边区分。
 */
async function composeOverview(groups, { onLog }) {
  const total = groups.reduce((count, group) => count + group.icons.length, 0);
  if (!total) return null;

  const columns = Math.min(total, total <= 96 ? 12 : total <= 260 ? 16 : 20);
  const cellW = TILE + GAP;
  const rows = [];
  let cursor = PAD;
  let previousCat = '';
  for (const group of groups) {
    for (let i = 0; i < group.icons.length; i += columns) {
      if (i === 0 && previousCat && previousCat !== group.cat) cursor += GROUP_GAP;
      rows.push({ cat: group.cat, icons: group.icons.slice(i, i + columns), y: cursor });
      cursor += TILE + GAP;
      if (i === 0) previousCat = group.cat;
    }
  }
  const width = PAD * 2 + columns * cellW - GAP;
  const height = cursor - GAP + PAD;

  let cells = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  cells += `<rect width="${width}" height="${height}" fill="#ffffff"/>`;
  for (const row of rows) {
    row.icons.forEach((_, index) => {
      const x = PAD + index * cellW;
      cells +=
        `<rect x="${x + 0.5}" y="${row.y + 0.5}" width="${TILE - 1}" height="${TILE - 1}"` +
        ` rx="20" fill="#ffffff" stroke="#e6eaf2" stroke-width="1"/>`;
    });
  }
  cells += '</svg>';

  const inset = Math.round((TILE - ICON) / 2);
  const layers = [{ input: Buffer.from(cells), left: 0, top: 0 }];
  for (const row of rows) {
    for (let index = 0; index < row.icons.length; index += 1) {
      const icon = row.icons[index];
      let thumb;
      try {
        thumb = await iconThumb(icon, ICON);
      } catch (err) {
        log(onLog, 'warn', `  跳过无法渲染的文件 ${path.basename(icon.file)}: ${err.message}`);
        continue;
      }
      layers.push({
        input: thumb,
        left: PAD + index * cellW + inset,
        top: row.y + inset,
      });
    }
  }

  // palette 量化让扁平色块合图体积更小
  return sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite(layers)
    .png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 })
    .toBuffer();
}

/** 生成一张白底总览合图，并清理旧版分类合图 */
async function writeOverview(root, { onLog }) {
  const cfg = getConfig();
  const groups = [];
  let total = 0;
  for (const cat of CATEGORIES) {
    const icons = listIcons(root, cfg.repo.dirs[cat] || cat);
    if (!icons.length) continue;
    groups.push({ cat, icons });
    total += icons.length;
  }

  const dir = path.join(root, PREVIEW_DIR);
  await fsp.mkdir(dir, { recursive: true });
  let removed = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !LEGACY_SHEET_RE.test(entry.name)) continue;
    try {
      await fsp.unlink(path.join(dir, entry.name));
      removed += 1;
    } catch {
      /* ignore */
    }
  }
  if (removed) log(onLog, 'info', `  已清理 ${removed} 张旧分类合图`);
  if (!total) return [];

  const buffer = await composeOverview(groups, { onLog });
  const full = path.join(dir, PREVIEW_NAME);
  await fsp.writeFile(full, buffer);
  const rel = toPosix(path.relative(root, full));
  log(onLog, 'info', `  合成 ${rel} · ${total} 个图标 · ${(buffer.length / 1024).toFixed(0)} KB`);
  return [{ category: 'all', rel, count: total, size: buffer.length }];
}

function buildReadmeBlock({ counts, dirs, sheet, total }) {
  const lines = [START, '', '## ✨ 图标预览', ''];
  if (sheet) {
    lines.push('<details>', `<summary>点击展开图标预览（共 ${total} 个）</summary>`, '');
    lines.push('<p align="center">', `  <img src="${sheet.rel}" alt="图标预览" width="100%" />`, '</p>');
    lines.push('', '</details>', '');
  } else {
    lines.push(`共 ${total} 个图标。`, '');
  }
  lines.push('| 分类 | 目录 | 数量 |', '| --- | --- | --- |');
  for (const cat of CATEGORIES) {
    lines.push(`| ${CATEGORY_LABEL[cat]} | \`${dirs[cat] || cat}/\` | ${counts[cat] || 0} |`);
  }
  lines.push('', END);
  return lines.join('\n');
}

function readmeTemplate(root, dirs) {
  const name = path.basename(root) || 'icons';
  return [
    `# ${name}`,
    '',
    '> 一套可直接用于应用与网站的图标资源，按圆角矩形、圆形与原始矢量分类维护。',
    '',
    '## 目录结构',
    '',
    `- \`${dirs['border-radius'] || 'border-radius'}/\`：圆角矩形 PNG 图标`,
    `- \`${dirs.circle || 'circle'}/\`：圆形 PNG 图标`,
    `- \`${dirs.svg || 'svg'}/\`：原始矢量 SVG 图标`,
    '',
    '## 使用方式',
    '',
    '1. 从对应目录下载所需图标；',
    '2. 在 iCon Studio 中导入素材、编辑并发布；',
    '3. 点击「重建 README 与合图」即可刷新下方预览与统计。',
    '',
    '`icons.json` 提供完整的文件清单，便于脚本或站点读取。',
    '',
  ].join('\n');
}

function isPreviewUrl(url) {
  const value = String(url || '').trim().replace(/^\.\//, '');
  if (!value) return false;
  if (LEGACY_ROOT_RE.test(value)) return true;
  if (/^docs\/preview\//i.test(value)) return true;
  return /_icons\.(png|jpe?g|webp|gif|svg)$/i.test(value);
}

function previewUrlInLine(line) {
  const md = /!\[[^\]]*\]\(\s*<?([^)\s>]+)/.exec(line);
  if (md && isPreviewUrl(md[1])) return md[1];
  const html = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(line);
  if (html && isPreviewUrl(html[1])) return html[1];
  return null;
}

function anyImageInLine(line) {
  return /!\[[^\]]*\]\(/.test(line) || /<img\b/i.test(line);
}

/**
 * 在旧 README 中定位已有预览区：包含 docs/preview 或 _icons 图片的段落；
 * 没有这类图片时，退回到「预览 / Preview」标题下的图片区。
 * 向上扩展到最近的标题，向下扩展到下一个同级或更高级标题。
 */
function locatePreviewRegion(lines) {
  let first = -1;
  let last = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (!previewUrlInLine(lines[i])) continue;
    if (first === -1) first = i;
    last = i;
  }

  let start = first;
  if (first === -1) {
    const headingIndex = lines.findIndex((line) => /^#{1,6}\s+.*(?:预览|preview)/i.test(line));
    if (headingIndex === -1) return null;
    const level = (/^(#{1,6})/.exec(lines[headingIndex]) || ['', '##'])[1].length;
    let imageIndex = -1;
    for (let i = headingIndex + 1; i < lines.length; i += 1) {
      const heading = /^(#{1,6})\s+/.exec(lines[i]);
      if (heading && heading[1].length <= level) break;
      if (anyImageInLine(lines[i])) {
        imageIndex = i;
        break;
      }
    }
    if (imageIndex === -1) return null;
    first = imageIndex;
    last = imageIndex;
    for (let i = imageIndex + 1; i < lines.length; i += 1) {
      const heading = /^(#{1,6})\s+/.exec(lines[i]);
      if (heading && heading[1].length <= level) break;
      if (anyImageInLine(lines[i])) last = i;
    }
    start = headingIndex;
  } else {
    for (let i = first; i >= 0 && first - i <= 40; i -= 1) {
      if (/^#{1,2}\s+/.test(lines[i])) {
        start = i;
        break;
      }
      if (/^#{3,6}\s+/.test(lines[i]) && /预览|preview|总览|图标|icons?/i.test(lines[i])) {
        start = i;
        break;
      }
    }
  }

  if (start === first) {
    // 没有标题时，把紧挨着的空行与 HTML 包裹一起替换掉
    while (start > 0) {
      const prev = lines[start - 1].trim();
      if (!prev || /^<\/?(p|div|center)\b/i.test(prev) || previewUrlInLine(prev)) start -= 1;
      else break;
    }
  }

  let end = last;
  for (let i = last + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^#{1,2}\s+/.test(line)) break;
    if (!trimmed || previewUrlInLine(line) || /^#{3,6}\s+/.test(line) || /^<\/?(p|div|center)\b/i.test(trimmed)) {
      end = i;
      continue;
    }
    break;
  }
  while (end > start && !lines[end].trim()) end -= 1;
  return { start, end };
}

function tidyDoc(text) {
  const body = text.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '');
  return body + '\n';
}

async function writeReadme(root, { readmeFile, block, dirs, onLog }) {
  const full = path.join(root, readmeFile);
  let text = '';
  if (exists(full)) text = await fsp.readFile(full, 'utf8');

  const marker = MARKER_RE.exec(text);
  // 旧版本把自动块追加在文末，用户手写的预览区可能还在前面，先把自动块摘掉再找
  const rest = marker
    ? text.slice(0, marker.index) + '\n' + text.slice(marker.index + marker[0].length)
    : text;
  const region = locatePreviewRegion(rest.split(/\r?\n/));

  let next;
  let mode;
  if (region) {
    const lines = rest.split(/\r?\n/);
    const before = lines.slice(0, region.start).join('\n');
    const after = lines.slice(region.end + 1).join('\n');
    next = tidyDoc([before, block, after].filter((part) => part.trim()).join('\n\n'));
    mode = '已替换原有预览区';
  } else if (marker) {
    next = tidyDoc(text.replace(MARKER_RE, block));
    mode = '标记区已更新';
  } else if (text.trim()) {
    next = tidyDoc(text + '\n\n' + block);
    mode = '已追加图标预览';
  } else {
    next = tidyDoc(readmeTemplate(root, dirs) + block);
    mode = '已生成 README';
  }
  await fsp.writeFile(full, next, 'utf8');
  log(onLog, 'ok', `  README ${mode} · ${readmeFile}`);
}

/** 删除项目根目录遗留的 _icons 预览图 */
async function removeLegacyRootPreviews(root, { onLog }) {
  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !LEGACY_ROOT_RE.test(entry.name)) continue;
    try {
      await fsp.unlink(path.join(root, entry.name));
      log(onLog, 'info', `  已删除根目录旧预览图 ${entry.name}`);
    } catch {
      /* ignore */
    }
  }
}

/** 生成图标清单 icons.json，供站点或下游脚本读取 */
async function writeManifest(root, { file = 'icons.json', onLog }) {
  const cfg = getConfig();
  const categories = {};
  let total = 0;
  for (const cat of CATEGORIES) {
    const icons = listIcons(root, cfg.repo.dirs[cat] || cat).map((icon) => ({
      name: icon.name,
      file: toPosix(path.relative(root, icon.file)),
      size: fs.statSync(icon.file).size,
    }));
    categories[cat] = icons;
    total += icons.length;
  }
  const manifest = {
    generatedBy: 'iCon Studio',
    generatedAt: new Date().toISOString(),
    total,
    categories,
  };
  const full = path.join(root, file);
  await fsp.writeFile(full, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  log(onLog, 'ok', `  icons.json 已更新 · ${total} 个图标`);
  return { file, total };
}

/**
 * 内置构建：统计分类、生成单张总览合图、更新 README 引用块与 icons.json
 */
export async function buildRepo({ onLog } = {}) {
  const cfg = getConfig();
  const root = cfg.repo.path;
  if (!root) throw new Error('未配置项目路径');
  if (!exists(root)) throw new Error('项目路径不存在: ' + root);
  const started = Date.now();

  const counts = { 'border-radius': 0, circle: 0, svg: 0 };
  for (const cat of Object.keys(counts)) {
    counts[cat] = listIcons(root, cfg.repo.dirs[cat] || cat).length;
  }
  log(onLog, 'info', `  统计: 圆角矩形 ${counts['border-radius']} · 圆形 ${counts.circle} · 矢量 ${counts.svg}`);

  const sheets = await writeOverview(root, { onLog });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const block = buildReadmeBlock({ counts, dirs: cfg.repo.dirs, sheet: sheets[0], total });
  await writeReadme(root, { readmeFile: 'README.md', block, dirs: cfg.repo.dirs, onLog });
  await removeLegacyRootPreviews(root, { onLog });
  const manifest = await writeManifest(root, { onLog });

  return {
    counts,
    sheets,
    manifest,
    total,
    durationMs: Date.now() - started,
  };
}
