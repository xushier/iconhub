import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bootstrap, JobInfo, RepoFile, RepoFilesResponse, RepoInfo, RepoTaskSummary } from '../types';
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

type TaskLog = { level: string; text: string };

type TaskState = {
  id: string;
  kind: string;
  status: JobInfo['status'];
  logs: TaskLog[];
  error: string;
  summary: RepoTaskSummary | null;
};

const TASK_TITLE: Record<string, string> = {
  'repo-pull': '拉取项目更新',
  'repo-build': '重建 README 与合图',
  'repo-push': '推送全部更改',
};

function taskTitle(kind: string) {
  return TASK_TITLE[kind] || '仓库任务';
}

function taskDoneText(kind: string, summary: RepoTaskSummary | null) {
  if (kind === 'repo-build') {
    return `重建完成 · ${summary?.total ?? 0} 个图标 · ${summary?.sheets ?? 0} 张预览图`;
  }
  if (kind === 'repo-pull') {
    return summary?.cloned ? '文件夹为空，已自动克隆项目' : '项目已更新到最新';
  }
  if (kind === 'repo-push') {
    return summary?.changed
      ? `已更新合图 / README / icons.json，提交 ${summary.changed} 个变更并推送完成`
      : '没有新的变更，已确认远程为最新';
  }
  return '任务执行完成';
}

function TaskLogs({ logs, running }: { logs: TaskLog[]; running?: boolean }) {
  if (!logs.length && !running) return null;
  return (
    <div className="log-console is-short">
      {logs.map((entry, index) => (
        <div key={index} className={`log-line is-${entry.level}`}>
          <span className="log-message">{entry.text}</span>
        </div>
      ))}
      {running ? <div className="log-line is-pending">…</div> : null}
    </div>
  );
}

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
  const [task, setTask] = useState<TaskState | null>(null);
  const [taskModal, setTaskModal] = useState(false);
  const taskSourceRef = useRef<EventSource | null>(null);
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

  // 刷新页面或重新进入项目页时，恢复仍在后台执行的拉取 / 重建 / 推送任务
  useEffect(() => {
    let alive = true;
    api
      .jobs('repo')
      .then((list) => {
        if (!alive) return;
        const running = list.find((job) => job.status === 'running');
        if (running) attachTask(running.id, running.kind);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      taskSourceRef.current?.close();
      taskSourceRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  function attachTask(jobId: string, kind: string) {
    taskSourceRef.current?.close();
    setTask({ id: jobId, kind, status: 'running', logs: [], error: '', summary: null });
    const source = new EventSource(api.jobStream(jobId));
    taskSourceRef.current = source;
    source.onmessage = (event) => {
      const data = JSON.parse(event.data) as {
        level?: string;
        message?: string;
        done?: boolean;
        status?: string;
        error?: string;
        summary?: RepoTaskSummary | null;
      };
      if (data.done) {
        source.close();
        taskSourceRef.current = null;
        const ok = data.status === 'success';
        setTask((prev) =>
          prev && prev.id === jobId
            ? {
                ...prev,
                status: ok ? 'success' : 'error',
                error: data.error || '',
                summary: data.summary || null,
              }
            : prev,
        );
        if (ok) {
          toast(taskDoneText(kind, data.summary || null), 'success');
          void refreshAll();
        } else {
          toast(data.error || '任务执行失败', 'error');
        }
        return;
      }
      setTask((prev) =>
        prev && prev.id === jobId
          ? { ...prev, logs: [...prev.logs, { level: data.level || 'info', text: data.message || '' }] }
          : prev,
      );
    };
    source.onerror = () => {
      source.close();
      taskSourceRef.current = null;
      void syncTask(jobId);
    };
  }

  async function syncTask(jobId: string) {
    try {
      const info = await api.jobInfo(jobId);
      setTask((prev) =>
        prev && prev.id === jobId
          ? {
              ...prev,
              status: info.status,
              error: info.error || '',
              summary: (info.summary as RepoTaskSummary) || null,
              logs: info.logs?.length
                ? info.logs.map((entry) => ({ level: entry.level, text: entry.message }))
                : prev.logs,
            }
          : prev,
      );
      if (info.status !== 'running') {
        if (info.status === 'success') {
          toast(taskDoneText(info.kind, (info.summary as RepoTaskSummary) || null), 'success');
        } else {
          toast(info.error || '任务执行失败', 'error');
        }
        await refreshAll();
      }
    } catch {
      /* 服务重启后旧任务会丢失，保持现状即可 */
    }
  }

  async function runBuild() {
    try {
      const { jobId } = await api.startRepoBuild();
      attachTask(jobId, 'repo-build');
      setTaskModal(true);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function pullLatest() {
    try {
      const { jobId } = await api.startRepoPull(true);
      attachTask(jobId, 'repo-pull');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function submitCommit() {
    if (!committing) return;
    try {
      const { jobId } = await api.startRepoPush(
        committing.message.trim() || 'chore(icons): update icons',
      );
      attachTask(jobId, 'repo-push');
    } catch (err) {
      toast((err as Error).message, 'error');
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

  const busy = task?.status === 'running';
  const busyKind = busy ? task?.kind : '';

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
          <Button
            icon="download"
            loading={busyKind === 'repo-pull'}
            disabled={busy}
            onClick={() => void pullLatest()}
          >
            拉取更新
          </Button>
          <Button
            icon="layers"
            loading={busyKind === 'repo-build'}
            disabled={busy}
            onClick={() => void runBuild()}
          >
            重建 README 与合图
          </Button>
          <Button
            variant="primary"
            icon="upload"
            disabled={busy}
            onClick={() => setCommitting({ message: 'chore(icons): update icons' })}
          >
            推送全部更改
          </Button>
        </div>
      </div>

      {task ? (
        <div className={`repo-task is-${task.status}`}>
          <span className="repo-task-icon">
            <Icon name={task.status === 'success' ? 'check' : task.status === 'error' ? 'warning' : 'refresh'} size={14} />
          </span>
          <div className="repo-task-main">
            <b>{taskTitle(task.kind)}</b>
            <span>
              {task.status === 'running'
                ? '后台执行中，可刷新或切换页面，任务不会中断'
                : task.status === 'success'
                  ? taskDoneText(task.kind, task.summary)
                  : task.error || '执行失败'}
            </span>
          </div>
          <Button size="sm" onClick={() => setTaskModal(true)}>
            查看日志
          </Button>
        </div>
      ) : null}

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
        subtitle="后台自动更新合图与 README、重写 icons.json，然后提交并推送到 GitHub"
        width={560}
        onClose={() => setCommitting(null)}
        footer={
          <>
            <div className="modal-foot-hint">
              {task?.kind === 'repo-push' && task.status === 'running'
                ? '正在后台构建并推送，可关闭此窗口，任务会继续执行'
                : null}
              {task?.kind === 'repo-push' && task.status === 'success' ? '已推送完成' : null}
              {task?.kind === 'repo-push' && task.status === 'error' ? '推送失败' : null}
            </div>
            <Button variant="ghost" onClick={() => setCommitting(null)}>
              关闭
            </Button>
            <Button
              variant="primary"
              loading={busyKind === 'repo-push'}
              disabled={busy}
              onClick={() => void submitCommit()}
            >
              {busyKind === 'repo-push'
                ? '推送中…'
                : task?.kind === 'repo-push' && task.status !== 'running'
                  ? '重新推送'
                  : '开始推送'}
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
            disabled={busy}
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
        {task?.kind === 'repo-push' ? <TaskLogs logs={task.logs} running={task.status === 'running'} /> : null}
        {task?.kind === 'repo-push' && task.status === 'error' ? (
          <div className="inline-warning">
            <Icon name="warning" size={13} /> {task.error || '推送失败'}
          </div>
        ) : null}
        {task?.kind === 'repo-push' && task.status === 'success' ? (
          <div className="log-line is-ok">✓ 已推送到 GitHub，本地项目已是最新</div>
        ) : null}
      </Modal>

      <Modal
        open={taskModal}
        title={task ? taskTitle(task.kind) : '任务日志'}
        subtitle={
          !task
            ? ''
            : task.status === 'running'
              ? '后台执行中，可刷新或关闭页面，任务会继续执行'
              : task.status === 'success'
                ? taskDoneText(task.kind, task.summary)
                : task.error || '执行失败'
        }
        width={620}
        onClose={() => setTaskModal(false)}
        footer={
          <Button variant="primary" onClick={() => setTaskModal(false)}>
            关闭
          </Button>
        }
      >
        {task?.status === 'success' && task.kind === 'repo-build' && task.summary ? (
          <div className="publish-result-grid">
            <div>
              <b>{task.summary.total ?? 0}</b>
              <span>个图标</span>
            </div>
            <div>
              <b>{task.summary.sheets ?? 0}</b>
              <span>张预览图</span>
            </div>
            <div>
              <b>{task.summary.durationMs ?? 0}ms</b>
              <span>耗时</span>
            </div>
          </div>
        ) : null}
        {task?.status === 'error' ? (
          <div className="inline-warning">
            <Icon name="warning" size={13} /> {task.error || '执行失败'}
          </div>
        ) : null}
        <TaskLogs logs={task?.logs || []} running={task?.status === 'running'} />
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
