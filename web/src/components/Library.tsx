import { useEffect, useMemo, useState } from 'react';
import type { Asset, DuplicateRef, OutboxItem } from '../types';
import { api } from '../api';
import { Button, ConfirmDialog, Icon, IconButton, Modal, Segmented, SelectMenu, toast, useDebounced } from '../ui';
import { formatBytes } from '../design';

type KindFilter = 'all' | 'svg' | 'raster';
type ViewMode = 'grid' | 'compact' | 'list';
type StageSvgResult = {
  created: OutboxItem[];
  skipped: Array<{ assetId: string; name: string; reason: string }>;
  overwrite: string[];
};

const KIND_LABEL: Record<string, string> = { svg: 'SVG', png: 'PNG', jpg: 'JPG', jpeg: 'JPG', webp: 'WEBP' };
const ALL_FOLDERS = '__all__';
const PROCESSED = '__processed__';
const UNGROUPED = '未分组';
const VIEW_KEY = 'hd-icons-library-view';

export default function Library({
  assets,
  stagedCount,
  onOpen,
  onOpenRepo,
  onImport,
  onDelete,
  onRename,
  onMove,
  onProcessed,
  onStageSvg,
}: {
  assets: Asset[];
  stagedCount: number;
  onOpen: (id: string) => void;
  onOpenRepo: (rel?: string) => void;
  onImport: () => void;
  onDelete: (asset: Asset) => Promise<void>;
  onRename: (asset: Asset, name: string) => Promise<void>;
  onMove: (asset: Asset, folder: string) => Promise<void>;
  onProcessed: (asset: Asset, processed: boolean) => Promise<void>;
  onStageSvg: (assetIds: string[]) => Promise<StageSvgResult>;
}) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [folder, setFolder] = useState<string>(ALL_FOLDERS);
  const [renaming, setRenaming] = useState<{ asset: Asset; value: string } | null>(null);
  const [renamingCheck, setRenamingCheck] = useState<{ available: boolean; suggested: string } | null>(null);
  const [moving, setMoving] = useState<{ asset: Asset; folder: string } | null>(null);
  const [deleting, setDeleting] = useState<Asset | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'grid' || saved === 'compact' || saved === 'list' ? saved : 'compact';
  });

  const debouncedName = useDebounced(renaming?.value || '', 320);

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, viewMode);
  }, [viewMode]);

  const folders = useMemo(() => {
    const map = new Map<string, number>();
    for (const asset of assets) {
      const key = asset.folder || UNGROUPED;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [assets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((asset) => {
      if (kind !== 'all' && asset.kind !== kind) return false;
      if (folder === PROCESSED) {
        if (!asset.processed) return false;
      } else if (folder !== ALL_FOLDERS && (asset.folder || UNGROUPED) !== folder) {
        return false;
      }
      if (!q) return true;
      return (
        asset.name.toLowerCase().includes(q) ||
        asset.originalName.toLowerCase().includes(q) ||
        asset.colors.some((c) => c.toLowerCase() === q)
      );
    });
  }, [assets, kind, search, folder]);

  const processedCount = assets.filter((a) => a.processed).length;
  const folderOptions = useMemo(
    () => [
      { value: ALL_FOLDERS, label: '全部文件夹', count: assets.length },
      { value: PROCESSED, label: '已处理', count: processedCount },
      ...folders.map(([name, count]) => ({ value: name, label: name, count })),
    ],
    [assets.length, folders, processedCount],
  );

  async function toggleProcessed(asset: Asset) {
    try {
      await onProcessed(asset, !asset.processed);
      toast(asset.processed ? `已取消「${asset.name}」的已处理标记` : `已标记「${asset.name}」为已处理`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  const svgCount = assets.filter((a) => a.kind === 'svg').length;
  const rasterCount = assets.length - svgCount;

  // 筛选变化后清掉不可见的选中项，避免误删
  useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const valid = new Set(filtered.map((asset) => asset.id));
      const next = new Set<string>();
      for (const id of prev) if (valid.has(id)) next.add(id);
      return next.size === prev.size ? prev : next;
    });
  }, [filtered]);

  const allVisibleSelected = filtered.length > 0 && filtered.every((asset) => selected.has(asset.id));
  const selectedSvgCount = assets.filter((asset) => selected.has(asset.id) && asset.kind === 'svg').length;

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelected(allVisibleSelected ? new Set() : new Set(filtered.map((asset) => asset.id)));
  }

  useEffect(() => {
    if (!renaming) {
      setRenamingCheck(null);
      return;
    }
    const name = debouncedName.trim();
    if (!name || name === renaming.asset.name) {
      setRenamingCheck(null);
      return;
    }
    let alive = true;
    api
      .checkName(name)
      .then((res) => {
        if (alive) setRenamingCheck({ available: res.available, suggested: res.suggested });
      })
      .catch(() => {
        if (alive) setRenamingCheck(null);
      });
    return () => {
      alive = false;
    };
  }, [debouncedName, renaming]);

  async function submitRename() {
    if (!renaming) return;
    const value = renaming.value.trim();
    if (!value) {
      toast('名称不能为空', 'error');
      return;
    }
    setWorking(true);
    try {
      await onRename(renaming.asset, value);
      setRenaming(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking(false);
    }
  }

  async function suggestName() {
    if (!renaming) return;
    try {
      const res = await api.suggestName(renaming.asset.id);
      if (res.name === renaming.value.trim()) {
        toast('当前名称已可用，无需调整', 'info');
        return;
      }
      setRenaming({ asset: renaming.asset, value: res.name });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function submitMove() {
    if (!moving) return;
    setWorking(true);
    try {
      await onMove(moving.asset, moving.folder.trim() || UNGROUPED);
      setMoving(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking(false);
    }
  }

  async function submitDelete() {
    if (!deleting) return;
    setWorking(true);
    try {
      await onDelete(deleting);
      setDeleting(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking(false);
    }
  }

  async function submitBulkDelete() {
    const targets = assets.filter((asset) => selected.has(asset.id));
    if (!targets.length) return;
    setWorking(true);
    let done = 0;
    let failed = 0;
    for (const asset of targets) {
      try {
        await onDelete(asset);
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setWorking(false);
    setBulkDeleting(false);
    setSelectMode(false);
    setSelected(new Set());
    toast(
      failed ? `已删除 ${done} 个素材，${failed} 个删除失败` : `已删除 ${done} 个素材`,
      failed ? 'error' : 'success',
    );
  }

  /** 直接把 SVG 素材原样收录到待发布队列，发布时写入项目的矢量目录 */
  async function stageSvg(targets: Asset[]) {
    const svgs = targets.filter((asset) => asset.kind === 'svg');
    if (!svgs.length) {
      toast('选中的素材里没有 SVG，只有 SVG 可以发布为矢量', 'info');
      return;
    }
    setWorking(true);
    try {
      const res = await onStageSvg(svgs.map((asset) => asset.id));
      const parts = [`已收录 ${res.created.length} 个矢量图标到待发布`];
      if (res.overwrite.length) parts.push(`${res.overwrite.length} 个同名文件发布时会覆盖项目中的旧文件`);
      if (res.skipped.length) parts.push(`${res.skipped.length} 个已跳过（${res.skipped[0].reason}）`);
      toast(parts.join('；'), res.skipped.length ? 'info' : 'success');
      if (selectMode) {
        setSelectMode(false);
        setSelected(new Set());
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking(false);
    }
  }

  /** 重复/相似标记支持直接跳转到对应素材或项目文件 */
  function jumpDuplicate(dup: DuplicateRef) {
    if (dup.assetId) {
      onOpen(dup.assetId);
      return;
    }
    if (dup.repoRel) onOpenRepo(dup.repoRel);
  }

  function renderActions(asset: Asset) {    return (
      <>
        {asset.kind === 'svg' ? (
          <button
            type="button"
            className="asset-action"
            data-act="vector"
            title="收录为矢量（原样发布源文件）"
            onClick={(e) => {
              e.stopPropagation();
              void stageSvg([asset]);
            }}
          >
            <Icon name="layers" size={14} />
          </button>
        ) : null}
        <a
          className="asset-action"
          data-act="download"
          title="下载原文件"
          href={`/api/assets/${asset.id}/file`}
          download={`${asset.name}.${asset.ext}`}
          onClick={(e) => e.stopPropagation()}
        >
          <Icon name="download" size={14} />
        </a>
        <button
          type="button"
          className="asset-action"
          data-act="rename"
          title="重命名"
          onClick={(e) => {
            e.stopPropagation();
            setRenaming({ asset, value: asset.name });
          }}
        >
          <Icon name="pencil" size={14} />
        </button>
        <button
          type="button"
          className={`asset-action ${asset.processed ? 'is-done' : ''}`}
          data-act="done"
          title={asset.processed ? '取消已处理标记' : '标记为已处理'}
          onClick={(e) => {
            e.stopPropagation();
            void toggleProcessed(asset);
          }}
        >
          <Icon name={asset.processed ? 'check' : 'eyeOff'} size={14} />
        </button>
        <button
          type="button"
          className="asset-action"
          data-act="move"
          title="移动到文件夹"
          onClick={(e) => {
            e.stopPropagation();
            setMoving({ asset, folder: asset.folder || UNGROUPED });
          }}
        >
          <Icon name="move" size={14} />
        </button>
        <button
          type="button"
          className="asset-action is-danger"
          data-act="delete"
          title="删除"
          onClick={(e) => {
            e.stopPropagation();
            setDeleting(asset);
          }}
        >
          <Icon name="trash" size={14} />
        </button>
      </>
    );
  }

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>素材库</h1>
          <p>
            共 {assets.length} 个素材 · SVG {svgCount} · 位图 {rasterCount}
            {stagedCount ? ` · ${stagedCount} 个待发布` : ''}
          </p>
        </div>
        <div className="page-head-actions">
          <div className="search-box">
            <Icon name="search" size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索名称或色值…"
              spellCheck={false}
            />
            {search ? <IconButton icon="x" label="清空" onClick={() => setSearch('')} /> : null}
          </div>
          <SelectMenu
            icon="folder"
            title="按文件夹筛选"
            value={folder}
            options={folderOptions}
            onChange={setFolder}
          />
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: '全部' },
              { value: 'svg', label: '矢量' },
              { value: 'raster', label: '位图' },
            ]}
          />
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid' as const, label: '标准', icon: 'grid' },
              { value: 'compact' as const, label: '紧凑', icon: 'gridSmall' },
              { value: 'list' as const, label: '列表', icon: 'list' },
            ]}
          />
          <Button variant="primary" icon="plus" onClick={onImport}>
            导入素材
          </Button>
        </div>
      </div>

      {filtered.length > 0 ? (
        <div className={`bulk-bar ${selectMode ? 'is-active' : ''}`}>
          {selectMode ? (
            <label className="check-row">
              <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} />
              <span>{selected.size ? `已选 ${selected.size} 个` : `全选当前 ${filtered.length} 个`}</span>
            </label>
          ) : (
            <span className="bulk-hint">共 {filtered.length} 个素材 · 勾选后可批量删除或收录为矢量</span>
          )}
          <div className="bulk-actions">
            {selectMode ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => { setSelectMode(false); setSelected(new Set()); }}>
                  取消选择
                </Button>
                <Button
                  size="sm"
                  icon="layers"
                  disabled={!selectedSvgCount || working}
                  onClick={() => void stageSvg(assets.filter((asset) => selected.has(asset.id)))}
                >
                  收录矢量{selectedSvgCount ? ` ${selectedSvgCount}` : ''}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon="trash"
                  disabled={!selected.size}
                  onClick={() => setBulkDeleting(true)}
                >
                  删除选中
                </Button>
              </>
            ) : (
              <Button size="sm" icon="check" onClick={() => setSelectMode(true)}>
                批量选择
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name={assets.length ? 'search' : 'image'} size={26} />
          </div>
          <h2>{assets.length ? '没有匹配的素材' : '素材库还是空的'}</h2>
          <p>
            {assets.length
              ? '换个关键词、素材类型或文件夹。'
              : '上传 SVG、PNG、JPG，或粘贴 SVG 源码、抓取网页图标，然后开始制作 1024 图标。'}
          </p>
          {assets.length ? null : (
            <Button variant="primary" icon="upload" onClick={onImport}>
              导入第一份素材
            </Button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <div className="asset-list">
          {filtered.map((asset) => (
            <article
              key={asset.id}
              className={`asset-row ${selectMode ? 'is-selecting' : ''} ${selected.has(asset.id) ? 'is-selected' : ''}`}
              onClick={() => (selectMode ? toggleSelected(asset.id) : onOpen(asset.id))}
            >
              {selectMode ? (
                <label className="row-check" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(asset.id)}
                    onChange={() => toggleSelected(asset.id)}
                  />
                </label>
              ) : null}
              <div className="asset-row-thumb">
                <img src={asset.previewUrl} alt={asset.name} loading="lazy" draggable={false} />
              </div>
              <div className="asset-row-main">
                <b title={asset.name}>{asset.name}</b>
                <span>
                  {KIND_LABEL[asset.ext] || asset.ext.toUpperCase()} · {asset.width}×{asset.height}
                </span>
              </div>
              <span className="asset-row-folder" title="文件夹">
                <Icon name="folder" size={12} />
                {asset.folder || UNGROUPED}
              </span>
              <span className="asset-row-size">{formatBytes(asset.size)}</span>
              <span className="asset-row-tag">
                {asset.processed ? <span className="row-badge is-done">已处理</span> : null}
                {asset.duplicate ? (
                  <button
                    type="button"
                    className="row-badge is-warn is-linkable"
                    title={`${asset.duplicate.name}（点击查看）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpDuplicate(asset.duplicate!);
                    }}
                  >
                    {asset.duplicate.type === 'exact' ? '重复' : '相似'}
                  </button>
                ) : (
                  <span className="row-badge">{KIND_LABEL[asset.ext] || asset.ext.toUpperCase()}</span>
                )}
              </span>
              <div className="asset-row-actions" onClick={(e) => e.stopPropagation()}>
                {renderActions(asset)}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className={`asset-grid ${viewMode === 'compact' ? 'is-compact' : ''}`}>
          {filtered.map((asset) => (
            <article
              key={asset.id}
              className={`asset-card ${selectMode ? 'is-selecting' : ''} ${selected.has(asset.id) ? 'is-selected' : ''}`}
              onClick={() => (selectMode ? toggleSelected(asset.id) : onOpen(asset.id))}
            >
              <div className="asset-thumb">
                {selectMode ? (
                  <label className="card-check" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(asset.id)}
                      onChange={() => toggleSelected(asset.id)}
                    />
                  </label>
                ) : null}
                <img src={asset.previewUrl} alt={asset.name} loading="lazy" draggable={false} />
                <span className={`badge badge-kind is-${asset.kind}`}>{KIND_LABEL[asset.ext] || asset.ext}</span>
                {asset.duplicate ? (
                  <button
                    type="button"
                    className="badge badge-warn is-linkable"
                    title={`${asset.duplicate.name}（点击查看）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpDuplicate(asset.duplicate!);
                    }}
                  >
                    {asset.duplicate.type === 'exact' ? '重复' : '相似'}
                  </button>
                ) : null}
                {asset.processed ? <span className="badge badge-done">已处理</span> : null}
                <div className="asset-actions" onClick={(e) => e.stopPropagation()}>
                  {renderActions(asset)}
                </div>
              </div>
              <div className="asset-meta">
                <div className="asset-name" title={asset.name}>
                  {asset.name}
                </div>
                <div className="asset-sub">
                  <span className="asset-folder" title={asset.folder || UNGROUPED}>
                    <Icon name="folder" size={11} />
                    <span className="asset-folder-name">{asset.folder || UNGROUPED}</span>
                  </span>
                  <span className="asset-size">
                    {asset.width}×{asset.height} · {formatBytes(asset.size)}
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={!!renaming}
        title="重命名素材"
        subtitle="名称会自动规范为小写，空格转 -，只保留字母、数字与中文"
        width={460}
        onClose={() => setRenaming(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              取消
            </Button>
            <Button variant="primary" loading={working} onClick={() => void submitRename()}>
              保存名称
            </Button>
          </>
        }
      >
        <div className="name-edit">
          <label className="stack-field">
            <span>素材名称</span>
            <input
              autoFocus
              value={renaming?.value || ''}
              onChange={(e) => setRenaming((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitRename();
              }}
              spellCheck={false}
            />
          </label>
          <Button size="sm" icon="sparkles" onClick={() => void suggestName()}>
            推荐名字
          </Button>
        </div>
        {renamingCheck && !renamingCheck.available ? (
          <div className="field-warn">
            <Icon name="warning" size={14} />
            该名称已被占用，建议使用
            <button type="button" className="link-btn" onClick={() => setRenaming((prev) => (prev ? { ...prev, value: renamingCheck.suggested } : prev))}>
              {renamingCheck.suggested}
            </button>
          </div>
        ) : null}
        {renaming ? <p className="field-hint">当前文件名：{renaming.asset.originalName}</p> : null}
      </Modal>

      <Modal
        open={!!moving}
        title="移动到文件夹"
        subtitle="图标会按文件名前缀自动归类，也可以手动指定文件夹"
        width={440}
        onClose={() => setMoving(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setMoving(null)}>
              取消
            </Button>
            <Button variant="primary" loading={working} onClick={() => void submitMove()}>
              移动
            </Button>
          </>
        }
      >
        <label className="stack-field">
          <span>目标文件夹</span>
          <input
            autoFocus
            value={moving?.folder || ''}
            onChange={(e) => setMoving((prev) => (prev ? { ...prev, folder: e.target.value } : prev))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitMove();
            }}
            placeholder="输入文件夹名称，如 adobe"
            spellCheck={false}
          />
        </label>
        <div className="folder-suggest">
          {folders
            .filter(([name]) => name !== (moving?.asset.folder || UNGROUPED))
            .slice(0, 12)
            .map(([name]) => (
              <button
                key={name}
                type="button"
                className={`folder-chip ${moving?.folder === name ? 'is-active' : ''}`}
                onClick={() => setMoving((prev) => (prev ? { ...prev, folder: name } : prev))}
              >
                <Icon name="folder" size={12} />
                {name}
              </button>
            ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        title="删除素材"
        message={
          <>
            确定删除素材「<b>{deleting?.name}</b>」吗？素材原件与派生文件都会被删除，已发布的图标不受影响。
          </>
        }
        confirmLabel="删除"
        danger
        loading={working}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void submitDelete()}
      />

      <ConfirmDialog
        open={bulkDeleting}
        title="批量删除素材"
        message={
          <>
            确定删除已选中的 <b>{selected.size}</b> 个素材吗？素材原件与派生文件都会被删除，已发布的图标不受影响。
          </>
        }
        confirmLabel={`删除 ${selected.size} 个`}
        danger
        loading={working}
        onCancel={() => setBulkDeleting(false)}
        onConfirm={() => void submitBulkDelete()}
      />
    </div>
  );
}
