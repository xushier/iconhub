import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT } from '../paths.js';
import { CHANGELOG } from '../../../shared/changelog.js';

let cachedVersion = '';

export function appVersion() {
  if (cachedVersion) return cachedVersion;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
    cachedVersion = String(pkg.version || '') || '0.0.0';
  } catch {
    cachedVersion = '0.0.0';
  }
  return cachedVersion;
}

export function aboutInfo() {
  return { version: appVersion(), changelog: CHANGELOG };
}
