import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bootstrap, RepoFile, RepoFilesResponse, RepoInfo } from '../types';
import { api } from '../api';
import {
  Button,
  ConfirmDialog,
  Icon,
  IconButton,
  Modal,
  Segmented,
  SelectMenu,
  toast,
} from '../ui';
import { formatBytes } from '../design';

type CategoryFilter = 'all' | 'border-radius' | 'circle' | 'svg';
const ALL_FOLDERS = '__all__';
const UNGROUPED = '未分组';
const PAGE_SIZE = 48;
const VIEW_KEY = 'hd-icons-repo-view';
type ViewMode = 'grid' | 'compact' | 'list';
const CATEGORY_LABEL: Record<string, string> = {
  'border-radius': '圆角矩形',
  circle: '圆形',
  svg: '矢量',
  all: '全部',
};

/** 缩略图进入视口附近才真正加载，避免一次拉取上百张图 */
function LazyThumb({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <img
      ref={ref}
      className={visible ? '' : 'is-pending'}
      src={visible ? src : undefined}
      alt={alt}
      loading="lazy"
      draggable={false}
    />
  );
}

export default function RepoView({
  repo,
  git,
  focusRel,
  onFocusApplied,
  onOpenSettings,
  onChanged,
}: {
  repo: RepoInfo | null;
  git: Bootstrap['git'];
  focusRel?: string | null;
  onFocusApplied?: () => void;
  onOpenSettings: () => void;
  onChanged: () => Promise<void>;
}) {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [folder, setFolder] = useState<string>(ALL_FOLDERS);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<RepoFilesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState('');
  const [renaming, setRenaming] = useState<{ file: RepoFile; value: string } | null>(null);
  const [moving, setMoving] = useState<{ file: RepoFile; category: string } | null>(null);
  const [deleting, setDeleting] = useState<RepoFile | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [committing, setCommitting] = useState<{ message: string } | null>(null);
  const [pushLogs, setPushLogs] = useState<Array<{ level: string; text: string }>>([]);
  const [pushState, setPushState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [pushError, setPushError] = useState('');
  const [buildResult, setBuildResult] = useState<{
    title: string;
    logs: Array<{ level: string; text: string }>;
    error?: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'grid' || saved === 'compact' || saved === 'list' ? saved : 'grid';
  });

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, viewMode);
  }, [viewMode]);

  // 从素材库点击「重复/相似」时，跳到项目页并直接定位到对应文件
  useEffect(() => {
    if (!focusRel) return;
    const base = focusRel.split('/').pop()?.replace(/\.[^.]+$/, '') || '';
    setCategory('all');
    setFolder(ALL_FOLDERS);
    setSearch(base);
    onFocusApplied?.();
  }, [focusRel, onFocusApplied]);

  const load = useCallback(async () => {
    if (!repo?.exists) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.repoFiles(category);
      setData(res);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [category, repo?.exists]);

  useEffect(() => {
    void load();
  }, [load]);

  // 发布或推送后索引会变化，重新拉取文件列表，避免还看到旧图标
  useEffect(() => {
    if (!repo?.exists) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo?.index?.updatedAt]);

  useEffect(() => {
    setFolder(ALL_FOLDERS);
  }, [category]);

  const folders = useMemo(() => {
    if (!data) return [] as Array<[string, number]>;
    return Object.entries(data.folders).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [data]);

  const files = useMemo(() => {
    if (!data) return [] as RepoFile[];
    const q = search.trim().toLowerCase();
    return data.files.filter((file) => {
      if (folder !== ALL_FOLDERS && file.folder !== folder) return false;
      if (!q) return true;
      return file.base.toLowerCase().includes(q);
    });
  }, [data, folder, search]);

  const totalPages = Math.max(1, Math.ceil(files.length / PAGE_SIZE));
  const pageFiles = useMemo(
    () => files.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [files, page],
  );

  useEffect(() => {
    setPage(1);
  }, [category, folder, search]);

  useEffect(() => {
    setPage((current) => Math.min(current, totalPages));
  }, [totalPages]);

  const counts = data?.counts || repo?.index?.counts || {};
  const total =
    Number(counts['border-radius'] || 0) + Number(counts.circle || 0) + Number(counts.svg || 0);

  useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const valid = new Set(files.map((file) => file.rel));
      const next = new Set<string>();
      for (const rel of prev) if (valid.has(rel)) next.add(rel);
      return next.size === prev.size ? prev : next;
    });
  }, [files]);

  const allPageSelected = pageFiles.length > 0 && pageFiles.every((file) => selected.has(file.rel));

  function toggleSelected(rel: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) next.delete(rel);
      else next.add(rel);
      return next;
    });
  }

  function toggleSelectPage() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pageFiles.forEach((file) => next.delete(file.rel));
      else pageFiles.forEach((file) => next.add(file.rel));
      return next;
    });
  }

  async function submitBulkDelete() {
    const targets = files.filter((file) => selected.has(file.rel));
    if (!targets.length) return;
    setWorking('bulk-delete');
    let done = 0;
    let failed = 0;
    for (const file of targets) {
      try {
        await api.deleteRepo(file.rel);
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setWorking('');
    setBulkDeleting(false);
    setSelectMode(false);
    setSelected(new Set());
    toast(
      failed ? `已删除 ${done} 个文件，${failed} 个失败` : `已删除 ${done} 个项目文件`,
      failed ? 'error' : 'success',
    );
    await refreshAll();
  }

  async function refreshAll() {
    await load();
    await onChanged();
  }

  async function submitRename() {
    if (!renaming) return;
    setWorking('rename');
    try {
      await api.renameRepo(renaming.file.rel, renaming.value.trim());
      toast('文件已重命名', 'success');
      setRenaming(null);
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function submitMove() {
    if (!moving) return;
    setWorking('move');
    try {
      const res = await api.moveRepo(moving.file.rel, moving.category);
      toast(`已移动到「${CATEGORY_LABEL[res.category] || res.category}」`, 'success');
      setMoving(null);
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function submitDelete() {
    if (!deleting) return;
    setWorking('delete');
    try {
      await api.deleteRepo(deleting.rel);
      toast('文件已删除', 'success');
      setDeleting(null);
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function runBuild() {
    setWorking('build');
    try {
      const res = await api.buildRepo();
      const title = `构建完成 · ${res.total} 个图标 · ${res.sheets.length} 张合图 · ${res.durationMs}ms`;
      setBuildResult({ title, logs: res.logs || [] });
      toast(title, 'success');
      await refreshAll();
    } catch (err) {
      const message = (err as Error).message;
      setBuildResult({ title: '构建失败', logs: [], error: message });
      toast(message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function pullLatest() {
    setWorking('pull');
    try {
      const res = await api.prepareRepo(true);
      toast(res.cloned ? '文件夹为空，已自动克隆项目' : '项目已更新到最新', 'success');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function submitCommit() {
    if (!committing) return;
    setWorking('commit');
    setPushState('running');
    setPushLogs([]);
    setPushError('');
    try {
      const res = await api.pushRepo(committing.message.trim() || 'chore(icons): update icons');
      setPushLogs(res.logs || []);
      if (res.ok === false || res.error) {
        setPushState('error');
        setPushError(res.error || '推送失败');
        toast(res.error || '推送失败', 'error');
        await refreshAll();
        return;
      }
      setPushState('done');
      toast(
        res.changed
          ? `已更新合图 / README / icons.json，提交 ${res.changed} 个变更并推送到 GitHub`
          : '没有新的变更，已同步远程状态',
        'success',
      );
      await refreshAll();
    } catch (err) {
      setPushState('error');
      setPushError((err as Error).message);
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  function renderFileActions(file: RepoFile) {
    return (
      <>
        <a className="asset-action" title="下载" href={file.downloadUrl} download onClick={(e) => e.stopPropagation()}>
          <Icon name="download" size={14} />
        </a>
        <button
          type="button"
          className="asset-action"
          title="重命名"
          onClick={(e) => {
            e.stopPropagation();
            setRenaming({ file, value: file.base });
          }}
        >
          <Icon name="pencil" size={14} />
        </button>
        <button
          type="button"
          className="asset-action"
          title="移动到其他分类"
          onClick={(e) => {
            e.stopPropagation();
            setMoving({ file, category: file.cat });
          }}
        >
          <Icon name="move" size={14} />
        </button>
        <button
          type="button"
          className="asset-action is-danger"
          title="删除"
          onClick={(e) => {
            e.stopPropagation();
            setDeleting(file);
          }}
        >
          <Icon name="trash" size={14} />
        </button>
      </>
    );
  }

  if (!repo?.exists) {
    return (
      <div className="view">
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="folder" size={26} />
          </div>
          <h2>还没有连接项目仓库</h2>
          <p>在设置中填写 GitHub 仓库地址与本地文件夹；文件夹为空时会自动克隆，之后就能在这里管理已发布的文件。</p>
          <Button variant="primary" icon="settings" onClick={onOpenSettings}>
            去设置 GitHub 项目
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>项目文件</h1>
          <p>
            {repo.path} · {total} 个图标
            {git?.dirty ? ' · 有未推送变更' : ''}
          </p>
        </div>
        <div className="page-head-actions">
          <div className="search-box">
            <Icon name="search" size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名…"
              spellCheck={false}
            />
            {search ? <IconButton icon="x" label="清空" onClick={() => setSearch('')} /> : null}
          </div>
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid' as const, label: '标准', icon: 'grid' },
              { value: 'compact' as const, label: '紧凑', icon: 'gridSmall' },
              { value: 'list' as const, label: '列表', icon: 'list' },
            ]}
          />
          <Button icon="download" loading={working === 'pull'} onClick={() => void pullLatest()}>
            拉取更新
          </Button>
          <Button icon="layers" loading={working === 'build'} onClick={() => void runBuild()}>
            重建 README 与合图
          </Button>
          <Button
            variant="primary"
            icon="upload"
            onClick={() => {
              setPushLogs([]);
              setPushState('idle');
              setPushError('');
              setCommitting({ message: 'chore(icons): update icons' });
            }}
          >
            推送全部更改
          </Button>
        </div>
      </div>

      <div className="repo-filter">
        <Segmented
          value={category}
          onChange={setCategory}
          options={[
            { value: 'all', label: '全部', count: total },
            {
              value: 'border-radius',
              label: '圆角矩形',
              count: Number(counts['border-radius'] || 0),
            },
            { value: 'circle', label: '圆形', count: Number(counts.circle || 0) },
            { value: 'svg', label: '矢量', count: Number(counts.svg || 0) },
          ]}
        />
        <SelectMenu
          icon="folder"
          title="按文件夹筛选"
          value={folder}
          options={[
            { value: ALL_FOLDERS, label: '全部文件夹', count: data?.files.length || 0 },
            ...folders.map(([name, count]) => ({ value: name, label: name, count })),
          ]}
          onChange={setFolder}
        />
      </div>

      {files.length > 0 || selectMode ? (
        <div className={`bulk-bar ${selectMode ? 'is-active' : ''}`}>
          {selectMode ? (
            <label className="check-row">
              <input type="checkbox" checked={allPageSelected} onChange={toggleSelectPage} />
              <span>{selected.size ? `已选 ${selected.size} 个文件` : `全选本页 ${pageFiles.length} 个`}</span>
            </label>
          ) : (
            <span className="bulk-hint">共 {files.length} 个项目文件 · 勾选后可批量删除</span>
          )}
          <div className="bulk-actions">
            {selectMode ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSelectMode(false);
                    setSelected(new Set());
                  }}
                >
                  取消选择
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

      {loading ? (
        <div className="empty-state is-compact">
          <p>正在读取项目文件…</p>
        </div>
      ) : files.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="folder" size={26} />
          </div>
          <h2>{data?.files.length ? '没有匹配的文件' : '这个分类还没有文件'}</h2>
          <p>在编辑器里发布图标后，文件会累积到三个分类目录，可在这里统一推送到 GitHub。</p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="asset-list repo-list">
          {pageFiles.map((file) => (
            <article
              key={file.rel}
              className={`asset-row ${selectMode ? 'is-selecting' : ''} ${selected.has(file.rel) ? 'is-selected' : ''}`}
              onClick={() => (selectMode ? toggleSelected(file.rel) : undefined)}
            >
              {selectMode ? (
                <label className="row-check" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(file.rel)}
                    onChange={() => toggleSelected(file.rel)}
                  />
                </label>
              ) : null}
              <div className="asset-row-thumb">
                <LazyThumb src={file.thumbUrl} alt={file.base} />
              </div>
              <div className="asset-row-main">
                <b title={file.rel}>{file.base}</b>
                <span>
                  {CATEGORY_LABEL[file.cat] || file.cat} · {file.ext.toUpperCase()}
                </span>
              </div>
              <span className="asset-row-folder" title="文件夹所在分类">
                <Icon name="folder" size={12} />
                {file.folder || UNGROUPED}
              </span>
              <span className="asset-row-size">{formatBytes(file.size)}</span>
              <span className="asset-row-tag">
                <span className="row-badge">{file.ext.toUpperCase()}</span>
              </span>
              <div className="asset-row-actions">{renderFileActions(file)}</div>
            </article>
          ))}
        </div>
      ) : (
        <div className={`repo-grid ${viewMode === 'compact' ? 'is-compact' : ''}`}>
          {pageFiles.map((file) => (
            <article
              key={file.rel}
              className={`repo-card ${selectMode ? 'is-selecting' : ''} ${selected.has(file.rel) ? 'is-selected' : ''}`}
              onClick={() => (selectMode ? toggleSelected(file.rel) : undefined)}
            >
              <div className="repo-thumb">
                {selectMode ? (
                  <label className="card-check" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(file.rel)}
                      onChange={() => toggleSelected(file.rel)}
                    />
                  </label>
                ) : null}
                <LazyThumb src={file.thumbUrl} alt={file.base} />
                <span className="badge badge-kind is-repo">{file.ext.toUpperCase()}</span>
                <span className="badge badge-cat">{CATEGORY_LABEL[file.cat] || file.cat}</span>
                <div className="asset-actions">{renderFileActions(file)}</div>
              </div>
              <div className="asset-meta">
                <div className="asset-name" title={file.rel}>
                  {file.base}
                </div>
                <div className="asset-sub">
                  <span className="asset-folder" title={file.folder || UNGROUPED}>
                    <Icon name="folder" size={11} />
                    <span className="asset-folder-name">{file.folder || UNGROUPED}</span>
                  </span>
                  <span className="asset-size">{formatBytes(file.size)}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {files.length > 0 ? (
        <div className="repo-pager">
          <span>
            共 {files.length} 个 · 第 {page} / {totalPages} 页
          </span>
          <div className="repo-pager-actions">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              上一页
            </Button>
            <Button
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={!!renaming}
        title="重命名项目文件"
        subtitle="直接修改仓库中的文件名，SVG 与 PNG 都支持"
        width={460}
        onClose={() => setRenaming(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={working === 'rename'}
              onClick={() => void submitRename()}
            >
              保存名称
            </Button>
          </>
        }
      >
        <label className="stack-field">
          <span>文件名</span>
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
        {renaming ? <p className="field-hint">原路径：{renaming.file.rel}</p> : null}
      </Modal>

      <Modal
        open={!!moving}
        title="移动项目文件"
        subtitle="可在圆角矩形、圆形、矢量目录之间移动"
        width={440}
        onClose={() => setMoving(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setMoving(null)}>
              取消
            </Button>
            <Button variant="primary" loading={working === 'move'} onClick={() => void submitMove()}>
              移动
            </Button>
          </>
        }
      >
        <div className="stack-field">
          <span>目标分类</span>
          <div className="folder-suggest">
            {(['border-radius', 'circle', 'svg'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                className={`folder-chip ${moving?.category === cat ? 'is-active' : ''}`}
                onClick={() => setMoving((prev) => (prev ? { ...prev, category: cat } : prev))}
              >
                <Icon name="folder" size={12} />
                {CATEGORY_LABEL[cat]}
              </button>
            ))}
          </div>
        </div>
        {moving ? <p className="field-hint">当前：{CATEGORY_LABEL[moving.file.cat] || moving.file.cat}</p> : null}
      </Modal>

      <Modal
        open={!!committing}
        title="推送全部更改"
        subtitle="自动更新合图与 README、重写 icons.json，然后提交并推送到 GitHub"
        width={560}
        onClose={() => {
          if (working === 'commit') return;
          setCommitting(null);
          setPushState('idle');
        }}
        footer={
          <>
            <div className="modal-foot-hint">
              {pushState === 'running' ? '正在构建并推送，请稍候…' : null}
              {pushState === 'done' ? '已推送完成' : null}
              {pushState === 'error' ? '推送失败' : null}
            </div>
            <Button
              variant="ghost"
              disabled={working === 'commit'}
              onClick={() => {
                setCommitting(null);
                setPushState('idle');
              }}
            >
              {pushState === 'done' ? '完成' : '取消'}
            </Button>
            <Button variant="primary" loading={working === 'commit'} onClick={() => void submitCommit()}>
              {pushState === 'done' || pushState === 'error' ? '重新推送' : '推送'}
            </Button>
          </>
        }
      >
        <label className="stack-field">
          <span>提交信息</span>
          <input
            autoFocus
            value={committing?.message || ''}
            onChange={(e) => setCommitting((prev) => (prev ? { ...prev, message: e.target.value } : prev))}
            spellCheck={false}
          />
        </label>
        <div className="push-plan">
          <span>
            <Icon name="layers" size={13} /> 重新生成三张分类合图并压缩
          </span>
          <span>
            <Icon name="image" size={13} /> 重写 README 图标预览块
          </span>
          <span>
            <Icon name="copy" size={13} /> 生成 icons.json 图标清单
          </span>
          <span>
            <Icon name="git" size={13} /> 提交并推送到 GitHub，完成后自动刷新本地索引
          </span>
        </div>
        {pushLogs.length || pushState !== 'idle' ? (
          <div className="log-console is-short">
            {pushLogs.map((entry, index) => (
              <div key={index} className={`log-line is-${entry.level}`}>
                <span className="log-message">{entry.text}</span>
              </div>
            ))}
            {pushState === 'running' ? <div className="log-line is-pending">…</div> : null}
            {pushState === 'done' ? (
              <div className="log-line is-ok">✓ 已推送到 GitHub，本地项目已是最新</div>
            ) : null}
            {pushState === 'error' ? (
              <div className="log-line is-error">✕ {pushError || '推送失败'}</div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!buildResult}
        title="重建 README 与合图"
        subtitle={buildResult?.title}
        width={560}
        onClose={() => setBuildResult(null)}
        footer={
          <Button variant="primary" onClick={() => setBuildResult(null)}>
            关闭
          </Button>
        }
      >
        {buildResult?.error ? (
          <div className="inline-warning">
            <Icon name="warning" size={13} /> {buildResult.error}
          </div>
        ) : null}
        {buildResult?.logs.length ? (
          <div className="log-console is-short">
            {buildResult.logs.map((entry, index) => (
              <div key={index} className={`log-line is-${entry.level}`}>
                <span className="log-message">{entry.text}</span>
              </div>
            ))}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        title="删除项目文件"
        message={
          <>
            确定删除「<b>{deleting?.base}</b>」吗？该操作会直接删除仓库中的文件，之后可重新构建 README。
          </>
        }
        confirmLabel="删除"
        danger
        loading={working === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void submitDelete()}
      />

      <ConfirmDialog
        open={bulkDeleting}
        title="批量删除项目文件"
        message={
          <>
            确定删除已选中的 <b>{selected.size}</b> 个项目文件吗？文件会从本地仓库移除，推送后远程也会同步删除。
          </>
        }
        confirmLabel={`删除 ${selected.size} 个`}
        danger
        loading={working === 'bulk-delete'}
        onCancel={() => setBulkDeleting(false)}
        onConfirm={() => void submitBulkDelete()}
      />
    </div>
  );
}
