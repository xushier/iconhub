import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
  repo: {
    path: process.env.REPO_PATH || '',
    url: process.env.REPO_URL || '',
    token: process.env.REPO_TOKEN || '',
    proxyType: process.env.REPO_PROXY ? 'http' : 'none',
    proxy: process.env.REPO_PROXY || '',
    dirs: {
      'border-radius': 'border-radius',
      circle: 'circle',
      svg: 'svg',
    },
  },
  compress: {
    engine: 'auto',
    tinypngKey: '',
  },
  output: {
    // png：只产出 PNG；both：PNG + SVG 各一份；svg：只产出 SVG
    format: 'png',
  },
};

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, patch) {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    // 忽略 null / undefined，避免不完整请求把已有配置覆盖成空值
    if (value === null || value === undefined) continue;
    out[key] = isObject(value) && isObject(base[key]) ? merge(base[key], value) : value;
  }
  return out;
}

let current = null;

export function loadConfig() {
  if (current) return current;
  let saved = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch (err) {
    console.warn('[config] 读取配置失败，使用默认值:', err.message);
  }
  current = merge(DEFAULT_CONFIG, saved);
  // 清理旧版本遗留参数（inbox / 构建 / 自动提交等）
  if (isObject(current.repo)) {
    delete current.repo.inbox;
    delete current.repo.buildCommand;
    delete current.repo.build;
    delete current.repo.git;
  }
  delete current.publish;
  delete current.editor;
  if (process.env.REPO_PATH && !current.repo.path) current.repo.path = process.env.REPO_PATH;
  if (process.env.REPO_URL && !current.repo.url) current.repo.url = process.env.REPO_URL;
  if (process.env.REPO_TOKEN && !current.repo.token) current.repo.token = process.env.REPO_TOKEN;
  if (process.env.REPO_PROXY) {
    current.repo.proxy = process.env.REPO_PROXY;
    if (!current.repo.proxyType || current.repo.proxyType === 'none') {
      current.repo.proxyType = /^socks/i.test(process.env.REPO_PROXY) ? 'socks5' : 'http';
    }
  }
  if (process.env.TINIFY_KEY) current.compress.tinypngKey = process.env.TINIFY_KEY;
  return current;
}

export function getConfig() {
  return loadConfig();
}

export function updateConfig(patch) {
  current = merge(loadConfig(), patch || {});
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(current, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
  return current;
}

export function publicConfig() {
  return loadConfig();
}
