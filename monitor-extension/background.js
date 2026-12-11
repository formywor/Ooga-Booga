'use strict';

const sessions = new Map();
const AI_DOMAINS = [
  'chatgpt.com', 'gemini.google.com', 'claude.ai', 'copilot.microsoft.com', 'copilot.com',
  'perplexity.ai', 'grok.com', 'deepseek.com', 'poe.com', 'meta.ai', 'chat.mistral.ai', 'qwen.ai'
];
const AI_BLOCK_RULE_ID = 73001;

function aiHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return AI_DOMAINS.some(domain => host === domain || host.endsWith('.' + domain));
}

async function setAiBlock(enabled) {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [AI_BLOCK_RULE_ID],
    addRules: enabled ? [{
      id: AI_BLOCK_RULE_ID,
      priority: 1,
      action: { type: 'redirect', redirect: { extensionPath: '/blocked.html' } },
      condition: { requestDomains: AI_DOMAINS, resourceTypes: ['main_frame'] }
    }] : []
  });
}

async function notifyAiPages(policy) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter(tab => {
    try { return aiHost(new URL(tab.url || '').hostname); } catch { return false; }
  }).map(tab => chrome.tabs.sendMessage(tab.id, { type: 'monitor-ai-policy', policy }).catch(() => {})));
}

async function applySessionPolicy(session) {
  const active = Boolean(session && !session.paused);
  const policy = active ? (session.aiPolicy === 'allowed' && !session.capturePrompts ? 'idle' : session.aiPolicy) : 'idle';
  await setAiBlock(active && policy === 'block');
  await notifyAiPages(policy);
}

chrome.runtime.onStartup.addListener(() => { setAiBlock(false).catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { setAiBlock(false).catch(() => {}); });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'monitor-ai-policy-check') {
    const session = [...sessions.values()].find(item => !item.paused);
    const policy = session ? (session.aiPolicy === 'allowed' && !session.capturePrompts ? 'idle' : session.aiPolicy) : 'idle';
    sendResponse({ policy });
    return;
  }
  if (message?.type !== 'monitor-ai-prompt' || typeof message.prompt !== 'string') return;
  let host = '';
  try { host = new URL(sender.url || '').hostname; } catch {}
  if (!aiHost(host)) return;
  const prompt = message.prompt.trim().slice(0, 12000);
  if (!prompt) return;
  for (const [port, session] of sessions) {
    if (!session.paused && session.aiPolicy === 'allowed' && session.capturePrompts) {
      safePost(port, { type: 'ai-prompt', prompt, host, at: Date.now() });
    }
  }
});

function safePost(port, message) {
  try { port.postMessage(message); } catch {}
}

function tabInfo(tab) {
  if (!tab || !Number.isInteger(tab.id)) return null;
  let parsed;
  try { parsed = new URL(tab.url || ''); } catch { return { id: tab.id, host: 'Restricted browser page', origin: '', title: tab.title || 'Browser page', active: Boolean(tab.active) }; }
  if (parsed.protocol === 'chrome-extension:' && parsed.pathname === '/blocked.html') return { id: tab.id, host: 'AI site blocked by MON-itor', origin: '', title: 'AI site blocked', active: Boolean(tab.active) };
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
    if (session.paused || Number.isInteger(tab?.windowId) && tab.windowId !== session.windowId) continue;
    if (normalized && normalized.id === session.monitorTabId) continue;
    if (eventType === 'tab-address-changed' && normalized) {
      const previousOrigin = session.lastOrigins.get(normalized.id);
      if (previousOrigin === normalized.origin) continue;
    }
    if (normalized) session.lastOrigins.set(normalized.id, normalized.origin);
    const event = normalized
      ? { type: 'tab-event', eventType, tabId: normalized.id, host: normalized.host, title: normalized.title, allowed: selectedStatus(session, normalized), restricted: !normalized.origin }
      : { type: 'tab-event', eventType, host: 'Browser tab', allowed: false, restricted: true };
    safePost(port, event);
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'mon-itor-session') return;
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
      if (sessions.size) {
        safePost(port, { type: 'session-started', ok: false, error: 'Another MON-itor session is already active in this browser profile.' });
        return;
      }
      const aiPolicy = message.aiPolicy === 'allowed' ? 'allowed' : 'block';
      if (aiPolicy === 'allowed' && message.capturePrompts !== true) {
        safePost(port, { type: 'session-started', ok: false, error: 'Confirm prompt logging before allowing AI for this session.' });
        return;
      }
      const session = { allowedTabs, lastOrigins: new Map(allowedTabs), paused: false, windowId: state.windowId, monitorTabId: state.monitorTabId, aiPolicy, capturePrompts: false, capturePromptsRequested: aiPolicy === 'allowed' };
      sessions.set(port, session);
      try {
        await applySessionPolicy(session);
        safePost(port, { type: 'session-started', ok: true });
      } catch {
        sessions.delete(port);
        await applySessionPolicy(null);
        safePost(port, { type: 'session-started', ok: false, error: 'Could not apply the AI website setting. Update the MON-itor extension and try again.' });
      }
      return;
    }
    if (message.type === 'recording-started') {
      const session = sessions.get(port);
      if (session && !session.paused && session.aiPolicy === 'allowed' && session.capturePromptsRequested) {
        session.capturePrompts = true;
        await applySessionPolicy(session);
      }
      return;
    }
    if (message.type === 'pause-session') {
      const session = sessions.get(port);
      if (session) session.paused = true;
      if (session) await applySessionPolicy(session);
      safePost(port, { type: 'session-paused', ok: Boolean(session) });
      return;
    }
    if (message.type === 'resume-session') {
      const session = sessions.get(port);
      if (session) session.paused = false;
      if (session) await applySessionPolicy(session);
      safePost(port, { type: 'session-resumed', ok: Boolean(session) });
      return;
    }
    if (message.type === 'stop-session') {
      sessions.delete(port);
      await applySessionPolicy(sessions.values().next().value || null);
      safePost(port, { type: 'session-stopped' });
    }
  });

  port.onDisconnect.addListener(() => {
    sessions.delete(port);
    applySessionPolicy(sessions.values().next().value || null).catch(() => {});
  });
});

chrome.tabs.onActivated.addListener(async info => {
  try { broadcastTabEvent(await chrome.tabs.get(info.tabId), 'tab-activated'); }
  catch { broadcastTabEvent(null, 'tab-activated'); }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.status === 'complete')) broadcastTabEvent(tab, 'tab-address-changed');
  if (changeInfo.status === 'complete' && tab.url) {
    let host = '';
    try { host = new URL(tab.url).hostname; } catch {}
    const activeSession = [...sessions.values()].find(session => !session.paused);
    const policy = activeSession ? (activeSession.aiPolicy === 'allowed' && !activeSession.capturePrompts ? 'idle' : activeSession.aiPolicy) : 'idle';
    if (aiHost(host)) chrome.tabs.sendMessage(tabId, { type: 'monitor-ai-policy', policy }).catch(() => {});
  }
});
