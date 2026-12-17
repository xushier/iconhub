import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const DEFAULT_SIZE = 1024;
const MAX_CANVAS = 16384;
const MIN_VIEWBOX = 0.01;
const UNIT_SCALE = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/**
 * 容器里缺少 fontconfig 配置时继续开启 loadSystemFonts 会不断输出
 * 「Fontconfig error: Cannot load default config file」，此时关闭系统字体加载。
 */
function fontOptions() {
  if (process.platform !== 'linux') return { loadSystemFonts: true };
  return { loadSystemFonts: fs.existsSync('/etc/fonts/fonts.conf') };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function looksLikeSvg(buffer, filename = '') {
  if (/\.svg$/i.test(filename)) return true;
  const head = Buffer.isBuffer(buffer) ? buffer.slice(0, 512).toString('utf8') : String(buffer).slice(0, 512);
  return /<svg[\s>]/i.test(head);
}

/** 解析绝对长度；百分比、em 等无法确定像素的值返回 0 */
function parseLength(value) {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(
    String(value || ''),
  );
  if (!m) return 0;
  const n = Number(m[1]);
  const scale = UNIT_SCALE[(m[2] || 'px').toLowerCase()] || 1;
  const out = n * scale;
  return Number.isFinite(out) && out > 0 ? out : 0;
}

function round(value) {
  const out = Math.round(Number(value) * 1000) / 1000;
  return Number.isFinite(out) ? out : 0;
}

function parseViewBox(value) {
  const parts = String(value || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = parts;
  if (!(w > 0) || !(h > 0)) return null;
  return { x, y, width: w, height: h };
}

/**
 * 补齐画布尺寸：resvg 在 width/height 为 0 或缺失时会 panic，
 * 这里统一写成绝对像素宽高并保证 viewBox 有效。
 */
function ensureCanvas(svg) {
  const match = /<svg\b([^>]*)>/i.exec(svg);
  if (!match) return svg;
  const attrs = match[1];
  const widthAttr = /\swidth\s*=\s*["']([^"']*)["']/i.exec(attrs);
  const heightAttr = /\sheight\s*=\s*["']([^"']*)["']/i.exec(attrs);
  const viewBoxAttr = /\sviewBox\s*=\s*["']([^"']*)["']/i.exec(attrs);

  const box = parseViewBox(viewBoxAttr?.[1]);
  let width = parseLength(widthAttr?.[1]);
  let height = parseLength(heightAttr?.[1]);
  if (!width) width = box?.width || 0;
  if (!height) height = box?.height || 0;
  if (!width) width = DEFAULT_SIZE;
  if (!height) height = DEFAULT_SIZE;
  width = clamp(width, 1, MAX_CANVAS);
  height = clamp(height, 1, MAX_CANVAS);

  const nextBox = box || { x: 0, y: 0, width, height };
  const bx = round(clamp(nextBox.x, -1e7, 1e7));
  const by = round(clamp(nextBox.y, -1e7, 1e7));
  const bw = round(clamp(nextBox.width, MIN_VIEWBOX, 1e7));
  const bh = round(clamp(nextBox.height, MIN_VIEWBOX, 1e7));
  const nextAttrs = attrs
    .replace(/\s+width\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/\s+height\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/\s+viewBox\s*=\s*("[^"]*"|'[^']*')/gi, '');
  const opening =
    `<svg${nextAttrs} width="${round(width)}" height="${round(height)}"` +
    ` viewBox="${bx} ${by} ${bw} ${bh}">`;
  return svg.replace(match[0], () => opening);
}

export function prepareSvg(text) {
  let svg = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!/^<\?xml/i.test(svg) && !/^<svg/i.test(svg)) {
    const idx = svg.search(/<svg[\s>]/i);
    if (idx > 0) svg = svg.slice(idx);
  }
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  if (!/<svg[\s>]/i.test(svg)) return svg;
  if (!/xmlns\s*=/.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (/xlink:href=/.test(svg) && !/xmlns:xlink\s*=/.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  }
  return ensureCanvas(svg);
}

export function svgIntrinsicSize(svgText) {
  const svg = String(svgText || '');
  let width = 0;
  let height = 0;
  const vb = /viewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)/i.exec(svg);
  if (vb) {
    const w = Math.abs(parseFloat(vb[3]));
    const h = Math.abs(parseFloat(vb[4]));
    if (Number.isFinite(w) && w > 0) width = w;
    if (Number.isFinite(h) && h > 0) height = h;
  }
  if (!width || !height) {
    const wm = /<svg\b[^>]*\swidth\s*=\s*["']([^"']*)["']/i.exec(svg);
    const hm = /<svg\b[^>]*\sheight\s*=\s*["']([^"']*)["']/i.exec(svg);
    if (!width) width = parseLength(wm?.[1]);
    if (!height) height = parseLength(hm?.[1]);
  }
  if (!width) width = DEFAULT_SIZE;
  if (!height) height = DEFAULT_SIZE;
  return { width: clamp(width, 1, MAX_CANVAS), height: clamp(height, 1, MAX_CANVAS) };
}

/**
 * 将 SVG 文本渲染为 PNG（透明背景），maxSide 为最长边像素。
 * 优先走 sharp（librsvg），只有它失败时才用 resvg 兜底：
 * resvg 遇到异常几何会直接 abort 整个进程，无法被 JS 捕获。
 */
export async function renderSvgBuffer(input, maxSide = 2048) {
  const svg = prepareSvg(Buffer.isBuffer(input) ? input.toString('utf8') : input);
  if (!/<svg[\s>]/i.test(svg)) throw new Error('不是有效的 SVG');
  const size = svgIntrinsicSize(svg);
  const target = clamp(Math.round(Number(maxSide) || 1024), 1, 8192);
  try {
    const longest = Math.max(size.width, size.height, 1);
    const density = clamp(Math.ceil((96 * target) / longest), 1, 4800);
    const png = await sharp(Buffer.from(svg), { density })
      .resize({ width: target, height: target, fit: 'inside', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    const meta = await sharp(png).metadata();
    if (!meta.width || !meta.height) throw new Error('空图像');
    return png;
  } catch (err) {
    const mode = size.width >= size.height ? 'width' : 'height';
    try {
      const resvg = new Resvg(svg, {
        fitTo: { mode, value: target },
        background: 'rgba(0,0,0,0)',
        font: fontOptions(),
        logLevel: 'error',
      });
      const png = Buffer.from(resvg.render().asPng());
      const meta = await sharp(png).metadata();
      if (!meta.width || !meta.height) throw new Error('空图像');
      return png;
    } catch (fallbackError) {
      throw new Error(`SVG 渲染失败: ${fallbackError.message || err.message}`);
    }
  }
}

export async function rasterizeToPng(input, maxSide = 2048) {
  const svg = prepareSvg(Buffer.isBuffer(input) ? input.toString('utf8') : input);
  const size = svgIntrinsicSize(svg);
  const target = Math.max(1, Math.round(Number(maxSide) || 1));
  const mode = size.width >= size.height ? 'width' : 'height';
  const resvg = new Resvg(svg, {
    fitTo: { mode, value: target },
    background: 'rgba(0,0,0,0)',
    font: fontOptions(),
    logLevel: 'error',
  });
  return Buffer.from(resvg.render().asPng());
}
