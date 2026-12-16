import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppConfig, Bootstrap, OutboxItem, RepoInfo } from '../types';
import { Button, ConfirmDialog, Icon, IconButton, Segmented, toast } from '../ui';
import { formatBytes } from '../design';

type ViewMode = 'grid' | 'compact' | 'list';
const VIEW_KEY = 'hd-icons-outbox-view';

const CATEGORY_TEXT: Record<string, string> = {
  'border-radius': '圆角矩形',
  circle: '圆形',
  svg: '矢量',
};

const ENGINE_TEXT: Record<string, string> = {
  auto: '自动',
  local: '本地无损',
  tinypng: 'TinyPNG',
  both: 'TinyPNG + 本地',
};

function basename(p?: string) {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function formatsOf(item: OutboxItem) {
  return item.formats?.length ? item.formats : ([item.category === 'svg' ? 'svg' : 'png'] as Array<'png' | 'svg'>);
}

function formatsText(item: OutboxItem) {
  return formatsOf(item)
    .map((f) => f.toUpperCase())
    .join(' + ');
}

export default function OutboxView({
  items,
  published,
  config,
  repo,
  onPublish,
  onEdit,
  onDelete,
  onBackToLibrary,
  onOpenSettings,
}: {
  items: OutboxItem[];
  published: Bootstrap['published'];
  config: AppConfig;
  repo: RepoInfo | null;
  onPublish: (ids: string[]) => void;
  onEdit: (item: OutboxItem) => void;
  onDelete: (id: string) => Promise<void>;
  onBackToLibrary: () => void;
  onOpenSettings: () => void;
}) {
  const staged = useMemo(
    () => items.filter((item) => item.status === 'staged').sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [items],
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const known = useRef<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<string | null>(null);
  const [removing, setRemoving] = useState<OutboxItem | null>(null);
  const [bulkRemoving, setBulkRemoving] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'grid' || saved === 'compact' || saved === 'list' ? saved : 'grid';
  });

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    const stagedIds = new Set(staged.map((item) => item.id));
    setSelected((prev) => {
      const next = new Set<string>();
      for (const id of prev) if (stagedIds.has(id)) next.add(id);
      for (const id of stagedIds) if (!known.current.has(id)) next.add(id);
      known.current = stagedIds;
      return next;
    });
  }, [staged]);

  const totalBytes = staged.filter((item) => selected.has(item.id)).reduce((sum, item) => sum + item.originalSize, 0);
  const allSelected = staged.length > 0 && selected.size === staged.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function remove(item: OutboxItem) {
    setDeleting(item.id);
    try {
      await onDelete(item.id);
      setRemoving(null);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setDeleting(null);
    }
  }

  async function removeSelected() {
    const targets = staged.filter((item) => selected.has(item.id));
    if (!targets.length) return;
    setDeleting('bulk');
    let done = 0;
    let failed = 0;
    for (const item of targets) {
      try {
        await onDelete(item.id);
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setDeleting(null);
    setBulkRemoving(false);
    setSelected(new Set());
    toast(
      failed ? `已移出 ${done} 个图标，${failed} 个失败` : `已从队列移出 ${done} 个图标`,
      failed ? 'error' : 'success',
    );
  }

  const steps = [
    { label: '按设置生成 PNG / SVG', ok: true },
    { label: '原图备份到 data/originals', ok: true },
    { label: '压缩并写入项目分类目录', ok: true },
    { label: '在项目页一键推送（自动更新合图 / README / icons.json）', ok: false },
  ];

  function downloadName(item: OutboxItem, format: 'png' | 'svg') {
    return `${item.name}.${format}`;
  }

  function downloadFile(item: OutboxItem, format: 'png' | 'svg') {
    const link = document.createElement('a');
    link.href = format === 'svg' ? item.svgUrl || item.originalUrl : item.pngUrl || item.originalUrl;
    link.download = downloadName(item, format);
    link.click();
  }

  function renderActions(item: OutboxItem) {
    const formats = formatsOf(item);
    return (
      <div className="asset-actions" onClick={(e) => e.stopPropagation()}>
        {formats.includes('png') ? (
          <button
            type="button"
            className="asset-action"
            title="下载 PNG"
            onClick={() => downloadFile(item, 'png')}
          >
            <Icon name="download" size={14} />
          </button>
        ) : null}
        {formats.includes('svg') ? (
          <button
            type="button"
            className="asset-action"
            title="下载 SVG"
            onClick={() => downloadFile(item, 'svg')}
          >
            <Icon name="download" size={14} />
            <span className="asset-action-tag">S</span>
          </button>
        ) : null}
        <button type="button" className="asset-action" title="继续编辑" onClick={() => onEdit(item)}>
          <Icon name="palette" size={14} />
        </button>
        <button
          type="button"
          className="asset-action is-danger"
          title="移出队列"
          disabled={deleting === item.id}
          onClick={() => setRemoving(item)}
        >
          <Icon name="trash" size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>待发布</h1>
          <p>
            {staged.length} 个图标等待发布{selected.size ? ` · 已选择 ${selected.size} · ${formatBytes(totalBytes)}` : ''}
          </p>
        </div>
        <div className="page-head-actions">
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid' as const, label: '标准', icon: 'grid' },
              { value: 'compact' as const, label: '紧凑', icon: 'gridSmall' },
              { value: 'list' as const, label: '列表', icon: 'list' },
            ]}
          />
          <Button icon="image" onClick={onBackToLibrary}>
            返回素材库
          </Button>
          <Button variant="primary" icon="upload" disabled={!selected.size || !repo?.exists} onClick={() => onPublish([...selected])}>
            发布选中图标
          </Button>
        </div>
      </div>

      <div className="outbox-layout">
        <div className="outbox-main">
          {staged.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Icon name="layers" size={26} />
              </div>
              <h2>队列还是空的</h2>
              <p>打开一个素材，调整好圆角矩形或圆形图标后加入待发布队列。</p>
              <Button variant="primary" icon="image" onClick={onBackToLibrary}>
                去素材库
              </Button>
            </div>
          ) : (
            <>
              <div className="outbox-toolbar">
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => setSelected(e.target.checked ? new Set(staged.map((item) => item.id)) : new Set())}
                  />
                  <span>全选</span>
                </label>
                <Button
                  size="sm"
                  variant="danger"
                  icon="trash"
                  disabled={!selected.size}
                  onClick={() => setBulkRemoving(true)}
                >
                  移出选中 {selected.size ? `(${selected.size})` : ''}
                </Button>
                <span className="muted-text">按加入顺序发布 · 原始图会保留在本地 data/originals</span>
              </div>
              {viewMode === 'list' ? (
                <div className="outbox-list">
                  {staged.map((item) => (
                    <div
                      key={item.id}
                      className={`outbox-row ${selected.has(item.id) ? 'is-selected' : ''}`}
                      onClick={() => toggle(item.id)}
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(item.id)}
                        onChange={() => toggle(item.id)}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <div className="outbox-thumb">
                        <img src={item.previewUrl} alt={item.name} loading="lazy" draggable={false} />
                      </div>
                      <div className="outbox-info">
                        <b>{item.name}</b>
                        <span>
                          {CATEGORY_TEXT[item.category] || item.category} · {formatsText(item)} ·{' '}
                          {item.sourceKind === 'svg' ? 'SVG 素材' : '位图素材'}
                        </span>
                      </div>
                      <span className={`chip chip-${item.category}`}>{CATEGORY_TEXT[item.category] || item.category}</span>
                      <span className="outbox-size">{formatBytes(item.originalSize)}</span>
                      <div className="outbox-actions" onClick={(e) => e.stopPropagation()}>
                        {formatsOf(item).map((format) => (
                          <IconButton
                            key={format}
                            icon="download"
                            label={`下载 ${format.toUpperCase()}`}
                            onClick={() => downloadFile(item, format)}
                          />
                        ))}
                        <IconButton icon="palette" label="继续编辑" onClick={() => onEdit(item)} />
                        <IconButton
                          icon="trash"
                          label="移出队列"
                          disabled={deleting === item.id}
                          onClick={() => setRemoving(item)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`asset-grid ${viewMode === 'compact' ? 'is-compact' : ''}`}>
                  {staged.map((item) => (
                    <article
                      key={item.id}
                      className={`asset-card outbox-card ${selected.has(item.id) ? 'is-selected' : ''}`}
                      onClick={() => toggle(item.id)}
                    >
                      <div className="asset-thumb">
                        <img src={item.previewUrl} alt={item.name} loading="lazy" draggable={false} />
                        <label className="outbox-check" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(item.id)}
                            onChange={() => toggle(item.id)}
                          />
                        </label>
                        <span className={`badge badge-kind is-repo`}>
                          {CATEGORY_TEXT[item.category] || item.category}
                        </span>
                        {renderActions(item)}
                      </div>
                      <div className="asset-meta">
                        <div className="asset-name" title={item.name}>
                          {item.name}
                        </div>
                        <div className="asset-sub">
                          {CATEGORY_TEXT[item.category] || item.category} · {formatsText(item)} ·{' '}
                          {formatBytes(item.originalSize)}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <aside className="outbox-side">
          <div className="side-card">
            <h3>发布概览</h3>
            <div className="stat-row">
              <span>已选择</span>
              <b>
                {selected.size} / {staged.length}
              </b>
            </div>
            <div className="stat-row">
              <span>原始体积</span>
              <b>{formatBytes(totalBytes)}</b>
            </div>
            <div className="stat-row">
              <span>压缩方式</span>
              <b>{ENGINE_TEXT[config.compress.engine] || config.compress.engine}</b>
            </div>
            <div className="stat-row">
              <span>输出格式</span>
              <b>
                {config.output?.format === 'both'
                  ? 'PNG + SVG'
                  : config.output?.format === 'svg'
                    ? '仅 SVG'
                    : '仅 PNG'}
              </b>
            </div>
            <div className="stat-row">
              <span>项目仓库</span>
              <b title={repo?.path}>{repo?.exists ? basename(repo.path) : '未配置'}</b>
            </div>
            {!repo?.exists ? (
              <div className="side-warning">
                <Icon name="warning" size={14} />
                还没有配置有效的项目路径，发布前请先在设置里填写。
              </div>
            ) : null}
            <Button
              variant="primary"
              size="lg"
              icon="upload"
              disabled={!selected.size || !repo?.exists}
              onClick={() => onPublish([...selected])}
            >
              发布到项目
            </Button>
            <p className="side-hint">
              发布会在本地保留原图，按设置生成 PNG / SVG 并写入项目分类目录；随后到「项目」页点「推送全部更改」，会先自动更新合图、README、icons.json 再推送到 GitHub。
            </p>
          </div>

          <div className="side-card">
            <h3>发布步骤</h3>
            <ul className="step-list">
              {steps.map((step) => (
                <li key={step.label} className={step.ok ? 'is-on' : 'is-off'}>
                  <span className="step-dot">{step.ok ? <Icon name="check" size={11} /> : null}</span>
                  {step.label}
                </li>
              ))}
            </ul>
            <button type="button" className="text-link" onClick={onOpenSettings}>
              调整发布设置
            </button>
          </div>

          <div className="side-card">
            <h3>最近发布</h3>
            {published.length === 0 ? (
              <p className="side-hint">还没有发布记录。</p>
            ) : (
              <ul className="publish-history">
                {published.slice(0, 6).map((record, index) => (
                  <li key={`${record.at}-${index}`}>
                    <div>
                      <b>
                        {record.count} 个图标{record.files?.length ? ` · ${record.files.length} 个文件` : ''}
                      </b>
                      <span>{new Date(record.at).toLocaleString('zh-CN', { hour12: false })}</span>
                    </div>
                    <em>{record.engine}</em>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={!!removing}
        title="移出待发布队列"
        message={
          <>
            确定把「<b>{removing?.name}</b>」从待发布队列移出吗？素材库中的原始素材不受影响。
          </>
        }
        confirmLabel="移出队列"
        danger
        loading={deleting === removing?.id}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />

      <ConfirmDialog
        open={bulkRemoving}
        title="批量移出队列"
        message={
          <>
            确定把已选中的 <b>{selected.size}</b> 个图标移出待发布队列吗？素材库中的原始素材不受影响。
          </>
        }
        confirmLabel={`移出 ${selected.size} 个`}
        danger
        loading={deleting === 'bulk'}
        onCancel={() => setBulkRemoving(false)}
        onConfirm={() => void removeSelected()}
      />
    </div>
  );
}
