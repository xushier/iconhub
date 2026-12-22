import type { PointerEvent as ReactPointerEvent } from 'react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  buildCompositionSvg,
  clamp,
  normalizeSpec,
  subjectCorners,
  subjectMetrics,
} from '@shared/compose.js';
import { SHAPES } from '@shared/shapes.js';
import type { Asset, AppConfig, Category, EffectSpec, OutboxItem, ShapeKey, Spec } from '../types';
import { api } from '../api';
import {
  Button,
  ColorField,
  Icon,
  IconButton,
  NumberField,
  Section,
  Segmented,
  SliderField,
  Switch,
  toast,
} from '../ui';
import { categoryOf, formatBytes, PRESETS, specForAsset, subjectHref } from '../design';

type EditState = { spec: Spec; name: string };

type NameCheck = {
  name: string;
  available: boolean;
  suggested: string;
  usage: Record<string, string[]>;
  categoryTaken: boolean;
  assetsWithName: Array<{ id: string; name: string }>;
  outboxWithName: Array<{ id: string; category: Category }>;
};

type DragState =
  | { mode: 'move'; pointerId: number; offsetX: number; offsetY: number }
  | { mode: 'scale'; pointerId: number; cx: number; cy: number; startDist: number; startScale: number }
  | { mode: 'rotate'; pointerId: number; cx: number; cy: number; startAngle: number; startRotation: number };

const CATEGORY_TEXT: Record<Category, string> = {
  'border-radius': '圆角矩形',
  circle: '圆形',
  svg: '矢量',
};

/** PS 式投影参数：颜色 / 不透明度 / 距离 / 角度 / 扩展 / 大小 */
function ShadowFields({
  value,
  onChange,
}: {
  value: Spec['bg']['shadow'];
  onChange: (patch: Partial<Spec['bg']['shadow']>) => void;
}) {
  return (
    <>
      <ColorField label="阴影颜色" value={value.color} onChange={(color) => onChange({ color })} />
      <SliderField
        label="不透明度"
        value={value.opacity}
        min={0}
        max={1}
        step={0.01}
        onChange={(opacity) => onChange({ opacity })}
      />
      <div className="field-pair">
        <NumberField
          label="距离"
          value={Math.round(value.distance)}
          min={0}
          max={160}
          suffix="px"
          onChange={(distance) => onChange({ distance })}
        />
        <NumberField
          label="角度"
          value={Math.round(value.angle)}
          min={0}
          max={360}
          suffix="°"
          onChange={(angle) => onChange({ angle })}
        />
      </div>
      <SliderField
        label="扩展"
        value={value.spread}
        min={0}
        max={100}
        suffix="%"
        onChange={(spread) => onChange({ spread })}
      />
      <SliderField
        label="大小"
        value={value.size}
        min={0}
        max={120}
        suffix="px"
        onChange={(size) => onChange({ size })}
      />
    </>
  );
}

type FxPatch = {
  outline?: Partial<EffectSpec['outline']>;
  innerGlow?: Partial<EffectSpec['innerGlow']>;
  glow?: Partial<EffectSpec['glow']>;
  shadow?: Partial<EffectSpec['shadow']>;
};

/** 发光：内部与外部共用一组参数，切换位置时把当前数值带过去 */
function GlowFields({
  value,
  onChange,
}: {
  value: EffectSpec;
  onChange: (patch: FxPatch) => void;
}) {
  const inner = value.innerGlow;
  const outer = value.glow;
  const [pos, setPos] = useState<'inner' | 'outer'>(inner.enabled ? 'inner' : 'outer');
  const enabled = inner.enabled || outer.enabled;

  useEffect(() => {
    if (value.innerGlow.enabled) setPos('inner');
    else if (value.glow.enabled) setPos('outer');
  }, [value.innerGlow.enabled, value.glow.enabled]);

  function setEnabled(next: boolean) {
    onChange({
      innerGlow: { enabled: next && pos === 'inner' },
      glow: { enabled: next && pos === 'outer' },
    });
  }

  function setPosition(position: 'inner' | 'outer') {
    if (position === pos) return;
    if (position === 'inner') {
      onChange({
        innerGlow: { color: outer.color, opacity: outer.opacity, size: outer.blur, enabled },
        glow: { enabled: false },
      });
    } else {
      onChange({
        glow: { color: inner.color, opacity: inner.opacity, blur: inner.size, enabled },
        innerGlow: { enabled: false },
      });
    }
    setPos(position);
  }

  return (
    <Section
      title="发光"
      icon="sparkles"
      defaultOpen={false}
      actions={<Switch checked={enabled} onChange={setEnabled} />}
    >
      <Segmented
        full
        value={pos}
        onChange={setPosition}
        options={[
          { value: 'inner' as const, label: '内部' },
          { value: 'outer' as const, label: '外部' },
        ]}
      />
      <ColorField
        label="发光颜色"
        value={pos === 'inner' ? inner.color : outer.color}
        onChange={(color) =>
          onChange(pos === 'inner' ? { innerGlow: { color } } : { glow: { color } })
        }
      />
      <SliderField
        label="大小"
        value={pos === 'inner' ? inner.size : outer.blur}
        min={0}
        max={160}
        suffix="px"
        onChange={(size) =>
          onChange(pos === 'inner' ? { innerGlow: { size } } : { glow: { blur: size } })
        }
      />
      <SliderField
        label="不透明度"
        value={pos === 'inner' ? inner.opacity : outer.opacity}
        min={0}
        max={1}
        step={0.01}
        onChange={(opacity) =>
          onChange(pos === 'inner' ? { innerGlow: { opacity } } : { glow: { opacity } })
        }
      />
      {pos === 'inner' ? (
        <p className="field-hint">内部发光从边缘向内渐隐；外部发光沿轮廓向外扩散。</p>
      ) : null}
    </Section>
  );
}

/** 背景与主体共用的效果参数：轮廓、发光（内/外）、投影 */
function EffectFields({
  value,
  onChange,
}: {
  value: EffectSpec;
  onChange: (patch: FxPatch) => void;
}) {
  return (
    <>
      <Section
        title="轮廓"
        icon="image"
        defaultOpen={false}
        actions={
          <Switch
            checked={value.outline.enabled}
            onChange={(enabled) => onChange({ outline: { enabled } })}
          />
        }
      >
        <Segmented
          full
          value={value.outline.position}
          onChange={(position) => onChange({ outline: { position } })}
          options={[
            { value: 'inner' as const, label: '内部' },
            { value: 'center' as const, label: '居中' },
            { value: 'outer' as const, label: '外部' },
          ]}
        />
        <ColorField
          label="描边颜色"
          value={value.outline.color}
          onChange={(color) => onChange({ outline: { color } })}
        />
        <div className="field-pair">
          <NumberField
            label="粗细"
            value={Math.round(value.outline.width)}
            min={0}
            max={64}
            suffix="px"
            onChange={(width) => onChange({ outline: { width } })}
          />
          <NumberField
            label="不透明度"
            value={Math.round(value.outline.opacity * 100)}
            min={0}
            max={100}
            suffix="%"
            onChange={(opacity) => onChange({ outline: { opacity: opacity / 100 } })}
          />
        </div>
      </Section>

      <GlowFields value={value} onChange={onChange} />

      <Section
        title="投影"
        icon="layers"
        defaultOpen={false}
        actions={
          <Switch
            checked={value.shadow.enabled}
            onChange={(enabled) => onChange({ shadow: { enabled } })}
          />
        }
      >
        <ShadowFields value={value.shadow} onChange={(patch) => onChange({ shadow: patch })} />
      </Section>
    </>
  );
}

function initialState(asset: Asset, item: OutboxItem | null): EditState {
  const spec = item ? normalizeSpec(item.spec) : specForAsset(asset, 'rounded');
  return { spec, name: item?.name || asset.draft?.name || asset.name };
}

function equals(a: EditState, b: EditState) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function Editor({
  asset,
  assets,
  outbox,
  config,
  initialItem,
  onBack,
  onSelectAsset,
  onSaved,
  onOpenOutbox,
  onUpdateAsset,
}: {
  asset: Asset;
  assets: Asset[];
  outbox: OutboxItem[];
  config: AppConfig;
  initialItem: OutboxItem | null;
  onBack: () => void;
  onSelectAsset: (id: string) => void;
  onSaved: () => void;
  onOpenOutbox: () => void;
  onUpdateAsset: (asset: Asset) => void;
}) {
  const [current, setCurrent] = useState<EditState>(() => initialState(asset, initialItem));
  /** 输出目标：形状图标（圆角矩形/圆形）或矢量目录 */
  const [target, setTarget] = useState<'shape' | 'svg'>(() => {
    const saved = initialItem ? initialItem.category : asset.draft?.category;
    return saved === 'svg' && asset.kind === 'svg' ? 'svg' : 'shape';
  });
  /** 矢量输出方式：原样发布素材源文件，或按当前编辑渲染合成 SVG */
  const [svgMode, setSvgMode] = useState<'original' | 'composed'>(
    initialItem?.svgSource === 'composed' ? 'composed' : 'original',
  );
  const targetRef = useRef(target);
  const svgModeRef = useRef(svgMode);
  const currentRef = useRef(current);
  const committedRef = useRef(current);
  const undoRef = useRef<EditState[]>([]);
  const redoRef = useRef<EditState[]>([]);
  const timerRef = useRef<number | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const draftSnapshot = useRef(JSON.stringify(current));
  const latest = useRef(current);
  const [, bump] = useReducer((x: number) => x + 1, 0);

  const [draftStatus, setDraftStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState<'' | 'png' | 'svg'>('');
  const [nameCheck, setNameCheck] = useState<NameCheck | null>(null);
  const [previewBg, setPreviewBg] = useState<'dark' | 'light' | 'checker'>('checker');
  const [showGuides, setShowGuides] = useState(true);
  const [canvasSize, setCanvasSize] = useState(520);
  const [dragMode, setDragMode] = useState<'move' | 'scale' | 'rotate' | null>(null);
  const [guides, setGuides] = useState({ x: false, y: false });
  const [dragSubject, setDragSubject] = useState<Spec['subject'] | null>(null);
  const [tab, setTab] = useState<'preset' | 'bg' | 'subject'>('preset');

  const dragRef = useRef<DragState | null>(null);
  const dragSubjectRef = useRef<Spec['subject'] | null>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);

  const subject = useMemo(
    () => ({ width: Math.max(1, asset.subjectWidth || 1024), height: Math.max(1, asset.subjectHeight || 1024) }),
    [asset.subjectWidth, asset.subjectHeight],
  );
  const shapeCategory = categoryOf(current.spec);
  const category: Category = target === 'svg' ? 'svg' : shapeCategory;
  const outputFormat = config.output?.format || 'png';
  const outputFormats: Array<'png' | 'svg'> =
    category === 'svg' || outputFormat === 'svg'
      ? ['svg']
      : outputFormat === 'both'
        ? ['png', 'svg']
        : ['png'];
  const outputFormatLabel =
    outputFormat === 'both' ? 'PNG + SVG' : outputFormat === 'svg' ? '仅 SVG' : '仅 PNG';
  const publishTargets = outputFormats.map(
    (format) => `${format === 'svg' ? 'svg' : category}/${current.name || '未命名'}.${format}`,
  );
  const canUndo = undoRef.current.length > 0;
  const canRedo = redoRef.current.length > 0;

  useEffect(() => {
    latest.current = current;
  }, [current]);

  useEffect(() => {
    targetRef.current = target;
  }, [target]);

  useEffect(() => {
    svgModeRef.current = svgMode;
  }, [svgMode]);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      setCanvasSize(Math.max(260, Math.floor(Math.min(rect.width - 52, rect.height - 24, 760))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const commitNow = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const cur = currentRef.current;
    if (!equals(cur, committedRef.current)) {
      undoRef.current = [...undoRef.current.slice(-79), committedRef.current];
      redoRef.current = [];
      committedRef.current = cur;
      bump();
    }
  }, []);

  const apply = useCallback((updater: (prev: EditState) => EditState) => {
    const next = updater(currentRef.current);
    currentRef.current = next;
    latest.current = next;
    setCurrent(next);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const cur = currentRef.current;
      if (!equals(cur, committedRef.current)) {
        undoRef.current = [...undoRef.current.slice(-79), committedRef.current];
        redoRef.current = [];
        committedRef.current = cur;
        bump();
      }
    }, 500);
  }, []);

  const undo = useCallback(() => {
    commitNow();
    const prev = undoRef.current[undoRef.current.length - 1];
    if (!prev) return;
    undoRef.current = undoRef.current.slice(0, -1);
    redoRef.current = [...redoRef.current, committedRef.current];
    currentRef.current = prev;
    latest.current = prev;
    committedRef.current = prev;
    setCurrent(prev);
    bump();
  }, [commitNow]);

  const redo = useCallback(() => {
    const next = redoRef.current[redoRef.current.length - 1];
    if (!next) return;
    redoRef.current = redoRef.current.slice(0, -1);
    undoRef.current = [...undoRef.current, committedRef.current];
    currentRef.current = next;
    latest.current = next;
    committedRef.current = next;
    setCurrent(next);
    bump();
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        apply((prev) => ({
          ...prev,
          spec: {
            ...prev.spec,
            subject: {
              ...prev.spec.subject,
              x: clamp(prev.spec.subject.x + dx, 0, 1024),
              y: clamp(prev.spec.subject.y + dy, 0, 1024),
            },
          },
        }));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [apply, undo, redo]);

  const flushDraft = useCallback(async () => {
    const snapshot = latest.current;
    try {
      const updated = await api.patchAsset(asset.id, {
        draft: {
          spec: snapshot.spec,
          name: snapshot.name,
          category: targetRef.current === 'svg' ? 'svg' : categoryOf(snapshot.spec),
        },
      });
      draftSnapshot.current = JSON.stringify(snapshot);
      onUpdateAsset(updated);
      setDraftStatus('saved');
    } catch {
      setDraftStatus('error');
    }
  }, [asset.id, onUpdateAsset]);

  useEffect(() => {
    const payload = JSON.stringify(current);
    if (payload === draftSnapshot.current) return;
    setDraftStatus('saving');
    if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      void flushDraft();
    }, 900);
    return () => {
      if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
    };
  }, [current, flushDraft]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
      const snapshot = latest.current;
      api
        .patchAsset(asset.id, {
          draft: {
            spec: snapshot.spec,
            name: snapshot.name,
            category: targetRef.current === 'svg' ? 'svg' : categoryOf(snapshot.spec),
          },
        })
        .catch(() => undefined);
    };
  }, [asset.id]);

  // 命名检查
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.checkName(current.name, category);
        if (alive) setNameCheck(result);
      } catch {
        /* ignore */
      }
    }, 420);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [current.name, category]);

  const previewSvg = useMemo(
    () =>
      buildCompositionSvg({
        spec: current.spec,
        subject,
        imageHref: subjectHref(asset, current.spec),
        uid: `editor-${asset.id}`,
      }),
    [current.spec, subject, asset],
  );

  // 拖拽过程中只更新这层“临时主体”，避免整张 SVG 反复重建导致闪烁
  const viewSpec = dragSubject ? { ...current.spec, subject: dragSubject } : current.spec;
  const metrics = subjectMetrics(viewSpec, subject);
  const corners = subjectCorners(viewSpec, subject);
  const rotatePoint = useMemo(() => {
    const rad = (viewSpec.subject.rotation * Math.PI) / 180;
    const offset = metrics.height / 2 + 54;
    return { x: metrics.cx + Math.sin(rad) * offset, y: metrics.cy - Math.cos(rad) * offset };
  }, [viewSpec.subject.rotation, metrics]);

  /** 拖拽期间直接改 SVG 里主体分组的属性，避免重新创建 <image> 造成闪烁 */
  function paintSubjectFrame(next: Spec['subject']) {
    const el = artRef.current;
    if (!el) return;
    const m = subjectMetrics({ ...currentRef.current.spec, subject: next }, subject);
    const group = el.querySelector(`[id="editor-${asset.id}-subject"]`) as SVGGElement | null;
    if (!group) return;
    const transform = `translate(${m.cx.toFixed(2)} ${m.cy.toFixed(2)}) rotate(${m.rotation.toFixed(2)})`;
    group.setAttribute('transform', transform);
    const image = group.querySelector('image');
    if (image) {
      image.setAttribute('x', (-m.width / 2).toFixed(2));
      image.setAttribute('y', (-m.height / 2).toFixed(2));
      image.setAttribute('width', m.width.toFixed(2));
      image.setAttribute('height', m.height.toFixed(2));
    }
    // 镂空用的剪影与主体同步位移，拖拽时洞口不会滞后
    const knockoutSource = el.querySelector(`[id="editor-${asset.id}-ko-src"]`) as SVGImageElement | null;
    if (knockoutSource) {
      knockoutSource.setAttribute('x', (-m.width / 2).toFixed(2));
      knockoutSource.setAttribute('y', (-m.height / 2).toFixed(2));
      knockoutSource.setAttribute('width', m.width.toFixed(2));
      knockoutSource.setAttribute('height', m.height.toFixed(2));
      knockoutSource.setAttribute('transform', transform);
    }
  }

  function patchSpec(next: Partial<Spec>) {
    apply((prev) => ({ ...prev, spec: normalizeSpec({ ...prev.spec, ...next }) }));
  }
  function patchBg(patch: Partial<Spec['bg']>) {
    apply((prev) => ({ ...prev, spec: normalizeSpec({ ...prev.spec, bg: { ...prev.spec.bg, ...patch } }) }));
  }
  function patchBgFx(patch: FxPatch) {
    apply((prev) => {
      const bg = { ...prev.spec.bg };
      if (patch.outline) bg.outline = { ...bg.outline, ...patch.outline };
      if (patch.innerGlow) bg.innerGlow = { ...bg.innerGlow, ...patch.innerGlow };
      if (patch.glow) bg.glow = { ...bg.glow, ...patch.glow };
      if (patch.shadow) bg.shadow = { ...bg.shadow, ...patch.shadow };
      return { ...prev, spec: normalizeSpec({ ...prev.spec, bg }) };
    });
  }
  function patchSubject(patch: Partial<Spec['subject']>) {
    apply((prev) => ({
      ...prev,
      spec: normalizeSpec({ ...prev.spec, subject: { ...prev.spec.subject, ...patch } }),
    }));
  }
  function patchSubjectFx(patch: FxPatch) {
    apply((prev) => {
      const subject = { ...prev.spec.subject };
      if (patch.outline) subject.outline = { ...subject.outline, ...patch.outline };
      if (patch.innerGlow) subject.innerGlow = { ...subject.innerGlow, ...patch.innerGlow };
      if (patch.glow) subject.glow = { ...subject.glow, ...patch.glow };
      if (patch.shadow) subject.shadow = { ...subject.shadow, ...patch.shadow };
      return { ...prev, spec: normalizeSpec({ ...prev.spec, subject }) };
    });
  }

  function toCanvas(event: ReactPointerEvent) {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * 1024,
      y: ((event.clientY - rect.top) / rect.height) * 1024,
    };
  }

  function insideSubject(point: { x: number; y: number }) {
    const rad = (-currentRef.current.spec.subject.rotation * Math.PI) / 180;
    const dx = point.x - metrics.cx;
    const dy = point.y - metrics.cy;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    return Math.abs(lx) <= metrics.width / 2 && Math.abs(ly) <= metrics.height / 2;
  }

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    const point = toCanvas(event);
    const spec = currentRef.current.spec;
    const svg = overlayRef.current;
    const near = (target: { x: number; y: number }) => Math.hypot(target.x - point.x, target.y - point.y) <= 26;

    if (corners.some((corner) => near(corner))) {
      const startDist = Math.max(1, Math.hypot(point.x - metrics.cx, point.y - metrics.cy));
      dragRef.current = {
        mode: 'scale',
        pointerId: event.pointerId,
        cx: metrics.cx,
        cy: metrics.cy,
        startDist,
        startScale: spec.subject.scale,
      };
      setDragMode('scale');
    } else if (near(rotatePoint)) {
      dragRef.current = {
        mode: 'rotate',
        pointerId: event.pointerId,
        cx: metrics.cx,
        cy: metrics.cy,
        startAngle: Math.atan2(point.y - metrics.cy, point.x - metrics.cx),
        startRotation: spec.subject.rotation,
      };
      setDragMode('rotate');
    } else if (insideSubject(point)) {
      dragRef.current = {
        mode: 'move',
        pointerId: event.pointerId,
        offsetX: point.x - metrics.cx,
        offsetY: point.y - metrics.cy,
      };
      setDragMode('move');
    } else {
      return;
    }
    svg?.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const point = toCanvas(event);
    const subjectSpec = currentRef.current.spec.subject;
    let next: Spec['subject'] | null = null;
    if (drag.mode === 'move') {
      let x = clamp(point.x - drag.offsetX, 0, 1024);
      let y = clamp(point.y - drag.offsetY, 0, 1024);
      const snapX = Math.abs(x - 512) < 10;
      const snapY = Math.abs(y - 512) < 10;
      if (snapX) x = 512;
      if (snapY) y = 512;
      setGuides({ x: snapX, y: snapY });
      next = { ...subjectSpec, x, y };
    } else if (drag.mode === 'scale') {
      const dist = Math.hypot(point.x - drag.cx, point.y - drag.cy);
      const scale = clamp((drag.startScale * dist) / drag.startDist, 0.05, 4);
      next = { ...subjectSpec, scale: Math.round(scale * 1000) / 1000 };
    } else {
      const angle = (Math.atan2(point.y - drag.cy, point.x - drag.cx) * 180) / Math.PI + 90;
      let rotation = ((angle % 360) + 360) % 360;
      if (rotation > 180) rotation -= 360;
      for (const target of [-180, -135, -90, -45, 0, 45, 90, 135, 180]) {
        if (Math.abs(rotation - target) < 5) {
          rotation = target;
          break;
        }
      }
      next = { ...subjectSpec, rotation };
    }
    if (!next) return;
    dragSubjectRef.current = next;
    currentRef.current = {
      ...currentRef.current,
      spec: { ...currentRef.current.spec, subject: next },
    };
    setDragSubject(next);
    paintSubjectFrame(next);
    event.preventDefault();
  }

  function endDrag(event: ReactPointerEvent<SVGSVGElement>) {
    if (!dragRef.current) return;
    const pending = dragSubjectRef.current;
    dragRef.current = null;
    dragSubjectRef.current = null;
    setDragMode(null);
    setGuides({ x: false, y: false });
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (pending) {
      apply((prev) => ({ ...prev, spec: normalizeSpec({ ...prev.spec, subject: pending }) }));
      commitNow();
      setDragSubject(null);
    }
  }

  async function saveToOutbox() {
    const source = currentRef.current;
    const name = source.name.trim();
    if (!name) {
      toast('请先填写图标名称', 'error');
      return;
    }
    const targetCategory: Category = targetRef.current === 'svg' ? 'svg' : categoryOf(source.spec);
    if (targetCategory === 'svg' && asset.kind !== 'svg') {
      toast('只有 SVG 素材可以收录为矢量图标', 'error');
      return;
    }
    setSaving(true);
    try {
      if (initialItem && initialItem.status !== 'published') {
        await api.deleteOutbox(initialItem.id).catch(() => undefined);
      }
      const conflict = outbox.find(
        (item) =>
          item.status === 'staged' &&
          item.assetId === asset.id &&
          item.name === name &&
          item.category === targetCategory,
      );
      if (conflict) await api.deleteOutbox(conflict.id).catch(() => undefined);

      const item = await api.createOutbox({
        assetId: asset.id,
        spec: source.spec,
        name,
        category: targetCategory,
        svgSource: targetCategory === 'svg' ? svgModeRef.current : undefined,
      });
      const formats = item.formats?.length ? item.formats : [item.category === 'svg' ? 'svg' : 'png'];
      const where = formats
        .map((format) => `${format === 'svg' ? 'svg' : item.category}/${item.name}.${format}`)
        .join(' + ');
      const sourceLabel =
        item.category === 'svg' ? (item.svgSource === 'original' ? ' · 原始 SVG' : ' · 合成 SVG') : '';
      toast(`已加入待发布 · ${where}${sourceLabel}`, 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function download(format: 'png' | 'svg') {
    const source = latest.current;
    setDownloading(format);
    try {
      const blob = await api.render(format, { assetId: asset.id, spec: source.spec, size: 1024 });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(source.name.trim() || 'icon')}-1024.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`已下载 ${format.toUpperCase()} · 1024×1024`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setDownloading('');
    }
  }

  /** 无损下载：SVG 素材导出矢量 SVG，位图导出 1024 PNG */
  function downloadLossless() {
    void download(asset.kind === 'svg' ? 'svg' : 'png');
  }

  const otherAssetsWithName = (nameCheck?.assetsWithName || []).filter((item) => item.id !== asset.id);
  const queueConflict = outbox.find(
    (item) =>
      item.status === 'staged' && item.name === current.name && item.category === category && item.assetId !== asset.id,
  );
  const existingInRepo = nameCheck?.usage?.[category] || [];
  const nameTone = queueConflict ? 'error' : otherAssetsWithName.length || existingInRepo.length ? 'warn' : 'ok';
  const nameMessage = queueConflict
    ? `队列中已有同名${CATEGORY_TEXT[category]}，请换一个名称`
    : otherAssetsWithName.length
      ? `素材库中已有同名素材「${otherAssetsWithName[0].name}」`
      : existingInRepo.length
        ? `项目中已有同名文件，发布会覆盖`
        : '名称可用';
  const suggestedName =
    nameCheck?.suggested && nameCheck.suggested !== current.name && nameTone !== 'ok' ? nameCheck.suggested : '';

  return (
    <div className="editor">
      <header className="editor-head">
        <IconButton
          icon="back"
          label="返回素材库"
          onClick={() => {
            void flushDraft().then(onBack);
          }}
        />
        <div className="editor-title">
          <b title={current.name || asset.name}>{current.name || asset.name}</b>
          <span>
            {asset.ext.toUpperCase()} · {asset.width}×{asset.height} · {formatBytes(asset.size)}
          </span>
        </div>
        <div className="editor-head-shapes">
          <Segmented
            value={target === 'svg' ? 'svg' : current.spec.shape}
            onChange={(value) => {
              if (value === 'svg') {
                if (asset.kind !== 'svg') {
                  toast('只有 SVG 素材可以输出为矢量图标', 'error');
                  return;
                }
                setTarget('svg');
                return;
              }
              setTarget('shape');
              patchSpec({ shape: value });
            }}
            options={[
              { value: 'rounded' as ShapeKey, label: '圆角矩形' },
              { value: 'circle' as ShapeKey, label: '圆形' },
              { value: 'svg' as const, label: '矢量' },
            ]}
          />
        </div>
        <div className="editor-head-right">
          <span className={`draft-chip is-${draftStatus}`}>
            <span className="dot" />
            {draftStatus === 'saving'
              ? '草稿保存中'
              : draftStatus === 'saved'
                ? '草稿已保存'
                : draftStatus === 'error'
                  ? '草稿保存失败'
                  : '未修改'}
          </span>
          <IconButton icon="undo" label="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={undo} />
          <IconButton icon="redo" label="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo} />
          <Button icon="download" loading={downloading === 'png'} onClick={() => void download('png')}>
            下载 PNG
          </Button>
          {asset.kind === 'svg' ? (
            <Button icon="download" loading={downloading === 'svg'} onClick={() => void download('svg')}>
              下载 SVG
            </Button>
          ) : null}
          <Button icon="layers" onClick={onOpenOutbox}>
            待发布
          </Button>
          <Button variant="primary" icon="save" loading={saving} onClick={() => void saveToOutbox()}>
            加入待发布
          </Button>
        </div>
      </header>

      <div className="editor-body">
        <div className="stage">
          <div className="stage-toolbar">
            <div className="stage-hint">
              <Icon name="info" size={14} />
              <b className="stage-output">输出区 1024 × 1024 px</b>
              <span className="stage-tip">拖拽移动 · 四角缩放 · 顶部圆点旋转 · 方向键微调</span>
            </div>
            <div className="stage-tools">
              <Segmented
                value={previewBg}
                onChange={setPreviewBg}
                options={[
                  { value: 'dark' as const, label: '深色' },
                  { value: 'light' as const, label: '浅色' },
                  { value: 'checker' as const, label: '透明' },
                ]}
              />
              <IconButton
                icon="grid"
                label={showGuides ? '隐藏 1024 参考线' : '显示 1024 参考线'}
                active={showGuides}
                onClick={() => setShowGuides((value) => !value)}
              />
              <IconButton
                icon="refresh"
                label="重置主体位置"
                onClick={() => patchSubject({ x: 512, y: 512, scale: 1, rotation: 0 })}
              />
            </div>
          </div>

          <div className="canvas-area" ref={areaRef}>
            <div
              className={`canvas-square preview-${previewBg}`}
              style={{ width: canvasSize, height: canvasSize }}
            >
              <div className="canvas-art" ref={artRef} dangerouslySetInnerHTML={{ __html: previewSvg }} />
              <svg
                ref={overlayRef}
                className={`canvas-overlay is-${dragMode || 'idle'}`}
                viewBox="0 0 1024 1024"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <rect x="0" y="0" width="1024" height="1024" fill="transparent" />
                {showGuides ? (
                  <g className="canvas-frame">
                    <path className="shape-guide" d={SHAPES[current.spec.shape].d} />
                    <path className="corner-mark" d="M6 92V6h86" />
                    <path className="corner-mark" d="M932 6h86v86" />
                    <path className="corner-mark" d="M1018 932v86h-86" />
                    <path className="corner-mark" d="M92 1018H6v-86" />
                    <line className="center-mark" x1="512" y1="484" x2="512" y2="540" />
                    <line className="center-mark" x1="484" y1="512" x2="540" y2="512" />
                  </g>
                ) : null}
                {guides.x ? <line className="guide" x1="512" y1="0" x2="512" y2="1024" /> : null}
                {guides.y ? <line className="guide" x1="0" y1="512" x2="1024" y2="512" /> : null}
                <g className="selection">
                  <polygon points={corners.map((corner) => `${corner.x},${corner.y}`).join(' ')} />
                  <line x1={(corners[0].x + corners[1].x) / 2} y1={(corners[0].y + corners[1].y) / 2} x2={rotatePoint.x} y2={rotatePoint.y} />
                  <circle className="handle rotate" cx={rotatePoint.x} cy={rotatePoint.y} r="13" />
                  {corners.map((corner, index) => (
                    <rect
                      key={index}
                      className={`handle corner corner-${index}`}
                      x={corner.x - 11}
                      y={corner.y - 11}
                      width="22"
                      height="22"
                      rx="5"
                    />
                  ))}
                </g>
              </svg>
              <span className="canvas-size-badge">输出区 1024 × 1024 px</span>
            </div>
          </div>

          <div className="filmstrip">
            {assets.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`film-item ${item.id === asset.id ? 'is-active' : ''}`}
                title={item.name}
                onClick={() => {
                  if (item.id === asset.id) return;
                  void flushDraft().then(() => onSelectAsset(item.id));
                }}
              >
                <img src={item.previewUrl} alt={item.name} loading="lazy" draggable={false} />
                <span>{item.name}</span>
              </button>
            ))}
          </div>
        </div>

        <aside className="inspector">
          <div className="inspector-scroll">
            <div className="inspector-top">
              <label className="stack-field">
                <span>图标名称</span>
                <div className={`name-input is-${nameTone}`}>
                  <input
                    value={current.name}
                    onChange={(e) =>
                      apply((prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                    spellCheck={false}
                    placeholder="例如：visual-studio-code"
                  />
                  <span className="name-state-dot" />
                </div>
              </label>
              <div className="name-status">
                <span className={`status-line is-${nameTone}`}>
                  <Icon name={nameTone === 'ok' ? 'check' : 'warning'} size={12} />
                  {nameMessage}
                </span>
                {suggestedName ? (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => apply((prev) => ({ ...prev, name: suggestedName }))}
                  >
                    用 {suggestedName}
                  </button>
                ) : null}
              </div>
              <div className="publish-target">
                <Icon name="folder" size={13} />
                <span>发布到</span>
                <code>{publishTargets.join('  +  ')}</code>
              </div>
              {outputFormats.length > 1 ? (
                <p className="field-hint">设置里选择了「{outputFormatLabel}」，加入待发布时会同时生成两种文件。</p>
              ) : null}
              {target === 'svg' ? (
                <>
                  <Segmented
                    full
                    value={svgMode}
                    onChange={setSvgMode}
                    options={[
                      { value: 'original' as const, label: '原样 SVG' },
                      { value: 'composed' as const, label: '渲染 SVG' },
                    ]}
                  />
                  <p className="field-hint">
                    {svgMode === 'original'
                      ? '直接发布素材库中的源文件，编辑器里的背景与主体设置不参与输出。'
                      : '按当前编辑效果渲染为 SVG 后发布，可保留背景、描边与主体调整。'}
                  </p>
                </>
              ) : null}
            </div>

            <div className="inspector-tabs">
              <Segmented
                full
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'preset' as const, label: '预设' },
                  { value: 'bg' as const, label: '背景' },
                  { value: 'subject' as const, label: '主体' },
                ]}
              />
            </div>

            {tab === 'preset' ? (
            <Section title="快速预设" icon="sparkles">
              <div className="preset-grid">
                {PRESETS.map((preset) => {
                  const colors = preset.preview(current.spec, asset);
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      className="preset-card"
                      title={preset.hint}
                      onClick={() => patchSpec(preset.apply(current.spec, asset))}
                    >
                      <svg className="preset-swatch" viewBox="0 0 32 32" aria-hidden="true">
                        <defs>
                          <linearGradient id={`preset-${preset.key}`} x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0" stopColor={colors.bg} />
                            <stop offset="1" stopColor={colors.fg} />
                          </linearGradient>
                        </defs>
                        <circle
                          cx="16"
                          cy="16"
                          r="15"
                          fill={`url(#preset-${preset.key})`}
                          stroke="rgba(125, 135, 156, 0.5)"
                          strokeWidth="1"
                        />
                      </svg>
                      <span className="preset-label">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </Section>
            ) : tab === 'bg' ? (
              <>
                <Section title="颜色" icon="palette">
                  <Segmented
                    full
                    value={current.spec.bg.type}
                    onChange={(type) => patchBg({ type })}
                    options={[
                      { value: 'solid' as const, label: '纯色' },
                      { value: 'gradient' as const, label: '渐变' },
                      { value: 'none' as const, label: '透明' },
                    ]}
                  />
                  {current.spec.bg.type !== 'none' ? (
                    <>
                      <ColorField
                        label={current.spec.bg.type === 'gradient' ? '起始色' : '背景色'}
                        value={current.spec.bg.color}
                        swatches={asset.colors}
                        onChange={(color) => patchBg({ color })}
                      />
                      {current.spec.bg.type === 'gradient' ? (
                        <>
                          <ColorField
                            label="结束色"
                            value={current.spec.bg.color2}
                            swatches={asset.colors}
                            onChange={(color2) => patchBg({ color2 })}
                          />
                          <SliderField
                            label="渐变角度"
                            value={current.spec.bg.angle}
                            min={0}
                            max={360}
                            suffix="°"
                            onChange={(angle) => patchBg({ angle })}
                          />
                        </>
                      ) : null}
                      <SliderField
                        label="背景不透明度"
                        value={current.spec.bg.opacity}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(opacity) => patchBg({ opacity })}
                      />
                    </>
                  ) : (
                    <p className="field-hint">透明背景适合主体自身形状明确的图标，PNG 会保留透明区域。</p>
                  )}
                </Section>
                <Section
                  title="效果层级"
                  icon="layers"
                  defaultOpen={false}
                  actions={
                    <Switch
                      checked={current.spec.bg.effectsOnTop}
                      onChange={(effectsOnTop) => patchBg({ effectsOnTop })}
                    />
                  }
                >
                  <p className="field-hint">
                    默认主体在上层。开启后背景的轮廓与内发光改画在主体之上，主体铺满背景时边缘效果也不会被遮住。
                  </p>
                </Section>
                <EffectFields value={current.spec.bg} onChange={patchBgFx} />
              </>
            ) : (
              <>
            <Section title="位置" icon="image">
              <div className="subject-meta">
                <span>
                  原图 {subject.width}×{subject.height}
                </span>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => patchSubject({ x: 512, y: 512, scale: 1, rotation: 0 })}
                >
                  居中重置
                </button>
              </div>
              <Segmented
                full
                value={current.spec.subject.fit}
                onChange={(fit) => patchSubject({ fit })}
                options={[
                  { value: 'contain' as const, label: '适应图标' },
                  { value: 'fill' as const, label: '铺满安全区' },
                  { value: 'cover' as const, label: '铺满裁切' },
                ]}
              />
              <div className="field-pair">
                <NumberField
                  label="X"
                  value={Math.round(current.spec.subject.x)}
                  min={0}
                  max={1024}
                  onChange={(x) => patchSubject({ x })}
                />
                <NumberField
                  label="Y"
                  value={Math.round(current.spec.subject.y)}
                  min={0}
                  max={1024}
                  onChange={(y) => patchSubject({ y })}
                />
              </div>
              <SliderField
                label="缩放"
                value={current.spec.subject.scale}
                min={0.05}
                max={2.5}
                step={0.01}
                suffix="×"
                onChange={(scale) => patchSubject({ scale })}
              />
              <SliderField
                label="旋转"
                value={current.spec.subject.rotation}
                min={-180}
                max={180}
                suffix="°"
                onChange={(rotation) => patchSubject({ rotation })}
              />
            </Section>
            <Section title="颜色" icon="palette" defaultOpen={false}>
              <Segmented
                full
                value={current.spec.subject.tint}
                onChange={(tint) => patchSubject({ tint })}
                options={[
                  { value: 'original' as const, label: '原色' },
                  { value: 'tint' as const, label: '单色' },
                  { value: 'invert' as const, label: '反色' },
                  { value: 'knockout' as const, label: '镂空' },
                ]}
              />
              {current.spec.subject.tint === 'tint' ? (
                <ColorField
                  label="染色颜色"
                  value={current.spec.subject.tintColor}
                  swatches={asset.colors}
                  onChange={(tintColor) => patchSubject({ tintColor })}
                />
              ) : null}
              {current.spec.subject.tint === 'knockout' ? (
                <p className="field-hint">镂空会用主体轮廓在背景上挖洞，背景需要有颜色才能看到效果。</p>
              ) : null}
              <SliderField
                label="不透明度"
                value={current.spec.subject.opacity}
                min={0}
                max={1}
                step={0.01}
                onChange={(opacity) => patchSubject({ opacity })}
              />
            </Section>
            <EffectFields value={current.spec.subject} onChange={patchSubjectFx} />
              </>
            )}
          </div>

          <div className="inspector-foot">
            <Button variant="primary" size="lg" icon="save" loading={saving} onClick={() => void saveToOutbox()}>
              发布
            </Button>
            <Button
              size="lg"
              icon="download"
              loading={Boolean(downloading)}
              onClick={() => void downloadLossless()}
            >
              下载
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
