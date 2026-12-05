// In-memory live broadcast highlight & YouTube chapter logger.
// Keeps lightweight timestamp markers for the current session only (zero tracking, zero persistence).

const cleanText = (v, max = 90) => String(v ?? '')
  .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

export function formatChapterTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export class BroadcastMoments {
  constructor({ maxItems = 120 } = {}) {
    this.maxItems = Math.max(10, Math.min(500, Number(maxItems) || 120));
    this.startedAt = 0;
    this.items = [];
  }

  start(startedAt = Date.now(), label = 'Broadcast Start') {
    this.startedAt = startedAt;
    this.items = [{
      id: `m-0`,
      offsetSeconds: 0,
      kind: 'start',
      label: cleanText(label, 90) || 'Broadcast Start',
      scoreline: ''
    }];
  }

  clear() {
    this.startedAt = 0;
    this.items = [];
  }

  record({ kind = 'highlight', label = '', score = null, now = Date.now() } = {}) {
    if (!this.startedAt) return null;
    const offsetSeconds = Math.max(0, Math.floor((now - this.startedAt) / 1000));
    const scoreline = score && score.batting
      ? `${cleanText(score.batting, 20)} ${cleanText(score.runs, 6)}/${cleanText(score.wickets, 3)} (${cleanText(score.overs, 8)} ov)`
      : '';
    const title = cleanText(label, 80) || ({
      four: 'FOUR!',
      six: 'MAXIMUM SIX!',
      wicket: 'WICKET!',
      team: 'Team Milestone',
      player: 'Player Milestone',
      summary: 'Match Summary',
      banner: 'Live Announcement',
      highlight: 'Key Moment'
    }[kind] || 'Moment');

    // Deduplicate identical event within 4 seconds so auto + manual taps don't double-log
    const prev = this.items.at(-1);
    if (prev && prev.kind === kind && prev.label === title && Math.abs(offsetSeconds - prev.offsetSeconds) <= 4) {
      return prev;
    }
    const entry = {
      id: `m-${this.items.length}-${offsetSeconds}`,
      offsetSeconds,
      kind: cleanText(kind, 20) || 'highlight',
      label: title,
      scoreline
    };
    this.items.push(entry);
    if (this.items.length > this.maxItems) {
      // Preserve initial 00:00 Broadcast Start entry while trimming oldest middle entries
      this.items.splice(1, this.items.length - this.maxItems);
    }
    return entry;
  }

  list() {
    return this.items.map(item => ({ ...item, timestamp: formatChapterTime(item.offsetSeconds) }));
  }

  toYouTubeChapters({ title = '' } = {}) {
    if (!this.items.length) return '';
    const lines = [];
    if (title) lines.push(cleanText(title, 100), '');
    lines.push('Match Highlights & Chapters:');
    for (const item of this.items) {
      const ts = formatChapterTime(item.offsetSeconds);
      const detail = item.scoreline ? `${item.label} · ${item.scoreline}` : item.label;
      lines.push(`${ts} ${detail}`);
    }
    return lines.join('\n');
  }
}
