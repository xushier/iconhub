import fsp from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import { buildCompositionSvg, normalizeSpec } from '../../../shared/compose.js';
import { resolveSubject } from './subjects.js';

const svgCache = new Map();

function dataUri(buffer) {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

/** 渲染 1024 合成图；返回 PNG Buffer 与合成 SVG 文本 */
export async function renderComposition({ asset, spec: specInput, size = 1024, uid = 'r' }) {
  const spec = normalizeSpec(specInput);
  const tint = spec.subject.tint === 'tint' ? spec.subject.tintColor : null;
  const invert = spec.subject.tint === 'invert';
  const subjectPath = await resolveSubject(asset, { tint, invert });
  const buffer = await fsp.readFile(subjectPath);
  if (!buffer.length) throw new Error('主体图片为空，无法渲染');
  const href = dataUri(buffer);
  const svg = buildCompositionSvg({
    spec,
    subject: {
      width: Math.max(1, asset.subjectWidth || 1024),
      height: Math.max(1, asset.subjectHeight || 1024),
    },
    imageHref: href,
    uid,
  });
  const target = Math.max(1, Math.round(Number(size) || 1024));
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: target },
    background: 'rgba(0,0,0,0)',
    font: { loadSystemFonts: true },
    logLevel: 'error',
  });
  let png;
  try {
    png = Buffer.from(resvg.render().asPng());
  } catch (err) {
    throw new Error('渲染失败: ' + err.message);
  }
  const key = `${asset.id}:${JSON.stringify(spec)}`;
  if (svgCache.size > 50) svgCache.clear();
  svgCache.set(key, svg);
  return { png, svg, subjectPath };
}

export function rememberSvg(key, svg) {
  svgCache.set(key, svg);
}
