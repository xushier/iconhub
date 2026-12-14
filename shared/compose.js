/**
 * 合成逻辑（前后端共用）
 * 编辑器实时预览与服务器最终导出使用同一份 SVG 生成代码，保证所见即所得。
 */
import { CANVAS_SIZE, SHAPES, CATEGORY_BY_SHAPE } from './shapes.js';

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function clamp(n, lo, hi, fallback = lo) {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

export function parseColor(input, fallback = '#000000') {
  let value = typeof input === 'string' ? input.trim() : '';
  if (!HEX_RE.test(value)) value = fallback;
  let hex = value.slice(1);
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length === 4) hex = hex.split('').map((c) => c + c).join('');
  let alpha = 1;
  if (hex.length === 8) {
    alpha = parseInt(hex.slice(6, 8), 16) / 255;
    hex = hex.slice(0, 6);
  }
  return { hex: `#${hex.toLowerCase()}`, alpha };
}

export function DEFAULT_SPEC() {
  return {
    shape: 'rounded',
    bg: { type: 'none', color: '#ffffff', color2: '#dfe6f2', angle: 135, opacity: 1 },
    outline: { enabled: false, color: '#0b1220', width: 10, opacity: 0.1 },
    innerGlow: { enabled: false, color: '#ffffff', opacity: 0.6, size: 32, choke: 0.25 },
    shadow: { enabled: true, color: '#0b1220', distance: 12, angle: 90, spread: 0, size: 26, opacity: 0.16 },
    glow: { enabled: false, color: '#ffffff', blur: 24, opacity: 0.5 },
    subject: {
      x: 512,
      y: 512,
      scale: 1,
      rotation: 0,
      fit: 'contain',
      opacity: 1,
      shadow: { enabled: false, color: '#0b1220', distance: 8, angle: 90, spread: 0, size: 18, opacity: 0.22 },
      tint: 'original',
      tintColor: '#0b1220',
    },
  };
}

/** 投影使用 PS 式参数：颜色 / 不透明度 / 距离 / 角度 / 扩展 / 大小；兼容旧的 blur + x/y 数据 */
function normalizeShadow(input, base) {
  const s = input && typeof input === 'object' ? input : {};
  const legacyX = Number(s.x);
  const legacyY = Number(s.y);
  const hasXY = Number.isFinite(legacyX) || Number.isFinite(legacyY);
  const legacyDistance = Math.hypot(Number.isFinite(legacyX) ? legacyX : 0, Number.isFinite(legacyY) ? legacyY : 0);
  const legacyAngle =
    hasXY && legacyDistance > 0
      ? ((Math.atan2(Number.isFinite(legacyY) ? legacyY : 0, Number.isFinite(legacyX) ? legacyX : 0) * 180) / Math.PI + 360) % 360
      : base.angle;
  return {
    enabled: !!s.enabled,
    color: parseColor(s.color, base.color).hex,
    opacity: clamp(s.opacity, 0, 1, base.opacity),
    distance: clamp(s.distance !== undefined ? s.distance : legacyDistance, 0, 160, base.distance),
    angle: clamp(s.angle !== undefined ? s.angle : legacyAngle, 0, 360, base.angle),
    spread: clamp(s.spread, 0, 100, base.spread),
    size: clamp(s.size !== undefined ? s.size : s.blur, 0, 160, base.size),
  };
}

export function normalizeSpec(input) {
  const base = DEFAULT_SPEC();
  const s = input && typeof input === 'object' ? input : {};
  const bg = s.bg || {};
  const outline = s.outline || {};
  const innerGlow = s.innerGlow || {};
  const shadow = s.shadow || {};
  const glow = s.glow || {};
  const subject = s.subject || {};
  const subjectShadow = subject.shadow || {};
  const shape = s.shape === 'circle' ? 'circle' : 'rounded';
  const type = ['solid', 'gradient', 'none'].includes(bg.type) ? bg.type : 'none';
  const fit = subject.fit === 'cover' ? 'cover' : 'contain';
  const tint = ['original', 'tint', 'invert'].includes(subject.tint) ? subject.tint : 'original';
  const spec = {
    shape,
    bg: {
      type,
      color: parseColor(bg.color, base.bg.color).hex,
      color2: parseColor(bg.color2, base.bg.color2).hex,
      angle: clamp(bg.angle, 0, 360, 135),
      opacity: clamp(bg.opacity, 0, 1, 1),
    },
    outline: {
      enabled: !!outline.enabled,
      color: parseColor(outline.color, base.outline.color).hex,
      width: clamp(outline.width, 0, 64, 10),
      opacity: clamp(outline.opacity, 0, 1, 0.1),
    },
    shadow: normalizeShadow(shadow, base.shadow),
    glow: {
      enabled: !!glow.enabled,
      color: parseColor(glow.color, base.glow.color).hex,
      blur: clamp(glow.blur, 0, 160, 24),
      opacity: clamp(glow.opacity, 0, 1, 0.5),
    },
    innerGlow: {
      enabled: !!innerGlow.enabled,
      color: parseColor(innerGlow.color, base.innerGlow.color).hex,
      opacity: clamp(innerGlow.opacity, 0, 1, base.innerGlow.opacity),
      size: clamp(innerGlow.size, 0, 160, base.innerGlow.size),
      choke: clamp(innerGlow.choke, 0, 1, base.innerGlow.choke),
    },
    subject: {
      x: clamp(subject.x, -1024, 2048, 512),
      y: clamp(subject.y, -1024, 2048, 512),
      scale: clamp(subject.scale, 0.05, 4, 1),
      rotation: clamp(subject.rotation, -180, 180, 0),
      fit,
      opacity: clamp(subject.opacity, 0, 1, 1),
      shadow: normalizeShadow(subjectShadow, base.subject.shadow),
      tint,
      tintColor: parseColor(subject.tintColor, base.subject.tintColor).hex,
    },
  };
  return spec;
}

/** 主体在画布上的几何尺寸（未旋转前的包围盒） */
export function subjectMetrics(specInput, subject) {
  const spec = normalizeSpec(specInput);
  const sw = Math.max(1, Number(subject?.width) || 1024);
  const sh = Math.max(1, Number(subject?.height) || 1024);
  const baseScale =
    spec.subject.fit === 'cover'
      ? Math.max(1022 / sw, 1022 / sh)
      : Math.min(620 / sw, 620 / sh);
  const scale = baseScale * spec.subject.scale;
  const width = sw * scale;
  const height = sh * scale;
  const rad = (spec.subject.rotation * Math.PI) / 180;
  const hw = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
  const hh = (Math.abs(width * Math.sin(rad)) + Math.abs(height * Math.cos(rad))) / 2;
  return {
    width,
    height,
    cx: spec.subject.x,
    cy: spec.subject.y,
    rotation: spec.subject.rotation,
    bounds: {
      x: spec.subject.x - hw,
      y: spec.subject.y - hh,
      width: hw * 2,
      height: hh * 2,
    },
  };
}

/** 主体变换后的四角坐标（画布坐标系），用于绘制选择框 */
export function subjectCorners(specInput, subject) {
  const spec = normalizeSpec(specInput);
  const m = subjectMetrics(spec, subject);
  const rad = (spec.subject.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = m.width / 2;
  const hh = m.height / 2;
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({ x: m.cx + x * cos - y * sin, y: m.cy + x * sin + y * cos }));
}

function gradientCoords(angleDeg) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  return {
    x1: (0.5 - dx / 2).toFixed(4),
    y1: (0.5 - dy / 2).toFixed(4),
    x2: (0.5 + dx / 2).toFixed(4),
    y2: (0.5 + dy / 2).toFixed(4),
  };
}

function buildEffectFilter(id, shadow, glow) {
  const effects = [];
  if (shadow?.enabled && (shadow.size > 0 || shadow.spread > 0 || shadow.distance > 0)) {
    const rad = (shadow.angle * Math.PI) / 180;
    effects.push({
      color: parseColor(shadow.color),
      opacity: shadow.opacity,
      sigma: Math.max(0, shadow.size / 2),
      spread: shadow.spread,
      dx: Math.cos(rad) * shadow.distance,
      dy: Math.sin(rad) * shadow.distance,
    });
  }
  if (glow?.enabled && glow.blur > 0) {
    effects.push({
      color: parseColor(glow.color),
      opacity: glow.opacity,
      sigma: Math.max(0, glow.blur / 2),
      spread: 0,
      dx: 0,
      dy: 0,
    });
  }
  if (!effects.length) return null;
  let prims = '';
  const merge = [];
  effects.forEach((fx, i) => {
    let source = 'SourceAlpha';
    if (fx.spread > 0) {
      // 扩展：先膨胀阴影轮廓，再模糊
      const radius = Math.max(0.01, (fx.spread / 100) * Math.max(fx.sigma, 1));
      prims += `<feMorphology in="SourceAlpha" operator="dilate" radius="${radius.toFixed(2)}" result="d${i}"/>`;
      source = `d${i}`;
    }
    if (fx.sigma > 0) {
      prims += `<feGaussianBlur in="${source}" stdDeviation="${fx.sigma.toFixed(2)}" result="b${i}"/>`;
      source = `b${i}`;
    }
    if (fx.dx || fx.dy) {
      prims += `<feOffset in="${source}" dx="${fx.dx.toFixed(2)}" dy="${fx.dy.toFixed(2)}" result="o${i}"/>`;
      source = `o${i}`;
    }
    prims += `<feFlood flood-color="${fx.color.hex}" flood-opacity="${(fx.opacity * fx.color.alpha).toFixed(3)}" result="f${i}"/>`;
    prims += `<feComposite in="f${i}" in2="${source}" operator="in" result="s${i}"/>`;
    merge.push(`<feMergeNode in="s${i}"/>`);
  });
  merge.push('<feMergeNode in="SourceGraphic"/>');
  return {
    id,
    def:
      `<filter id="${id}" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB">` +
      prims +
      `<feMerge>${merge.join('')}</feMerge>` +
      `</filter>`,
  };
}

/** PS 式内发光：大小 = 模糊范围，阻塞 = 从边缘向内收缩的实心范围 */
function buildInnerGlowFilter(id, glow) {
  if (!glow?.enabled || glow.opacity <= 0) return null;
  if (glow.size <= 0 && glow.choke <= 0) return null;
  const sigma = Math.max(0, glow.size / 2);
  const erode = Math.max(0, (glow.choke * Math.max(glow.size, 1)) / 2);
  const color = parseColor(glow.color);
  let prims = '';
  let source = 'SourceAlpha';
  if (erode > 0) {
    prims += `<feMorphology in="SourceAlpha" operator="erode" radius="${erode.toFixed(2)}" result="e"/>`;
    source = 'e';
  }
  if (sigma > 0) {
    prims += `<feGaussianBlur in="${source}" stdDeviation="${sigma.toFixed(2)}" result="b"/>`;
    source = 'b';
  }
  prims += `<feComposite in="SourceAlpha" in2="${source}" operator="out" result="band"/>`;
  prims += `<feFlood flood-color="${color.hex}" flood-opacity="${color.alpha.toFixed(3)}" result="flood"/>`;
  prims += `<feComposite in="flood" in2="band" operator="in" result="glow"/>`;
  return {
    id,
    def: `<filter id="${id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">${prims}</filter>`,
  };
}

/**
 * 生成 1024x1024 合成 SVG。
 * @param {object} options
 * @param {object} options.spec 合成参数
 * @param {{width:number,height:number}} options.subject 主体图片实际像素尺寸
 * @param {string} options.imageHref 主体图片地址（data URI 或 URL）
 * @param {string} [options.uid] defs id 前缀，避免同页多张 SVG id 冲突
 */
export function buildCompositionSvg({ spec: specInput, subject, imageHref, uid = 'hd' }) {
  const spec = normalizeSpec(specInput);
  const shape = SHAPES[spec.shape] || SHAPES.rounded;
  const m = subjectMetrics(spec, subject);
  const clipId = `${uid}-clip`;
  const gradId = `${uid}-bg`;
  const bgFilter = buildEffectFilter(`${uid}-bgfx`, spec.shadow, spec.glow);
  const subjectFilter = buildEffectFilter(`${uid}-subjfx`, spec.subject.shadow, null);
  const innerGlowFilter = buildInnerGlowFilter(`${uid}-innerglow`, spec.innerGlow);

  const defs = [`<clipPath id="${clipId}"><path d="${shape.d}"/></clipPath>`];
  if (spec.bg.type === 'gradient') {
    const g = gradientCoords(spec.bg.angle);
    defs.push(
      `<linearGradient id="${gradId}" x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}">` +
        `<stop offset="0%" stop-color="${spec.bg.color}"/>` +
        `<stop offset="100%" stop-color="${spec.bg.color2}"/>` +
        `</linearGradient>`,
    );
  }
  if (bgFilter) defs.push(bgFilter.def);
  if (subjectFilter) defs.push(subjectFilter.def);
  if (innerGlowFilter) defs.push(innerGlowFilter.def);

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" viewBox="0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}">`,
  );
  parts.push(`<defs>${defs.join('')}</defs>`);

  // 背景
  if (spec.bg.type !== 'none' && spec.bg.opacity > 0) {
    const fill = spec.bg.type === 'gradient' ? `url(#${gradId})` : spec.bg.color;
    const filterAttr = bgFilter ? ` filter="url(#${bgFilter.id})"` : '';
    parts.push(
      `<g${filterAttr} opacity="${spec.bg.opacity.toFixed(3)}"><path d="${shape.d}" fill="${fill}"/></g>`,
    );
  }

  // 主体（cover 模式裁剪到形状内部）
  if (imageHref) {
    const clipAttr = spec.subject.fit === 'cover' ? ` clip-path="url(#${clipId})"` : '';
    const filterAttr = subjectFilter ? ` filter="url(#${subjectFilter.id})"` : '';
    parts.push(`<g${clipAttr}>`);
    parts.push(
      `<g id="${uid}-subject" transform="translate(${m.cx.toFixed(2)} ${m.cy.toFixed(2)}) rotate(${m.rotation.toFixed(2)})" opacity="${spec.subject.opacity.toFixed(3)}"${filterAttr}>` +
        `<image id="${uid}-subject-image" x="${(-m.width / 2).toFixed(2)}" y="${(-m.height / 2).toFixed(2)}" width="${m.width.toFixed(2)}" height="${m.height.toFixed(2)}" preserveAspectRatio="none" href="${imageHref}" xlink:href="${imageHref}"/>` +
        `</g>`,
    );
    parts.push('</g>');
  }

  // 内发光（PS 式：颜色 / 不透明度 / 大小 / 阻塞）
  if (innerGlowFilter) {
    parts.push(
      `<g opacity="${spec.innerGlow.opacity.toFixed(3)}">` +
        `<path d="${shape.d}" fill="#000000" filter="url(#${innerGlowFilter.id})"/>` +
        `</g>`,
    );
  }

  // 内描边（叠在主体之上，保证 cover 模式下仍然可见）
  if (spec.outline.enabled && spec.outline.width > 0 && spec.outline.opacity > 0) {
    parts.push(
      `<g clip-path="url(#${clipId})" opacity="${spec.outline.opacity.toFixed(3)}">` +
        `<path d="${shape.d}" fill="none" stroke="${spec.outline.color}" stroke-width="${(spec.outline.width * 2).toFixed(2)}" stroke-linejoin="round"/>` +
        `</g>`,
    );
  }

  parts.push('</svg>');
  return parts.join('');
}

export function categoryForShape(shape) {
  return CATEGORY_BY_SHAPE[shape] || 'border-radius';
}
