// Next-Level Cricket Match Intelligence, Pure-SVG Broadcast Charts &
// 1080x1080 Client-Side Shareable Broadcast Match Card PNG Generator.
// 100% source-driven (zero fabrication), zero third-party deps, strict CSP safe.

import { calculateEquation, parseOversToBalls } from './score-graphic.mjs';

const escXml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Compute factual scoring breakdown (4s, 6s, running runs, extras) for an innings.
 * Never invents numbers when source data is absent.
 */
export function buildScoringBreakdown(inningsCard) {
  if (!inningsCard || typeof inningsCard !== 'object') return null;
  const batters = Array.isArray(inningsCard.batting) ? inningsCard.batting : [];
  const totalRuns = Number(inningsCard.runs);
  if (!Number.isFinite(totalRuns) || totalRuns <= 0) return null;

  let fours = 0, sixes = 0, batterRuns = 0;
  for (const b of batters) {
    fours += Math.max(0, Number(b?.fours) || 0);
    sixes += Math.max(0, Number(b?.sixes) || 0);
    batterRuns += Math.max(0, Number(b?.runs) || 0);
  }
  const foursRuns = fours * 4;
  const sixesRuns = sixes * 6;
  const extrasRuns = Math.max(0, Number(inningsCard.extras?.total) || 0);
  const boundaryRuns = foursRuns + sixesRuns;

  // Only show breakdown when we have actual batter data (fours/sixes/batterRuns)
  if (batterRuns <= 0 && boundaryRuns <= 0) return null;

  // If batting rows represent full/near-full innings, base denominator on totalRuns;
  // otherwise base on recorded batterRuns + extrasRuns so partial views never misattribute missing batters as "1s/2s/3s".
  const wkts = Number(inningsCard.wickets);
  const likelyCompleteBatterSum = inningsCard.complete === true || (Number.isFinite(wkts) && wkts === 0 && batters.length >= 2) || (batterRuns + extrasRuns >= totalRuns);
  const basis = likelyCompleteBatterSum ? totalRuns : (batterRuns + extrasRuns);
  if (basis <= 0) return null;

  const runningRuns = Math.max(0, basis - foursRuns - sixesRuns - extrasRuns);
  const rawSegs = [
    { key: 'sixes', label: `6s (${sixes})`, runs: sixesRuns, color: '#f2c95d' },
    { key: 'fours', label: `4s (${fours})`, runs: foursRuns, color: '#38bdf8' },
    { key: 'running', label: '1s/2s/3s', runs: runningRuns, color: '#6366f1' },
    { key: 'extras', label: 'Extras', runs: extrasRuns, color: '#94a3b8' }
  ].filter(seg => seg.runs > 0);

  if (!rawSegs.length) return null;
  const sum = rawSegs.reduce((n, s) => n + s.runs, 0) || 1;
  const segments = rawSegs.map(seg => ({
    ...seg,
    pct: Number(((seg.runs / sum) * 100).toFixed(1))
  }));

  return {
    totalRuns: basis,
    partial: !likelyCompleteBatterSum,
    fours,
    sixes,
    foursRuns,
    sixesRuns,
    boundaryRuns,
    boundaryPct: Number(((boundaryRuns / sum) * 100).toFixed(1)),
    runningRuns,
    extrasRuns,
    segments
  };
}

/**
 * Extract real Top Batter and Best Bowler strictly from recorded match rows.
 */
export function computeTopPerformers(score) {
  if (!score || typeof score !== 'object') return { topBatter: null, topBowler: null };
  const allBatters = [];
  const allBowlers = [];
  const seenBat = new Set();
  const seenBowl = new Set();

  const pushBat = (b, team = '') => {
    if (!b?.name) return;
    const runs = Number(b.runs);
    if (!Number.isFinite(runs) || runs <= 0) return;
    const key = `${String(b.name).toLowerCase()}|${team.toLowerCase()}`;
    if (seenBat.has(key)) return;
    seenBat.add(key);
    const balls = Number(b.balls) || 0;
    const sr = balls > 0 ? (runs * 100) / balls : 0;
    allBatters.push({
      name: b.name,
      team,
      runs,
      balls,
      fours: Number(b.fours) || 0,
      sixes: Number(b.sixes) || 0,
      sr: balls > 0 ? sr.toFixed(1) : '—',
      notOut: /^not\s+out$/i.test(String(b.status || ''))
    });
  };

  const pushBowl = (bw, team = '') => {
    if (!bw?.name) return;
    const oversBalls = parseOversToBalls(bw.overs);
    if (!(oversBalls > 0)) return;
    const key = `${String(bw.name).toLowerCase()}|${team.toLowerCase()}`;
    if (seenBowl.has(key)) return;
    seenBowl.add(key);
    const wickets = Number(bw.wickets) || 0;
    const runs = Number(bw.runs) || 0;
    const econ = (runs * 6) / oversBalls;
    allBowlers.push({
      name: bw.name,
      team,
      overs: String(bw.overs),
      maidens: Number(bw.maidens) || 0,
      runs,
      wickets,
      econ: econ.toFixed(2),
      oversBalls
    });
  };

  for (const inn of score.inningsCards || []) {
    for (const b of inn.batting || []) pushBat(b, inn.team || '');
    for (const bw of inn.bowlers || []) pushBowl(bw, inn.bowling || '');
  }
  for (const b of score.batters || []) pushBat(b, score.batting || '');
  if (score.bowler) pushBowl(score.bowler, score.bowling || '');

  allBatters.sort((a, b) => b.runs - a.runs || Number(b.sr || 0) - Number(a.sr || 0) || a.balls - b.balls);
  allBowlers.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || b.oversBalls - a.oversBalls);

  return {
    topBatter: allBatters[0] || null,
    topBowler: allBowlers[0] || null
  };
}

/**
 * Live 2nd-innings chase win-probability estimator.
 * Strictly returns null when not an active 2nd-innings chase.
 */
export function computeWinProbability(score) {
  if (!score || score.status !== 'live') return null;
  const eq = calculateEquation(score);
  if (!eq.isChasing || !eq.target || eq.runsNeeded == null || eq.ballsLeft == null) return null;

  const chasingTeam = score.batting || 'Chasing';
  const defendingTeam = score.bowling || 'Defending';
  const wicketsLost = Math.min(10, Math.max(0, Number(score.wickets) || 0));
  const wicketsLeft = 10 - wicketsLost;
  const maxBalls = Math.max(6, (Number(eq.maxOvers) || 20) * 6);

  if (eq.runsNeeded <= 0) {
    return { chasingTeam, defendingTeam, chasingPct: 99, defendingPct: 1, label: `${chasingTeam} home` };
  }
  if (eq.ballsLeft <= 0 || wicketsLeft <= 0) {
    return { chasingTeam, defendingTeam, chasingPct: 1, defendingPct: 99, label: `${defendingTeam} on top` };
  }

  const parRpo = (eq.target * 6) / maxBalls;
  const reqRpo = (eq.runsNeeded * 6) / eq.ballsLeft;
  const rpoDiff = parRpo - reqRpo; // positive favors chaser
  const wktFactor = (wicketsLeft - 5) * 0.34;
  const progress = 1 - Math.min(1, eq.ballsLeft / maxBalls);
  const pressureScale = 0.42 + progress * 0.55;

  const z = rpoDiff * pressureScale + wktFactor;
  const rawPct = 100 / (1 + Math.exp(-z));
  const chasingPct = Math.round(Math.max(4, Math.min(96, rawPct)));
  const defendingPct = 100 - chasingPct;
  const label = Math.abs(chasingPct - 50) <= 7
    ? 'Balanced thriller'
    : chasingPct > 50
      ? `${chasingTeam} ahead`
      : `${defendingTeam} ahead`;

  return { chasingTeam, defendingTeam, chasingPct, defendingPct, label };
}

/**
 * Render a pure-SVG Manhattan Runs-Per-Over chart as a CSP-safe data URI.
 */
export function manhattanSvgUri(overSummary, { title = 'Runs Per Over' } = {}) {
  const overs = Array.isArray(overSummary) ? overSummary.filter(o => o && o.over != null).slice(-24) : [];
  if (overs.length < 2) return '';

  const W = 600, H = 176;
  const padL = 34, padR = 14, padT = 26, padB = 28;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxRuns = Math.max(12, ...overs.map(o => Number(o.runs) || 0));
  const stepX = chartW / overs.length;
  const barW = Math.max(8, Math.min(24, stepX * 0.62));

  const gridLines = [0, 0.5, 1].map(f => {
    const val = Math.round(maxRuns * f);
    const y = padT + chartH * (1 - f);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(164,206,238,0.14)" stroke-dasharray="${f === 0 ? '' : '3 4'}"/><text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" fill="#7e9fb9" font-size="9.5" font-family="system-ui,sans-serif" text-anchor="end">${val}</text>`;
  }).join('');

  const bars = overs.map((o, i) => {
    const r = Math.max(0, Number(o.runs) || 0);
    const w = Math.max(0, Number(o.wickets) || 0);
    const h = Math.max(2, (r / maxRuns) * chartH);
    const x = padL + i * stepX + (stepX - barW) / 2;
    const y = padT + chartH - h;
    const fill = w > 0 ? 'url(#mkBarWkt)' : r >= 12 ? 'url(#mkBarGold)' : 'url(#mkBarSky)';
    const wktDots = Array.from({ length: Math.min(3, w) }, (_, wi) =>
      `<circle cx="${(x + barW / 2).toFixed(1)}" cy="${Math.max(10, y - 6 - wi * 8).toFixed(1)}" r="3.6" fill="#ff345c" stroke="#081424" stroke-width="1.2"/>`
    ).join('');
    const showLbl = overs.length <= 14 || i % 2 === 0 || i === overs.length - 1;
    const lbl = showLbl ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 9}" fill="#8eb0cc" font-size="9" font-family="system-ui,sans-serif" text-anchor="middle">${escXml(o.over)}</text>` : '';
    const rLbl = r >= 8 && overs.length <= 16 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - (w > 0 ? 13 : 4)).toFixed(1)}" fill="#e6f4ff" font-size="8.5" font-weight="700" font-family="system-ui,sans-serif" text-anchor="middle">${r}</text>` : '';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3.5" fill="${fill}"/>${rLbl}${wktDots}${lbl}`;
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <defs>
      <linearGradient id="mkBarSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#42c5ff"/><stop offset="100%" stop-color="#0a68eb"/></linearGradient>
      <linearGradient id="mkBarGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fae08d"/><stop offset="100%" stop-color="#c48d1e"/></linearGradient>
      <linearGradient id="mkBarWkt" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff5c7c"/><stop offset="100%" stop-color="#c80e34"/></linearGradient>
    </defs>
    <rect width="${W}" height="${H}" rx="12" fill="#06101e"/>
    <text x="${padL}" y="15" fill="#efd07a" font-size="9.5" font-weight="800" letter-spacing="1.4" font-family="system-ui,sans-serif">${escXml(title.toUpperCase())}</text>
    ${gridLines}${bars}
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateText(ctx, text, maxWidth) {
  const s = String(text || '');
  if (ctx.measureText(s).width <= maxWidth) return s;
  let out = s;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
  return out + '…';
}

function teamInitials(name) {
  const words = String(name || 'CC').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name || 'CC').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CC';
}

/**
 * Build a crisp, ready-to-paste WhatsApp / Group Chat match report from real match data.
 */
export function formatWhatsAppReport(score, { league = 'FWCWL', formatToss = s => s, matchUrl = '' } = {}) {
  if (!score) return '';
  const eq = calculateEquation(score);
  const { topBatter, topBowler } = computeTopPerformers(score);
  const header = score.status === 'live'
    ? `🔴 *LIVE · ${score.series || league}*`
    : score.status === 'complete'
      ? `🏆 *FINAL RESULT · ${score.series || league}*`
      : `📅 *UPCOMING · ${score.series || league}*`;

  const lines = [header];
  if (score.ground) lines.push(`📍 ${score.ground}${score.totalOvers ? ` · ${score.totalOvers} Overs` : ''}`);
  lines.push('');

  if (Array.isArray(score.teams) && score.teams.length >= 2) {
    score.teams.slice(0, 2).forEach((t, idx) => {
      const batted = idx === 0
        ? (t.runs !== '' && t.runs != null && score.status !== 'scheduled')
        : (score.status !== 'scheduled' && (Number(t.runs) > 0 || Number(t.wickets) > 0 || parseOversToBalls(t.overs) > 0));
      const cleanRr = t.runRate && /^\d+(?:\.\d{1,2})?$/.test(String(t.runRate)) ? t.runRate : '';
      lines.push(`🏏 *${t.name}*: ${batted ? `*${t.runs}/${t.wickets ?? 0}* (${t.overs ?? '—'} ov${cleanRr ? ` · RR ${cleanRr}` : ''})` : 'Yet to bat'}`);
    });
  } else {
    lines.push(`🏏 *${score.batting || 'Team A'}*: *${score.runs}/${score.wickets}* (${score.overs} ov)`);
  }

  if (score.result) lines.push(`\n✨ *${score.result}*`);
  else if (eq.isChasing && eq.runsNeeded != null) lines.push(`\n⚡ ${score.batting} need *${eq.runsNeeded}* runs from *${eq.ballsLeft}* balls (Target ${eq.target})`);
  if (score.stats?.playerOfMatch) lines.push(`⭐ Player of the Match: *${score.stats.playerOfMatch}*`);
  if (topBatter) lines.push(`🔥 Top Batter: ${topBatter.name} — ${topBatter.runs}${topBatter.notOut ? '*' : ''} (${topBatter.balls}b, SR ${topBatter.sr})`);
  if (topBowler) lines.push(`🎯 Best Bowler: ${topBowler.name} — ${topBowler.wickets}/${topBowler.runs} (${topBowler.overs} ov, ECO ${topBowler.econ})`);
  if (score.stats?.toss) lines.push(`🪙 Toss: ${formatToss(score.stats.toss)}`);
  if (score.stats?.liveYouTubeLink) lines.push(`▶ Watch: ${score.stats.liveYouTubeLink}`);
  if (matchUrl) lines.push(`🔗 Scorecard: ${matchUrl}`);
  lines.push(`\n— MK97 Cricket Live Studio · Match #${score.matchId}`);
  return lines.join('\n');
}

/**
 * Render a broadcast-grade PNG match card for WhatsApp / Instagram sharing.
 * Supports 'square' (1080x1080 Feed/WhatsApp) and 'story' (1080x1920 Vertical Story/Status).
 * Pure client-side Canvas; zero uploads.
 */
export async function renderMatchShareCardPng(score, { league = 'FWCWL', formatToss = s => s, format = 'square' } = {}) {
  if (!score || typeof document === 'undefined') throw new Error('Match card export requires a loaded match in the browser.');
  const isStory = format === 'story';
  const W = 1080, H = isStory ? 1920 : 1080;
  const offsetY = isStory ? 340 : 0;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // 1. Deep Obsidian Broadcast Backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#040a15');
  bg.addColorStop(0.5, '#071428');
  bg.addColorStop(1, '#030812');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Ambient Sapphire & Champagne Gold Glows
  const glow1 = ctx.createRadialGradient(W * 0.5, 110, 40, W * 0.5, 110, 560);
  glow1.addColorStop(0, 'rgba(20, 132, 255, 0.28)');
  glow1.addColorStop(1, 'rgba(20, 132, 255, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.85, H * 0.88, 30, W * 0.85, H * 0.88, 440);
  glow2.addColorStop(0, 'rgba(242, 201, 93, 0.16)');
  glow2.addColorStop(1, 'rgba(242, 201, 93, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // Subtle Concentric Stadium Arcs
  ctx.strokeStyle = 'rgba(242, 201, 93, 0.08)';
  ctx.lineWidth = 2;
  for (const r of [240, 380, 520]) {
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.45, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Outer Frame Border
  roundRect(ctx, 36, 36, W - 72, H - 72, 38);
  ctx.strokeStyle = 'rgba(186, 220, 248, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Specular Gold Hairline
  const topLine = ctx.createLinearGradient(180, 36, W - 180, 36);
  topLine.addColorStop(0, 'rgba(66,197,255,0)');
  topLine.addColorStop(0.3, 'rgba(66,197,255,0.7)');
  topLine.addColorStop(0.5, 'rgba(242,201,93,0.95)');
  topLine.addColorStop(0.7, 'rgba(66,197,255,0.7)');
  topLine.addColorStop(1, 'rgba(66,197,255,0)');
  ctx.strokeStyle = topLine;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(180, 37);
  ctx.lineTo(W - 180, 37);
  ctx.stroke();

  // 2. Header Brand & Status Pill
  ctx.fillStyle = '#efd07a';
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('MK97 CRICKET LIVE STUDIO', 84, 114 + offsetY);

  const statusText = score.status === 'live' ? '● LIVE' : score.status === 'complete' ? 'FINAL RESULT' : 'UPCOMING';
  const badgeW = 216, badgeH = 48, badgeX = W - 84 - badgeW, badgeY = 82 + offsetY;
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 24);
  ctx.fillStyle = score.status === 'live' ? '#df153c' : score.status === 'complete' ? 'rgba(242,201,93,0.20)' : 'rgba(66,197,255,0.18)';
  ctx.fill();
  ctx.strokeStyle = score.status === 'live' ? '#ff8aa2' : score.status === 'complete' ? 'rgba(242,201,93,0.65)' : 'rgba(66,197,255,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = score.status === 'complete' ? '#ffea9e' : '#ffffff';
  ctx.font = '800 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(statusText, badgeX + badgeW / 2, badgeY + 31);
  ctx.textAlign = 'left';

  // Series & Venue Subheader
  const metaLine = [score.series || league, score.totalOvers ? `${score.totalOvers} Overs` : '', score.ground].filter(Boolean).join('  ·  ');
  ctx.fillStyle = '#97b8d6';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(truncateText(ctx, metaLine || `${league} · Match #${score.matchId}`, W - 168), 84, 162 + offsetY);

  // 3. Team Score Cards
  const teams = Array.isArray(score.teams) && score.teams.length >= 2
    ? score.teams.slice(0, 2)
    : [
        { name: score.batting || 'Team A', code: teamInitials(score.batting), runs: score.runs, wickets: score.wickets, overs: score.overs, runRate: score.runRate },
        { name: score.bowling || 'Team B', code: teamInitials(score.bowling), runs: '', wickets: '', overs: '', runRate: '' }
      ];

  const cardYStart = 212 + offsetY;
  const cardH = 166;
  const cardGap = 24;
  const resLow = String(score.result || '').toLowerCase();

  teams.forEach((t, idx) => {
    const cy = cardYStart + idx * (cardH + cardGap);
    const isWinner = score.status === 'complete' && resLow.includes('won') && (resLow.startsWith(String(t.name || '').toLowerCase()) || resLow.startsWith(String(t.code || '').toLowerCase()));

    roundRect(ctx, 84, cy, W - 168, cardH, 26);
    const cGrad = ctx.createLinearGradient(84, cy, W - 84, cy + cardH);
    cGrad.addColorStop(0, isWinner ? 'rgba(26, 48, 82, 0.94)' : 'rgba(13, 27, 48, 0.90)');
    cGrad.addColorStop(1, 'rgba(6, 14, 28, 0.96)');
    ctx.fillStyle = cGrad;
    ctx.fill();
    ctx.strokeStyle = isWinner ? 'rgba(242, 201, 93, 0.62)' : 'rgba(180, 214, 248, 0.16)';
    ctx.lineWidth = isWinner ? 2.5 : 1.5;
    ctx.stroke();

    // Team Monogram Crest
    const crestX = 152, crestY = cy + cardH / 2;
    ctx.beginPath();
    ctx.arc(crestX, crestY, 44, 0, Math.PI * 2);
    const crestGrad = ctx.createLinearGradient(crestX - 44, crestY - 44, crestX + 44, crestY + 44);
    if (idx === 0) {
      crestGrad.addColorStop(0, '#2ea8ff');
      crestGrad.addColorStop(1, '#0847a8');
    } else {
      crestGrad.addColorStop(0, '#f2c95d');
      crestGrad.addColorStop(1, '#b87d14');
    }
    ctx.fillStyle = crestGrad;
    ctx.fill();
    ctx.fillStyle = idx === 0 ? '#ffffff' : '#081220';
    ctx.font = '900 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(t.code || teamInitials(t.name)).slice(0, 3).toUpperCase(), crestX, crestY + 10);
    ctx.textAlign = 'left';

    // Team Name
    ctx.fillStyle = '#f5f9fd';
    ctx.font = '800 34px system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(ctx, t.name || 'Team', 430), 220, cy + (isWinner ? 76 : 92));
    if (isWinner) {
      ctx.fillStyle = '#fae08a';
      ctx.font = '800 20px system-ui, -apple-system, sans-serif';
      ctx.fillText('★ MATCH WINNER', 220, cy + 114);
    }

    // Score & Overs
    const hasScore = idx === 0
      ? (t.runs !== '' && t.runs != null && score.status !== 'scheduled')
      : (score.status !== 'scheduled' && (Number(t.runs) > 0 || Number(t.wickets) > 0 || parseOversToBalls(t.overs) > 0));
    const cleanRr = t.runRate && /^\d+(?:\.\d{1,2})?$/.test(String(t.runRate)) ? t.runRate : '';
    ctx.textAlign = 'right';
    ctx.fillStyle = isWinner ? '#fae08a' : '#ffffff';
    ctx.font = hasScore ? '900 52px system-ui, -apple-system, sans-serif' : '700 32px system-ui, -apple-system, sans-serif';
    ctx.fillText(hasScore ? `${t.runs}/${t.wickets ?? 0}` : (score.status === 'scheduled' ? 'TBA' : 'Yet to bat'), W - 118, cy + 84);
    if (hasScore) {
      ctx.fillStyle = '#9bc0de';
      ctx.font = '700 23px system-ui, -apple-system, sans-serif';
      ctx.fillText(`(${t.overs ?? '—'} ov${cleanRr ? ` · RR ${cleanRr}` : ''})`, W - 118, cy + 124);
    }
    ctx.textAlign = 'left';
  });

  // 4. Headline / Result Ribbon
  const eq = calculateEquation(score);
  const headline = score.result || (eq.isChasing && eq.runsNeeded != null ? `${score.batting} need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls (Target ${eq.target})` : (formatToss(score.stats?.toss) || `Match #${score.matchId} · ${league}`));
  const ribY = 594 + offsetY, ribH = 88;
  roundRect(ctx, 84, ribY, W - 168, ribH, 22);
  ctx.fillStyle = score.status === 'live' ? 'rgba(223, 21, 60, 0.20)' : 'rgba(242, 201, 93, 0.14)';
  ctx.fill();
  ctx.strokeStyle = score.status === 'live' ? 'rgba(255, 110, 140, 0.48)' : 'rgba(242, 201, 93, 0.44)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = score.status === 'live' ? '#ffd6df' : '#ffea9e';
  ctx.font = '800 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(truncateText(ctx, (score.status === 'complete' ? '★  ' : '') + headline, W - 216), W / 2, ribY + 54);
  ctx.textAlign = 'left';

  // 5. Top Performers & PoM Strip
  const { topBatter, topBowler } = computeTopPerformers(score);
  const cards = [];
  if (score.stats?.playerOfMatch) cards.push({ kicker: 'PLAYER OF THE MATCH', name: score.stats.playerOfMatch, detail: 'Match MVP' });
  if (topBatter) cards.push({ kicker: 'TOP BATTER', name: topBatter.name, detail: `${topBatter.runs}${topBatter.notOut ? '*' : ''} (${topBatter.balls}b · SR ${topBatter.sr})` });
  if (topBowler) cards.push({ kicker: 'BEST BOWLER', name: topBowler.name, detail: `${topBowler.wickets}/${topBowler.runs} (${topBowler.overs} ov · ECO ${topBowler.econ})` });

  const perfY = 716 + offsetY;
  const shown = cards.slice(0, 2);
  if (shown.length) {
    const colW = shown.length === 2 ? (W - 168 - 22) / 2 : (W - 168);
    shown.forEach((item, i) => {
      const px = 84 + i * (colW + 22);
      roundRect(ctx, px, perfY, colW, 156, 22);
      ctx.fillStyle = 'rgba(10, 22, 40, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(180, 214, 248, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = i === 0 ? '#efd07a' : '#7cd4ff';
      ctx.font = '800 17px system-ui, -apple-system, sans-serif';
      ctx.fillText(item.kicker, px + 26, perfY + 42);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateText(ctx, item.name, colW - 52), px + 26, perfY + 88);
      ctx.fillStyle = '#a8c6e0';
      ctx.font = '700 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateText(ctx, item.detail, colW - 52), px + 26, perfY + 126);
    });
  }

  // Extra Story-mode toss & CTA pill
  if (isStory && score.stats?.toss) {
    const tossY = perfY + 196;
    roundRect(ctx, 84, tossY, W - 168, 72, 20);
    ctx.fillStyle = 'rgba(12, 26, 48, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 214, 248, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#a8c6e0';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(ctx, `Toss: ${formatToss(score.stats.toss)}`, W - 210), W / 2, tossY + 44);
    ctx.textAlign = 'left';
  }

  // 6. Footer Stamp
  ctx.fillStyle = 'rgba(164, 206, 238, 0.56)';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Match #${score.matchId}  ·  ${league}  ·  CricClubs Live Sync`, 84, H - 84);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#efd07a';
  ctx.font = '800 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('MK97 · BOUNDARY.LIVE', W - 84, H - 84);
  ctx.textAlign = 'left';

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode match card image.'));
    }, 'image/png');
  });
}
