import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const APP_ROOT = path.resolve(SERVER_ROOT, '..');
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(APP_ROOT, 'data');
export const WEB_DIST = path.join(APP_ROOT, 'web', 'dist');

export const SUBDIRS = {
  assets: 'assets',
  subjects: 'subjects',
  previews: 'previews',
  originals: 'originals',
  compressed: 'compressed',
  renders: 'renders',
};

export function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const dir of Object.values(SUBDIRS)) {
    fs.mkdirSync(path.join(DATA_DIR, dir), { recursive: true });
  }
  for (const cat of ['border-radius', 'circle', 'svg']) {
    fs.mkdirSync(path.join(DATA_DIR, SUBDIRS.originals, cat), { recursive: true });
    fs.mkdirSync(path.join(DATA_DIR, SUBDIRS.compressed, cat), { recursive: true });
  }
}

export function dataPath(...segments) {
  return path.join(DATA_DIR, ...segments);
}
