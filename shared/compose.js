/**
 * 合成逻辑（前后端共用）
 * 编辑器实时预览与服务器最终导出使用同一份 SVG 生成代码，保证所见即所得。
 *
 * 参数模型：背景与主体是同级可调对象，二者共享同一套效果参数
 * （轮廓 / 内发光 / 外发光 / 投影），各自独立生效。
 */
import { CANVAS_SIZE, SHAPES, CATEGORY_BY_SHAPE } from './shapes.js';

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FILTER_REGION =
  'x="-240" y="-240" width="1504" height="1504" filterUnits="userSpaceOnUse"';
const FIT_TARGET = { contain: 620, fill: 820, cover: 1022 };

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
    bg: {
      type: 'none',
      color: '#ffffff',
      color2: '#dfe6f2',
      angle: 135,
      opacity: 1,
      // 轮廓与内发光是否绘制在主体之上（主体铺满背景时仍可见）
      effectsOnTop: false,
      outline: { enabled: false, color: '#0b1220', width: 10, opacity: 0.1, position: 'inner' },
      innerGlow: { enabled: false, color: '#ffffff', opacity: 0.6, size: 32, choke: 0 },
      glow: { enabled: false, color: '#ffffff', blur: 24, opacity: 0.5 },
      shadow: { enabled: true, color: '#0b1220', distance: 12, angle: 90, spread: 0, size: 26, opacity: 0.16 },
    },
    subject: {
      x: 512,
      y: 512,
      scale: 1,
      rotation: 0,
      fit: 'contain',
      opacity: 1,
      tint: 'original',
      tintColor: '#0b1220',
      outline: { enabled: false, color: '#ffffff', width: 12, opacity: 1, position: 'outer' },
      innerGlow: { enabled: false, color: '#ffffff', opacity: 0.5, size: 24, choke: 0 },
      glow: { enabled: false, color: '#ffffff', blur: 20, opacity: 0.5 },
      shadow: { enabled: false, color: '#0b1220', distance: 8, angle: 90, spread: 0, size: 18, opacity: 0.22 },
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

function normalizeOutline(input, base) {
  const o = input && typeof input === 'object' ? input : {};
  const position = ['inner', 'center', 'outer'].includes(o.position) ? o.position : base.position;
  return {
    enabled: !!o.enabled,
    color: parseColor(o.color, base.color).hex,
    width: clamp(o.width, 0, 64, base.width),
    opacity: clamp(o.opacity, 0, 1, base.opacity),
    position,
  };
}

function normalizeInnerGlow(input, base) {
  const g = input && typeof input === 'object' ? input : {};
  return {
    enabled: !!g.enabled,
    color: parseColor(g.color, base.color).hex,
    opacity: clamp(g.opacity, 0, 1, base.opacity),
    size: clamp(g.size, 0, 160, base.size),
    choke: clamp(g.choke, 0, 1, base.choke),
  };
}

function normalizeGlow(input, base) {
  const g = input && typeof input === 'object' ? input : {};
  return {
    enabled: !!g.enabled,
    color: parseColor(g.color, base.color).hex,
    blur: clamp(g.blur, 0, 160, base.blur),
    opacity: clamp(g.opacity, 0, 1, base.opacity),
  };
}

function normalizeEffects(input, base) {
  const e = input && typeof input === 'object' ? input : {};
  return {
    outline: normalizeOutline(e.outline, base.outline),
    innerGlow: normalizeInnerGlow(e.innerGlow, base.innerGlow),
    glow: normalizeGlow(e.glow, base.glow),
    shadow: normalizeShadow(e.shadow, base.shadow),
  };
}

export function normalizeSpec(input) {
  const base = DEFAULT_SPEC();
  const s = input && typeof input === 'object' ? input : {};
  const bgRaw = s.bg && typeof s.bg === 'object' ? s.bg : {};
  const subject = s.subject && typeof s.subject === 'object' ? s.subject : {};
  // 旧版本把效果参数放在顶层，这里向下迁移到背景对象
  const legacy = { outline: s.outline, innerGlow: s.innerGlow, glow: s.glow, shadow: s.shadow };
  const bgFx = {};
  for (const key of ['outline', 'innerGlow', 'glow', 'shadow']) {
    bgFx[key] = bgRaw[key] !== undefined ? bgRaw[key] : legacy[key];
  }
  const shape = s.shape === 'circle' ? 'circle' : 'rounded';
  const type = ['solid', 'gradient', 'none'].includes(bgRaw.type) ? bgRaw.type : 'none';
  const fit = ['contain', 'fill', 'cover'].includes(subject.fit) ? subject.fit : 'contain';
  const tint = ['original', 'tint', 'invert', 'knockout'].includes(subject.tint) ? subject.tint : 'original';
  return {
    shape,
    bg: {
      ...normalizeEffects(bgFx, base.bg),
      type,
      color: parseColor(bgRaw.color, base.bg.color).hex,
      color2: parseColor(bgRaw.color2, base.bg.color2).hex,
      angle: clamp(bgRaw.angle, 0, 360, 135),
      opacity: clamp(bgRaw.opacity, 0, 1, 1),
      effectsOnTop: !!bgRaw.effectsOnTop,
    },
    subject: {
      ...normalizeEffects(subject, base.subject),
      x: clamp(subject.x, -1024, 2048, 512),
      y: clamp(subject.y, -1024, 2048, 512),
      scale: clamp(subject.scale, 0.05, 4, 1),
      rotation: clamp(subject.rotation, -180, 180, 0),
      fit,
      opacity: clamp(subject.opacity, 0, 1, 1),
      tint,
      tintColor: parseColor(subject.tintColor, base.subject.tintColor).hex,
    },
  };
}

/** 主体在画布上的几何尺寸（未旋转前的包围盒） */
export function subjectMetrics(specInput, subject) {
  const spec = normalizeSpec(specInput);
  const sw = Math.max(1, Number(subject?.width) || 1024);
  const sh = Math.max(1, Number(subject?.height) || 1024);
  const target = FIT_TARGET[spec.subject.fit] || FIT_TARGET.contain;
  const baseScale =
    spec.subject.fit === 'cover' ? Math.max(target / sw, target / sh) : Math.min(target / sw, target / sh);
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

/** 一层落在对象后面的投影 / 外发光，返回滤镜基元与结果名 */
function outerLayer(prefix, { color, opacity, sigma, spread, dx, dy }) {
  let prims = '';
  let source = 'SourceAlpha';
  if (spread > 0) {
    const radius = Math.max(0.01, (spread / 100) * Math.max(sigma, 1));
    prims += `<feMorphology in="SourceAlpha" operator="dilate" radius="${radius.toFixed(2)}" result="${prefix}d"/>`;
    source = `${prefix}d`;
  }
  if (sigma > 0) {
    prims += `<feGaussianBlur in="${source}" stdDeviation="${sigma.toFixed(2)}" result="${prefix}b"/>`;
    source = `${prefix}b`;
  }
  if (dx || dy) {
    prims += `<feOffset in="${source}" dx="${dx.toFixed(2)}" dy="${dy.toFixed(2)}" result="${prefix}o"/>`;
    source = `${prefix}o`;
  }
  prims += `<feFlood flood-color="${color.hex}" flood-opacity="${(opacity * color.alpha).toFixed(3)}" result="${prefix}f"/>`;
  prims += `<feComposite in="${prefix}f" in2="${source}" operator="in" result="${prefix}s"/>`;
  return { prims, result: `${prefix}s` };
}

function filterDef(id, prims) {
  return (
    `<filter id="${id}" ${FILTER_REGION} color-interpolation-filters="sRGB">` +
    prims +
    `</filter>`
  );
}

/** 背景投影 + 外发光（落在背景形状后面） */
function buildBgFilter(id, shadow, glow) {
  let prims = '';
  const below = [];
  if (shadow?.enabled && (shadow.size > 0 || shadow.spread > 0 || shadow.distance > 0)) {
    const rad = (shadow.angle * Math.PI) / 180;
    const layer = outerLayer(`${id}-sh`, {
      color: parseColor(shadow.color),
      opacity: shadow.opacity,
      sigma: Math.max(0, shadow.size / 2),
      spread: shadow.spread,
      dx: Math.cos(rad) * shadow.distance,
      dy: Math.sin(rad) * shadow.distance,
    });
    prims += layer.prims;
    below.push(layer.result);
  }
  if (glow?.enabled && glow.blur > 0 && glow.opacity > 0) {
    const layer = outerLayer(`${id}-gl`, {
      color: parseColor(glow.color),
      opacity: glow.opacity,
      sigma: glow.blur / 2,
      spread: 0,
      dx: 0,
      dy: 0,
    });
    prims += layer.prims;
    below.push(layer.result);
  }
  if (!below.length) return null;
  const nodes = below.map((r) => `<feMergeNode in="${r}"/>`).join('') + '<feMergeNode in="SourceGraphic"/>';
  return { id, def: filterDef(id, prims + `<feMerge>${nodes}</feMerge>`) };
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
  prims += `<feFlood flood-color="${color.hex}" flood-opacity="${(glow.opacity * color.alpha).toFixed(3)}" result="flood"/>`;
  prims += `<feComposite in="flood" in2="band" operator="in" result="glow"/>`;
  return { id, def: filterDef(id, prims) };
}

/**
 * 主体滤镜：投影 / 外发光 / 轮廓 / 内发光一次性完成，
 * 轮廓支持内部、居中、外部三种位置。
 */
function buildSubjectFilter(id, fx) {
  const { shadow, glow, outline, innerGlow } = fx;
  const hasShadow = shadow.enabled && shadow.opacity > 0 && (shadow.size > 0 || shadow.spread > 0 || shadow.distance > 0);
  const hasGlow = glow.enabled && glow.opacity > 0 && glow.blur > 0;
  const hasOutline = outline.enabled && outline.width > 0 && outline.opacity > 0;
  const hasInner = innerGlow.enabled && innerGlow.opacity > 0 && (innerGlow.size > 0 || innerGlow.choke > 0);
  if (!hasShadow && !hasGlow && !hasOutline && !hasInner) return null;

  let prims = '';
  const below = [];
  const above = [];

  if (hasShadow) {
    const rad = (shadow.angle * Math.PI) / 180;
    const layer = outerLayer(`${id}-sh`, {
      color: parseColor(shadow.color),
      opacity: shadow.opacity,
      sigma: Math.max(0, shadow.size / 2),
      spread: shadow.spread,
      dx: Math.cos(rad) * shadow.distance,
      dy: Math.sin(rad) * shadow.distance,
    });
    prims += layer.prims;
    below.push(layer.result);
  }
  if (hasGlow) {
    const layer = outerLayer(`${id}-gl`, {
      color: parseColor(glow.color),
      opacity: glow.opacity,
      sigma: glow.blur / 2,
      spread: 0,
      dx: 0,
      dy: 0,
    });
    prims += layer.prims;
    below.push(layer.result);
  }
  if (hasOutline) {
    const w = outline.width;
    const color = parseColor(outline.color);
    const paint = (src, name, alpha) =>
      `<feFlood flood-color="${color.hex}" flood-opacity="${(alpha * color.alpha).toFixed(3)}" result="${name}f"/>` +
      `<feComposite in="${name}f" in2="${src}" operator="in" result="${name}s"/>`;
    if (outline.position === 'inner') {
      prims += `<feMorphology in="SourceAlpha" operator="erode" radius="${w.toFixed(2)}" result="${id}-ie"/>`;
      prims += `<feComposite in="SourceAlpha" in2="${id}-ie" operator="out" result="${id}-ib"/>`;
      prims += paint(`${id}-ib`, `${id}-ii`, outline.opacity);
      above.push(`${id}-iis`);
    } else if (outline.position === 'center') {
      const half = Math.max(0.01, w / 2);
      prims += `<feMorphology in="SourceAlpha" operator="dilate" radius="${half.toFixed(2)}" result="${id}-cd"/>`;
      prims += `<feMorphology in="SourceAlpha" operator="erode" radius="${half.toFixed(2)}" result="${id}-ce"/>`;
      prims += `<feComposite in="${id}-cd" in2="SourceAlpha" operator="out" result="${id}-co"/>`;
      prims += `<feComposite in="SourceAlpha" in2="${id}-ce" operator="out" result="${id}-ci"/>`;
      prims += `<feMerge result="${id}-cr"><feMergeNode in="${id}-co"/><feMergeNode in="${id}-ci"/></feMerge>`;
      prims += paint(`${id}-cr`, `${id}-cc`, outline.opacity);
      above.push(`${id}-ccs`);
    } else {
      prims += `<feMorphology in="SourceAlpha" operator="dilate" radius="${w.toFixed(2)}" result="${id}-oe"/>`;
      prims += paint(`${id}-oe`, `${id}-oo`, outline.opacity);
      below.push(`${id}-oos`);
    }
  }
  if (hasInner) {
    const sigma = Math.max(0, innerGlow.size / 2);
    const erode = Math.max(0, (innerGlow.choke * Math.max(innerGlow.size, 1)) / 2);
    const color = parseColor(innerGlow.color);
    let source = 'SourceAlpha';
    if (erode > 0) {
      prims += `<feMorphology in="SourceAlpha" operator="erode" radius="${erode.toFixed(2)}" result="${id}-ge"/>`;
      source = `${id}-ge`;
    }
    if (sigma > 0) {
      prims += `<feGaussianBlur in="${source}" stdDeviation="${sigma.toFixed(2)}" result="${id}-gb"/>`;
      source = `${id}-gb`;
    }
    prims += `<feComposite in="SourceAlpha" in2="${source}" operator="out" result="${id}-gband"/>`;
    prims += `<feFlood flood-color="${color.hex}" flood-opacity="${(innerGlow.opacity * color.alpha).toFixed(3)}" result="${id}-gf"/>`;
    prims += `<feComposite in="${id}-gf" in2="${id}-gband" operator="in" result="${id}-gs"/>`;
    above.push(`${id}-gs`);
  }

  const nodes =
    below.map((r) => `<feMergeNode in="${r}"/>`).join('') +
    '<feMergeNode in="SourceGraphic"/>' +
    above.map((r) => `<feMergeNode in="${r}"/>`).join('');
  return { id, def: filterDef(id, prims + `<feMerge>${nodes}</feMerge>`) };
}

/** 背景轮廓：内部裁切 / 居中 / 外部只露外侧一半 */
function bgOutlineMarkup(shapeD, outline) {
  if (!outline.enabled || outline.width <= 0 || outline.opacity <= 0) return null;
  const w = outline.width;
  const stroke =
    `<path d="${shapeD}" fill="none" stroke="${outline.color}" stroke-linejoin="round"` +
    ` stroke-width="${(outline.position === 'center' ? w : w * 2).toFixed(2)}"/>`;
  return `<g opacity="${outline.opacity.toFixed(3)}">${stroke}</g>`;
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
  const knockout = spec.subject.tint === 'knockout';
  const clipId = `${uid}-clip`;
  const gradId = `${uid}-bg`;
  const knockoutId = `${uid}-ko`;

  const bgFilter = buildBgFilter(`${uid}-bgfx`, spec.bg.shadow, spec.bg.glow);
  const bgInner = spec.bg.type !== 'none' && spec.bg.opacity > 0
    ? buildInnerGlowFilter(`${uid}-bginglow`, spec.bg.innerGlow)
    : null;
  const subjectFilter = knockout ? null : buildSubjectFilter(`${uid}-subjfx`, spec.subject);
  const subjectTransform = `translate(${m.cx.toFixed(2)} ${m.cy.toFixed(2)}) rotate(${m.rotation.toFixed(2)})`;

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
  if (bgInner) defs.push(bgInner.def);
  if (subjectFilter) defs.push(subjectFilter.def);
  if (knockout && imageHref) {
    // 镂空：用主体 alpha 在背景上挖洞，resvg 不支持 image 作遮罩，改用 feImage 引用
    defs.push(
      `<image id="${uid}-ko-src" x="${(-m.width / 2).toFixed(2)}" y="${(-m.height / 2).toFixed(2)}"` +
        ` width="${m.width.toFixed(2)}" height="${m.height.toFixed(2)}" preserveAspectRatio="none"` +
        ` transform="${subjectTransform}" href="${imageHref}" xlink:href="${imageHref}"/>`,
    );
    defs.push(
      `<filter id="${knockoutId}" x="0" y="0" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
        `<feImage href="#${uid}-ko-src" result="ko"/>` +
        `<feComposite in="SourceGraphic" in2="ko" operator="out"/>` +
        `</filter>`,
    );
  }

  const outline = spec.bg.outline;
  const painted = spec.bg.type !== 'none' && spec.bg.opacity > 0;
  const outlineMarkup = bgOutlineMarkup(shape.d, outline);
  // 镂空模式没有主体图层，边缘效果保持在背景内，避免盖住挖出的洞
  const edgeOnTop = spec.bg.effectsOnTop && !knockout;

  const bgLayer = [];
  const edgeLayer = edgeOnTop ? [] : bgLayer;
  if (painted) {
    const fill = spec.bg.type === 'gradient' ? `url(#${gradId})` : spec.bg.color;
    bgLayer.push(`<g opacity="${spec.bg.opacity.toFixed(3)}"><path d="${shape.d}" fill="${fill}"/></g>`);
  }
  if (outlineMarkup && outline.position === 'inner') {
    edgeLayer.push(`<g clip-path="url(#${clipId})">${outlineMarkup}</g>`);
  } else if (outlineMarkup && outline.position === 'outer') {
    edgeLayer.unshift(outlineMarkup);
  } else if (outlineMarkup) {
    edgeLayer.push(outlineMarkup);
  }

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}" viewBox="0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}">`,
  );
  parts.push(`<defs>${defs.join('')}</defs>`);

  if (bgLayer.length || bgInner) {
    const core = bgFilter ? `<g filter="url(#${bgFilter.id})">${bgLayer.join('')}</g>` : bgLayer.join('');
    const glowMarkup = bgInner
      ? `<g><path d="${shape.d}" fill="#000000" filter="url(#${bgInner.id})"/></g>`
      : '';
    if (glowMarkup && edgeOnTop) edgeLayer.push(glowMarkup);
    const combined = core + (glowMarkup && !edgeOnTop ? glowMarkup : '');
    parts.push(knockout && imageHref ? `<g filter="url(#${knockoutId})">${combined}</g>` : combined);
  }

  // 主体：镂空模式下不绘制，只在背景上挖洞
  if (imageHref && !knockout) {
    const clipAttr = spec.subject.fit === 'cover' ? ` clip-path="url(#${clipId})"` : '';
    const filterAttr = subjectFilter ? ` filter="url(#${subjectFilter.id})"` : '';
    parts.push(
      `<g${clipAttr}>` +
        `<g opacity="${spec.subject.opacity.toFixed(3)}"${filterAttr}>` +
        `<g id="${uid}-subject" transform="${subjectTransform}">` +
        `<image id="${uid}-subject-image" x="${(-m.width / 2).toFixed(2)}" y="${(-m.height / 2).toFixed(2)}" width="${m.width.toFixed(2)}" height="${m.height.toFixed(2)}" preserveAspectRatio="none" href="${imageHref}" xlink:href="${imageHref}"/>` +
        `</g></g></g>`,
    );
  }

  // 边缘效果置顶：在主体之后绘制背景轮廓与内发光
  if (edgeOnTop && edgeLayer.length) parts.push(edgeLayer.join(''));

  parts.push('</svg>');
  return parts.join('');
}

export function categoryForShape(shape) {
  return CATEGORY_BY_SHAPE[shape] || 'border-radius';
}
