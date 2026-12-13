import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { DATA_DIR, SUBDIRS, dataPath } from '../paths.js';
import { addAsset, getAssets } from './store.js';
import { dominantColors } from './colors.js';
import { folderOf, nextAvailable, sanitizeName } from './names.js';
import { findRepoHash, findRepoSimilar, takenNames } from './repo.js';
import { looksLikeSvg, prepareSvg, renderSvgBuffer, svgIntrinsicSize } from './svg.js';
import { dhash, hamming, sha256, uuid } from './util.js';

function assetFilePath(asset, ext) {
  return dataPath(SUBDIRS.assets, `${asset.id}.${ext}`);
}

export function assetDir() {
  return dataPath(SUBDIRS.assets);
}

async function trimTransparent(pngBuffer) {
  try {
    const out = await sharp(pngBuffer).trim({ threshold: 1 }).png().toBuffer();
    const meta = await sharp(out).metadata();
    if (!meta.width || !meta.height) return pngBuffer;
    return out;
  } catch {
    return pngBuffer;
  }
}

async function normalizeRaster(buffer) {
  let img = sharp(buffer, { failOn: 'none' }).rotate();
  const meta = await img.metadata();
  const maxSide = Math.max(meta.width || 0, meta.height || 0);
  if (maxSide > 2048) {
    img = img.resize({ width: 2048, height: 2048, fit: 'inside', kernel: 'lanczos3' });
  } else if (maxSide > 0 && maxSide < 1024) {
    const scale = 1024 / maxSide;
    img = img.resize({
      width: Math.round((meta.width || 1024) * scale),
      height: Math.round((meta.height || 1024) * scale),
      kernel: 'lanczos3',
    });
  }
  let out = await img.png().toBuffer();
  if (meta.hasAlpha) out = await trimTransparent(out);
  const finalMeta = await sharp(out).metadata();
  return { buffer: out, width: finalMeta.width, height: finalMeta.height };
}

function sourceBaseName({ filename, pageTitle, sourceUrl }) {
  const fromFile = sanitizeName(filename || '');
  const fromTitle = sanitizeName(pageTitle || '');
  const generic = /^(favicon|icon|logo|apple-touch-icon|android-chrome|mstile|og-image|banner)(-[0-9]+)?$/.test(
    fromFile,
  );
  const digits = fromFile.replace(/[^0-9]/g, '').length;
  const hashLike =
    fromFile.length > 24 &&
    (digits / fromFile.length > 0.28 || /^[a-z0-9]{20,}$/.test(fromFile.replace(/-/g, '')));
  if (fromTitle.length >= 2 && (generic || hashLike || !fromFile)) return fromTitle.slice(0, 60);
  return fromFile || fromTitle || 'icon';
}

export async function importAssetBuffer({
  buffer,
  filename = '',
  source = 'upload',
  sourceUrl = '',
  pageTitle = '',
}) {
  if (!buffer || !buffer.length) throw new Error('空文件');
  if (buffer.length > 40 * 1024 * 1024) throw new Error('文件超过 40MB');

  const isSvg = looksLikeSvg(buffer, filename);
  const asset = {
    id: uuid(),
    name: '',
    originalName: filename || 'icon',
    kind: isSvg ? 'svg' : 'raster',
    ext: '',
    size: buffer.length,
    width: 0,
    height: 0,
    subjectWidth: 0,
    subjectHeight: 0,
    hash: '',
    dedupeHash: '',
    dhash: '',
    colors: [],
    source,
    sourceUrl,
    pageTitle,
    createdAt: new Date().toISOString(),
    duplicate: null,
    draft: null,
  };

  let originalBuffer = buffer;
  let subjectBuffer;

  if (isSvg) {
    const text = prepareSvg(buffer.toString('utf8'));
    if (!/<svg[\s>]/i.test(text)) throw new Error('不是有效的 SVG');
    const size = svgIntrinsicSize(text);
    asset.ext = 'svg';
    asset.width = Math.round(size.width);
    asset.height = Math.round(size.height);
    originalBuffer = Buffer.from(text, 'utf8');
    await fsp.writeFile(assetFilePath(asset, 'svg'), originalBuffer);
    subjectBuffer = await renderSvgBuffer(text, 2048);
    subjectBuffer = await trimTransparent(subjectBuffer);
  } else {
    const meta = await sharp(buffer, { failOn: 'none' }).metadata();
    if (!meta.format || !meta.width) throw new Error('无法识别的图片格式');
    asset.ext = meta.format === 'jpeg' ? 'jpg' : meta.format;
    asset.width = meta.width;
    asset.height = meta.height;
    await fsp.writeFile(assetFilePath(asset, asset.ext), buffer);
    const normalized = await normalizeRaster(buffer);
    subjectBuffer = normalized.buffer;
    asset.width = normalized.width;
    asset.height = normalized.height;
  }

  const subjectMeta = await sharp(subjectBuffer).metadata();
  asset.subjectWidth = subjectMeta.width || 1024;
  asset.subjectHeight = subjectMeta.height || 1024;
  await fsp.writeFile(dataPath(SUBDIRS.subjects, `${asset.id}.png`), subjectBuffer);

  // 缩略图
  const preview = await sharp(subjectBuffer)
    .resize(160, 160, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  await fsp.writeFile(dataPath(SUBDIRS.previews, `${asset.id}.png`), preview);

  asset.hash = sha256(originalBuffer);
  asset.dedupeHash = isSvg ? sha256(originalBuffer.toString('utf8').replace(/\s+/g, ' ')) : asset.hash;
  asset.dhash = await dhash(subjectBuffer);
  asset.colors = await dominantColors(subjectBuffer);

  // 命名
  const taken = takenNames();
  for (const a of getAssets()) taken.add(a.name);
  const base = sourceBaseName({ filename, pageTitle, sourceUrl });
  asset.nameConflict = taken.has(base) ? base : '';
  asset.name = nextAvailable(base, taken);
  asset.folder = folderOf(asset.name);

  // 同素材库查重
  let dup = null;
  for (const other of getAssets()) {
    if (other.hash === asset.hash || (asset.kind === 'svg' && other.dedupeHash === asset.dedupeHash)) {
      dup = { type: 'exact', assetId: other.id, name: other.name, distance: 0 };
      break;
    }
    const dist = hamming(asset.dhash, other.dhash);
    if (dist <= 6 && (!dup || (dup.type === 'similar' && dist < dup.distance))) {
      dup = { type: 'similar', assetId: other.id, name: other.name, distance: dist };
    }
  }
  // 与项目仓库查重
  if (!dup) {
    const repoExact = findRepoHash(asset.hash);
    if (repoExact) {
      dup = { type: 'exact', repoRel: repoExact.rel, name: repoExact.base, distance: 0 };
    } else {
      const repoSim = findRepoSimilar(asset.dhash);
      if (repoSim) {
        dup = {
          type: 'similar',
          repoRel: repoSim.file.rel,
          name: repoSim.file.base,
          distance: repoSim.distance,
        };
      }
    }
  }
  asset.duplicate = dup;

  addAsset(asset);
  return asset;
}

export async function readAssetSubject(asset) {
  return dataPath(SUBDIRS.subjects, `${asset.id}.png`);
}

export async function readAssetOriginal(asset) {
  return dataPath(SUBDIRS.assets, `${asset.id}.${asset.ext}`);
}

export async function deleteAssetFiles(asset) {
  const files = [
    dataPath(SUBDIRS.assets, `${asset.id}.${asset.ext}`),
    dataPath(SUBDIRS.subjects, `${asset.id}.png`),
    dataPath(SUBDIRS.previews, `${asset.id}.png`),
  ];
  for (const file of files) {
    try {
      await fsp.unlink(file);
    } catch {
      /* ignore */
    }
  }
}

export function assetPublic(asset) {
  return {
    ...asset,
    folder: asset.folder || folderOf(asset.name),
    fileUrl: `/api/assets/${asset.id}/file`,
    previewUrl: `/api/assets/${asset.id}/preview.png`,
    subjectUrl: `/api/assets/${asset.id}/subject.png`,
  };
}

/** 依据原始文件名 / 网页标题给出一个可用的推荐命名 */
export function suggestAssetName(asset) {
  const taken = takenNames();
  for (const a of getAssets()) {
    if (a.id !== asset.id) taken.add(a.name);
  }
  const raw = asset.pageTitle || asset.originalName || asset.name || 'icon';
  const base = sanitizeName(raw) || 'icon';
  return nextAvailable(base, taken);
}

export function assetIndex() {
  return getAssets().map(assetPublic);
}

export async function ensureDataDirs() {
  fs.mkdirSync(path.join(DATA_DIR, SUBDIRS.assets), { recursive: true });
}
