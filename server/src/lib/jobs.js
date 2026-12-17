import { uuid } from './util.js';

const jobs = new Map();

export function createJob(kind, meta = {}) {
  const job = {
    id: uuid(),
    kind,
    status: 'running',
    createdAt: new Date().toISOString(),
    finishedAt: '',
    logs: [],
    error: '',
    meta,
    listeners: new Set(),
  };
  jobs.set(job.id, job);
  return job;
}

export function jobLog(job, level, message) {
  const entry = { time: new Date().toISOString(), level, message: String(message) };
  job.logs.push(entry);
  for (const fn of job.listeners) {
    try {
      fn(entry);
    } catch {
      /* ignore */
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[${job.kind}] ${level.toUpperCase()} ${message}`);
  }
}

export function finishJob(job, status, error = '') {
  job.status = status;
  job.error = error;
  job.finishedAt = new Date().toISOString();
  for (const fn of job.listeners) {
    try {
      fn({ done: true, status, error, summary: job.summary || null });
    } catch {
      /* ignore */
    }
  }
  job.listeners.clear();
}

export function getJob(id) {
  return jobs.get(id) || null;
}

export function listJobs() {
  return [...jobs.values()]
    .slice(-20)
    .reverse()
    .map((j) => ({
      id: j.id,
      kind: j.kind,
      status: j.status,
      createdAt: j.createdAt,
      finishedAt: j.finishedAt,
      error: j.error,
      logs: j.logs.length,
    }));
}

/** 任务摘要列表（不含日志），可按 kind 前缀过滤，用于页面刷新后恢复任务状态 */
export function listJobSummaries(kindPrefix = '') {
  return [...jobs.values()]
    .filter((job) => !kindPrefix || job.kind.startsWith(kindPrefix))
    .slice(-30)
    .reverse()
    .map((job) => ({
      id: job.id,
      kind: job.kind,
      status: job.status,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      error: job.error,
      meta: job.meta,
      summary: job.summary || null,
    }));
}

export function jobPublic(job) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    error: job.error,
    meta: job.meta,
    summary: job.summary || null,
    logs: job.logs,
  };
}
