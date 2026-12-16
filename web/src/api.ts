import type {
  AppConfig,
  Asset,
  AuthStatus,
  Bootstrap,
  Category,
  DuplicatesResponse,
  OutboxItem,
  RepoInfo,
  Spec,
  UrlCandidate,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401 && url !== '/api/auth/login') {
    window.dispatchEvent(new Event('auth-required'));
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = await res.json();
      message = data.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(message || '请求失败');
  }
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) return (await res.json()) as T;
  return (await res.text()) as unknown as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function uploadFile(file: File, onProgress?: (percent: number) => void): Promise<Asset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/assets/upload');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) resolve(data as Asset);
        else {
          if (xhr.status === 401) window.dispatchEvent(new Event('auth-required'));
          reject(new Error(data.error || `上传失败 (${xhr.status})`));
        }
      } catch {
        reject(new Error('上传失败'));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误'));
    xhr.send(file);
  });
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  login: (username: string, password: string) =>
    request<{ authenticated: boolean; username: string }>(
      '/api/auth/login',
      jsonInit('POST', { username, password }),
    ),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  bootstrap: () => request<Bootstrap>('/api/bootstrap'),
  assets: () => request<Asset[]>('/api/assets'),
  deleteAsset: (id: string) => request<{ ok: true }>(`/api/assets/${id}`, { method: 'DELETE' }),
  patchAsset: (id: string, patch: Partial<Pick<Asset, 'name' | 'draft' | 'note' | 'folder' | 'processed'>>) =>
    request<Asset>(`/api/assets/${id}`, jsonInit('PATCH', patch)),
  suggestName: (assetId: string) =>
    request<{ name: string }>(`/api/names/suggest?assetId=${encodeURIComponent(assetId)}`),
  saveSvgText: (text: string, name: string) =>
    request<Asset>('/api/assets/svg-text', jsonInit('POST', { text, name })),
  scanUrl: (url: string) =>
    request<{ pageUrl: string; title: string; candidates: UrlCandidate[] }>(
      '/api/import/scan',
      jsonInit('POST', { url }),
    ),
  downloadUrl: (items: UrlCandidate[], pageTitle: string) =>
    request<{ imported: Asset[]; failed: Array<{ url: string; error: string }> }>(
      '/api/import/download',
      jsonInit('POST', { items, pageTitle }),
    ),
  repo: () => request<RepoInfo & { git: Record<string, unknown> }>('/api/repo'),
  repoFiles: (category = 'all') =>
    request<import('./types').RepoFilesResponse>(`/api/repo/files?category=${encodeURIComponent(category)}`),
  renameRepo: (rel: string, name: string) =>
    request<{ rel: string; base: string }>('/api/repo/rename', jsonInit('POST', { rel, name })),
  moveRepo: (rel: string, category: string) =>
    request<{ rel: string; base: string; category: string }>('/api/repo/move', jsonInit('POST', { rel, category })),
  deleteRepo: (rel: string) =>
    request<{ ok: true }>(`/api/repo/file?rel=${encodeURIComponent(rel)}`, { method: 'DELETE' }),
  buildRepo: () =>
    request<{
      total: number;
      counts: Record<string, number>;
      sheets: Array<{ rel: string; count: number }>;
      manifest?: { file: string; total: number };
      durationMs: number;
      logs: Array<{ level: string; text: string }>;
      repo: RepoInfo;
      git: Record<string, unknown>;
    }>('/api/repo/build', { method: 'POST' }),
  prepareRepo: (pull = true) =>
    request<{
      cloned: boolean;
      pulled: boolean;
      path: string;
      logs: Array<{ level: string; text: string }>;
      repo: RepoInfo;
      git: Record<string, unknown>;
    }>('/api/repo/prepare', jsonInit('POST', { pull })),
  pushRepo: (message: string, options: { skipBuild?: boolean } = {}) =>
    request<{
      ok?: boolean;
      error?: string;
      committed: boolean;
      pushed: boolean;
      changed: number;
      logs: Array<{ level: string; text: string }>;
      build?: { total: number; sheets: number } | null;
      git: Record<string, unknown>;
    }>('/api/repo/push', jsonInit('POST', { message, ...options })),
  reindex: () => request<RepoInfo>('/api/repo/reindex', { method: 'POST' }),
  checkName: (name: string, category?: string) =>
    request<{
      name: string;
      available: boolean;
      suggested: string;
      usage: Record<string, string[]>;
      categoryTaken: boolean;
      assetsWithName: Array<{ id: string; name: string }>;
      outboxWithName: Array<{ id: string; category: Category }>;
    }>(`/api/names/check?name=${encodeURIComponent(name)}&category=${encodeURIComponent(category || '')}`),
  outbox: () => request<OutboxItem[]>('/api/outbox'),
  createOutbox: (payload: { assetId: string; spec: Spec; name: string; category: Category }) =>
    request<OutboxItem>('/api/outbox', jsonInit('POST', payload)),
  deleteOutbox: (id: string) => request<{ ok: true }>(`/api/outbox/${id}`, { method: 'DELETE' }),
  previewCompress: (id: string, engine: string) =>
    request<{ engine: string; lossless: boolean; originalSize: number; size: number; note: string }>(
      '/api/compress/preview',
      jsonInit('POST', { id, engine }),
    ),
  publish: (ids: string[], options: Record<string, unknown>) =>
    request<{ jobId: string }>('/api/publish', jsonInit('POST', { ids, options })),
  publishLogs: (jobId: string) => `/api/publish/${jobId}/stream`,
  getJob: (jobId: string) =>
    request<{
      id: string;
      status: string;
      error: string;
      summary?: import('./types').PublishSummary | null;
      logs: Array<{ time: string; level: string; message: string }>;
    }>(`/api/publish/${jobId}`),
  duplicates: () => request<DuplicatesResponse>('/api/duplicates'),
  saveConfig: (config: Partial<AppConfig>) =>
    request<{ config: AppConfig; repo: RepoInfo; git: Record<string, unknown>; notice?: string }>(
      '/api/config',
      jsonInit('PUT', config),
    ),
  render: async (
    format: 'png' | 'svg',
    payload: { assetId: string; spec: Spec; size?: number },
  ): Promise<Blob> => {
    const res = await fetch(format === 'svg' ? '/api/render.svg' : '/api/render', jsonInit('POST', payload));
    if (res.status === 401) window.dispatchEvent(new Event('auth-required'));
    if (!res.ok) {
      let message = res.statusText;
      try {
        const data = await res.json();
        message = data.error || message;
      } catch {
        /* ignore */
      }
      throw new Error(message || '渲染失败');
    }
    return res.blob();
  },
};
