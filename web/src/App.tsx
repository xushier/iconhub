import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import type { Asset, Bootstrap, OutboxItem, RepoInfo } from './types';
import { Button, Icon, IconButton, Spinner, Tabs, Toaster, toast } from './ui';
import { applyAppearance, loadAppearance, saveAppearance, type Appearance } from './theme';
import Library from './components/Library';
import Editor from './components/Editor';
import ImportModal from './components/ImportModal';
import OutboxView from './components/OutboxView';
import RepoView from './components/RepoView';
import DuplicatesView from './components/DuplicatesView';
import SettingsModal from './components/SettingsModal';
import PublishDialog from './components/PublishDialog';
import Login from './components/Login';

type View = 'library' | 'outbox' | 'repo' | 'duplicates';
type AuthState =
  | { state: 'checking' }
  | { state: 'anon'; defaultCredentials: boolean }
  | { state: 'user'; username: string };

function basename(p: string) {
  const parts = String(p || '')
    .split(/[\\/]/)
    .filter(Boolean);
  return parts[parts.length - 1] || p;
}

function mergeAssets(prev: Asset[], incoming: Asset[]) {
  const map = new Map(prev.map((a) => [a.id, a]));
  for (const asset of incoming) map.set(asset.id, asset);
  return [...map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [error, setError] = useState('');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [git, setGit] = useState<Bootstrap['git']>(null);
  const [view, setView] = useState<View>('library');
  const [repoFocus, setRepoFocus] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ assetId: string; itemId?: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishIds, setPublishIds] = useState<string[]>([]);
  const [appearance, setAppearance] = useState<Appearance>(() => loadAppearance());
  const [auth, setAuth] = useState<AuthState>({ state: 'checking' });

  useEffect(() => {
    applyAppearance(appearance);
    saveAppearance(appearance);
  }, [appearance]);

  useEffect(() => {
    let alive = true;
    api
      .authStatus()
      .then((status) => {
        if (!alive) return;
        setAuth(
          status.authenticated
            ? { state: 'user', username: status.username || 'admin' }
            : { state: 'anon', defaultCredentials: status.defaultCredentials },
        );
      })
      .catch(() => {
        if (alive) setAuth({ state: 'anon', defaultCredentials: false });
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const handler = () => {
      setBoot(null);
      setEditing(null);
      setAuth({ state: 'anon', defaultCredentials: false });
    };
    window.addEventListener('auth-required', handler);
    return () => window.removeEventListener('auth-required', handler);
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await api.bootstrap();
      setBoot(data);
      setAssets(data.assets);
      setOutbox(data.outbox);
      setRepo(data.repo);
      setGit(data.git);
      setError('');
      return data;
    } catch (err) {
      setError((err as Error).message || '加载失败');
      return null;
    }
  }, []);

  useEffect(() => {
    if (auth.state === 'user') void load();
  }, [auth.state, load]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setBoot(null);
    setAssets([]);
    setOutbox([]);
    setRepo(null);
    setGit(null);
    setEditing(null);
    const status = await api.authStatus().catch(() => null);
    setAuth({ state: 'anon', defaultCredentials: status?.defaultCredentials ?? false });
  }, []);

  const refresh = useCallback(
    async (silent = true) => {
      try {
        const data = await api.bootstrap();
        setBoot(data);
        setAssets(data.assets);
        setOutbox(data.outbox);
        setRepo(data.repo);
        setGit(data.git);
        setError('');
      } catch (err) {
        if (!silent) toast((err as Error).message, 'error');
      }
    },
    [],
  );

  const staged = useMemo(() => outbox.filter((item) => item.status === 'staged'), [outbox]);
  const published = boot?.published || [];
  const editingAsset = editing ? assets.find((a) => a.id === editing.assetId) : undefined;
  const editingItem = editing?.itemId ? outbox.find((o) => o.id === editing.itemId) || null : null;

  const repoTotal = useMemo(() => {
    const counts = repo?.index?.counts || {};
    return (counts['border-radius'] || 0) + (counts.circle || 0) + (counts.svg || 0);
  }, [repo]);

  const openPublish = useCallback(
    (ids?: string[]) => {
      const list = (ids || staged.map((s) => s.id)).filter(Boolean);
      if (!list.length) {
        toast('待发布队列是空的，先把图标加入队列吧', 'info');
        return;
      }
      setPublishIds(list);
      setPublishOpen(true);
    },
    [staged],
  );

  if (auth.state === 'anon') {
    return (
      <>
        <Login
          defaultCredentials={auth.defaultCredentials}
          onSuccess={(username) => setAuth({ state: 'user', username })}
        />
        <Toaster />
      </>
    );
  }

  if (!boot) {
    return (
      <div className="boot">
        <div className="brand-mark brand-mark-lg">
          <Icon name="sparkles" size={26} />
        </div>
        <h1 className="boot-title">HD Icons Studio</h1>
        {error ? (
          <div className="boot-error">
            <p>{error}</p>
            <Button icon="refresh" onClick={() => void load()}>
              重新连接
            </Button>
          </div>
        ) : (
          <Spinner label="正在加载工作台…" />
        )}
      </div>
    );
  }

  if (editing && editingAsset) {
    return (
      <>
        <Editor
          key={`${editingAsset.id}:${editing.itemId || ''}`}
          asset={editingAsset}
          assets={assets}
          outbox={outbox}
          initialItem={editingItem}
          onBack={() => {
            setEditing(null);
            void refresh();
          }}
          onSelectAsset={(id) => setEditing({ assetId: id })}
          onSaved={() => {
            void refresh();
          }}
          onOpenOutbox={() => {
            setEditing(null);
            setView('outbox');
            void refresh();
          }}
          onUpdateAsset={(asset) => setAssets((prev) => mergeAssets(prev, [asset]))}
        />
        <Toaster />
      </>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Icon name="sparkles" size={17} />
          </div>
          <div className="brand-text">
            <strong>HD Icons</strong>
            <span>Studio</span>
          </div>
          <span className="brand-version" title="当前版本">
            v{boot.version}
          </span>
        </div>

        <Tabs
          className="nav-tabs"
          ariaLabel="主导航"
          value={view}
          onChange={(next) => setView(next)}
          options={[
            { value: 'library', label: '素材库', icon: 'image', count: assets.length },
            { value: 'outbox', label: '待发布', icon: 'layers', count: staged.length, accent: staged.length > 0 },
            { value: 'repo', label: '项目', icon: 'folder', count: repoTotal },
            { value: 'duplicates', label: '查重', icon: 'copy' },
          ]}
        />

        <div className="topbar-right">
          <div className={`repo-chip ${repo?.exists ? 'is-ok' : 'is-warn'}`} title={repo?.path || '尚未配置项目路径'}>
            <span className="dot" />
            <span className="repo-name">{repo?.exists ? basename(repo.path) : '未配置项目'}</span>
            {repo?.exists ? <em>{repoTotal} 个图标</em> : null}
          </div>
          {git?.isGit ? (
            <div className="repo-chip is-ghost" title={git.remote || '本地仓库'}>
              <Icon name="git" size={13} />
              <span>{git.branch || 'main'}</span>
              {git.dirty ? <em className="is-warn-text">未提交</em> : null}
            </div>
          ) : null}
          <div className="topbar-actions">
            <IconButton
              icon={appearance.mode === 'dark' ? 'sun' : 'moon'}
              label={appearance.mode === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
              onClick={() =>
                setAppearance((prev) => ({ ...prev, mode: prev.mode === 'dark' ? 'light' : 'dark' }))
              }
            />
            <Button icon="upload" onClick={() => setImportOpen(true)}>
              导入素材
            </Button>
            <Button variant="primary" icon="git" onClick={() => openPublish()}>
              发布{staged.length ? ` ${staged.length}` : ''}
            </Button>
            <IconButton icon="logout" label="退出登录" onClick={() => void logout()} />
            <IconButton icon="settings" label="设置" onClick={() => setSettingsOpen(true)} />
          </div>
        </div>
      </header>

      <main className="page">
        {view === 'library' ? (
          <Library
            assets={assets}
            stagedCount={staged.length}
            onOpen={(id) => setEditing({ assetId: id })}
            onOpenRepo={(rel) => {
              setRepoFocus(rel || null);
              setView('repo');
            }}
            onImport={() => setImportOpen(true)}
            onDelete={async (asset) => {
              await api.deleteAsset(asset.id);
              setAssets((prev) => prev.filter((a) => a.id !== asset.id));
              toast(`已删除素材「${asset.name}」`, 'success');
            }}
            onRename={async (asset, name) => {
              const updated = await api.patchAsset(asset.id, { name });
              setAssets((prev) => mergeAssets(prev, [updated]));
              toast('名称已更新', 'success');
            }}
            onMove={async (asset, folder) => {
              const updated = await api.patchAsset(asset.id, { folder });
              setAssets((prev) => mergeAssets(prev, [updated]));
              toast(`已移动到「${updated.folder}」`, 'success');
            }}
            onProcessed={async (asset, processed) => {
              const updated = await api.patchAsset(asset.id, { processed });
              setAssets((prev) => mergeAssets(prev, [updated]));
            }}
          />
        ) : null}

        {view === 'outbox' ? (
          <OutboxView
            items={outbox}
            published={published}
            config={boot.config}
            repo={repo}
            onPublish={openPublish}
            onEdit={(item) => setEditing({ assetId: item.assetId, itemId: item.id })}
            onDelete={async (id) => {
              await api.deleteOutbox(id);
              setOutbox((prev) => prev.filter((item) => item.id !== id));
              toast('已从队列移除', 'success');
            }}
            onBackToLibrary={() => setView('library')}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : null}

        {view === 'repo' ? (
          <RepoView
            repo={repo}
            git={git}
            focusRel={repoFocus}
            onFocusApplied={() => setRepoFocus(null)}
            onOpenSettings={() => setSettingsOpen(true)}
            onChanged={async () => {
              await refresh();
            }}
          />
        ) : null}

        {view === 'duplicates' ? (
          <DuplicatesView
            onOpen={(id) => setEditing({ assetId: id })}
            onDelete={async (id) => {
              await api.deleteAsset(id);
              setAssets((prev) => prev.filter((a) => a.id !== id));
              toast('已删除素材', 'success');
            }}
            onDeleteRepo={async (rel) => {
              await api.deleteRepo(rel);
              await refresh();
            }}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : null}
      </main>

      <ImportModal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          void refresh();
        }}
        onImported={(list) => {
          setAssets((prev) => mergeAssets(prev, list));
        }}
        onOpenAsset={(id) => {
          setImportOpen(false);
          setEditing({ assetId: id });
        }}
      />

      <SettingsModal
        open={settingsOpen}
        config={boot.config}
        repo={repo}
        version={boot.version}
        changelog={boot.changelog}
        appearance={appearance}
        onAppearanceChange={setAppearance}
        onClose={() => setSettingsOpen(false)}
        onSaved={async () => {
          await refresh();
        }}
      />

      <PublishDialog
        open={publishOpen}
        items={outbox.filter((item) => publishIds.includes(item.id))}
        config={boot.config}
        onClose={() => setPublishOpen(false)}
        onDone={async () => {
          await refresh();
        }}
      />

      <Toaster />
    </div>
  );
}
