import { api, getAuth, isNotable, normalizeUrl, DEFAULT_SERVER } from './api.js';

const $ = (sel) => document.querySelector(sel);
const noteEl = $('#note');
const statusEl = $('#status');

let windowId = null;
let mode = 'login';
// The tab whose notepad is showing.
let current = { tabId: null, url: '', title: '', favicon: '' };
let page = null;
let dirty = false;
let saveTimer = null;
let loadSeq = 0;

/* ---------------- Helpers ---------------- */

const domainOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function relTime(iso) {
  const seconds = (new Date(iso) - Date.now()) / 1000;
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}

function faviconEl(url, src) {
  const letter = document.createElement('span');
  letter.className = 'fav-letter';
  letter.textContent = domainOf(url)[0]?.toUpperCase() || '·';
  if (!src) return letter;
  const img = document.createElement('img');
  img.className = 'fav';
  img.alt = '';
  img.src = src;
  img.addEventListener('error', () => img.replaceWith(letter), { once: true });
  return img;
}

const sendToTab = (message) =>
  current.tabId != null ? chrome.tabs.sendMessage(current.tabId, message).catch(() => null) : null;

/* ---------------- Login ---------------- */

function setMode(next) {
  mode = next;
  for (const btn of document.querySelectorAll('.segmented button')) {
    btn.setAttribute('aria-selected', String(btn.dataset.mode === mode));
  }
  const form = $('#login-form');
  form.querySelector('button[type=submit]').textContent = mode === 'login' ? 'Log in' : 'Create account';
  form.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#password-hint').hidden = mode === 'login';
  $('#login .error').textContent = '';
}

async function showLogin() {
  $('#main').hidden = true;
  $('#login').hidden = false;
  const { server } = await getAuth();
  $('#login-form').server.value = server;
}

async function submitLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#login .error');
  const button = form.querySelector('button[type=submit]');
  const email = form.email.value.trim();
  const password = form.password.value;
  const server = (form.server.value.trim() || DEFAULT_SERVER).replace(/\/+$/, '');
  if (!email || !password) {
    error.textContent = 'Enter your email and password.';
    return;
  }

  error.textContent = '';
  button.disabled = true;
  try {
    await chrome.storage.local.set({ server });
    const { token, user } = await api(`/auth/${mode}`, { method: 'POST', body: { email, password } });
    form.reset();
    await chrome.storage.local.set({ token, email: user.email }); // triggers showMain via onChanged
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

/* ---------------- Notepad ---------------- */

async function showMain() {
  $('#login').hidden = true;
  $('#main').hidden = false;
  const { email, server } = await getAuth();
  $('#dashboard').href = server + '/';
  $('#logout').title = email ? `Logged in as ${email}` : '';
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) await loadTab(tab);
}

function renderHeader() {
  $('#page-fav').replaceChildren(faviconEl(current.url, current.favicon));
  $('#page-title').textContent = current.title || current.url || 'New tab';
  $('#page-domain').textContent = domainOf(current.url) || current.url;
}

async function loadTab(tab) {
  await flushSave();
  const seq = ++loadSeq;
  current = { tabId: tab.id, url: tab.url || '', title: tab.title || '', favicon: tab.favIconUrl || '' };
  page = null;
  renderHeader();

  const supported = isNotable(current.url);
  $('#unsupported').hidden = supported;
  $('#note-section').hidden = !supported;
  $('#hl-section').hidden = !supported;
  if (!supported) return;

  noteEl.value = '';
  noteEl.disabled = true;
  renderHighlights();
  setStatus('Loading…');
  // The free hosted server sleeps when idle and takes up to a minute to wake.
  const slow = setTimeout(() => {
    if (seq === loadSeq && noteEl.disabled) setStatus('Waking up the server… this can take up to a minute.');
  }, 4000);
  try {
    const { page: found } = await api(`/pages/lookup?url=${encodeURIComponent(current.url)}`);
    if (seq !== loadSeq) return;
    page = found;
    noteEl.value = page?.note ?? '';
    setStatus(page ? `Saved ${relTime(page.updatedAt)}` : '');
    renderHighlights();
  } catch (err) {
    if (seq !== loadSeq) return;
    setStatus(err.message, true);
  } finally {
    clearTimeout(slow);
    if (seq === loadSeq) noteEl.disabled = false;
  }
}

async function save({ keepalive = false } = {}) {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const target = { ...current };
  const note = noteEl.value;
  try {
    const { page: saved } = await api('/pages', {
      method: 'PUT',
      body: { url: target.url, title: target.title, favicon: target.favicon, note },
      keepalive,
    });
    if (target.tabId === current.tabId && target.url === current.url) {
      page = saved;
      if (!dirty) setStatus(saved ? 'Saved' : '');
    }
  } catch (err) {
    if (target.url === current.url) {
      dirty = true;
      setStatus(`Not saved. ${err.message}`, true);
    }
  }
}

const flushSave = () => (dirty ? save() : Promise.resolve());

noteEl.addEventListener('input', () => {
  dirty = true;
  setStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
});

/* ---------------- Highlights ---------------- */

const X_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 0 0-1.06-1.06L10 8.94 5.28 4.22Z"/></svg>';

function renderHighlights() {
  const list = page?.highlights ?? [];
  $('#hl-count').textContent = list.length ? `· ${list.length}` : '';
  $('#hl-hint').hidden = list.length > 2;
  $('#hl-list').replaceChildren(
    ...list.map((h) => {
      const li = document.createElement('li');
      li.dataset.color = h.color;

      const text = document.createElement('button');
      text.type = 'button';
      text.className = 'hl-text';
      text.title = 'Show on page';
      text.textContent = h.text;
      text.addEventListener('click', () => sendToTab({ type: 'margin:scroll-to', id: h.id }));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn';
      del.title = 'Delete highlight';
      del.setAttribute('aria-label', 'Delete highlight');
      del.innerHTML = X_ICON;
      del.addEventListener('click', () => deleteHighlight(h.id));

      li.append(text, del);
      return li;
    }),
  );
}

async function deleteHighlight(id) {
  try {
    await api(`/highlights/${id}`, { method: 'DELETE' });
    sendToTab({ type: 'margin:remove', id });
    if (page) page.highlights = page.highlights.filter((h) => h.id !== id);
    renderHighlights();
  } catch (err) {
    setStatus(err.message, true);
  }
}

async function refreshHighlights() {
  try {
    const { page: fresh } = await api(`/pages/lookup?url=${encodeURIComponent(current.url)}`);
    if (!fresh) return;
    page = { ...fresh, note: page?.note ?? fresh.note };
    renderHighlights();
  } catch {
    /* keep what we have */
  }
}

/* ---------------- Wiring ---------------- */

chrome.tabs.onActivated.addListener(async ({ tabId, windowId: win }) => {
  if (win !== windowId || $('#main').hidden) return;
  loadTab(await chrome.tabs.get(tabId));
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (tabId !== current.tabId || $('#main').hidden) return;
  if (info.url && normalizeUrl(info.url) !== normalizeUrl(current.url)) {
    loadTab(tab);
    return;
  }
  if (info.title || info.favIconUrl) {
    current.title = tab.title || current.title;
    current.favicon = tab.favIconUrl || current.favicon;
    renderHeader();
  }
  if (info.status === 'complete' && isNotable(current.url)) refreshHighlights();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'margin:changed' && message.url === normalizeUrl(current.url)) refreshHighlights();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !('token' in changes)) return;
  changes.token.newValue ? showMain() : showLogin();
});

// Save before the panel closes.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save({ keepalive: true });
});

for (const btn of document.querySelectorAll('.segmented button')) {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
}
$('#login-form').addEventListener('submit', submitLogin);
$('#logout').addEventListener('click', async () => {
  await flushSave();
  await chrome.storage.local.remove(['token', 'email']);
});

(async function init() {
  windowId = (await chrome.windows.getCurrent()).id;
  const { token } = await getAuth();
  token ? showMain() : showLogin();
})();
