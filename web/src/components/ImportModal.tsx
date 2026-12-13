import type { DragEvent as ReactDragEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { api, uploadFile } from '../api';
import type { Asset, UrlCandidate } from '../types';
import { Button, Icon, IconButton, Modal, Spinner, Tabs, toast } from '../ui';
import { formatBytes } from '../design';

type Tab = 'upload' | 'paste' | 'url';

type QueueItem = {
  key: string;
  file: File;
  status: 'wait' | 'uploading' | 'done' | 'error';
  progress: number;
  asset?: Asset;
  error?: string;
};

const ACCEPT = ['.svg', '.png', '.jpg', '.jpeg', '.webp'];
const ACCEPT_RE = /\.(svg|png|jpe?g|webp)$/i;

function candidateKey(item: UrlCandidate, index: number) {
  return item.url || `inline:${index}`;
}

function thumbSrc(item: UrlCandidate) {
  if (item.svg) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svg)}`;
  if (item.url) return `/api/import/thumb?url=${encodeURIComponent(item.url)}`;
  return '';
}

function duplicateLabel(asset: Asset) {
  if (!asset.duplicate) return '';
  return asset.duplicate.type === 'exact' ? '与仓库文件重复' : `与仓库文件相似 (${asset.duplicate.distance})`;
}

export default function ImportModal({
  open,
  onClose,
  onImported,
  onOpenAsset,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (assets: Asset[]) => void;
  onOpenAsset: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('upload');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [svgText, setSvgText] = useState('');
  const [svgName, setSvgName] = useState('icon');
  const [pasting, setPasting] = useState(false);
  const [pasteResult, setPasteResult] = useState<Asset | null>(null);

  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState<{ pageUrl: string; title: string; candidates: UrlCandidate[] } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState<Array<{ url: string; error: string }>>([]);
  const [results, setResults] = useState<Asset[]>([]);

  useEffect(() => {
    if (!open) return;
    setQueue([]);
    setSvgText('');
    setSvgName('icon');
    setPasteResult(null);
    setUrl('');
    setScan(null);
    setSelected(new Set());
    setFailed([]);
    setResults([]);
    setFailed([]);
  }, [open]);

  function updateQueueItem(key: string, patch: Partial<QueueItem>) {
    setQueue((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  async function startUpload(files: File[]) {
    const list = files.filter((file) => ACCEPT_RE.test(file.name));
    if (!list.length) {
      toast('请选择 SVG、PNG、JPG 或 WEBP 文件', 'error');
      return;
    }
    const items: QueueItem[] = list.map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`,
      file,
      status: 'wait',
      progress: 0,
    }));
    setQueue((prev) => [...items, ...prev]);
    setUploading(true);
    for (const item of items) {
      updateQueueItem(item.key, { status: 'uploading' });
      try {
        const asset = await uploadFile(item.file, (percent) => updateQueueItem(item.key, { progress: percent }));
        updateQueueItem(item.key, { status: 'done', asset, progress: 100 });
        setResults((prev) => [asset, ...prev]);
        onImported([asset]);
      } catch (err) {
        updateQueueItem(item.key, { status: 'error', error: (err as Error).message });
      }
    }
    setUploading(false);
  }

  function onDrop(event: ReactDragEvent) {
    event.preventDefault();
    setDragOver(false);
    void startUpload([...event.dataTransfer.files]);
  }

  async function handlePasteSave() {
    const text = svgText.trim();
    if (!/<svg[\s>]/i.test(text)) {
      toast('请粘贴完整的 SVG 源码', 'error');
      return;
    }
    setPasting(true);
    try {
      const asset = await api.saveSvgText(text, svgName || 'icon');
      setPasteResult(asset);
      setResults((prev) => [asset, ...prev]);
      onImported([asset]);
      toast(`已保存 SVG 素材「${asset.name}」`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setPasting(false);
    }
  }

  async function handleScan() {
    if (!url.trim()) {
      toast('请输入网页链接', 'error');
      return;
    }
    setScanning(true);
    setScan(null);
    setSelected(new Set());
    setFailed([]);
    try {
      const data = await api.scanUrl(url.trim());
      setScan(data);
      const auto = new Set<string>();
      data.candidates.forEach((item, index) => {
        if (auto.size >= 24) return;
        if (item.kind === 'svg' || item.origin.includes('icon') || item.origin.includes('og')) {
          auto.add(candidateKey(item, index));
        }
      });
      setSelected(auto);
      if (!data.candidates.length) toast('网页里没有检测到图标资源', 'info');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  }

  async function handleDownload() {
    if (!scan || !selected.size) return;
    const items = scan.candidates.filter((item, index) => selected.has(candidateKey(item, index)));
    setDownloading(true);
    try {
      const data = await api.downloadUrl(items, scan.title);
      if (data.imported.length) {
        setResults((prev) => [...data.imported, ...prev]);
        onImported(data.imported);
        toast(`已导入 ${data.imported.length} 个素材`, 'success');
      }
      setFailed(data.failed);
      if (data.failed.length) toast(`${data.failed.length} 个资源下载失败`, 'error');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setDownloading(false);
    }
  }

  const doneCount = queue.filter((item) => item.status === 'done').length;

  return (
    <Modal
      open={open}
      title="导入素材"
      subtitle="所有素材会保存到本地素材库，原始文件也会保留"
      width={920}
      onClose={onClose}
      footer={
        <>
          <div className="modal-foot-hint">
            {tab === 'upload' && queue.length ? `${doneCount}/${queue.length} 个上传完成` : null}
            {tab === 'url' && scan ? `检测到 ${scan.candidates.length} 个资源` : null}
            {tab === 'paste' && pasteResult ? `已保存「${pasteResult.name}」` : null}
          </div>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
          {tab === 'paste' ? (
            <Button variant="primary" icon="save" loading={pasting} onClick={() => void handlePasteSave()}>
              保存 SVG
            </Button>
          ) : null}
          {tab === 'url' ? (
            <Button
              variant="primary"
              icon="download"
              loading={downloading}
              disabled={!selected.size}
              onClick={() => void handleDownload()}
            >
              下载选中 {selected.size ? `(${selected.size})` : ''}
            </Button>
          ) : null}
          {tab === 'upload' ? (
            <Button variant="primary" onClick={onClose}>
              完成
            </Button>
          ) : null}
        </>
      }
    >
      <Tabs
        className="tabs"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'upload', label: '上传文件', icon: 'upload' },
          { value: 'paste', label: '粘贴 SVG', icon: 'layers' },
          { value: 'url', label: '从网址抓取', icon: 'link' },
        ]}
      />

      {tab === 'upload' ? (
        <div className="import-panel">
          <div
            className={`dropzone ${dragOver ? 'is-over' : ''}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <div className="dropzone-icon">
              <Icon name="upload" size={24} />
            </div>
            <h3>拖拽文件到这里，或点击选择</h3>
            <p>支持 SVG / PNG / JPG / WEBP，可一次选择多个文件</p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPT.join(',')}
              hidden
              onChange={(e) => {
                if (e.target.files?.length) void startUpload([...e.target.files]);
                e.target.value = '';
              }}
            />
          </div>

          {queue.length ? (
            <div className="upload-list">
              {queue.map((item) => (
                <div key={item.key} className={`upload-row is-${item.status}`}>
                  <div className="upload-icon">
                    {item.status === 'done' ? (
                      <Icon name="check" size={15} />
                    ) : item.status === 'error' ? (
                      <Icon name="warning" size={15} />
                    ) : (
                      <span className="file-dot">{item.file.name.split('.').pop()?.slice(0, 3).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="upload-main">
                    <div className="upload-name">{item.file.name}</div>
                    <div className="upload-sub">
                      {item.status === 'uploading'
                        ? `上传中 ${item.progress}%`
                        : item.status === 'done' && item.asset
                          ? `${item.asset.width}×${item.asset.height} · ${formatBytes(item.asset.size)}`
                          : item.status === 'error'
                            ? item.error
                            : '等待上传'}
                    </div>
                    {item.status === 'uploading' ? (
                      <div className="progress-bar">
                        <span style={{ width: `${item.progress}%` }} />
                      </div>
                    ) : null}
                    {item.asset?.nameConflict ? (
                      <div className="upload-dup is-soft">
                        <Icon name="warning" size={12} /> 已存在同名素材「{item.asset.nameConflict}」，本次保存为「
                        {item.asset.name}」
                      </div>
                    ) : null}
                    {item.asset?.duplicate ? (
                      <div className="upload-dup">
                        <Icon name="warning" size={12} /> {duplicateLabel(item.asset)}
                      </div>
                    ) : null}
                  </div>
                  {item.asset ? (
                    <button type="button" className="text-link" onClick={() => onOpenAsset(item.asset!.id)}>
                      去编辑
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'paste' ? (
        <div className="import-panel paste-panel">
          <div className="paste-grid">
            <label className="stack-field">
              <span>SVG 源码</span>
              <textarea
                className="code-area"
                value={svgText}
                onChange={(e) => {
                  const value = e.target.value;
                  setSvgText(value);
                  if (svgName === 'icon') {
                    const title = value.match(/<title[^>]*>([^<]{2,40})<\/title>/i);
                    if (title) setSvgName(title[1].trim());
                  }
                }}
                placeholder={'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">…</svg>'}
                spellCheck={false}
              />
            </label>
            <div className="paste-side">
              <label className="stack-field">
                <span>素材名称</span>
                <input value={svgName} onChange={(e) => setSvgName(e.target.value)} spellCheck={false} />
              </label>
              <p className="field-hint">保存后会直接进入素材库，可继续制作圆角或圆形图标。</p>
              {pasteResult ? (
                <div className="import-result-card">
                  <img src={pasteResult.previewUrl} alt={pasteResult.name} />
                  <div>
                    <b>{pasteResult.name}</b>
                    <span>{formatBytes(pasteResult.size)}</span>
                  </div>
                  <Button size="sm" icon="palette" onClick={() => onOpenAsset(pasteResult.id)}>
                    去编辑
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'url' ? (
        <div className="import-panel">
          <div className="url-bar">
            <div className="search-box is-grow">
              <Icon name="link" size={15} />
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleScan();
                }}
                placeholder="https://example.com 或某个项目主页"
                spellCheck={false}
              />
            </div>
            <Button variant="primary" icon="search" loading={scanning} onClick={() => void handleScan()}>
              扫描网页
            </Button>
          </div>

          {scanning ? (
            <div className="center-block">
              <Spinner label="正在解析页面资源…" />
            </div>
          ) : null}

          {scan ? (
            <>
              <div className="scan-summary">
                <div>
                  <b>{scan.title || '未命名页面'}</b>
                  <span>{scan.pageUrl}</span>
                </div>
                <div className="scan-actions">
                  <button
                    type="button"
                    className="text-link"
                    onClick={() =>
                      setSelected(new Set(scan.candidates.map((item, index) => candidateKey(item, index))))
                    }
                  >
                    全选
                  </button>
                  <button type="button" className="text-link" onClick={() => setSelected(new Set())}>
                    清空
                  </button>
                </div>
              </div>
              <div className="url-grid">
                {scan.candidates.map((item, index) => {
                  const key = candidateKey(item, index);
                  const checked = selected.has(key);
                  return (
                    <button
                      type="button"
                      key={key}
                      className={`url-card ${checked ? 'is-selected' : ''}`}
                      onClick={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                    >
                      <div className="url-thumb">
                        {thumbSrc(item) ? (
                          <img
                            src={thumbSrc(item)}
                            alt={item.name}
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.opacity = '0.15';
                            }}
                          />
                        ) : (
                          <Icon name="image" size={20} />
                        )}
                        <span className="url-check">{checked ? <Icon name="check" size={12} /> : null}</span>
                      </div>
                      <div className="url-info">
                        <b title={item.name}>{item.name || '未命名'}</b>
                        <span>
                          {item.kind.toUpperCase()} · {item.origin}
                          {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}

          {failed.length ? (
            <div className="failed-list">
              <div className="failed-head">
                <Icon name="warning" size={14} /> {failed.length} 个资源下载失败
              </div>
              {failed.slice(0, 6).map((item, index) => (
                <div key={`${item.url}-${index}`} className="failed-row">
                  <span>{item.url}</span>
                  <em>{item.error}</em>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {results.length ? (
        <div className="import-results">
          <div className="import-results-head">
            <Icon name="check" size={14} /> 本次已导入 {results.length} 个素材
          </div>
          <div className="import-result-list">
            {results.slice(0, 8).map((asset) => (
              <button
                type="button"
                key={asset.id}
                className="import-result-card"
                onClick={() => onOpenAsset(asset.id)}
              >
                <img src={asset.previewUrl} alt={asset.name} />
                <div>
                  <b>{asset.name}</b>
                  <span>{asset.ext.toUpperCase()}</span>
                </div>
                <Icon name="chevron" size={14} />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
