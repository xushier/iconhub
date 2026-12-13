import path from 'node:path';
import { execFile } from 'node:child_process';
import { exists } from './util.js';

export function run(cmd, args, cwd, timeout = 300000) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout,
        maxBuffer: 20 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: stdout || '',
          stderr: stderr || '',
        });
      },
    );
  });
}

/** 把配置里的代理规整成 git 可识别的 URL：HTTP 用 http://，SOCKS5 用 socks5h://（远端解析） */
export function normalizeProxy(proxyType, proxy) {
  const raw = String(proxy || '').trim();
  if (!raw || !proxyType || proxyType === 'none') return '';
  let body = raw.replace(/^(?:https?|socks5h?):\/\//i, '').replace(/\/+$/, '');
  if (!body) return '';
  return `${proxyType === 'socks5' ? 'socks5h' : 'http'}://${body}`;
}

/** git 的代理参数，同时作用于 http 与 https 远端 */
export function proxyArgs(proxy) {
  if (!proxy) return [];
  return ['-c', `http.proxy=${proxy}`, '-c', `https.proxy=${proxy}`];
}

/** 去掉 URL 中的账号密码，避免把 Token 显示到界面上 */
export function redactUrl(raw) {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return raw;
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    return raw;
  }
}

/** 把 GitHub Token 注入 HTTPS 地址，供 git clone/push/pull 使用 */
export function authUrl(raw, token) {
  if (!raw) return '';
  if (!token) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return raw;
    url.username = 'x-access-token';
    url.password = token;
    return url.toString();
  } catch {
    return raw;
  }
}

function mask(text, token) {
  if (!text) return '';
  return token ? String(text).split(token).join('***') : String(text);
}

export async function gitInfoAt(repoRoot) {
  if (!repoRoot || !exists(path.join(repoRoot, '.git'))) return null;
  const branch = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
  const remote = await run('git', ['remote', 'get-url', 'origin'], repoRoot);
  const status = await run('git', ['status', '--porcelain'], repoRoot);
  return {
    isGit: true,
    branch: branch.stdout.trim(),
    remote: redactUrl(remote.stdout.trim()),
    dirty: !!status.stdout.trim(),
    changedFiles: status.stdout.trim() ? status.stdout.trim().split('\n').length : 0,
  };
}

async function remoteOf(repoRoot) {
  const res = await run('git', ['remote', 'get-url', 'origin'], repoRoot);
  return res.code === 0 ? res.stdout.trim() : '';
}

async function branchOf(repoRoot) {
  const res = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
  return res.stdout.trim() || 'main';
}

/**
 * 手动统一推送：git add -A → commit（有变更时）→ push
 */
export async function gitPushAll(
  repoRoot,
  {
    url = '',
    token = '',
    message = '',
    authorName = '',
    authorEmail = '',
    proxy = '',
    onLog,
  } = {},
) {
  const say = (level, text) => onLog?.(level, text);
  if (!exists(path.join(repoRoot, '.git'))) {
    throw new Error('项目文件夹不是 git 仓库，请先配置 GitHub 地址并拉取项目');
  }
  let res = await run('git', ['add', '-A'], repoRoot);
  if (res.code !== 0) throw new Error('git add 失败: ' + res.stderr.trim());
  const status = await run('git', ['status', '--porcelain'], repoRoot);
  const changed = status.stdout.trim();
  const changedCount = changed ? changed.split('\n').length : 0;
  let committed = false;
  if (changedCount) {
    say('info', `检测到 ${changedCount} 个文件变更`);
    res = await run(
      'git',
      [
        '-c',
        `user.name=${authorName || 'HD-Icons Bot'}`,
        '-c',
        `user.email=${authorEmail || 'bot@hd-icons.local'}`,
        'commit',
        '-m',
        message || 'chore(icons): update icons',
      ],
      repoRoot,
    );
    if (res.code !== 0) throw new Error('git commit 失败: ' + mask((res.stderr || res.stdout).trim(), token));
    committed = true;
    say('ok', `已提交: ${message || 'chore(icons): update icons'}`);
  } else {
    say('info', '没有需要提交的变更，直接推送');
  }

  const branch = await branchOf(repoRoot);
  const remote = url || (await remoteOf(repoRoot));
  if (!remote) throw new Error('未配置 GitHub 仓库地址');
  const target = authUrl(remote, token);
  const via = proxy ? `（代理 ${proxy}）` : '';
  res = await run('git', [...proxyArgs(proxy), 'push', target, `HEAD:${branch}`], repoRoot, 600000);
  if (res.code !== 0) {
    res = await run('git', [...proxyArgs(proxy), 'push', '-u', 'origin', `HEAD:${branch}`], repoRoot, 600000);
  }
  if (res.code !== 0) {
    throw new Error('git push 失败' + via + ': ' + mask((res.stderr || res.stdout).trim(), token));
  }
  say('ok', `已推送到 ${redactUrl(remote)}（${branch}）${via}`);
  return { committed, pushed: true, changed: changedCount };
}

/**
 * 拉取远程更新（fast-forward）
 */
export async function gitPullAll(repoRoot, { url = '', token = '', proxy = '', onLog } = {}) {
  const say = (level, text) => onLog?.(level, text);
  if (!exists(path.join(repoRoot, '.git'))) throw new Error('项目文件夹不是 git 仓库');
  const branch = await branchOf(repoRoot);
  const remote = url || (await remoteOf(repoRoot));
  if (!remote) throw new Error('未配置 GitHub 仓库地址');
  const target = authUrl(remote, token);
  const via = proxy ? `（代理 ${proxy}）` : '';
  say('info', `正在拉取 ${redactUrl(remote)}（${branch}）${via}…`);
  const res = await run(
    'git',
    [...proxyArgs(proxy), 'pull', '--ff-only', target, branch],
    repoRoot,
    600000,
  );
  if (res.code !== 0) {
    throw new Error('git pull 失败' + via + ': ' + mask((res.stderr || res.stdout).trim(), token));
  }
  say('ok', '项目已更新到最新');
  return { ok: true, branch };
}
