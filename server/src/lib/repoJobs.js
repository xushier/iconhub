import { createJob, finishJob, jobLog } from './jobs.js';

const running = new Map();

/**
 * 把拉取 / 重建 / 推送这类耗时且可能中断的仓库操作放到后台执行：
 * 请求立即返回 jobId，页面刷新后仍可通过任务接口恢复进度，避免重复触发。
 */
export function startRepoTask(kind, runner, meta = {}) {
  const active = [...running.values()].find(
    (job) => job.kind === kind && job.status === 'running',
  );
  if (active) return { job: active, reused: true };

  const job = createJob(kind, meta);
  running.set(job.id, job);
  const promise = Promise.resolve()
    .then(() => runner((level, message) => jobLog(job, level, message)))
    .then((summary) => {
      job.summary = summary === undefined ? null : summary;
      finishJob(job, 'success');
    })
    .catch((err) => {
      jobLog(job, 'error', err.message);
      finishJob(job, 'error', err.message);
    })
    .finally(() => {
      running.delete(job.id);
    });
  return { job, promise, reused: false };
}
