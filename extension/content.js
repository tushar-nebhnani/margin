// Draws Margin highlights on the page. Runs in every http(s) tab.
(() => {
  if (window.__marginContent) return; // may be injected twice (manifest + on demand)
  window.__marginContent = true;

  const MARK_CLASS = 'margin-hl';
  const SKIP = 'script, style, noscript, textarea, select, option, template, [contenteditable=""], [contenteditable="true"], .margin-toast-host';

  injectStyles();

  function injectStyles() {
    if (document.getElementById('margin-styles')) return;
    const style = document.createElement('style');
    style.id = 'margin-styles';
    style.textContent = `
      mark.${MARK_CLASS} {
        background: #ffe873; color: #1d1b18 !important; border-radius: 2px; padding: 0;
        -webkit-box-decoration-break: clone; box-decoration-break: clone;
        transition: box-shadow 200ms ease;
      }
      mark.${MARK_CLASS} * { color: #1d1b18 !important; }
      mark.${MARK_CLASS}[data-color="green"] { background: #bdf0ad; }
      mark.${MARK_CLASS}[data-color="blue"] { background: #c0e0ff; }
      mark.${MARK_CLASS}[data-color="pink"] { background: #ffc8e0; }
      mark.${MARK_CLASS}.margin-flash { box-shadow: 0 0 0 3px rgba(255, 170, 0, 0.6); }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  const marksFor = (id) =>
    document.querySelectorAll(`mark.${MARK_CLASS}[data-margin-id="${CSS.escape(String(id))}"]`);

  function acceptText(node) {
    if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_ACCEPT;
  }

  /** Wrap every text node inside `range` in a <mark>. Works across element boundaries. */
  function wrapRange(range, id, color) {
    let root = range.commonAncestorContainer;
    if (root.nodeType === Node.TEXT_NODE) root = root.parentNode;

    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (range.intersectsNode(n) ? acceptText(n) : NodeFilter.FILTER_REJECT),
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);

    const marks = [];
    for (const node of nodes) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;

      let target = node;
      if (start > 0) target = target.splitText(start);
      if (end - start < target.nodeValue.length) target.splitText(end - start);
      // Whitespace between blocks (e.g. between two <p>) would leave odd yellow gaps.
      if (!target.nodeValue.trim() && nodes.length > 1) continue;

      const mark = document.createElement('mark');
      mark.className = MARK_CLASS;
      mark.dataset.marginId = String(id);
      mark.dataset.color = color;
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
      marks.push(mark);
    }
    return marks;
  }

  /**
   * Find `text` in the page, ignoring whitespace entirely, so it still matches when the
   * page's line breaks or spacing differ from what the selection reported.
   */
  function findRange(text) {
    const needle = text.replace(/\s+/g, '');
    if (!needle || !document.body) return null;

    const chunks = [];
    let haystack = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: acceptText });
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const stripped = node.nodeValue.replace(/\s+/g, '');
      if (!stripped) continue;
      chunks.push({ node, start: haystack.length });
      haystack += stripped;
    }

    const at = haystack.indexOf(needle);
    if (at === -1) return null;

    // Map a position in the stripped haystack back to (text node, offset).
    const locate = (pos) => {
      let i = chunks.length - 1;
      while (i > 0 && chunks[i].start > pos) i--;
      const { node, start } = chunks[i];
      let remaining = pos - start;
      const value = node.nodeValue;
      for (let k = 0; k < value.length; k++) {
        if (/\s/.test(value[k])) continue;
        if (remaining === 0) return { node, offset: k };
        remaining--;
      }
      return { node, offset: value.length };
    };

    const from = locate(at);
    const to = locate(at + needle.length - 1);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset + 1);
    return range;
  }

  function unwrap(id) {
    for (const mark of marksFor(id)) {
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  }

  function clearAll() {
    const ids = new Set([...document.querySelectorAll(`mark.${MARK_CLASS}`)].map((m) => m.dataset.marginId));
    ids.forEach(unwrap);
  }

  function wrapSelection(color) {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const text = selection
      .toString()
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();
    if (!text) return null;

    const tempId = `pending-${Date.now()}`;
    const marks = wrapRange(selection.getRangeAt(0), tempId, color);
    selection.removeAllRanges();
    if (!marks.length) return null;
    return { text, tempId };
  }

  /* -------- Restoring saved highlights -------- */

  let loadToken = 0;

  async function restore() {
    const token = ++loadToken;
    let response;
    try {
      response = await chrome.runtime.sendMessage({ type: 'margin:get-highlights', url: location.href });
    } catch {
      return; // extension reloaded or unavailable
    }
    if (token !== loadToken) return;
    clearAll();

    let pending = response?.highlights ?? [];
    // Content on dynamic pages may arrive late, so retry the ones we couldn't place.
    for (const delay of [0, 1500, 4000]) {
      if (!pending.length) break;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (token !== loadToken) return;
      pending = pending.filter((h) => {
        if (marksFor(h.id).length) return false;
        const range = findRange(h.text);
        return !(range && wrapRange(range, h.id, h.color).length);
      });
    }
  }

  function flash(id) {
    const marks = [...marksFor(id)];
    if (!marks.length) {
      toast('That highlight isn’t visible on this page right now.');
      return;
    }
    marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    marks.forEach((m) => m.classList.add('margin-flash'));
    setTimeout(() => marks.forEach((m) => m.classList.remove('margin-flash')), 1400);
  }

  /* -------- Toast (in a shadow root so page styles can't touch it) -------- */

  let toastTimer;
  function toast(text) {
    let host = document.querySelector('.margin-toast-host');
    if (!host) {
      host = document.createElement('div');
      host.className = 'margin-toast-host';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          div { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; max-width: 340px;
                padding: 10px 14px; border-radius: 10px; background: #1d1b18; color: #f5f3ee;
                font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, sans-serif;
                box-shadow: 0 8px 24px rgba(0,0,0,.25); }
        </style><div role="status"></div>`;
      document.documentElement.appendChild(host);
    }
    const box = host.shadowRoot.querySelector('div');
    box.textContent = text;
    host.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (host.hidden = true), 4000);
  }

  /* -------- Messages from the extension -------- */

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message?.type) {
      case 'margin:wrap-selection':
        sendResponse(wrapSelection(message.color));
        break;
      case 'margin:confirm':
        for (const mark of marksFor(message.tempId)) mark.dataset.marginId = String(message.id);
        sendResponse(true);
        break;
      case 'margin:remove':
        unwrap(message.id);
        sendResponse(true);
        break;
      case 'margin:scroll-to':
        flash(message.id);
        sendResponse(true);
        break;
      case 'margin:refresh':
        restore();
        sendResponse(true);
        break;
      case 'margin:toast':
        toast(message.text);
        sendResponse(true);
        break;
    }
  });

  // Logging in or out in the side panel changes which highlights to show.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ('token' in changes || 'server' in changes)) restore();
  });

  restore();
})();
