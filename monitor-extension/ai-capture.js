'use strict';
(() => {
  let policy = 'idle';
  let lastSent = '';
  let lastSentAt = 0;
  let blockLayer = null;

  function visible(element) {
    return element instanceof HTMLElement && element.getClientRects().length > 0 && !element.closest('[aria-hidden="true"]');
  }

  function composerFor(element) {
    if (!(element instanceof Element)) return null;
    return element.closest('[contenteditable="true"], textarea, [role="textbox"]');
  }

  function readComposer(element) {
    const composer = composerFor(element);
    if (!composer || !visible(composer)) return '';
    const value = 'value' in composer ? composer.value : composer.innerText || composer.textContent;
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 12000);
  }

  function sendPrompt(text) {
    if (policy !== 'allowed' || !text || text.length < 2) return;
    const now = Date.now();
    if (text === lastSent && now - lastSentAt < 2500) return;
    lastSent = text;
    lastSentAt = now;
    chrome.runtime.sendMessage({ type: 'monitor-ai-prompt', prompt: text, host: location.hostname }).catch(() => {});
  }

  function handleKey(event) {
    if (policy !== 'allowed' || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.repeat) return;
    const text = readComposer(event.target);
    if (text) setTimeout(() => sendPrompt(text), 0);
  }

  function handleClick(event) {
    if (policy !== 'allowed') return;
    const button = event.target instanceof Element ? event.target.closest('button,[role="button"]') : null;
    if (!button) return;
    const label = [button.getAttribute('aria-label'), button.getAttribute('title'), button.getAttribute('data-testid'), button.textContent].join(' ').toLowerCase();
    if (!/(send|submit|ask)/.test(label)) return;
    const nearby = button.closest('form') || button.parentElement?.parentElement || document;
    const candidates = [...nearby.querySelectorAll('[contenteditable="true"],textarea,[role="textbox"]')].filter(visible);
    const text = readComposer(candidates.at(-1) || document.activeElement);
    if (text) sendPrompt(text);
  }

  function removeBlockLayer() {
    blockLayer?.remove();
    blockLayer = null;
  }

  function showBlockLayer() {
    if (blockLayer || !document.documentElement) return;
    blockLayer = document.createElement('div');
    blockLayer.setAttribute('role', 'alert');
    blockLayer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;padding:24px;background:rgba(10,12,18,.97);color:#f4f1ff;font:16px/1.6 system-ui,sans-serif;text-align:center';
    const card = document.createElement('div');
    card.style.cssText = 'max-width:520px;padding:28px;border:1px solid #7564b8;border-radius:18px;background:#191824;box-shadow:0 20px 80px #0008';
    const heading = document.createElement('h1');
    heading.textContent = 'AI tools are marked as not allowed for this MON-itor session';
    heading.style.cssText = 'font-size:22px;margin:0 0 12px';
    const explanation = document.createElement('p');
    explanation.textContent = 'This known AI chat site is blocked while your session is active. If AI is allowed for the assignment, pause or stop and update the session setting before continuing.';
    const note = document.createElement('p');
    note.textContent = 'This block covers listed websites only and is not tamper-proof.';
    note.style.cssText = 'font-size:13px;color:#bcb8ca;margin:16px 0 0';
    card.append(heading, explanation, note);
    blockLayer.append(card);
    document.documentElement.append(blockLayer);
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type !== 'monitor-ai-policy') return;
    policy = message.policy === 'allowed' || message.policy === 'block' ? message.policy : 'idle';
    if (policy === 'block') showBlockLayer();
    else removeBlockLayer();
  });

  function refreshPolicy() {
    chrome.runtime.sendMessage({ type: 'monitor-ai-policy-check' }).then(result => {
      const next = result?.policy === 'allowed' || result?.policy === 'block' ? result.policy : 'idle';
      if (next !== policy) {
        policy = next;
        if (policy === 'block') showBlockLayer();
        else removeBlockLayer();
      }
    }).catch(() => {
      policy = 'idle';
      removeBlockLayer();
    });
  }

  document.addEventListener('keydown', handleKey, true);
  document.addEventListener('click', handleClick, true);
  document.addEventListener('submit', event => {
    if (policy !== 'allowed') return;
    const candidates = [...(event.target instanceof HTMLFormElement ? event.target : document).querySelectorAll('[contenteditable="true"],textarea,[role="textbox"]')].filter(visible);
    const text = readComposer(candidates.at(-1));
    if (text) sendPrompt(text);
  }, true);
  refreshPolicy();
  setInterval(refreshPolicy, 5000);
})();
