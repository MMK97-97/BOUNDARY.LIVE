// In-app Notifications Center store & helpers (100% client-side, zero tracking, zero external calls).

const MAX_ITEMS = 25;

export function formatRelativeTime(ts, now = Date.now()) {
  const diffSec = Math.max(0, Math.floor((Number(now) - Number(ts || 0)) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function buildLiveMatchAlerts(scheduleMatches = [], score = null) {
  const seen = new Set();
  const alerts = [];
  if (score?.status === 'live' && score.clubId && score.matchId) {
    const key = `${score.clubId}:${score.matchId}`;
    seen.add(key);
    alerts.push({
      id: `live:${key}`,
      clubId: String(score.clubId),
      matchId: String(score.matchId),
      title: `${score.batting || 'Team A'} vs ${score.bowling || 'Team B'}`,
      detail: `${score.runs ?? 0}/${score.wickets ?? 0} (${score.overs ?? '0'} ov)${score.series ? ` · ${score.series}` : ''}`,
      tone: 'live'
    });
  }
  for (const m of scheduleMatches || []) {
    if (!m || m.status !== 'live' || !m.clubId || !m.matchId) continue;
    const key = `${m.clubId}:${m.matchId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const scoreText = [m.t1Score, m.t2Score].filter(Boolean).join(' · ');
    alerts.push({
      id: `live:${key}`,
      clubId: String(m.clubId),
      matchId: String(m.matchId),
      title: `${m.team1 || 'Team A'} vs ${m.team2 || 'Team B'}`,
      detail: scoreText || m.summary || m.series || 'Live match in progress',
      tone: 'live',
      raw: m
    });
    if (alerts.length >= 4) break;
  }
  return alerts;
}

export function createNotificationStore({ nowFn = () => Date.now() } = {}) {
  const items = [];
  const seenLiveIds = new Set();
  let nextSeq = 1;

  function push({ title = '', message = '', tone = 'info', dedupeMs = 8000 } = {}) {
    const cleanMsg = String(message || '').trim();
    const cleanTitle = String(title || '').trim();
    if (!cleanMsg && !cleanTitle) return null;
    const now = nowFn();
    const normalizedTone = ['live', 'success', 'good', 'warning', 'error', 'info'].includes(tone)
      ? (tone === 'good' ? 'success' : tone)
      : 'info';
    const resolvedTitle = cleanTitle || (
      normalizedTone === 'error' ? 'Studio Alert'
        : normalizedTone === 'warning' ? 'Broadcast Notice'
          : normalizedTone === 'success' ? 'Studio Update'
            : normalizedTone === 'live' ? 'Live Match'
              : 'MK97 Update'
    );
    const top = items[0];
    if (top && top.message === cleanMsg && top.title === resolvedTitle && (now - top.createdAt) < dedupeMs) {
      top.createdAt = now;
      return top;
    }
    const entry = {
      id: `n-${nextSeq++}`,
      title: resolvedTitle,
      message: cleanMsg,
      tone: normalizedTone,
      createdAt: now,
      read: false
    };
    items.unshift(entry);
    if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
    return entry;
  }

  function syncLiveMatches(scheduleMatches = [], score = null) {
    const liveAlerts = buildLiveMatchAlerts(scheduleMatches, score);
    let added = 0;
    for (const a of liveAlerts) {
      if (seenLiveIds.has(a.id)) continue;
      seenLiveIds.add(a.id);
      push({
        title: `LIVE · ${a.title}`,
        message: a.detail,
        tone: 'live',
        dedupeMs: 60000
      });
      added++;
    }
    return { liveAlerts, added };
  }

  function markAllRead() {
    for (const item of items) item.read = true;
  }

  function clear() {
    items.length = 0;
  }

  function unreadCount() {
    let n = 0;
    for (const item of items) if (!item.read) n++;
    return n;
  }

  function list() {
    return items.map(item => ({ ...item }));
  }

  return { push, syncLiveMatches, markAllRead, clear, unreadCount, list };
}
