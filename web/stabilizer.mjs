// Real-time Gimbal Stabilization (Hardware constraints + Digital EIS + Gyro Horizon Lock).
// 100% local in-browser processing — zero external calls, zero frame retention, zero data collection.

export const STABILIZER_MODES = Object.freeze({
  hardware: { id: 'hardware', label: 'Hardware OIS · Cool (Zero Heat)', crop: 0, followAlpha: 1, maxRollDeg: 0, horizonLock: false, zeroCopy: true },
  off: { id: 'off', label: 'Off (Raw native sensor)', crop: 0, followAlpha: 1, maxRollDeg: 0, horizonLock: false, zeroCopy: true },
  smooth: { id: 'smooth', label: 'Software Gimbal EIS (Smooth pan)', crop: 0.07, followAlpha: 0.14, maxRollDeg: 0, horizonLock: false, zeroCopy: false },
  pro: { id: 'pro', label: 'Pro Gimbal (EIS + Horizon Lock)', crop: 0.10, followAlpha: 0.09, maxRollDeg: 8, horizonLock: true, zeroCopy: false }
});

export const PICTURE_PROFILES = Object.freeze({
  natural: { id: 'natural', label: 'Natural (True color)', filter: 'none' },
  vivid: { id: 'vivid', label: 'Cricket Vivid (Sun & Grass pop)', filter: 'contrast(1.08) saturate(1.16)' },
  dusk: { id: 'dusk', label: 'Dusk / Floodlights (Shadow lift)', filter: 'brightness(1.12) contrast(1.06) saturate(1.08)' }
});

export function normalizeStabilizerMode(mode) {
  return Object.hasOwn(STABILIZER_MODES, mode) ? mode : 'off';
}

export function normalizePictureProfile(profile) {
  return Object.hasOwn(PICTURE_PROFILES, profile) ? profile : 'natural';
}

// Compute 1D mean-subtracted horizontal & vertical luminance projections for fast O(W+H) EIS.
export function computeProjections(rgba, width, height) {
  const col = new Float32Array(width);
  const row = new Float32Array(height);
  if (!rgba || width <= 0 || height <= 0) return { col, row, contrast: 0 };
  let total = 0;
  for (let y = 0; y < height; y++) {
    let rSum = 0;
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowBase + x * 4;
      // Fast luma approximation (0.25R + 0.5G + 0.25B)
      const yVal = (rgba[idx] + (rgba[idx + 1] << 1) + rgba[idx + 2]) * 0.25;
      rSum += yVal;
      col[x] += yVal;
    }
    row[y] = rSum / width;
    total += row[y];
  }
  const mean = total / height;
  let energy = 0;
  for (let x = 0; x < width; x++) {
    col[x] = col[x] / height - mean;
    energy += Math.abs(col[x]);
  }
  for (let y = 0; y < height; y++) {
    row[y] -= mean;
    energy += Math.abs(row[y]);
  }
  return { col, row, contrast: energy / (width + height) };
}

// 1D sub-pixel shift estimation via bounded SAD + parabolic refinement.
export function estimateShift1D(prev, curr, maxShift = 6) {
  const n = Math.min(prev?.length || 0, curr?.length || 0);
  const limit = Math.max(1, Math.min(maxShift, Math.floor(n / 4)));
  if (n < limit * 2 + 2) return 0;
  let bestShift = 0;
  let bestScore = Infinity;
  const scores = new Map();
  for (let s = -limit; s <= limit; s++) {
    let err = 0;
    const start = Math.max(0, -s);
    const end = Math.min(n, n - s);
    const count = end - start;
    if (count <= 0) continue;
    for (let i = start; i < end; i++) {
      err += Math.abs(prev[i] - curr[i + s]);
    }
    const norm = err / count;
    scores.set(s, norm);
    if (norm < bestScore) {
      bestScore = norm;
      bestShift = s;
    }
  }
  // Parabolic sub-pixel interpolation around integer minimum
  const left = scores.get(bestShift - 1);
  const mid = scores.get(bestShift);
  const right = scores.get(bestShift + 1);
  if (left != null && mid != null && right != null) {
    const denom = 2 * (left - 2 * mid + right);
    if (Math.abs(denom) > 1e-4) {
      const delta = Math.max(-0.5, Math.min(0.5, (left - right) / denom));
      return bestShift + delta;
    }
  }
  return bestShift;
}

// Minimum uniform scale required so a WxH frame rotated by rollRad leaves zero black corner triangles.
export function rotationCoverScale(width, height, rollRad) {
  const a = Math.abs(Number(rollRad) || 0);
  if (a < 1e-4 || !(width > 0 && height > 0)) return 1;
  const aspect = Math.max(width / height, height / width);
  return Math.cos(a) + aspect * Math.sin(a);
}

// Compute roll angle (degrees) relative to screen orientation from DeviceOrientationEvent (beta, gamma).
export function computeHorizonRollDeg({ beta = 0, gamma = 0, screenAngle = 0 } = {}) {
  const b = Number(beta);
  const g = Number(gamma);
  if (!Number.isFinite(b) || !Number.isFinite(g)) return 0;
  const angle = ((Number(screenAngle) || 0) % 360 + 360) % 360;
  // When holding a phone upright facing the pitch (beta ~ 90deg in portrait, or gamma ~ +-90deg in landscape):
  if (angle === 90) {
    // Landscape-primary (top of phone on left): tilting left/right changes beta around 0.
    return Math.max(-45, Math.min(45, -b));
  }
  if (angle === 270) {
    // Landscape-secondary (top of phone on right): tilting left/right changes beta around 0 (inverted).
    return Math.max(-45, Math.min(45, b));
  }
  if (angle === 180) {
    return Math.max(-45, Math.min(45, -g));
  }
  // Portrait (0deg): wrist roll changes gamma around 0.
  return Math.max(-45, Math.min(45, g));
}

// Pure stateful virtual gimbal math engine (unit-testable in Node without DOM/Canvas).
export class GimbalFilter {
  constructor(mode = 'smooth') {
    this.setMode(mode);
    this.reset();
  }
  setMode(mode) {
    this.config = STABILIZER_MODES[normalizeStabilizerMode(mode)];
  }
  reset() {
    this.rawX = 0;
    this.rawY = 0;
    this.smoothX = 0;
    this.smoothY = 0;
    this.rollDeg = 0;
    this.targetRollDeg = 0;
    this.lastProj = null;
  }
  setHorizonRoll(deg) {
    if (!Number.isFinite(deg)) return;
    const limit = this.config.maxRollDeg;
    this.targetRollDeg = limit > 0 ? Math.max(-limit, Math.min(limit, deg)) : 0;
  }
  step({ dxNorm = 0, dyNorm = 0, contrast = 10 } = {}) {
    const cfg = this.config;
    if (cfg.zeroCopy || cfg.id === 'off' || cfg.id === 'hardware') {
      return { offsetXNorm: 0, offsetYNorm: 0, rollDeg: 0, scale: 1 };
    }
    const maxShift = cfg.crop * 0.85;
    if (contrast >= 3) {
      // Clamp sudden outliers (e.g., player walking right in front of lens)
      const clampedDx = Math.max(-0.06, Math.min(0.06, Number(dxNorm) || 0));
      const clampedDy = Math.max(-0.06, Math.min(0.06, Number(dyNorm) || 0));
      this.rawX += clampedDx;
      this.rawY += clampedDy;
      this.smoothX += (this.rawX - this.smoothX) * cfg.followAlpha;
      this.smoothY += (this.rawY - this.smoothY) * cfg.followAlpha;
      // Gentle elastic recenter keeps trajectory bounded within crop margin over long pans
      const errX = this.smoothX - this.rawX;
      const errY = this.smoothY - this.rawY;
      if (Math.abs(errX) > maxShift) this.smoothX = this.rawX + Math.sign(errX) * maxShift;
      if (Math.abs(errY) > maxShift) this.smoothY = this.rawY + Math.sign(errY) * maxShift;
    } else {
      // Low-texture frame (sky/blank wall): decay gently to center
      this.smoothX += (this.rawX - this.smoothX) * 0.2;
      this.smoothY += (this.rawY - this.smoothY) * 0.2;
    }
    const offsetXNorm = Math.max(-maxShift, Math.min(maxShift, this.smoothX - this.rawX));
    const offsetYNorm = Math.max(-maxShift, Math.min(maxShift, this.smoothY - this.rawY));
    const desiredRoll = cfg.horizonLock ? this.targetRollDeg : 0;
    this.rollDeg += (desiredRoll - this.rollDeg) * 0.18;
    const rollRad = (this.rollDeg * Math.PI) / 180;
    return { offsetXNorm, offsetYNorm, rollDeg: this.rollDeg, rollRad, baseZoom: 1 + cfg.crop * 2 };
  }
}

export async function applyHardwareStabilization(track, mode = 'hardware') {
  if (!track?.getCapabilities || !track?.applyConstraints) return { applied: false, features: [] };
  const normalized = normalizeStabilizerMode(mode);
  const active = normalized !== 'off';
  const caps = track.getCapabilities() || {};
  const constraint = {};
  const features = [];
  if (active) {
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) { constraint.focusMode = 'continuous'; features.push('continuous-focus'); }
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) { constraint.exposureMode = 'continuous'; features.push('continuous-exposure'); }
    if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) { constraint.whiteBalanceMode = 'continuous'; features.push('continuous-wb'); }
    for (const key of ['imageStabilizationMode', 'videoStabilizationMode']) {
      if (Array.isArray(caps[key])) {
        const best = caps[key].find(v => /cinematic|optical|electronic|standard|on|auto/i.test(String(v)));
        if (best) { constraint[key] = best; features.push(key); }
      }
    }
    // Subtle optical clarity enhancement when supported by the camera ISP (zero CPU cost)
    if (caps.sharpness && Number.isFinite(caps.sharpness.min) && Number.isFinite(caps.sharpness.max) && caps.sharpness.max > caps.sharpness.min) {
      const mid = (caps.sharpness.min + caps.sharpness.max) / 2;
      const targetSharpness = Math.min(caps.sharpness.max, mid + (caps.sharpness.max - caps.sharpness.min) * 0.14);
      constraint.sharpness = Number(targetSharpness.toFixed(2));
      features.push('optical-sharpness');
    }
  }
  if (!features.length) return { applied: false, features: [] };
  try {
    await track.applyConstraints({ advanced: [constraint] });
    return { applied: true, features };
  } catch {
    // Fallback without sharpness if a driver rejects combined advanced constraints
    delete constraint.sharpness;
    const filtered = features.filter(f => f !== 'optical-sharpness');
    if (!filtered.length) return { applied: false, features: [] };
    try {
      await track.applyConstraints({ advanced: [constraint] });
      return { applied: true, features: filtered };
    } catch {
      return { applied: false, features: [] };
    }
  }
}

export async function applyHardwareExposure(track, ev = 0) {
  if (!track?.getCapabilities || !track?.applyConstraints) return { supported: false, value: 0 };
  const cap = track.getCapabilities()?.exposureCompensation;
  if (!cap || !Number.isFinite(cap.min) || !Number.isFinite(cap.max) || cap.max <= cap.min) {
    return { supported: false, value: 0 };
  }
  const clamped = Math.max(cap.min, Math.min(cap.max, Number(ev) || 0));
  const step = Number(cap.step) > 0 ? Number(cap.step) : 0.1;
  const snapped = Math.round(clamped / step) * step;
  try {
    await track.applyConstraints({ advanced: [{ exposureCompensation: snapped }] });
    return { supported: true, value: snapped, min: cap.min, max: cap.max, step };
  } catch {
    return { supported: false, value: 0 };
  }
}

export async function applyTapFocus(track, normX = 0.5, normY = 0.5) {
  if (!track?.getCapabilities || !track?.applyConstraints) return false;
  const caps = track.getCapabilities() || {};
  const x = Math.max(0.05, Math.min(0.95, Number(normX) || 0.5));
  const y = Math.max(0.05, Math.min(0.95, Number(normY) || 0.5));
  const adv = {};
  if (caps.pointsOfInterest) adv.pointsOfInterest = [{ x, y }];
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('single-shot')) adv.focusMode = 'single-shot';
  else if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
  if (!Object.keys(adv).length) return false;
  try {
    await track.applyConstraints({ advanced: [adv] });
    return true;
  } catch {
    return false;
  }
}

export async function requestMotionSensorPermission(env = globalThis) {
  try {
    const D = env.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      const state = await D.requestPermission();
      return state === 'granted';
    }
    return Boolean(D);
  } catch {
    return false;
  }
}

export class GimbalStabilizer {
  constructor({ mode = 'off', pictureProfile = 'natural', onTelemetry = () => {}, onDimensionsChange = () => {}, env = globalThis } = {}) {
    this.mode = normalizeStabilizerMode(mode);
    this.pictureProfile = normalizePictureProfile(pictureProfile);
    this.onTelemetry = onTelemetry;
    this.onDimensionsChange = onDimensionsChange;
    this.env = env;
    this.filter = new GimbalFilter(this.mode);
    this.rawStream = null;
    this.outputStream = null;
    this.sourceVideo = null;
    this.canvas = null;
    this.ctx = null;
    this.analysisCanvas = null;
    this.analysisCtx = null;
    this.running = false;
    this.rafId = 0;
    this.vfcId = 0;
    this.bgTimer = null;
    this.width = 1280;
    this.height = 720;
    this.fps = 30;
    this.horizonSensorActive = false;
    this.lastTelemetryAt = 0;
    this.frameIndex = 0;
    this.hardwareApplied = false;
    this.lastState = { offsetXNorm: 0, offsetYNorm: 0, rollDeg: 0 };
    this._onOrientation = e => {
      if (!this.running || !this.filter.config.horizonLock) return;
      if (e.beta == null && e.gamma == null) return;
      this.horizonSensorActive = true;
      const screenAngle = this.env.screen?.orientation?.angle ?? this.env.orientation ?? 0;
      const roll = computeHorizonRollDeg({ beta: e.beta, gamma: e.gamma, screenAngle });
      this.filter.setHorizonRoll(roll);
    };
  }

  setMode(mode) {
    this.mode = normalizeStabilizerMode(mode);
    this.filter.setMode(this.mode);
    if (this.mode === 'off') {
      this.filter.reset();
    }
  }

  setPictureProfile(profile) {
    this.pictureProfile = normalizePictureProfile(profile);
  }

  async attach(rawStream, { fps = 30, audioTracks = null } = {}) {
    this.detach();
    this.rawStream = rawStream;
    this.fps = Math.max(15, Math.min(60, Number(fps) || 30));
    const videoTrack = rawStream?.getVideoTracks?.()[0];
    if (!videoTrack) return rawStream;

    const hw = await applyHardwareStabilization(videoTrack, this.mode);
    this.hardwareApplied = Boolean(hw.applied);
    const chosenAudio = Array.isArray(audioTracks) ? audioTracks : rawStream.getAudioTracks();
    const needsCanvas = !STABILIZER_MODES[this.mode]?.zeroCopy || this.pictureProfile !== 'natural';
    if (!needsCanvas) {
      if (chosenAudio !== rawStream.getAudioTracks() && typeof this.env.MediaStream === 'function') {
        this.outputStream = new this.env.MediaStream([videoTrack, ...chosenAudio]);
      } else {
        this.outputStream = rawStream;
      }
      this.emitTelemetry();
      return this.outputStream;
    }

    const doc = this.env.document;
    if (!doc?.createElement) return rawStream;

    const settings = videoTrack.getSettings?.() || {};
    this.width = Number(settings.width) || 1280;
    this.height = Number(settings.height) || 720;

    const sourceVideo = doc.createElement('video');
    sourceVideo.muted = true;
    sourceVideo.playsInline = true;
    sourceVideo.autoplay = true;
    sourceVideo.srcObject = new this.env.MediaStream([videoTrack]);
    await sourceVideo.play().catch(() => {});

    // Wait briefly for real videoWidth/videoHeight if sensor reported defaults
    if (sourceVideo.videoWidth > 0 && sourceVideo.videoHeight > 0) {
      this.width = sourceVideo.videoWidth;
      this.height = sourceVideo.videoHeight;
    }

    const canvas = doc.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx || typeof canvas.captureStream !== 'function') {
      sourceVideo.srcObject = null;
      return rawStream;
    }

    const analysisCanvas = doc.createElement('canvas');
    analysisCanvas.width = this.height > this.width ? 36 : 64;
    analysisCanvas.height = this.height > this.width ? 64 : 36;
    const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true, alpha: false });

    this.sourceVideo = sourceVideo;
    this.canvas = canvas;
    this.ctx = ctx;
    this.analysisCanvas = analysisCanvas;
    this.analysisCtx = analysisCtx;
    this.filter.reset();
    this.running = true;
    this.horizonSensorActive = false;

    if (this.env.addEventListener) {
      this.env.addEventListener('deviceorientation', this._onOrientation, { passive: true });
    }

    // Draw initial frame synchronously so captureStream starts with real video immediately
    this.renderFrame();

    const captured = canvas.captureStream(this.fps);
    const outTracks = [...captured.getVideoTracks(), ...chosenAudio];
    this.outputStream = new this.env.MediaStream(outTracks);

    this.scheduleNextFrame();
    this.emitTelemetry();
    return this.outputStream;
  }

  scheduleNextFrame() {
    if (!this.running || !this.sourceVideo) return;
    if (this.rafId && this.env.cancelAnimationFrame) { try { this.env.cancelAnimationFrame(this.rafId); } catch {} this.rafId = 0; }
    if (this.vfcId && this.sourceVideo?.cancelVideoFrameCallback) { try { this.sourceVideo.cancelVideoFrameCallback(this.vfcId); } catch {} this.vfcId = 0; }
    if (this.bgTimer) { try { this.env.clearTimeout(this.bgTimer); } catch {} this.bgTimer = null; }
    const hidden = Boolean(this.env.document?.hidden);
    if (!hidden && typeof this.sourceVideo.requestVideoFrameCallback === 'function') {
      this.vfcId = this.sourceVideo.requestVideoFrameCallback(() => {
        this.vfcId = 0;
        if (!this.running) return;
        this.renderFrame();
        this.scheduleNextFrame();
      });
      return;
    }
    if (hidden) {
      this.bgTimer = this.env.setTimeout(() => {
        this.bgTimer = null;
        if (!this.running) return;
        this.renderFrame();
        this.scheduleNextFrame();
      }, Math.max(16, Math.round(1000 / this.fps)));
    } else if (typeof this.env.requestAnimationFrame === 'function') {
      this.rafId = this.env.requestAnimationFrame(() => {
        this.rafId = 0;
        if (!this.running) return;
        this.renderFrame();
        this.scheduleNextFrame();
      });
    }
  }

  pumpFrame() {
    if (!this.running) return;
    this.renderFrame();
  }

  renderFrame() {
    if (!this.running || !this.sourceVideo || !this.ctx || !this.canvas) return;
    const vw = this.sourceVideo.videoWidth;
    const vh = this.sourceVideo.videoHeight;
    if (!(vw > 0 && vh > 0)) return;
    if (this.canvas.width !== vw || this.canvas.height !== vh) {
      this.canvas.width = vw;
      this.canvas.height = vh;
      this.width = vw;
      this.height = vh;
      if (this.analysisCanvas) {
        this.analysisCanvas.width = vh > vw ? 36 : 64;
        this.analysisCanvas.height = vh > vw ? 64 : 36;
      }
      this.filter.reset();
      try { this.onDimensionsChange({ width: vw, height: vh }); } catch {}
    }

    let dxNorm = 0;
    let dyNorm = 0;
    let contrast = 0;
    // Half-rate EIS projection analysis halves GPU->CPU readback power & phone heat with smooth motion tracking
    const analyzeThisFrame = (++this.frameIndex % 2 === 1) || !this.filter.lastProj;
    if (!STABILIZER_MODES[this.mode]?.zeroCopy && this.analysisCtx && this.analysisCanvas && analyzeThisFrame) {
      try {
        const aw = this.analysisCanvas.width;
        const ah = this.analysisCanvas.height;
        this.analysisCtx.drawImage(this.sourceVideo, 0, 0, aw, ah);
        const data = this.analysisCtx.getImageData(0, 0, aw, ah).data;
        const proj = computeProjections(data, aw, ah);
        contrast = proj.contrast;
        if (this.filter.lastProj && this.filter.lastProj.col.length === aw && this.filter.lastProj.row.length === ah) {
          dxNorm = estimateShift1D(this.filter.lastProj.col, proj.col, Math.max(4, Math.round(aw / 10))) / aw;
          dyNorm = estimateShift1D(this.filter.lastProj.row, proj.row, Math.max(4, Math.round(ah / 9))) / ah;
        }
        this.filter.lastProj = proj;
      } catch {}
    }

    const step = this.filter.step({ dxNorm, dyNorm, contrast });
    const rollRad = step.rollRad || 0;
    const coverScale = rotationCoverScale(vw, vh, rollRad);
    const totalScale = (step.baseZoom || 1) * coverScale;
    const tx = step.offsetXNorm * vw;
    const ty = step.offsetYNorm * vh;

    const ctx = this.ctx;
    const filterCss = PICTURE_PROFILES[this.pictureProfile]?.filter || 'none';
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if ('filter' in ctx && filterCss !== 'none') ctx.filter = filterCss;
    ctx.translate(vw / 2 + tx, vh / 2 + ty);
    if (Math.abs(rollRad) > 1e-4) ctx.rotate(-rollRad);
    ctx.scale(totalScale, totalScale);
    ctx.drawImage(this.sourceVideo, -vw / 2, -vh / 2, vw, vh);
    ctx.restore();

    this.lastState = { offsetXNorm: step.offsetXNorm, offsetYNorm: step.offsetYNorm, rollDeg: step.rollDeg };
    const now = Date.now();
    if (now - this.lastTelemetryAt >= 180) {
      this.lastTelemetryAt = now;
      this.emitTelemetry();
    }
  }

  emitTelemetry() {
    this.onTelemetry({
      mode: this.mode,
      active: (this.running && !STABILIZER_MODES[this.mode]?.zeroCopy) || (this.mode === 'hardware' && Boolean(this.rawStream)),
      zeroCopy: !this.running,
      hardwareApplied: this.hardwareApplied,
      horizonActive: this.running && this.filter.config.horizonLock && this.horizonSensorActive,
      rollDeg: this.lastState.rollDeg || 0,
      shiftX: this.lastState.offsetXNorm || 0,
      shiftY: this.lastState.offsetYNorm || 0
    });
  }

  detach() {
    this.running = false;
    if (this.rafId && this.env.cancelAnimationFrame) { try { this.env.cancelAnimationFrame(this.rafId); } catch {} }
    if (this.vfcId && this.sourceVideo?.cancelVideoFrameCallback) { try { this.sourceVideo.cancelVideoFrameCallback(this.vfcId); } catch {} }
    if (this.bgTimer) { try { this.env.clearTimeout(this.bgTimer); } catch {} }
    this.rafId = 0; this.vfcId = 0; this.bgTimer = null;
    if (this.env.removeEventListener) {
      try { this.env.removeEventListener('deviceorientation', this._onOrientation); } catch {}
    }
    if (this.outputStream && this.outputStream !== this.rawStream) {
      for (const t of this.outputStream.getVideoTracks()) { try { t.stop(); } catch {} }
    }
    if (this.sourceVideo) {
      try { this.sourceVideo.pause(); this.sourceVideo.srcObject = null; } catch {}
    }
    this.sourceVideo = null;
    this.canvas = null;
    this.ctx = null;
    this.analysisCanvas = null;
    this.analysisCtx = null;
    this.outputStream = null;
    this.rawStream = null;
    this.horizonSensorActive = false;
    this.filter.reset();
    this.emitTelemetry();
  }
}
