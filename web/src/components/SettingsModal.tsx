import { useEffect, useState } from 'react';
import type { AppConfig, ChangelogEntry, RepoInfo } from '../types';
import { api } from '../api';
import { ACCENTS, type Appearance } from '../theme';
import { Button, Icon, Modal, Section, Segmented, toast } from '../ui';

const ENGINES: Array<{ value: AppConfig['compress']['engine']; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'local', label: '本地无损' },
  { value: 'tinypng', label: 'TinyPNG' },
  { value: 'both', label: '两者取优' },
];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export default function SettingsModal({
  open,
  config,
  repo,
  version,
  changelog,
  appearance,
  onAppearanceChange,
  onClose,
  onSaved,
}: {
  open: boolean;
  config: AppConfig;
  repo: RepoInfo | null;
  version: string;
  changelog: ChangelogEntry[];
  appearance: Appearance;
  onAppearanceChange: (next: Appearance) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<AppConfig>(() => clone(config));
  const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(repo);
  const [saving, setSaving] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(clone(config));
    setRepoInfo(repo);
  }, [open, config, repo]);

  function patchRepo(patch: Partial<AppConfig['repo']>) {
    setDraft((prev) => ({ ...prev, repo: { ...prev.repo, ...patch } }));
  }

  async function save() {
    setSaving(true);
    try {
      const result = await api.saveConfig(draft);
      setRepoInfo(result.repo);
      if (result.notice) {
        toast(result.notice, /已.*克隆|已.*更新/.test(result.notice) ? 'success' : 'error');
      } else {
        toast('设置已保存', 'success');
      }
      await onSaved();
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function reindex() {
    setReindexing(true);
    try {
      const info = await api.reindex();
      setRepoInfo(info);
      toast('项目索引已更新', 'success');
      await onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setReindexing(false);
    }
  }

  const counts = repoInfo?.index?.counts || {};

  return (
    <Modal
      open={open}
      title="设置"
      subtitle="仓库、压缩与外观"
      width={640}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" icon="save" loading={saving} onClick={() => void save()}>
            保存设置
          </Button>
        </>
      }
    >
      <div className="settings-body">
        <Section title="GitHub 项目" icon="git">
          <label className="stack-field">
            <span>GitHub 仓库地址</span>
            <input
              value={draft.repo.url}
              onChange={(e) => patchRepo({ url: e.target.value })}
              placeholder="https://github.com/用户名/HD-Icons.git"
              spellCheck={false}
            />
          </label>
          <label className="stack-field">
            <span>Access Token</span>
            <input
              type="password"
              value={draft.repo.token}
              onChange={(e) => patchRepo({ token: e.target.value })}
              placeholder="ghp_... 或 github_pat_..."
              spellCheck={false}
            />
          </label>
          <label className="stack-field">
            <span>本地项目文件夹</span>
            <input
              value={draft.repo.path}
              onChange={(e) => patchRepo({ path: e.target.value })}
              placeholder="空文件夹会在保存后自动克隆项目"
              spellCheck={false}
            />
          </label>
          <div className="stack-field">
            <span>拉取/推送代理</span>
            <Segmented
              full
              value={draft.repo.proxyType || 'none'}
              onChange={(proxyType) => patchRepo({ proxyType })}
              options={[
                { value: 'none', label: '不使用' },
                { value: 'http', label: 'HTTP' },
                { value: 'socks5', label: 'SOCKS5' },
              ]}
            />
          </div>
          {draft.repo.proxyType !== 'none' ? (
            <label className="stack-field">
              <span>代理地址</span>
              <input
                value={draft.repo.proxy}
                onChange={(e) => patchRepo({ proxy: e.target.value })}
                placeholder="127.0.0.1:7890（可带账号密码 user:pass@host:port）"
                spellCheck={false}
              />
            </label>
          ) : null}
          <div className="repo-summary">
            {repoInfo?.exists ? (
              <div className="repo-state is-ok">
                <Icon name="check" size={14} />
                项目文件夹有效
                {repoInfo?.isGit ? ' · Git' : ''}
                {repoInfo?.hasToken ? ' · 已配置 Token' : ''}
                {repoInfo?.hasProxy ? ' · 已配置代理' : ''}
              </div>
            ) : null}
            <div className="repo-counts">
              <span>圆角 {counts['border-radius'] || 0}</span>
              <span>圆形 {counts.circle || 0}</span>
              <span>矢量 {counts.svg || 0}</span>
            </div>
            <Button size="sm" icon="refresh" loading={reindexing} onClick={() => void reindex()}>
              重新扫描
            </Button>
          </div>
        </Section>

        <Section title="压缩" icon="sparkles">
          <Segmented
            full
            value={draft.compress.engine}
            onChange={(engine) => setDraft((prev) => ({ ...prev, compress: { ...prev.compress, engine } }))}
            options={ENGINES.map((item) => ({ value: item.value, label: item.label }))}
          />
          <label className="stack-field">
            <span>TinyPNG API Key</span>
            <input
              type="password"
              value={draft.compress.tinypngKey}
              onChange={(e) => setDraft((prev) => ({ ...prev, compress: { ...prev.compress, tinypngKey: e.target.value } }))}
              placeholder="可选，填写后优先在线压缩"
              spellCheck={false}
            />
          </label>
        </Section>

        <Section title="发布格式" icon="layers">
          <Segmented
            full
            value={draft.output?.format || 'png'}
            onChange={(format) => setDraft((prev) => ({ ...prev, output: { ...prev.output, format } }))}
            options={[
              { value: 'png', label: '仅 PNG' },
              { value: 'both', label: 'PNG + SVG' },
              { value: 'svg', label: '仅 SVG' },
            ]}
          />
          <p className="field-hint">
            {draft.output?.format === 'both'
              ? '加入待发布时同时生成 PNG 与 SVG：PNG 进入圆角矩形/圆形目录，SVG 进入矢量目录。'
              : draft.output?.format === 'svg'
                ? '加入待发布时只把 SVG 写入矢量目录（矢量素材保留原始 SVG，位图素材保存为内嵌合成 SVG）。'
                : '加入待发布时只生成 PNG，写入圆角矩形或圆形目录。'}
          </p>
          <p className="field-hint">
            想同时保留原始矢量素材时选「PNG + SVG」，一份图标会同时产出两种格式。
          </p>
        </Section>

        <Section title="外观" icon="palette">
          <Segmented
            full
            value={appearance.mode}
            onChange={(mode) => onAppearanceChange({ ...appearance, mode })}
            options={[
              { value: 'dark', label: '暗色', icon: 'moon' },
              { value: 'light', label: '亮色', icon: 'sun' },
            ]}
          />
          <div className="accent-row">
            {ACCENTS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`accent-dot ${appearance.accent.toLowerCase() === item.color.toLowerCase() ? 'is-active' : ''}`}
                style={{ background: item.color }}
                title={`${item.label} ${item.color}`}
                onClick={() => onAppearanceChange({ ...appearance, accent: item.color })}
              >
                <span />
              </button>
            ))}
            <label className="accent-dot is-custom" title="自定义颜色">
              <input
                type="color"
                value={appearance.accent}
                onChange={(e) => onAppearanceChange({ ...appearance, accent: e.target.value })}
              />
              <span />
            </label>
          </div>
        </Section>

        <Section title="关于" icon="info">
          <div className="about-head">
            <div>
              <b>iCon Studio</b>
              <span>图标生成、压缩与发布工作台</span>
            </div>
            <span className="about-version">v{version}</span>
          </div>
          <div className="changelog">
            {changelog.map((entry) => (
              <div key={entry.version} className="changelog-entry">
                <div className="changelog-head">
                  <b>v{entry.version}</b>
                  <span>{entry.date}</span>
                </div>
                <ul>
                  {entry.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </Modal>
  );
}
