import fsp from 'node:fs/promises';
import path from 'node:path';
import { SUBDIRS, dataPath } from '../paths.js';
import { getConfig } from '../config.js';
import { addPublishedRecord, getOutboxItem, updateOutboxItem } from './store.js';
import { createJob, finishJob, jobLog } from './jobs.js';
import { compressBuffer } from './compress.js';
import { prepareRepo, reindexRepo } from './repo.js';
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
    .then((summary) => {
      job.summary = summary;
      finishJob(job, 'success');
      return summary;
    })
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
  jobLog(job, 'info', '流程：原图备份到 data/originals → 按配置压缩 → 写入项目分类目录');

  const items = ids
    .map((id) => getOutboxItem(id))
    .filter((item) => item && item.status !== 'published');
  if (!items.length) throw new Error('没有可处理的图标');

  if (!dryRun) {
    if (!repoRoot) throw new Error('请先在设置中选择项目文件夹');
    const prepared = await prepareRepo({ onLog: (level, text) => jobLog(job, level, text) });
    if (prepared.cloned) jobLog(job, 'ok', '项目文件夹为空，已根据 GitHub 地址自动克隆');
  }

  const summary = {
    total: items.length,
    published: 0,
    skipped: 0,
    files: 0,
    byFormat: { png: 0, svg: 0 },
    bytesBefore: 0,
    bytesAfter: 0,
    written: [],
    repoCounts: null,
  };

  for (const item of items) {
    const formats = item.formats || (item.category === 'svg' ? ['svg'] : ['png']);
    const targets = [];
    if (formats.includes('png') && item.category !== 'svg') targets.push('png');
    if (formats.includes('svg')) targets.push('svg');
    jobLog(job, 'info', `→ ${item.name}（${targets.join(' + ').toUpperCase()}）`);
    if (!targets.length) {
      jobLog(job, 'error', '  没有可发布的目标格式');
      summary.skipped += 1;
      continue;
    }

    let ok = true;

    // PNG：压缩后写入形状分类目录
    if (targets.includes('png')) {
      const source = dataPath(SUBDIRS.originals, item.category, `${item.name}.png`);
      if (!exists(source)) {
        jobLog(job, 'error', `  PNG 源文件缺失: ${source}`);
        ok = false;
      } else if (dryRun) {
        const buffer = await fsp.readFile(source);
        summary.bytesBefore += buffer.length;
        const result = await compressBuffer(buffer, { engine, tinypngKey: key });
        summary.bytesAfter += result.size;
        summary.byFormat.png += 1;
        summary.files += 1;
        jobLog(
          job,
          'ok',
          `  PNG 压缩 ${formatBytes(buffer.length)} → ${formatBytes(result.size)} · ${result.engine}${result.lossless ? ' · 无损' : ''}`,
        );
      } else {
        const dirName = cfg.repo.dirs[item.category];
        if (!dirName) {
          jobLog(job, 'warn', `  未配置分类目录映射: ${item.category}`);
          ok = false;
        } else {
          const buffer = await fsp.readFile(source);
          summary.bytesBefore += buffer.length;
          const result = await compressBuffer(buffer, { engine, tinypngKey: key });
          summary.bytesAfter += result.size;
          const compressed = dataPath(SUBDIRS.compressed, item.category, `${item.name}.png`);
          await fsp.mkdir(path.dirname(compressed), { recursive: true });
          await fsp.writeFile(compressed, result.buffer);
          const finalFile = path.join(repoRoot, dirName, `${item.name}.png`);
          await copyTo(compressed, finalFile);
          summary.byFormat.png += 1;
          summary.files += 1;
          summary.written.push(`${dirName}/${item.name}.png`);
          item.compressedSize = result.size;
          const ratio = ((1 - result.size / buffer.length) * 100).toFixed(1);
          jobLog(
            job,
            result.engine === 'original' ? 'ok' : result.lossless ? 'ok' : 'warn',
            `  PNG ${formatBytes(buffer.length)} → ${formatBytes(result.size)} (${result.size <= buffer.length ? '-' : '+'}${Math.abs(Number(ratio)).toFixed(1)}%) · ${result.engine}`,
          );
          jobLog(job, 'ok', `  写入 ${dirName}/${item.name}.png`);
        }
      }
    }

    // SVG：原样（或合成 SVG）写入矢量目录
    if (targets.includes('svg')) {
      const source = dataPath(SUBDIRS.originals, 'svg', `${item.name}.svg`);
      const dirName = cfg.repo.dirs.svg || 'svg';
      if (!exists(source)) {
        jobLog(job, 'error', `  SVG 源文件缺失: ${source}`);
        ok = false;
      } else if (dryRun) {
        summary.byFormat.svg += 1;
        summary.files += 1;
        jobLog(job, 'ok', `  SVG ${formatBytes((await fsp.stat(source)).size)} · 演练未写入`);
      } else {
        await copyTo(source, path.join(repoRoot, dirName, `${item.name}.svg`));
        summary.byFormat.svg += 1;
        summary.files += 1;
        summary.written.push(`${dirName}/${item.name}.svg`);
        jobLog(
          job,
          'ok',
          `  写入 ${dirName}/${item.name}.svg · ${formatBytes((await fsp.stat(source)).size)}${item.svgSource === 'original' ? ' · 原始 SVG' : ' · 合成 SVG'}`,
        );
      }
    }

    if (ok) {
      summary.published += 1;
      if (!dryRun) {
        updateOutboxItem(item.id, {
          status: 'published',
          publishedAt: new Date().toISOString(),
          compressedSize: item.compressedSize ?? null,
          engine,
        });
      }
    } else {
      summary.skipped += 1;
    }
  }

  jobLog(
    job,
    'ok',
    `处理完成 · ${summary.published}/${summary.total} 个图标 · 写入 ${summary.files} 个文件（PNG ${summary.byFormat.png} · SVG ${summary.byFormat.svg}）` +
      (summary.skipped ? ` · 跳过 ${summary.skipped}` : '') +
      (summary.bytesBefore ? ` · 压缩 ${formatBytes(summary.bytesBefore)} → ${formatBytes(summary.bytesAfter)}` : ''),
  );

  if (!dryRun) {
    try {
      const index = await reindexRepo();
      summary.repoCounts = index.counts;
      jobLog(
        job,
        'info',
        `项目现有：圆角矩形 ${index.counts['border-radius'] || 0} · 圆形 ${index.counts.circle || 0} · 矢量 ${index.counts.svg || 0}`,
      );
    } catch (err) {
      jobLog(job, 'warn', `项目索引刷新失败: ${err.message}`);
    }
    jobLog(job, 'info', '文件已写入项目文件夹；到「项目」页点「推送全部更改」会重新生成合图、README 与 icons.json 后推送到 GitHub');
    addPublishedRecord({
      at: new Date().toISOString(),
      count: summary.published,
      engine,
      files: summary.written,
      items: items.map((i) => ({ name: i.name, category: i.category, formats: i.formats || ['png'] })),
    });
  }
  return summary;
}
