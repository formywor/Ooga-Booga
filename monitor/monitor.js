'use strict';
(() => {
  const DB_NAME = 'nebula-mon-itor-v1';
  const STORE = 'sessions';
  const $ = (id) => document.getElementById(id);
  const form = $('monitor-setup');
  const setupCard = $('setup-card');
  const liveCard = $('live-card');
  const preview = $('screen-preview');
  const cameraPreview = $('camera-preview');
  const playerEmpty = $('player-empty');
  const timeline = $('session-timeline');
  const setupStatus = $('setup-status');
  const liveStatus = $('live-status');
  const savedList = $('saved-sessions');
  let dbPromise;
  let mediaStream = null;
  let cameraStream = null;
  let cameraFaceDetector = null;
  let cameraAnalysisInit = null;
  let cameraAnalysisGeneration = 0;
  let cameraAnalysisTimer = null;
  let cameraAnalysisBusy = false;
  let cameraFaceState = null;
  let recorder = null;
  let chunks = [];
  let current = null;
  let savedUrls = [];
  let timerId = null;
  let extensionConnected = false;
  let extensionSessionActive = false;
  let extensionStartWaiter = null;
  let extensionTabs = [];
  let lastTabEvent = '';
  let lastTabEventAt = 0;
  let startedAt = 0;
  let pausedAt = 0;
  let pausedTotal = 0;

  function getStudentReferenceId() {
    const storageKey = 'nebula-monitor-student-reference-v1';
    try {
      const existing = localStorage.getItem(storageKey);
      if (/^MNI-[A-HJ-NP-Z2-9]{8}$/.test(existing || '')) return existing;
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      const id = 'MNI-' + [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
      localStorage.setItem(storageKey, id);
      return id;
    } catch {
      return 'MNI-' + Math.random().toString(36).slice(2, 10).toUpperCase();
    }
  }
  const studentReferenceId = getStudentReferenceId();

  function extensionPost(message) {
    window.postMessage({ source: 'NEBULA_MONITOR_PAGE', message }, location.origin);
  }

  function updateStartAvailability() {
    const hasAllowedTab = Boolean(document.querySelector('input[name="allowed-browser-tab"]:checked'));
    $('monitor-start').disabled = !extensionConnected || !hasAllowedTab || !navigator.mediaDevices?.getDisplayMedia || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder;
  }

  function updateAiOptions() {
    const aiAllowed = document.querySelector('input[name="ai-policy"]:checked')?.value === 'allowed';
    $('ai-prompt-consent-wrap').hidden = !aiAllowed;
    $('ai-prompt-consent').required = aiAllowed;
  }

  function setExtensionStatus(state, message) {
    const pill = $('extension-status-pill');
    pill.classList.toggle('is-online', state === 'online');
    pill.classList.toggle('is-session', state === 'session');
    pill.classList.toggle('is-offline', state === 'offline');
    $('extension-status-text').textContent = message;
    updateStartAvailability();
  }

  function renderAllowedTabs(tabs) {
    extensionTabs = Array.isArray(tabs) ? tabs : [];
    const list = $('allowed-tabs-list');
    list.replaceChildren();
    if (!extensionTabs.length) {
      const p = document.createElement('p');
      p.className = 'monitor-empty';
      p.textContent = 'No other browser tabs are available in this window. Open the tabs you may use, then refresh this list.';
      list.append(p);
      updateStartAvailability();
      return;
    }
    extensionTabs.forEach(tab => {
      const label = document.createElement('label');
      label.className = 'monitor-tab-option';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'allowed-browser-tab';
      checkbox.value = String(tab.id);
      checkbox.dataset.origin = tab.origin || '';
      checkbox.disabled = !tab.origin;
      checkbox.addEventListener('change', updateStartAvailability);
      const text = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = tab.title || tab.host || 'Browser tab';
      const host = document.createElement('small');
      host.textContent = tab.host || 'Restricted browser page';
      text.append(title, host);
      label.append(checkbox, text);
      list.append(label);
    });
    updateStartAvailability();
  }

  function handleExtensionMessage(message) {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'connected') {
      extensionConnected = true;
      setExtensionStatus(extensionSessionActive ? 'session' : 'online', extensionSessionActive ? 'Monitoring this session' : 'Extension connected');
      extensionPost({ type: 'request-tabs' });
    } else if (message.type === 'connecting') {
      if (!extensionConnected) setExtensionStatus('offline', 'Connecting to browser extension…');
    } else if (message.type === 'disconnected') {
      extensionConnected = false;
      renderAllowedTabs([]);
      setExtensionStatus('offline', 'Browser extension disconnected');
      if (extensionStartWaiter) {
        extensionStartWaiter.resolve(false);
        extensionStartWaiter = null;
      }
      if (extensionSessionActive && recorder && ['recording', 'paused'].includes(recorder.state)) {
        addEvent('Browser extension disconnected · session stopped because tab monitoring ended', 'focus');
        finishRecording('The browser extension disconnected. The recording was saved, and tab monitoring stopped.');
      }
    } else if (message.type === 'tabs') {
      renderAllowedTabs(message.tabs);
      if (message.error) setStatus(setupStatus, message.error, true);
    } else if (message.type === 'session-started') {
      if (extensionStartWaiter) {
        extensionStartWaiter.resolve(Boolean(message.ok));
        extensionStartWaiter = null;
      }
      if (!message.ok) setStatus(setupStatus, message.error || 'The extension could not start tab monitoring.', true);
    } else if (message.type === 'tab-event' && extensionSessionActive && recorder && recorder.state === 'recording') {
      const host = String(message.host || 'Browser tab').slice(0, 253);
      const title = String(message.title || host).slice(0, 200);
      const key = `${message.eventType}|${message.tabId || ''}|${host}|${title}|${Boolean(message.allowed)}|${Boolean(message.restricted)}`;
      const eventAt = Date.now();
      if (key === lastTabEvent && eventAt - lastTabEventAt < 500) return;
      lastTabEvent = key;
      lastTabEventAt = eventAt;
      const selectionLabel = message.allowed ? 'allowed tab' : 'not selected';
      const label = message.eventType === 'tab-address-changed'
        ? `Page changed · ${title} · ${host} · ${selectionLabel}`
        : `Switched to ${title} · ${host} · ${selectionLabel}`;
      addEvent(label, message.allowed ? 'normal' : 'focus', eventAt, { eventType: message.eventType, tabTitle: title, host, allowed: Boolean(message.allowed) });
    } else if (message.type === 'ai-prompt' && extensionSessionActive && recorder?.state === 'recording' && current?.aiPolicy === 'allowed') {
      const prompt = String(message.prompt || '').trim().slice(0, 12000);
      if (!prompt) return;
      const at = Number.isFinite(message.at) ? message.at : Date.now();
      const promptHost = String(message.host || 'AI website').slice(0, 253);
      current.aiPrompts.push({ at, host: promptHost, prompt });
      addEvent('Prompt submitted to ' + promptHost + ' · saved locally', 'normal', at);
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'NEBULA_MONITOR_EXTENSION') return;
    handleExtensionMessage(event.data.message);
  });

  function db() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('This browser does not support local recording storage.'));
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open local session storage.'));
    });
    return dbPromise;
  }

  async function putSession(session) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(session);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Could not save this recording on the device.'));
      tx.onabort = () => reject(tx.error || new Error('Saving was interrupted.'));
    });
  }

  async function getSessions() {
    const database = await db();
    return new Promise((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || []).sort((a, b) => b.createdAt - a.createdAt));
      request.onerror = () => reject(request.error || new Error('Could not read saved sessions.'));
    });
  }

  async function removeSession(id) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Could not delete the saved recording.'));
    });
  }

  function setStatus(element, message, isError = false) {
    element.textContent = message;
    element.classList.toggle('error', isError);
  }

  function elapsedLabel(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function formatDate(ms) {
    try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)); }
    catch { return new Date(ms).toLocaleString(); }
  }

  function formatSize(bytes) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function addEvent(label, kind = 'normal', at = Date.now(), details = {}) {
    if (!current) return;
    const origin = startedAt || current.createdAt;
    const pausedUntilAt = pausedAt ? Math.max(0, at - pausedAt) : 0;
    const elapsed = Math.max(0, at - origin - pausedTotal - pausedUntilAt);
    const event = { at, elapsedMs: elapsed, label, kind, ...details };
    current.events.push(event);
    appendEvent(event);
  }

  function appendEvent(event) {
    const empty = timeline.querySelector('.timeline-empty');
    if (empty) empty.remove();
    const li = document.createElement('li');
    if (event.kind === 'break') li.classList.add('break-event');
    if (event.kind === 'focus') li.classList.add('focus-event');
    const time = document.createElement('time');
    time.dateTime = new Date(event.at).toISOString();
    time.textContent = elapsedLabel(event.elapsedMs);
    const text = document.createElement('span');
    text.textContent = event.label;
    li.append(time, text);
    timeline.append(li);
  }

  function renderTimeline(events) {
    timeline.replaceChildren();
    if (!events.length) {
      const li = document.createElement('li');
      li.className = 'timeline-empty';
      li.textContent = 'No timeline events were recorded.';
      timeline.append(li);
      return;
    }
    events.forEach(appendEvent);
  }

  function updateTimer() {
    if (!current) return;
    const end = recorder?.state === 'paused' ? pausedAt : Date.now();
    $('session-timer').textContent = elapsedLabel(Math.max(0, end - startedAt - pausedTotal));
  }

  function setControls(mode) {
    $('monitor-pause').disabled = mode !== 'recording';
    $('monitor-resume').disabled = mode !== 'paused';
    $('monitor-stop').disabled = !['recording', 'paused'].includes(mode);
    $('mark-switch').disabled = mode !== 'recording';
    $('export-report').disabled = !current;
    $('export-teacher-summary').disabled = !current;
    const indicator = $('recording-indicator');
    indicator.classList.toggle('is-recording', mode === 'recording');
    indicator.classList.toggle('is-paused', mode === 'paused');
    const text = mode === 'recording' ? 'Recording' : mode === 'paused' ? 'On break' : 'Not recording';
    indicator.lastChild.textContent = ` ${text}`;
  }

  function stopCamera() {
    cameraAnalysisGeneration++;
    if (cameraAnalysisTimer) clearInterval(cameraAnalysisTimer);
    cameraAnalysisTimer = null;
    cameraAnalysisBusy = false;
    cameraFaceDetector?.close?.();
    if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
    cameraFaceDetector = null;
    cameraAnalysisInit = null;
    cameraFaceState = null;
    cameraPreview.srcObject = null;
    cameraPreview.hidden = true;
  }

  async function startCameraAnalysis() {
    const status = $('camera-analysis-status');
    if (!$('camera-analysis-consent').checked) {
      status.textContent = 'Face-presence checks are off.';
      current.cameraAnalysisEnabled = false;
      return;
    }
    current.cameraAnalysisEnabled = true;
    const generation = ++cameraAnalysisGeneration;
    status.textContent = 'Loading the on-device face detector…';
    try {
      if (!cameraAnalysisInit) {
        cameraAnalysisInit = (async () => {
          const { FilesetResolver, FaceDetector } = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs');
          const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm');
          return FaceDetector.createFromOptions(vision, {
            baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite' },
            runningMode: 'VIDEO',
            minDetectionConfidence: 0.5
          });
        })();
      }
      const detector = await cameraAnalysisInit;
      if (generation !== cameraAnalysisGeneration || recorder?.state !== 'recording') {
        detector.close?.();
        return;
      }
      cameraFaceDetector = detector;
      cameraFaceState = null;
      status.textContent = 'Local check is on · detection may miss or misread faces.';
    } catch {
      cameraFaceDetector = null;
      cameraAnalysisInit = null;
      status.textContent = 'Face detector could not load. Camera video was not saved or uploaded.';
      addEvent('On-device face detector could not load', 'normal');
      return;
    }

    const inspectFrame = async () => {
      if (!cameraFaceDetector || cameraAnalysisBusy || !cameraStream || !current || recorder?.state !== 'recording' || cameraPreview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      cameraAnalysisBusy = true;
      try {
        const result = cameraFaceDetector.detectForVideo(cameraPreview, performance.now());
        const faceVisible = Boolean(result.detections?.length);
        if (faceVisible !== cameraFaceState) {
          cameraFaceState = faceVisible;
          const label = faceVisible ? 'Local camera check · a face was detected' : 'Local camera check · no face was detected';
          status.textContent = faceVisible ? 'Face detected · this check can be wrong.' : 'No face detected · this check can be wrong.';
          addEvent(label, 'normal', Date.now(), { eventType: 'camera-face-presence', detected: faceVisible });
        }
      } catch {
        status.textContent = 'Local face check paused after a browser detection error.';
        if (cameraFaceState !== 'error') {
          cameraFaceState = 'error';
          addEvent('Local face-presence check unavailable after a detection error', 'normal');
        }
        if (cameraAnalysisTimer) clearInterval(cameraAnalysisTimer);
        cameraAnalysisTimer = null;
      } finally {
        cameraAnalysisBusy = false;
      }
    };
    inspectFrame();
    cameraAnalysisTimer = setInterval(inspectFrame, 1800);
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is not available in this browser.');
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    cameraPreview.srcObject = cameraStream;
    cameraPreview.hidden = true;
    await cameraPreview.play().catch(() => {});
    cameraStream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (recorder?.state === 'recording') {
        addEvent('Camera preview stopped · session ended', 'normal');
        finishRecording();
      }
    }, { once: true });
  }

  function clearStream() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    if (mediaStream) mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
    stopCamera();
    preview.srcObject = null;
    preview.hidden = true;
    playerEmpty.hidden = false;
  }

  async function startSession(event) {
    event.preventDefault();
    if (!navigator.mediaDevices?.getDisplayMedia || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setStatus(setupStatus, 'Screen recording is not supported in this browser. Try an up-to-date Chrome, Edge, or Firefox window over HTTPS.', true);
      return;
    }
    if (!extensionConnected) {
      setStatus(setupStatus, 'Connect the MON-itor browser extension before starting a session.', true);
      return;
    }
    const allowedTabs = [...document.querySelectorAll('input[name="allowed-browser-tab"]:checked')].map(input => ({ id: Number(input.value), origin: input.dataset.origin }));
    if (!allowedTabs.length) {
      setStatus(setupStatus, 'Select at least one browser tab allowed for this session.', true);
      return;
    }
    const aiPolicy = form.querySelector('input[name="ai-policy"]:checked')?.value === 'allowed' ? 'allowed' : 'block';
    const capturePrompts = aiPolicy === 'allowed' && $('ai-prompt-consent').checked;
    if (aiPolicy === 'allowed' && !capturePrompts) {
      setStatus(setupStatus, 'Confirm prompt logging before allowing AI for this session.', true);
      return;
    }
    $('monitor-start').disabled = true;
    setStatus(setupStatus, 'Starting tab monitoring…');
    try {
      const monitoringStarted = await new Promise(resolve => {
        extensionStartWaiter = { resolve };
        extensionPost({ type: 'start-session', allowedTabs, aiPolicy, capturePrompts });
        setTimeout(() => {
          if (!extensionStartWaiter) return;
          extensionStartWaiter = null;
          resolve(false);
        }, 3000);
      });
      if (!monitoringStarted) throw new Error('The extension did not confirm tab and AI monitoring. Reconnect it and try again.');
      extensionSessionActive = true;
      setExtensionStatus('session', 'Monitoring this session');
      const requestedSurface = $('recording-surface').value;
      setStatus(setupStatus, requestedSurface === 'window' ? 'Choose the Chrome window in the browser share prompt to include tab switches.' : 'Choose one browser tab in the browser share prompt.');
      mediaStream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: requestedSurface, frameRate: { ideal: 12, max: 15 } }, audio: false, preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude' });
      const shareSurface = mediaStream.getVideoTracks()[0]?.getSettings?.().displaySurface;
      if (shareSurface !== requestedSurface) {
        clearStream();
        throw new Error(requestedSurface === 'window' ? 'Choose Window and select the Chrome window that contains your allowed tabs. Try again.' : 'Choose Tab and select one browser tab. Try again.');
      }
      if (!extensionConnected) throw new Error('The browser extension disconnected before the session could start. Reconnect it and try again.');
      try { await startCamera(); } catch { throw new Error('Camera permission is required for this session. Allow camera access in the browser and try again.'); }
      const resources = [...form.querySelectorAll('input[name="resource"]:checked')].map(input => input.value);
      const title = $('session-title').value.trim() || 'Study session';
      const allowedHosts = [...new Set(allowedTabs.map(item => extensionTabs.find(tab => tab.id === item.id)?.host || new URL(item.origin).hostname))];
      current = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`, title, note: $('session-note').value.trim(), resources, allowedBrowserTabs: allowedHosts, captureSurface: shareSurface, createdAt: Date.now(), endedAt: null, durationMs: 0, events: [], blob: null, mimeType: '', cameraAnalysisEnabled: $('camera-analysis-consent').checked };
      chunks = [];
      current.aiPolicy = aiPolicy;
      current.aiPrompts = [];
      current.studentReferenceId = studentReferenceId;
      startedAt = current.createdAt;
      pausedAt = 0;
      pausedTotal = 0;
      timeline.replaceChildren();
      $('live-title-caption').textContent = title;
      preview.srcObject = mediaStream;
      preview.hidden = false;
      playerEmpty.hidden = true;
      liveCard.hidden = false;
      setupCard.hidden = true;
      addEvent(shareSurface === 'window' ? 'Recording started · student-selected Chrome window' : 'Recording started · student-selected browser tab', 'normal', startedAt);
      addEvent('Camera preview active · local only; not recorded or analyzed', 'normal', startedAt);
      addEvent(aiPolicy === 'allowed' ? 'AI allowed · submitted prompts will be saved locally' : 'AI not allowed · listed AI chat websites blocked during this session', 'normal', startedAt);
      addEvent(`Tab monitoring started · ${current.allowedBrowserTabs.join(', ')}`, 'normal', startedAt);
      const captureTrack = mediaStream.getVideoTracks()[0];
      captureTrack?.addEventListener('ended', () => {
        if (recorder && ['recording', 'paused'].includes(recorder.state)) {
          addEvent('Screen sharing ended in the browser', 'focus');
          finishRecording('Screen sharing ended. Your recording was saved.');
        }
      }, { once: true });
      const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported?.(type));
      recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType, videoBitsPerSecond: 700000 } : { videoBitsPerSecond: 700000 });
      recorder.addEventListener('dataavailable', e => { if (e.data?.size) chunks.push(e.data); });
      recorder.addEventListener('error', e => setStatus(liveStatus, `The recorder reported an error: ${e.error?.message || 'unknown recording error'}. Stop and save if possible.`, true));
      recorder.addEventListener('stop', persistRecording, { once: true });
      recorder.start(1000);
      $('camera-analysis-status').textContent = current.cameraAnalysisEnabled ? 'Starting local face-presence check…' : 'Face-presence checks are off.';
      startCameraAnalysis();
      extensionPost({ type: 'recording-started' });
      setControls('recording');
      timerId = setInterval(updateTimer, 500);
      setStatus(setupStatus, '');
      setStatus(liveStatus, shareSurface === 'window' ? 'Recording the selected window locally. Switching Chrome tabs will appear in the video and the log.' : 'Recording the selected tab locally. Use Pause for breaks, then Stop and save when finished.');
    } catch (error) {
      if (extensionSessionActive || extensionConnected) extensionPost({ type: 'stop-session' });
      extensionSessionActive = false;
      if (extensionConnected) setExtensionStatus('online', 'Extension connected');
      clearStream();
      current = null;
      recorder = null;
      liveCard.hidden = true;
      setupCard.hidden = false;
      setControls('idle');
      setStatus(setupStatus, error?.name === 'NotAllowedError' ? 'Screen sharing was cancelled or blocked. Tab monitoring was stopped and nothing was recorded. Choose the screen again when you’re ready.' : `Could not start: ${error?.message || 'unknown browser error'}`, true);
    } finally {
      $('monitor-start').disabled = false;
    }
  }

  function pauseSession() {
    if (!recorder || recorder.state !== 'recording') return;
    recorder.pause();
    if (cameraAnalysisTimer) clearInterval(cameraAnalysisTimer);
    cameraAnalysisTimer = null;
    stopCamera();
    extensionPost({ type: 'pause-session' });
    pausedAt = Date.now();
    addEvent('Break started · recording paused', 'break', pausedAt);
    setControls('paused');
    updateTimer();
    setStatus(liveStatus, 'On break. The recording is paused; press Resume when you’re ready.');
  }

  async function resumeSession() {
    if (!recorder || recorder.state !== 'paused') return;
    $('monitor-resume').disabled = true;
    try { await startCamera(); } catch (error) { setStatus(liveStatus, 'Turn your camera back on to resume. ' + (error?.message || ''), true); $('monitor-resume').disabled = false; return; }
    const now = Date.now();
    pausedTotal += now - pausedAt;
    recorder.resume();
    extensionPost({ type: 'resume-session' });
    addEvent('Session resumed', 'break', now);
    addEvent('Camera preview resumed · local only; not recorded', 'normal', now);
    startCameraAnalysis();
    setControls('recording');
    setStatus(liveStatus, 'Recording resumed. Camera preview is local only.');
    $('monitor-resume').disabled = false;
  }

  function finishRecording() {
    if (!recorder || !['recording', 'paused'].includes(recorder.state)) return;
    if (recorder.state === 'paused') {
      pausedTotal += Date.now() - pausedAt;
      pausedAt = 0;
    }
    if (current) {
      current.endedAt = Date.now();
      current.durationMs = Math.max(0, current.endedAt - startedAt - pausedTotal);
      addEvent('Recording stopped by student', 'normal', current.endedAt);
    }
    setControls('saving');
    extensionPost({ type: 'stop-session' });
    extensionSessionActive = false;
    if (extensionConnected) setExtensionStatus('online', 'Extension connected');
    setStatus(liveStatus, 'Finishing the recording and saving it locally…');
    recorder.stop();
  }

  async function persistRecording() {
    try {
      if (!current) return;
      const type = recorder?.mimeType || chunks[0]?.type || 'video/webm';
      current.mimeType = type;
      current.blob = new Blob(chunks, { type });
      await putSession(current);
      renderTimeline(current.events);
      setStatus(liveStatus, `Saved on this device (${formatSize(current.blob.size)}). This recording was not uploaded.`, false);
      await renderSavedSessions();
    } catch (error) {
      setStatus(liveStatus, `${error.message || 'Could not save locally.'} You can try downloading the recording before leaving this page.`, true);
      if (current?.blob) offerDownload(current.blob, `${slug(current.title)}.webm`);
    } finally {
      clearStream();
      setControls('saved');
      chunks = [];
      recorder = null;
      current = null;
    }
  }

  function slug(value) {
    return String(value || 'study-session').normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'study-session';
  }

  function offerDownload(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function downloadReport(session) {
    const report = {
      product: 'MON-itor study session log',
      limitation: 'This report contains student-declared resources and session events. If the student enabled AI, it also contains prompts captured on supported AI sites. It does not determine or prove whether AI was or was not used.',
      title: session.title,
      note: session.note || '',
      resourcesDeclaredByStudent: session.resources || [],
      studentReferenceId: session.studentReferenceId || '',
      allowedBrowserWebsitesSelectedByStudent: session.allowedBrowserTabs || [],
      aiUseSetting: session.aiPolicy === 'allowed' ? 'AI allowed; supported prompt submissions are logged below.' : 'AI not allowed; listed AI chat websites were blocked while the session was active.',
      submittedAiPrompts: session.aiPrompts || [],
      camera: session.cameraAnalysisEnabled
        ? 'Camera video was not recorded or uploaded. The student opted into MediaPipe face-presence checks processed on-device. Google receives MediaPipe usage/performance metrics, not camera frames. Only changes in detection status were logged. This can be inaccurate and does not determine attention or AI use.'
        : 'Camera permission and a local preview were active during recording segments. Camera video was not recorded or uploaded; local face-presence checks were off.',
      recordingSurface: session.captureSurface === 'window' ? 'Student-selected browser window' : 'Student-selected browser tab',
      startedAt: new Date(session.createdAt).toISOString(),
      endedAt: session.endedAt ? new Date(session.endedAt).toISOString() : null,
      activeDurationSeconds: Math.round((session.durationMs || 0) / 1000),
      events: session.events || []
    };
    offerDownload(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `${slug(session.title)}-session-report.json`);
  }

  function downloadLog(session) {
    const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    const rows = [['video_time', 'active_seconds', 'local_time', 'event_type', 'website', 'allowed', 'details']];
    for (const item of session.events || []) rows.push([elapsedLabel(item.elapsedMs), (Math.max(0, item.elapsedMs || 0) / 1000).toFixed(3), formatDate(item.at), item.eventType || item.kind || 'event', item.host || '', item.allowed === undefined ? '' : item.allowed ? 'yes' : 'no', item.label || '']);
    offerDownload(new Blob([rows.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${slug(session.title)}-session-log.csv`);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  function downloadTeacherSummary(session) {
    const prompts = (session.aiPrompts || []).map(item => '<article><h3>' + escapeHtml(item.host) + ' · ' + escapeHtml(formatDate(item.at)) + '</h3><pre>' + escapeHtml(item.prompt) + '</pre></article>').join('');
    const events = '<li><b>Student reference ID:</b> ' + escapeHtml(session.studentReferenceId || '') + '</li>' + (session.events || []).map(item => '<li><time>' + escapeHtml(elapsedLabel(item.elapsedMs)) + '</time> ' + escapeHtml(item.label) + '</li>').join('');
    const page = '<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>MON-itor session summary</title><style>body{max-width:850px;margin:36px auto;padding:0 20px;color:#20202a;font:16px/1.55 system-ui,sans-serif}header{border-bottom:2px solid #d8d2ef;padding-bottom:14px}h1{margin:5px 0}h2{margin-top:28px}article{padding:12px;margin:10px 0;border:1px solid #ddd;border-radius:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;background:#f6f5f9;padding:12px;border-radius:8px}li{margin:7px 0}time{font-variant-numeric:tabular-nums;color:#625a72}.notice{padding:12px;background:#f3f0fa;border-radius:8px}@media print{body{margin:0 auto}}</style><header><small>MON-itor · student-shared session record</small><h1>' + escapeHtml(session.title || 'Study session') + '</h1><p>Started ' + escapeHtml(formatDate(session.createdAt)) + ' · ' + escapeHtml(elapsedLabel(session.durationMs || 0)) + ' active</p></header><p><b>Resources declared:</b> ' + escapeHtml((session.resources || []).join(', ') || 'None') + '</p><p><b>Allowed websites selected:</b> ' + escapeHtml((session.allowedBrowserTabs || []).join(', ') || 'None') + '</p><p><b>AI setting:</b> ' + escapeHtml(session.aiPolicy === 'allowed' ? 'AI allowed; prompt logging was enabled on supported sites.' : 'AI not allowed; supported known AI chat sites were blocked during the session.') + '</p><p>' + escapeHtml(session.note || '') + '</p><div class=\"notice\">This student-shared record is limited to the selected browser tab and supported extension events. It is not tamper-proof and cannot prove whether AI was or was not used. The block list is not exhaustive. Review it with the student.</div><h2>Session timeline</h2><ol>' + events + '</ol>' + (prompts ? '<h2>Prompts submitted to supported AI sites</h2>' + prompts : '') + '<footer><small>Generated locally by MON-itor. The student chose to export and share this file.</small></footer></html>';
    offerDownload(new Blob([page], { type: 'text/html;charset=utf-8' }), slug(session.title) + '-teacher-summary.html');
  }

  async function renderSavedSessions() {
    savedUrls.forEach(URL.revokeObjectURL);
    savedUrls = [];
    try {
      const sessions = await getSessions();
      savedList.replaceChildren();
      if (!sessions.length) {
        const p = document.createElement('p');
        p.className = 'monitor-empty';
        p.textContent = 'No completed sessions yet.';
        savedList.append(p);
        return;
      }
      sessions.forEach(session => {
        const card = document.createElement('article');
        card.className = 'monitor-saved-item';
        const info = document.createElement('div');
        const heading = document.createElement('h3');
        heading.textContent = session.title || 'Study session';
        const meta = document.createElement('p');
        meta.textContent = `${formatDate(session.createdAt)} · ${elapsedLabel(session.durationMs || 0)} active · ${formatSize(session.blob?.size || 0)} · stored on this device`;
        const declared = document.createElement('p');
        declared.textContent = `Declared resources: ${(session.resources || []).join(', ') || 'None added'}`;
        info.append(heading, meta, declared);
        if (session.aiPrompts?.length) {
          const promptDetails = document.createElement('details');
          const promptSummary = document.createElement('summary');
          promptSummary.textContent = session.aiPrompts.length + ' submitted AI prompt(s) saved locally';
          promptDetails.append(promptSummary);
          session.aiPrompts.forEach(item => {
            const prompt = document.createElement('pre');
            prompt.textContent = item.host + ' · ' + formatDate(item.at) + '\n\n' + item.prompt;
            promptDetails.append(prompt);
          });
          info.append(promptDetails);
        }
        const actions = document.createElement('div');
        actions.className = 'monitor-saved-actions';
        const report = document.createElement('button');
        report.type = 'button';
        report.textContent = 'Download report';
        report.addEventListener('click', () => downloadReport(session));
        const teacherSummary = document.createElement('button');
        teacherSummary.type = 'button';
        teacherSummary.textContent = 'Teacher summary';
        teacherSummary.addEventListener('click', () => downloadTeacherSummary(session));
        const logDownload = document.createElement('button');
        logDownload.type = 'button';
        logDownload.textContent = 'Download log';
        logDownload.addEventListener('click', () => downloadLog(session));
        const videoDownload = document.createElement('button');
        videoDownload.type = 'button';
        videoDownload.textContent = 'Download recording';
        videoDownload.addEventListener('click', () => offerDownload(session.blob, `${slug(session.title)}.webm`));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'delete-session';
        del.textContent = 'Delete';
        del.addEventListener('click', async () => {
          if (!window.confirm(`Delete “${session.title || 'Study session'}” from this browser? This can’t be undone.`)) return;
          try { await removeSession(session.id); await renderSavedSessions(); }
          catch (error) { setStatus(liveStatus, error.message, true); }
        });
        actions.append(teacherSummary, report, videoDownload, logDownload, del);
        card.append(info, actions);
        if (session.blob?.size) {
          const video = document.createElement('video');
          video.controls = true;
          video.preload = 'metadata';
          video.playsInline = true;
          video.setAttribute('aria-label', `Local recording of ${session.title || 'study session'}`);
          const url = URL.createObjectURL(session.blob);
          savedUrls.push(url);
          video.src = url;
          card.append(video);
          const log = document.createElement('details');
          log.className = 'monitor-recording-log';
          const summary = document.createElement('summary');
          summary.textContent = `Session log · ${(session.events || []).length} events · click an entry to jump in the video`;
          const list = document.createElement('ol');
          list.className = 'monitor-timeline monitor-saved-timeline';
          for (const event of session.events || []) {
            const row = document.createElement('li');
            if (event.kind === 'break') row.classList.add('break-event');
            if (event.kind === 'focus') row.classList.add('focus-event');
            const time = document.createElement('time');
            time.textContent = elapsedLabel(event.elapsedMs);
            const jump = document.createElement('button');
            jump.type = 'button';
            jump.className = 'monitor-seek-event';
            jump.textContent = event.label;
            jump.title = `Jump to ${elapsedLabel(event.elapsedMs)} in this recording`;
            jump.addEventListener('click', () => {
              const seek = () => {
                const target = Math.max(0, (event.elapsedMs || 0) / 1000);
                video.currentTime = Number.isFinite(video.duration) ? Math.min(target, video.duration) : target;
                video.play().catch(() => {});
              };
              if (video.readyState >= HTMLMediaElement.HAVE_METADATA) seek();
              else video.addEventListener('loadedmetadata', seek, { once: true });
            });
            row.append(time, jump);
            list.append(row);
          }
          if (!session.events?.length) { const empty = document.createElement('li'); empty.className = 'timeline-empty'; empty.textContent = 'No events were recorded.'; list.append(empty); }
          log.append(summary, list);
          card.append(log);
        }
        savedList.append(card);
      });
    } catch (error) {
      savedList.replaceChildren();
      const p = document.createElement('p');
      p.className = 'monitor-empty';
      p.textContent = `${error.message || 'Local storage is unavailable.'} You can still download your recording when a session ends.`;
      savedList.append(p);
    }
  }

  form.addEventListener('submit', startSession);
  form.querySelectorAll('input[name="ai-policy"]').forEach(input => input.addEventListener('change', updateAiOptions));
  $('student-reference-id').textContent = studentReferenceId;
  $('copy-student-reference-id').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(studentReferenceId);
      setStatus(setupStatus, 'Student reference ID copied. It does not grant access to recordings.');
    } catch {
      setStatus(setupStatus, 'Copy was blocked by the browser. Select and copy the ID manually.', true);
    }
  });
  $('extension-refresh-tabs').addEventListener('click', () => {
    if (extensionConnected) extensionPost({ type: 'request-tabs' });
  });
  $('monitor-pause').addEventListener('click', pauseSession);
  $('monitor-resume').addEventListener('click', resumeSession);
  $('monitor-stop').addEventListener('click', () => finishRecording());
  $('mark-switch').addEventListener('click', () => addEvent(`Student marked an allowed switch: ${$('switch-reason').value}`, 'focus'));
  $('refresh-sessions').addEventListener('click', renderSavedSessions);
  $('export-teacher-summary').addEventListener('click', () => {
    if (current) downloadTeacherSummary({ ...current, endedAt: Date.now(), durationMs: Math.max(0, Date.now() - startedAt - pausedTotal) });
  });
  $('export-report').addEventListener('click', () => { if (current) downloadReport({ ...current, endedAt: Date.now(), durationMs: Math.max(0, Date.now() - startedAt - pausedTotal) }); });
  window.addEventListener('beforeunload', event => {
    if (recorder && ['recording', 'paused'].includes(recorder.state)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) {
    setStatus(setupStatus, 'This browser cannot record a shared screen. Use a recent desktop browser over HTTPS.', true);
  }
  setExtensionStatus('offline', 'Waiting for browser extension');
  updateAiOptions();
  extensionPost({ type: 'hello' });
  setControls('idle');
  renderSavedSessions();
})();
