// Real-time Device Thermal & Battery Guardian (100% local, zero data collection).
// Monitors frame pacing jitter, Compute Pressure API (where supported), and battery drain
// to keep phones cool during multi-hour cricket broadcasts.

export const THERMAL_STATES = Object.freeze({
  cool: { id: 'cool', label: '❄ Cool', badge: 'Cool · Hardware passthrough', level: 0 },
  optimal: { id: 'optimal', label: '● Optimal', badge: 'Optimal temperature', level: 1 },
  warm: { id: 'warm', label: '▲ Warm', badge: 'Warming — Cool Mode recommended', level: 2 },
  hot: { id: 'hot', label: '🔥 Hot', badge: 'Thermal throttling — Cooling active', level: 3 }
});

export function classifyThermal({ pressure = 'nominal', slowFrameRatio = 0, hardwarePassthrough = true, coolMode = false, batteryLevel = null, charging = false } = {}) {
  const p = String(pressure || 'nominal').toLowerCase();
  const slow = Math.max(0, Math.min(1, Number(slowFrameRatio) || 0));
  if (p === 'critical' || slow >= 0.45) return THERMAL_STATES.hot;
  if (p === 'serious' || slow >= 0.24 || (charging && !coolMode && !hardwarePassthrough && slow >= 0.14)) {
    return THERMAL_STATES.warm;
  }
  if (p === 'fair' || (!hardwarePassthrough && !coolMode)) {
    return THERMAL_STATES.optimal;
  }
  if (batteryLevel !== null && batteryLevel !== undefined && Number(batteryLevel) <= 0.15 && !charging && !coolMode) {
    return THERMAL_STATES.warm;
  }
  return THERMAL_STATES.cool;
}

export function recommendedThermalActions({ thermalState = THERMAL_STATES.cool, live = false, localRecording = false, stabilizerRunning = false, previewOff = false, autoDim = false, thermalShield = true } = {}) {
  const id = thermalState?.id || 'cool';
  const shield = Boolean(thermalShield);
  return {
    stripGpuEffects: Boolean(shield && (live || localRecording || id === 'warm' || id === 'hot')),
    suggestDropSoftwareEis: Boolean(shield && stabilizerRunning && !live && (id === 'warm' || id === 'hot')),
    autoPausePreview: Boolean(shield && id === 'hot' && (live || localRecording) && !previewOff && autoDim),
    capDualRecordBitrate: Boolean(live || id === 'warm' || id === 'hot')
  };
}

export class ThermalGuardian {
  constructor({ onChange = () => {}, env = globalThis } = {}) {
    this.onChange = onChange;
    this.env = env;
    this.enabled = true;
    this.active = false;
    this.pressure = 'nominal';
    this.slowFrameRatio = 0;
    this.hardwarePassthrough = true;
    this.coolMode = false;
    this.previewPaused = false;
    this.batteryLevel = null;
    this.charging = false;
    this.state = THERMAL_STATES.cool;
    this._observer = null;
    this._rafId = 0;
    this._burstTimer = null;
    this._lastFrameAt = 0;
    this._burstFrames = 0;
    this._burstSlow = 0;
  }

  setConfig({ enabled, hardwarePassthrough, coolMode, previewPaused, batteryLevel, charging } = {}) {
    if (typeof enabled === 'boolean') this.enabled = enabled;
    if (typeof hardwarePassthrough === 'boolean') this.hardwarePassthrough = hardwarePassthrough;
    if (typeof coolMode === 'boolean') this.coolMode = coolMode;
    if (typeof previewPaused === 'boolean') this.previewPaused = previewPaused;
    if (batteryLevel !== undefined) this.batteryLevel = batteryLevel;
    if (typeof charging === 'boolean') this.charging = charging;
    this._evaluate();
  }

  _clearBurst() {
    if (this._rafId && this.env.cancelAnimationFrame) {
      try { this.env.cancelAnimationFrame(this._rafId); } catch {}
    }
    this._rafId = 0;
    if (this._burstTimer) {
      try { (this.env.clearTimeout || clearTimeout)(this._burstTimer); } catch {}
    }
    this._burstTimer = null;
  }

  _scheduleNextBurst() {
    if (!this.active || typeof this.env.requestAnimationFrame !== 'function') return;
    const setT = this.env.setTimeout || setTimeout;
    this._burstTimer = setT(() => {
      this._burstTimer = null;
      if (!this.active) return;
      // Skip frame sampling when hidden, preview paused, or zero-cost PressureObserver is reporting
      if (this.env.document?.hidden || this.previewPaused) {
        this._scheduleNextBurst();
        return;
      }
      this._lastFrameAt = 0;
      this._burstFrames = 0;
      this._burstSlow = 0;
      const sampleFrames = 12;
      const tick = now => {
        if (!this.active || this.env.document?.hidden || this.previewPaused) {
          this._rafId = 0;
          if (this.active) this._scheduleNextBurst();
          return;
        }
        if (this._lastFrameAt > 0) {
          const dt = now - this._lastFrameAt;
          this._burstFrames++;
          if (dt > 55) this._burstSlow++;
        }
        this._lastFrameAt = now;
        if (this._burstFrames >= sampleFrames) {
          this._rafId = 0;
          this.slowFrameRatio = this._burstSlow / this._burstFrames;
          this._evaluate();
          this._scheduleNextBurst();
          return;
        }
        this._rafId = this.env.requestAnimationFrame(tick);
      };
      this._rafId = this.env.requestAnimationFrame(tick);
    }, 10000);
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.pressure = 'nominal';
    this.slowFrameRatio = 0;
    this._clearBurst();

    // Use standard W3C Compute Pressure API when supported (zero extra power cost)
    try {
      const PO = this.env.PressureObserver;
      if (typeof PO === 'function') {
        this._observer = new PO(records => {
          const latest = records?.[records.length - 1];
          if (latest?.state) {
            this.pressure = String(latest.state).toLowerCase();
            this._evaluate();
          }
        });
        this._observer.observe('cpu', { sampleInterval: 5000 }).catch?.(() => {});
      }
    } catch {
      this._observer = null;
    }

    // Duty-cycled 12-frame burst every 10s (~98% fewer wakeups than continuous 60fps rAF!)
    this._scheduleNextBurst();
    this._evaluate(true);
  }

  stop() {
    this.active = false;
    this._clearBurst();
    if (this._observer) {
      try { this._observer.disconnect(); } catch {}
      this._observer = null;
    }
    this.pressure = 'nominal';
    this.slowFrameRatio = 0;
    this._evaluate(true);
  }

  _evaluate(force = false) {
    const next = classifyThermal({
      pressure: this.pressure,
      slowFrameRatio: this.slowFrameRatio,
      hardwarePassthrough: this.hardwarePassthrough,
      coolMode: this.coolMode,
      batteryLevel: this.batteryLevel,
      charging: this.charging
    });
    const changed = next.id !== this.state.id;
    this.state = next;
    if (changed || force) {
      this.onChange({
        ...next,
        pressure: this.pressure,
        slowFrameRatio: Number(this.slowFrameRatio.toFixed(2)),
        hardwarePassthrough: this.hardwarePassthrough,
        enabled: this.enabled
      });
    }
  }
}
