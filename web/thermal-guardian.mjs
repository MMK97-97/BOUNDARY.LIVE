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
    this.batteryLevel = null;
    this.charging = false;
    this.state = THERMAL_STATES.cool;
    this._observer = null;
    this._rafId = 0;
    this._lastFrameAt = 0;
    this._windowFrames = 0;
    this._windowSlow = 0;
    this._windowStarted = 0;
  }

  setConfig({ enabled, hardwarePassthrough, coolMode, batteryLevel, charging } = {}) {
    if (typeof enabled === 'boolean') this.enabled = enabled;
    if (typeof hardwarePassthrough === 'boolean') this.hardwarePassthrough = hardwarePassthrough;
    if (typeof coolMode === 'boolean') this.coolMode = coolMode;
    if (batteryLevel !== undefined) this.batteryLevel = batteryLevel;
    if (typeof charging === 'boolean') this.charging = charging;
    this._evaluate();
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.pressure = 'nominal';
    this.slowFrameRatio = 0;
    this._lastFrameAt = 0;
    this._windowFrames = 0;
    this._windowSlow = 0;
    this._windowStarted = Date.now();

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
        this._observer.observe('cpu', { sampleInterval: 4000 }).catch?.(() => {});
      }
    } catch {
      this._observer = null;
    }

    // Lightweight frame-pacing probe (runs only while tab is visible, evaluates every 6s)
    if (typeof this.env.requestAnimationFrame === 'function') {
      const tick = now => {
        if (!this.active) return;
        if (!this.env.document?.hidden) {
          if (this._lastFrameAt > 0) {
            const dt = now - this._lastFrameAt;
            this._windowFrames++;
            if (dt > 55) this._windowSlow++;
          }
          this._lastFrameAt = now;
          const wall = Date.now();
          if (wall - this._windowStarted >= 6000 && this._windowFrames >= 20) {
            this.slowFrameRatio = this._windowSlow / this._windowFrames;
            this._windowFrames = 0;
            this._windowSlow = 0;
            this._windowStarted = wall;
            this._evaluate();
          }
        } else {
          this._lastFrameAt = 0;
        }
        this._rafId = this.env.requestAnimationFrame(tick);
      };
      this._rafId = this.env.requestAnimationFrame(tick);
    }
    this._evaluate(true);
  }

  stop() {
    this.active = false;
    if (this._rafId && this.env.cancelAnimationFrame) {
      try { this.env.cancelAnimationFrame(this._rafId); } catch {}
    }
    this._rafId = 0;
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
