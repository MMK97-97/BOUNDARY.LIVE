import { clean, parseMatchDate, validateIds } from './score-data.mjs';
import { knownLeague, validateLeague } from './cricclubs-reference.mjs';

export function leagueFixturesUrl(clubId, league = '') {
  const validClubId = validateIds(clubId, '1').clubId;
  const resolvedLeague = validateLeague(league) || knownLeague(validClubId)?.league || 'FWCWL';
  return `https://cricclubs.com/${resolvedLeague}/fixtures.do?clubId=${validClubId}`;
}

export const KNOWN_FRONTIERS = Object.freeze({
  '300': 1008,
  '1507': 3956,
  '157': 6240
});

const STATUS_RANK = Object.freeze({ live: 0, scheduled: 1, complete: 2 });
const CACHE_TTL_MS = 20_000;
const scheduleCache = new Map();

const truth = v => v === true || v === 'true' || v === '1' || v === 1;

export function clearScheduleCache(clubId) {
  if (clubId) scheduleCache.delete(String(clubId));
  else scheduleCache.clear();
}

function normalizeOverlayItem(raw, { clubId, matchId, league }, now = Date.now()) {
  const v = raw?.values;
  if (!v || typeof v !== 'object') return null;
  if (v.clubId && String(v.clubId) !== String(clubId)) return null;
  const resolvedMatchId = String(v.matchId || matchId);
  if (resolvedMatchId !== String(matchId)) return null;
  if (!v.t1Name && !v.t2Name && !v.t1Code && !v.t2Code) return null;

  const t1Runs = Number(v.t1Total) || 0;
  const t1Wkts = Number(v.t1Wickets) || 0;
  const t1Ov = parseFloat(v.t1Overs) || 0;
  const t2Runs = Number(v.t2Total) || 0;
  const t2Wkts = Number(v.t2Wickets) || 0;
  const t2Ov = parseFloat(v.t2Overs) || 0;
  const second = truth(raw.isSecondInningsStarted ?? v.isSecondInningsStarted) || truth(raw.isSuperOverSecondInningsStarted);
  const ended = truth(v.isMatchEnded);
  const hasPlayersOrToss = Boolean(v.batsman1Name || v.bowlerName || v.toss);

  let status = 'live';
  if (ended) status = 'complete';
  else if (t1Runs === 0 && t1Wkts === 0 && t1Ov === 0 && t2Runs === 0 && t2Wkts === 0 && t2Ov === 0 && !second && !hasPlayersOrToss) {
    status = 'scheduled';
  }

  const t1Started = t1Runs > 0 || t1Wkts > 0 || t1Ov > 0;
  const t2Started = t2Runs > 0 || t2Wkts > 0 || t2Ov > 0;

  return {
    clubId: String(clubId),
    matchId: resolvedMatchId,
    league: clean(league || knownLeague(clubId)?.league || 'FWCWL', 80),
    team1: clean(v.t1Name || v.t1Code || 'Team 1', 60),
    team2: clean(v.t2Name || v.t2Code || 'Team 2', 60),
    t1Code: clean(v.t1Code || v.t1Name || 'T1', 12),
    t2Code: clean(v.t2Code || v.t2Name || 'T2', 12),
    t1Score: t1Started ? `${clean(v.t1Total || '0', 6)}/${clean(v.t1Wickets || '0', 3)} (${clean(v.t1Overs || '0', 6)})` : '',
    t2Score: t2Started ? `${clean(v.t2Total || '0', 6)}/${clean(v.t2Wickets || '0', 3)} (${clean(v.t2Overs || '0', 6)})` : '',
    status,
    series: clean(v.seriesName, 100),
    ground: clean(v.groundName, 80),
    result: clean(v.shortResult || v.result, 100),
    date: clean(v.matchDate || v.date || v.matchDateTime || v.gameDate || v.dateStr, 60),
    fetchedAt: now
  };
}

export function sortScheduleMatches(list) {
  return [...list].sort((a, b) => {
    const rankDiff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    if (a.status === 'scheduled' && b.status === 'scheduled') {
      const da = parseMatchDate(a.date)?.iso || '';
      const db = parseMatchDate(b.date)?.iso || '';
      if (da && db && da !== db) return da < db ? -1 : 1;
    }
    return (Number(b.matchId) || 0) - (Number(a.matchId) || 0);
  });
}

async function fetchOverlayRaw(clubId, matchId, fetchFn, timeoutMs = 6000) {
  const valid = validateIds(clubId, matchId);
  const url = `https://cricclubs.com/liveScoreOverlayData.do?clubId=${valid.clubId}&matchId=${valid.matchId}`;
  const response = await fetchFn(url, {
    cache: 'no-store',
    credentials: 'omit',
    mode: 'cors',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(timeoutMs)
  });
  if ([401, 403, 429].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    const err = new Error(`CricClubs returned HTTP ${response.status} while discovering league matches. Enter the Match ID manually or paste schedule text below.`);
    err.code = 'BLOCKED_BY_UPSTREAM';
    err.status = response.status;
    throw err;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { kind: 'error', status: response.status, raw: null };
  }
  const reader = response.body?.getReader?.();
  let text;
  if (reader) {
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) {
        await reader.cancel().catch(() => {});
        throw new Error('CricClubs schedule probe response exceeded 2 MB.');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
  } else {
    text = (await response.text()).slice(0, 2_000_000).replace(/^\uFEFF/, '');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    const err = new Error('CricClubs returned an HTML verification page instead of schedule JSON. Enter the Match ID manually or paste your schedule.');
    err.code = 'BLOCKED_BY_UPSTREAM';
    throw err;
  }
  const hasValues = Boolean(raw && typeof raw === 'object' && raw.values && (raw.values.t1Name || raw.values.t2Name || raw.values.t1Code || raw.values.t2Code || raw.values.matchId));
  return { kind: hasValues ? 'data' : 'empty', raw };
}

export async function discoverLeagueSchedule({ clubId, league, seedMatchId, fetchFn = fetch, limit = 30, cacheMs = CACHE_TTL_MS, force = false, now = Date.now } = {}) {
  const validClubId = validateIds(clubId, '1').clubId;
  const resolvedLeague = validateLeague(league) || knownLeague(validClubId)?.league || 'FWCWL';
  const targetLimit = Math.max(4, Math.min(40, Number(limit) || 30));
  const useCache = !force && fetchFn === fetch && cacheMs > 0 && !seedMatchId;

  if (useCache) {
    const cached = scheduleCache.get(validClubId);
    if (cached && cached.expires > now()) {
      return structuredClone(cached.result);
    }
  }

  const fetched = new Map();
  let requestCount = 0;
  const MAX_REQUESTS = 76;

  const loadOne = async idNum => {
    const id = Math.floor(Number(idNum));
    if (id < 1) return null;
    const key = String(id);
    if (fetched.has(key)) return fetched.get(key);
    if (requestCount >= MAX_REQUESTS) return null;
    requestCount++;
    const res = await fetchOverlayRaw(validClubId, key, fetchFn);
    if (res.kind === 'data') {
      const item = normalizeOverlayItem(res.raw, { clubId: validClubId, matchId: key, league: resolvedLeague }, now());
      fetched.set(key, item);
      return item;
    }
    fetched.set(key, null);
    return null;
  };

  // Probe candidate and a +1/+2 offset so a single skipped match ID doesn't prematurely look like the end.
  const probeCluster = async startId => {
    for (const offset of [0, 1, 2]) {
      const candidate = startId + offset;
      if (candidate < 1) continue;
      const item = await loadOne(candidate);
      if (item) return candidate;
      if (requestCount >= MAX_REQUESTS) break;
    }
    return 0;
  };

  let frontier = 0;
  const seed = Math.max(Number(seedMatchId) || 0, KNOWN_FRONTIERS[validClubId] || 0);

  if (seed > 0) {
    let highestHit = await probeCluster(seed);
    if (highestHit > 0) {
      let step = 8;
      let upperBound = 0;
      while (requestCount < MAX_REQUESTS) {
        const testId = highestHit + step;
        const hit = await probeCluster(testId);
        if (hit > 0) {
          highestHit = hit;
          step = Math.min(512, step * 2);
        } else {
          upperBound = testId;
          break;
        }
      }
      if (upperBound > highestHit) {
        let lo = highestHit;
        let hi = upperBound - 1;
        while (lo < hi && requestCount < MAX_REQUESTS) {
          const mid = Math.ceil((lo + hi) / 2);
          const hit = await loadOne(mid);
          if (hit) lo = mid;
          else hi = mid - 1;
        }
        frontier = lo;
      } else {
        frontier = highestHit;
      }
    } else {
      // Seed missed: walk downward tightly for recent IDs, then double step and binary search.
      let lowHit = 0;
      let step = 4;
      let missedCeiling = seed;
      while (seed - step >= 1 && requestCount < MAX_REQUESTS) {
        const probeId = Math.max(1, seed - step);
        const hit = await probeCluster(probeId);
        if (hit > 0) {
          lowHit = hit;
          break;
        }
        missedCeiling = probeId;
        step = step < 16 ? step + 4 : step * 2;
      }
      if (lowHit === 0 && seed > 1 && requestCount < MAX_REQUESTS) {
        for (const anchor of [1, 10, 50, 200]) {
          if (anchor >= seed) break;
          const hit = await probeCluster(anchor);
          if (hit > lowHit) lowHit = hit;
        }
      }
      if (lowHit > 0) {
        let lo = lowHit;
        let hi = missedCeiling - 1;
        while (lo < hi && requestCount < MAX_REQUESTS) {
          const mid = Math.ceil((lo + hi) / 2);
          const hit = await loadOne(mid);
          if (hit) lo = mid;
          else hi = mid - 1;
        }
        frontier = lo;
      }
    }
  } else {
    // Unknown custom club: probe geometric anchors up to 8000.
    let bestAnchor = 0;
    let firstMiss = 0;
    for (const anchor of [1, 15, 60, 250, 750, 1500, 3000, 6000, 10000]) {
      const hit = await probeCluster(anchor);
      if (hit > 0) {
        bestAnchor = hit;
      } else if (bestAnchor > 0) {
        firstMiss = anchor;
        break;
      }
    }
    if (bestAnchor > 0) {
      let lo = bestAnchor;
      let hi = (firstMiss || bestAnchor + 64) - 1;
      while (lo < hi && requestCount < MAX_REQUESTS) {
        const mid = Math.ceil((lo + hi) / 2);
        const hit = await loadOne(mid);
        if (hit) lo = mid;
        else hi = mid - 1;
      }
      frontier = lo;
    }
  }

  // Probe several IDs above frontier in parallel so skipped IDs (e.g. gap before a live/scheduled match) are never missed.
  if (frontier > 0) {
    const ahead = [1, 2, 3, 4, 5, 6].map(off => frontier + off);
    await Promise.all(ahead.map(idNum => loadOne(idNum)));
    for (const idNum of ahead) {
      if (fetched.get(String(idNum)) && idNum > frontier) frontier = idNum;
    }
  }

  // Collect recent live, scheduled & completed matches backward from frontier in parallel batches.
  if (frontier > 0) {
    const startFrom = frontier;
    const minId = Math.max(1, startFrom - Math.max(targetLimit + 8, 28));
    const pendingIds = [];
    for (let idNum = startFrom; idNum >= minId; idNum--) {
      if (!fetched.has(String(idNum))) pendingIds.push(idNum);
    }
    const BATCH = 6;
    for (let i = 0; i < pendingIds.length && requestCount < MAX_REQUESTS; i += BATCH) {
      const batch = pendingIds.slice(i, i + BATCH);
      await Promise.all(batch.map(idNum => loadOne(idNum)));
      const foundCount = [...fetched.values()].filter(Boolean).length;
      if (foundCount >= targetLimit) break;
    }
  }

  const matches = sortScheduleMatches([...fetched.values()].filter(Boolean)).slice(0, targetLimit);
  const result = {
    clubId: validClubId,
    league: resolvedLeague,
    frontier,
    nextCandidateMatchId: frontier > 0 ? String(frontier + 1) : '',
    matches,
    scannedAt: now()
  };

  if (useCache && matches.length) {
    scheduleCache.set(validClubId, { expires: now() + cacheMs, result: structuredClone(result) });
  }
  return result;
}

export function parseLeagueScheduleInput(rawText, { clubId, league } = {}) {
  const input = String(rawText ?? '');
  if (!input.trim()) throw new Error('Paste CricClubs fixture text, scorecard URLs, or saved fixtures HTML first.');
  if (input.length > 2_000_000) throw new Error('Imported schedule exceeds the 2 MB limit.');
  if (/(?:cf-chl-|challenge-platform|id=["']challenge-form|<title[^>]*>\s*(?:just a moment|attention required)|verify you are human)/i.test(input)) {
    throw new Error('This looks like a Cloudflare verification page instead of a CricClubs league schedule. Open the league fixtures page in your browser first, then save or copy the schedule.');
  }

  const defaultClubId = /^[1-9]\d{0,11}$/.test(String(clubId || '').trim()) ? String(clubId).trim() : '';
  const defaultLeague = validateLeague(league) || knownLeague(defaultClubId)?.league || 'FWCWL';
  const items = new Map();
  let syntheticSeq = 0;

  const shortCode = name => {
    const words = clean(name, 60).split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return clean(name, 20).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'TM';
  };

  const upsert = item => {
    if (!item) return;
    const hasNumericMatch = /^[1-9]\d{0,11}$/.test(String(item.matchId || ''));
    const hasFixtureId = /^[1-9]\d{0,11}$/.test(String(item.fixtureId || ''));
    const t1 = clean(item.team1 || '', 60);
    const t2 = clean(item.team2 || '', 60);
    if (!hasNumericMatch && !hasFixtureId && !(t1 && t2)) return;
    const resolvedClub = item.clubId || defaultClubId;
    if (!/^[1-9]\d{0,11}$/.test(resolvedClub)) return;

    const idKey = hasNumericMatch
      ? String(item.matchId)
      : hasFixtureId
        ? `fixture-${item.fixtureId}`
        : `sched-${t1.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)}-${t2.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)}-${clean(item.date || '', 20).replace(/[^a-z0-9]/gi, '').slice(0, 12) || ++syntheticSeq}`;
    const prev = items.get(idKey);
    const finalT1 = t1 || prev?.team1 || 'Team A';
    const finalT2 = t2 || prev?.team2 || 'Team B';
    const resText = clean(item.result || prev?.result || '', 120);
    const status = item.status || (/\b(?:won by|match tied|it is a tie|abandoned|forfeited|no result)\b/i.test(resText) ? 'complete' : prev?.status || 'scheduled');
    items.set(idKey, {
      clubId: resolvedClub,
      matchId: idKey,
      fixtureId: hasFixtureId ? String(item.fixtureId) : (prev?.fixtureId || ''),
      fixtureOnly: !hasNumericMatch,
      league: item.league || prev?.league || defaultLeague,
      team1: finalT1,
      team2: finalT2,
      t1Code: shortCode(finalT1),
      t2Code: shortCode(finalT2),
      t1Score: clean(item.t1Score || prev?.t1Score || '', 32),
      t2Score: clean(item.t2Score || prev?.t2Score || '', 32),
      status,
      series: clean(item.series || prev?.series || defaultLeague, 100),
      ground: clean(item.ground || prev?.ground || '', 80),
      result: resText,
      date: clean(item.date || prev?.date || '', 60),
      fetchedAt: Date.now()
    });
  };

  // Extract rows from CricClubs HTML tables (<tr>...</tr>) or pasted schedule lines / URLs.
  const normalized = input.replace(/\\&/g, '&').replace(/&amp;/gi, '&');
  const chunks = /<tr\b/i.test(normalized)
    ? normalized.split(/(?=<tr\b)/i)
    : normalized.split(/\r?\n|(?=<a\b)/i);

  for (const rawLine of chunks) {
    const plain = clean(rawLine.replace(/<\/(?:td|th|div|span|p)>/gi, ' | '), 450);
    const idMatch = rawLine.match(/matchId=(\d{1,12})/i) || plain.match(/\bMatch\s*(?:ID|#)?\s*[:#-]?\s*(\d{2,10})\b/i);
    const fixtureMatch = rawLine.match(/fixtureId=(\d{1,12})/i) || rawLine.match(/data-fixture-id=["'](\d{1,12})["']/i);
    const clubMatch = rawLine.match(/clubId=(\d{1,12})/i);
    const leagueMatch = rawLine.match(/cricclubs\.com\/([A-Za-z0-9_-]{1,80})\//i);
    const resolvedClub = clubMatch?.[1] || defaultClubId;
    if (!/^[1-9]\d{0,11}$/.test(resolvedClub)) continue;
    const resolvedLeague = (() => {
      try { return validateLeague(leagueMatch?.[1]) || defaultLeague; } catch { return defaultLeague; }
    })();

    let team1 = '', team2 = '', date = '', ground = '', series = '', result = '';
    const vsMatch = plain.match(/([A-Za-z0-9][A-Za-z0-9 '&.-]{1,42}?)\s+(?:vs\.?|v)\s+([A-Za-z0-9][A-Za-z0-9 '&.-]{1,42}?)(?=\s*(?:\||·|,|@|\bon\b|\d{1,2}\/\d{1,2}|$))/i);
    if (vsMatch) {
      team1 = clean(vsMatch[1].replace(/^.*(?:Match\s*(?:ID|#)?\s*[:#-]?\s*\d+\s*[:|-]?|\|)\s*/i, ''), 50);
      team2 = clean(vsMatch[2], 50);
    }
    const dateMatch = plain.match(/\b((?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?(?:\s+\d{4})?)(?:\s*[·,|@-]?\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)?)\b/i);
    if (dateMatch) date = clean(dateMatch[1], 50);

    // Optional pipe-delimited ground / result hints when pasted from CricClubs tables
    const parts = plain.split('|').map(p => clean(p, 80)).filter(Boolean);
    for (const part of parts) {
      if (!result && /\b(?:won by|match tied|it is a tie|abandoned|forfeited|no result)\b/i.test(part)) result = part;
      else if (!ground && /\b(?:park|field|ground|complex|oval|stadium|academy|school|recreation|cc)\b/i.test(part) && (!team1 || !part.includes(team1)) && (!team2 || !part.includes(team2))) ground = part;
      else if (!series && /\b(?:division|super|plate|elite|premier|u11|u13|u15|season|league|cup|t20|f\d{2})\b/i.test(part) && (!team1 || !part.includes(team1))) series = part;
    }

    if (!idMatch && !fixtureMatch && !(team1 && team2 && (date || parts.length >= 2))) continue;

    upsert({
      clubId: resolvedClub,
      matchId: idMatch?.[1] || '',
      fixtureId: fixtureMatch?.[1] || '',
      league: resolvedLeague,
      team1, team2, date, ground, series, result
    });
  }

  // Fallback URL sweep in case multiple match URLs share one line without tags
  for (const m of normalized.matchAll(/matchId=(\d{1,12})(?:[^0-9]{1,30}clubId=(\d{1,12}))?/gi)) {
    const resolvedClub = m[2] || defaultClubId;
    if (/^[1-9]\d{0,11}$/.test(resolvedClub) && !items.has(m[1])) {
      upsert({ clubId: resolvedClub, matchId: m[1], league: defaultLeague });
    }
  }

  const parsed = sortScheduleMatches([...items.values()]);
  if (!parsed.length) {
    throw new Error('Could not find any CricClubs Match IDs, fixtures, or "Team A vs Team B" schedule rows in the imported text.');
  }
  return parsed;
}

export function filterScheduleMatches(matches = [], { filter = 'all', query = '' } = {}) {
  const list = Array.isArray(matches) ? matches : [];
  const f = ['live', 'scheduled', 'complete'].includes(filter) ? filter : 'all';
  const q = String(query || '').trim().toLowerCase();
  return list.filter(m => {
    if (f !== 'all' && (m?.status || 'scheduled') !== f) return false;
    if (!q) return true;
    const hay = [m.matchId, m.clubId, m.team1, m.team2, m.ground, m.series, m.date, m.result, m.league].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

/**
 * Lightweight live ticker: refreshes ONLY active live match items (at most 6) via
 * liveScoreOverlayData.do without running a full 30-match frontier rescan.
 */
export async function refreshLiveScheduleItems(items = [], { fetchFn = fetch, now = Date.now, limit = 6 } = {}) {
  const targets = (Array.isArray(items) ? items : [])
    .filter(m => m && m.status === 'live' && /^[1-9]\d{0,11}$/.test(String(m.clubId || '')) && /^[1-9]\d{0,11}$/.test(String(m.matchId || '')))
    .slice(0, Math.max(1, Math.min(8, Number(limit) || 6)));
  if (!targets.length) return [];
  const updated = [];
  await Promise.all(targets.map(async m => {
    try {
      const res = await fetchOverlayRaw(m.clubId, m.matchId, fetchFn, 5000);
      if (res.kind === 'data') {
        const next = normalizeOverlayItem(res.raw, { clubId: m.clubId, matchId: m.matchId, league: m.league }, now());
        if (next) updated.push(next);
      }
    } catch {}
  }));
  return updated;
}
