import sharp from 'sharp';

export function hexToRgb(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [r, g, b]
      .map((v) => clamp(v).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const srgb = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function mix(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

/** 从图片中提取主色（按面积排序，合并相近颜色） */
export async function dominantColors(input, limit = 6) {
  try {
    const { data, info } = await sharp(input)
      .ensureAlpha()
      .resize(72, 72, { fit: 'inside' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const buckets = new Map();
    const total = info.width * info.height;
    for (let i = 0; i < total; i += 1) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const a = data[i * 4 + 3];
      if (a < 40) continue;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const item = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      item.count += a / 255;
      item.r += r * (a / 255);
      item.g += g * (a / 255);
      item.b += b * (a / 255);
      buckets.set(key, item);
    }
    const list = [...buckets.values()]
      .map((it) => ({
        count: it.count,
        hex: rgbToHex(it.r / it.count, it.g / it.count, it.b / it.count),
      }))
      .sort((a, b) => b.count - a.count);
    const merged = [];
    for (const color of list) {
      const rgb = hexToRgb(color.hex);
      const near = merged.find((m) => {
        const mr = hexToRgb(m.hex);
        return Math.hypot(mr.r - rgb.r, mr.g - rgb.g, mr.b - rgb.b) < 28;
      });
      if (near) {
        near.count += color.count;
      } else {
        merged.push({ ...color });
      }
      if (merged.length >= limit * 3) break;
    }
    return merged
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
      .map((c) => c.hex);
  } catch {
    return [];
  }
}
