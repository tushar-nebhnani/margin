const $ = (sel, root = document) => root.querySelector(sel);

/** Tiny element builder. Strings always become text nodes, so user content is never parsed as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

const svg = (path) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 20 20');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<path d="${path}"/>`;
  return el;
};
const X_ICON =
  'M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 0 0-1.06-1.06L10 8.94 5.28 4.22Z';

const TOKEN_KEY = 'margin.token';
const state = {
  token: localStorage.getItem(TOKEN_KEY),
  user: null,
  pages: [],
  query: '',
  domain: null,
  mode: 'login',
  editingId: null,
};

/* ---------------- API ---------------- */

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error("Can't reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    logout();
    throw new Error(data.error || 'Your session expired. Log in again.');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

/* ---------------- Helpers ---------------- */

const domainOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function relTime(iso) {
  const seconds = (new Date(iso) - Date.now()) / 1000;
  const units = [
    ['year', 31536000], ['month', 2592000], ['week', 604800],
    ['day', 86400], ['hour', 3600], ['minute', 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

function favicon(page) {
  const letter = h('span', { class: 'fav-letter', 'aria-hidden': 'true' }, domainOf(page.url)[0]?.toUpperCase() || '?');
  if (!page.favicon) return letter;
  const img = h('img', { class: 'fav', src: page.favicon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(letter), { once: true });
  return img;
}

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------------- Auth ---------------- */

function setMode(mode) {
  state.mode = mode;
  for (const btn of document.querySelectorAll('.segmented button')) {
    btn.setAttribute('aria-selected', String(btn.dataset.mode === mode));
  }
  const form = $('#auth-form');
  form.querySelector('button[type=submit]').textContent = mode === 'login' ? 'Log in' : 'Create account';
  form.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#password-hint').hidden = mode === 'login';
  $('.form-error').textContent = '';
}

function showAuth() {
  if ($('#editor').open) $('#editor').close();
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#auth-form').email.focus();
}

async function submitAuth(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type=submit]');
  const error = $('.form-error');
  const email = form.email.value.trim();
  const password = form.password.value;
  if (!email || !password) {
    error.textContent = 'Enter your email and password.';
    return;
  }

  error.textContent = '';
  button.disabled = true;
  try {
    const { token, user } = await api(`/auth/${state.mode}`, { method: 'POST', body: { email, password } });
    state.token = token;
    state.user = user;
    localStorage.setItem(TOKEN_KEY, token);
    form.reset();
    await enterApp();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

function logout() {
  state.token = null;
  state.user = null;
  state.pages = [];
  state.domain = null;
  localStorage.removeItem(TOKEN_KEY);
  showAuth();
}

/* ---------------- Notes list ---------------- */

async function enterApp() {
  $('#auth').hidden = true;
  $('#app').hidden = false;
  $('#user-email').textContent = state.user.email;
  await loadPages();
}

async function loadPages() {
  try {
    const { pages } = await api('/pages');
    state.pages = pages;
    render();
  } catch (err) {
    if (state.token) toast(err.message);
  }
}

function visiblePages() {
  const q = state.query.trim().toLowerCase();
  return state.pages.filter((p) => {
    if (state.domain && domainOf(p.url) !== state.domain) return false;
    if (!q) return true;
    return [p.title, p.url, p.note, ...p.highlights.map((x) => x.text)].some((s) => s.toLowerCase().includes(q));
  });
}

function render() {
  if (state.domain && !state.pages.some((p) => domainOf(p.url) === state.domain)) state.domain = null;
  renderDomains();
  renderGrid();
}

function renderDomains() {
  const counts = new Map();
  const sample = new Map();
  for (const p of state.pages) {
    const d = domainOf(p.url);
    counts.set(d, (counts.get(d) || 0) + 1);
    if (!sample.has(d)) sample.set(d, p);
  }
  const domains = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const item = (domain, label, n, icon) =>
    h('li', {},
      h('button', {
        type: 'button',
        'aria-current': String(state.domain === domain),
        onclick: () => { state.domain = domain; render(); },
      }, icon, h('span', { class: 'name' }, label), h('span', { class: 'n' }, n)));

  $('#domains').replaceChildren(
    item(null, 'All sites', state.pages.length, null),
    ...domains.map(([d, n]) => item(d, d, n, favicon(sample.get(d)))),
  );
}

function renderGrid() {
  const pages = visiblePages();
  $('#view-title').textContent = state.domain || 'All notes';
  $('#count').textContent = state.pages.length ? plural(pages.length, 'page') : '';
  $('#grid').replaceChildren(...pages.map(card));

  const empty = $('#empty');
  empty.hidden = pages.length > 0;
  if (!state.pages.length) {
    empty.replaceChildren(
      h('h2', {}, 'No notes yet'),
      h('p', {}, 'Notes and highlights you save with the Margin extension show up here.'),
      h('ol', {},
        h('li', {}, 'Open any webpage and click the Margin icon in the toolbar.'),
        h('li', {}, 'Log in with this account and start typing.'),
        h('li', {}, 'To highlight, select text, right-click and choose Highlight with Margin.')),
    );
  } else if (!pages.length) {
    empty.replaceChildren(h('h2', {}, 'No matches'), h('p', {}, `Nothing matches “${state.query.trim()}”.`));
  }
}

function card(page) {
  const hls = page.highlights;
  const open = () => openEditor(page.id);
  return h('article', {
    class: 'card',
    tabindex: '0',
    onclick: open,
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } },
  },
    h('div', { class: 'card-site' },
      favicon(page),
      h('span', { class: 'domain' }, domainOf(page.url)),
      h('time', { datetime: page.updatedAt, title: new Date(page.updatedAt).toLocaleString() }, relTime(page.updatedAt))),
    h('h2', { class: 'card-title' }, page.title || page.url),
    page.note.trim() && h('p', { class: 'card-note' }, page.note),
    hls.length > 0 && h('div', { class: 'card-hls' },
      hls.slice(0, 3).map((x) => h('p', { dataset: { color: x.color } }, x.text)),
      hls.length > 3 && h('p', { class: 'more' }, `+${plural(hls.length - 3, 'more highlight')}`)),
  );
}

/* ---------------- Editor ---------------- */

const editor = $('#editor');
const noteInput = $('#editor-note');
const editorStatus = $('.editor-status');
let saveTimer = null;
let dirty = false;
let deleteArmTimer = null;

const editingPage = () => state.pages.find((p) => p.id === state.editingId);

function setEditorStatus(text, isError = false) {
  editorStatus.textContent = text;
  editorStatus.classList.toggle('error', isError);
}

function openEditor(id) {
  const page = state.pages.find((p) => p.id === id);
  if (!page) return;
  state.editingId = id;
  dirty = false;

  $('.editor-fav').replaceChildren(favicon(page));
  const title = $('#editor-title');
  title.textContent = page.title || page.url;
  title.href = page.url;
  $('.editor-url').textContent = page.url;
  noteInput.value = page.note;
  setEditorStatus(`Last edited ${relTime(page.updatedAt)}`);
  renderEditorHighlights(page);
  disarmDelete();
  editor.showModal();
  noteInput.focus();
  noteInput.setSelectionRange(noteInput.value.length, noteInput.value.length);
}

function renderEditorHighlights(page) {
  const section = $('.editor-hls');
  section.hidden = page.highlights.length === 0;
  section.querySelector('ul').replaceChildren(
    ...page.highlights.map((x) =>
      h('li', { dataset: { color: x.color } },
        h('p', {}, x.text),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Delete highlight', title: 'Delete highlight',
          onclick: () => deleteHighlight(x.id),
        }, svg(X_ICON)))),
  );
}

function replacePage(page) {
  const i = state.pages.findIndex((p) => p.id === page.id);
  if (i !== -1) state.pages[i] = page;
}

async function saveNote() {
  clearTimeout(saveTimer);
  if (!dirty || state.editingId == null) return;
  dirty = false;
  const id = state.editingId;
  setEditorStatus('Saving…');
  try {
    const { page } = await api(`/pages/${id}`, { method: 'PATCH', body: { note: noteInput.value } });
    replacePage(page);
    if (state.editingId === id) setEditorStatus('Saved');
  } catch (err) {
    dirty = true;
    setEditorStatus(`Couldn't save. ${err.message}`, true);
  }
}

async function deleteHighlight(highlightId) {
  try {
    const { page } = await api(`/highlights/${highlightId}`, { method: 'DELETE' });
    if (!page) {
      state.pages = state.pages.filter((p) => p.id !== state.editingId);
      editor.close();
      return;
    }
    replacePage(page);
    renderEditorHighlights(page);
  } catch (err) {
    toast(err.message);
  }
}

function disarmDelete() {
  clearTimeout(deleteArmTimer);
  const btn = $('#delete-page');
  btn.classList.remove('armed');
  btn.textContent = 'Delete page notes';
}

async function deletePage() {
  const btn = $('#delete-page');
  if (!btn.classList.contains('armed')) {
    btn.classList.add('armed');
    btn.textContent = 'Click again to delete';
    deleteArmTimer = setTimeout(disarmDelete, 3000);
    return;
  }
  disarmDelete();
  const id = state.editingId;
  try {
    await api(`/pages/${id}`, { method: 'DELETE' });
    dirty = false;
    state.pages = state.pages.filter((p) => p.id !== id);
    editor.close();
    toast('Page notes deleted');
  } catch (err) {
    toast(err.message);
  }
}

noteInput.addEventListener('input', () => {
  dirty = true;
  setEditorStatus('Editing…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNote, 600);
});

editor.addEventListener('close', async () => {
  await saveNote();
  state.editingId = null;
  render();
});
editor.addEventListener('click', (e) => {
  if (e.target === editor || e.target.closest('[data-close]')) editor.close();
});
$('#delete-page').addEventListener('click', deletePage);

/* ---------------- Wiring ---------------- */

for (const btn of document.querySelectorAll('.segmented button')) {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
}
$('#auth-form').addEventListener('submit', submitAuth);
$('#logout').addEventListener('click', logout);
$('#search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderGrid();
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !$('#app').hidden && !editor.open && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault();
    $('#search').focus();
  }
});
// Pick up notes saved from the extension while this tab was in the background.
window.addEventListener('focus', () => {
  if (state.user && !editor.open) loadPages();
});

async function boot() {
  if (!state.token) return showAuth();
  try {
    const { user } = await api('/me');
    state.user = user;
    await enterApp();
  } catch {
    logout();
  }
}

boot();
