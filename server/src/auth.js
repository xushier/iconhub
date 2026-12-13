import crypto from 'node:crypto';

const COOKIE_NAME = 'hd_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

function authUsername() {
  return process.env.AUTH_USERNAME || 'admin';
}

function authPassword() {
  return process.env.AUTH_PASSWORD || 'admin';
}

function secret() {
  const base = `hd-icons-studio::${process.env.AUTH_SECRET || ''}::${authPassword()}`;
  return crypto.createHash('sha256').update(base).digest();
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(digest(a), digest(b));
}

export function issueSession(username) {
  const payload = Buffer.from(
    JSON.stringify({ u: username, exp: Date.now() + SESSION_SECONDS * 1000 }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readSession(req) {
  const header = String(req.headers.cookie || '');
  const entry = header
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (!entry) return null;
  const token = entry.slice(COOKIE_NAME.length + 1);
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return null;
  const expected = sign(payload);
  const given = Buffer.from(mac);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.u || !data.exp || data.exp < Date.now()) return null;
    return data.u;
  } catch {
    return null;
  }
}

export function checkCredentials(username, password) {
  return safeEqual(username, authUsername()) && safeEqual(password, authPassword());
}

export function setSessionCookie(res, token, secure) {
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_SECONDS}`,
  ];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

const PUBLIC_PATHS = new Set(['/auth/login', '/auth/status', '/auth/logout', '/health']);

export function authGuard(req, res, next) {
  if (PUBLIC_PATHS.has(req.path)) return next();
  const username = readSession(req);
  if (!username) {
    res.status(401).json({ error: '请先登录' });
    return;
  }
  req.user = username;
  next();
}

export function isDefaultPassword() {
  return !process.env.AUTH_PASSWORD;
}
