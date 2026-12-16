import { useEffect, useRef, useState } from 'react';
import type { AppConfig, OutboxItem, PublishSummary } from '../types';
import { api } from '../api';
import { Button, Icon, Modal, Switch, toast } from '../ui';
import { formatBytes } from '../design';

type LogEntry = { time: string; level: string; message: string };
type Status = 'idle' | 'running' | 'success' | 'error';

const ENGINES: Array<{ value: AppConfig['compress']['engine']; label: string; hint: string }> = [
  { value: 'auto', label: '自动', hint: '有 Key 用 TinyPNG，否则本地无损' },
  { value: 'local', label: '本地无损', hint: 'sharp 无损重压缩，不联网' },
  { value: 'tinypng', label: 'TinyPNG', hint: '在线压缩，需 API Key' },
  { value: 'both', label: '两者取优', hint: '同时尝试，取体积更小的结果' },
];

export default function PublishDialog({
  open,
  items,
  config,
  onClose,
  onDone,
}: {
  open: boolean;
  items: OutboxItem[];
  config: AppConfig;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [engine, setEngine] = useState<AppConfig['compress']['engine']>(config.compress.engine);
  const [dryRun, setDryRun] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [summary, setSummary] = useState<PublishSummary | null>(null);
  const [error, setError] = useState('');
  const sourceRef = useRef<EventSource | null>(null);
  const consoleRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);

  // 只在弹窗打开时重置；发布完成后的数据刷新不能清空日志
  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;
    setEngine(config.compress.engine);
    setDryRun(false);
    setStatus('idle');
    setLogs([]);
    setSummary(null);
    setError('');
  }, [open, config.compress.engine]);

  useEffect(() => {
    return () => {
      sourceRef.current?.close();
      sourceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  function requestClose() {
    if (status === 'running') {
      toast('发布进行中，请等待日志结束', 'info');
      return;
    }
    onClose();
  }

  async function start() {
    if (!items.length) return;
    setStatus('running');
    setLogs([]);
    setSummary(null);
    setError('');
    try {
      const { jobId } = await api.publish(items.map((item) => item.id), { engine, dryRun });
      const source = new EventSource(api.publishLogs(jobId));
      sourceRef.current = source;
      source.onmessage = (event) => {
        const data = JSON.parse(event.data) as LogEntry & {
          done?: boolean;
          status?: string;
          error?: string;
          summary?: PublishSummary | null;
        };
        if (data.done) {
          source.close();
          sourceRef.current = null;
          setStatus(data.status === 'success' ? 'success' : 'error');
          if (data.error) setError(data.error);
          if (data.status === 'success') {
            if (data.summary) setSummary(data.summary);
            const s = data.summary;
            toast(
              dryRun
                ? `演练完成 · 可写入 ${s?.files ?? items.length} 个文件，未改动项目`
                : `发布完成 · 写入 ${s?.files ?? items.length} 个文件到项目文件夹`,
              'success',
            );
            void onDone();
          }
        } else {
          setLogs((prev) => [...prev, data]);
        }
      };
      source.onerror = () => {
        // 流断开时由服务端状态兜底
        source.close();
        sourceRef.current = null;
        setStatus((prev) => (prev === 'running' ? 'error' : prev));
        setError((prev) => prev || '日志连接中断，请检查服务端状态');
      };
    } catch (err) {
      setStatus('error');
      setError((err as Error).message);
    }
  }

  const totalBytes = items.reduce((sum, item) => sum + item.originalSize, 0);
  const needsKey = (engine === 'tinypng' || engine === 'both') && !config.compress.tinypngKey;

  return (
    <Modal
      open={open}
      title="发布到项目"
      subtitle={`${items.length} 个图标 · ${formatBytes(totalBytes)} · 原图会保留在本地`}
      width={780}
      onClose={requestClose}
      footer={
        <>
          <div className="modal-foot-hint">
            {status === 'running' ? '正在发布，请勿关闭窗口…' : null}
            {status === 'success'
              ? dryRun
                ? '演练完成 · 项目未改动'
                : '已写入项目文件夹，待推送 GitHub'
              : null}
            {status === 'error' ? '发布中断' : null}
          </div>
          <Button variant="ghost" onClick={requestClose} disabled={status === 'running'}>
            {status === 'success' ? '完成' : '关闭'}
          </Button>
          <Button
            variant="primary"
            icon={dryRun ? 'eye' : 'upload'}
            loading={status === 'running'}
            disabled={!items.length || status === 'running'}
            onClick={() => void start()}
          >
            {dryRun ? '开始演练' : '开始发布'}
          </Button>
        </>
      }
    >
      <div className="publish-summary">
        <div className="publish-thumbs">
          {items.slice(0, 10).map((item) => (
            <div key={item.id} className="publish-thumb" title={item.name}>
              <img src={item.previewUrl} alt={item.name} />
            </div>
          ))}
          {items.length > 10 ? <span className="publish-more">+{items.length - 10}</span> : null}
        </div>
        <div className="publish-meta">
          <span>
            <Icon name="folder" size={13} /> 原图备份到 data/originals，压缩后写入 border-radius / circle / svg
          </span>
          <span>
            <Icon name="git" size={13} /> 文件先累积在项目文件夹，稍后可在「项目」页手动推送
          </span>
        </div>
      </div>

      <div className="publish-options">
        <div className="option-block">
          <div className="option-title">压缩方式</div>
          <div className="engine-grid">
            {ENGINES.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`engine-card ${engine === option.value ? 'is-active' : ''}`}
                onClick={() => setEngine(option.value)}
                disabled={status === 'running'}
              >
                <b>{option.label}</b>
                <span>{option.hint}</span>
              </button>
            ))}
          </div>
          {needsKey ? (
            <div className="inline-warning">
              <Icon name="warning" size={13} /> 未配置 TinyPNG API Key，请到设置中填写，或改用本地无损压缩。
            </div>
          ) : null}
        </div>

        <div className="option-block">
          <div className="option-title">选项</div>
          <div className="dry-run-row">
            <Switch checked={dryRun} label="演练模式" onChange={setDryRun} />
            <span className="field-hint">只做压缩与体积统计，不写入项目文件夹。</span>
          </div>
        </div>
      </div>

      {logs.length || status !== 'idle' ? (
        <div className="log-console" ref={consoleRef}>
          {logs.map((entry, index) => (
            <div key={index} className={`log-line is-${entry.level}`}>
              <span className="log-time">
                {new Date(entry.time).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
              <span className="log-message">{entry.message}</span>
            </div>
          ))}
          {status === 'running' ? <div className="log-line is-pending">…</div> : null}
          {status === 'success' ? <div className="log-line is-ok">✓ 发布流程完成</div> : null}
          {status === 'error' ? <div className="log-line is-error">✕ {error || '发布失败'}</div> : null}
        </div>
      ) : (
        <div className="publish-tip">
          <Icon name="info" size={14} />
          发布会在本地保留一份原图备份，并按配置压缩后写入项目分类目录；不会自动提交或推送。稍后在「项目」页点击「推送全部更改」即可统一推送。
        </div>
      )}

      {status === 'success' && summary ? (
        <div className="publish-result">
          <div className="publish-result-head">
            <Icon name="check" size={15} />
            {dryRun ? '演练结果（未写入项目）' : '发布结果'}
          </div>
          <div className="publish-result-grid">
            <div>
              <b>{summary.published}</b>
              <span>个图标</span>
            </div>
            <div>
              <b>{summary.files}</b>
              <span>个文件</span>
            </div>
            <div>
              <b>{summary.byFormat.png}</b>
              <span>PNG</span>
            </div>
            <div>
              <b>{summary.byFormat.svg}</b>
              <span>SVG</span>
            </div>
            {summary.bytesBefore ? (
              <div>
                <b>{formatBytes(summary.bytesAfter)}</b>
                <span>
                  压缩后 ·{' '}
                  {summary.bytesAfter <= summary.bytesBefore
                    ? `-${Math.round((1 - summary.bytesAfter / summary.bytesBefore) * 100)}%`
                    : `+${Math.round((summary.bytesAfter / summary.bytesBefore - 1) * 100)}%`}
                </span>
              </div>
            ) : null}
            {summary.repoCounts ? (
              <div>
                <b>
                  {(summary.repoCounts['border-radius'] || 0) +
                    (summary.repoCounts.circle || 0) +
                    (summary.repoCounts.svg || 0)}
                </b>
                <span>项目内图标总数</span>
              </div>
            ) : null}
          </div>
          {summary.written.length ? (
            <div className="publish-written">
              {summary.written.slice(0, 14).map((file) => (
                <code key={file}>{file}</code>
              ))}
              {summary.written.length > 14 ? (
                <span className="field-hint">…共 {summary.written.length} 个文件</span>
              ) : null}
            </div>
          ) : null}
          <p className="field-hint">
            {dryRun
              ? '演练只统计体积，没有修改项目文件夹，可以放心调整参数后再次运行。'
              : '文件已写入本地项目文件夹（项目页现在应该能看到这些图标）。到「项目」页点「推送全部更改」会自动更新合图、README、icons.json 并推送到 GitHub。'}
          </p>
        </div>
      ) : null}
    </Modal>
  );
}
