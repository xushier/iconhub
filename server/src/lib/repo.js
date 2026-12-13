import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { getConfig } from '../config.js';
import { DATA_DIR } from '../paths.js';
import { dhash, exists, sha256, toPosix } from './util.js';
import { getAssets, getOutbox } from './store.js';
import { folderOf, nextAvailable, sanitizeName } from './names.js';
import { authUrl, gitInfoAt, gitPullAll, normalizeProxy, proxyArgs, redactUrl, run } from './git.js';

const INDEX_FILE = path.join(DATA_DIR, 'repo-index.json');
const CACHE_FILE = path.join(DATA_DIR, 'repo-hash-cache.json');
const IMAGE_EXT = new Set(['.png', '.svg', '.jpg', '.jpeg', '.webp']);

let index = emptyIndex();
let scanPromise = null;
let hashCache = {};
let hashCacheDirty = false;

function emptyIndex() {
  return {
    root: '',
    updatedAt: '',
    running: false,
    done: 0,
    total: 0,
    error: '',
    files: [],
    counts: { 'border-radius': 0, circle: 0, svg: 0, other: 0 },
  };
}

function loadCache() {
  try {
    if (exists(CACHE_FILE)) hashCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
  } catch {
    hashCache = {};
  }
}

function saveCache() {
  if (!hashCacheDirty) return;
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(hashCache));
    hashCacheDirty = false;
  } catch {
    /* ignore */
  }
}

loadCache();

function configDirs() {
  return getConfig().repo.dirs || {};
}

export function repoStatus() {
  const cfg = getConfig();
  const root = cfg.repo.path || '';
  const repoExists = !!root && exists(root);
  return {
    path: root,
    exists: repoExists,
    isGit: repoExists && exists(path.join(root, '.git')),
    url: redactUrl(cfg.repo.url || ''),
    hasToken: !!cfg.repo.token,
    proxyType: cfg.repo.proxyType || 'none',
    hasProxy: !!normalizeProxy(cfg.repo.proxyType, cfg.repo.proxy),
    dirs: cfg.repo.dirs,
    compress: { engine: getConfig().compress.engine, hasTinypngKey: !!getConfig().compress.tinypngKey },
    index: {
      updatedAt: index.updatedAt,
      running: index.running,
      done: index.done,
      total: index.total,
      error: index.error,
      counts: index.counts,
      files: index.files.length,
      root: index.root,
    },
  };
}

/**
 * 准备项目文件夹：目录为空时用 GitHub 地址自动克隆；可选拉取远程更新。
 */
export async function prepareRepo({ pull = false, onLog } = {}) {
  const cfg = getConfig();
  const root = cfg.repo.path;
  if (!root) throw new Error('请先在设置中选择项目文件夹');
  await fsp.mkdir(root, { recursive: true });
  const entries = await fsp.readdir(root);
  const isGit = exists(path.join(root, '.git'));
  const mask = (text) => (cfg.repo.token ? String(text).split(cfg.repo.token).join('***') : text);
  const proxy = normalizeProxy(cfg.repo.proxyType, cfg.repo.proxy);
  const via = proxy ? `（代理 ${proxy}）` : '';
  let cloned = false;
  let pulled = false;
  if (isGit) {
    if (pull) {
      await gitPullAll(root, { url: cfg.repo.url, token: cfg.repo.token, proxy, onLog });
      pulled = true;
    }
  } else if (entries.length === 0) {
    if (!cfg.repo.url) throw new Error('项目文件夹为空，请先填写 GitHub 仓库地址');
    onLog?.('info', `文件夹为空，正在克隆 ${redactUrl(cfg.repo.url)} ${via}…`);
    const res = await run(
      'git',
      [...proxyArgs(proxy), 'clone', '--depth', '1', authUrl(cfg.repo.url, cfg.repo.token), '.'],
      root,
      600000,
    );
    if (res.code !== 0) {
      throw new Error('git clone 失败' + via + ': ' + mask((res.stderr || res.stdout).trim()));
    }
    cloned = true;
    onLog?.('ok', '项目已克隆到本地文件夹');
  } else {
    throw new Error(
      '项目文件夹非空且不是 Git 仓库，无法自动克隆；请选择空文件夹，或选择已克隆好的仓库目录',
    );
  }
  await reindexRepo();
  return { cloned, pulled, path: root };
}

/** 项目里所有已存在的图标名（用于命名建议/防重复） */
export function takenNames() {
  const set = new Set();
  for (const file of index.files) {
    if (file.base) set.add(file.base);
  }
  for (const item of getOutbox()) {
    set.add(item.name);
  }
  return set;
}

export function existingNameUsage(base) {
  const usage = { 'border-radius': [], circle: [], svg: [] };
  for (const file of index.files) {
    if (file.base === base && usage[file.cat]) usage[file.cat].push(file.rel);
  }
  return usage;
}

export function findRepoHash(sha) {
  return index.files.find((f) => f.sha && f.sha === sha) || null;
}

export function findRepoSimilar(dh, maxDistance = 6) {
  if (!dh) return null;
  let best = null;
  for (const f of index.files) {
    if (!f.dhash) continue;
    const dist = hammingLocal(dh, f.dhash);
    if (dist <= maxDistance && (!best || dist < best.distance)) best = { file: f, distance: dist };
  }
  return best;
}

function hammingLocal(a, b) {
  if (!a || !b) return 99;
  let v = BigInt('0x' + a) ^ BigInt('0x' + b);
  let count = 0;
  while (v) {
    count += Number(v & 1n);
    v >>= 1n;
  }
  return count;
}

async function walk(dir, acc) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, acc);
    } else if (entry.isFile() && IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) {
      acc.push(full);
    }
  }
}

function categoryOf(rel) {
  const first = rel.split('/')[0];
  const dirs = configDirs();
  if (first === (dirs['border-radius'] || 'border-radius')) return 'border-radius';
  if (first === (dirs.circle || 'circle')) return 'circle';
  if (first === (dirs.svg || 'svg')) return 'svg';
  return 'other';
}

async function scan(root) {
  const dirs = configDirs();
  const targets = [
    dirs['border-radius'] || 'border-radius',
    dirs.circle || 'circle',
    dirs.svg || 'svg',
  ];
  const files = [];
  for (const sub of targets) {
    await walk(path.join(root, sub), files);
  }
  const next = emptyIndex();
  next.root = root;
  next.total = files.length;
  next.running = true;
  index = next;

  const counts = { 'border-radius': 0, circle: 0, svg: 0, other: 0 };
  const out = [];
  let done = 0;
  const queue = [...files];
  const worker = async () => {
    while (queue.length) {
      const full = queue.shift();
      const rel = toPosix(path.relative(root, full));
      const ext = path.extname(full).toLowerCase();
      const cat = categoryOf(rel);
      let stat;
      try {
        stat = await fsp.stat(full);
      } catch {
        continue;
      }
      const base = path.basename(full, ext);
      const cacheKey = `${rel}|${stat.size}|${Math.floor(stat.mtimeMs)}`;
      const cached = hashCache[cacheKey];
      let sha = cached?.sha || '';
      let dh = cached?.dhash || '';
      if (!sha) {
        try {
          const buf = await fsp.readFile(full);
          sha = sha256(buf);
          if (ext === '.png') dh = await dhash(buf);
          hashCache[cacheKey] = { sha, dhash: dh };
          hashCacheDirty = true;
        } catch {
          sha = '';
        }
      }
      out.push({
        rel,
        cat,
        base,
        ext: ext.slice(1),
        size: stat.size,
        mtime: Math.floor(stat.mtimeMs),
        sha,
        dhash: dh,
        thumbUrl: cat === 'svg' ? '' : `/api/repo/thumb?rel=${encodeURIComponent(rel)}`,
      });
      counts[cat] = (counts[cat] || 0) + 1;
      done += 1;
      index.done = done;
      if (done % 40 === 0) {
        index.updatedAt = new Date().toISOString();
        try {
          fs.writeFileSync(INDEX_FILE, JSON.stringify(index));
        } catch {
          /* ignore */
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  index = {
    ...next,
    running: false,
    done: out.length,
    total: out.length,
    updatedAt: new Date().toISOString(),
    files: out,
    counts,
  };
  saveCache();
  try {
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index));
  } catch {
    /* ignore */
  }
  return index;
}

export function getRepoIndex() {
  return index;
}

export function ensureRepoIndex({ autoScan = true } = {}) {
  const root = getConfig().repo.path;
  if (!root || !exists(root)) return null;
  if (index.root !== root && exists(INDEX_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
      if (saved.root === root) index = { ...emptyIndex(), ...saved };
    } catch {
      /* ignore */
    }
  }
  if (index.root !== root && autoScan && !scanPromise) {
    scanPromise = scan(root)
      .catch((err) => {
        index.error = err.message;
      })
      .finally(() => {
        scanPromise = null;
      });
  }
  return index;
}

export function reindexRepo() {
  const cfg = getConfig();
  if (!cfg.repo.path || !exists(cfg.repo.path)) {
    return Promise.reject(new Error('项目路径不存在，请先在设置中配置'));
  }
  if (scanPromise) return scanPromise;
  scanPromise = scan(cfg.repo.path)
    .catch((err) => {
      index.error = err.message;
      throw err;
    })
    .finally(() => {
      scanPromise = null;
    });
  return scanPromise;
}

export async function repoThumbBuffer(rel) {
  const cfg = getConfig();
  const root = cfg.repo.path;
  if (!root) throw new Error('未配置项目路径');
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root))) throw new Error('非法路径');
  const ext = path.extname(full).toLowerCase();
  if (ext === '.svg') {
    const { renderSvgBuffer } = await import('./svg.js');
    return renderSvgBuffer(await fsp.readFile(full), 160);
  }
  return sharp(full)
    .resize(160, 160, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

export async function gitInfo() {
  const root = getConfig().repo.path;
  if (!root) return { isGit: false, branch: '', remote: '' };
  return (await gitInfoAt(root)) || { isGit: false, branch: '', remote: '' };
}

export function repoRoot() {
  return getConfig().repo.path || '';
}

/** 仓库图标列表（带文件夹分组与缩略图地址） */
export function repoFileList(category = 'all') {
  ensureRepoIndex();
  const files = index.files
    .filter((file) => category === 'all' || file.cat === category)
    .map((file) => ({
      rel: file.rel,
      cat: file.cat,
      base: file.base,
      ext: file.ext,
      size: file.size,
      mtime: file.mtime,
      folder: folderOf(file.base),
      thumbUrl: file.ext === 'svg' ? `/api/repo/thumb?rel=${encodeURIComponent(file.rel)}` : file.thumbUrl,
      fileUrl: `/api/repo/file?rel=${encodeURIComponent(file.rel)}`,
      downloadUrl: `/api/repo/file?rel=${encodeURIComponent(file.rel)}&download=1`,
    }));
  const folders = {};
  for (const file of files) folders[file.folder] = (folders[file.folder] || 0) + 1;
  return { files, folders, counts: index.counts };
}

function assertRepoRel(rel) {
  const root = repoRoot();
  if (!root) throw new Error('未配置项目路径');
  const full = repoFilePath(rel);
  const cat = categoryOf(toPosix(rel));
  if (!['border-radius', 'circle', 'svg'].includes(cat)) {
    throw new Error('只支持操作图标分类目录中的文件');
  }
  return { full, cat };
}

function persistIndex() {
  try {
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index));
  } catch {
    /* ignore */
  }
}

function updateIndexEntry(rel, next) {
  const file = index.files.find((f) => f.rel === rel);
  if (!file) return;
  Object.assign(file, next);
  const counts = { 'border-radius': 0, circle: 0, svg: 0, other: 0 };
  for (const f of index.files) counts[f.cat] = (counts[f.cat] || 0) + 1;
  index.counts = counts;
  index.updatedAt = new Date().toISOString();
  persistIndex();
}

export async function renameRepoFile(rel, rawName) {
  const { full, cat } = assertRepoRel(rel);
  const ext = path.extname(full).toLowerCase();
  const base = sanitizeName(rawName);
  if (!base) throw new Error('名称无效');
  const target = path.join(path.dirname(full), `${base}${ext}`);
  if (path.resolve(target) === path.resolve(full)) return { rel, base };
  if (exists(target)) throw new Error(`同名文件已存在：${path.basename(target)}`);
  await fsp.rename(full, target);
  const newRel = toPosix(path.relative(repoRoot(), target));
  updateIndexEntry(rel, {
    rel: newRel,
    base,
    thumbUrl: cat === 'svg' ? '' : `/api/repo/thumb?rel=${encodeURIComponent(newRel)}`,
  });
  return { rel: newRel, base };
}

export async function moveRepoFile(rel, category) {
  const { full } = assertRepoRel(rel);
  const cfg = getConfig();
  const dirName = cfg.repo.dirs[category];
  if (!dirName) throw new Error('未知分类');
  const ext = path.extname(full).toLowerCase();
  if (category === 'svg' && ext !== '.svg') throw new Error('矢量目录只能放置 SVG 文件');
  if ((category === 'border-radius' || category === 'circle') && ext !== '.png') {
    throw new Error('该分类只能放置 PNG 文件');
  }
  const root = repoRoot();
  const targetDir = path.join(root, dirName);
  await fsp.mkdir(targetDir, { recursive: true });
  let base = path.basename(full, ext);
  const taken = new Set(fs.readdirSync(targetDir).map((f) => path.basename(f, path.extname(f))));
  if (taken.has(base)) base = nextAvailable(base, taken);
  const target = path.join(targetDir, `${base}${ext}`);
  await fsp.rename(full, target);
  const newRel = toPosix(path.relative(root, target));
  updateIndexEntry(rel, {
    rel: newRel,
    base,
    cat: category,
    thumbUrl: category === 'svg' ? '' : `/api/repo/thumb?rel=${encodeURIComponent(newRel)}`,
  });
  return { rel: newRel, base, category };
}

export async function deleteRepoFile(rel) {
  const { full } = assertRepoRel(rel);
  await fsp.unlink(full);
  index.files = index.files.filter((f) => f.rel !== rel);
  const counts = { 'border-radius': 0, circle: 0, svg: 0, other: 0 };
  for (const f of index.files) counts[f.cat] = (counts[f.cat] || 0) + 1;
  index.counts = counts;
  index.updatedAt = new Date().toISOString();
  persistIndex();
  return { ok: true };
}

export function repoFilePath(rel) {
  const root = repoRoot();
  if (!root) throw new Error('未配置项目路径');
  const full = path.resolve(root, rel);
  const normalizedRoot = path.resolve(root);
  if (full !== normalizedRoot && !full.startsWith(normalizedRoot + path.sep)) {
    throw new Error('非法路径');
  }
  return full;
}

export { crypto };
