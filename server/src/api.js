import express from 'express';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getConfig, publicConfig, updateConfig } from './config.js';
import { SUBDIRS, dataPath } from './paths.js';
import {
  assetIndex,
  assetPublic,
  deleteAssetFiles,
  importAssetBuffer,
  readAssetOriginal,
  suggestAssetName,
} from './lib/assets.js';
import {
  getAsset,
  getAssets,
  getOutbox,
  getOutboxItem,
  getPublished,
  removeAsset,
  removeOutboxItem,
  updateAsset,
} from './lib/store.js';
import {
  createOutboxItem,
  createSvgOutboxItems,
  deleteOutboxFiles,
  outboxOriginalFiles,
  outboxWithUrls,
} from './lib/outbox.js';
import { renderComposition } from './lib/render.js';
import { resolveSubject } from './lib/subjects.js';
import { compressBuffer } from './lib/compress.js';
import { startPublish } from './lib/publish.js';
import { getJob, jobPublic, listJobSummaries, listJobs } from './lib/jobs.js';
import { startRepoTask } from './lib/repoJobs.js';
import { aboutInfo } from './lib/about.js';
import {
  deleteRepoFile,
  ensureRepoIndex,
  existingNameUsage,
  getRepoIndex,
  gitInfo,
  moveRepoFile,
  prepareRepo,
  reindexRepo,
  renameRepoFile,
  repoFileList,
  repoFilePath,
  repoStatus,
  repoThumbBuffer,
  takenNames,
} from './lib/repo.js';
import { buildRepo } from './lib/repoBuild.js';
import { gitPushAll, normalizeProxy } from './lib/git.js';
import { scanPage, fetchImageBuffer, remoteThumb } from './lib/crawler.js';
import { nextAvailable, sanitizeName } from './lib/names.js';
import { hamming } from './lib/util.js';
import {
  checkCredentials,
  clearSessionCookie,
  isDefaultPassword,
  issueSession,
  readSession,
  setSessionCookie,
} from './auth.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function safeRelQuery(value) {
  const rel = String(value || '');
  if (!rel || rel.includes('..')) throw new Error('非法路径');
  return rel;
}

export function createApi() {
  const api = express.Router();

  // ---------- 登录认证 ----------
  api.get('/auth/status', (req, res) => {
    const username = readSession(req);
    res.json({
      authenticated: Boolean(username),
      username: username || null,
      defaultCredentials: isDefaultPassword(),
    });
  });

  api.post(
    '/auth/login',
    wrap(async (req, res) => {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!checkCredentials(username, password)) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        res.status(401).json({ error: '用户名或密码不正确' });
        return;
      }
      const secure = req.secure || String(req.get('x-forwarded-proto') || '') === 'https';
      setSessionCookie(res, issueSession(username), secure);
      res.json({ authenticated: true, username });
    }),
  );

  api.post('/auth/logout', (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  api.get(
    '/bootstrap',
    wrap(async (req, res) => {
      ensureRepoIndex();
      res.json({
        config: publicConfig(),
        assets: assetIndex(),
        outbox: await outboxWithUrls(getOutbox()),
        published: getPublished().slice(0, 30),
        repo: repoStatus(),
        git: await gitInfo(),
        jobs: listJobs(),
        ...aboutInfo(),
      });
    }),
  );

  api.get(
    '/assets',
    wrap(async (req, res) => {
      res.json(assetIndex());
    }),
  );

  api.post(
    '/assets/upload',
    express.raw({ type: () => true, limit: '80mb' }),
    wrap(async (req, res) => {
      const filename = decodeURIComponent(String(req.get('x-filename') || 'icon'));
      const sourceUrl = decodeURIComponent(String(req.get('x-source-url') || ''));
      const asset = await importAssetBuffer({
        buffer: req.body,
        filename,
        source: 'upload',
        sourceUrl,
      });
      res.json(assetPublic(asset));
    }),
  );

  api.post(
    '/assets/svg-text',
    wrap(async (req, res) => {
      const text = String(req.body?.text || '').trim();
      if (!/<svg[\s>]/i.test(text)) throw new Error('SVG 文本无效');
      const name = String(req.body?.name || 'icon').trim() || 'icon';
      const asset = await importAssetBuffer({
        buffer: Buffer.from(text, 'utf8'),
        filename: `${name}.svg`,
        source: 'paste',
      });
      res.json(assetPublic(asset));
    }),
  );

  api.patch(
    '/assets/:id',
    wrap(async (req, res) => {
      const asset = getAsset(req.params.id);
      if (!asset) throw new Error('素材不存在');
      const patch = {};
      if (typeof req.body?.name === 'string' && req.body.name.trim()) {
        patch.name = sanitizeName(req.body.name);
      }
      if (req.body?.draft !== undefined) patch.draft = req.body.draft;
      if (typeof req.body?.folder === 'string' && req.body.folder.trim()) {
        patch.folder = sanitizeName(req.body.folder) || '未分组';
      }
      if (typeof req.body?.note === 'string') patch.note = req.body.note;
      if (typeof req.body?.processed === 'boolean') patch.processed = req.body.processed;
      const updated = updateAsset(asset.id, patch);
      res.json(assetPublic(updated));
    }),
  );

  api.delete(
    '/assets/:id',
    wrap(async (req, res) => {
      const asset = getAsset(req.params.id);
      if (!asset) throw new Error('素材不存在');
      await deleteAssetFiles(asset);
      removeAsset(asset.id);
      res.json({ ok: true });
    }),
  );

  api.get(
    '/assets/:id/file',
    wrap(async (req, res) => {
      const asset = getAsset(req.params.id);
      if (!asset) throw new Error('素材不存在');
      const file = await readAssetOriginal(asset);
      const type = asset.ext === 'svg' ? 'image/svg+xml' : asset.ext === 'png' ? 'image/png' : 'application/octet-stream';
      res.set('Content-Type', type);
      res.sendFile(file);
    }),
  );

  api.get(
    '/assets/:id/preview.png',
    wrap(async (req, res) => {
      const file = dataPath(SUBDIRS.previews, `${req.params.id}.png`);
      res.set('Cache-Control', 'public, max-age=3600');
      res.sendFile(file);
    }),
  );

  api.get(
    '/assets/:id/subject.png',
    wrap(async (req, res) => {
      const asset = getAsset(req.params.id);
      if (!asset) throw new Error('素材不存在');
      const tintRaw = String(req.query.tint || '');
      const tint = /^#[0-9a-f]{6}$/i.test(tintRaw) ? tintRaw : null;
      const invert = req.query.invert === '1';
      const file = await resolveSubject(asset, { tint, invert });
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(file);
    }),
  );

  api.post(
    '/render',
    wrap(async (req, res) => {
      const asset = getAsset(req.body?.assetId);
      if (!asset) throw new Error('素材不存在');
      const size = Math.min(2048, Math.max(64, Number(req.body?.size) || 1024));
      const { png } = await renderComposition({ asset, spec: req.body?.spec, size, uid: 'preview' });
      res.set('Content-Type', 'image/png');
      res.set('Cache-Control', 'no-store');
      res.send(png);
    }),
  );

  // 编辑器直接下载：返回自包含的 1024 SVG
  api.post(
    '/render.svg',
    wrap(async (req, res) => {
      const asset = getAsset(req.body?.assetId);
      if (!asset) throw new Error('素材不存在');
      const { svg } = await renderComposition({ asset, spec: req.body?.spec, size: 1024, uid: 'download' });
      res.set('Content-Type', 'image/svg+xml; charset=utf-8');
      res.set('Cache-Control', 'no-store');
      res.send(svg);
    }),
  );

  // ---------- URL 抓取 ----------
  api.post(
    '/import/scan',
    wrap(async (req, res) => {
      const url = String(req.body?.url || '').trim();
      if (!url) throw new Error('请输入链接');
      const result = await scanPage(url);
      res.json(result);
    }),
  );

  api.get(
    '/import/thumb',
    wrap(async (req, res) => {
      const url = String(req.query.url || '');
      if (!url) throw new Error('缺少 url');
      res.set('Cache-Control', 'public, max-age=3600');
      res.set('Content-Type', 'image/png');
      res.send(await remoteThumb(url, String(req.query.ref || '')));
    }),
  );

  api.post(
    '/import/download',
    wrap(async (req, res) => {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (!items.length) throw new Error('请选择要下载的素材');
      const imported = [];
      const failed = [];
      for (const item of items) {
        try {
          let buffer;
          let filename;
          if (item.svg) {
            buffer = Buffer.from(item.svg, 'utf8');
            filename = `${item.name || 'inline-svg'}.svg`;
          } else {
            const fetched = await fetchImageBuffer(item.url, String(req.body?.pageUrl || ''));
            buffer = fetched.buffer;
            filename = decodeURIComponent(new URL(fetched.finalUrl).pathname.split('/').pop() || '');
            if (!filename || !/\.(svg|png|jpe?g|webp|gif)$/i.test(filename)) {
              filename = `${item.name || 'icon'}.${fetched.contentType.includes('svg') ? 'svg' : 'png'}`;
            }
          }
          const asset = await importAssetBuffer({
            buffer,
            filename,
            source: 'url',
            sourceUrl: item.url || '',
            pageTitle: String(req.body?.pageTitle || ''),
          });
          imported.push(assetPublic(asset));
        } catch (err) {
          failed.push({ url: item.url, error: err.message });
        }
      }
      res.json({ imported, failed });
    }),
  );

  // ---------- 仓库 ----------
  api.get(
    '/repo',
    wrap(async (req, res) => {
      ensureRepoIndex();
      res.json({ ...repoStatus(), git: await gitInfo() });
    }),
  );

  api.post(
    '/repo/reindex',
    wrap(async (req, res) => {
      await reindexRepo();
      res.json(repoStatus());
    }),
  );

  api.get(
    '/repo/thumb',
    wrap(async (req, res) => {
      const rel = safeRelQuery(req.query.rel);
      res.set('Cache-Control', 'public, max-age=3600');
      res.set('Content-Type', 'image/png');
      res.send(await repoThumbBuffer(rel));
    }),
  );

  api.get(
    '/repo/file',
    wrap(async (req, res) => {
      const rel = safeRelQuery(req.query.rel);
      const file = repoFilePath(rel);
      if (req.query.download === '1') {
        res.download(file, path.basename(file));
        return;
      }
      res.sendFile(file);
    }),
  );

  api.get(
    '/repo/files',
    wrap(async (req, res) => {
      res.json(repoFileList(String(req.query.category || 'all')));
    }),
  );

  api.post(
    '/repo/rename',
    wrap(async (req, res) => {
      const result = await renameRepoFile(String(req.body?.rel || ''), String(req.body?.name || ''));
      res.json({ ...result, files: repoFileList('all').files });
    }),
  );

  api.post(
    '/repo/move',
    wrap(async (req, res) => {
      const result = await moveRepoFile(String(req.body?.rel || ''), String(req.body?.category || ''));
      res.json({ ...result, files: repoFileList('all').files });
    }),
  );

  api.delete(
    '/repo/file',
    wrap(async (req, res) => {
      const rel = safeRelQuery(req.query.rel);
      res.json(await deleteRepoFile(rel));
    }),
  );

  // 以下三个接口都改为后台任务：立即返回 jobId，前端通过 /jobs/:id/stream 跟进，
  // 刷新页面后任务仍在服务端继续执行，可通过 /jobs?kind=repo 恢复状态。
  api.post(
    '/repo/build',
    wrap(async (req, res) => {
      const { job, reused } = startRepoTask('repo-build', async (onLog) => {
        onLog('info', '开始重建 README、预览合图与 icons.json…');
        const result = await buildRepo({ onLog });
        const index = await reindexRepo();
        onLog(
          'ok',
          `构建完成 · ${result.total} 个图标 · ${result.sheets.length} 张合图 · ${result.durationMs}ms`,
        );
        return {
          type: 'build',
          total: result.total,
          counts: result.counts,
          sheets: result.sheets.length,
          manifest: result.manifest || null,
          durationMs: result.durationMs,
          indexCounts: index.counts,
        };
      });
      res.json({ jobId: job.id, reused });
    }),
  );

  api.post(
    '/repo/prepare',
    wrap(async (req, res) => {
      const pull = req.body?.pull !== false;
      const { job, reused } = startRepoTask('repo-pull', async (onLog) => {
        onLog('info', pull ? '正在拉取远程更新…' : '正在准备项目文件夹…');
        const result = await prepareRepo({ pull, onLog });
        const index = getRepoIndex();
        return {
          type: 'pull',
          cloned: result.cloned,
          pulled: result.pulled,
          path: result.path,
          indexCounts: index.counts || null,
        };
      });
      res.json({ jobId: job.id, reused });
    }),
  );

  api.post(
    '/repo/push',
    wrap(async (req, res) => {
      const cfg = getConfig();
      if (!cfg.repo.path) throw new Error('未配置项目文件夹');
      const skipBuild = req.body?.skipBuild === true;
      const message = String(req.body?.message || 'chore(icons): update icons');
      const { job, reused } = startRepoTask('repo-push', async (onLog) => {
        let build = null;
        if (!skipBuild) {
          onLog('info', '推送前自动更新合图、README 与 icons.json…');
          build = await buildRepo({ onLog });
          onLog('ok', `资源已更新 · ${build.total} 个图标 · ${build.sheets.length} 张合图`);
        }
        const result = await gitPushAll(cfg.repo.path, {
          url: cfg.repo.url,
          token: cfg.repo.token,
          proxy: normalizeProxy(cfg.repo.proxyType, cfg.repo.proxy),
          message,
          onLog,
        });
        const index = await reindexRepo();
        onLog(
          'ok',
          `本地索引已刷新 · 项目现有 ${index.counts['border-radius'] || 0} 个圆角矩形、${index.counts.circle || 0} 个圆形、${index.counts.svg || 0} 个矢量`,
        );
        return {
          type: 'push',
          committed: result.committed,
          pushed: result.pushed,
          changed: result.changed,
          build: build ? { total: build.total, sheets: build.sheets.length } : null,
          indexCounts: index.counts,
        };
      });
      res.json({ jobId: job.id, reused });
    }),
  );

  api.get(
    '/names/check',
    wrap(async (req, res) => {
      const name = sanitizeName(String(req.query.name || ''));
      const category = String(req.query.category || '');
      const taken = takenNames();
      for (const asset of getAssets()) taken.add(asset.name);
      const usage = existingNameUsage(name);
      const available = !taken.has(name);
      res.json({
        name,
        available,
        usage,
        suggested: available ? name : nextAvailable(name, taken),
        categoryTaken: category ? usage[category]?.length > 0 : false,
        assetsWithName: getAssets().filter((a) => a.name === name).map((a) => ({ id: a.id, name: a.name })),
        outboxWithName: getOutbox().filter((o) => o.name === name).map((o) => ({ id: o.id, category: o.category })),
      });
    }),
  );

  api.get(
    '/names/suggest',
    wrap(async (req, res) => {
      const asset = getAsset(String(req.query.assetId || ''));
      if (!asset) throw new Error('素材不存在');
      res.json({ name: suggestAssetName(asset) });
    }),
  );

  // ---------- 待发布队列 ----------
  api.get(
    '/outbox',
    wrap(async (req, res) => {
      res.json(await outboxWithUrls(getOutbox()));
    }),
  );

  api.post(
    '/outbox',
    wrap(async (req, res) => {
      const item = await createOutboxItem({
        assetId: String(req.body?.assetId || ''),
        spec: req.body?.spec,
        name: String(req.body?.name || ''),
        category: req.body?.category,
        svgSource: req.body?.svgSource,
      });
      res.json((await outboxWithUrls([item]))[0]);
    }),
  );

  // 素材库中直接收录 SVG 素材为矢量（原样发布），支持多选
  api.post(
    '/outbox/batch-svg',
    wrap(async (req, res) => {
      const assetIds = Array.isArray(req.body?.assetIds) ? req.body.assetIds.map(String) : [];
      if (!assetIds.length) throw new Error('请先选择素材');
      const { created, skipped } = await createSvgOutboxItems(assetIds);
      const repoBases = new Set(
        (getRepoIndex().files || []).filter((file) => file.cat === 'svg').map((file) => file.base),
      );
      res.json({
        created: await outboxWithUrls(created),
        skipped,
        overwrite: created.filter((item) => repoBases.has(item.name)).map((item) => item.name),
      });
    }),
  );

  api.delete(
    '/outbox/:id',
    wrap(async (req, res) => {
      const item = getOutboxItem(req.params.id);
      if (!item) throw new Error('队列项不存在');
      if (item.status !== 'published') await deleteOutboxFiles(item);
      removeOutboxItem(item.id);
      res.json({ ok: true });
    }),
  );

  api.get(
    '/outbox/:id/original',
    wrap(async (req, res) => {
      const item = getOutboxItem(req.params.id);
      if (!item) throw new Error('队列项不存在');
      const files = outboxOriginalFiles(item);
      const wanted = String(req.query.format || '');
      const hit = wanted ? files.find((f) => f.format === wanted) : files[0];
      if (!hit) throw new Error(`该图标没有 ${wanted.toUpperCase()} 文件`);
      if (hit.format === 'svg') res.set('Content-Type', 'image/svg+xml');
      res.sendFile(hit.file);
    }),
  );

  api.get(
    '/outbox/:id/preview',
    wrap(async (req, res) => {
      const item = getOutboxItem(req.params.id);
      if (!item) throw new Error('队列项不存在');
      res.set('Cache-Control', 'public, max-age=3600');
      res.sendFile(dataPath(item.preview));
    }),
  );

  // ---------- 查重 ----------
  api.get(
    '/duplicates',
    wrap(async (req, res) => {
      ensureRepoIndex();
      const assets = getAssets();
      const exactMap = new Map();
      for (const asset of assets) {
        const key = asset.kind === 'svg' ? asset.dedupeHash : asset.hash;
        if (!key) continue;
        const list = exactMap.get(key) || [];
        list.push(asset);
        exactMap.set(key, list);
      }
      const exact = [...exactMap.entries()]
        .filter(([, list]) => list.length > 1)
        .map(([key, list]) => ({ key, items: list.map(assetPublic) }));

      const similar = [];
      for (let i = 0; i < assets.length; i += 1) {
        for (let j = i + 1; j < assets.length; j += 1) {
          const a = assets[i];
          const b = assets[j];
          if (a.hash === b.hash) continue;
          const dist = hamming(a.dhash, b.dhash);
          if (dist > 0 && dist <= 6) {
            similar.push({ key: `${a.id}:${b.id}`, distance: dist, items: [assetPublic(a), assetPublic(b)] });
          }
        }
      }
      const repoMatches = [];
      const index = getRepoIndex();
      for (const asset of assets) {
        const hit = asset.duplicate?.repoRel;
        if (!hit) continue;
        const file = index.files.find((f) => f.rel === hit);
        if (!file) continue;
        repoMatches.push({
          asset: assetPublic(asset),
          distance: asset.duplicate.distance,
          type: asset.duplicate.type,
          repo: {
            rel: hit,
            name: file.base || path.basename(hit, path.extname(hit)),
            thumbUrl: `/api/repo/thumb?rel=${encodeURIComponent(hit)}`,
          },
        });
      }
      res.json({ exact, similar: similar.slice(0, 60), repo: repoMatches });
    }),
  );

  // ---------- 压缩预览 ----------
  api.post(
    '/compress/preview',
    wrap(async (req, res) => {
      const item = getOutboxItem(String(req.body?.id || ''));
      if (!item) throw new Error('队列项不存在');
      if (item.category === 'svg') throw new Error('SVG 不参与 PNG 压缩');
      const file = dataPath(SUBDIRS.originals, item.category, `${item.name}.png`);
      const buffer = await fsp.readFile(file);
      const cfg = getConfig();
      const result = await compressBuffer(buffer, {
        engine: req.body?.engine || cfg.compress.engine,
        tinypngKey: cfg.compress.tinypngKey,
      });
      res.json({
        engine: result.engine,
        lossless: result.lossless,
        originalSize: result.originalSize,
        size: result.size,
        note: result.note || '',
      });
    }),
  );

  // ---------- 发布 ----------
  api.post(
    '/publish',
    wrap(async (req, res) => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const { job } = startPublish({ ids, options: req.body?.options || {} });
      res.json({ jobId: job.id });
    }),
  );

  api.get(
    '/publish/:id',
    wrap(async (req, res) => {
      const job = getJob(req.params.id);
      if (!job) throw new Error('任务不存在');
      res.json(jobPublic(job));
    }),
  );

  function streamJob(req, res) {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: '任务不存在' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    for (const entry of job.logs) send(entry);
    if (job.status !== 'running') {
      send({ done: true, status: job.status, error: job.error, summary: job.summary || null });
      res.end();
      return;
    }
    const listener = (entry) => {
      send(entry);
      if (entry.done) res.end();
    };
    job.listeners.add(listener);
    const timer = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => {
      clearInterval(timer);
      job.listeners.delete(listener);
    });
  }

  api.get('/publish/:id/stream', streamJob);

  api.get(
    '/jobs',
    wrap(async (req, res) => {
      const kind = String(req.query.kind || '');
      if (kind) {
        res.json(listJobSummaries(kind));
        return;
      }
      res.json(listJobSummaries());
    }),
  );

  api.get(
    '/jobs/:id',
    wrap(async (req, res) => {
      const job = getJob(req.params.id);
      if (!job) throw new Error('任务不存在');
      res.json(jobPublic(job));
    }),
  );

  api.get('/jobs/:id/stream', streamJob);

  api.put(
    '/config',
    wrap(async (req, res) => {
      updateConfig(req.body || {});
      const cfg = getConfig();
      let notice = '';
      if (cfg.repo.path) {
        try {
          const prepared = await prepareRepo({ pull: true });
          if (prepared.cloned) notice = '项目文件夹为空，已根据 GitHub 地址自动克隆';
          else if (prepared.pulled) notice = '已自动拉取远程更新';
        } catch (err) {
          notice = err.message;
        }
      }
      ensureRepoIndex();
      res.json({ config: publicConfig(), repo: repoStatus(), git: await gitInfo(), notice });
    }),
  );

  api.get(
    '/health',
    wrap(async (req, res) => {
      res.json({ ok: true, time: new Date().toISOString() });
    }),
  );

  return api;
}
