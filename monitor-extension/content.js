'use strict';
(() => {
  if (location.origin !== 'https://scriptnovaa.com' || !location.pathname.startsWith('/monitor/')) return;
  let port = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;

  function relay(message) {
    window.postMessage({ source: 'NEBULA_MONITOR_EXTENSION', message }, location.origin);
  }

  function connect() {
    clearTimeout(reconnectTimer);
    try {
      port = chrome.runtime.connect({ name: 'mon-itor-session' });
      reconnectDelay = 1000;
      port.onMessage.addListener(relay);
      port.onDisconnect.addListener(() => {
        port = null;
        relay({ type: 'disconnected' });
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(10000, Math.round(reconnectDelay * 1.8));
      });
      relay({ type: 'connecting' });
    } catch {
      relay({ type: 'disconnected' });
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.source !== 'NEBULA_MONITOR_PAGE' || !event.data.message || !port) return;
    try { port.postMessage(event.data.message); }
    catch { relay({ type: 'disconnected' }); }
  });

  connect();
})();
