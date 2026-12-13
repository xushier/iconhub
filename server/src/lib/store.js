import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../paths.js';

const FILES = {
  assets: path.join(DATA_DIR, 'assets.json'),
  outbox: path.join(DATA_DIR, 'outbox.json'),
  published: path.join(DATA_DIR, 'published.json'),
};

function readArray(file) {
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[store] 读取失败', file, err.message);
    return [];
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

const state = {
  assets: [],
  outbox: [],
  published: [],
};

export function loadStore() {
  state.assets = readArray(FILES.assets);
  state.outbox = readArray(FILES.outbox);
  state.published = readArray(FILES.published);
  return state;
}

export function getAssets() {
  return state.assets;
}

export function getAsset(id) {
  return state.assets.find((a) => a.id === id) || null;
}

export function addAsset(asset) {
  state.assets.unshift(asset);
  writeJson(FILES.assets, state.assets);
  return asset;
}

export function updateAsset(id, patch) {
  const asset = getAsset(id);
  if (!asset) return null;
  Object.assign(asset, patch);
  writeJson(FILES.assets, state.assets);
  return asset;
}

export function removeAsset(id) {
  const idx = state.assets.findIndex((a) => a.id === id);
  if (idx === -1) return null;
  const [removed] = state.assets.splice(idx, 1);
  writeJson(FILES.assets, state.assets);
  return removed;
}

export function getOutbox() {
  return state.outbox;
}

export function getOutboxItem(id) {
  return state.outbox.find((o) => o.id === id) || null;
}

export function addOutboxItem(item) {
  state.outbox.unshift(item);
  writeJson(FILES.outbox, state.outbox);
  return item;
}

export function updateOutboxItem(id, patch) {
  const item = getOutboxItem(id);
  if (!item) return null;
  Object.assign(item, patch);
  writeJson(FILES.outbox, state.outbox);
  return item;
}

export function removeOutboxItem(id) {
  const idx = state.outbox.findIndex((o) => o.id === id);
  if (idx === -1) return null;
  const [removed] = state.outbox.splice(idx, 1);
  writeJson(FILES.outbox, state.outbox);
  return removed;
}

export function addPublishedRecord(record) {
  state.published.unshift(record);
  if (state.published.length > 500) state.published.length = 500;
  writeJson(FILES.published, state.published);
}

export function getPublished() {
  return state.published;
}
