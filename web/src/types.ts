export type ShapeKey = 'rounded' | 'circle';
export type Category = 'border-radius' | 'circle' | 'svg';
export type OutlinePosition = 'inner' | 'center' | 'outer';
export type SubjectFit = 'contain' | 'fill' | 'cover';
export type SubjectTint = 'original' | 'tint' | 'invert' | 'knockout';

export interface ShadowSpec {
  enabled: boolean;
  color: string;
  opacity: number;
  distance: number;
  angle: number;
  spread: number;
  size: number;
}

export interface OutlineSpec {
  enabled: boolean;
  color: string;
  width: number;
  opacity: number;
  position: OutlinePosition;
}

export interface InnerGlowSpec {
  enabled: boolean;
  color: string;
  opacity: number;
  size: number;
  choke: number;
}

export interface GlowSpec {
  enabled: boolean;
  color: string;
  blur: number;
  opacity: number;
}

/** 背景与主体共用的效果参数 */
export interface EffectSpec {
  outline: OutlineSpec;
  innerGlow: InnerGlowSpec;
  glow: GlowSpec;
  shadow: ShadowSpec;
}

export interface Spec {
  shape: ShapeKey;
  bg: EffectSpec & {
    type: 'solid' | 'gradient' | 'none';
    color: string;
    color2: string;
    angle: number;
    opacity: number;
    /** 背景轮廓与内发光绘制在主体之上 */
    effectsOnTop: boolean;
  };
  subject: EffectSpec & {
    x: number;
    y: number;
    scale: number;
    rotation: number;
    fit: SubjectFit;
    opacity: number;
    tint: SubjectTint;
    tintColor: string;
  };
}

export interface DuplicateRef {
  type: 'exact' | 'similar';
  assetId?: string;
  repoRel?: string;
  name: string;
  distance: number;
}

export interface Asset {
  id: string;
  name: string;
  originalName: string;
  kind: 'svg' | 'raster';
  ext: string;
  size: number;
  width: number;
  height: number;
  subjectWidth: number;
  subjectHeight: number;
  hash: string;
  dedupeHash: string;
  dhash: string;
  colors: string[];
  source: string;
  sourceUrl: string;
  pageTitle: string;
  createdAt: string;
  folder: string;
  processed?: boolean;
  nameConflict?: string;
  duplicate: DuplicateRef | null;
  note?: string;
  draft?: { spec: Spec; name: string; category: Category } | null;
  fileUrl: string;
  previewUrl: string;
  subjectUrl: string;
}

export interface RepoFile {
  rel: string;
  cat: 'border-radius' | 'circle' | 'svg' | 'other';
  base: string;
  ext: string;
  size: number;
  mtime: number;
  folder: string;
  thumbUrl: string;
  fileUrl: string;
  downloadUrl: string;
}

export interface RepoFilesResponse {
  files: RepoFile[];
  folders: Record<string, number>;
  counts: Record<string, number>;
}

export type PublishFormat = 'png' | 'both' | 'svg';

export interface OutboxItem {
  id: string;
  assetId: string;
  name: string;
  category: Category;
  shape: ShapeKey;
  spec: Spec;
  /** 该图标要产出的文件格式 */
  formats?: Array<'png' | 'svg'>;
  svgSource?: 'original' | 'composed';
  status: 'staged' | 'published';
  createdAt: string;
  publishedAt?: string;
  originalSize: number;
  compressedSize?: number | null;
  engine?: string;
  sourceKind: 'svg' | 'raster';
  previewUrl: string;
  originalUrl: string;
  pngUrl?: string;
  svgUrl?: string;
  subjectPreviewUrl: string;
}

export interface RepoInfo {
  path: string;
  exists: boolean;
  isGit: boolean;
  url: string;
  hasToken: boolean;
  proxyType: 'none' | 'http' | 'socks5';
  hasProxy: boolean;
  dirs: Record<Category, string>;
  compress: { engine: string; hasTinypngKey: boolean };
  index: {
    updatedAt: string;
    running: boolean;
    done: number;
    total: number;
    error: string;
    counts: Record<string, number>;
    files: number;
    root: string;
  };
}

export interface AppConfig {
  repo: {
    path: string;
    url: string;
    token: string;
    proxyType: 'none' | 'http' | 'socks5';
    proxy: string;
    dirs: Record<string, string>;
  };
  compress: { engine: 'auto' | 'local' | 'tinypng' | 'both'; tinypngKey: string };
  output: { format: PublishFormat };
}

/** 后台任务（拉取 / 重建 / 推送）的结果摘要 */
export interface RepoTaskSummary {
  type: 'build' | 'pull' | 'push';
  total?: number;
  counts?: Record<string, number>;
  sheets?: number;
  durationMs?: number;
  manifest?: { file: string; total: number } | null;
  cloned?: boolean;
  pulled?: boolean;
  path?: string;
  committed?: boolean;
  pushed?: boolean;
  changed?: number;
  build?: { total: number; sheets: number } | null;
  indexCounts?: Record<string, number> | null;
}

export interface JobInfo {
  id: string;
  kind: string;
  status: 'running' | 'success' | 'error';
  createdAt: string;
  finishedAt: string;
  error: string;
  meta?: Record<string, unknown>;
  summary?: RepoTaskSummary | PublishSummary | null;
  logs?: Array<{ time: string; level: string; message: string }>;
}

export interface ChangelogEntry {
  version: string;
  date: string;
  items: string[];
}

export interface PublishSummary {
  total: number;
  published: number;
  skipped: number;
  files: number;
  byFormat: { png: number; svg: number };
  bytesBefore: number;
  bytesAfter: number;
  written: string[];
  repoCounts: Record<string, number> | null;
}

export interface Bootstrap {
  config: AppConfig;
  assets: Asset[];
  outbox: OutboxItem[];
  published: Array<{
    at: string;
    count: number;
    engine: string;
    files?: string[];
    items: Array<{ name: string; category: Category; formats?: Array<'png' | 'svg'> }>;
  }>;
  repo: RepoInfo;
  git: { isGit: boolean; branch: string; remote: string; dirty?: boolean; changedFiles?: number } | null;
  jobs: Array<{ id: string; kind: string; status: string; createdAt: string; logs: number }>;
  version: string;
  changelog: ChangelogEntry[];
}

export interface AuthStatus {
  authenticated: boolean;
  username: string | null;
  defaultCredentials: boolean;
}

export interface UrlCandidate {
  url: string;
  name: string;
  kind: 'svg' | 'raster' | 'unknown';
  origin: string;
  width: number;
  height: number;
  svg?: string;
}

export interface DuplicateGroup {
  key: string;
  distance?: number;
  items: Asset[];
}

export interface RepoMatch {
  asset: Asset;
  distance: number;
  type: 'exact' | 'similar';
  repo: { rel: string; name: string; thumbUrl: string };
}

export interface DuplicatesResponse {
  exact: DuplicateGroup[];
  similar: DuplicateGroup[];
  repo: RepoMatch[];
}
