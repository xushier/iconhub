import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { SUBDIRS, dataPath } from '../paths.js';
import { exists, sha256 } from './util.js';

const cache = new Map();

/** 解析主体图片路径，按需要生成着色/反色变体 */
export async function resolveSubject(asset, { tint = null, invert = false } = {}) {
  const base = dataPath(SUBDIRS.subjects, `${asset.id}.png`);
  if (!tint && !invert) return base;
  const key = sha256(`${asset.id}|v2|${tint || ''}|${invert ? 1 : 0}|${asset.subjectWidth}x${asset.subjectHeight}`).slice(
    0,
    16,
  );
  const out = dataPath(SUBDIRS.subjects, `${asset.id}-${key}.png`);
  if (exists(out)) return out;
  if (cache.has(out)) return cache.get(out);
  const job = (async () => {
    let buffer = await fsp.readFile(base);
    if (invert) {
      buffer = await sharp(buffer).negate({ alpha: false }).png().toBuffer();
    }
    if (tint) {
      const meta = await sharp(buffer).ensureAlpha().metadata();
      const width = meta.width;
      const height = meta.height;
      const { isOpaque } = await sharp(buffer).stats();
      if (isOpaque) {
        // 不透明图片（如 JPG/照片）按亮度着色，避免整块变成纯色
        buffer = await sharp(buffer).tint(tint).png().toBuffer();
      } else {
        const alpha = await sharp(buffer).ensureAlpha().extractChannel(3).raw().toBuffer();
        buffer = await sharp({ create: { width, height, channels: 3, background: tint } })
          .joinChannel(alpha, { raw: { width, height, channels: 1 } })
          .png()
          .toBuffer();
      }
    }
    await fsp.writeFile(out, buffer);
    return out;
  })();
  cache.set(out, job);
  try {
    const result = await job;
    cache.set(out, result);
    return result;
  } catch (err) {
    cache.delete(out);
    throw err;
  }
}

export function subjectFileName(asset) {
  return path.basename(dataPath(SUBDIRS.subjects, `${asset.id}.png`));
}
