import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Resvg } from '@resvg/resvg-js';
import { getConfig } from '../config.js';
import { exists, toPosix } from './util.js';
import { renderSvgBuffer } from './svg.js';

const EXT = new Set(['.png', '.svg']);
const START = '<!-- hd-icons:start -->';
const END = '<!-- hd-icons:end -->';
const CATEGORY_LABEL = { 'border-radius': '圆角矩形', circle: '圆形', svg: '矢量' };
const MAX_PER_SHEET = 240;

function log(onLog, level, message) {
  if (typeof onLog === 'function') onLog(level, message);
}

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
}

function truncate(name, max = 18) {
  const chars = [...String(name)];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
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
  if (icon.ext === '.svg') return renderSvgBuffer(await fsp.readFile(icon.file), size);
  return sharp(icon.file)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

async function composeSheet(icons, { columns, labels }) {
  const tile = 168;
  const gap = 16;
  const labelH = labels ? 28 : 0;
  const pad = 22;
  const cellW = tile + gap;
  const cellH = tile + labelH + gap;
  const rows = Math.ceil(icons.length / columns);
  const width = pad * 2 + columns * cellW - gap;
  const height = pad * 2 + rows * cellH - gap;

  let back = '';
  icons.forEach((icon, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = pad + col * cellW;
    const y = pad + row * cellH;
    back += `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="26" fill="#8a94a8" fill-opacity="0.1"/>`;
    if (labels) {
      back += `<text x="${x + tile / 2}" y="${y + tile + 19}" text-anchor="middle" font-family="Noto Sans SC, Microsoft YaHei, PingFang SC, Segoe UI, sans-serif" font-size="13" fill="#8d97ab">${escapeXml(truncate(icon.name))}</text>`;
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${back}</svg>`;
  const bg = Buffer.from(
    new Resvg(svg, { background: 'rgba(0,0,0,0)', font: { loadSystemFonts: true }, logLevel: 'error' })
      .render()
      .asPng(),
  );

  const layers = [];
  for (let i = 0; i < icons.length; i += 1) {
    const icon = icons[i];
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = pad + col * cellW;
    const y = pad + row * cellH;
    const thumb = await iconThumb(icon, tile - 40);
    layers.push({ input: thumb, left: x + 20, top: y + 20 });
  }
  return sharp(bg).composite(layers).png({ compressionLevel: 9 }).toBuffer();
}

/** 生成各分类的合图（超大分类自动分页） */
async function writePreviews(root, { previewDir, columns, labels, onLog }) {
  const files = [];
  const categories = ['border-radius', 'circle', 'svg'];
  for (const cat of categories) {
    const dirName = getConfig().repo.dirs[cat] || cat;
    const icons = listIcons(root, dirName);
    if (!icons.length) continue;
    const pages = [];
    for (let i = 0; i < icons.length; i += MAX_PER_SHEET) pages.push(icons.slice(i, i + MAX_PER_SHEET));
    for (let p = 0; p < pages.length; p += 1) {
      const fileName = p === 0 ? `${cat}.png` : `${cat}-${p + 1}.png`;
      const buffer = await composeSheet(pages[p], { columns, labels });
      const full = path.join(root, previewDir, fileName);
      await fsp.mkdir(path.dirname(full), { recursive: true });
      await fsp.writeFile(full, buffer);
      const rel = toPosix(path.relative(root, full));
      files.push({ category: cat, rel, count: pages[p].length, size: buffer.length });
      log(onLog, 'info', `  合成 ${rel} · ${pages[p].length} 个图标 · ${(buffer.length / 1024).toFixed(0)} KB`);
    }
  }
  return files;
}

function buildReadmeBlock({ counts, sheets, previewsEnabled }) {
  const total = counts['border-radius'] + counts.circle + counts.svg;
  const lines = [START, '', '## 图标总览', '', `共 **${total}** 个图标 · 由 HD-Icons Studio 自动生成`, ''];
  lines.push('| 分类 | 数量 |', '| --- | --- |');
  for (const cat of ['border-radius', 'circle', 'svg']) {
    lines.push(`| ${CATEGORY_LABEL[cat]} | ${counts[cat]} |`);
  }
  lines.push('');
  if (previewsEnabled) {
    for (const cat of ['border-radius', 'circle', 'svg']) {
      const list = sheets.filter((s) => s.category === cat);
      if (!list.length) continue;
      lines.push(`### ${CATEGORY_LABEL[cat]}`, '');
      for (const sheet of list) lines.push(`![${CATEGORY_LABEL[cat]}图标预览](${sheet.rel})`);
      lines.push('');
    }
  }
  lines.push(END);
  return lines.join('\n');
}

async function writeReadme(root, { readmeFile, block, onLog }) {
  const full = path.join(root, readmeFile);
  let text = '';
  if (exists(full)) text = await fsp.readFile(full, 'utf8');
  const re = /<!--\s*hd-icons:start\s*-->[\s\S]*?<!--\s*hd-icons:end\s*-->/i;
  let next;
  if (re.test(text)) {
    next = text.replace(re, block);
  } else {
    next = (text ? text.replace(/\s*$/, '') + '\n\n' : '# HD-Icons\n\n') + block + '\n';
  }
  await fsp.writeFile(full, next, 'utf8');
  log(onLog, 'ok', `  README 已更新 · ${readmeFile}`);
}

/**
 * 内置构建：统计分类、生成合图、更新 README 引用块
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

  const sheets = await writePreviews(root, {
    previewDir: 'docs/preview',
    columns: 8,
    labels: true,
    onLog,
  });

  const block = buildReadmeBlock({ counts, sheets, previewsEnabled: true });
  await writeReadme(root, { readmeFile: 'README.md', block, onLog });

  return {
    counts,
    sheets,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    durationMs: Date.now() - started,
  };
}
