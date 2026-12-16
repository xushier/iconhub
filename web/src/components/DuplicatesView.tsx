import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Asset, DuplicatesResponse } from '../types';
import { Button, ConfirmDialog, Icon, IconButton, Modal, Spinner, toast } from '../ui';

type PreviewRepo = { rel: string; name: string; thumbUrl: string };

type PreviewState = { asset?: Asset; repo?: PreviewRepo };

type ConfirmState = {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  action: () => Promise<void>;
};

function AssetTile({
  asset,
  badge,
  onPreview,
  onOpen,
  onDelete,
}: {
  asset: Asset;
  badge?: string;
  onPreview: () => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="dup-tile">
      <button type="button" className="dup-tile-thumb" onClick={onPreview} title="点击预览大图">
        <img src={asset.previewUrl} alt={asset.name} loading="lazy" />
        {badge ? <span className="dup-tile-badge">{badge}</span> : null}
      </button>
      <div className="dup-tile-meta">
        <b title={asset.name}>{asset.name}</b>
        <span>
          {asset.ext.toUpperCase()} · {asset.width}×{asset.height} ·{' '}
          {new Date(asset.createdAt).toLocaleDateString('zh-CN')}
        </span>
      </div>
      <div className="dup-tile-actions">
        <IconButton icon="eye" label="预览" onClick={onPreview} />
        <IconButton icon="palette" label="打开编辑器" onClick={onOpen} />
        <IconButton icon="trash" label="删除素材" onClick={onDelete} />
      </div>
    </div>
  );
}

function RepoTile({
  repo,
  badge,
  onPreview,
  onDelete,
}: {
  repo: PreviewRepo;
  badge: string;
  onPreview: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="dup-tile is-repo">
      <button type="button" className="dup-tile-thumb" onClick={onPreview} title="点击预览大图">
        <img src={repo.thumbUrl} alt={repo.name} loading="lazy" />
        <span className="dup-tile-badge is-repo">{badge}</span>
      </button>
      <div className="dup-tile-meta">
        <b title={repo.name}>{repo.name}</b>
        <span title={repo.rel}>{repo.rel}</span>
      </div>
      <div className="dup-tile-actions">
        <IconButton icon="eye" label="预览" onClick={onPreview} />
        <a
          className="icon-btn"
          title="下载项目文件"
          href={`/api/repo/file?rel=${encodeURIComponent(repo.rel)}&download=1`}
          download
        >
          <Icon name="download" size={17} />
        </a>
        <IconButton icon="trash" label="删除项目文件" onClick={onDelete} />
      </div>
    </div>
  );
}

export default function DuplicatesView({
  onOpen,
  onDelete,
  onDeleteRepo,
  onOpenSettings,
}: {
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onDeleteRepo: (rel: string) => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [data, setData] = useState<DuplicatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.duplicates());
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function requestDeleteAsset(asset: Asset, label = '删除素材') {
    setConfirm({
      title: label,
      message: (
        <>
          确定删除素材「<b>{asset.name}</b>」吗？素材原件与派生文件都会被删除，项目文件与已发布图标不受影响。
        </>
      ),
      confirmLabel: '删除素材',
      action: async () => {
        await onDelete(asset.id);
        toast(`已删除「${asset.name}」`, 'success');
        await load();
      },
    });
  }

  function requestDeleteAssets(assets: Asset[]) {
    setConfirm({
      title: '批量删除多余副本',
      message: (
        <>
          确定删除这 <b>{assets.length}</b> 个副本，只保留第一份吗？删除后不可恢复。
        </>
      ),
      confirmLabel: `删除 ${assets.length} 个`,
      action: async () => {
        for (const asset of assets) await onDelete(asset.id);
        toast(`已删除 ${assets.length} 个副本`, 'success');
        await load();
      },
    });
  }

  function requestDeleteRepo(repo: PreviewRepo) {
    setConfirm({
      title: '删除项目文件',
      message: (
        <>
          确定删除项目中的「<b>{repo.rel}</b>」吗？文件会从本地仓库移除，推送后远程也会同步删除。
        </>
      ),
      confirmLabel: '删除项目文件',
      action: async () => {
        await onDeleteRepo(repo.rel);
        toast('项目文件已删除', 'success');
        await load();
      },
    });
  }

  async function runConfirm() {
    if (!confirm) return;
    setWorking(true);
    try {
      await confirm.action();
      setConfirm(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking(false);
    }
  }

  const exactCount = data?.exact.length || 0;
  const similarCount = data?.similar.length || 0;
  const repoCount = data?.repo.length || 0;
  const total = exactCount + similarCount + repoCount;

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>查重</h1>
          <p>
            {loading
              ? '正在比对素材与项目文件…'
              : `完全重复 ${exactCount} 组 · 相似 ${similarCount} 组 · 与项目重复 ${repoCount} 个`}
          </p>
        </div>
        <div className="page-head-actions">
          <Button icon="refresh" loading={loading} onClick={() => void load()}>
            重新检查
          </Button>
        </div>
      </div>

      {loading && !data ? (
        <div className="center-block">
          <Spinner label="正在扫描素材指纹…" />
        </div>
      ) : null}

      {!loading && data && total === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="check" size={26} />
          </div>
          <h2>没有发现重复</h2>
          <p>素材库里的文件互不相同，也没有和项目仓库中的图标撞车。</p>
          <Button icon="settings" onClick={onOpenSettings}>
            检查项目路径
          </Button>
        </div>
      ) : null}

      {data && repoCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>素材库 ↔ 项目文件</h2>
            <span>左侧素材库，右侧项目文件；「差异」为感知哈希距离，0 表示完全一致，越小越像</span>
          </div>
          <div className="dup-compare-list">
            {data.repo.map((match) => {
              const repo: PreviewRepo = {
                rel: match.repo.rel,
                name: match.repo.name,
                thumbUrl: match.repo.thumbUrl,
              };
              return (
                <div key={`${match.asset.id}-${match.repo.rel}`} className="dup-compare">
                  <AssetTile
                    asset={match.asset}
                    badge="素材库"
                    onPreview={() => setPreview({ asset: match.asset, repo })}
                    onOpen={() => onOpen(match.asset.id)}
                    onDelete={() => requestDeleteAsset(match.asset)}
                  />
                  <div className="dup-link">
                    <button
                      type="button"
                      className="dup-link-btn"
                      onClick={() => setPreview({ asset: match.asset, repo })}
                      title="并排查看素材与项目文件"
                    >
                      <Icon name="eye" size={13} />
                      对比
                    </button>
                    <span
                      className={`dup-link-chip ${match.type === 'exact' ? 'is-exact' : ''}`}
                      title={
                        match.type === 'exact'
                          ? '文件内容完全一致'
                          : `感知哈希差异 ${match.distance}（0 表示完全一致，数字越小越像，≤6 判为相似）`
                      }
                    >
                      {match.type === 'exact' ? '完全一致' : `差异 ${match.distance}`}
                    </span>
                  </div>
                  <RepoTile
                    repo={repo}
                    badge="项目"
                    onPreview={() => setPreview({ asset: match.asset, repo })}
                    onDelete={() => requestDeleteRepo(repo)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {data && exactCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>完全重复</h2>
            <span>文件内容或矢量结构完全一致，通常保留一份即可</span>
          </div>
          {data.exact.map((group) => (
            <div key={group.key} className="dup-group">
              <div className="dup-group-head">
                <b>{group.items.length} 个副本</b>
                <span>第一份建议保留，其余可删除</span>
                <Button
                  size="sm"
                  variant="danger"
                  icon="trash"
                  onClick={() => requestDeleteAssets(group.items.slice(1))}
                >
                  删除多余 {group.items.length - 1} 个
                </Button>
              </div>
              <div className="dup-tile-grid">
                {group.items.map((asset, index) => (
                  <AssetTile
                    key={asset.id}
                    asset={asset}
                    badge={index === 0 ? '保留' : `副本 ${index}`}
                    onPreview={() => setPreview({ asset })}
                    onOpen={() => onOpen(asset.id)}
                    onDelete={() => requestDeleteAsset(asset)}
                  />
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {data && similarCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>视觉相似</h2>
            <span>感知哈希差异 ≤6，可能是同一图标的不同导出</span>
          </div>
          <div className="dup-compare-list">
            {data.similar.map((group) => {
              const [a, b] = group.items;
              return (
                <div key={group.key} className="dup-compare is-similar">
                  <AssetTile
                    asset={a}
                    badge="素材 A"
                    onPreview={() => setPreview({ asset: a })}
                    onOpen={() => onOpen(a.id)}
                    onDelete={() => requestDeleteAsset(a)}
                  />
                  <div className="dup-link">
                    <button
                      type="button"
                      className="dup-link-btn"
                      onClick={() => setPreview({ asset: a })}
                      title="查看素材 A 大图"
                    >
                      <Icon name="eye" size={13} />
                      预览 A
                    </button>
                    <span
                      className="dup-link-chip"
                      title={`感知哈希差异 ${group.distance}（0 表示完全一致，数字越小越像，≤6 判为相似）`}
                    >
                      差异 {group.distance}
                    </span>
                  </div>
                  <AssetTile
                    asset={b}
                    badge="素材 B"
                    onPreview={() => setPreview({ asset: b })}
                    onOpen={() => onOpen(b.id)}
                    onDelete={() => requestDeleteAsset(b)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <Modal
        open={!!preview}
        title={preview?.repo ? '素材库与项目文件对比' : '素材预览'}
        subtitle={
          preview?.repo ? `${preview.asset?.name || ''} ↔ ${preview.repo.rel}` : preview?.asset?.name
        }
        width={preview?.repo ? 880 : 620}
        onClose={() => setPreview(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPreview(null)}>
              关闭
            </Button>
            {preview?.asset ? (
              <Button icon="palette" onClick={() => onOpen(preview.asset!.id)}>
                去编辑
              </Button>
            ) : null}
          </>
        }
      >
        <div className={`dup-preview ${preview?.repo ? 'is-pair' : ''}`}>
          {preview?.asset ? (
            <figure>
              <img src={preview.asset.previewUrl} alt={preview.asset.name} />
              <figcaption>
                <span className="dup-preview-tag">素材库</span>
                <b>{preview.asset.name}</b>
                <em>
                  {preview.asset.width}×{preview.asset.height} · {preview.asset.ext.toUpperCase()}
                </em>
              </figcaption>
            </figure>
          ) : null}
          {preview?.repo ? (
            <figure>
              <img src={preview.repo.thumbUrl} alt={preview.repo.name} />
              <figcaption>
                <span className="dup-preview-tag is-repo">项目文件</span>
                <b>{preview.repo.name}</b>
                <em>{preview.repo.rel}</em>
              </figcaption>
            </figure>
          ) : null}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title || '确认删除'}
        message={confirm?.message || ''}
        confirmLabel={confirm?.confirmLabel || '删除'}
        danger
        loading={working}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void runConfirm()}
      />
    </div>
  );
}
