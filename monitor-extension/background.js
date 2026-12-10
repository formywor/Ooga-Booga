'use strict';

const sessions = new Map();
const pagePorts = new Set();

function safePost(port, message) {
  try { port.postMessage(message); } catch {}
}

function tabInfo(tab) {
  if (!tab || !Number.isInteger(tab.id)) return null;
  let parsed;
  try { parsed = new URL(tab.url || ''); } catch { return { id: tab.id, host: 'Restricted browser page', origin: '', title: tab.title || 'Browser page', active: Boolean(tab.active) }; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { id: tab.id, host: 'Restricted browser page', origin: '', title: tab.title || 'Browser page', active: Boolean(tab.active) };
  return { id: tab.id, host: parsed.hostname, origin: parsed.origin, title: tab.title || parsed.hostname, active: Boolean(tab.active) };
}

function isMonitorTab(tab, monitorTabId) {
  if (tab.id === monitorTabId) return true;
  try { return new URL(tab.url || '').pathname.startsWith('/monitor/'); }
  catch { return false; }
}

async function sendTabList(port, state) {
  try {
    const tabs = await chrome.tabs.query({ windowId: state.windowId });
    const usable = tabs.filter(tab => !isMonitorTab(tab, state.monitorTabId)).map(tabInfo).filter(Boolean);
    safePost(port, { type: 'tabs', tabs: usable });
  } catch {
    safePost(port, { type: 'tabs', tabs: [], error: 'Could not read this window’s tabs.' });
  }
}

function selectedStatus(session, tab) {
  const selectedOrigin = session.allowedTabs.get(tab.id);
  return Boolean(selectedOrigin && selectedOrigin === tab.origin && tab.origin);
}

function broadcastTabEvent(tab, eventType = 'tab-activated') {
  const normalized = tabInfo(tab);
  for (const [port, session] of sessions) {
    if (session.paused) continue;
    if (normalized && normalized.id === session.monitorTabId) continue;
    const event = normalized
      ? { type: 'tab-event', eventType, tabId: normalized.id, host: normalized.host, allowed: selectedStatus(session, normalized), restricted: !normalized.origin }
      : { type: 'tab-event', eventType, host: 'Browser tab', allowed: false, restricted: true };
    safePost(port, event);
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'mon-itor-session') return;
  pagePorts.add(port);
  const senderTab = port.sender?.tab;
  const state = { monitorTabId: senderTab?.id ?? -1, windowId: senderTab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT };
  safePost(port, { type: 'connected' });

  port.onMessage.addListener(async message => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'request-tabs') {
      await sendTabList(port, state);
      return;
    }
    if (message.type === 'start-session') {
      const allowedTabs = new Map();
      if (Array.isArray(message.allowedTabs)) {
        for (const item of message.allowedTabs) {
          if (Number.isInteger(item?.id) && typeof item.origin === 'string' && item.origin) allowedTabs.set(item.id, item.origin);
        }
      }
      if (!allowedTabs.size) {
        safePost(port, { type: 'session-started', ok: false, error: 'Select at least one allowed browser tab first.' });
        return;
      }
      sessions.set(port, { allowedTabs, paused: false, windowId: state.windowId, monitorTabId: state.monitorTabId });
      safePost(port, { type: 'session-started', ok: true });
      return;
    }
    if (message.type === 'pause-session') {
      const session = sessions.get(port);
      if (session) session.paused = true;
      safePost(port, { type: 'session-paused', ok: Boolean(session) });
      return;
    }
    if (message.type === 'resume-session') {
      const session = sessions.get(port);
      if (session) session.paused = false;
      safePost(port, { type: 'session-resumed', ok: Boolean(session) });
      return;
    }
    if (message.type === 'stop-session') {
      sessions.delete(port);
      safePost(port, { type: 'session-stopped' });
    }
  });

  port.onDisconnect.addListener(() => {
    pagePorts.delete(port);
    sessions.delete(port);
  });
});

chrome.tabs.onActivated.addListener(async info => {
  try { broadcastTabEvent(await chrome.tabs.get(info.tabId), 'tab-activated'); }
  catch { broadcastTabEvent(null, 'tab-activated'); }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || (changeInfo.status === 'complete' && tab.active)) broadcastTabEvent(tab, 'tab-address-changed');
});

chrome.windows.onFocusChanged.addListener(windowId => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    for (const [port, session] of sessions) {
      if (!session.paused) safePost(port, { type: 'window-focus-event', eventType: 'browser-lost-focus' });
    }
    return;
  }
  chrome.tabs.query({ active: true, windowId }, tabs => {
    const [tab] = tabs || [];
    if (chrome.runtime.lastError) {
      for (const [port, session] of sessions) if (!session.paused) safePost(port, { type: 'window-focus-event', eventType: 'other-browser-window' });
      return;
    }
    if (tab) broadcastTabEvent(tab, 'browser-window-focused');
  });
});
