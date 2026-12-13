import sharp from 'sharp';

/** 本地无损压缩（PNG） */
export async function compressLocal(buffer) {
  return sharp(buffer)
    .png({ compressionLevel: 9, effort: 10, adaptiveFiltering: true, palette: false })
    .toBuffer();
}

/** TinyPNG 在线压缩 */
export async function compressTinypng(buffer, apiKey) {
  if (!apiKey) throw new Error('未配置 TinyPNG API Key');
  const auth = Buffer.from(`api:${apiKey}`).toString('base64');
  const res = await fetch('https://api.tinify.com/shrink', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/octet-stream',
    },
    body: buffer,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    let detail = '';
    try {
      const json = await res.json();
      detail = json?.message || json?.error || '';
    } catch {
      /* ignore */
    }
    throw new Error(`TinyPNG 返回 ${res.status}${detail ? ': ' + detail : ''}`);
  }
  const location = res.headers.get('location');
  if (!location) throw new Error('TinyPNG 未返回压缩地址');
  const compressed = await fetch(location, { signal: AbortSignal.timeout(60000) });
  if (!compressed.ok) throw new Error('TinyPNG 下载失败: ' + compressed.status);
  return Buffer.from(await compressed.arrayBuffer());
}

export async function pixelEqual(a, b) {
  try {
    const [ra, rb] = await Promise.all([
      sharp(a).ensureAlpha().raw().toBuffer(),
      sharp(b).ensureAlpha().raw().toBuffer(),
    ]);
    return ra.length === rb.length && ra.equals(rb);
  } catch {
    return false;
  }
}

/**
 * 按配置压缩
 * @returns {{buffer: Buffer, engine: string, lossless: boolean, originalSize: number, size: number, note?: string}}
 */
export async function compressBuffer(buffer, { engine = 'auto', tinypngKey = '' } = {}) {
  const originalSize = buffer.length;
  let mode = engine;
  if (mode === 'auto') mode = tinypngKey ? 'tiny' : 'local';
  const results = [];
  if (mode === 'tiny' || mode === 'both') {
    try {
      const tiny = await compressTinypng(buffer, tinypngKey);
      results.push({ buffer: tiny, engine: 'tinypng', lossless: await pixelEqual(buffer, tiny) });
    } catch (err) {
      results.push({ error: err.message, engine: 'tinypng' });
    }
  }
  if (mode === 'local' || mode === 'both' || results.every((r) => r.error)) {
    const local = await compressLocal(buffer);
    results.push({ buffer: local, engine: 'local', lossless: await pixelEqual(buffer, local) });
  }
  const usable = results.filter((r) => !r.error);
  usable.sort((a, b) => a.buffer.length - b.buffer.length);
  const best = usable[0];
  if (!best) {
    const errs = results.map((r) => `${r.engine}: ${r.error}`).join('; ');
    throw new Error('压缩失败: ' + errs);
  }
  if (best.buffer.length >= originalSize) {
    return {
      buffer,
      engine: 'original',
      lossless: true,
      originalSize,
      size: originalSize,
      note: results.find((r) => r.error)?.error,
    };
  }
  return {
    ...best,
    originalSize,
    size: best.buffer.length,
    note: results.find((r) => r.error)?.error,
  };
}
