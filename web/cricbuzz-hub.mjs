// Cricbuzz-style Live Match Carousel, Interactive 4-Tab Match Center (Live, Scorecard, Commentary, Info),
// Full League Schedule/Live/Completed Feed & Bottom Navigation controller.
// 100% client-side, zero tracking, enforces match-day-only & non-completed streaming rules.

import { calculateEquation, parseOversToBalls } from './score-graphic.mjs';
import { matchStreamEligibility } from './score-data.mjs';
import { knownLeague } from './cricclubs-reference.mjs';
import { leagueFixturesUrl, filterScheduleMatches } from './cricclubs-schedule.mjs';
import { buildScoringBreakdown, computeTopPerformers, computeWinProbability, manhattanSvgUri, renderMatchShareCardPng, formatWhatsAppReport } from './match-visuals.mjs';
import { createFavoritesStore } from './favorites.mjs';
import { computeLeagueStandings, computeHeadToHead, computeTeamForm } from './league-analytics.mjs';
import { createMatchAnnouncer } from './match-voice.mjs';

const $ = id => document.getElementById(id);

const el = (tag, text = null, className = '') => {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
};

export function teamMonogram(name) {
  const words = String(name || 'CC').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name || 'CC').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CC';
}

export function teamCrestTone(name, slot = 0) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return slot % 6;
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
  return (Math.abs(hash) + Number(slot || 0)) % 6;
}

export function splitScoreDisplay(scoreStr) {
  const raw = String(scoreStr || '').trim();
  if (!raw) return { main: '', meta: '' };
  const m = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (m) {
    const ov = m[2].trim();
    return { main: m[1].trim(), meta: /ov/i.test(ov) ? ov : `${ov} ov` };
  }
  return { main: raw, meta: '' };
}

function hapticTap() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(10);
  } catch {}
}

export function formatStrikeRate(runs, balls) {
  if (!/^\d+$/.test(String(runs)) || !/^[1-9]\d*$/.test(String(balls))) return '—';
  return ((Number(runs) * 100) / Number(balls)).toFixed(1);
}

export function formatEconomy(runs, overs) {
  if (!/^\d+$/.test(String(runs))) return '—';
  const b = parseOversToBalls(overs);
  if (!(b > 0)) return '—';
  return ((Number(runs) * 6) / b).toFixed(2);
}

const CRICKET_ACRONYMS = new Set(['CC', 'XI', 'FWCWL', 'TPL', 'TCL', 'RPC', 'FPC', 'FPCC', 'ICAT', 'RBCC', 'DLS', 'USA', 'UK', 'SC', 'FC', 'CA', 'FL', 'TX', 'NY', 'NJ', 'II', 'III']);
const LOWER_WORDS = new Set(['won', 'the', 'toss', 'and', 'elected', 'chose', 'decided', 'opted', 'opt', 'to', 'bat', 'bowl', 'field', 'first', 'of', 'in', 'at', 'by', 'for', 'vs']);
export function formatTossText(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const allCaps = s.length > 6 && s === s.toUpperCase() && /[A-Z]{3}/.test(s);
  if (allCaps) {
    return s.split(/(\s+)/).map((tok, idx) => {
      if (!tok.trim()) return tok;
      const cleanWord = tok.replace(/[^A-Za-z0-9]/g, '');
      if (CRICKET_ACRONYMS.has(cleanWord)) return tok;
      const low = tok.toLowerCase();
      if (idx > 0 && LOWER_WORDS.has(low.replace(/[^a-z]/g, ''))) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    }).join('');
  }
  return s.replace(/\b(WON\s+THE\s+TOSS\s+AND\s+(?:ELECTED|CHOSE|DECIDED|OPTED|OPT)\s+TO\s+(?:BAT|BOWL|FIELD)(?:\s+FIRST)?)\b/g, m => m.toLowerCase());
}

export function ballTone(raw) {
  const b = String(raw ?? '').trim().toUpperCase();
  if (b === '4' || /^4[A-Z]+/.test(b) || /NB\+?4/.test(b)) return 'four';
  if (b === '6' || /^6[A-Z]+/.test(b) || /NB\+?6/.test(b)) return 'six';
  if (b === 'W' || /^W\+/.test(b) || b === 'OUT' || b === 'RO') return 'wicket';
  if (/WD|NB/.test(b)) return 'extra';
  return 'dot';
}

export function computeInningsProgress(score) {
  if (!score || score.status === 'scheduled') return null;
  const eq = calculateEquation(score);
  if (eq.isChasing && eq.target > 0) {
    const runs = Math.max(0, Number(score.runs) || 0);
    const pct = Math.min(100, Math.max(0, Math.round((runs / eq.target) * 100)));
    return {
      mode: 'chase',
      pct,
      leftLabel: `Chase ${runs}/${eq.target}`,
      rightLabel: eq.isComplete ? 'Final' : eq.runsNeeded != null ? `Need ${eq.runsNeeded} off ${eq.ballsLeft}b` : `${pct}%`
    };
  }
  const balls = parseOversToBalls(score.overs);
  const maxBalls = Math.max(6, (Number(eq.maxOvers) || 20) * 6);
  if (balls > 0) {
    const pct = Math.min(100, Math.max(0, Math.round((balls / maxBalls) * 100)));
    return {
      mode: 'overs',
      pct,
      leftLabel: `Overs ${score.overs}/${eq.maxOvers || 20}`,
      rightLabel: eq.isComplete ? 'Final' : `Proj ${eq.projected}`
    };
  }
  return null;
}

export function formatMatchSummaryText(score) {
  if (!score) return '';
  const eq = calculateEquation(score);
  const lines = [];
  const head = [score.series || `Club ${score.clubId}`, `Match #${score.matchId}`].filter(Boolean).join(' · ');
  lines.push(`🏏 ${head}`);
  if (score.status === 'scheduled') {
    lines.push(`${score.batting || 'Team A'} vs ${score.bowling || 'Team B'} (Scheduled)`);
    if (score.stats?.date || score.ground) lines.push([score.stats?.date, score.ground].filter(Boolean).join(' · '));
  } else {
    if (Array.isArray(score.teams) && score.teams.length) {
      for (const t of score.teams) {
        const hasScore = t.runs !== '' && t.runs != null && (Number(t.runs) > 0 || Number(t.wickets) > 0 || parseOversToBalls(t.overs) > 0);
        lines.push(`${t.name || t.code}: ${hasScore ? `${t.runs}/${t.wickets ?? 0} (${t.overs ?? '—'} ov)` : 'Yet to bat'}`);
      }
    } else {
      lines.push(`${score.batting}: ${score.runs}/${score.wickets} (${score.overs} ov) v ${score.bowling}`);
    }
    if (score.result) lines.push(`Result: ${score.result}`);
    else if (eq.isChasing && eq.runsNeeded != null) lines.push(`${score.batting} need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls (Target ${eq.target})`);
    else lines.push(`CRR ${eq.crr} · Projected ${eq.projected}`);
    const topBatters = (score.batters || []).filter(b => b?.name).map(b => `${b.name} ${b.runs}(${b.balls})`);
    if (topBatters.length) lines.push(`Bat: ${topBatters.join(' · ')}`);
    if (score.bowler?.name) lines.push(`Bowl: ${score.bowler.name} ${score.bowler.wickets ?? 0}/${score.bowler.runs ?? 0} (${score.bowler.overs ?? '—'})`);
  }
  if (score.ground && score.status !== 'scheduled') lines.push(`Venue: ${score.ground}`);
  return lines.join('\n');
}

function leagueShortName(clubId, fallback = '') {
  if (String(clubId) === '300') return 'FWCWL';
  if (String(clubId) === '1507') return 'TPL';
  if (String(clubId) === '157') return 'TCL';
  return knownLeague(clubId)?.label || fallback || `Club ${clubId}`;
}

export function buildCarouselCards({ score = null, scheduleMatches = [], filter = 'all', clubId = '', now = new Date() } = {}) {
  const seen = new Set();
  const cards = [];
  const activeFilter = ['live', 'scheduled', 'complete'].includes(filter) ? filter : 'all';
  const filterClub = clubId ? String(clubId) : '';

  const matchesFilter = status => activeFilter === 'all' || (status || 'scheduled') === activeFilter;

  if (score?.clubId && score?.matchId) {
    const sameClub = !filterClub || String(score.clubId) === filterClub;
    const scoreStatus = score.status || 'live';
    if (sameClub && matchesFilter(scoreStatus)) {
      const key = `${score.clubId}:${score.matchId}`;
      seen.add(key);
      const t1 = score.teams?.[0] || { name: score.batting || 'Team 1', code: teamMonogram(score.batting), runs: score.runs, wickets: score.wickets, overs: score.overs };
      const t2 = score.teams?.[1] || { name: score.bowling || 'Team 2', code: teamMonogram(score.bowling), runs: '', wickets: '', overs: '' };
      const eq = calculateEquation(score);
      const elig = matchStreamEligibility(score, { now });
      cards.push({
        clubId: String(score.clubId),
        matchId: String(score.matchId),
        status: scoreStatus,
        series: score.series || leagueShortName(score.clubId),
        ground: score.ground || '',
        date: score.stats?.date || '',
        result: score.result || '',
        team1: t1.name || score.batting || 'Team A',
        t1Code: t1.code || teamMonogram(t1.name || score.batting),
        t1Score: t1.runs !== '' && t1.runs != null && scoreStatus !== 'scheduled' ? `${t1.runs}/${t1.wickets ?? 0} (${t1.overs ?? '—'})` : '',
        team2: t2.name || score.bowling || 'Team B',
        t2Code: t2.code || teamMonogram(t2.name || score.bowling),
        t2Score: t2.runs !== '' && t2.runs != null && (Number(t2.runs) > 0 || Number(t2.wickets) > 0 || parseOversToBalls(t2.overs) > 0)
          ? `${t2.runs}/${t2.wickets ?? 0} (${t2.overs ?? '—'})`
          : '',
        summary: eq.isScheduled
          ? (score.stats?.date || 'Scheduled · Tap to open')
          : (score.result || (eq.isChasing && eq.runsNeeded != null ? `Need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls` : `CRR ${eq.crr} · Proj ${eq.projected}`)),
        streamAllowed: elig.allowed,
        streamReason: elig.reason,
        streamLabel: elig.label,
        streamMessage: elig.message,
        streamCtaLabel: elig.ctaLabel || '⚡ Stream Live',
        matchTime: elig.matchTime || '',
        timeState: elig.timeState || '',
        active: true,
        loaded: true
      });
    }
  }

  for (const m of scheduleMatches || []) {
    if (!m?.clubId || !m?.matchId) continue;
    const key = `${m.clubId}:${m.matchId}`;
    if (seen.has(key)) continue;
    const status = m.status || 'scheduled';
    if (!matchesFilter(status)) continue;
    seen.add(key);
    const elig = matchStreamEligibility(m, { now });
    cards.push({
      clubId: String(m.clubId),
      matchId: String(m.matchId),
      fixtureOnly: Boolean(m.fixtureOnly || !/^[1-9]\d{0,11}$/.test(String(m.matchId))),
      league: m.league || '',
      status,
      series: m.series || m.league || leagueShortName(m.clubId),
      ground: m.ground || '',
      date: m.date || '',
      result: m.result || '',
      team1: m.team1 || 'Team A',
      t1Code: m.t1Code || teamMonogram(m.team1),
      t1Score: m.t1Score || '',
      team2: m.team2 || 'Team B',
      t2Code: m.t2Code || teamMonogram(m.team2),
      t2Score: m.t2Score || '',
      summary: m.result || [m.date, m.ground].filter(Boolean).join(' · ') || (status === 'complete' ? 'Match complete · View scorecard' : 'Tap to load match'),
      streamAllowed: elig.allowed,
      streamReason: elig.reason,
      streamLabel: elig.label,
      streamMessage: elig.message,
      streamCtaLabel: elig.ctaLabel || '⚡ 1-Click Stream',
      matchTime: elig.matchTime || '',
      timeState: elig.timeState || '',
      active: Boolean(score && String(score.clubId) === String(m.clubId) && String(score.matchId) === String(m.matchId)),
      loaded: false,
      raw: m
    });
    if (cards.length >= 36) break;
  }
  return cards;
}

export function installCricbuzzHub({
  state,
  ui,
  openStudio,
  oneClickStream,
  loadMatch,
  refreshScore,
  selectLeague,
  refreshSchedule,
  scrapeSchedule,
  scrapeFullMatch,
  importMatchData,
  exportMatchJson,
  openPasteSchedule,
  notice
}) {
  let activeTab = 'live';
  let activePage = 'home';
  let homeTab = 'live';
  let matchReturnPage = 'home';
  let statusFilter = 'all';
  let matchesQuery = '';
  let inlineImportOpen = false;
  let scrapingFullMatch = false;
  let lastClubRendered = '';
  let lastLoadedKey = '';
  let lastCarouselSig = '';
  let lastFeedSig = '';
  let lastCenterSig = '';
  let openingCard = null;
  let onlyFollowing = false;
  let standingsOpen = false;
  let lastStandingsSig = '';
  let favRevision = 0;
  let sharingCard = false;
  const favorites = createFavoritesStore();
  const announcer = createMatchAnnouncer();

  function refreshVoicePill() {
    const btn = $('cbMatchVoiceBtn');
    if (!btn) return;
    const mode = announcer.getMode();
    btn.textContent = mode === 'voice' ? '🔊 Voice' : mode === 'chimes' ? '🔔 Chimes' : '🔇 Alerts';
    btn.classList.toggle('is-active', mode !== 'off');
    btn.title = mode === 'voice'
      ? 'Live voice callouts + chimes active (tap to mute)'
      : mode === 'chimes'
        ? 'Stadium boundary/wicket chimes active (tap for Voice)'
        : 'Enable live boundary & wicket audio alerts';
  }

  function closeShareSheet() {
    if ($('cbShareSheetOverlay')) $('cbShareSheetOverlay').hidden = true;
  }

  function openShareSheet(scoreObj) {
    const s = scoreObj || state.score;
    if (!s) { notice('Load a match first to share.', 'info'); return; }
    if ($('cbShareSheetTitle')) $('cbShareSheetTitle').textContent = `${s.batting || 'Team A'} vs ${s.bowling || 'Team B'} · #${s.matchId}`;
    if ($('cbShareSheetOverlay')) $('cbShareSheetOverlay').hidden = false;
  }

  function renderLeagueStandings() {
    const pulse = $('cbLeaguePulse');
    const pulseMeta = $('cbLeaguePulseMeta');
    const toggleBtn = $('cbStandingsToggle');
    const panel = $('cbStandingsPanel');
    if (!pulse || !panel) return;
    const activeClub = String(state.scheduleClubId || $('clubInput')?.value || '300');
    const label = leagueShortName(activeClub, state.scheduleLeague);
    const data = computeLeagueStandings(state.scheduleMatches, { clubId: activeClub });
    const sig = JSON.stringify([activeClub, standingsOpen, data.totalCompleted, data.leader?.team, data.leader?.won, data.highestTotal?.display, data.table.length]);
    if (sig === lastStandingsSig) return;
    lastStandingsSig = sig;

    const hasTable = data.table.length >= 2;
    pulse.hidden = !hasTable;
    if (!hasTable) {
      panel.hidden = true;
      return;
    }
    if (pulseMeta) {
      const bits = [];
      if (data.leader) bits.push(`Top Form: ${data.leader.team} (${data.leader.won}W-${data.leader.lost}L)`);
      if (data.highestTotal) bits.push(`High: ${data.highestTotal.code} ${data.highestTotal.display}`);
      pulseMeta.textContent = bits.join(' · ') || `${label} · ${data.totalCompleted} recent results`;
    }
    if (toggleBtn) {
      toggleBtn.textContent = standingsOpen ? '✕ Hide Table' : '🏆 Form Table';
      toggleBtn.setAttribute('aria-expanded', String(standingsOpen));
      toggleBtn.classList.toggle('active', standingsOpen);
    }
    panel.hidden = !standingsOpen;
    if (!standingsOpen) return;

    const frag = document.createDocumentFragment();
    const head = el('div', null, 'cb-standings-head');
    head.append(
      el('strong', `${label} Recent Form Table`),
      el('small', `Based on ${data.totalCompleted} recent results · Tap any team to view matches`)
    );
    frag.append(head);

    const wrap = el('div', null, 'cb-table-wrap');
    const tbl = el('table', null, 'cb-table cb-standings-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const [lbl, cls] of [['#', 'num'], ['Team', ''], ['P', 'num'], ['W', 'num'], ['L', 'num'], ['Win%', 'num'], ['Form', 'num']]) {
      hr.append(el('th', lbl, cls));
    }
    thead.append(hr);
    const tbody = el('tbody');
    data.table.slice(0, 12).forEach((row, idx) => {
      const tr = el('tr', null, idx === 0 ? 'cb-row-active cb-standings-row' : 'cb-standings-row');
      tr.append(el('td', String(idx + 1), 'num'));
      const teamTd = el('td');
      const teamBtn = el('button', `${favorites.hasTeam(row.team) ? '★ ' : ''}${row.team}`, 'cb-standings-team-btn');
      teamBtn.type = 'button';
      teamBtn.addEventListener('click', () => {
        hapticTap();
        matchesQuery = row.team;
        if ($('cbMatchesSearch')) $('cbMatchesSearch').value = row.team;
        if ($('cbMatchesSearchClear')) $('cbMatchesSearchClear').hidden = false;
        setStatusFilter('all');
        setPage('matches');
      });
      teamTd.append(teamBtn);
      tr.append(teamTd);
      tr.append(
        el('td', String(row.played), 'num'),
        el('td', String(row.won), 'num'),
        el('td', String(row.lost), 'num'),
        el('td', `${row.winPct}%`, 'num')
      );
      const formTd = el('td', null, 'num');
      const formWrap = el('span', null, 'cb-form-dots');
      for (const f of row.form) formWrap.append(el('i', f, `cb-fdot f-${f.toLowerCase()}`));
      formTd.append(formWrap);
      tr.append(formTd);
      tbody.append(tr);
    });
    tbl.append(thead, tbody);
    wrap.append(tbl);
    frag.append(wrap);
    panel.replaceChildren(frag);
  }

  function refreshFollowingChip() {
    const btn = $('cbFollowingFilterBtn');
    if (!btn) return;
    const count = favorites.count();
    btn.classList.toggle('active', onlyFollowing);
    btn.setAttribute('aria-pressed', String(onlyFollowing));
    btn.textContent = count > 0 ? `★ My Teams (${count})` : '★ My Teams';
  }

  async function shareBroadcastCard(scoreObj, format = 'square') {
    const s = scoreObj || state.score;
    if (!s || sharingCard) return;
    sharingCard = true;
    closeShareSheet();
    const btn = $('cbMatchShareCardBtn');
    const prevTxt = btn?.textContent || '✦ Share';
    if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
    try {
      const leaguePath = knownLeague(s.clubId)?.league || 'FWCWL';
      const blob = await renderMatchShareCardPng(s, { league: leaguePath, formatToss: formatTossText, format });
      const suffix = format === 'story' ? '-Story' : '';
      const filename = `MK97-Match-${s.clubId}-${s.matchId}${suffix}.png`;
      const dimLabel = format === 'story' ? '1080×1920 Story' : '1080×1080';
      const file = typeof File !== 'undefined' ? new File([blob], filename, { type: 'image/png' }) : null;
      if (file && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${s.batting} vs ${s.bowling} · MK97`,
          text: formatWhatsAppReport(s, { league: leaguePath, formatToss: formatTossText })
        });
        notice(`${dimLabel} broadcast card shared!`, 'success');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        notice(`Saved ${dimLabel} broadcast card (${filename}) — ready for WhatsApp or Instagram!`, 'success');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') notice(err?.message || 'Could not generate broadcast match card.', 'error');
    } finally {
      sharingCard = false;
      if (btn) { btn.disabled = false; btn.textContent = prevTxt; }
    }
  }

  function closeQuickSearch() {
    if ($('cbQuickSearchOverlay')) $('cbQuickSearchOverlay').hidden = true;
  }

  function renderQuickSearch(rawQuery = '') {
    const list = $('cbQuickSearchResults');
    const hint = $('cbQuickSearchHint');
    if (!list) return;
    const q = String(rawQuery || '').trim();
    const activeClub = String(state.scheduleClubId || $('clubInput')?.value || '300');
    const clubLabel = leagueShortName(activeClub, state.scheduleLeague);
    const allCards = buildCarouselCards({ score: state.score, scheduleMatches: state.scheduleMatches, filter: 'all', clubId: activeClub });
    const matched = q ? filterScheduleMatches(allCards, { filter: 'all', query: q }).slice(0, 12) : allCards.slice(0, 8);
    const frag = document.createDocumentFragment();

    // Direct Match ID jump if query is numeric
    const idMatch = q.match(/^#?([1-9]\d{1,8})$/);
    if (idMatch) {
      const jumpId = idMatch[1];
      const jumpBtn = el('button', null, 'cb-qsearch-item is-jump');
      jumpBtn.type = 'button';
      jumpBtn.append(
        el('strong', `⚡ Jump to Match #${jumpId}`),
        el('small', `Load directly from CricClubs (${clubLabel} · Club ${activeClub})`)
      );
      jumpBtn.addEventListener('click', async () => {
        closeQuickSearch();
        try {
          await loadMatch(jumpId, activeClub, { allowScheduled: true });
          setTab(state.score?.status === 'complete' ? 'scorecard' : 'live');
          setPage('match');
        } catch (err) {
          notice(err?.message || `Could not load Match #${jumpId}.`, 'error');
        }
      });
      frag.append(jumpBtn);
    }

    if (hint) {
      hint.textContent = q
        ? `${matched.length} match${matched.length === 1 ? '' : 'es'} in ${clubLabel}${idMatch ? ' · or jump directly by Match ID' : ''}`
        : `Recent ${clubLabel} matches · Type a team, ground, or Match ID`;
    }

    for (const card of matched) {
      const btn = el('button', null, 'cb-qsearch-item');
      btn.type = 'button';
      const top = el('div', null, 'cb-qsearch-item-top');
      top.append(
        el('strong', `${favorites.isCardFollowed(card) ? '★ ' : ''}${card.team1} vs ${card.team2}`),
        el('span', card.status === 'live' ? '● LIVE' : card.status === 'complete' ? 'FINAL' : 'SCHEDULED', `cb-pill ${card.status}`)
      );
      const subBits = [
        card.t1Score ? `${card.t1Code} ${card.t1Score}` : '',
        card.t2Score ? `${card.t2Code} ${card.t2Score}` : '',
        card.summary || card.ground || `#${card.matchId}`
      ].filter(Boolean);
      btn.append(top, el('small', subBits.join(' · ')));
      btn.addEventListener('click', () => {
        closeQuickSearch();
        openCardMatch(card, card.status === 'complete' ? 'scorecard' : 'live');
      });
      frag.append(btn);
    }

    if (!frag.childNodes.length) {
      const empty = el('div', null, 'cb-qsearch-empty');
      empty.append(el('p', `No matches matching "${q}" in ${clubLabel}. Type any numeric Match ID to load it directly.`));
      frag.append(empty);
    }
    list.replaceChildren(frag);
  }

  function openQuickSearch() {
    const ov = $('cbQuickSearchOverlay');
    if (!ov) return;
    ov.hidden = false;
    const input = $('cbQuickSearchInput');
    if (input) {
      input.value = '';
      renderQuickSearch('');
      setTimeout(() => input.focus(), 20);
    }
  }

  function setPage(nextPage, { scrollTop = true } = {}) {
    if (!['home', 'matches', 'studio', 'match'].includes(nextPage)) return;
    activePage = nextPage;
    const homeEl = $('home');
    if (homeEl) homeEl.dataset.cbPage = activePage;
    const navKey = activePage === 'match' ? matchReturnPage : activePage;
    const nav = $('cbBottomNav');
    if (nav) {
      for (const b of nav.querySelectorAll('button[data-cb-nav]')) {
        const isCurrent = b.dataset.cbNav === navKey;
        b.classList.toggle('active', isCurrent);
        b.setAttribute('aria-current', isCurrent ? 'page' : 'false');
      }
    }
    if ($('cbSectionKicker')) {
      $('cbSectionKicker').textContent = activePage === 'matches' ? 'ALL MATCHES' : 'LEAGUES';
    }
    if ($('cbSeeAllMatches')) {
      $('cbSeeAllMatches').hidden = activePage !== 'home';
    }
    if ($('cbBackToMatchesBar')) {
      $('cbBackToMatchesBar').hidden = activePage !== 'match';
    }
    if ($('cbBackToMatches')) {
      $('cbBackToMatches').textContent = matchReturnPage === 'matches' ? '← Back to All Matches' : '← Back to Home';
    }
    if (scrollTop) {
      homeEl?.scrollTo?.({ top: 0, behavior: 'auto' });
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
    }
  }

  function setHomeTab(next) {
    if (!['live', 'scheduled', 'complete'].includes(next)) return;
    homeTab = next;
    const bar = $('cbHomeTabs');
    if (bar) {
      for (const btn of bar.querySelectorAll('button[data-cb-home-tab]')) {
        const active = btn.dataset.cbHomeTab === homeTab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      }
    }
    lastCarouselSig = '';
    renderCarousel();
  }

  function setTab(nextTab) {
    if (!['live', 'scorecard', 'commentary', 'info'].includes(nextTab)) return;
    activeTab = nextTab;
    const tabBar = $('cbTabs');
    if (tabBar) {
      for (const btn of tabBar.querySelectorAll('[data-cb-tab]')) {
        const selected = btn.dataset.cbTab === activeTab;
        btn.setAttribute('aria-selected', String(selected));
        btn.classList.toggle('active', selected);
      }
    }
    lastCenterSig = '';
    renderMatchCenter();
  }

  function setStatusFilter(next) {
    if (!['all', 'live', 'scheduled', 'complete'].includes(next)) return;
    statusFilter = next;
    lastCarouselSig = '';
    lastFeedSig = '';
    renderStatusPills();
    renderCarousel();
    renderLeagueFeed();
  }

  $('cbTabs')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-tab]');
    if (btn) setTab(btn.dataset.cbTab);
  });

  $('cbStatusPills')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-status]');
    if (btn) setStatusFilter(btn.dataset.cbStatus);
  });

  $('cbMatchesSearch')?.addEventListener('input', e => {
    matchesQuery = String(e.target.value || '').trim();
    if ($('cbMatchesSearchClear')) $('cbMatchesSearchClear').hidden = !matchesQuery;
    lastFeedSig = '';
    renderLeagueFeed();
  });

  $('cbMatchesSearchClear')?.addEventListener('click', () => {
    matchesQuery = '';
    if ($('cbMatchesSearch')) $('cbMatchesSearch').value = '';
    if ($('cbMatchesSearchClear')) $('cbMatchesSearchClear').hidden = true;
    lastFeedSig = '';
    renderLeagueFeed();
    $('cbMatchesSearch')?.focus();
  });

  $('cbHomeTabs')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-home-tab]');
    if (btn) { hapticTap(); setHomeTab(btn.dataset.cbHomeTab); }
  });

  $('cbAddScheduleBtn')?.addEventListener('click', () => {
    openPasteSchedule?.();
  });

  $('cbSeeAllMatches')?.addEventListener('click', () => {
    setPage('matches');
  });

  $('cbBackToMatches')?.addEventListener('click', () => {
    setPage(matchReturnPage);
  });

  $('cbMatchRefreshBtn')?.addEventListener('click', async () => {
    const btn = $('cbMatchRefreshBtn');
    if (!btn || btn.disabled) return;
    hapticTap();
    btn.disabled = true;
    btn.textContent = '↻ Syncing…';
    try {
      await refreshScore?.();
      lastCenterSig = '';
      renderMatchCenter();
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Sync';
    }
  });

  const flashButtonLabel = (btn, doneText = '✓ Done', ms = 1600) => {
    if (!btn) return;
    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    btn.textContent = doneText;
    btn.classList.add('is-confirmed');
    clearTimeout(btn._confirmTimer);
    btn._confirmTimer = setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove('is-confirmed');
    }, ms);
  };

  $('cbMatchVoiceBtn')?.addEventListener('click', () => {
    hapticTap();
    announcer.cycleMode();
    refreshVoicePill();
  });

  $('cbMatchShareCardBtn')?.addEventListener('click', () => {
    hapticTap();
    openShareSheet(state.score);
  });
  $('cbShareSheetClose')?.addEventListener('click', closeShareSheet);
  $('cbShareSheetOverlay')?.addEventListener('click', e => {
    if (e.target === $('cbShareSheetOverlay')) closeShareSheet();
  });
  $('cbShareSquareBtn')?.addEventListener('click', () => shareBroadcastCard(state.score, 'square'));
  $('cbShareStoryBtn')?.addEventListener('click', () => shareBroadcastCard(state.score, 'story'));
  $('cbShareWhatsAppBtn')?.addEventListener('click', async () => {
    const s = state.score;
    if (!s) return;
    const leaguePath = knownLeague(s.clubId)?.league || 'FWCWL';
    try {
      await navigator.clipboard.writeText(formatWhatsAppReport(s, { league: leaguePath, formatToss: formatTossText }));
      const titleEl = $('cbShareWhatsAppBtn')?.querySelector?.('strong');
      if (titleEl) flashButtonLabel(titleEl, '✓ Report Copied', 1300);
      setTimeout(() => closeShareSheet(), 650);
    } catch {
      closeShareSheet();
      notice('Clipboard unavailable in this browser.', 'error');
    }
  });
  $('cbStandingsToggle')?.addEventListener('click', () => {
    hapticTap();
    standingsOpen = !standingsOpen;
    lastStandingsSig = '';
    renderLeagueStandings();
  });

  $('cbFollowingFilterBtn')?.addEventListener('click', () => {
    hapticTap();
    if (!onlyFollowing && favorites.count() === 0) {
      notice('Tap the ★ star next to any team inside a match to follow your teams.', 'info');
      return;
    }
    onlyFollowing = !onlyFollowing;
    refreshFollowingChip();
    lastFeedSig = '';
    renderLeagueFeed();
  });

  $('cbQuickSearchBtn')?.addEventListener('click', () => { hapticTap(); openQuickSearch(); });
  $('cbQuickSearchClose')?.addEventListener('click', closeQuickSearch);
  $('cbQuickSearchOverlay')?.addEventListener('click', e => {
    if (e.target === $('cbQuickSearchOverlay')) closeQuickSearch();
  });
  $('cbQuickSearchInput')?.addEventListener('input', e => renderQuickSearch(e.target.value));
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        if ($('home') && !$('home').hidden) {
          e.preventDefault();
          openQuickSearch();
        }
      } else if (e.key === '/' && $('home') && !$('home').hidden && $('cbQuickSearchOverlay')?.hidden) {
        const tag = String(document.activeElement?.tagName || '').toLowerCase();
        if (!['input', 'textarea', 'select'].includes(tag)) {
          e.preventDefault();
          openQuickSearch();
        }
      } else if (e.key === 'Escape' && $('cbShareSheetOverlay') && !$('cbShareSheetOverlay').hidden) {
        closeShareSheet();
      } else if (e.key === 'Escape' && $('cbQuickSearchOverlay') && !$('cbQuickSearchOverlay').hidden) {
        closeQuickSearch();
        $('cbQuickSearchBtn')?.focus();
      }
    });
  }

  // Smooth horizontal touch swipe between Match Center tabs (Live ↔ Scorecard ↔ Commentary ↔ Info)
  let swipeStartX = 0, swipeStartY = 0, swipeEligible = false;
  const TAB_ORDER = ['live', 'scorecard', 'commentary', 'info'];
  $('cbCenterBody')?.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { swipeEligible = false; return; }
    if (e.target.closest('.cb-table-wrap, .cb-over-strip, input, textarea, select')) { swipeEligible = false; return; }
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
    swipeEligible = true;
  }, { passive: true });
  $('cbCenterBody')?.addEventListener('touchend', e => {
    if (!swipeEligible || !e.changedTouches.length) return;
    swipeEligible = false;
    const dx = e.changedTouches[0].clientX - swipeStartX;
    const dy = e.changedTouches[0].clientY - swipeStartY;
    if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.45) return;
    const idx = TAB_ORDER.indexOf(activeTab);
    if (idx < 0) return;
    const nextIdx = dx < 0 ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < TAB_ORDER.length) {
      hapticTap();
      setTab(TAB_ORDER[nextIdx]);
    }
  }, { passive: true });

  $('cbLeaguePills')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-club]');
    if (!btn) return;
    hapticTap();
    const clubId = btn.dataset.cbClub;
    if (clubId === 'refresh') {
      refreshSchedule?.({ force: true });
      return;
    }
    if (clubId === 'custom') {
      ui?.panel('match');
      return;
    }
    statusFilter = 'all';
    selectLeague?.(clubId);
  });

  $('cbTryDemoBtn')?.addEventListener('click', async () => {
    try {
      await loadMatch('986', '300');
      setTab('scorecard');
    } catch (err) {
      notice(err?.message || 'Could not load example match.', 'error');
    }
  });

  $('cbBottomNav')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-nav]');
    if (!btn) return;
    hapticTap();
    const target = btn.dataset.cbNav;
    if (target === 'home') {
      setPage('home');
      setTab(state.score?.status === 'complete' ? 'scorecard' : 'live');
    } else if (target === 'matches') {
      setPage('matches');
    } else if (target === 'golive') {
      openStudio?.();
    } else if (target === 'studio') {
      setPage('studio');
    } else if (target === 'more') {
      ui?.panel('streamSettings');
    }
  });

  async function openCardMatch(card, preferredTab = '', { fromMatches = false } = {}) {
    if (card.fixtureOnly) {
      if (!card.streamAllowed) {
        notice(card.streamMessage || 'Scheduled fixture — match ID activates on match day.', 'info');
      } else {
        notice(`Match day fixture (${card.team1} vs ${card.team2}). Enter the live CricClubs Match ID to load & stream.`, 'info');
        ui?.panel('match');
      }
      return false;
    }
    if (state.live || state.starting || state.stopping) {
      notice('Stop the active stream before switching matches.', 'error');
      return false;
    }
    const targetTab = preferredTab || (card.status === 'complete' ? 'scorecard' : 'live');
    matchReturnPage = fromMatches || activePage === 'matches' ? 'matches' : 'home';
    if (!card.active) {
      openingCard = card;
      activeTab = targetTab;
      setPage('match');
      setTab(targetTab);
      try {
        await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {});
      } catch (err) {
        openingCard = null;
        setPage(matchReturnPage, { scrollTop: false });
        notice(err?.message || 'Could not load match.', 'error');
        return false;
      } finally {
        openingCard = null;
        lastCenterSig = '';
      }
    } else {
      setPage('match');
    }
    setTab(targetTab);
    return true;
  }

  async function streamCardMatch(card) {
    hapticTap();
    if (typeof oneClickStream === 'function') {
      await oneClickStream(card);
      return;
    }
    const elig = matchStreamEligibility(card.raw || card);
    if (!elig.allowed) {
      notice(elig.message, 'error');
      return;
    }
    if (card.fixtureOnly) {
      notice(`Match day fixture ready (${card.team1} vs ${card.team2}). Enter its CricClubs Match ID to start streaming.`, 'info');
      ui?.panel('match');
      return;
    }
    if (!card.active && !state.live && !state.starting) {
      try {
        await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {});
      } catch (err) {
        notice(err?.message || 'Could not load match.', 'error');
        return;
      }
    }
    const loadedElig = state.score ? matchStreamEligibility(state.score) : elig;
    if (!loadedElig.allowed) {
      notice(loadedElig.message, 'error');
      setTab(state.score?.status === 'complete' ? 'scorecard' : 'info');
      return;
    }
    openStudio?.();
  }

  function renderLeaguePills() {
    const bar = $('cbLeaguePills');
    if (!bar) return;
    const activeClub = state.scheduleClubId || $('clubInput')?.value || '300';
    for (const btn of bar.querySelectorAll('button[data-cb-club]')) {
      const c = btn.dataset.cbClub;
      if (/^\d+$/.test(c)) {
        const isCurrent = c === String(activeClub);
        btn.classList.toggle('active', isCurrent);
        btn.setAttribute('aria-pressed', String(isCurrent));
      }
    }
  }

  function leagueCounts() {
    const activeClub = String(state.scheduleClubId || $('clubInput')?.value || '300');
    const allCards = buildCarouselCards({ score: state.score, scheduleMatches: state.scheduleMatches, filter: 'all', clubId: activeClub });
    const live = allCards.filter(c => c.status === 'live').length;
    const scheduled = allCards.filter(c => c.status === 'scheduled').length;
    const complete = allCards.filter(c => c.status === 'complete').length;
    return { activeClub, total: allCards.length, live, scheduled, complete, allCards };
  }

  function renderStatusPills() {
    const { activeClub, total, live, scheduled, complete } = leagueCounts();
    const label = leagueShortName(activeClub, state.scheduleLeague);
    const bar = $('cbStatusPills');
    if (bar) {
      const labels = {
        all: `All (${total})`,
        live: `● Live (${live})`,
        scheduled: `Scheduled (${scheduled})`,
        complete: `Completed (${complete})`
      };
      for (const btn of bar.querySelectorAll('button[data-cb-status]')) {
        const key = btn.dataset.cbStatus;
        btn.textContent = labels[key] || btn.textContent;
        const active = key === statusFilter;
        btn.classList.toggle('active', active);
        btn.classList.toggle('has-live', key === 'live' && live > 0);
        btn.classList.toggle('has-scheduled', key === 'scheduled' && scheduled > 0);
        btn.setAttribute('aria-pressed', String(active));
      }
    }
    const homeBar = $('cbHomeTabs');
    if (homeBar) {
      const homeLabels = {
        live: `● Live (${live})`,
        scheduled: `Schedule (${scheduled})`,
        complete: `Results (${complete})`
      };
      for (const btn of homeBar.querySelectorAll('button[data-cb-home-tab]')) {
        const key = btn.dataset.cbHomeTab;
        btn.textContent = homeLabels[key] || btn.textContent;
        const active = key === homeTab;
        btn.classList.toggle('active', active);
        btn.classList.toggle('has-live', key === 'live' && live > 0);
        btn.setAttribute('aria-selected', String(active));
      }
    }
    if ($('cbLeagueStatusText')) {
      $('cbLeagueStatusText').textContent = state.scheduleLoading
        ? `Loading ${label} live, scheduled & completed matches…`
        : total
          ? `${label} · ${live} Live · ${scheduled} Scheduled · ${complete} Completed`
          : (state.scheduleNote || `No matches discovered for ${label} yet. Tap + Paste schedule or + ID.`);
    }
    if ($('cbLeagueFeedHeading')) {
      $('cbLeagueFeedHeading').textContent = `ALL ${label.toUpperCase()} MATCHES`;
    }
    if ($('cbLeagueFeedCount')) {
      $('cbLeagueFeedCount').textContent = `${total} match${total === 1 ? '' : 'es'}`;
    }
  }

  function renderCardFooter(card) {
    const foot = el('div', null, 'cb-card-foot');
    if (card.status === 'complete') {
      const bCard = el('button', 'Scorecard', 'cb-link-btn cb-link-primary'); bCard.type = 'button';
      const bInfo = el('button', 'Info', 'cb-link-btn'); bInfo.type = 'button';
      bCard.addEventListener('click', () => openCardMatch(card, 'scorecard'));
      bInfo.addEventListener('click', () => openCardMatch(card, 'info'));
      foot.append(bCard, bInfo, el('span', 'Scorecard only', 'cb-meta-tag'));
      return foot;
    }

    const bLive = el('button', card.status === 'scheduled' ? 'Info' : 'Live', 'cb-link-btn'); bLive.type = 'button';
    const bCard = el('button', 'Scorecard', 'cb-link-btn'); bCard.type = 'button';
    bLive.addEventListener('click', () => openCardMatch(card, card.status === 'scheduled' ? 'info' : 'live'));
    bCard.addEventListener('click', () => openCardMatch(card, 'scorecard'));
    if (!card.fixtureOnly) foot.append(bLive, bCard);
    else foot.append(el('span', card.date || 'Upcoming fixture', 'cb-fixture-date'));

    if (card.streamAllowed) {
      const btnText = card.fixtureOnly ? 'Match ID →' : (card.streamCtaLabel || (card.status === 'live' ? '⚡ Stream Live' : '⚡ 1-Click Stream'));
      const btnClass = card.fixtureOnly ? 'cb-stream-btn' : card.status === 'live' ? 'cb-stream-btn is-live-oneclick' : 'cb-stream-btn is-armed-oneclick';
      const bStream = el('button', btnText, btnClass); bStream.type = 'button';
      bStream.title = card.status === 'live'
        ? '1-Click Live Broadcast — auto-syncs score, platform & camera behind the scenes'
        : '1-Click Auto-Stream — prepares broadcast & goes live automatically when match starts';
      bStream.addEventListener('click', () => streamCardMatch(card));
      foot.append(bStream);
    } else {
      foot.append(el('span', `🔒 ${card.streamLabel || 'Match day only'}`, 'cb-lock-pill'));
    }
    return foot;
  }

  function renderCarousel() {
    const track = $('cbCarouselTrack');
    if (!track) return;
    const { activeClub, live, scheduled, complete } = leagueCounts();
    const clubLabel = leagueShortName(activeClub, state.scheduleLeague);
    const allFiltered = buildCarouselCards({
      score: state.score,
      scheduleMatches: state.scheduleMatches,
      filter: homeTab,
      clubId: activeClub
    });
    const maxVisible = homeTab === 'complete' ? 12 : 24;
    const cards = allFiltered.slice(0, maxVisible);
    const sig = JSON.stringify([
      activeClub,
      homeTab,
      live, scheduled, complete,
      state.scheduleLoading,
      state.scoreLoading,
      state.scheduleScrape?.state || '',
      state.scheduleScrape?.message || '',
      favRevision,
      cards.map(c => `${c.clubId}:${c.matchId}:${c.status}:${c.t1Score}:${c.t2Score}:${c.summary}:${c.active}:${c.streamAllowed}:${c.fixtureOnly}`)
    ]);
    if (sig === lastCarouselSig) return;
    lastCarouselSig = sig;
    if (lastClubRendered && lastClubRendered !== activeClub) {
      track.scrollLeft = 0;
    }
    lastClubRendered = activeClub;

    const leaguePath = state.scheduleLeague || knownLeague(activeClub)?.league || 'FWCWL';
    const fixturesHref = (() => { try { return leagueFixturesUrl(activeClub, leaguePath); } catch { return ''; } })();

    const makeScheduleScrapeTools = () => {
      const box = el('div', null, 'cb-scrape-bar');
      const actions = el('div', null, 'cb-scrape-actions');
      const scrapeBtn = el('button', state.scheduleLoading ? `Scraping ${clubLabel}…` : `↻ Scrape ${clubLabel} Schedule`, 'primary cb-mini-btn cb-scrape-primary');
      scrapeBtn.type = 'button';
      scrapeBtn.disabled = Boolean(state.scheduleLoading);
      scrapeBtn.addEventListener('click', () => scrapeSchedule?.());
      const pasteBtn = el('button', '+ Import HTML', 'secondary cb-mini-btn');
      pasteBtn.type = 'button';
      pasteBtn.addEventListener('click', () => openPasteSchedule?.());
      actions.append(scrapeBtn, pasteBtn);
      if (fixturesHref) {
        const ext = el('a', 'CricClubs ↗', 'button-link secondary cb-mini-btn');
        ext.href = fixturesHref;
        ext.title = `${clubLabel} schedule on CricClubs`;
        ext.target = '_blank';
        ext.rel = 'noopener noreferrer';
        actions.append(ext);
      }
      box.append(actions);
      if (state.scheduleScrape?.state === 'blocked') {
        box.append(el('p', `CricClubs blocked automated schedule HTML scraping (${state.scheduleScrape.code || 'HTTP 403'}). Open ${clubLabel} on CricClubs in your browser, save or copy the schedule, then tap "+ Import HTML".`, 'cb-scrape-note'));
      } else if (state.scheduleScrape?.state === 'ok') {
        box.append(el('p', `✓ Scraped ${state.scheduleScrape.count} fixtures from ${clubLabel} on CricClubs.`, 'cb-scrape-note good'));
      } else if (state.scheduleScrape?.state === 'error' && state.scheduleScrape?.message) {
        box.append(el('p', state.scheduleScrape.message, 'cb-scrape-note'));
      }
      return box;
    };

    const buildSkeletonCards = (count = 3) => {
      const wrap = document.createDocumentFragment();
      for (let i = 0; i < count; i++) {
        const sk = el('div', null, 'cb-card cb-skeleton-card');
        sk.setAttribute('aria-hidden', 'true');
        sk.append(
          el('div', null, 'cb-skel-line cb-skel-top'),
          el('div', null, 'cb-skel-line cb-skel-row'),
          el('div', null, 'cb-skel-line cb-skel-row short'),
          el('div', null, 'cb-skel-line cb-skel-foot')
        );
        wrap.append(sk);
      }
      return wrap;
    };

    const buildCardArticle = (card, { featured = false } = {}) => {
      const followed = favorites.isCardFollowed(card);
      const article = el('article', null, 'cb-card' + (featured ? ' cb-hero-card' : '') + (card.active ? ' active' : '') + (followed ? ' is-followed' : '') + ` status-${card.status}`);
      const top = el('div', null, 'cb-card-top');
      const prefix = (followed ? '★ ' : '') + (featured ? (card.status === 'live' ? 'LIVE SPOTLIGHT · ' : card.status === 'scheduled' ? 'NEXT FIXTURE · ' : 'FEATURED RESULT · ') : '');
      const series = el('span', prefix + (card.fixtureOnly ? `${card.series}${card.ground ? ` · ${card.ground}` : ''}` : `${card.series} · #${card.matchId}`), 'cb-card-series');
      const badge = el(
        'span',
        card.status === 'live' ? '● LIVE' : card.status === 'complete' ? 'FINAL' : 'SCHEDULED',
        `cb-pill ${card.status}`
      );
      top.append(series, badge);

      const body = el('button', null, 'cb-card-body' + (featured ? ' cb-hero-body' : ''));
      body.type = 'button';
      body.setAttribute('aria-label', `Load ${card.team1} vs ${card.team2}`);
      const tone1 = teamCrestTone(card.team1, 0);
      let tone2 = teamCrestTone(card.team2, 1);
      if (tone2 === tone1) tone2 = (tone1 + 2) % 6;
      const summaryLow = String(card.summary || '').toLowerCase();
      const t1Low = String(card.team1 || '').toLowerCase();
      const t2Low = String(card.team2 || '').toLowerCase();
      const t1Won = card.status === 'complete' && summaryLow.includes('won') && (summaryLow.startsWith(t1Low) || summaryLow.startsWith(String(card.t1Code || '').toLowerCase()));
      const t2Won = card.status === 'complete' && !t1Won && summaryLow.includes('won') && (summaryLow.startsWith(t2Low) || summaryLow.startsWith(String(card.t2Code || '').toLowerCase()));

      if (featured) {
        const faceoff = el('div', null, 'cb-hero-faceoff');
        const makeHeroSide = (code, name, scoreStr, cls, toneIdx, isWinner, isLoser) => {
          const side = el('div', null, 'cb-hero-side' + (isWinner ? ' is-winner' : isLoser ? ' is-muted' : ''));
          side.append(
            el('i', code.slice(0, 3), `cb-flag cb-flag-lg ${cls} cb-flag-${toneIdx}`),
            el('b', name, 'cb-hero-team-name')
          );
          const parts = splitScoreDisplay(scoreStr);
          const scoreBox = el('div', null, 'cb-hero-score-box');
          if (parts.main) {
            scoreBox.append(el('strong', parts.main, 'cb-hero-score-main'));
            if (parts.meta) scoreBox.append(el('span', parts.meta, 'cb-hero-score-ov'));
          } else {
            scoreBox.append(el('strong', card.status === 'scheduled' ? 'TBA' : 'Yet to bat', 'cb-hero-score-main is-placeholder'));
          }
          if (isWinner) scoreBox.append(el('span', '★ WINNER', 'cb-hero-winner-tag'));
          side.append(scoreBox);
          return side;
        };
        const center = el('div', null, 'cb-hero-center');
        center.append(el('span', 'VS', 'cb-hero-vs'));
        if (card.ground) center.append(el('small', card.ground, 'cb-hero-venue'));
        faceoff.append(
          makeHeroSide(card.t1Code, card.team1, card.t1Score, 't1', tone1, t1Won, t2Won),
          center,
          makeHeroSide(card.t2Code, card.team2, card.t2Score, 't2', tone2, t2Won, t1Won)
        );
        const ribbon = el('p', (card.status === 'complete' && card.summary ? `★ ${card.summary}` : card.summary), 'cb-card-summary cb-hero-ribbon' + (card.status === 'complete' ? ' is-result' : card.status === 'live' ? ' is-live' : ''));
        body.append(faceoff, ribbon);
      } else {
        const makeTeamRow = (code, name, scoreStr, cls = '', toneIdx = 0, isWinner = false, isLoser = false) => {
          const r = el('div', null, 'cb-team-row' + (isWinner ? ' is-winner' : isLoser ? ' is-muted' : ''));
          const left = el('span', null, 'cb-team-left');
          left.append(el('i', code.slice(0, 3), `cb-flag ${cls} cb-flag-${toneIdx}`), el('b', name));
          const parts = splitScoreDisplay(scoreStr);
          const scoreWrap = el('span', null, 'cb-team-score-wrap');
          if (parts.main) {
            scoreWrap.append(el('strong', parts.main, 'cb-team-score'));
            if (parts.meta) scoreWrap.append(el('small', parts.meta, 'cb-team-overs'));
          } else {
            scoreWrap.append(el('strong', card.status === 'scheduled' ? '—' : 'Yet to bat', 'cb-team-score is-placeholder'));
          }
          r.append(left, scoreWrap);
          return r;
        };
        body.append(
          makeTeamRow(card.t1Code, card.team1, card.t1Score, 't1', tone1, t1Won, t2Won),
          makeTeamRow(card.t2Code, card.team2, card.t2Score, 't2', tone2, t2Won, t1Won),
          el('p', card.summary, 'cb-card-summary' + (card.status === 'complete' ? ' is-result' : card.status === 'live' ? ' is-live' : ''))
        );
      }
      body.addEventListener('click', () => openCardMatch(card));

      article.append(top, body, renderCardFooter(card));
      return article;
    };

    if (!cards.length) {
      const frag = document.createDocumentFragment();
      if (state.scheduleLoading) {
        frag.append(buildSkeletonCards(3));
      } else if (homeTab === 'live') {
        const recentResults = buildCarouselCards({
          score: state.score,
          scheduleMatches: state.scheduleMatches,
          filter: 'complete',
          clubId: activeClub
        }).slice(0, 5);
        const quiet = el('div', null, 'cb-live-quiet-banner');
        const copy = el('div', null, 'cb-quiet-copy');
        const copyText = el('div', null, 'cb-quiet-text');
        copyText.append(
          el('strong', `No live ${clubLabel} matches right now`),
          el('small', `${complete} recent result${complete === 1 ? '' : 's'} · ${scheduled} scheduled`)
        );
        copy.append(el('span', null, 'cb-quiet-dot'), copyText);
        const actions = el('div', null, 'cb-quiet-actions');
        const schChip = el('button', `Schedule (${scheduled})`, 'cb-quiet-chip'); schChip.type = 'button';
        schChip.addEventListener('click', () => setHomeTab('scheduled'));
        const resChip = el('button', `Results (${complete})`, 'cb-quiet-chip primary-chip'); resChip.type = 'button';
        resChip.addEventListener('click', () => setHomeTab('complete'));
        actions.append(schChip, resChip);
        quiet.append(copy, actions);
        frag.append(quiet);

        if (recentResults.length) {
          const heading = el('div', null, 'cb-section-head cb-recent-head');
          heading.append(el('span', `LATEST ${clubLabel.toUpperCase()} RESULTS`, 'cb-section-kicker'));
          const viewAll = el('button', `See all ${complete} ›`, 'cb-see-all-btn');
          viewAll.type = 'button';
          viewAll.addEventListener('click', () => setHomeTab('complete'));
          heading.append(viewAll);
          frag.append(heading);
          recentResults.forEach((rc, idx) => frag.append(buildCardArticle(rc, { featured: idx === 0 })));
        }
      } else if (homeTab === 'scheduled') {
        const empty = el('div', null, 'cb-carousel-empty');
        empty.append(
          el('strong', `${clubLabel} Upcoming Schedule`),
          el('p', `Scrape ${clubLabel} fixtures via your connected cloud studio, or open ${clubLabel} on CricClubs and import/paste the schedule (streams unlock on match day).`)
        );
        empty.append(makeScheduleScrapeTools());
        frag.append(empty);
      } else {
        const empty = el('div', null, 'cb-carousel-empty');
        empty.append(
          el('strong', `No completed results in ${clubLabel} yet`),
          el('p', 'Tap refresh or enter a Match ID.')
        );
        const row = el('div', null, 'cb-empty-actions');
        const refBtn = el('button', 'Refresh ↻', 'primary cb-mini-btn'); refBtn.type = 'button';
        refBtn.addEventListener('click', () => refreshSchedule?.({ force: true }));
        const enterBtn = el('button', '+ ID', 'secondary cb-mini-btn'); enterBtn.type = 'button';
        enterBtn.addEventListener('click', () => ui?.panel('match'));
        row.append(refBtn, enterBtn);
        empty.append(row);
        frag.append(empty);
      }
      track.replaceChildren(frag);
      return;
    }

    const frag = document.createDocumentFragment();
    if (homeTab === 'scheduled') {
      frag.append(makeScheduleScrapeTools());
    }
    cards.forEach((card, idx) => {
      frag.append(buildCardArticle(card, { featured: idx === 0 }));
    });
    if (homeTab !== 'scheduled' && allFiltered.length > cards.length) {
      const moreBtn = el('button', `View all ${allFiltered.length} ${homeTab === 'complete' ? 'results' : 'matches'} in Matches ›`, 'secondary full cb-mini-btn cb-view-all-btn');
      moreBtn.type = 'button';
      moreBtn.addEventListener('click', () => {
        setStatusFilter(homeTab);
        setPage('matches');
      });
      frag.append(moreBtn);
    }
    track.replaceChildren(frag);
  }

  function renderLeagueFeed() {
    const root = $('cbLeagueFeedList');
    if (!root) return;
    const activeClub = String(state.scheduleClubId || $('clubInput')?.value || '300');
    const clubLabel = leagueShortName(activeClub, state.scheduleLeague);
    const allCards = buildCarouselCards({
      score: state.score,
      scheduleMatches: state.scheduleMatches,
      filter: statusFilter,
      clubId: activeClub
    });
    const queriedCards = matchesQuery
      ? filterScheduleMatches(allCards, { filter: 'all', query: matchesQuery })
      : allCards;
    const cards = onlyFollowing ? queriedCards.filter(c => favorites.isCardFollowed(c)) : queriedCards;
    const sig = JSON.stringify([
      activeClub,
      statusFilter,
      matchesQuery,
      onlyFollowing,
      favRevision,
      state.scheduleLoading,
      cards.map(c => `${c.clubId}:${c.matchId}:${c.status}:${c.t1Score}:${c.t2Score}:${c.summary}:${c.active}:${c.streamAllowed}`)
    ]);
    if (sig === lastFeedSig) return;
    lastFeedSig = sig;
    if ($('cbLeagueFeedCount')) {
      $('cbLeagueFeedCount').textContent = matchesQuery
        ? `${cards.length} of ${allCards.length} match${allCards.length === 1 ? '' : 'es'}`
        : `${cards.length} match${cards.length === 1 ? '' : 'es'}`;
    }

    if (state.scheduleLoading && !cards.length) {
      const skelFrag = document.createDocumentFragment();
      for (let i = 0; i < 3; i++) {
        const sk = el('div', null, 'cb-card cb-skeleton-card');
        sk.setAttribute('aria-hidden', 'true');
        sk.append(
          el('div', null, 'cb-skel-line cb-skel-top'),
          el('div', null, 'cb-skel-line cb-skel-row'),
          el('div', null, 'cb-skel-line cb-skel-row short')
        );
        skelFrag.append(sk);
      }
      root.replaceChildren(skelFrag);
      return;
    }
    if (!cards.length) {
      const box = el('div', null, 'cb-feed-empty');
      box.append(el('p', statusFilter === 'scheduled'
        ? `No upcoming scheduled matches listed for ${clubLabel} yet. Paste your league schedule to view all upcoming games here.`
        : `No matches found under this filter for ${clubLabel}.`));
      const btn = el('button', statusFilter === 'scheduled' ? '+ Paste League Schedule' : 'Show All Matches', 'secondary cb-mini-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => statusFilter === 'scheduled' ? openPasteSchedule?.() : setStatusFilter('all'));
      box.append(btn);
      root.replaceChildren(box);
      return;
    }

    const groups = [
      { key: 'live', title: 'Live Now', items: cards.filter(c => c.status === 'live') },
      { key: 'scheduled', title: 'Scheduled Fixtures', items: cards.filter(c => c.status === 'scheduled') },
      { key: 'complete', title: 'Completed Results', items: cards.filter(c => c.status === 'complete') }
    ].filter(g => g.items.length > 0);

    const frag = document.createDocumentFragment();
    for (const group of groups) {
      const wrap = el('div', null, `cb-feed-group group-${group.key}`);
      const groupHead = el('div', null, 'cb-feed-group-title');
      const groupLabel = el('span', null, 'cb-group-label');
      groupLabel.append(el('i', null, 'cb-group-dot'), el('span', group.title));
      groupHead.append(groupLabel, el('span', `${group.items.length}`, 'cb-group-count'));
      wrap.append(groupHead);

      const grid = el('div', null, 'cb-feed-grid');
      for (const card of group.items) {
        const followed = favorites.isCardFollowed(card);
        const row = el('article', null, `cb-feed-row status-${card.status}` + (card.active ? ' active' : '') + (followed ? ' is-followed' : ''));
        const main = el('button', null, 'cb-feed-main');
        main.type = 'button';
        const top = el('div', null, 'cb-feed-top');
        const seriesMeta = el('span', (followed ? '★ ' : '') + (card.fixtureOnly ? `${card.series}${card.ground ? ` · ${card.ground}` : ''}` : `#${card.matchId} · ${card.series}`), 'cb-feed-series');
        const topRight = el('div', null, 'cb-feed-badges');
        if (card.status === 'scheduled' && card.matchTime) {
          topRight.append(el('span', `◷ ${card.matchTime}`, 'cb-match-time-pill'));
        }
        topRight.append(el('span', card.status === 'live' ? '● LIVE' : card.status === 'complete' ? 'FINAL' : 'SCHEDULED', `cb-pill ${card.status}`));
        top.append(seriesMeta, topRight);

        const tone1 = teamCrestTone(card.team1, 0);
        let tone2 = teamCrestTone(card.team2, 1);
        if (tone2 === tone1) tone2 = (tone1 + 2) % 6;
        const summaryLow = String(card.summary || '').toLowerCase();
        const t1Low = String(card.team1 || '').toLowerCase();
        const t2Low = String(card.team2 || '').toLowerCase();
        const t1Won = card.status === 'complete' && summaryLow.includes('won') && (summaryLow.startsWith(t1Low) || summaryLow.startsWith(String(card.t1Code || '').toLowerCase()));
        const t2Won = card.status === 'complete' && !t1Won && summaryLow.includes('won') && (summaryLow.startsWith(t2Low) || summaryLow.startsWith(String(card.t2Code || '').toLowerCase()));

        const makeFeedTeam = (code, name, scoreStr, toneIdx, isWinner, isLoser) => {
          const line = el('div', null, 'cb-feed-team' + (isWinner ? ' is-winner' : isLoser ? ' is-muted' : ''));
          const left = el('span', null, 'cb-team-left');
          left.append(el('i', String(code || 'CC').slice(0, 3), `cb-flag cb-flag-sm cb-flag-${toneIdx}`), el('b', name));
          const parts = splitScoreDisplay(scoreStr);
          const right = el('span', null, 'cb-team-score-wrap');
          if (parts.main) {
            right.append(el('strong', parts.main, 'cb-team-score'));
            if (parts.meta) right.append(el('small', parts.meta, 'cb-team-overs'));
          } else {
            right.append(el('strong', card.status === 'scheduled' ? 'TBA' : 'Yet to bat', 'cb-team-score is-placeholder'));
          }
          line.append(left, right);
          return line;
        };
        const line1 = makeFeedTeam(card.t1Code, card.team1, card.t1Score, tone1, t1Won, t2Won);
        const line2 = makeFeedTeam(card.t2Code, card.team2, card.t2Score, tone2, t2Won, t1Won);
        const subText = card.status === 'complete' && card.summary && !card.summary.startsWith('★') ? `★ ${card.summary}` : card.summary;
        const sub = el('p', subText, 'cb-feed-summary' + (card.status === 'complete' ? ' is-result' : card.status === 'live' ? ' is-live' : ''));
        main.append(top, line1, line2, sub);
        main.addEventListener('click', () => openCardMatch(card, '', { fromMatches: true }));

        const actions = el('div', null, 'cb-feed-actions');
        const leftActions = el('div', null, 'cb-feed-links');
        if (!card.fixtureOnly && card.status !== 'complete') {
          const liveBtn = el('button', card.status === 'scheduled' ? 'Info' : 'Live', 'cb-link-btn'); liveBtn.type = 'button';
          liveBtn.addEventListener('click', () => openCardMatch(card, card.status === 'scheduled' ? 'info' : 'live', { fromMatches: true }));
          leftActions.append(liveBtn);
        }
        const scBtn = el('button', 'Scorecard', 'cb-link-btn cb-link-primary'); scBtn.type = 'button';
        scBtn.addEventListener('click', () => openCardMatch(card, 'scorecard', { fromMatches: true }));
        leftActions.append(scBtn);
        if (card.status === 'complete') {
          const infoBtn = el('button', 'Info', 'cb-link-btn'); infoBtn.type = 'button';
          infoBtn.addEventListener('click', () => openCardMatch(card, 'info', { fromMatches: true }));
          leftActions.append(infoBtn);
        }
        actions.append(leftActions);

        if (card.status === 'complete') {
          actions.append(el('span', 'Scorecard only', 'cb-meta-tag'));
        } else if (card.streamAllowed) {
          const btnText = card.fixtureOnly ? 'Match ID →' : (card.streamCtaLabel || (card.status === 'live' ? '⚡ Stream Live' : '⚡ 1-Click Stream'));
          const btnClass = card.fixtureOnly ? 'cb-stream-btn' : card.status === 'live' ? 'cb-stream-btn is-live-oneclick' : 'cb-stream-btn is-armed-oneclick';
          const stBtn = el('button', btnText, btnClass); stBtn.type = 'button';
          stBtn.addEventListener('click', () => streamCardMatch(card));
          actions.append(stBtn);
        } else {
          actions.append(el('span', `🔒 ${card.streamLabel || 'Match day only'}`, 'cb-lock-pill'));
        }
        row.append(main, actions);
        grid.append(row);
      }
      wrap.append(grid);
      frag.append(wrap);
    }
    root.replaceChildren(frag);
  }

  function makeTable(headers, rows) {
    const wrap = el('div', null, 'cb-table-wrap');
    const tbl = el('table', null, 'cb-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const [label, align] of headers) {
      const th = el('th', label, align === 'num' ? 'num' : '');
      hr.append(th);
    }
    thead.append(hr);
    const tbody = el('tbody');
    for (const row of rows) {
      const tr = el('tr', null, row.highlight ? 'cb-row-active' : '');
      row.cells.forEach((val, idx) => {
        const td = el('td', null, headers[idx][1] === 'num' ? 'num' : '');
        if (idx === 0 && (row.sub || row.badge)) {
          const headLine = el('span', null, 'cb-cell-head');
          headLine.append(el('strong', val));
          if (row.badge) headLine.append(el('span', row.badge, 'cb-milestone-badge'));
          td.append(headLine);
          if (row.sub) td.append(el('small', row.sub, 'cb-cell-sub'));
        } else {
          td.textContent = val === '' || val == null ? '—' : String(val);
        }
        tr.append(td);
      });
      tbody.append(tr);
    }
    tbl.append(thead, tbody);
    wrap.append(tbl);
    return wrap;
  }

  function renderMatchCenter() {
    const emptyBox = $('cbCenterEmpty');
    const bodyBox = $('cbCenterBody');
    const tabsBox = $('cbTabs');
    if (!bodyBox) return;
    const s = state.score;
    const showOpening = Boolean(openingCard && (!s || String(s.matchId) !== String(openingCard.matchId) || String(s.clubId) !== String(openingCard.clubId)));
    if (showOpening) {
      if (emptyBox) emptyBox.hidden = true;
      if (tabsBox) tabsBox.hidden = false;
      bodyBox.hidden = false;
      const previewSig = `opening:${openingCard.clubId}:${openingCard.matchId}:${activeTab}`;
      if (previewSig !== lastCenterSig) {
        lastCenterSig = previewSig;
        const pFrag = document.createDocumentFragment();
        const hero = el('div', null, 'cb-match-hero cb-opening-hero');
        const hTop = el('div', null, 'cb-match-hero-top');
        hTop.append(
          el('span', `${openingCard.series || 'CricClubs'} · #${openingCard.matchId}`, 'cb-match-hero-meta'),
          el('span', openingCard.status === 'live' ? '● LIVE' : openingCard.status === 'complete' ? 'FINAL' : 'SCHEDULED', `cb-pill ${openingCard.status || 'live'}`)
        );
        const grid = el('div', null, 'cb-match-hero-scores');
        for (const [ti, name, code, scoreStr] of [[0, openingCard.team1, openingCard.t1Code, openingCard.t1Score], [1, openingCard.team2, openingCard.t2Code, openingCard.t2Score]]) {
          const row = el('div', null, 'cb-match-hero-team');
          const left = el('span', null, 'cb-team-left');
          left.append(el('i', String(code || teamMonogram(name)).slice(0, 3), `cb-flag cb-flag-sm cb-flag-${teamCrestTone(name, ti)}`), el('strong', name || 'Team'));
          const right = el('span', null, 'cb-match-hero-val');
          const parts = splitScoreDisplay(scoreStr);
          right.append(el('b', parts.main || (openingCard.status === 'scheduled' ? 'TBA' : '—')));
          if (parts.meta) right.append(el('small', `(${parts.meta})`));
          row.append(left, right);
          grid.append(row);
        }
        hero.append(hTop, grid);
        if (openingCard.summary) hero.append(el('p', openingCard.summary, 'cb-match-hero-result'));
        const sk = el('div', null, 'cb-card cb-skeleton-card');
        sk.setAttribute('aria-hidden', 'true');
        sk.append(el('div', null, 'cb-skel-line cb-skel-top'), el('div', null, 'cb-skel-line cb-skel-row'), el('div', null, 'cb-skel-line cb-skel-row short'));
        pFrag.append(hero, sk);
        bodyBox.replaceChildren(pFrag);
      }
      return;
    }
    if (emptyBox) emptyBox.hidden = Boolean(s);
    if (tabsBox) tabsBox.hidden = !s;
    bodyBox.hidden = !s;
    if (!s) {
      lastCenterSig = '';
      lastLoadedKey = '';
      return;
    }

    const matchKey = `${s.clubId}:${s.matchId}`;
    if (matchKey !== lastLoadedKey) {
      lastLoadedKey = matchKey;
      if (s.status === 'complete' && activeTab === 'live') {
        activeTab = 'scorecard';
        if (tabsBox) {
          for (const btn of tabsBox.querySelectorAll('[data-cb-tab]')) {
            const selected = btn.dataset.cbTab === activeTab;
            btn.setAttribute('aria-selected', String(selected));
            btn.classList.toggle('active', selected);
          }
        }
      }
    }

    const elig = matchStreamEligibility(s);
    const sig = JSON.stringify([
      activeTab,
      inlineImportOpen,
      scrapingFullMatch,
      s.clubId, s.matchId, s.status, s.stale, s.runs, s.wickets, s.overs, s.result,
      s.batters, s.bowler, s.balls, s.cards?.batting?.length, s.cards?.bowling?.length,
      (s.inningsCards || []).map(c => `${c.id}:${c.batting?.length || 0}:${c.bowlers?.length || 0}:${c.partnerships?.length || 0}:${c.overSummary?.length || 0}:${c.complete}:${Boolean(c.serverAccumulated)}:${Boolean(c.bowlingReconciled)}`),
      s.commentary?.length, s.ballByBall?.length, s.squads?.length, s.serverAccumulator?.pollsRecorded,
      favRevision,
      s.scorecard?.state, elig.allowed, elig.reason
    ]);
    if (sig === lastCenterSig) return;
    lastCenterSig = sig;

    const eq = calculateEquation(s);
    const frag = document.createDocumentFragment();

    if (activeTab === 'live') {
      const head = el('div', null, 'cb-live-head');
      const arenaBar = el('div', null, 'cb-arena-strip');
      const bTone = teamCrestTone(s.batting, 0);
      let oTone = teamCrestTone(s.bowling, 1);
      if (oTone === bTone) oTone = (bTone + 2) % 6;
      const arenaLeft = el('div', null, 'cb-arena-matchup');
      arenaLeft.append(
        el('i', teamMonogram(s.batting).slice(0, 3), `cb-flag cb-flag-sm cb-flag-${bTone}`),
        el('span', `${s.batting || 'Team A'} vs ${s.bowling || 'Team B'}`, 'cb-arena-teams'),
        el('i', teamMonogram(s.bowling).slice(0, 3), `cb-flag cb-flag-sm cb-flag-${oTone}`)
      );
      const arenaPill = el(
        'span',
        s.status === 'live' ? '● LIVE' : s.status === 'complete' ? 'FINAL' : 'SCHEDULED',
        `cb-pill ${s.status || 'live'}`
      );
      arenaBar.append(arenaLeft, arenaPill);
      head.append(arenaBar);
      const scoreRow = el('div', null, 'cb-live-score-row');
      scoreRow.append(el('div', null, 'cb-live-main'));
      scoreRow.firstChild.append(
        el('span', s.batting || 'BATTING', 'cb-live-team'),
        el('strong', eq.isScheduled ? 'VS ' + (s.bowling || 'TBA') : `${s.runs}/${s.wickets}`, 'cb-live-runs'),
        el('span', eq.isScheduled ? 'Scheduled' : `(${s.overs} ov)`, 'cb-live-overs')
      );
      const rates = el('div', null, 'cb-live-rates');
      if (!eq.isScheduled) {
        rates.append(el('span', `CRR ${eq.crr}`));
        if (!eq.isComplete && eq.isChasing && eq.rrr) rates.append(el('span', `REQ ${eq.rrr}`, 'req'));
        else if (!eq.isComplete && !eq.isChasing) rates.append(el('span', `PROJ ${eq.projected}`));
      }
      scoreRow.append(rates);
      head.append(scoreRow);

      const statusText = eq.isScheduled
        ? ([s.stats?.date, s.ground].filter(Boolean).join(' · ') || 'Scheduled match — auto-updates live when scoring starts')
        : (s.result || (eq.isChasing && eq.runsNeeded != null ? `${s.batting} need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls (Target ${eq.target})` : `v ${s.bowling} · 1st Innings`));
      head.append(el('p', statusText, 'cb-live-status'));

      const prog = computeInningsProgress(s);
      if (prog) {
        const meter = el('div', null, 'cb-progress-box');
        const labels = el('div', null, 'cb-progress-labels');
        labels.append(el('span', prog.leftLabel), el('strong', prog.rightLabel));
        const bar = el('div', null, 'cb-progress-track');
        const fill = el('span', null, `cb-progress-fill ${prog.mode}`);
        fill.style.width = `${prog.pct}%`;
        bar.append(fill);
        meter.append(labels, bar);
        head.append(meter);
      }
      frag.append(head);

      const winProb = computeWinProbability(s);
      if (winProb) {
        const wp = el('div', null, 'cb-winprob-card');
        const wpHead = el('div', null, 'cb-winprob-head');
        wpHead.append(el('span', 'LIVE WIN PROBABILITY', 'cb-sub-kicker'), el('small', winProb.label, 'cb-winprob-label'));
        const wpTeams = el('div', null, 'cb-winprob-teams');
        wpTeams.append(
          el('span', `${winProb.chasingTeam} ${winProb.chasingPct}%`, 'is-chasing'),
          el('span', `${winProb.defendingTeam} ${winProb.defendingPct}%`, 'is-defending')
        );
        const wpTrack = el('div', null, 'cb-winprob-track');
        const wpFill = el('span', null, 'cb-winprob-fill');
        wpFill.style.width = `${winProb.chasingPct}%`;
        wpTrack.append(wpFill);
        wp.append(wpHead, wpTeams, wpTrack);
        frag.append(wp);
      }

      if (Array.isArray(s.balls) && s.balls.length) {
        const rail = el('div', null, 'cb-recent-rail');
        rail.append(el('span', s.status === 'complete' ? 'Last Over' : 'Recent', 'cb-recent-label'));
        const list = el('div', null, 'cb-recent-balls');
        for (const raw of s.balls.slice(-12)) {
          const txt = String(raw) === '.' ? '0' : String(raw);
          list.append(el('span', txt, `cb-ball ${ballTone(raw)}`));
        }
        rail.append(list);
        frag.append(rail);
      }

      const batters = (s.batters || []).filter(b => b?.name);
      if (batters.length) {
        frag.append(makeTable(
          [['Batter', 'text'], ['R', 'num'], ['B', 'num'], ['4s', 'num'], ['6s', 'num'], ['SR', 'num']],
          batters.map((p, idx) => ({
            highlight: idx === 0,
            cells: [
              idx === 0 ? `${p.name} *` : p.name,
              p.runs ?? '—',
              p.balls ?? '—',
              p.fours ?? '—',
              p.sixes ?? '—',
              p.strikeRate || formatStrikeRate(p.runs, p.balls)
            ]
          }))
        ));
      }

      if (s.bowler?.name) {
        const b = s.bowler;
        frag.append(makeTable(
          [['Bowler', 'text'], ['O', 'num'], ['M', 'num'], ['R', 'num'], ['W', 'num'], ['ECO', 'num']],
          [{
            highlight: true,
            cells: [
              `${b.name} *`,
              b.overs ?? '—',
              b.maidens ?? '0',
              b.runs ?? '—',
              b.wickets ?? '—',
              b.economy || formatEconomy(b.runs, b.overs)
            ]
          }]
        ));
      }

      const metaItems = [];
      if (s.stats?.partnership?.runs != null) metaItems.push([s.status === 'complete' ? 'Final Stand' : 'Partnership', `${s.stats.partnership.runs} (${s.stats.partnership.balls ?? '—'})`]);
      if (s.lastOut?.name && Number(s.wickets) > 0) metaItems.push(['Last Wkt', `${s.lastOut.name} ${s.lastOut.runs ?? ''}${s.lastOut.balls != null ? `(${s.lastOut.balls})` : ''}`]);
      if (s.stats?.toss) metaItems.push(['Toss', formatTossText(s.stats.toss)]);
      if (metaItems.length) {
        const strip = el('div', null, 'cb-key-stats');
        for (const [k, v] of metaItems) {
          const item = el('div');
          item.append(el('span', k), el('strong', v));
          strip.append(item);
        }
        frag.append(strip);
      }

      const copySummaryNow = async btn => {
        const text = formatMatchSummaryText(s);
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          flashButtonLabel(btn, '✓ Copied');
        } catch {
          notice('Clipboard unavailable in this browser.', 'error');
        }
      };
      const cta = el('div', null, 'cb-live-actions');
      if (elig.allowed) {
        const goLabel = s.status === 'live' || s.status === 'break'
          ? '⚡ Stream Live (1-Click)'
          : (elig.matchTime ? `⚡ Auto-Stream · ${elig.matchTime}` : '⚡ 1-Click Auto-Stream');
        const goBtn = el('button', goLabel, 'primary');
        goBtn.type = 'button';
        goBtn.addEventListener('click', () => streamCardMatch({ clubId: s.clubId, matchId: s.matchId, batting: s.batting, bowling: s.bowling, team1: s.batting, team2: s.bowling, status: s.status, date: s.stats?.date || '', active: true, raw: s }));
        const copyBtn = el('button', 'Copy Score', 'secondary');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', () => copySummaryNow(copyBtn));
        const gfxBtn = el('button', 'Graphics', 'secondary');
        gfxBtn.type = 'button';
        gfxBtn.addEventListener('click', () => ui?.panel('graphics'));
        cta.append(goBtn, copyBtn, gfxBtn);
      } else {
        const note = el('span', s.status === 'complete' ? 'Completed match · Scorecard only' : `🔒 ${elig.message}`, 'cb-lock-banner');
        const copyBtn = el('button', 'Copy Score', 'secondary');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', () => copySummaryNow(copyBtn));
        const scBtn = el('button', 'Scorecard', 'secondary');
        scBtn.type = 'button';
        scBtn.addEventListener('click', () => setTab('scorecard'));
        cta.append(note, copyBtn, scBtn);
      }
      frag.append(cta);
    } else if (activeTab === 'scorecard') {
      const leaguePath = knownLeague(s.clubId)?.league || 'FWCWL';
      const ccScoreUrl = `https://cricclubs.com/${encodeURIComponent(leaguePath)}/viewScorecard.do?matchId=${encodeURIComponent(s.matchId)}&clubId=${encodeURIComponent(s.clubId)}`;

      // Automatic Match Hero Banner — immediately displays full match context, both scores, MoM, toss, venue, format & YouTube link on 1 click
      const hero = el('div', null, 'cb-match-hero');
      const heroTop = el('div', null, 'cb-match-hero-top');
      const metaBits = [s.series || leaguePath, s.totalOvers ? `${s.totalOvers} Overs` : s.stats?.matchType, s.ground].filter(Boolean);
      heroTop.append(
        el('span', metaBits.join(' · ') || `Match #${s.matchId}`, 'cb-match-hero-meta'),
        el('span', s.status === 'live' ? '● LIVE' : s.status === 'complete' ? 'FINAL' : 'SCHEDULED', `cb-pill ${s.status || 'live'}`)
      );
      hero.append(heroTop);

      const heroTeams = Array.isArray(s.teams) && s.teams.length
        ? s.teams
        : (Array.isArray(s.inningsCards) && s.inningsCards.length
            ? s.inningsCards.map(c => ({ name: c.team, code: teamMonogram(c.team), runs: c.runs, wickets: c.wickets, overs: c.overs, runRate: c.runRate }))
            : [{ name: s.batting || 'Team A', code: teamMonogram(s.batting), runs: s.runs, wickets: s.wickets, overs: s.overs, runRate: s.runRate }]);
      const scoresGrid = el('div', null, 'cb-match-hero-scores');
      heroTeams.slice(0, 2).forEach((t, ti) => {
        const tone = teamCrestTone(t.name, ti);
        const row = el('div', null, 'cb-match-hero-team');
        const left = el('span', null, 'cb-team-left');
        const teamLabel = t.name || t.code;
        left.append(el('i', String(t.code || teamMonogram(t.name)).slice(0, 3), `cb-flag cb-flag-sm cb-flag-${tone}`), el('strong', teamLabel));
        if (teamLabel) {
          const isFav = favorites.hasTeam(teamLabel);
          const star = el('button', isFav ? '★' : '☆', 'cb-fav-star' + (isFav ? ' active' : ''));
          star.type = 'button';
          star.setAttribute('aria-pressed', String(isFav));
          star.setAttribute('aria-label', `${isFav ? 'Unfollow' : 'Follow'} ${teamLabel}`);
          star.title = isFav ? `Following ${teamLabel}` : `Follow ${teamLabel}`;
          star.addEventListener('click', ev => {
            ev.stopPropagation();
            hapticTap();
            favorites.toggleTeam(teamLabel);
            favRevision++;
            refreshFollowingChip();
            lastCenterSig = ''; lastCarouselSig = ''; lastFeedSig = '';
            renderMatchCenter(); renderCarousel(); renderLeagueFeed();
          });
          left.append(star);
        }
        const right = el('span', null, 'cb-match-hero-val');
        const hasScore = t.runs !== '' && t.runs != null && s.status !== 'scheduled';
        right.append(
          el('b', hasScore ? `${t.runs}/${t.wickets ?? 0}` : 'Yet to bat'),
          ...(hasScore ? [el('small', `(${t.overs ?? '—'} ov${t.runRate ? ` · RR ${t.runRate}` : ''})`)] : [])
        );
        row.append(left, right);
        scoresGrid.append(row);
      });
      hero.append(scoresGrid);

      const headline = s.result || (eq.isChasing && eq.runsNeeded != null ? `${s.batting} need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls (Target ${eq.target})` : (s.stats?.date || `Match #${s.matchId} · ${leaguePath}`));
      if (headline) hero.append(el('p', headline, 'cb-match-hero-result'));

      const heroPills = el('div', null, 'cb-match-hero-pills');
      if (s.stats?.playerOfMatch) heroPills.append(el('span', `★ PoM: ${s.stats.playerOfMatch}`, 'cb-hero-chip gold'));
      if (s.stats?.toss) heroPills.append(el('span', `Toss: ${formatTossText(s.stats.toss)}`, 'cb-hero-chip'));
      if (s.stats?.isDls || Number(s.stats?.parScore) > 0) heroPills.append(el('span', `DLS Par: ${s.stats.parScore}`, 'cb-hero-chip'));
      if (s.stats?.liveYouTubeLink) {
        const yt = el('a', '▶ YouTube Video ↗', 'cb-hero-chip yt');
        yt.href = s.stats.liveYouTubeLink; yt.target = '_blank'; yt.rel = 'noopener noreferrer';
        heroPills.append(yt);
      }
      if (heroPills.childNodes.length) hero.append(heroPills);
      frag.append(hero);

      // Next-Level Broadcast Match Insights: Top Performers Spotlight + Side-by-Side Comparison Bars
      const { topBatter, topBowler } = computeTopPerformers(s);
      const t1Num = Number(heroTeams[0]?.runs);
      const t2Num = Number(heroTeams[1]?.runs);
      const hasCompare = heroTeams.length >= 2 && Number.isFinite(t1Num) && Number.isFinite(t2Num) && (t1Num > 0 || t2Num > 0);
      if (topBatter || topBowler || hasCompare) {
        const ins = el('section', null, 'cb-insights-card');
        ins.append(el('span', 'MATCH INSIGHTS', 'cb-sub-kicker'));
        if (topBatter || topBowler) {
          const perfGrid = el('div', null, 'cb-performers-grid');
          if (topBatter) {
            const c = el('div', null, 'cb-perf-pod is-bat');
            c.append(
              el('small', 'TOP BATTER'),
              el('strong', topBatter.name),
              el('span', `${topBatter.runs}${topBatter.notOut ? '*' : ''} (${topBatter.balls}b) · SR ${topBatter.sr}`)
            );
            perfGrid.append(c);
          }
          if (topBowler) {
            const c = el('div', null, 'cb-perf-pod is-bowl');
            c.append(
              el('small', 'BEST BOWLER'),
              el('strong', topBowler.name),
              el('span', `${topBowler.wickets}/${topBowler.runs} (${topBowler.overs} ov) · ECO ${topBowler.econ}`)
            );
            perfGrid.append(c);
          }
          ins.append(perfGrid);
        }
        if (hasCompare) {
          const maxScore = Math.max(1, t1Num, t2Num);
          const rr1 = Number(heroTeams[0]?.runRate) || 0;
          const rr2 = Number(heroTeams[1]?.runRate) || 0;
          const maxRr = Math.max(1, rr1, rr2);
          const cmp = el('div', null, 'cb-compare-box');
          const makeCmpRow = (label, v1, v2, pct1, pct2) => {
            const r = el('div', null, 'cb-cmp-row');
            const headRow = el('div', null, 'cb-cmp-head');
            headRow.append(el('b', v1), el('span', label), el('b', v2));
            const bars = el('div', null, 'cb-cmp-bars');
            const b1 = el('div', null, 'cb-cmp-bar left');
            const f1 = el('i'); f1.style.width = `${Math.max(8, Math.round(pct1))}%`; b1.append(f1);
            const b2 = el('div', null, 'cb-cmp-bar right');
            const f2 = el('i'); f2.style.width = `${Math.max(8, Math.round(pct2))}%`; b2.append(f2);
            bars.append(b1, b2);
            r.append(headRow, bars);
            return r;
          };
          cmp.append(
            makeCmpRow(
              `${heroTeams[0].code || 'T1'} vs ${heroTeams[1].code || 'T2'} · Runs`,
              `${heroTeams[0].runs}/${heroTeams[0].wickets ?? 0}`,
              `${heroTeams[1].runs}/${heroTeams[1].wickets ?? 0}`,
              (t1Num / maxScore) * 100,
              (t2Num / maxScore) * 100
            )
          );
          if (rr1 > 0 || rr2 > 0) {
            cmp.append(makeCmpRow('Run Rate', rr1 ? rr1.toFixed(2) : '—', rr2 ? rr2.toFixed(2) : '—', (rr1 / maxRr) * 100, (rr2 / maxRr) * 100));
          }
          ins.append(cmp);
        }
        frag.append(ins);
      }

      if (Array.isArray(s.balls) && s.balls.length) {
        const rail = el('div', null, 'cb-recent-rail');
        rail.append(el('span', 'Last Over', 'cb-recent-label'));
        const list = el('div', null, 'cb-recent-balls');
        for (const raw of s.balls.slice(-12)) {
          const txt = String(raw) === '.' ? '0' : String(raw);
          list.append(el('span', txt, `cb-ball ${ballTone(raw)}`));
        }
        rail.append(list);
        frag.append(rail);
      }

      const innings = Array.isArray(s.inningsCards) && s.inningsCards.length
        ? s.inningsCards
        : [{
            id: s.innings || '1',
            team: s.batting || 'Current Innings',
            runs: s.runs,
            wickets: s.wickets,
            overs: s.overs,
            runRate: s.runRate || '',
            batting: s.cards?.batting?.length ? s.cards.batting : (s.batters || []),
            bowlers: s.cards?.bowling?.length ? s.cards.bowling : (s.bowler ? [s.bowler] : []),
            fallOfWickets: s.stats?.fow ? [s.stats.fow] : []
          }];

      const isFullyComplete = innings.length > 0 && innings.every(c => c.complete || (c.serverAccumulated && c.bowlingReconciled && (c.batting?.length || 0) > 0));
      const totalBatRows = innings.reduce((n, c) => n + (c.batting?.length || 0), 0);
      const totalBowlRows = innings.reduce((n, c) => n + (c.bowlers?.length || 0), 0);
      const missingInningsCount = innings.filter(c => !(c.batting?.length > 0)).length;

      const triggerQuickPaste = async () => {
        try {
          const clip = await navigator.clipboard?.readText?.();
          if (clip && clip.trim().length > 20) {
            const ok = await importMatchData?.(clip.trim(), s);
            if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); return; }
          }
        } catch {}
        inlineImportOpen = true;
        lastCenterSig = '';
        renderMatchCenter();
        notice('Copy the scorecard on CricClubs (Ctrl+A, Ctrl+C), then paste or upload its HTML/text below — it saves permanently!', 'info');
      };

      const triggerCloudSync = async () => {
        if (typeof scrapeFullMatch !== 'function') { ui?.panel('score'); return; }
        scrapingFullMatch = true; lastCenterSig = ''; renderMatchCenter();
        try {
          const res = await scrapeFullMatch(s);
          if (res?.blocked) inlineImportOpen = true;
        } finally {
          scrapingFullMatch = false; lastCenterSig = ''; renderMatchCenter();
        }
      };

      if (s.status !== 'scheduled' && !isFullyComplete) {
        const cov = el('section', null, 'cb-coverage-card');
        const covHead = el('div', null, 'cb-coverage-head');
        covHead.append(
          el('span', s.status === 'complete' ? 'SCORECARD COVERAGE' : 'LIVE TICKER FEED', 'cb-sub-kicker'),
          el('span', missingInningsCount > 0 ? `${innings.length - missingInningsCount}/${innings.length} Innings` : `${totalBatRows} Bat · ${totalBowlRows} Bowl`, 'cb-cov-pill')
        );
        cov.append(
          covHead,
          el(
            'p',
            s.status === 'complete'
              ? 'CricClubs’ public live feed only sends the last crease snapshot and gates historical 11-player HTML behind Cloudflare. Sync MK97 Cloud or paste/upload once from CricClubs to unlock all 11 batters & bowlers permanently.'
              : 'Live batters & bowlers accumulate automatically ball-by-ball while watching. Sync MK97 Cloud or paste from CricClubs anytime for full tables.',
            'cb-coverage-desc'
          )
        );
        const covActions = el('div', null, 'cb-coverage-actions');
        const syncBtn = el('button', scrapingFullMatch ? 'Syncing…' : '↻ Sync Cloud', 'cb-cov-btn is-primary');
        syncBtn.type = 'button'; syncBtn.disabled = scrapingFullMatch;
        syncBtn.addEventListener('click', triggerCloudSync);
        const ccLink = el('a', 'Open CricClubs ↗', 'cb-cov-btn');
        ccLink.href = ccScoreUrl; ccLink.target = '_blank'; ccLink.rel = 'noopener noreferrer';
        const pasteFullBtn = el('button', inlineImportOpen ? 'Hide Paste Box' : '📋 Paste Full Card', 'cb-cov-btn is-gold');
        pasteFullBtn.type = 'button';
        pasteFullBtn.addEventListener('click', () => {
          if (inlineImportOpen) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
          else triggerQuickPaste();
        });
        covActions.append(syncBtn, ccLink, pasteFullBtn);
        cov.append(covActions);

        if (inlineImportOpen) {
          const quickImport = el('div', null, 'cb-import-inline cb-import-quick');
          quickImport.append(
            el('p', 'Step 1: Tap "Open CricClubs ↗" and copy the page (Ctrl+A, Ctrl+C) or Save Page HTML. Step 2: Paste or choose file below — supports full multi-line CricClubs copy-paste, saved HTML, and MK97 JSON.')
          );
          const qFile = el('input'); qFile.type = 'file'; qFile.accept = '.html,.htm,.json,.txt,text/html,application/json,text/plain';
          qFile.addEventListener('change', async () => {
            const f = qFile.files?.[0]; if (!f) return;
            const text = await f.text();
            const ok = await importMatchData?.(text, s);
            if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
          });
          const qArea = el('textarea'); qArea.rows = 4; qArea.placeholder = 'Paste copied CricClubs scorecard text, saved viewScorecard.do HTML, or mk97.cricclubs.match.v1 JSON…';
          const qRow = el('div', null, 'cb-import-actions');
          const qClip = el('button', 'Paste Clipboard', 'secondary'); qClip.type = 'button';
          qClip.addEventListener('click', async () => {
            try {
              const clip = await navigator.clipboard?.readText?.();
              if (clip?.trim()) {
                qArea.value = clip.trim();
                const ok = await importMatchData?.(clip.trim(), s);
                if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
              } else {
                notice('Clipboard is empty. Copy the scorecard on CricClubs first.', 'info');
              }
            } catch { notice('Paste directly into the box and tap Load Complete Scorecard.', 'info'); }
          });
          const qLoad = el('button', 'Load Complete Scorecard', 'primary'); qLoad.type = 'button';
          qLoad.addEventListener('click', async () => {
            const ok = await importMatchData?.(qArea.value, s);
            if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
          });
          qRow.append(qClip, qLoad);
          quickImport.append(qFile, qArea, qRow);
          cov.append(quickImport);
        }
        frag.append(cov);
      }

      for (const [idx, inn] of innings.entries()) {
        const det = el('details', null, 'cb-innings-card');
        det.open = true;
        const sum = el('summary', null, 'cb-innings-head');
        const headLeft = el('span', null, 'cb-innings-title-wrap');
        headLeft.append(el('strong', `${inn.team || `Innings ${idx + 1}`}`));
        if (inn.complete) headLeft.append(el('span', 'Full Card', 'cb-inn-badge complete'));
        else if (inn.serverAccumulated && inn.bowlingReconciled) headLeft.append(el('span', 'Auto-Recorded · Full', 'cb-inn-badge complete'));
        else if (inn.serverAccumulated) headLeft.append(el('span', 'Auto-Recorded', 'cb-inn-badge complete'));
        else if (inn.batting?.length || inn.bowlers?.length) headLeft.append(el('span', s.status === 'complete' ? 'Crease Feed' : 'Live Feed', 'cb-inn-badge'));
        sum.append(
          headLeft,
          el('span', `${inn.runs ?? '—'}-${inn.wickets ?? '—'} (${inn.overs ?? '—'} Ov)`, 'cb-innings-total')
        );
        det.append(sum);

        if (inn.batting?.length) {
          det.append(makeTable(
            [['Batter', 'text'], ['R', 'num'], ['B', 'num'], ['4s', 'num'], ['6s', 'num'], ['SR', 'num']],
            inn.batting.map(p => {
              const rNum = Number(p.runs);
              const roles = [p.isCaptain ? '(c)' : '', p.isWicketKeeper ? '(wk)' : ''].filter(Boolean).join(' ');
              const displayName = roles ? `${p.name || '—'} ${roles}` : (p.name || '—');
              const badge = rNum >= 100 ? '★ 100' : rNum >= 50 ? '★ 50' : '';
              return {
                highlight: rNum >= 50,
                badge,
                sub: p.status || '',
                cells: [displayName, p.runs ?? '—', p.balls ?? '—', p.fours ?? '—', p.sixes ?? '—', p.strikeRate || formatStrikeRate(p.runs, p.balls)]
              };
            })
          ));
        } else {
          const sumBox = el('div', null, 'cb-innings-summary-box');
          sumBox.append(
            el('div', `${inn.team || `Innings ${idx + 1}`}: ${inn.runs ?? '—'}/${inn.wickets ?? '—'} in ${inn.overs ?? '—'} overs${inn.runRate ? ` · RR ${inn.runRate}` : ''}`, 'cb-inn-sum-main'),
            el('small', 'Innings total synced from CricClubs. Individual batters for earlier completed innings are not sent by CricClubs’ live overlay API — use "Paste Full Card" above to load all 11 batters & bowlers.')
          );
          const loadInnBtn = el('button', '📋 Load Full 11-Player Card', 'cb-cov-btn is-gold cb-inn-load-btn');
          loadInnBtn.type = 'button';
          loadInnBtn.addEventListener('click', () => {
            inlineImportOpen = true; lastCenterSig = ''; renderMatchCenter();
          });
          sumBox.append(loadInnBtn);
          det.append(sumBox);
        }

        if (inn.extras && (inn.extras.total || inn.extras.text)) {
          const exRow = el('div', null, 'cb-extras-row');
          const parts = [
            inn.extras.byes ? `b ${inn.extras.byes}` : '',
            inn.extras.legByes ? `lb ${inn.extras.legByes}` : '',
            inn.extras.wides ? `w ${inn.extras.wides}` : '',
            inn.extras.noBalls ? `nb ${inn.extras.noBalls}` : '',
            inn.extras.penalty ? `p ${inn.extras.penalty}` : ''
          ].filter(Boolean);
          exRow.append(
            el('span', 'Extras'),
            el('strong', `${inn.extras.total || '0'}${parts.length ? ` (${parts.join(', ')})` : inn.extras.text ? ` (${inn.extras.text})` : ''}`)
          );
          det.append(exRow);
        }

        if (inn.didNotBat?.length) {
          det.append(el('p', `Did not bat: ${inn.didNotBat.join(', ')}`, 'cb-fow-line'));
        }

        const total4s = inn.analytics?.totalFours ?? (inn.batting || []).reduce((n, b) => n + (Number(b.fours) || 0), 0);
        const total6s = inn.analytics?.totalSixes ?? (inn.batting || []).reduce((n, b) => n + (Number(b.sixes) || 0), 0);
        if (total4s > 0 || total6s > 0 || inn.runRate || Number(inn.extras?.total) > 0) {
          const bRuns = total4s * 4 + total6s * 6;
          const tRuns = Number(inn.runs) || 0;
          const bPct = tRuns > 0 ? ((bRuns / tRuns) * 100).toFixed(0) : '0';
          const aStrip = el('div', null, 'cb-analytics-strip');
          if (inn.runRate) aStrip.append(el('span', `RR: ${inn.runRate}`));
          if (total4s > 0 || total6s > 0) {
            aStrip.append(
              el('span', `4s: ${total4s}`),
              el('span', `6s: ${total6s}`),
              el('span', `Boundaries: ${bRuns} runs (${bPct}%)`)
            );
          }
          if (aStrip.childNodes.length) det.append(aStrip);
        }

        const breakdown = buildScoringBreakdown(inn);
        if (breakdown && breakdown.segments.length >= 2) {
          const bd = el('div', null, 'cb-breakdown-box');
          const bdHead = el('div', null, 'cb-breakdown-head');
          bdHead.append(
            el('span', breakdown.partial ? 'RECORDED SCORING MIX' : 'SCORING BREAKDOWN', 'cb-sub-kicker'),
            el('small', `${breakdown.boundaryPct}% in boundaries`)
          );
          const bar = el('div', null, 'cb-breakdown-bar');
          const legend = el('div', null, 'cb-breakdown-legend');
          for (const seg of breakdown.segments) {
            const slice = el('span', null, `cb-bd-seg seg-${seg.key}`);
            slice.style.width = `${seg.pct}%`;
            slice.title = `${seg.label}: ${seg.runs} runs (${seg.pct}%)`;
            bar.append(slice);
            const leg = el('span', null, `cb-bd-leg seg-${seg.key}`);
            leg.append(el('i'), document.createTextNode(`${seg.label} · ${seg.runs}`));
            legend.append(leg);
          }
          bd.append(bdHead, bar, legend);
          det.append(bd);
        }

        if (inn.bowlers?.length) {
          const hasExtraBowl = inn.bowlers.some(b => b.wides || b.noBalls || b.dots);
          det.append(makeTable(
            hasExtraBowl
              ? [['Bowler', 'text'], ['O', 'num'], ['M', 'num'], ['R', 'num'], ['W', 'num'], ['ECO', 'num'], ['WD/NB', 'num']]
              : [['Bowler', 'text'], ['O', 'num'], ['M', 'num'], ['R', 'num'], ['W', 'num'], ['ECO', 'num']],
            inn.bowlers.map(b => {
              const wNum = Number(b.wickets);
              const baseCells = [b.name || '—', b.overs ?? '—', b.maidens ?? '0', b.runs ?? '—', b.wickets ?? '—', b.economy || formatEconomy(b.runs, b.overs)];
              if (hasExtraBowl) baseCells.push(`${b.wides || 0}/${b.noBalls || 0}`);
              return {
                highlight: wNum >= 3,
                badge: wNum >= 3 ? `★ ${wNum}W` : '',
                cells: baseCells
              };
            })
          ));
        }

        if (inn.fallOfWicketsList?.length) {
          const fowWrap = el('div', null, 'cb-fow-section');
          fowWrap.append(el('span', 'FALL OF WICKETS', 'cb-sub-kicker'));
          const chips = el('div', null, 'cb-fow-chips');
          for (const f of inn.fallOfWicketsList) {
            chips.append(el('span', `${f.runs}-${f.wicket} · ${f.batter}${f.over ? ` (${f.over})` : ''}`, 'cb-fow-chip'));
          }
          fowWrap.append(chips);
          det.append(fowWrap);
        } else if (inn.fallOfWickets?.length) {
          det.append(el('p', `Fall of Wickets: ${inn.fallOfWickets.join(' · ')}`, 'cb-fow-line'));
        }

        if (inn.partnerships?.length) {
          const pWrap = el('div', null, 'cb-fow-section');
          pWrap.append(el('span', 'PARTNERSHIPS', 'cb-sub-kicker'));
          pWrap.append(makeTable(
            [['Wkt', 'text'], ['Stand', 'num'], ['Batters', 'text']],
            inn.partnerships.map(p => {
              const b1 = p.batter1 ? `${p.batter1}${p.batter1Runs != null ? ` ${p.batter1Runs}(${p.batter1Balls ?? '—'})` : ''}` : '';
              const b2 = p.batter2 ? `${p.batter2}${p.batter2Runs != null ? ` ${p.batter2Runs}(${p.batter2Balls ?? '—'})` : ''}` : '';
              return {
                cells: [
                  p.wicket || '—',
                  `${p.runs || 0}${p.balls ? ` (${p.balls}b)` : ''}`,
                  [b1, b2].filter(Boolean).join(' & ') || '—'
                ]
              };
            })
          ));
          det.append(pWrap);
        }
        frag.append(det);
      }

      const scActions = el('div', null, 'cb-live-actions');
      const copyCardBtn = el('button', 'Copy Summary', 'primary');
      copyCardBtn.type = 'button';
      copyCardBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(formatMatchSummaryText(s));
          flashButtonLabel(copyCardBtn, '✓ Copied');
        } catch {
          notice('Clipboard unavailable in this browser.', 'error');
        }
      });
      const shareCardBtn = el('button', '✦ Share Studio', 'secondary');
      shareCardBtn.type = 'button';
      shareCardBtn.addEventListener('click', () => openShareSheet(s));
      const exportBtn = el('button', '⬇ Match JSON', 'secondary');
      exportBtn.type = 'button';
      exportBtn.addEventListener('click', () => exportMatchJson?.(s, leaguePath));
      const fullBtn = el('button', 'Studio Scoreboard ↗', 'secondary');
      fullBtn.type = 'button';
      fullBtn.addEventListener('click', () => ui?.panel('score'));
      scActions.append(copyCardBtn, shareCardBtn, exportBtn, fullBtn);
      frag.append(scActions);

      // Subtle, optional advanced tools collapsed by default (never demands link pasting)
      const adv = el('details', null, 'cb-advanced-tools');
      const advSum = el('summary', 'Advanced · Sync / Export / Import Full Scorecard');
      adv.append(advSum);
      const advBody = el('div', null, 'cb-advanced-body');
      const toolsBar = el('div', null, 'cb-match-tools');
      const scrapeBtn = el('button', scrapingFullMatch ? 'Syncing…' : '↻ Sync Full Scorecard', 'cb-tool-btn primary-tool');
      scrapeBtn.type = 'button';
      scrapeBtn.disabled = scrapingFullMatch;
      scrapeBtn.addEventListener('click', triggerCloudSync);
      const openLink = el('a', 'Open on CricClubs ↗', 'cb-tool-btn');
      openLink.href = ccScoreUrl; openLink.target = '_blank'; openLink.rel = 'noopener noreferrer';
      toolsBar.append(scrapeBtn, openLink);
      advBody.append(toolsBar);

      const importBox = el('div', null, 'cb-import-inline');
      importBox.append(
        el('p', 'Optional: If CricClubs gates historical 11-player HTML behind Cloudflare, upload saved HTML or paste scorecard text here to merge all 11 batters & bowlers.')
      );
      const fileIn = el('input'); fileIn.type = 'file'; fileIn.accept = '.html,.htm,.json,.txt,text/html,application/json,text/plain';
      fileIn.addEventListener('change', async () => {
        const f = fileIn.files?.[0]; if (!f) return;
        const text = await f.text();
        const ok = await importMatchData?.(text, s);
        if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
      });
      const area = el('textarea'); area.rows = 3; area.placeholder = 'Optional: paste CricClubs scorecard HTML/text or mk97.cricclubs.match.v1 JSON…';
      const actionsRow = el('div', null, 'cb-import-actions');
      const clipBtn = el('button', 'Paste Clipboard', 'secondary'); clipBtn.type = 'button';
      clipBtn.addEventListener('click', async () => {
        try {
          const clip = await navigator.clipboard?.readText?.();
          if (clip?.trim()) {
            area.value = clip.trim();
            const ok = await importMatchData?.(clip.trim(), s);
            if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
          }
        } catch { notice('Paste into the box and tap Load.', 'info'); }
      });
      const loadBtn = el('button', 'Load Scorecard', 'primary'); loadBtn.type = 'button';
      loadBtn.addEventListener('click', async () => {
        const ok = await importMatchData?.(area.value, s);
        if (ok) { inlineImportOpen = false; lastCenterSig = ''; renderMatchCenter(); }
      });
      actionsRow.append(clipBtn, loadBtn);
      importBox.append(fileIn, area, actionsRow);
      advBody.append(importBox);
      adv.append(advBody);
      frag.append(adv);
    } else if (activeTab === 'commentary') {
      const overList = (s.inningsCards || []).flatMap(c => (c.overSummary || []).map(o => ({ ...o, team: c.team })));
      if (overList.length >= 2) {
        const chartUri = manhattanSvgUri(overList, { title: 'Runs Per Over · Manhattan' });
        if (chartUri) {
          const chartBox = el('div', null, 'cb-chart-card');
          const img = el('img', null, 'cb-manhattan-img');
          img.src = chartUri;
          img.alt = 'Runs per over Manhattan bar chart';
          chartBox.append(img);
          frag.append(chartBox);
        }
      }
      if (overList.length) {
        const ovBox = el('div', null, 'cb-over-strip-box');
        ovBox.append(el('span', 'OVER-BY-OVER SUMMARY', 'cb-sub-kicker'));
        const strip = el('div', null, 'cb-over-strip');
        for (const ov of overList.slice(-24)) {
          const pill = el('div', null, 'cb-over-pill' + (Number(ov.wickets) > 0 ? ' has-wkt' : Number(ov.runs) >= 12 ? ' big-over' : ''));
          pill.append(
            el('small', `Ov ${ov.over}`),
            el('strong', `${ov.runs}r${Number(ov.wickets) > 0 ? `/${ov.wickets}w` : ''}`),
            ...(ov.cumulativeRuns ? [el('span', `${ov.cumulativeRuns}/${ov.cumulativeWickets || 0}`)] : [])
          );
          strip.append(pill);
        }
        ovBox.append(strip);
        frag.append(ovBox);
      }
      const items = Array.isArray(s.ballByBall) && s.ballByBall.length
        ? s.ballByBall
        : (Array.isArray(s.commentary) ? s.commentary : []);
      if (items.length) {
        const feed = el('div', null, 'cb-comm-list');
        for (const item of items.slice(-60).reverse()) {
          const row = el('div', null, 'cb-comm-row');
          const ov = el('span', item.over || '•', 'cb-comm-over');
          const txt = el('p', item.text || '', 'cb-comm-text');
          const low = String(item.text || '');
          if (item.isSix || /\bSIX\b|maximum/i.test(low)) ov.classList.add('six');
          else if (item.isFour || /\bFOUR\b|boundary/i.test(low)) ov.classList.add('four');
          else if (item.isWicket || /\bOUT\b|\bWICKET\b|\bbowled\b|\bcaught\b/i.test(low)) ov.classList.add('wicket');
          row.append(ov, txt);
          feed.append(row);
        }
        frag.append(feed);
      } else {
        const empty = el('div', null, 'cb-comm-empty');
        empty.append(
          el('strong', s.status === 'complete' ? 'Match Ball-by-Ball' : 'Live Ball-by-Ball Feed'),
          el('p', s.status === 'complete'
            ? 'Final over balls from CricClubs are shown below. Full delivery commentary appears automatically for matches recorded live or imported.'
            : 'Recent deliveries from CricClubs live feed appear below; full over-by-over commentary updates automatically as the match progresses.')
        );
        if (Array.isArray(s.balls) && s.balls.length) {
          const ballsRow = el('div', null, 'cb-recent-balls');
          for (const raw of s.balls.slice(-12)) {
            ballsRow.append(el('span', raw === '.' ? '0' : raw, `cb-ball ${ballTone(raw)}`));
          }
          empty.append(ballsRow);
        }
        frag.append(empty);
      }
    } else if (activeTab === 'info') {
      const leaguePath = knownLeague(s.clubId)?.league || 'FWCWL';
      const dl = el('dl', null, 'cb-info-list');
      const streamPolicy = elig.allowed
        ? (s.status === 'live' ? 'Available now (Live match)' : 'Available today (Match day)')
        : (s.status === 'complete' ? 'Disabled (Completed match · Scorecard only)' : elig.message);
      const schedFallback = (state.scheduleMatches || []).find(m => String(m.clubId) === String(s.clubId) && String(m.matchId) === String(s.matchId));
      const dateDisplay = [s.stats?.date || schedFallback?.date, s.stats?.startTime].filter(Boolean).join(' · ') || '—';
      const rows = [
        ['Match', `${s.batting || 'Team A'} vs ${s.bowling || 'Team B'}`],
        ['Series', [s.series || 'CricClubs League', s.stats?.division].filter(Boolean).join(' · ')],
        ['Match ID', `#${s.matchId} · Club ${s.clubId} (${leaguePath})`],
        ['Format', [s.stats?.matchType, s.totalOvers ? `${s.totalOvers} Overs` : '', s.stats?.ballType].filter(Boolean).join(' · ') || '—'],
        ['Venue', s.ground || schedFallback?.ground || '—'],
        ['Date & Time', dateDisplay],
        ['Toss', formatTossText(s.stats?.toss) || '—'],
        ['Status', s.result || (s.status === 'complete' ? 'Completed' : s.status === 'scheduled' ? 'Scheduled' : 'Live')],
        ...(s.stats?.playerOfMatch ? [['Player of Match', s.stats.playerOfMatch]] : []),
        ...(s.stats?.umpires ? [['Umpires', s.stats.umpires]] : []),
        ...(s.stats?.scorer ? [['Scorer', s.stats.scorer]] : []),
        ...(s.stats?.matchReferee ? [['Match Referee', s.stats.matchReferee]] : []),
        ...(s.stats?.isDls || Number(s.stats?.parScore) > 0 ? [['DLS Par Score', s.stats.parScore || 'Active']] : []),
        ['Broadcast', streamPolicy],
        ...(s.serverAccumulator ? [['Cloud Recorder', `MK97 Cloud · ${s.serverAccumulator.pollsRecorded || 0} snapshots${s.serverAccumulator.observedFromStart ? ' · From Ball 1' : ''}`]] : []),
        ['Data Source', `${s.source || 'CricClubs'} · Updated ${new Date(s.fetchedAt).toLocaleTimeString()}`]
      ];
      for (const [k, v] of rows) {
        const row = el('div');
        row.append(el('dt', k), el('dd', v));
        dl.append(row);
      }
      if (s.stats?.liveYouTubeLink) {
        const ytRow = el('div');
        ytRow.append(el('dt', 'YouTube Link'));
        const dd = el('dd');
        const link = el('a', 'Watch on YouTube ↗', 'cb-text-link');
        link.href = s.stats.liveYouTubeLink; link.target = '_blank'; link.rel = 'noopener noreferrer';
        dd.append(link);
        ytRow.append(dd);
        dl.append(ytRow);
      }
      frag.append(dl);

      // Head-to-Head & Recent Team Form (derived strictly from real discovered league matches)
      const tA = s.teams?.[0]?.name || s.batting || '';
      const tB = s.teams?.[1]?.name || s.bowling || '';
      const formA = computeTeamForm(state.scheduleMatches, tA);
      const formB = computeTeamForm(state.scheduleMatches, tB);
      const h2h = computeHeadToHead(state.scheduleMatches, tA, tB, { excludeMatchId: s.matchId });
      if (formA || formB || (h2h && h2h.played > 0)) {
        const fhCard = el('section', null, 'cb-insights-card cb-h2h-card');
        fhCard.append(el('span', 'RECENT FORM & HEAD-TO-HEAD', 'cb-sub-kicker'));
        if (formA || formB) {
          const fGrid = el('div', null, 'cb-form-grid');
          for (const f of [formA, formB].filter(Boolean)) {
            const box = el('div', null, 'cb-form-team-box');
            box.append(el('strong', f.team), el('small', `${f.won}W-${f.lost}L${f.avgRuns ? ` · Avg ${f.avgRuns}` : ''}`));
            const dots = el('div', null, 'cb-form-dots');
            for (const ch of f.form) dots.append(el('i', ch, `cb-fdot f-${ch.toLowerCase()}`));
            box.append(dots);
            fGrid.append(box);
          }
          fhCard.append(fGrid);
        }
        if (h2h && h2h.played > 0) {
          const hBox = el('div', null, 'cb-h2h-strip');
          hBox.append(
            el('span', `Prior Meetings (${h2h.played})`, 'cb-h2h-label'),
            el('strong', `${h2h.teamA} ${h2h.teamAWins} – ${h2h.teamBWins} ${h2h.teamB}${h2h.ties ? ` (${h2h.ties} tie)` : ''}`)
          );
          fhCard.append(hBox);
        }
        frag.append(fhCard);
      }

      if (Array.isArray(s.squads) && s.squads.length) {
        const hasFullSquad = s.squads.some(sq => (sq.players?.length || 0) >= 6);
        const sqWrap = el('div', null, 'cb-squads-box');
        sqWrap.append(el('span', hasFullSquad ? 'PLAYING XI & SQUADS' : 'PLAYERS RECORDED', 'cb-sub-kicker'));
        const grid = el('div', null, 'cb-squads-grid');
        for (const sq of s.squads) {
          const card = el('div', null, 'cb-squad-card');
          card.append(el('strong', `${sq.team} (${sq.players?.length || 0})`));
          const ul = el('ul');
          for (const p of sq.players || []) {
            const li = el('li');
            li.textContent = p.name;
            if (p.isCaptain) li.append(el('span', 'C', 'cb-role-tag'));
            if (p.isWicketKeeper) li.append(el('span', 'WK', 'cb-role-tag wk'));
            ul.append(li);
          }
          card.append(ul);
          grid.append(card);
        }
        sqWrap.append(grid);
        frag.append(sqWrap);
      }

      const infoActions = el('div', null, 'cb-live-actions');
      const dlBtn = el('button', '⬇ Download Match JSON', 'primary');
      dlBtn.type = 'button';
      dlBtn.addEventListener('click', () => exportMatchJson?.(s, leaguePath));
      const statsBtn = el('button', 'Analytics & Momentum ↗', 'secondary');
      statsBtn.type = 'button';
      statsBtn.addEventListener('click', () => ui?.panel('stats'));
      infoActions.append(dlBtn, statsBtn);
      frag.append(infoActions);
    }

    bodyBox.replaceChildren(frag);
  }

  function update() {
    refreshFollowingChip();
    refreshVoicePill();
    renderLeaguePills();
    renderStatusPills();
    renderLeagueStandings();
    renderCarousel();
    renderMatchCenter();
    renderLeagueFeed();
    announcer.handleScore(state.score);
    const pill = $('cbHeaderLivePill');
    if (pill) {
      const readyCloud = Boolean(state.session && state.info?.encoder?.ready);
      const pillMode = state.live ? 'on-air' : state.score?.status === 'live' ? 'live' : readyCloud ? 'ready' : 'offline';
      pill.textContent = pillMode === 'on-air' ? '● ON AIR' : pillMode === 'live' ? '● LIVE' : pillMode === 'ready' ? '● READY' : 'OFFLINE';
      pill.className = `cb-header-pill ${pillMode}`;
      pill.title = pillMode === 'offline' ? 'Tap to connect cloud studio' : 'Open Broadcast Studio';
    }
  }

  setPage('home', { scrollTop: false });
  update();
  return { update, setTab, setPage, setHomeTab, setStatusFilter, openQuickSearch, closeQuickSearch };
}
