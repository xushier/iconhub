import fsp from 'node:fs/promises';
import path from 'node:path';
import { SUBDIRS, dataPath } from '../paths.js';
import { addOutboxItem, getAsset, getOutbox } from './store.js';
import { readAssetOriginal, readAssetSubject } from './assets.js';
import { sanitizeName } from './names.js';
import { renderComposition } from './render.js';
import { CATEGORY_BY_SHAPE } from '../../../shared/shapes.js';
import { normalizeSpec } from '../../../shared/compose.js';
import { uuid } from './util.js';

export async function createOutboxItem({ assetId, spec: specInput, name, category }) {
  const asset = getAsset(assetId);
  if (!asset) throw new Error('素材不存在');
  const spec = normalizeSpec(specInput);
  const safeName = sanitizeName(name || asset.name);
  if (!safeName) throw new Error('名称不能为空');
  const cat = category || CATEGORY_BY_SHAPE[spec.shape] || 'border-radius';
  if (!['border-radius', 'circle', 'svg'].includes(cat)) throw new Error('未知分类: ' + cat);
  if (cat === 'svg' && asset.kind !== 'svg') throw new Error('只有 SVG 素材可以加入矢量图库');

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
    status: 'staged',
    createdAt: new Date().toISOString(),
    originalSize: 0,
    preview: '',
    sourceKind: asset.kind,
  };

  if (cat === 'svg') {
    const src = await readAssetOriginal(asset);
    const dest = dataPath(SUBDIRS.originals, 'svg', `${safeName}.svg`);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(src, dest);
    item.originalSize = (await fsp.stat(dest)).size;
    const previewDest = dataPath(SUBDIRS.previews, `outbox-${id}.png`);
    await fsp.copyFile(dataPath(SUBDIRS.previews, `${asset.id}.png`), previewDest);
    item.preview = `previews/outbox-${id}.png`;
  } else {
    const { png } = await renderComposition({ asset, spec, size: 1024, uid: `outbox-${id}` });
    const dest = dataPath(SUBDIRS.originals, cat, `${safeName}.png`);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, png);
    item.originalSize = png.length;
    const previewDest = dataPath(SUBDIRS.previews, `outbox-${id}.png`);
    const { default: sharp } = await import('sharp');
    await sharp(png)
      .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer()
      .then((buf) => fsp.writeFile(previewDest, buf));
    item.preview = `previews/outbox-${id}.png`;
  }

  addOutboxItem(item);
  return item;
}

export async function deleteOutboxFiles(item) {
  const files = [];
  if (item.category === 'svg') {
    files.push(dataPath(SUBDIRS.originals, 'svg', `${item.name}.svg`));
  } else {
    files.push(dataPath(SUBDIRS.originals, item.category, `${item.name}.png`));
  }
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

export async function outboxWithUrls(items) {
  return items.map((item) => ({
    ...item,
    previewUrl: item.preview ? `/api/outbox/${item.id}/preview` : '',
    originalUrl:
      item.category === 'svg' ? `/api/outbox/${item.id}/original` : `/api/outbox/${item.id}/original`,
    subjectPreviewUrl: `/api/assets/${item.assetId}/preview.png`,
  }));
}

export async function svgPreviewForAsset(asset) {
  const subject = await readAssetSubject(asset);
  return subject;
}
