'use strict';
(() => {
  const DB_NAME = 'nebula-mon-itor-v1';
  const STORE = 'sessions';
  const $ = (id) => document.getElementById(id);
  const form = $('monitor-setup');
  const setupCard = $('setup-card');
  const liveCard = $('live-card');
  const preview = $('screen-preview');
  const playerEmpty = $('player-empty');
  const timeline = $('session-timeline');
  const setupStatus = $('setup-status');
  const liveStatus = $('live-status');
  const savedList = $('saved-sessions');
  let dbPromise;
  let mediaStream = null;
  let recorder = null;
  let chunks = [];
  let current = null;
  let savedUrls = [];
  let timerId = null;
  let focusAway = false;
  let startedAt = 0;
  let pausedAt = 0;
  let pausedTotal = 0;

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

  function addEvent(label, kind = 'normal', at = Date.now()) {
    if (!current) return;
    const elapsed = Math.max(0, at - current.createdAt);
    const event = { at, elapsedMs: elapsed, label, kind };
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
    const indicator = $('recording-indicator');
    indicator.classList.toggle('is-recording', mode === 'recording');
    indicator.classList.toggle('is-paused', mode === 'paused');
    const text = mode === 'recording' ? 'Recording' : mode === 'paused' ? 'On break' : 'Not recording';
    indicator.lastChild.textContent = ` ${text}`;
  }

  function clearStream() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    if (mediaStream) mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
    preview.srcObject = null;
    preview.hidden = true;
    playerEmpty.hidden = false;
  }

  async function startSession(event) {
    event.preventDefault();
    if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) {
      setStatus(setupStatus, 'Screen recording is not supported in this browser. Try an up-to-date Chrome, Edge, or Firefox window over HTTPS.', true);
      return;
    }
    $('monitor-start').disabled = true;
    setStatus(setupStatus, 'Choose the tab, window, or screen you want to share in the browser prompt.');
    try {
      mediaStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 12, max: 15 } }, audio: false });
      const resources = [...form.querySelectorAll('input[name="resource"]:checked')].map(input => input.value);
      const title = $('session-title').value.trim() || 'Study session';
      current = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`, title, note: $('session-note').value.trim(), resources, createdAt: Date.now(), endedAt: null, durationMs: 0, events: [], blob: null, mimeType: '' };
      chunks = [];
      startedAt = Date.now();
      pausedAt = 0;
      pausedTotal = 0;
      focusAway = false;
      timeline.replaceChildren();
      $('live-title-caption').textContent = title;
      preview.srcObject = mediaStream;
      preview.hidden = false;
      playerEmpty.hidden = true;
      liveCard.hidden = false;
      setupCard.hidden = true;
      addEvent('Recording started · screen selected by student', 'normal', startedAt);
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
      setControls('recording');
      timerId = setInterval(updateTimer, 500);
      setStatus(setupStatus, '');
      setStatus(liveStatus, 'Recording locally. Use Pause for breaks, then Stop and save when finished.');
    } catch (error) {
      clearStream();
      current = null;
      recorder = null;
      liveCard.hidden = true;
      setupCard.hidden = false;
      setControls('idle');
      setStatus(setupStatus, error?.name === 'NotAllowedError' ? 'Screen sharing was cancelled or blocked. Nothing was recorded. Choose the screen again when you’re ready.' : `Could not start screen sharing: ${error?.message || 'unknown browser error'}`, true);
    } finally {
      $('monitor-start').disabled = false;
    }
  }

  function pauseSession() {
    if (!recorder || recorder.state !== 'recording') return;
    recorder.pause();
    pausedAt = Date.now();
    addEvent('Break started · recording paused', 'break', pausedAt);
    setControls('paused');
    updateTimer();
    setStatus(liveStatus, 'On break. The recording is paused; press Resume when you’re ready.');
  }

  function resumeSession() {
    if (!recorder || recorder.state !== 'paused') return;
    const now = Date.now();
    pausedTotal += now - pausedAt;
    recorder.resume();
    addEvent('Session resumed', 'break', now);
    setControls('recording');
    setStatus(liveStatus, 'Recording resumed.');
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
      limitation: 'This report records declared resources and session events only. It does not determine or prove whether AI was used.',
      title: session.title,
      note: session.note || '',
      resourcesDeclaredByStudent: session.resources || [],
      startedAt: new Date(session.createdAt).toISOString(),
      endedAt: session.endedAt ? new Date(session.endedAt).toISOString() : null,
      activeDurationSeconds: Math.round((session.durationMs || 0) / 1000),
      events: session.events || []
    };
    offerDownload(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `${slug(session.title)}-session-report.json`);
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
        const actions = document.createElement('div');
        actions.className = 'monitor-saved-actions';
        const report = document.createElement('button');
        report.type = 'button';
        report.textContent = 'Download report';
        report.addEventListener('click', () => downloadReport(session));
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
        actions.append(report, videoDownload, del);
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

  function addFocusEvent(message) {
    if (!current || !recorder || recorder.state !== 'recording') return;
    addEvent(message, 'focus');
  }

  form.addEventListener('submit', startSession);
  $('monitor-pause').addEventListener('click', pauseSession);
  $('monitor-resume').addEventListener('click', resumeSession);
  $('monitor-stop').addEventListener('click', () => finishRecording());
  $('mark-switch').addEventListener('click', () => addEvent(`Student marked an allowed switch: ${$('switch-reason').value}`, 'focus'));
  $('refresh-sessions').addEventListener('click', renderSavedSessions);
  $('export-report').addEventListener('click', () => { if (current) downloadReport({ ...current, endedAt: Date.now(), durationMs: Math.max(0, Date.now() - startedAt - pausedTotal) }); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (!focusAway) addFocusEvent('MON-itor page lost focus · destination not observed');
      focusAway = true;
    } else if (focusAway) {
      addFocusEvent('MON-itor page regained focus');
      focusAway = false;
    }
  });
  window.addEventListener('blur', () => {
    if (!document.hidden && !focusAway) {
      addFocusEvent('Browser window lost focus · destination not observed');
      focusAway = true;
    }
  });
  window.addEventListener('focus', () => {
    if (!document.hidden && focusAway) {
      addFocusEvent('Browser window regained focus');
      focusAway = false;
    }
  });
  window.addEventListener('beforeunload', event => {
    if (recorder && ['recording', 'paused'].includes(recorder.state)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) {
    $('monitor-start').disabled = true;
    setStatus(setupStatus, 'This browser cannot record a shared screen. Use a recent desktop browser over HTTPS.', true);
  }
  setControls('idle');
  renderSavedSessions();
})();
