declare module '@shared/compose.js' {
  import type { Spec } from './types';
  export const DEFAULT_SPEC: () => Spec;
  export function clamp(value: number, min: number, max: number): number;
  export function normalizeSpec(input: unknown): Spec;
  export function subjectMetrics(
    spec: unknown,
    subject: { width: number; height: number },
  ): {
    width: number;
    height: number;
    cx: number;
    cy: number;
    rotation: number;
    bounds: { x: number; y: number; width: number; height: number };
  };
  export function subjectCorners(
    spec: unknown,
    subject: { width: number; height: number },
  ): Array<{ x: number; y: number }>;
  export function buildCompositionSvg(options: {
    spec: unknown;
    subject: { width: number; height: number };
    imageHref: string;
    uid?: string;
  }): string;
  export function categoryForShape(shape: string): string;
}

declare module '@shared/shapes.js' {
  export const SHAPES: Record<
    'rounded' | 'circle',
    { key: string; label: string; inset: number; size: number; d: string }
  >;
  export const CATEGORY_LABELS: Record<string, string>;
  export const CATEGORY_ORDER: string[];
  export const CATEGORY_BY_SHAPE: Record<string, string>;
  export const CANVAS_SIZE: number;
}
