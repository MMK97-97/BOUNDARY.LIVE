// Client-side network uplink & RTT pre-flight probe (zero tracking, zero payload retention).
// Measures live round-trip latency and uplink throughput to the user's own MK97 cloud relay
// and recommends the safest broadcast quality profile before going live.

export function classifyConnection({ rttMs = null, uploadMbps = null } = {}) {
  const hasRtt = rttMs !== null && rttMs !== undefined && rttMs !== '' && Number.isFinite(Number(rttMs)) && Number(rttMs) >= 0;
  const hasMbps = uploadMbps !== null && uploadMbps !== undefined && uploadMbps !== '' && Number.isFinite(Number(uploadMbps)) && Number(uploadMbps) >= 0;
  const rtt = hasRtt ? Math.round(Number(rttMs)) : null;
  const mbps = hasMbps ? Number(uploadMbps) : null;

  if (mbps !== null) {
    if (mbps >= 8.5 && (rtt === null || rtt <= 180)) {
      return {
        grade: 'excellent',
        label: 'Excellent 5G / Fiber',
        recommendedResolution: '1080',
        recommendedQuality: 'balanced',
        recommendCoolMode: false,
        summary: 'Ready for crisp 1080p 30fps HD streaming.'
      };
    }
    if (mbps >= 4.2 && (rtt === null || rtt <= 280)) {
      return {
        grade: 'good',
        label: 'Good 4G / Wi-Fi',
        recommendedResolution: '720',
        recommendedQuality: 'balanced',
        recommendCoolMode: false,
        summary: '720p 30fps recommended for rock-solid zero-drop streaming.'
      };
    }
    if (mbps >= 2.0) {
      return {
        grade: 'fair',
        label: 'Moderate Ground Signal',
        recommendedResolution: '720',
        recommendedQuality: 'balanced',
        recommendCoolMode: true,
        summary: '720p Cool Mode (24fps · 2 Mbps) recommended to prevent buffering.'
      };
    }
    return {
      grade: 'poor',
      label: 'Weak Upload Signal',
      recommendedResolution: '480',
      recommendedQuality: 'balanced',
      recommendCoolMode: true,
      summary: '480p Cool Mode recommended until signal improves.'
    };
  }

  if (rtt !== null) {
    if (rtt <= 120) {
      return {
        grade: 'good',
        label: 'Low Latency Relay',
        recommendedResolution: '1080',
        recommendedQuality: 'balanced',
        recommendCoolMode: false,
        summary: 'Relay responds quickly. Sign in to measure full upload Mbps.'
      };
    }
    if (rtt <= 260) {
      return {
        grade: 'fair',
        label: 'Moderate Latency',
        recommendedResolution: '720',
        recommendedQuality: 'balanced',
        recommendCoolMode: false,
        summary: '720p recommended. Sign in to measure live upload Mbps.'
      };
    }
    return {
      grade: 'poor',
      label: 'High Latency',
      recommendedResolution: '480',
      recommendedQuality: 'balanced',
      recommendCoolMode: true,
      summary: 'High latency detected. 480p Cool Mode recommended.'
    };
  }

  return {
    grade: 'unknown',
    label: 'Unable to measure',
    recommendedResolution: '720',
    recommendedQuality: 'balanced',
    recommendCoolMode: false,
    summary: 'Connect your cloud studio to measure uplink speed.'
  };
}

export async function runNetworkProbe({
  relayUrl,
  sessionToken = '',
  origin = '',
  fetchFn = globalThis.fetch,
  nowFn = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()),
  payloadBytes = 196608
} = {}) {
  if (!relayUrl || typeof fetchFn !== 'function') {
    throw new Error('Connect your cloud studio first to run a live uplink test.');
  }
  const base = String(relayUrl).replace(/\/+$/, '');
  const isSameOrigin = typeof location !== 'undefined' && base === location.origin;
  const commonOpts = {
    cache: 'no-store',
    credentials: isSameOrigin ? 'same-origin' : 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer'
  };

  // Step 1: Measure RTT using two lightweight GET /health probes (take the median/best warm sample).
  const rttSamples = [];
  for (let i = 0; i < 2; i++) {
    const t0 = nowFn();
    const res = await fetchFn(`${base}/health?t=${Date.now()}_${i}`, {
      ...commonOpts,
      method: 'GET',
      signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
    });
    const elapsed = Math.max(1, nowFn() - t0);
    if (!res.ok) throw new Error(`Cloud studio health check failed (HTTP ${res.status}).`);
    rttSamples.push(elapsed);
  }
  const rttMs = Math.round(Math.min(...rttSamples));

  // Step 2: If authenticated, push a bounded zero-data dummy burst to /api/network-test to measure true uplink Mbps.
  let uploadMbps = null;
  let testedBytes = 0;
  if (sessionToken) {
    const size = Math.max(16384, Math.min(245760, Math.round(Number(payloadBytes) || 196608)));
    const payload = new Uint8Array(size);
    // Deterministic non-compressible-ish pattern without touching crypto quota
    for (let i = 0; i < size; i++) payload[i] = (i * 31 + 17) & 255;
    const headers = {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${sessionToken}`,
      ...(origin ? { 'X-MK97-Origin': origin } : {})
    };
    const t0 = nowFn();
    const res = await fetchFn(`${base}/api/network-test`, {
      ...commonOpts,
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    });
    const totalMs = Math.max(1, nowFn() - t0);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      testedBytes = Number(data?.bytes) || size;
      // Subtract half-RTT overhead conservatively while clamping floor so local fast links stay realistic.
      const transferMs = Math.max(5, totalMs - Math.min(totalMs * 0.45, rttMs * 0.5));
      uploadMbps = Number(((testedBytes * 8) / (transferMs / 1000) / 1e6).toFixed(2));
    }
  }

  const classification = classifyConnection({ rttMs, uploadMbps });
  return {
    rttMs,
    uploadMbps,
    testedBytes,
    measuredAt: Date.now(),
    ...classification
  };
}
