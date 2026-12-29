import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { authRouter, requireAuth } from './auth.js';
import { pagesRouter } from './pages.js';
import { dbKind } from './db.js';

const app = express();
// Behind Render's proxy: use the real client IP for rate limiting.
app.set('trust proxy', 1);

app.get('/healthz', (req, res) => res.json({ ok: true }));

// Auth is a bearer token (no cookies), so reflecting any origin is safe and lets
// the extension (chrome-extension://…) call the API.
app.use(cors({ origin: true, allowedHeaders: ['Content-Type', 'Authorization'] }));
app.use(express.json({ limit: '1mb' }));

app.use('/api/auth', authRouter);
app.use('/api', requireAuth, pagesRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// The web dashboard.
app.use(express.static(path.resolve(import.meta.dirname, '../public')));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: status === 500 ? 'Something went wrong on the server.' : err.message });
});

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`Margin is running → http://localhost:${port} (database: ${dbKind})`);
});
