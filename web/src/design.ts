import { DEFAULT_SPEC, normalizeSpec } from '@shared/compose.js';
import { CATEGORY_BY_SHAPE } from '@shared/shapes.js';
import type { Asset, Category, ShapeKey, Spec } from './types';

export function hexToRgb(hex: string) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return {
    r: parseInt(h.slice(0, 2), 16) || 0,
    g: parseInt(h.slice(2, 4), 16) || 0,
    b: parseInt(h.slice(4, 6), 16) || 0,
  };
}

export function rgbToHex(r: number, g: number, b: number) {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function luminance(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  const linear = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrast(a: string, b: string) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function mix(a: string, b: string, t: number) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
}

export function isLight(hex: string) {
  return luminance(hex) > 0.62;
}

export function saturation(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  if (max === min) return 0;
  const l = (max + min) / 2;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

/** 从主色列表里挑一个适合做背景的品牌色 */
export function pickBrand(colors: string[] = []) {
  const list = colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  if (!list.length) return '#3b82f6';
  const scored = list.map((c) => {
    const l = luminance(c);
    const s = saturation(c);
    const mid = 1 - Math.abs(l - 0.45) * 1.4;
    return { c, score: s * 1.8 + mid * 0.6 + (l > 0.94 || l < 0.04 ? -1.2 : 0) };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].c;
}

export function bestOn(background: string) {
  return contrast(background, '#ffffff') >= contrast(background, '#0b1220') ? '#ffffff' : '#0b1220';
}

export function outlineFor(background: string, strength = 0.18) {
  const color = isLight(background) ? '#0b1220' : '#ffffff';
  return { enabled: true, color, width: 8, opacity: strength };
}

export function defaultSpec(shape: ShapeKey = 'rounded'): Spec {
  const spec = normalizeSpec(DEFAULT_SPEC());
  spec.shape = shape;
  return spec;
}

export function specForAsset(asset: Asset, shape: ShapeKey): Spec {
  if (asset.draft?.spec) return normalizeSpec(asset.draft.spec);
  const spec = defaultSpec(shape);
  if (asset.ext === 'jpg' || asset.ext === 'jpeg') {
    spec.subject.fit = 'cover';
    spec.subject.scale = 1;
  }
  return spec;
}

export function categoryOf(spec: Spec): Category {
  return (CATEGORY_BY_SHAPE[spec.shape] as Category) || 'border-radius';
}

export function subjectHref(asset: Asset, spec: Spec, bust?: number) {
  const params = new URLSearchParams();
  if (spec.subject.tint === 'tint') params.set('tint', spec.subject.tintColor);
  if (spec.subject.tint === 'invert') params.set('invert', '1');
  if (bust) params.set('v', String(bust));
  const query = params.toString();
  return `/api/assets/${asset.id}/subject.png${query ? '?' + query : ''}`;
}

export function formatBytes(bytes?: number | null) {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface Preset {
  key: string;
  label: string;
  hint: string;
  apply: (spec: Spec, asset: Asset) => Spec;
  preview: (spec: Spec, asset: Asset) => { bg: string; fg: string };
}

type BgPatch = Partial<Spec['bg']>;

function withBase(spec: Spec, bg: BgPatch = {}, patch: Partial<Spec> = {}): Spec {
  return normalizeSpec({ ...spec, ...patch, bg: { ...spec.bg, ...bg } });
}

function brandOf(asset: Asset) {
  return pickBrand(asset.colors);
}

function invertHex(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHex(255 - r, 255 - g, 255 - b);
}

function withSubjectReset(spec: Spec) {
  return {
    ...spec.subject,
    tint: 'original' as const,
    shadow: { ...spec.subject.shadow, enabled: false },
  };
}

export const PRESETS: Preset[] = [
  {
    key: 'auto',
    label: '智能',
    hint: '自动取品牌色并保证轮廓可见',
    apply: (spec, asset) => {
      const brand = brandOf(asset);
      const bg = isLight(brand) ? mix(brand, '#000000', 0.18) : brand;
      return withBase(
        spec,
        {
          type: 'solid',
          color: bg,
          outline: {
            ...spec.bg.outline,
            enabled: true,
            color: bestOn(bg),
            width: 8,
            opacity: contrast(bg, '#ffffff') > 3 ? 0.14 : 0.22,
            position: 'inner',
          },
          shadow: { ...spec.bg.shadow, enabled: true, color: '#0b1220', size: 26, distance: 12, angle: 90, spread: 0, opacity: 0.18 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      );
    },
    preview: (spec, asset) => ({ bg: brandOf(asset), fg: bestOn(brandOf(asset)) }),
  },
  {
    key: 'white',
    label: '极简白',
    hint: '白底 + 柔和投影',
    apply: (spec) =>
      withBase(
        spec,
        {
          type: 'solid',
          color: '#ffffff',
          outline: { ...spec.bg.outline, enabled: false },
          shadow: { ...spec.bg.shadow, enabled: true, color: '#0b1220', size: 24, distance: 10, angle: 90, spread: 0, opacity: 0.12 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      ),
    preview: () => ({ bg: '#ffffff', fg: '#0b1220' }),
  },
  {
    key: 'dark',
    label: '深空',
    hint: '深色底 + 微光描边',
    apply: (spec) =>
      withBase(
        spec,
        {
          type: 'solid',
          color: '#12151c',
          outline: { ...spec.bg.outline, enabled: true, color: '#ffffff', width: 6, opacity: 0.14, position: 'inner' },
          shadow: { ...spec.bg.shadow, enabled: true, color: '#000000', size: 30, distance: 14, angle: 90, spread: 0, opacity: 0.4 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      ),
    preview: () => ({ bg: '#12151c', fg: '#ffffff' }),
  },
  {
    key: 'brand',
    label: '品牌色',
    hint: '使用图标主色作为背景',
    apply: (spec, asset) => {
      const bg = brandOf(asset);
      return withBase(
        spec,
        {
          type: 'solid',
          color: bg,
          outline: { ...spec.bg.outline, ...outlineFor(bg, 0.16), position: 'inner' },
          shadow: { ...spec.bg.shadow, enabled: true, color: '#0b1220', size: 26, distance: 12, angle: 90, spread: 0, opacity: 0.2 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      );
    },
    preview: (spec, asset) => ({ bg: brandOf(asset), fg: '#ffffff' }),
  },
  {
    key: 'gradient',
    label: '渐变',
    hint: '品牌色渐变背景',
    apply: (spec, asset) => {
      const brand = brandOf(asset);
      return withBase(
        spec,
        {
          type: 'gradient',
          color: mix(brand, '#ffffff', 0.12),
          color2: mix(brand, '#000000', 0.42),
          angle: 140,
          outline: { ...spec.bg.outline, ...outlineFor(brand, 0.14), position: 'inner' },
          shadow: { ...spec.bg.shadow, enabled: true, color: '#0b1220', size: 28, distance: 12, angle: 90, spread: 0, opacity: 0.22 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      );
    },
    preview: (spec, asset) => ({ bg: brandOf(asset), fg: '#ffffff' }),
  },
  {
    key: 'outline',
    label: '描边',
    hint: '白底 + 品牌色内描边',
    apply: (spec, asset) => {
      const brand = brandOf(asset);
      const border = isLight(brand) ? mix(brand, '#000000', 0.35) : brand;
      return withBase(
        spec,
        {
          type: 'solid',
          color: '#ffffff',
          outline: { ...spec.bg.outline, enabled: true, color: border, width: 12, opacity: 0.95, position: 'inner' },
          shadow: { ...spec.bg.shadow, enabled: false },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      );
    },
    preview: (spec, asset) => ({ bg: '#ffffff', fg: brandOf(asset) }),
  },
  {
    key: 'soft',
    label: '柔和',
    hint: '浅色品牌底 + 细描边',
    apply: (spec, asset) => {
      const brand = brandOf(asset);
      const bg = mix(brand, '#ffffff', 0.86);
      return withBase(
        spec,
        {
          type: 'solid',
          color: bg,
          outline: { ...spec.bg.outline, enabled: true, color: mix(brand, '#000000', 0.1), width: 8, opacity: 0.28, position: 'inner' },
          shadow: { ...spec.bg.shadow, enabled: true, color: brand, size: 30, distance: 14, angle: 90, spread: 0, opacity: 0.12 },
          glow: { ...spec.bg.glow, enabled: false },
        },
        { subject: withSubjectReset(spec) },
      );
    },
    preview: (spec, asset) => ({ bg: mix(brandOf(asset), '#ffffff', 0.86), fg: brandOf(asset) }),
  },
  {
    key: 'invert',
    label: '反色',
    hint: '主体颜色反相、背景明暗翻转；再次点击恢复原样',
    apply: (spec) => {
      const inverted = spec.subject.tint === 'invert';
      const bg = { ...spec.bg };
      if (bg.type === 'solid') bg.color = invertHex(bg.color);
      if (bg.type === 'gradient') {
        bg.color = invertHex(bg.color);
        bg.color2 = invertHex(bg.color2);
      }
      return withBase(spec, bg, {
        subject: {
          ...spec.subject,
          tint: inverted ? 'original' : 'invert',
          shadow: { ...spec.subject.shadow, enabled: inverted ? spec.subject.shadow.enabled : false },
        },
      });
    },
    preview: (spec) => ({
      bg: spec.bg.type === 'solid' ? spec.bg.color : '#161b26',
      fg: spec.bg.type === 'solid' ? invertHex(spec.bg.color) : '#ffffff',
    }),
  },
];

export function presetByKey(key: string) {
  return PRESETS.find((p) => p.key === key);
}
