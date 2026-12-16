import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { SUBDIRS, dataPath } from '../paths.js';
import { getConfig } from '../config.js';
import { addOutboxItem, getAsset, getOutbox } from './store.js';
import { readAssetOriginal } from './assets.js';
import { sanitizeName } from './names.js';
import { renderComposition } from './render.js';
import { CATEGORY_BY_SHAPE } from '../../../shared/shapes.js';
import { normalizeSpec } from '../../../shared/compose.js';
import { uuid } from './util.js';

/** 设置里的发布格式 → 本次要产出的文件列表 */
export function formatsFromConfig() {
  const format = getConfig().output?.format || 'png';
  if (format === 'both') return ['png', 'svg'];
  if (format === 'svg') return ['svg'];
  return ['png'];
}

function svgOriginalPath(name) {
  return dataPath(SUBDIRS.originals, 'svg', `${name}.svg`);
}

function pngOriginalPath(category, name) {
  return dataPath(SUBDIRS.originals, category, `${name}.png`);
}

export async function createOutboxItem({ assetId, spec: specInput, name, category }) {
  const asset = getAsset(assetId);
  if (!asset) throw new Error('素材不存在');
  const spec = normalizeSpec(specInput);
  const safeName = sanitizeName(name || asset.name);
  if (!safeName) throw new Error('名称不能为空');
  const cat = category || CATEGORY_BY_SHAPE[spec.shape] || 'border-radius';
  if (!['border-radius', 'circle', 'svg'].includes(cat)) throw new Error('未知分类: ' + cat);

  const formats = cat === 'svg' ? ['svg'] : formatsFromConfig();

  const duplicated = getOutbox().find(
    (o) => o.name === safeName && o.category === cat && o.status !== 'published',
  );
  if (duplicated) throw new Error(`待发布队列中已存在同名文件: ${cat}/${safeName}`);

  const id = uuid();
  const item = {
    id,
    assetId,
    name: safeName,
    category: cat,
    shape: spec.shape,
    spec,
    formats,
    status: 'staged',
    createdAt: new Date().toISOString(),
    originalSize: 0,
    preview: '',
    sourceKind: asset.kind,
  };

  let composed = null;
  if (formats.includes('png') || (formats.includes('svg') && asset.kind !== 'svg')) {
    composed = await renderComposition({ asset, spec, size: 1024, uid: `outbox-${id}` });
  }

  if (formats.includes('png') && cat !== 'svg') {
    const dest = pngOriginalPath(cat, safeName);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, composed.png);
    item.originalSize = composed.png.length;
    const previewDest = dataPath(SUBDIRS.previews, `outbox-${id}.png`);
    await fsp.writeFile(
      previewDest,
      await sharp(composed.png)
        .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer(),
    );
    item.preview = `previews/outbox-${id}.png`;
  }

  if (formats.includes('svg')) {
    const dest = svgOriginalPath(safeName);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (asset.kind === 'svg') {
      await fsp.copyFile(await readAssetOriginal(asset), dest);
      item.svgSource = 'original';
    } else {
      await fsp.writeFile(dest, composed.svg, 'utf8');
      item.svgSource = 'composed';
    }
    if (!item.originalSize) item.originalSize = (await fsp.stat(dest)).size;
  }

  if (!item.preview) {
    const previewDest = dataPath(SUBDIRS.previews, `outbox-${id}.png`);
    await fsp.copyFile(dataPath(SUBDIRS.previews, `${asset.id}.png`), previewDest);
    item.preview = `previews/outbox-${id}.png`;
  }

  addOutboxItem(item);
  return item;
}

export async function deleteOutboxFiles(item) {
  const files = [];
  const formats = item.formats || (item.category === 'svg' ? ['svg'] : ['png']);
  if (formats.includes('svg')) files.push(svgOriginalPath(item.name));
  if (formats.includes('png') && item.category !== 'svg') files.push(pngOriginalPath(item.category, item.name));
  files.push(dataPath(SUBDIRS.compressed, item.category, `${item.name}.png`));
  if (item.preview) files.push(dataPath(item.preview));
  for (const file of files) {
    try {
      await fsp.unlink(file);
    } catch {
      /* ignore */
    }
  }
}

export function outboxOriginalFiles(item) {
  const formats = item.formats || (item.category === 'svg' ? ['svg'] : ['png']);
  const files = [];
  if (formats.includes('png') && item.category !== 'svg') {
    files.push({ format: 'png', file: pngOriginalPath(item.category, item.name) });
  }
  if (formats.includes('svg')) {
    files.push({ format: 'svg', file: svgOriginalPath(item.name) });
  }
  return files;
}

export async function outboxWithUrls(items) {
  return items.map((item) => {
    const files = outboxOriginalFiles(item);
    return {
      ...item,
      formats: item.formats || (item.category === 'svg' ? ['svg'] : ['png']),
      previewUrl: item.preview ? `/api/outbox/${item.id}/preview` : '',
      originalUrl: `/api/outbox/${item.id}/original`,
      pngUrl: files.some((f) => f.format === 'png') ? `/api/outbox/${item.id}/original?format=png` : '',
      svgUrl: files.some((f) => f.format === 'svg') ? `/api/outbox/${item.id}/original?format=svg` : '',
      subjectPreviewUrl: `/api/assets/${item.assetId}/preview.png`,
    };
  });
}
