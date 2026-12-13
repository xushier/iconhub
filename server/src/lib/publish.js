import fsp from 'node:fs/promises';
import path from 'node:path';
import { SUBDIRS, dataPath } from '../paths.js';
import { getConfig } from '../config.js';
import { addPublishedRecord, getOutboxItem, updateOutboxItem } from './store.js';
import { createJob, finishJob, jobLog } from './jobs.js';
import { compressBuffer } from './compress.js';
import { prepareRepo } from './repo.js';
import { exists, formatBytes } from './util.js';

async function copyTo(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.copyFile(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      await fsp.writeFile(dest, await fsp.readFile(src));
    } else {
      throw err;
    }
  }
}

export function startPublish({ ids = [], options = {} }) {
  const job = createJob('publish', { ids, dryRun: !!options.dryRun });
  const promise = runPublish(job, ids, options)
    .then((summary) => finishJob(job, 'success'))
    .catch((err) => {
      jobLog(job, 'error', err.message);
      finishJob(job, 'error', err.message);
    });
  return { job, promise };
}

async function runPublish(job, ids, options) {
  const cfg = getConfig();
  const repoRoot = cfg.repo.path;
  const dryRun = !!options.dryRun;
  const engine = options.engine || cfg.compress.engine;
  const key = cfg.compress.tinypngKey;

  jobLog(job, 'info', `开始处理${dryRun ? '（演练，不写入项目）' : ''} · 压缩方式: ${engine}`);
  jobLog(job, 'info', '流程：原图备份到 data/originals → 按配置压缩 → 写入项目分类目录；不会自动提交或推送');

  const items = ids
    .map((id) => getOutboxItem(id))
    .filter((item) => item && item.status !== 'published');
  if (!items.length) throw new Error('没有可处理的图标');

  if (!dryRun) {
    if (!repoRoot) throw new Error('请先在设置中选择项目文件夹');
    const prepared = await prepareRepo({ onLog: (level, text) => jobLog(job, level, text) });
    if (prepared.cloned) jobLog(job, 'ok', '项目文件夹为空，已根据 GitHub 地址自动克隆');
  }

  const summary = { total: items.length, published: 0, skipped: 0, bytesBefore: 0, bytesAfter: 0 };

  for (const item of items) {
    const isSvg = item.category === 'svg';
    const ext = isSvg ? 'svg' : 'png';
    const source = isSvg
      ? dataPath(SUBDIRS.originals, 'svg', `${item.name}.svg`)
      : dataPath(SUBDIRS.originals, item.category, `${item.name}.png`);
    jobLog(job, 'info', `→ ${item.category}/${item.name}.${ext}`);
    if (!exists(source)) {
      jobLog(job, 'error', `源文件缺失: ${source}`);
      summary.skipped += 1;
      continue;
    }

    // 原始文件保留在 data/originals，作为发布前的备份
    jobLog(job, 'ok', `  原图备份 data/originals/${isSvg ? 'svg' : item.category}/${item.name}.${ext}`);

    let output = source;
    if (!isSvg) {
      const buffer = await fsp.readFile(source);
      summary.bytesBefore += buffer.length;
      const result = await compressBuffer(buffer, { engine, tinypngKey: key });
      summary.bytesAfter += result.size;
      const compressed = dataPath(SUBDIRS.compressed, item.category, `${item.name}.png`);
      await fsp.mkdir(path.dirname(compressed), { recursive: true });
      await fsp.writeFile(compressed, result.buffer);
      output = compressed;
      const ratio = ((1 - result.size / buffer.length) * 100).toFixed(1);
      if (result.engine === 'original') {
        jobLog(job, 'ok', `  无需压缩，保持原图 ${formatBytes(buffer.length)}`);
      } else {
        jobLog(
          job,
          result.lossless ? 'ok' : 'warn',
          `  压缩 ${formatBytes(buffer.length)} → ${formatBytes(result.size)} (${result.size <= buffer.length ? '-' : '+'}${Math.abs(Number(ratio)).toFixed(1)}%) · ${result.engine}${result.lossless ? ' · 无损' : ' · 像素有差异'}`,
        );
      }
      if (result.note) jobLog(job, 'warn', `  ${result.note}`);
    }

    const dirName = cfg.repo.dirs[item.category];
    if (!dirName) {
      jobLog(job, 'warn', `  未配置分类目录映射: ${item.category}`);
      summary.skipped += 1;
      continue;
    }

    if (dryRun) {
      summary.published += 1;
      continue;
    }

    const finalFile = path.join(repoRoot, dirName, `${item.name}.${ext}`);
    await copyTo(output, finalFile);
    jobLog(job, 'ok', `  写入项目 ${dirName}/${item.name}.${ext}`);
    summary.published += 1;

    updateOutboxItem(item.id, {
      status: 'published',
      publishedAt: new Date().toISOString(),
      compressedSize: isSvg ? null : (await fsp.stat(output)).size,
      engine,
    });
  }

  jobLog(
    job,
    'ok',
    `处理完成 · ${summary.published}/${summary.total} 个图标${summary.skipped ? ` · 跳过 ${summary.skipped}` : ''}` +
      (summary.bytesBefore ? ` · 压缩 ${formatBytes(summary.bytesBefore)} → ${formatBytes(summary.bytesAfter)}` : ''),
  );
  if (!dryRun) {
    jobLog(job, 'info', '文件已累积在项目文件夹，可随时在「项目」页点击「推送全部更改」统一提交并推送');
    addPublishedRecord({
      at: new Date().toISOString(),
      count: summary.published,
      engine,
      items: items.map((i) => ({ name: i.name, category: i.category })),
    });
  }
  return summary;
}
