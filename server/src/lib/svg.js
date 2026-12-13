import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

export function looksLikeSvg(buffer, filename = '') {
  if (/\.svg$/i.test(filename)) return true;
  const head = Buffer.isBuffer(buffer) ? buffer.slice(0, 512).toString('utf8') : String(buffer).slice(0, 512);
  return /<svg[\s>]/i.test(head);
}

export function prepareSvg(text) {
  let svg = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!/^<\?xml/i.test(svg) && !/^<svg/i.test(svg)) {
    const idx = svg.search(/<svg[\s>]/i);
    if (idx > 0) svg = svg.slice(idx);
  }
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  if (!/xmlns\s*=/.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (/xlink:href=/.test(svg) && !/xmlns:xlink\s*=/.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  }
  return svg;
}

export function svgIntrinsicSize(svgText) {
  const svg = String(svgText || '');
  let width = 0;
  let height = 0;
  const vb = /viewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)/i.exec(svg);
  if (vb) {
    width = Math.abs(parseFloat(vb[3]));
    height = Math.abs(parseFloat(vb[4]));
  }
  if (!width || !height) {
    const wm = /<svg\b[^>]*\swidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg);
    const hm = /<svg\b[^>]*\sheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg);
    if (wm) width = parseFloat(wm[1]);
    if (hm) height = parseFloat(hm[1]);
  }
  if (!width || !height) return { width: 1024, height: 1024 };
  return { width, height };
}

/** 将 SVG 文本渲染为 PNG（透明背景），maxSide 为最长边像素 */
export async function renderSvgBuffer(input, maxSide = 2048) {
  const svg = prepareSvg(Buffer.isBuffer(input) ? input.toString('utf8') : input);
  const size = svgIntrinsicSize(svg);
  const mode = size.width >= size.height ? 'width' : 'height';
  try {
    const resvg = new Resvg(svg, {
      fitTo: { mode, value: maxSide },
      background: 'rgba(0,0,0,0)',
      font: { loadSystemFonts: true },
      logLevel: 'error',
    });
    const png = Buffer.from(resvg.render().asPng());
    // 尺寸异常时兜底
    const meta = await sharp(png).metadata();
    if (!meta.width || !meta.height) throw new Error('空图像');
    return png;
  } catch (err) {
    const density = Math.max(72, Math.round((72 * maxSide) / Math.max(size.width, size.height, 1)));
    return sharp(Buffer.from(svg), { density })
      .resize({ width: maxSide, height: maxSide, fit: 'inside' })
      .png()
      .toBuffer();
  }
}

export async function rasterizeToPng(input, maxSide = 2048) {
  const svg = prepareSvg(Buffer.isBuffer(input) ? input.toString('utf8') : input);
  const size = svgIntrinsicSize(svg);
  const mode = size.width >= size.height ? 'width' : 'height';
  const resvg = new Resvg(svg, {
    fitTo: { mode, value: maxSide },
    background: 'rgba(0,0,0,0)',
    font: { loadSystemFonts: true },
    logLevel: 'error',
  });
  return Buffer.from(resvg.render().asPng());
}
