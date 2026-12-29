import { Router } from 'express';
import { query, one } from './db.js';

const COLORS = new Set(['yellow', 'green', 'blue', 'pink']);

/** Notes belong to a page's URL without its #hash. Only http(s) pages are allowed. */
export function normalizeUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

const clip = (value, max) => String(value ?? '').slice(0, max);
// Chrome sometimes hands over huge data: URLs for favicons; skip those.
const cleanFavicon = (value) => {
  const s = String(value ?? '');
  return s.length <= 2048 ? s : '';
};
/** Route ids → a valid Postgres integer (0 never matches a row). */
const toId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : 0;
};
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

const toHighlight = (h) => ({ id: h.id, text: h.text, color: h.color, createdAt: iso(h.created_at) });

function toPage(row, highlights = []) {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    favicon: row.favicon,
    note: row.note,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    highlights,
  };
}

async function pageWithHighlights(row) {
  if (!row) return null;
  const hls = await query('SELECT * FROM highlights WHERE page_id = $1 ORDER BY created_at, id', [row.id]);
  return toPage(row, hls.map(toHighlight));
}

const getPage = (userId, id) => one('SELECT * FROM pages WHERE user_id = $1 AND id = $2', [userId, id]);
const getPageByUrl = (userId, url) => one('SELECT * FROM pages WHERE user_id = $1 AND url = $2', [userId, url]);

async function highlightCount(pageId) {
  const row = await one('SELECT COUNT(*)::int AS n FROM highlights WHERE page_id = $1', [pageId]);
  return row.n;
}

/** Create the page row if needed (keeping its stored title/favicon when none is given). */
function upsertPage(userId, { url, title, favicon }) {
  return one(
    `INSERT INTO pages (user_id, url, title, favicon) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, url) DO UPDATE SET
       title   = CASE WHEN EXCLUDED.title   <> '' THEN EXCLUDED.title   ELSE pages.title   END,
       favicon = CASE WHEN EXCLUDED.favicon <> '' THEN EXCLUDED.favicon ELSE pages.favicon END
     RETURNING *`,
    [userId, url, clip(title, 500), cleanFavicon(favicon)],
  );
}

/** A page with no note and no highlights has nothing worth keeping. */
async function pruneIfEmpty(pageId) {
  const deleted = await query(
    `DELETE FROM pages p WHERE p.id = $1 AND btrim(p.note) = ''
       AND NOT EXISTS (SELECT 1 FROM highlights h WHERE h.page_id = p.id)
     RETURNING id`,
    [pageId],
  );
  return deleted.length > 0;
}

export const pagesRouter = Router();

pagesRouter.get('/me', (req, res) => res.json({ user: req.user }));

// Delete the account and everything in it.
pagesRouter.delete('/me', async (req, res) => {
  await query('DELETE FROM users WHERE id = $1', [req.user.id]);
  res.json({ ok: true });
});

// Every page with notes or highlights, newest first.
pagesRouter.get('/pages', async (req, res) => {
  const rows = await query('SELECT * FROM pages WHERE user_id = $1 ORDER BY updated_at DESC', [req.user.id]);
  const byPage = new Map(rows.map((r) => [r.id, []]));
  const hls = await query(
    `SELECT h.* FROM highlights h JOIN pages p ON p.id = h.page_id
     WHERE p.user_id = $1 ORDER BY h.created_at, h.id`,
    [req.user.id],
  );
  for (const h of hls) byPage.get(h.page_id)?.push(toHighlight(h));
  res.json({ pages: rows.map((r) => toPage(r, byPage.get(r.id))) });
});

// The notepad for one URL (used by the extension).
pagesRouter.get('/pages/lookup', async (req, res) => {
  const url = normalizeUrl(req.query.url);
  if (!url) return res.json({ page: null });
  res.json({ page: await pageWithHighlights(await getPageByUrl(req.user.id, url)) });
});

// Save the note for a URL, creating the page if needed.
pagesRouter.put('/pages', async (req, res) => {
  const url = normalizeUrl(req.body?.url);
  if (!url) return res.status(400).json({ error: 'Notes can only be saved on http(s) pages.' });
  const note = clip(req.body?.note, 200_000);

  if (!note.trim()) {
    const existing = await getPageByUrl(req.user.id, url);
    if (!existing) return res.json({ page: null });
    if ((await highlightCount(existing.id)) === 0) {
      await query('DELETE FROM pages WHERE id = $1', [existing.id]);
      return res.json({ page: null });
    }
  }

  const page = await upsertPage(req.user.id, { url, title: req.body?.title, favicon: req.body?.favicon });
  const updated = await one('UPDATE pages SET note = $1, updated_at = now() WHERE id = $2 RETURNING *', [
    note,
    page.id,
  ]);
  res.json({ page: await pageWithHighlights(updated) });
});

// Edit a note from the dashboard.
pagesRouter.patch('/pages/:id', async (req, res) => {
  const updated = await one(
    'UPDATE pages SET note = $1, updated_at = now() WHERE user_id = $2 AND id = $3 RETURNING *',
    [clip(req.body?.note, 200_000), req.user.id, toId(req.params.id)],
  );
  if (!updated) return res.status(404).json({ error: 'That page no longer exists.' });
  res.json({ page: await pageWithHighlights(updated) });
});

pagesRouter.delete('/pages/:id', async (req, res) => {
  const deleted = await query('DELETE FROM pages WHERE user_id = $1 AND id = $2 RETURNING id', [
    req.user.id,
    toId(req.params.id),
  ]);
  if (!deleted.length) return res.status(404).json({ error: 'That page no longer exists.' });
  res.json({ ok: true });
});

pagesRouter.post('/highlights', async (req, res) => {
  const url = normalizeUrl(req.body?.url);
  if (!url) return res.status(400).json({ error: 'Highlights can only be saved on http(s) pages.' });
  const text = clip(req.body?.text, 10_000).trim();
  if (!text) return res.status(400).json({ error: 'Select some text to highlight.' });
  const color = COLORS.has(req.body?.color) ? req.body.color : 'yellow';

  const page = await upsertPage(req.user.id, { url, title: req.body?.title, favicon: req.body?.favicon });
  const highlight = await one('INSERT INTO highlights (page_id, text, color) VALUES ($1, $2, $3) RETURNING *', [
    page.id,
    text,
    color,
  ]);
  const updated = await one('UPDATE pages SET updated_at = now() WHERE id = $1 RETURNING *', [page.id]);
  res.status(201).json({ highlight: toHighlight(highlight), page: await pageWithHighlights(updated) });
});

pagesRouter.delete('/highlights/:id', async (req, res) => {
  const row = await one(
    `DELETE FROM highlights h USING pages p
     WHERE h.page_id = p.id AND h.id = $1 AND p.user_id = $2
     RETURNING h.page_id`,
    [toId(req.params.id), req.user.id],
  );
  if (!row) return res.status(404).json({ error: 'That highlight no longer exists.' });

  const removed = await pruneIfEmpty(row.page_id);
  res.json({ page: removed ? null : await pageWithHighlights(await getPage(req.user.id, row.page_id)) });
});
