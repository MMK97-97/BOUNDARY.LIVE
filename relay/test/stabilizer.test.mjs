import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STABILIZER_MODES,
  PICTURE_PROFILES,
  normalizeStabilizerMode,
  normalizePictureProfile,
  computeProjections,
  estimateShift1D,
  rotationCoverScale,
  computeHorizonRollDeg,
  GimbalFilter,
  applyHardwareStabilization,
  applyHardwareExposure,
  applyTapFocus
} from '../../web/stabilizer.mjs';

function makePatternRgba(width, height, shiftX = 0, shiftY = 0) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = x - shiftX;
      const sy = y - shiftY;
      // Distinct synthetic pitch + stadium edge gradient
      const val = Math.max(0, Math.min(255, Math.round(
        120 + 60 * Math.sin(sx * 0.28) + 45 * Math.cos(sy * 0.35) + (sx > 24 && sx < 38 ? 40 : 0)
      )));
      const idx = (y * width + x) * 4;
      buf[idx] = val; buf[idx + 1] = val; buf[idx + 2] = val; buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('computeProjections and estimateShift1D accurately detect horizontal and vertical frame shift', () => {
  const prev = computeProjections(makePatternRgba(64, 36, 0, 0), 64, 36);
  const shifted = computeProjections(makePatternRgba(64, 36, 3, -2), 64, 36);
  assert.ok(prev.contrast > 10);
  const dx = estimateShift1D(prev.col, shifted.col, 6);
  const dy = estimateShift1D(prev.row, shifted.row, 4);
  assert.ok(Math.abs(dx - 3) < 0.6, `expected dx near +3, got ${dx}`);
  assert.ok(Math.abs(dy - -2) < 0.6, `expected dy near -2, got ${dy}`);
});

test('rotationCoverScale guarantees full coverage with zero black corners across orientations', () => {
  assert.equal(rotationCoverScale(1920, 1080, 0), 1);
  const scale8 = rotationCoverScale(1920, 1080, (8 * Math.PI) / 180);
  assert.ok(scale8 > 1.2 && scale8 < 1.26, `expected 16:9 8deg cover scale ~1.237, got ${scale8}`);
  const portraitScale8 = rotationCoverScale(1080, 1920, (8 * Math.PI) / 180);
  assert.ok(Math.abs(scale8 - portraitScale8) < 1e-6);
});

test('computeHorizonRollDeg resolves roll cleanly across portrait and landscape screen angles', () => {
  assert.equal(computeHorizonRollDeg({ beta: 85, gamma: 6, screenAngle: 0 }), 6);
  assert.equal(computeHorizonRollDeg({ beta: -5, gamma: -80, screenAngle: 90 }), 5);
  assert.equal(computeHorizonRollDeg({ beta: -5, gamma: 80, screenAngle: 270 }), -5);
  assert.equal(computeHorizonRollDeg({ beta: 85, gamma: 6, screenAngle: 180 }), -6);
});

test('GimbalFilter damps handheld shake within crop bounds and clamps Pro Horizon Lock tilt', () => {
  assert.equal(normalizeStabilizerMode('unknown'), 'off');
  const filter = new GimbalFilter('pro');
  const maxShift = STABILIZER_MODES.pro.crop * 0.85;
  filter.setHorizonRoll(22); // Exceeds 8deg limit
  let last;
  // Simulate alternating hand shake
  for (let i = 0; i < 20; i++) {
    const jitter = i % 2 === 0 ? 0.025 : -0.025;
    last = filter.step({ dxNorm: jitter, dyNorm: -jitter * 0.5, contrast: 20 });
    assert.ok(Math.abs(last.offsetXNorm) <= maxShift + 1e-6);
    assert.ok(Math.abs(last.offsetYNorm) <= maxShift + 1e-6);
  }
  assert.ok(last.rollDeg > 5 && last.rollDeg <= 8.01, `expected clamped smooth roll <= 8deg, got ${last.rollDeg}`);

  // Off mode passes raw frame through with zero zoom or shift
  filter.setMode('off');
  const raw = filter.step({ dxNorm: 0.03, dyNorm: 0.02, contrast: 20 });
  assert.equal(raw.offsetXNorm, 0);
  assert.equal(raw.offsetYNorm, 0);
  assert.equal(raw.rollDeg, 0);
  assert.equal(raw.scale, 1);
});

test('applyHardwareStabilization applies supported optical/continuous constraints safely', async () => {
  let appliedConstraints = null;
  const track = {
    getCapabilities: () => ({
      focusMode: ['manual', 'continuous'],
      exposureMode: ['continuous'],
      imageStabilizationMode: ['off', 'cinematic']
    }),
    applyConstraints: async c => { appliedConstraints = c; }
  };
  const res = await applyHardwareStabilization(track, 'pro');
  assert.equal(res.applied, true);
  assert.deepEqual(appliedConstraints.advanced[0], {
    focusMode: 'continuous',
    exposureMode: 'continuous',
    imageStabilizationMode: 'cinematic'
  });
  const offRes = await applyHardwareStabilization(track, 'off');
  assert.equal(offRes.applied, false);
});

test('picture profiles, exposure compensation, and tap-to-focus normalize and apply safely', async () => {
  assert.equal(normalizePictureProfile('vivid'), 'vivid');
  assert.equal(normalizePictureProfile('dusk'), 'dusk');
  assert.equal(normalizePictureProfile('unknown'), 'natural');
  assert.match(PICTURE_PROFILES.vivid.filter, /saturate/);
  let lastConstraint = null;
  const track = {
    getCapabilities: () => ({
      exposureCompensation: { min: -2, max: 2, step: 0.5 },
      pointsOfInterest: true,
      focusMode: ['continuous', 'single-shot']
    }),
    applyConstraints: async c => { lastConstraint = c; }
  };
  const exp = await applyHardwareExposure(track, 1.3);
  assert.equal(exp.supported, true);
  assert.equal(exp.value, 1.5);
  assert.equal(lastConstraint.advanced[0].exposureCompensation, 1.5);
  const focused = await applyTapFocus(track, 0.25, 0.75);
  assert.equal(focused, true);
  assert.deepEqual(lastConstraint.advanced[0].pointsOfInterest, [{ x: 0.25, y: 0.75 }]);
});
