import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Asset, DuplicatesResponse, RepoMatch } from '../types';
import { Button, Icon, IconButton, Spinner, toast } from '../ui';

function AssetMini({ asset, onOpen, onDelete }: { asset: Asset; onOpen: () => void; onDelete: () => void }) {
  return (
    <div className="dup-asset">
      <button type="button" className="dup-thumb" onClick={onOpen} title="打开编辑器">
        <img src={asset.previewUrl} alt={asset.name} loading="lazy" />
      </button>
      <div className="dup-info">
        <b>{asset.name}</b>
        <span>
          {asset.ext.toUpperCase()} · {asset.width}×{asset.height} · {new Date(asset.createdAt).toLocaleDateString('zh-CN')}
        </span>
      </div>
      <div className="dup-actions">
        <IconButton icon="palette" label="打开编辑器" onClick={onOpen} />
        <IconButton icon="trash" label="删除素材" onClick={onDelete} />
      </div>
    </div>
  );
}

export default function DuplicatesView({
  onOpen,
  onDelete,
  onOpenSettings,
}: {
  onOpen: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onOpenSettings: () => void;
}) {
  const [data, setData] = useState<DuplicatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');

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

  async function remove(asset: Asset) {
    setWorking(asset.id);
    try {
      await onDelete(asset.id);
      await load();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setWorking('');
    }
  }

  async function removeRepoMatch(match: RepoMatch) {
    await remove(match.asset);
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

      {data && exactCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>完全重复</h2>
            <span>文件内容或矢量结构完全一致</span>
          </div>
          {data.exact.map((group) => (
            <div key={group.key} className="dup-group">
              <div className="dup-group-head">
                <b>{group.items.length} 个副本</b>
                <span>保留一个即可，其余可以删除</span>
              </div>
              {group.items.map((asset) => (
                <AssetMini
                  key={asset.id}
                  asset={asset}
                  onOpen={() => onOpen(asset.id)}
                  onDelete={() => void remove(asset)}
                />
              ))}
            </div>
          ))}
        </section>
      ) : null}

      {data && similarCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>视觉相似</h2>
            <span>感知哈希接近，可能是同一图标的不同导出</span>
          </div>
          <div className="similar-list">
            {data.similar.map((group) => {
              const [a, b] = group.items;
              return (
                <div key={group.key} className="similar-row">
                  <AssetMini asset={a} onOpen={() => onOpen(a.id)} onDelete={() => void remove(a)} />
                  <div className="similar-bridge">
                    <Icon name="copy" size={15} />
                    <span>距离 {group.distance}</span>
                  </div>
                  <AssetMini asset={b} onOpen={() => onOpen(b.id)} onDelete={() => void remove(b)} />
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {data && repoCount > 0 ? (
        <section className="dup-section">
          <div className="section-title">
            <h2>与项目文件重复</h2>
            <span>素材库中的图标已经在项目里存在</span>
          </div>
          <div className="repo-dup-list">
            {data.repo.map((match) => (
              <div key={`${match.asset.id}-${match.repo.rel}`} className="repo-dup-row">
                <div className="repo-dup-asset">
                  <img src={match.asset.previewUrl} alt={match.asset.name} />
                  <div>
                    <b>{match.asset.name}</b>
                    <span>素材库</span>
                  </div>
                </div>
                <div className="similar-bridge">
                  <Icon name="copy" size={15} />
                  <span>{match.type === 'exact' ? '完全一致' : `相似 ${match.distance}`}</span>
                </div>
                <div className="repo-dup-asset">
                  <img src={match.repo.thumbUrl} alt={match.repo.name} />
                  <div>
                    <b>{match.repo.name}</b>
                    <span>{match.repo.rel}</span>
                  </div>
                </div>
                <div className="repo-dup-actions">
                  <Button size="sm" icon="palette" onClick={() => onOpen(match.asset.id)}>
                    编辑
                  </Button>
                  <IconButton
                    icon="trash"
                    label="删除素材"
                    disabled={working === match.asset.id}
                    onClick={() => void removeRepoMatch(match)}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
