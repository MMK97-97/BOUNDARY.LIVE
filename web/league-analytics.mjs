// Real-Data League Standings, Team Form & Head-to-Head Intelligence Engine.
// Derives team form tables, highest totals, recent form badges, and H2H records
// strictly from real discovered CricClubs league matches (zero fabricated rows).

const normTeam = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

function parseRunsWickets(scoreStr) {
  const m = String(scoreStr || '').match(/(\d{1,4})\s*\/\s*(\d{1,2})/);
  if (!m) return null;
  return { runs: Number(m[1]), wickets: Number(m[2]) };
}

function teamCode(name, fallback = '') {
  const f = String(fallback || '').trim();
  if (f && f.length <= 5) return f.toUpperCase();
  const words = String(name || 'CC').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name || 'CC').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CC';
}

/**
 * Determine which side won a completed match strictly from its published result string.
 * Returns 'team1' | 'team2' | 'tie' | null.
 */
export function resolveMatchWinner(match) {
  if (!match || match.status !== 'complete') return null;
  const res = String(match.result || match.summary || '').trim().toLowerCase();
  if (!res) return null;
  if (/\b(?:tied|tie|no result|abandoned|drawn|draw)\b/.test(res)) return 'tie';
  if (!/\bwon\b/.test(res)) return null;

  const t1Name = String(match.team1 || '').trim().toLowerCase();
  const t2Name = String(match.team2 || '').trim().toLowerCase();
  const t1Code = String(match.t1Code || '').trim().toLowerCase();
  const t2Code = String(match.t2Code || '').trim().toLowerCase();
  const beforeWon = res.split(/\bwon\b/)[0].trim();

  const matchesSide = (name, code) => {
    if (!beforeWon) return false;
    if (name && (beforeWon === name || beforeWon.includes(name) || name.includes(beforeWon))) return true;
    if (code && code.length >= 2 && (beforeWon === code || new RegExp(`\\b${code.replace(/[^a-z0-9]/g, '')}\\b`).test(beforeWon.replace(/[^a-z0-9\s]/g, '')))) return true;
    // Match initials acronym (e.g. "FPCC" for "Florida Panthers CC")
    if (name) {
      const words = name.split(/\s+/).filter(Boolean);
      const acronym = words.map(w => w[0]).join('');
      const compactBefore = beforeWon.replace(/[^a-z0-9]/g, '');
      if (acronym.length >= 2 && compactBefore === acronym) return true;
      // Handle e.g. "FPCC" where last word is already "CC" -> F + P + CC
      if (words.length >= 2 && words[words.length - 1] === 'cc') {
        const ccAcronym = words.slice(0, -1).map(w => w[0]).join('') + 'cc';
        if (compactBefore === ccAcronym) return true;
      }
    }
    return false;
  };

  const m1 = matchesSide(t1Name, t1Code);
  const m2 = matchesSide(t2Name, t2Code);
  if (m1 && !m2) return 'team1';
  if (m2 && !m1) return 'team2';
  return null;
}

/**
 * Compute real League Form Table & season highlights from discovered league matches.
 */
export function computeLeagueStandings(matches = [], { clubId = '' } = {}) {
  const filtered = (Array.isArray(matches) ? matches : []).filter(m =>
    m && (!clubId || String(m.clubId) === String(clubId))
  );
  const completed = filtered
    .filter(m => m.status === 'complete' && m.team1 && m.team2)
    .sort((a, b) => Number(b.matchId || 0) - Number(a.matchId || 0));

  const teams = new Map();
  let highestTotal = null;

  const ensureTeam = (name, code) => {
    const key = normTeam(name);
    if (!key) return null;
    if (!teams.has(key)) {
      teams.set(key, {
        key,
        team: String(name).trim(),
        code: teamCode(name, code),
        played: 0,
        won: 0,
        lost: 0,
        tied: 0,
        points: 0,
        runsSum: 0,
        inningsCount: 0,
        highestScore: 0,
        highestDisplay: '',
        form: [] // Most recent first, capped at 5
      });
    }
    return teams.get(key);
  };

  for (const m of completed) {
    const t1 = ensureTeam(m.team1, m.t1Code);
    const t2 = ensureTeam(m.team2, m.t2Code);
    if (!t1 || !t2) continue;

    const winner = resolveMatchWinner(m);
    t1.played++;
    t2.played++;
    if (winner === 'team1') {
      t1.won++; t1.points += 2;
      t2.lost++;
      if (t1.form.length < 5) t1.form.push('W');
      if (t2.form.length < 5) t2.form.push('L');
    } else if (winner === 'team2') {
      t2.won++; t2.points += 2;
      t1.lost++;
      if (t2.form.length < 5) t2.form.push('W');
      if (t1.form.length < 5) t1.form.push('L');
    } else if (winner === 'tie') {
      t1.tied++; t1.points += 1;
      t2.tied++; t2.points += 1;
      if (t1.form.length < 5) t1.form.push('T');
      if (t2.form.length < 5) t2.form.push('T');
    }

    for (const [entry, scoreStr] of [[t1, m.t1Score], [t2, m.t2Score]]) {
      const parsed = parseRunsWickets(scoreStr);
      if (parsed && parsed.runs > 0) {
        entry.runsSum += parsed.runs;
        entry.inningsCount++;
        if (parsed.runs > entry.highestScore) {
          entry.highestScore = parsed.runs;
          entry.highestDisplay = `${parsed.runs}/${parsed.wickets}`;
        }
        if (!highestTotal || parsed.runs > highestTotal.runs) {
          highestTotal = {
            team: entry.team,
            code: entry.code,
            runs: parsed.runs,
            wickets: parsed.wickets,
            display: `${parsed.runs}/${parsed.wickets}`,
            matchId: String(m.matchId || '')
          };
        }
      }
    }
  }

  const table = [...teams.values()]
    .map(t => ({
      team: t.team,
      code: t.code,
      played: t.played,
      won: t.won,
      lost: t.lost,
      tied: t.tied,
      points: t.points,
      winPct: t.played > 0 ? Math.round((t.won / t.played) * 100) : 0,
      avgRuns: t.inningsCount > 0 ? Math.round(t.runsSum / t.inningsCount) : 0,
      highestScore: t.highestScore,
      highestDisplay: t.highestDisplay,
      form: t.form
    }))
    .sort((a, b) => b.points - a.points || b.winPct - a.winPct || b.won - a.won || b.highestScore - a.highestScore || a.team.localeCompare(b.team));

  return {
    totalMatches: filtered.length,
    totalLive: filtered.filter(m => m.status === 'live').length,
    totalScheduled: filtered.filter(m => m.status === 'scheduled').length,
    totalCompleted: completed.length,
    leader: table[0] || null,
    highestTotal,
    table
  };
}

/**
 * Compute real Head-to-Head record between two teams from discovered league matches.
 */
export function computeHeadToHead(matches = [], teamA = '', teamB = '', { excludeMatchId = '' } = {}) {
  const kA = normTeam(teamA);
  const kB = normTeam(teamB);
  if (!kA || !kB || kA === kB) return null;

  const meetings = [];
  let teamAWins = 0, teamBWins = 0, ties = 0;

  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m || m.status !== 'complete') continue;
    if (excludeMatchId && String(m.matchId) === String(excludeMatchId)) continue;
    const m1 = normTeam(m.team1);
    const m2 = normTeam(m.team2);
    const direct = m1 === kA && m2 === kB;
    const swapped = m1 === kB && m2 === kA;
    if (!direct && !swapped) continue;

    const winner = resolveMatchWinner(m);
    if (winner === 'tie') ties++;
    else if ((direct && winner === 'team1') || (swapped && winner === 'team2')) teamAWins++;
    else if ((direct && winner === 'team2') || (swapped && winner === 'team1')) teamBWins++;

    meetings.push({
      matchId: String(m.matchId || ''),
      clubId: String(m.clubId || ''),
      team1: m.team1,
      team2: m.team2,
      t1Score: m.t1Score || '',
      t2Score: m.t2Score || '',
      result: m.result || m.summary || ''
    });
  }

  return {
    teamA: String(teamA).trim(),
    teamB: String(teamB).trim(),
    played: meetings.length,
    teamAWins,
    teamBWins,
    ties,
    meetings: meetings.slice(0, 5)
  };
}

/**
 * Compute recent form & scoring average for a single team across discovered league matches.
 */
export function computeTeamForm(matches = [], teamName = '', { excludeMatchId = '' } = {}) {
  const k = normTeam(teamName);
  if (!k) return null;
  const relevant = (Array.isArray(matches) ? matches : [])
    .filter(m => m && m.status === 'complete' && (!excludeMatchId || String(m.matchId) !== String(excludeMatchId)))
    .filter(m => normTeam(m.team1) === k || normTeam(m.team2) === k)
    .sort((a, b) => Number(b.matchId || 0) - Number(a.matchId || 0));

  if (!relevant.length) return null;
  let won = 0, lost = 0, tied = 0, runsSum = 0, inns = 0, best = 0;
  const form = [];

  for (const m of relevant) {
    const isT1 = normTeam(m.team1) === k;
    const winner = resolveMatchWinner(m);
    if (winner === 'tie') {
      tied++;
      if (form.length < 5) form.push('T');
    } else if ((isT1 && winner === 'team1') || (!isT1 && winner === 'team2')) {
      won++;
      if (form.length < 5) form.push('W');
    } else if (winner) {
      lost++;
      if (form.length < 5) form.push('L');
    }
    const parsed = parseRunsWickets(isT1 ? m.t1Score : m.t2Score);
    if (parsed && parsed.runs > 0) {
      runsSum += parsed.runs;
      inns++;
      if (parsed.runs > best) best = parsed.runs;
    }
  }

  return {
    team: String(teamName).trim(),
    played: relevant.length,
    won,
    lost,
    tied,
    form,
    avgRuns: inns > 0 ? Math.round(runsSum / inns) : 0,
    bestScore: best
  };
}
