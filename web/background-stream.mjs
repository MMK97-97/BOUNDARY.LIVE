// Keeps live WebSocket uploads and camera capture active when the app/tab is minimized.
// Combines four standard browser capabilities with zero external requests or data collection:
// 1. Dedicated Web Worker timer (immune to hidden-tab setInterval throttling)
// 2. Web Locks API (signals active work so Chromium avoids freezing/discarding the tab)
// 3. Silent in-memory PCM WAV + Media Session metadata (prevents background process suspension)
// 4. Picture-in-Picture floating preview + Media Session auto-PiP (keeps mobile camera active when switching apps)

export function createSilentWavBytes(sampleRate = 8000, durationSeconds = 1) {
  const numSamples = Math.max(1, Math.round(sampleRate * durationSeconds));
  const dataSize = numSamples; // 8-bit mono unsigned PCM
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  const samples = new Uint8Array(buf, 44);
  samples.fill(0x80); // 8-bit PCM midpoint (silence)
  // Minimal 1-LSB dither once per ~0.25s (-48 dB * 0.01 volume = -88 dB, completely inaudible)
  // so Chromium/Android still treats the element as active audio playback for background survival.
  for (let i = 0; i < numSamples; i += Math.max(1, Math.floor(sampleRate / 4))) {
    samples[i] = 0x81;
  }
  return new Uint8Array(buf);
}

export function createBackgroundKeeper({
  videoEl = null,
  workerUrl = './keepalive-worker.mjs',
  onTick = () => {},
  onPiPChange = () => {},
  getMetadata = () => ({}),
  env = globalThis
} = {}) {
  let active = false;
  let enabled = true;
  let worker = null;
  let fallbackTimer = null;
  let lockRelease = null;
  let lockActive = false;
  let audioEl = null;
  let audioUrl = '';

  const doc = env.document;
  const nav = env.navigator;

  function isPiPSupported() {
    if (!videoEl) return false;
    if (doc?.pictureInPictureEnabled && !videoEl.disablePictureInPicture && typeof videoEl.requestPictureInPicture === 'function') {
      return true;
    }
    if (typeof videoEl.webkitSupportsPresentationMode === 'function' && videoEl.webkitSupportsPresentationMode('picture-in-picture')) {
      return true;
    }
    return false;
  }

  function isPiPActive() {
    if (!videoEl) return false;
    if (doc?.pictureInPictureElement === videoEl) return true;
    if (videoEl.webkitPresentationMode === 'picture-in-picture') return true;
    return false;
  }

  async function enterPiP() {
    if (!isPiPSupported()) return false;
    if (isPiPActive()) return true;
    try {
      if (videoEl.hidden) videoEl.hidden = false;
      if (videoEl.paused) await videoEl.play().catch(() => {});
      if (doc?.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === 'function') {
        await videoEl.requestPictureInPicture();
        onPiPChange(true);
        return true;
      }
      if (typeof videoEl.webkitSetPresentationMode === 'function') {
        videoEl.webkitSetPresentationMode('picture-in-picture');
        onPiPChange(true);
        return true;
      }
    } catch {}
    return false;
  }

  async function exitPiP() {
    if (!isPiPActive()) return false;
    try {
      if (doc?.pictureInPictureElement === videoEl && typeof doc.exitPictureInPicture === 'function') {
        await doc.exitPictureInPicture();
        onPiPChange(false);
        return true;
      }
      if (videoEl.webkitPresentationMode === 'picture-in-picture' && typeof videoEl.webkitSetPresentationMode === 'function') {
        videoEl.webkitSetPresentationMode('inline');
        onPiPChange(false);
        return true;
      }
    } catch {}
    return false;
  }

  function updateMediaSession() {
    const ms = nav?.mediaSession;
    if (!ms) return;
    if (!active || !enabled) {
      try { ms.playbackState = 'none'; } catch {}
      try { ms.setActionHandler('enterpictureinpicture', null); } catch {}
      return;
    }
    try {
      const info = getMetadata() || {};
      if (typeof env.MediaMetadata === 'function') {
        ms.metadata = new env.MediaMetadata({
          title: info.title || 'MK97 Cricket Live Broadcast',
          artist: info.artist || 'MK97 Live Studio · On Air',
          album: info.album || 'Live Broadcast Active',
          ...(info.artwork ? { artwork: info.artwork } : {})
        });
      }
      ms.playbackState = 'playing';
      if (isPiPSupported()) {
        try {
          ms.setActionHandler('enterpictureinpicture', () => {
            if (active && enabled) enterPiP();
          });
        } catch {}
      }
    } catch {}
  }

  function startAudioKeepAlive() {
    if (!enabled || !doc || typeof env.Blob !== 'function' || typeof env.URL?.createObjectURL !== 'function') return;
    try {
      if (!audioEl) {
        const bytes = createSilentWavBytes(8000, 1);
        const blob = new env.Blob([bytes], { type: 'audio/wav' });
        audioUrl = env.URL.createObjectURL(blob);
        audioEl = doc.createElement('audio');
        audioEl.src = audioUrl;
        audioEl.loop = true;
        audioEl.volume = 0.01;
        audioEl.playsInline = true;
        audioEl.setAttribute('aria-hidden', 'true');
      }
      audioEl.play?.().catch(() => {});
    } catch {}
  }

  function stopAudioKeepAlive() {
    if (audioEl) {
      try { audioEl.pause(); } catch {}
      try { audioEl.removeAttribute('src'); audioEl.load?.(); } catch {}
      audioEl = null;
    }
    if (audioUrl) {
      try { env.URL?.revokeObjectURL?.(audioUrl); } catch {}
      audioUrl = '';
    }
  }

  function acquireWebLock() {
    if (!enabled || lockActive || !nav?.locks?.request) return;
    lockActive = true;
    try {
      nav.locks.request('mk97-live-broadcast', () => new Promise(resolve => {
        lockRelease = resolve;
        if (!active || !enabled) {
          lockRelease = null;
          lockActive = false;
          resolve();
        }
      })).catch(() => {
        lockActive = false;
        lockRelease = null;
      });
    } catch {
      lockActive = false;
      lockRelease = null;
    }
  }

  function releaseWebLock() {
    lockActive = false;
    if (lockRelease) {
      const done = lockRelease;
      lockRelease = null;
      try { done(); } catch {}
    }
  }

  function startHeartbeat(intervalMs = 4000) {
    stopHeartbeat();
    const ms = Math.max(1000, Math.min(15000, Number(intervalMs) || 4000));
    if (enabled && typeof env.Worker === 'function') {
      try {
        worker = new env.Worker(workerUrl);
        worker.onmessage = () => {
          if (active) onTick();
        };
        worker.onerror = () => {
          stopHeartbeat();
          if (active) fallbackTimer = env.setInterval(() => { if (active) onTick(); }, ms);
        };
        worker.postMessage({ type: 'start', intervalMs: ms });
        return;
      } catch {
        worker = null;
      }
    }
    fallbackTimer = env.setInterval(() => {
      if (active) onTick();
    }, ms);
  }

  function stopHeartbeat() {
    if (worker) {
      try { worker.postMessage({ type: 'stop' }); } catch {}
      try { worker.terminate(); } catch {}
      worker = null;
    }
    if (fallbackTimer !== null) {
      env.clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function start({ intervalMs = 4000 } = {}) {
    active = true;
    if (videoEl) {
      try { videoEl.disablePictureInPicture = false; } catch {}
    }
    if (enabled) {
      acquireWebLock();
      startAudioKeepAlive();
      updateMediaSession();
    }
    startHeartbeat(intervalMs);
  }

  function stop({ closePiP = false } = {}) {
    active = false;
    stopHeartbeat();
    releaseWebLock();
    stopAudioKeepAlive();
    updateMediaSession();
    if (closePiP) exitPiP().catch(() => {});
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (active) {
      if (enabled) {
        acquireWebLock();
        startAudioKeepAlive();
        updateMediaSession();
      } else {
        releaseWebLock();
        stopAudioKeepAlive();
        updateMediaSession();
      }
      startHeartbeat(4000);
    }
  }

  function resumeMedia() {
    if (!active) return;
    if (enabled && audioEl?.paused) {
      audioEl.play?.().catch(() => {});
    }
    updateMediaSession();
  }

  if (videoEl) {
    try { videoEl.disablePictureInPicture = false; } catch {}
  }
  if (videoEl?.addEventListener) {
    videoEl.addEventListener('enterpictureinpicture', () => onPiPChange(true));
    videoEl.addEventListener('leavepictureinpicture', () => {
      onPiPChange(false);
      if (active && videoEl.paused && !videoEl.hidden) {
        videoEl.play?.().catch(() => {});
      }
    });
  }

  function primeAudio() {
    if (enabled) startAudioKeepAlive();
  }

  return {
    primeAudio,
    start,
    stop,
    setEnabled,
    updateMediaSession,
    resumeMedia,
    enterPiP,
    exitPiP,
    isPiPActive,
    isPiPSupported,
    get active() { return active; },
    get enabled() { return enabled; },
    get usingWorker() { return Boolean(worker); }
  };
}
