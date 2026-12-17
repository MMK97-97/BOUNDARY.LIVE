import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  effectiveVideoSettings,
  detectViewportPortrait,
  shouldReopenCameraForOrientation,
  programSize,
  programRect
} from '../../web/capture.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('effectiveVideoSettings prefers live rotated videoWidth/videoHeight over stale track.getSettings()', () => {
  // Simulates iOS Safari / Android Chrome rotating camera stream natively to portrait while track.getSettings() stays 1920x1080.
  const merged = effectiveVideoSettings(
    { width: 1920, height: 1080, frameRate: 30, deviceId: 'cam-rear' },
    { videoWidth: 1080, videoHeight: 1920 }
  );
  assert.equal(merged.width, 1080);
  assert.equal(merged.height, 1920);
  assert.equal(merged.frameRate, 30);
  assert.equal(merged.deviceId, 'cam-rear');
  assert.deepEqual(programSize(merged), { width: 1080, height: 1920 });

  // Rotated back to landscape
  const backLandscape = effectiveVideoSettings(
    { width: 1080, height: 1920, frameRate: 30 },
    { videoWidth: 1920, videoHeight: 1080 }
  );
  assert.deepEqual(programSize(backLandscape), { width: 1920, height: 1080 });

  // Before video metadata loads (0x0), falls back cleanly to track settings
  const preMeta = effectiveVideoSettings({ width: 1280, height: 720 }, { videoWidth: 0, videoHeight: 0 });
  assert.equal(preMeta.width, 1280);
  assert.equal(preMeta.height, 720);
});

test('detectViewportPortrait uses live viewport geometry ahead of lagging matchMedia on phone rotation', () => {
  // Phone just rotated to landscape (844x390) while iOS matchMedia still lags as portrait=true
  assert.equal(detectViewportPortrait({
    visualViewport: { width: 844, height: 390 },
    innerWidth: 844,
    innerHeight: 390,
    screen: { orientation: { type: 'landscape-primary' } },
    matchMedia: () => ({ matches: true })
  }), false);

  // Phone rotated back to portrait (390x844) while matchMedia lags as portrait=false
  assert.equal(detectViewportPortrait({
    visualViewport: { width: 390, height: 844 },
    innerWidth: 390,
    innerHeight: 844,
    screen: { orientation: { type: 'portrait-primary' } },
    matchMedia: () => ({ matches: false })
  }), true);

  // Fallback to screen.orientation.type when dimensions are unavailable
  assert.equal(detectViewportPortrait({ screen: { orientation: { type: 'portrait-primary' } } }), true);
  assert.equal(detectViewportPortrait({ screen: { orientation: { type: 'landscape-secondary' } } }), false);
});

test('shouldReopenCameraForOrientation avoids flicker when native track already rotated and prevents retry loops', () => {
  // Native rotation already matched phone landscape -> do NOT reopen camera
  const alreadyMatched = shouldReopenCameraForOrientation({
    orientationLock: 'auto',
    screenPortrait: false,
    camWidth: 1920,
    camHeight: 1080,
    lastAttemptKey: ''
  });
  assert.equal(alreadyMatched.reopen, false);

  // Phone rotated to landscape but hardware track remained 1080x1920 -> reopen once
  const mismatch = shouldReopenCameraForOrientation({
    orientationLock: 'auto',
    screenPortrait: false,
    camWidth: 1080,
    camHeight: 1920,
    lastAttemptKey: ''
  });
  assert.equal(mismatch.reopen, true);
  assert.equal(mismatch.wantPortrait, false);

  // If reopen already ran for this orientation key, do NOT loop
  const noLoop = shouldReopenCameraForOrientation({
    orientationLock: 'auto',
    screenPortrait: false,
    camWidth: 1080,
    camHeight: 1920,
    lastAttemptKey: mismatch.key
  });
  assert.equal(noLoop.reopen, false);

  // Explicit landscape lock keeps landscape even if phone is held vertically
  const lockedLandscape = shouldReopenCameraForOrientation({
    orientationLock: 'landscape',
    screenPortrait: true,
    camWidth: 1080,
    camHeight: 1920,
    lastAttemptKey: ''
  });
  assert.equal(lockedLandscape.reopen, true);
  assert.equal(lockedLandscape.wantPortrait, false);
});

test('programRect fits rotated camera frames inside mobile portrait and landscape viewfinders without overflow', () => {
  // Portrait viewfinder (370x540) with 9:16 portrait stream
  const pRect = programRect(370, 540, 1080, 1920);
  assert.ok(pRect.width <= 370.01 && pRect.height <= 540.01);
  assert.ok(Math.abs(pRect.width / pRect.height - 9 / 16) < 0.002);

  // Landscape viewfinder (740x290) with 16:9 landscape stream
  const lRect = programRect(740, 290, 1920, 1080);
  assert.ok(lRect.width <= 740.01 && lRect.height <= 290.01);
  assert.ok(Math.abs(lRect.width / lRect.height - 16 / 9) < 0.002);

  // Live stream locked to landscape (1920x1080) while user rotates phone to portrait viewfinder (370x540)
  const lockedInPortrait = programRect(370, 540, 1920, 1080);
  assert.ok(lockedInPortrait.width <= 370.01 && lockedInPortrait.height <= 540.01);
  assert.ok(Math.abs(lockedInPortrait.width / lockedInPortrait.height - 16 / 9) < 0.002);
});

test('v53 orientation CSS, manifest, and video resize listeners are properly wired', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.orientation, 'any');

  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  assert.ok(css.includes('var(--app-vh,100dvh)'), 'CSS uses dynamic --app-vh fallback for iOS/Android rotation');
  assert.ok(!css.includes('#orientationButton{display:none}'), '#orientationButton must remain accessible in portrait');
  assert.ok(css.includes('grid-template-rows:repeat(4,minmax(0,1fr))'), 'Landscape side-actions fit inside short viewfinder height');
  assert.ok(css.includes('env(safe-area-inset-top)') && css.includes('env(safe-area-inset-left)'), 'Safe-area insets applied across orientations');
  assert.ok(css.includes('@media(orientation:landscape) and (max-height:540px)'), 'Dedicated mobile landscape layout for Home/Matches/Auth');

  const appJs = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  assert.ok(appJs.includes("addEventListener('resize', () => syncCameraDimensions"), 'cameraVideo resize listener syncs native OS rotation');
  assert.ok(appJs.includes("addEventListener('loadedmetadata', () => syncCameraDimensions"), 'cameraVideo loadedmetadata syncs real camera aspect');
  assert.ok(appJs.includes('effectiveVideoSettings(liveTrack.getSettings()'), 'startStream uses real rendered video orientation');
});
