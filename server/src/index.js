import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApi } from './api.js';
import { authGuard } from './auth.js';
import { ensureDirs, WEB_DIST } from './paths.js';
import { loadStore } from './lib/store.js';
import { loadConfig } from './config.js';
import { ensureRepoIndex } from './lib/repo.js';

ensureDirs();
loadConfig();
loadStore();
ensureRepoIndex();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '40mb' }));
app.use('/api', authGuard);
app.use('/api', createApi());

if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST, { maxAge: '1h', index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .send('前端尚未构建。开发模式请访问 Vite 地址，或运行 npm run build 后重启。');
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status && err.status >= 400 ? err.status : 400;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || '请求失败' });
});

const port = Number(process.env.PORT || 8901);
app.listen(port, '0.0.0.0', () => {
  console.log(`HD-Icons Studio API 已启动: http://localhost:${port}`);
});
