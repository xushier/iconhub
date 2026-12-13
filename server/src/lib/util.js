import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function uuid() {
  return crypto.randomUUID();
}

export function exists(file) {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

export function safeJsonParse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** 感知哈希（差值哈希），用于相似图标识别 */
export async function dhash(input) {
  try {
    const { data } = await sharp(input)
      .flatten({ background: '#ffffff' })
      .resize(9, 8, { fit: 'fill' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let bits = 0n;
    let idx = 0;
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const left = data[y * 9 + x];
        const right = data[y * 9 + x + 1];
        if (left > right) bits |= 1n << BigInt(idx);
        idx += 1;
      }
    }
    return bits.toString(16).padStart(16, '0');
  } catch {
    return '';
  }
}

export function hamming(hexA, hexB) {
  if (!hexA || !hexB) return 99;
  try {
    let v = BigInt('0x' + hexA) ^ BigInt('0x' + hexB);
    let count = 0;
    while (v) {
      count += Number(v & 1n);
      v >>= 1n;
    }
    return count;
  } catch {
    return 99;
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function toPosix(p) {
  return String(p).split(path.sep).join('/');
}

export function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
