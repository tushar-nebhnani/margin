// Shared by the background service worker and the side panel.

// The hosted Margin server. Use http://localhost:4000 when running server/ yourself.
export const DEFAULT_SERVER = 'https://margin-notes-gup5.onrender.com';

export async function getAuth() {
  const { token = null, email = null, server = DEFAULT_SERVER } = await chrome.storage.local.get([
    'token',
    'email',
    'server',
  ]);
  return { token, email, server: server.replace(/\/+$/, '') };
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  const { token, server } = await getAuth();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${server}/api${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      keepalive,
    });
  } catch {
    throw new ApiError(`Can't reach the Margin server at ${server}. Is it running?`, 0);
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) await chrome.storage.local.remove(['token', 'email']);
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status}).`, res.status);
  return data;
}

/** Margin only works on regular web pages. */
export const isNotable = (url) => /^https?:\/\//.test(url || '');

/** Same rule as the server: one notepad per URL, ignoring the #hash. */
export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.toString();
  } catch {
    return url || '';
  }
}
