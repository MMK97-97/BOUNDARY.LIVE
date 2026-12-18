// 100% On-Device Local Match / Highlight Clip Recorder.
// Records the active camera MediaStream directly in browser memory and saves to user's Downloads.
// Zero cloud storage, zero upload, zero telemetry, zero retention after download.

export const RECORDING_PROFILES = Object.freeze({
  master: { id: 'master', label: 'Studio Master · Ultra Sharp', bitrate1080: 16_000_000, bitrate720: 10_000_000, bitrate480: 5_000_000, audioBps: 192_000 },
  high: { id: 'high', label: 'Broadcast HD · High Clarity (Recommended)', bitrate1080: 12_000_000, bitrate720: 7_500_000, bitrate480: 4_000_000, audioBps: 128_000 },
  compact: { id: 'compact', label: 'Cool & Compact · Long Match Saver', bitrate1080: 6_000_000, bitrate720: 4_000_000, bitrate480: 2_000_000, audioBps: 128_000 }
});

export function normalizeRecordingQuality(quality) {
  return Object.hasOwn(RECORDING_PROFILES, quality) ? quality : 'high';
}

export function recordingBitrates(quality = 'high', resolutionHeight = 1080, { concurrentStream = false, thermalLevel = 0 } = {}) {
  const p = RECORDING_PROFILES[normalizeRecordingQuality(quality)];
  const h = Number(resolutionHeight) || 1080;
  let videoBitsPerSecond = h >= 1000 ? p.bitrate1080 : h >= 680 ? p.bitrate720 : p.bitrate480;
  let audioBitsPerSecond = p.audioBps;
  // When recording locally at the same time as live streaming (dual-encode) or when phone is warm/hot,
  // cap local bitrate to a crisp hardware-ASIC-friendly HD ceiling to prevent overheating while preserving sharp HD detail.
  if (concurrentStream || Number(thermalLevel) >= 2) {
    const dualCap = h >= 1000 ? 8_500_000 : h >= 680 ? 5_500_000 : 2_800_000;
    videoBitsPerSecond = Math.min(videoBitsPerSecond, dualCap);
    audioBitsPerSecond = Math.min(audioBitsPerSecond, 128_000);
  }
  return { videoBitsPerSecond, audioBitsPerSecond };
}

export function chooseLocalMime(Recorder = globalThis.MediaRecorder) {
  if (!Recorder || typeof Recorder.isTypeSupported !== 'function') return '';
  const candidates = [
    // High Profile H.264 MP4 runs on phone hardware video ASIC (coolest battery, sharpest edges, universal playback)
    'video/mp4;codecs=avc1.64002a,mp4a.40.2',
    'video/mp4;codecs=avc1.640029,mp4a.40.2',
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    // Hardware H.264 in WebM (safe for local files; avoids software VP9 CPU heat on Android Chrome)
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp8,opus',
    // Software VP9 is last fallback only — high CPU heat on phones
    'video/webm;codecs=vp9,opus',
    'video/webm'
  ];
  return candidates.find(m => {
    try { return Recorder.isTypeSupported(m); } catch { return false; }
  }) || '';
}

export function buildClipFilename({ matchLabel = '', mimeType = 'video/mp4', now = new Date() } = {}) {
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const slug = String(matchLabel || '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const ext = /^video\/webm/i.test(mimeType) ? 'webm' : 'mp4';
  return `MK97-${slug ? slug + '-' : ''}${stamp}.${ext}`;
}

export class LocalClipRecorder {
  constructor({ onStateChange = () => {}, onSaved = () => {}, onError = () => {}, Recorder = null, saveBlob = null } = {}) {
    this.onStateChange = onStateChange;
    this.onSaved = onSaved;
    this.onError = onError;
    this._Recorder = Recorder;
    this._saveBlob = saveBlob;
    this.recorder = null;
    this.chunks = [];
    this.bytes = 0;
    this.startedAt = 0;
    this.mimeType = '';
    this.matchLabel = '';
    this.resolutionLabel = '';
    this.appliedBitrate = 0;
    this.dualSafe = false;
    this.timesliceMs = 4000;
    this.recording = false;
  }

  isSupported() {
    const R = this._Recorder || (typeof window !== 'undefined' ? window.MediaRecorder : globalThis.MediaRecorder);
    return Boolean(R);
  }

  elapsedSeconds() {
    return this.recording && this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0;
  }

  start(stream, { matchLabel = '', quality = 'high', resolutionHeight = 1080, width = 0, height = 0, videoBitsPerSecond = null, audioBitsPerSecond = null, concurrentStream = false, thermalLevel = 0, timesliceMs = 4000 } = {}) {
    if (this.recording) return true;
    if (!stream) throw new Error('Open the camera first before starting local recording.');
    const R = this._Recorder || (typeof window !== 'undefined' ? window.MediaRecorder : globalThis.MediaRecorder);
    if (!R) throw new Error('Local recording is not supported in this browser.');
    const mimeType = chooseLocalMime(R);
    const vSettings = stream.getVideoTracks?.()[0]?.getSettings?.() || {};
    const actualW = Number(width) || Number(vSettings.width) || 0;
    const actualH = Number(height) || Number(vSettings.height) || 0;
    const shortSide = actualW && actualH ? Math.min(actualW, actualH) : Number(resolutionHeight) || 1080;
    const dualSafe = Boolean(concurrentStream || Number(thermalLevel) >= 2);
    const rates = recordingBitrates(quality, shortSide, { concurrentStream, thermalLevel });
    const vBps = Number(videoBitsPerSecond) || rates.videoBitsPerSecond;
    const aBps = Number(audioBitsPerSecond) || rates.audioBitsPerSecond;
    const sliceMs = Math.max(1000, Math.min(10000, Math.round(Number(timesliceMs) || 4000)));
    const stepMid = Math.min(vBps, shortSide >= 1000 ? 10_000_000 : 6_500_000);
    const stepSafe = Math.min(vBps, shortSide >= 1000 ? 8_000_000 : 5_000_000);
    const resTag = shortSide >= 1000 ? '1080p HD' : shortSide >= 680 ? '720p HD' : '480p';
    let rec = null;
    let chosenBps = vBps;
    // Step down audio/video bitrate gradually so browsers NEVER silently drop to blurry ~2.5 Mbps defaults
    const optionTries = mimeType
      ? [
          { opts: { mimeType, videoBitsPerSecond: vBps, audioBitsPerSecond: aBps }, bps: vBps },
          { opts: { mimeType, videoBitsPerSecond: vBps, audioBitsPerSecond: 128_000 }, bps: vBps },
          { opts: { mimeType, videoBitsPerSecond: vBps }, bps: vBps },
          { opts: { mimeType, videoBitsPerSecond: stepMid, audioBitsPerSecond: 128_000 }, bps: stepMid },
          { opts: { mimeType, videoBitsPerSecond: stepSafe }, bps: stepSafe },
          { opts: { mimeType, bitsPerSecond: stepSafe }, bps: stepSafe },
          { opts: { mimeType }, bps: 0 },
          { opts: {}, bps: 0 }
        ]
      : [
          { opts: { videoBitsPerSecond: vBps, audioBitsPerSecond: 128_000 }, bps: vBps },
          { opts: { videoBitsPerSecond: stepSafe }, bps: stepSafe },
          { opts: {}, bps: 0 }
        ];
    let lastErr = null;
    for (const candidate of optionTries) {
      try {
        rec = new R(stream, candidate.opts);
        chosenBps = candidate.bps;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!rec) throw lastErr || new Error('Could not initialize local recorder.');

    this.chunks = [];
    this.bytes = 0;
    this.matchLabel = matchLabel;
    this.resolutionLabel = resTag;
    this.appliedBitrate = chosenBps;
    this.dualSafe = dualSafe;
    this.timesliceMs = sliceMs;
    this.mimeType = rec.mimeType || mimeType || 'video/webm';
    this.recorder = rec;
    this.startedAt = Date.now();
    this.recording = true;

    rec.ondataavailable = event => {
      const sz = event?.data?.size ?? event?.data?.byteLength ?? 0;
      if (event?.data && sz > 0) {
        this.chunks.push(event.data);
        this.bytes += sz;
      }
    };
    rec.onerror = err => {
      const msg = err?.error?.message || 'Local recording encountered an error.';
      this._reset();
      this.onError(msg);
      this.onStateChange(this.snapshot());
    };
    rec.onstop = () => {
      const chunks = this.chunks;
      const mime = this.mimeType || 'video/webm';
      const label = this.matchLabel;
      const resLabel = this.resolutionLabel || 'HD';
      const totalBytes = this.bytes;
      const secs = this.startedAt ? Math.max(1, Math.round((Date.now() - this.startedAt) / 1000)) : 0;
      this._reset();
      this.onStateChange(this.snapshot());
      if (!chunks.length || totalBytes === 0) return;
      try {
        const blob = new Blob(chunks, { type: mime });
        const filename = buildClipFilename({ matchLabel: label, mimeType: mime });
        this._download(blob, filename);
        this.onSaved({ filename, bytes: blob.size || totalBytes, durationSeconds: secs, mimeType: mime, resolutionLabel: resLabel });
      } catch (e) {
        this.onError(e?.message || 'Could not save the local recording file.');
      }
    };

    try {
      // 4s timeslice cuts JS/IPC blob chunk wakeups by 75% (cooler battery, zero clarity loss)
      rec.start(sliceMs);
    } catch (err) {
      this._reset();
      throw err;
    }
    this.onStateChange(this.snapshot());
    return true;
  }

  stop() {
    if (!this.recording || !this.recorder) return false;
    try {
      if (this.recorder.state !== 'inactive') this.recorder.stop();
      else this._reset();
      return true;
    } catch {
      this._reset();
      this.onStateChange(this.snapshot());
      return false;
    }
  }

  _download(blob, filename) {
    if (typeof this._saveBlob === 'function') {
      this._saveBlob(blob, filename);
      return;
    }
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 10000);
  }

  _reset() {
    this.recorder = null;
    this.chunks = [];
    this.bytes = 0;
    this.startedAt = 0;
    this.recording = false;
  }

  snapshot() {
    return {
      recording: this.recording,
      bytes: this.bytes,
      elapsedSeconds: this.elapsedSeconds(),
      mimeType: this.mimeType,
      resolutionLabel: this.resolutionLabel,
      appliedBitrate: this.appliedBitrate,
      dualSafe: this.dualSafe,
      timesliceMs: this.timesliceMs
    };
  }
}
