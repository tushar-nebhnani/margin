import { api, getAuth, isNotable, normalizeUrl } from './api.js';

const COLORS = [
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['pink', 'Pink'],
];

// Clicking the toolbar icon opens the notepad in the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'margin-highlight',
      title: 'Highlight with Margin',
      contexts: ['selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    });
    for (const [color, label] of COLORS) {
      chrome.contextMenus.create({
        id: `margin-highlight:${color}`,
        parentId: 'margin-highlight',
        title: label,
        contexts: ['selection'],
      });
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const [id, color] = String(info.menuItemId).split(':');
  if (id === 'margin-highlight') highlightSelection(tab, color || 'yellow');
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'highlight-selection') return;
  tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  highlightSelection(tab, 'yellow');
});

/** Message the content script, injecting it first if the tab was open before Margin was installed. */
async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      return null;
    }
  }
}

const toast = (tabId, text) => sendToTab(tabId, { type: 'margin:toast', text });

async function highlightSelection(tab, color) {
  if (!tab?.id || !isNotable(tab.url)) return;

  const { token } = await getAuth();
  if (!token) {
    toast(tab.id, 'Log in to Margin first: click the Margin icon in the toolbar.');
    return;
  }

  // The content script marks the selection right away, then we save it.
  const wrapped = await sendToTab(tab.id, { type: 'margin:wrap-selection', color });
  if (!wrapped?.text) return;

  try {
    const { highlight } = await api('/highlights', {
      method: 'POST',
      body: { url: tab.url, title: tab.title, favicon: tab.favIconUrl, text: wrapped.text, color },
    });
    await sendToTab(tab.id, { type: 'margin:confirm', tempId: wrapped.tempId, id: highlight.id });
    chrome.runtime.sendMessage({ type: 'margin:changed', url: normalizeUrl(tab.url) }).catch(() => {});
  } catch (err) {
    await sendToTab(tab.id, { type: 'margin:remove', id: wrapped.tempId });
    toast(tab.id, `Couldn't save the highlight. ${err.message}`);
  }
}

// Content scripts can't call the API directly (page CORS), so they ask us.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'margin:get-highlights') return;
  (async () => {
    try {
      const { token } = await getAuth();
      if (!token || !isNotable(message.url)) return sendResponse({ highlights: [] });
      const { page } = await api(`/pages/lookup?url=${encodeURIComponent(message.url)}`);
      sendResponse({ highlights: page?.highlights ?? [] });
    } catch {
      sendResponse({ highlights: [] });
    }
  })();
  return true; // async response
});

// Single-page apps change the URL without reloading: re-apply that page's highlights.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && isNotable(changeInfo.url)) {
    chrome.tabs.sendMessage(tabId, { type: 'margin:refresh' }).catch(() => {});
  }
});
