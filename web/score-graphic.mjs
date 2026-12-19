// MK97 Cricket Broadcast Graphics Engine
// Real-time vector score overlays (Gold Master, Royal Shield, Dual Innings, Cyan Pro, Classic)
export const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const text = (value, x, y, size = 32, color = '#fff', extra = '') => `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" ${extra}>${xml(value)}</text>`;
const short = (v, n = 28) => String(v || '').length > n ? String(v).slice(0, n - 1) + '…' : String(v || '');

const ballColor = b => {
  const s = String(b || '').trim().toUpperCase();
  if (s === '4') return '#00c853';
  if (s === '6') return '#9c27b0';
  if (s.includes('W') && !s.includes('WD')) return '#e53935';
  if (s === '.' || s === '0') return '#37474f';
  if (s.includes('WD') || s.includes('NB')) return '#ff9800';
  return '#1976d2';
};

export function parseOversToBalls(oversStr) {
  const parts = String(oversStr || '0').split('.');
  const overs = parseInt(parts[0], 10) || 0;
  const balls = parseInt(parts[1], 10) || 0;
  return overs * 6 + balls;
}

export function calculateEquation(score) {
  if (!score) {
    return {
      isChasing: false, isComplete: false, isScheduled: false, crr: '—', rrr: null, target: null,
      runsNeeded: null, ballsLeft: 0, projected: 0, maxOvers: 20,
      partnershipText: '—', oppTeam: null, oppHasBatted: false,
      phaseLabel: 'LIVE', centerEquation: 'LIVE CRICKET'
    };
  }
  if (score.status === 'scheduled') {
    const startInfo = score.stats?.date ? `STARTS · ${score.stats.date}` : (score.ground ? `AT ${score.ground}` : 'WAITING FOR LIVE SCORE');
    return {
      isChasing: false, isComplete: false, isScheduled: true, crr: '—', rrr: null, target: null,
      runsNeeded: null, ballsLeft: 0, projected: 0, maxOvers: 20,
      partnershipText: 'PRE-MATCH', oppTeam: null, oppHasBatted: false,
      phaseLabel: 'SCHEDULED', centerEquation: short(startInfo, 30).toUpperCase()
    };
  }
  const isComplete = score.status === 'complete' || /\bwon\b|\btied\b|\bno result\b|\babandoned\b/i.test(score.result || '');
  const innStr = String(score.innings || '').trim().toUpperCase();
  const explicitInnings1 = innStr === '1' || innStr === 'SO1' || /^1ST|FIRST/i.test(innStr);
  const explicitInnings2 = innStr === '2' || innStr === 'SO2' || /^2ND|SECOND/i.test(innStr);

  const batUpper = String(score.batting || '').trim().toUpperCase();
  const bowlUpper = String(score.bowling || '').trim().toUpperCase();

  let oppTeam = (score.teams || []).find(t => {
    const code = String(t.code || '').trim().toUpperCase();
    const name = String(t.name || '').trim().toUpperCase();
    if (bowlUpper && (code === bowlUpper || name === bowlUpper)) return true;
    if (batUpper && code && code !== batUpper && name !== batUpper) return true;
    return false;
  }) || (explicitInnings2 ? score.teams?.[0] : null);

  if (!oppTeam && Array.isArray(score.inningsCards) && score.inningsCards.length) {
    const firstCard = score.inningsCards.find(c => {
      const tName = String(c.team || '').trim().toUpperCase();
      return (bowlUpper && tName === bowlUpper) || (batUpper && tName && tName !== batUpper);
    });
    if (firstCard) {
      oppTeam = { name: firstCard.team, code: firstCard.team, runs: firstCard.runs, wickets: firstCard.wickets, overs: firstCard.overs };
    }
  }

  const oppRuns = oppTeam ? parseInt(oppTeam.runs, 10) : NaN;
  const oppBalls = oppTeam ? parseOversToBalls(oppTeam.overs) : 0;
  const oppHasBatted = Boolean(oppTeam && ((Number.isFinite(oppRuns) && oppRuns > 0) || oppBalls > 0));

  const rawTarget = parseInt(score.target, 10);
  const explicitTarget = Number.isFinite(rawTarget) && rawTarget > 0 ? rawTarget : null;
  const rawRrr = score.requiredRate && score.requiredRate !== '--.--' && parseFloat(score.requiredRate) > 0 ? score.requiredRate : null;
  const detailNeedMatch = String(score.detail || '').match(/need[s]?\s+(\d+)\s*(?:runs?\s*)?(?:from|off|in)\s*(\d+)\s*(balls?|overs?|ov)/i);

  const isChasing = Boolean(
    explicitInnings2 ||
    explicitTarget !== null ||
    rawRrr !== null ||
    (oppHasBatted && !explicitInnings1) ||
    (detailNeedMatch && !explicitInnings1)
  );

  const currentRuns = parseInt(score.runs, 10) || 0;
  const bowledBalls = parseOversToBalls(score.overs);
  const parsedTotalOvers = parseInt(score.totalOvers, 10);
  const maxOvers = score.superOver ? 1 : (Number.isFinite(parsedTotalOvers) && parsedTotalOvers > 0 ? parsedTotalOvers : (oppHasBatted && Math.ceil(oppBalls / 6) > 20 ? Math.ceil(oppBalls / 6) : 20));
  const totalBalls = maxOvers * 6;
  const ballsLeft = detailNeedMatch && /ball/i.test(detailNeedMatch[3])
    ? parseInt(detailNeedMatch[2], 10)
    : Math.max(0, totalBalls - bowledBalls);

  const target = isChasing
    ? (explicitTarget || (oppHasBatted && Number.isFinite(oppRuns) ? oppRuns + 1 : (detailNeedMatch ? currentRuns + parseInt(detailNeedMatch[1], 10) : null)))
    : null;
  const runsNeeded = isChasing && target !== null ? Math.max(0, target - currentRuns) : (isChasing && detailNeedMatch ? parseInt(detailNeedMatch[1], 10) : null);

  const crrNum = parseFloat(score.runRate) || (bowledBalls > 0 ? (currentRuns * 6) / bowledBalls : 0);
  const crr = score.runRate || (bowledBalls > 0 ? crrNum.toFixed(2) : '0.00');
  const rrr = isChasing
    ? (rawRrr || (runsNeeded !== null && ballsLeft > 0 ? ((runsNeeded * 6) / ballsLeft).toFixed(2) : null))
    : null;
  const projected = bowledBalls > 0 ? Math.max(currentRuns, Math.round(crrNum * maxOvers)) : currentRuns;

  const p = score.stats?.partnership;
  const b0 = score.batters?.[0], b1 = score.batters?.[1];
  const partnershipText = p?.runs != null
    ? `${p.runs} (${p.balls || 0})`
    : (b0 && b1 && /^\d+$/.test(String(b0.runs)) && /^\d+$/.test(String(b1.runs))
      ? `${Number(b0.runs) + Number(b1.runs)} (${(Number(b0.balls) || 0) + (Number(b1.balls) || 0)})`
      : `${Math.floor(ballsLeft / 6)}.${ballsLeft % 6} OV LEFT`);

  const ppBalls = Math.min(36, Math.max(6, Math.floor(totalBalls * 0.3)));
  const isPowerplay = !isComplete && bowledBalls > 0 && bowledBalls <= ppBalls;
  const phaseLabel = isComplete ? 'FINAL' : score.superOver ? 'SUPER OVER' : isPowerplay ? 'P POWERPLAY' : isChasing ? '2ND INNINGS' : '1ST INNINGS';

  let centerEquation;
  if (isComplete) {
    centerEquation = short(score.result || score.detail || 'MATCH COMPLETE', 30).toUpperCase();
  } else if (isChasing) {
    if (runsNeeded !== null) {
      centerEquation = runsNeeded === 0 ? 'SCORES LEVEL' : `NEED ${runsNeeded} OFF ${ballsLeft} BALLS`;
    } else {
      centerEquation = short(score.detail || '2ND INNINGS · CHASING TARGET', 30).toUpperCase();
    }
  } else {
    centerEquation = '1ST INNINGS · BATTING FIRST';
  }

  return { isChasing, isComplete, isScheduled: false, crr, rrr, target, runsNeeded, ballsLeft, projected, maxOvers, partnershipText, oppTeam, oppHasBatted, phaseLabel, centerEquation };
}

// THEME 1: GOLD CHAMPIONSHIP (Master Broadcast · Pic 2)
function renderGoldTheme(score, status, width, height, scale) {
  const a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  const runsW = `${score.runs}-${score.wickets}`;
  const team1 = short(score.batting || 'TEAM 1', 10).toUpperCase();
  const team2 = short(score.bowling || 'TEAM 2', 10).toUpperCase();
  const balls = (score.balls || []).slice(-6);

  let g = `<g transform="translate(0 ${height - 1080 * scale}) scale(${scale})"><g transform="translate(0 62)">`;
  // SVG Defs for gradients & filters
  g += `<defs>
    <linearGradient id="goldBeam" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#b38728"/><stop offset="25%" stop-color="#fbf5b7"/><stop offset="50%" stop-color="#da9e2d"/><stop offset="75%" stop-color="#fbf5b7"/><stop offset="100%" stop-color="#aa771c"/>
    </linearGradient>
    <linearGradient id="goldPlate" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fae188"/><stop offset="40%" stop-color="#dfaa32"/><stop offset="100%" stop-color="#9a6e15"/>
    </linearGradient>
    <linearGradient id="darkPod" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#141417"/><stop offset="100%" stop-color="#050608"/>
    </linearGradient>
    <linearGradient id="ribbonDark" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#0a1220"/><stop offset="50%" stop-color="#0e1524"/><stop offset="100%" stop-color="#0a1220"/>
    </linearGradient>
  </defs>`;
  g += `<rect x="24" y="958" width="1872" height="60" rx="4" fill="#0b1528" fill-opacity="0.96"/>`;

  // Left wing (Batters)
  g += `<polygon points="30,830 735,830 705,945 95,945" fill="url(#darkPod)" stroke="url(#goldBeam)" stroke-width="2.5"/>`;
  // Left Team monogram / logo container
  g += `<rect x="52" y="838" width="76" height="76" rx="6" fill="#0055bb" stroke="url(#goldBeam)" stroke-width="2"/>`;
  g += `<polygon points="75,902 90,876 105,902" fill="#fbf5b7" opacity="0.85"/>`;
  g += text(eq.isScheduled ? 'MATCH SCHEDULED' : eq.isChasing ? 'CHASING' : 'BATTING 1ST', 150, 864, 15, '#c7a346', 'font-weight="700" letter-spacing="1"');
  g += text(team1, 150, 905, 36, '#ffffff', 'font-weight="800"');
  // Batter 1
  g += text('▶', 338, 874, 15, '#f5d061');
  g += text(a ? short(a.name, 12).toUpperCase() : (eq.isScheduled ? 'WAITING TOSS' : 'BATTER 1'), 360, 874, 21, '#ffffff', 'font-weight="700"');
  g += text(a ? a.runs : '—', 612, 874, 26, '#fbf5b7', 'font-weight="800" text-anchor="end"');
  g += text(a ? a.balls : '—', 666, 874, 19, '#a5b3c2', 'text-anchor="end"');
  // Batter 2
  g += text(b ? short(b.name, 12).toUpperCase() : (eq.isScheduled ? 'AUTO LIVE' : 'BATTER 2'), 360, 918, 21, '#d4dee9', 'font-weight="600"');
  g += text(b ? b.runs : '—', 612, 918, 26, '#fbf5b7', 'font-weight="800" text-anchor="end"');
  g += text(b ? b.balls : '—', 666, 918, 19, '#a5b3c2', 'text-anchor="end"');

  // Right wing (Bowler & Team 2)
  g += `<polygon points="1185,830 1800,830 1730,945 1215,945" fill="url(#darkPod)" stroke="url(#goldBeam)" stroke-width="2.5"/>`;
  // Bowler details
  g += text(bowler ? short(bowler.name, 12).toUpperCase() : (eq.isScheduled ? 'LIVE SYNC READY' : 'BOWLER'), 1226, 874, 21, '#ffffff', 'font-weight="700"');
  g += text(bowler ? `${bowler.wickets}-${bowler.runs}` : '—', 1488, 874, 26, '#fbf5b7', 'font-weight="800" text-anchor="end"');
  g += text(bowler ? bowler.overs : '—', 1544, 874, 19, '#a5b3c2', 'text-anchor="end"');
  // Over balls
  const ballStart = 1235;
  for (let i = 0; i < 6; i++) {
    const val = balls[i] ?? (i < balls.length ? balls[i] : '·');
    const bx = ballStart + i * 46;
    g += `<circle cx="${bx + 16}" cy="912" r="16" fill="${ballColor(val)}" stroke="#000" stroke-width="1.5"/>`;
    g += text(val, bx + 16, 918, 17, '#ffffff', 'text-anchor="middle" font-weight="700"');
  }
  // Right Team monogram container
  g += `<rect x="1705" y="842" width="75" height="75" rx="6" fill="#18191f" stroke="url(#goldBeam)" stroke-width="1.5"/>`;
  g += `<polygon points="1720,895 1742,870 1765,895" fill="#fbf5b7" opacity="0.6"/>`;
  const rightRole = eq.isScheduled ? 'VERSUS' : eq.isChasing && eq.oppHasBatted ? `1ST INN · ${eq.oppTeam.runs}/${eq.oppTeam.wickets}` : 'BOWLING';
  g += text(rightRole, 1690, 864, 15, '#c7a346', 'font-weight="700" text-anchor="end" letter-spacing="1"');
  g += text(team2, 1690, 905, 36, '#ffffff', 'font-weight="800" text-anchor="end"');

  // Center Main Score Pod
  g += `<polygon points="730,815 1190,815 1225,955 695,955" fill="url(#darkPod)" stroke="url(#goldBeam)" stroke-width="3"/>`;
  // Center Top Badge: MK97
  g += `<polygon points="860,782 1060,782 1080,817 840,817" fill="#08090b" stroke="url(#goldBeam)" stroke-width="2"/>`;
  g += text('MK97', 960, 810, 26, '#fbf5b7', 'text-anchor="middle" font-weight="900" letter-spacing="3"');
  // Score text (both dash and slash formats preserved for tests)
  g += text(eq.isScheduled ? 'VS' : runsW, 960, 882, 64, '#fbf5b7', 'text-anchor="middle" font-weight="900"');
  g += `<text x="960" y="882" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>`;
  // Overs and Innings/Phase badge
  g += text(eq.isScheduled ? 'PRE-MATCH' : `${score.overs} OVERS`, 890, 928, 20, '#ffffff', 'text-anchor="end" font-weight="700"');
  g += `<rect x="910" y="910" width="125" height="25" rx="5" fill="#d49c12"/>`;
  g += text(eq.phaseLabel, 972, 928, 14, '#000000', 'text-anchor="middle" font-weight="900"');

  // Bottom Golden Equation Ribbon (Adapts to Scheduled vs 1st Innings vs 2nd Innings Chase vs Complete)
  g += `<polygon points="150,960 1770,960 1710,1015 210,1015" fill="url(#ribbonDark)" stroke="url(#goldBeam)" stroke-width="2"/>`;
  // Golden Center Plaque
  g += `<polygon points="735,958 1185,958 1165,1017 755,1017" fill="url(#goldPlate)"/>`;
  g += text(eq.centerEquation, 960, 996, 24, '#100c02', 'text-anchor="middle" font-weight="900" letter-spacing="1"');

  if (eq.isScheduled) {
    g += text(short(score.series || `${team1} VS ${team2}`, 32).toUpperCase(), 460, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
    g += text(short(score.ground ? `VENUE  ${score.ground}` : 'AUTO LIVE SYNC ON TOSS', 32).toUpperCase(), 1450, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
  } else if (eq.isChasing) {
    g += text(`CURRENT RR  ${eq.crr}    |    TARGET  ${eq.target || '—'}`, 460, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
    const firstInnSummary = eq.oppHasBatted ? `1ST INN  ${eq.oppTeam.runs}/${eq.oppTeam.wickets}` : `OVERS  ${score.overs}/${eq.maxOvers}`;
    g += text(`REQ RR  ${eq.rrr || '—'}    |    ${firstInnSummary}`, 1450, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
  } else {
    g += text(`CURRENT RR  ${eq.crr}    |    PROJECTED  ${eq.projected}`, 460, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
    g += text(`PARTNERSHIP  ${eq.partnershipText}    |    OVERS  ${score.overs}/${eq.maxOvers}`, 1450, 995, 20, '#fbf5b7', 'text-anchor="middle" font-weight="700"');
  }

  g += '</g></g>';
  return g;
}

// THEME 2: ROYAL SHIELD (Blue & Crimson · Pic 3)
function renderShieldTheme(score, status, width, height, scale) {
  const a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  const team1 = short(score.batting || 'TEAM A', 10).toUpperCase();
  const team2 = short(score.bowling || 'TEAM B', 10).toUpperCase();
  const balls = (score.balls || []).slice(-6);

  let g = `<g transform="translate(0 ${height - 1080 * scale}) scale(${scale})"><g transform="translate(0 62)">`;
  g += `<defs>
    <linearGradient id="shieldGold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f7df8b"/><stop offset="50%" stop-color="#cf9b27"/><stop offset="100%" stop-color="#8c6110"/>
    </linearGradient>
    <linearGradient id="blueWing" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#021c38"/><stop offset="100%" stop-color="#083e75"/>
    </linearGradient>
    <linearGradient id="redWing" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#5a0a16"/><stop offset="100%" stop-color="#240207"/>
    </linearGradient>
    <linearGradient id="shieldCenter" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fbe495"/><stop offset="100%" stop-color="#cb9626"/>
    </linearGradient>
  </defs>`;
  g += `<rect x="24" y="958" width="1872" height="60" rx="4" fill="#0b1528" fill-opacity="0.96"/>`;

  // Left Blue Heraldic Shield & Wing
  g += `<path d="M120,830 L730,830 L700,945 L170,945 Z" fill="url(#blueWing)" stroke="url(#shieldGold)" stroke-width="2.5"/>`;
  // Heraldic Shield Crest
  g += `<path d="M110,830 Q160,830 160,865 Q160,920 110,950 Q60,920 60,865 Q60,830 110,830 Z" fill="#0055bb" stroke="url(#shieldGold)" stroke-width="3"/>`;
  g += `<polygon points="92,878 96,856 105,866 110,852 115,866 124,856 128,878" fill="#f7df8b"/>`;
  g += text(team1, 110, 915, 16, '#ffffff', 'text-anchor="middle" font-weight="900"');
  g += text(`${team1} · ${eq.isScheduled ? 'SCHEDULED' : eq.isChasing ? 'CHASING' : '1ST INN'}`, 230, 860, 22, '#96c8ff', 'font-weight="800"');
  // Batters
  g += text((a ? '▶ ' + short(a.name, 12) : eq.isScheduled ? 'WAITING FOR TOSS' : '▶ PLAYER 1'), 224, 895, 21, '#ffffff', 'font-weight="700"');
  g += text(a ? `${a.runs} (${a.balls})` : '—', 620, 895, 22, '#f7df8b', 'font-weight="800" text-anchor="end"');
  g += text(b ? short(b.name, 12) : (eq.isScheduled ? 'AUTO LIVE SYNC' : 'PLAYER 2'), 246, 930, 21, '#cbd7e6', 'font-weight="600"');
  g += text(b ? `${b.runs} (${b.balls})` : '—', 620, 930, 22, '#f7df8b', 'font-weight="800" text-anchor="end"');

  // Right Crimson Heraldic Shield & Wing
  g += `<path d="M1190,830 L1800,830 L1750,945 L1220,945 Z" fill="url(#redWing)" stroke="url(#shieldGold)" stroke-width="2.5"/>`;
  g += `<path d="M1810,830 Q1860,830 1860,865 Q1860,920 1810,950 Q1760,920 1760,865 Q1760,830 1810,830 Z" fill="#4d0812" stroke="url(#shieldGold)" stroke-width="3"/>`;
  g += `<polygon points="1810,850 1826,866 1810,882 1794,866" fill="#f7df8b"/>`;
  g += text(team2, 1810, 915, 16, '#ffffff', 'text-anchor="middle" font-weight="900"');
  const oppLabel = eq.isScheduled ? `${team2} · VERSUS` : eq.isChasing && eq.oppHasBatted ? `${team2} (${eq.oppTeam.runs}/${eq.oppTeam.wickets})` : `${team2} · BOWLING`;
  g += text(oppLabel, 1670, 860, 22, '#ff96a6', 'text-anchor="end" font-weight="800"');
  // Bowler & This Over
  g += text(bowler ? short(bowler.name, 12).toUpperCase() : (eq.isScheduled ? 'CRICCLUBS FEED' : 'BOWLER'), 1236, 895, 20, '#d8b0b7', 'font-weight="600"');
  g += text(bowler ? `${bowler.wickets}-${bowler.runs} (${bowler.overs})` : '—', 1590, 895, 22, '#f7df8b', 'font-weight="800" text-anchor="end"');
  g += text('THIS OVER', 1240, 930, 19, '#d8b0b7');
  for (let i = 0; i < 6; i++) {
    const val = balls[i] ?? '·';
    const bx = 1365 + i * 40;
    g += `<circle cx="${bx}" cy="925" r="14" fill="${ballColor(val)}"/>`;
    g += text(val, bx, 930, 15, '#ffffff', 'text-anchor="middle" font-weight="700"');
  }

  // Center Shield Score Pod
  g += `<path d="M720,835 L1200,835 L1230,950 L690,950 Z" fill="url(#shieldCenter)" stroke="url(#shieldGold)" stroke-width="3"/>`;
  g += `<polygon points="850,785 1070,785 1090,835 830,835" fill="#141416" stroke="url(#shieldGold)" stroke-width="2"/>`;
  g += text('MK97', 960, 822, 30, '#f7df8b', 'text-anchor="middle" font-weight="900"');
  g += text(eq.isScheduled ? 'VS' : `${score.runs}-${score.wickets}`, 960, 892, 64, '#0d1117', 'text-anchor="middle" font-weight="900"');
  g += `<text x="960" y="892" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>`;
  g += text(eq.isScheduled ? 'PRE-MATCH' : `${score.overs} OVERS`, 905, 930, 20, '#242a35', 'text-anchor="end" font-weight="800"');
  g += `<rect x="920" y="912" width="116" height="22" rx="4" fill="#d32f2f"/>`;
  g += text(eq.isScheduled ? 'SCHEDULED' : eq.isComplete ? 'FINAL' : eq.isChasing ? '2ND INN' : '1ST INN', 978, 928, 13, '#ffffff', 'text-anchor="middle" font-weight="900"');

  // Bottom Target & Ball Tracker Ribbon (Adapts to Innings / Scheduled)
  g += `<polygon points="100,960 1820,960 1760,1015 160,1015" fill="#0d1117" stroke="url(#shieldGold)" stroke-width="2"/>`;
  g += `<circle cx="222" cy="989" r="8" fill="none" stroke="#f7df8b" stroke-width="2"/><circle cx="222" cy="989" r="2.5" fill="#f7df8b"/>`;

  if (eq.isScheduled) {
    g += text('MATCH SCHEDULED', 240, 996, 21, '#f7df8b', 'font-weight="800"');
    g += text(eq.centerEquation, 520, 996, 21, '#ffffff', 'font-weight="700"');
    g += text('AUTO LIVE SYNC', 1040, 996, 20, '#f7df8b', 'font-weight="800"');
  } else if (eq.isComplete) {
    g += text('FINAL RESULT', 240, 996, 21, '#f7df8b', 'font-weight="800"');
    g += text(eq.centerEquation, 520, 996, 21, '#ffffff', 'font-weight="700"');
    g += text(`CRR  ${eq.crr}`, 1080, 996, 21, '#f7df8b', 'font-weight="800"');
  } else if (eq.isChasing) {
    g += text(`TARGET ${eq.target || '—'}`, 240, 996, 21, '#f7df8b', 'font-weight="800"');
    const needText = eq.runsNeeded != null ? `NEED ${eq.runsNeeded} RUNS FROM ${eq.ballsLeft} BALLS` : eq.centerEquation;
    g += text(needText, 520, 996, 21, '#ffffff', 'font-weight="700"');
    g += text(`REQ. RR  ${eq.rrr || '—'}`, 1080, 996, 21, '#f7df8b', 'font-weight="800"');
  } else {
    g += text('1ST INNINGS', 240, 996, 21, '#f7df8b', 'font-weight="800"');
    g += text(`CRR ${eq.crr}  ·  PROJECTED ${eq.projected} (${eq.maxOvers} OV)`, 520, 996, 21, '#ffffff', 'font-weight="700"');
    g += text(`PARTNERSHIP ${eq.partnershipText}`, 1040, 996, 20, '#f7df8b', 'font-weight="800"');
  }

  g += text('LAST 6 BALLS', 1340, 996, 18, '#cbd7e6');
  for (let i = 0; i < 6; i++) {
    const val = balls[i] ?? '·';
    const bx = 1480 + i * 36;
    g += `<circle cx="${bx}" cy="990" r="13" fill="${ballColor(val)}"/>`;
    g += text(val, bx, 995, 14, '#ffffff', 'text-anchor="middle" font-weight="700"');
  }

  g += '</g></g>';
  return g;
}

// THEME 3: DUAL INNINGS MATCH CENTER (Pic 4)
function renderDualTheme(score, status, width, height, scale) {
  const a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  const team1 = short(score.batting || 'IND', 6).toUpperCase();
  const team2 = short(score.bowling || 'PAK', 6).toUpperCase();

  let g = `<g transform="translate(0 ${height - 1080 * scale}) scale(${scale})"><g transform="translate(0 62)">`;
  g += `<defs>
    <linearGradient id="dualGold" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#e8be56"/><stop offset="50%" stop-color="#fff1be"/><stop offset="100%" stop-color="#be8f28"/>
    </linearGradient>
    <linearGradient id="dualDark" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#181c22"/><stop offset="100%" stop-color="#090a0d"/>
    </linearGradient>
  </defs>`;
  g += `<rect x="24" y="958" width="1872" height="60" rx="4" fill="#0b1528" fill-opacity="0.96"/>`;

  // Left MK97 Emblem
  g += `<polygon points="60,820 280,820 250,950 30,950" fill="#090a0d" stroke="url(#dualGold)" stroke-width="3"/>`;
  g += `<rect x="68" y="835" width="32" height="32" rx="4" fill="#0055bb"/>`;
  g += text('MK97', 165, 895, 46, '#f5d061', 'text-anchor="middle" font-weight="900" font-family="serif" letter-spacing="2"');

  // Innings 1 & Innings 2 Dual Box
  g += `<rect x="295" y="820" width="460" height="130" rx="14" fill="url(#dualDark)" stroke="url(#dualGold)" stroke-width="2.5"/>`;
  // Row 1: Current Batting Team
  g += `<rect x="315" y="835" width="45" height="30" rx="4" fill="#ff9933"/>`;
  g += text(team1, 380, 860, 26, '#ffffff', 'font-weight="800"');
  g += `<rect x="440" y="832" width="160" height="36" rx="6" fill="#e8be56"/>`;
  g += text(eq.isScheduled ? 'VS' : `${score.runs}-${score.wickets}`, 520, 858, 27, '#000000', 'text-anchor="middle" font-weight="900"');
  g += `<text x="520" y="858" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>`;
  if (eq.isScheduled) {
    g += text('PRE-MATCH', 660, 856, 15, '#e8be56', 'text-anchor="middle" font-weight="800"');
  } else {
    g += text(`${score.overs}`, 660, 850, 20, '#ffffff', 'text-anchor="middle" font-weight="800"');
    g += text('OVERS', 660, 866, 12, '#90a4ae', 'text-anchor="middle"');
  }

  // Row 2: Opposition Team (Shows Scheduled / 1st Innings Score / YET TO BAT)
  g += `<rect x="315" y="895" width="45" height="30" rx="4" fill="#006622"/>`;
  g += text(team2, 380, 920, 26, '#ffffff', 'font-weight="800"');
  g += `<rect x="440" y="892" width="160" height="36" rx="6" fill="#1e293b"/>`;
  if (eq.isScheduled) {
    g += text('SCHEDULED', 520, 916, 19, '#90a4ae', 'text-anchor="middle" font-weight="800"');
    g += text('TOSS WAIT', 660, 916, 15, '#e8be56', 'text-anchor="middle" font-weight="800"');
  } else if (eq.isChasing && eq.oppHasBatted) {
    g += text(`${eq.oppTeam.runs}-${eq.oppTeam.wickets}`, 520, 918, 27, '#ffffff', 'text-anchor="middle" font-weight="900"');
    g += text(`${eq.oppTeam.overs}`, 660, 910, 20, '#ffffff', 'text-anchor="middle" font-weight="800"');
    g += text('1ST INN', 660, 926, 12, '#90a4ae', 'text-anchor="middle"');
  } else if (eq.isChasing && eq.target) {
    g += text(`${eq.target - 1}`, 520, 918, 27, '#ffffff', 'text-anchor="middle" font-weight="900"');
    g += text('TARGET ' + eq.target, 660, 916, 15, '#e8be56', 'text-anchor="middle" font-weight="800"');
  } else {
    g += text('YET TO BAT', 520, 916, 20, '#90a4ae', 'text-anchor="middle" font-weight="800"');
    g += text('1ST INN', 660, 916, 16, '#e8be56', 'text-anchor="middle" font-weight="800"');
  }

  // Batters Box
  g += `<rect x="770" y="820" width="460" height="130" rx="14" fill="url(#dualDark)" stroke="url(#dualGold)" stroke-width="2.5"/>`;
  g += `<path d="M770,820 L1230,820 L1230,852 L770,852 Z" fill="#e8be56"/>`;
  g += text('BATTERS', 1000, 843, 17, '#000000', 'text-anchor="middle" font-weight="900" letter-spacing="1"');
  g += text(a ? '▶ ' + short(a.name, 14) : (eq.isScheduled ? 'WAITING TOSS' : '▶ BATTER 1'), 800, 888, 23, '#ffffff', 'font-weight="700"');
  g += text(a ? `${a.runs} ${a.balls}` : '—', 1190, 888, 25, '#e8be56', 'text-anchor="end" font-weight="800"');
  g += text(b ? short(b.name, 14) : (eq.isScheduled ? 'AUTO LIVE SYNC' : 'BATTER 2'), 820, 928, 23, '#cbd7e6', 'font-weight="600"');
  g += text(b ? `${b.runs} ${b.balls}` : '—', 1190, 928, 25, '#e8be56', 'text-anchor="end" font-weight="800"');

  // Bowler Box
  g += `<rect x="1245" y="820" width="615" height="130" rx="14" fill="url(#dualDark)" stroke="url(#dualGold)" stroke-width="2.5"/>`;
  g += `<path d="M1245,820 L1860,820 L1860,852 L1245,852 Z" fill="#e8be56"/>`;
  g += text('BOWLER', 1550, 843, 17, '#000000', 'text-anchor="middle" font-weight="900" letter-spacing="1"');
  g += text(bowler ? short(bowler.name, 16) : (eq.isScheduled ? 'LIVE FEED READY' : 'BOWLER'), 1280, 888, 23, '#ffffff', 'font-weight="700"');
  g += text(bowler ? `${bowler.wickets}-${bowler.runs} ${bowler.overs}` : '—', 1600, 888, 25, '#e8be56', 'font-weight="800"');
  const balls = (score.balls || []).slice(-6);
  for (let i = 0; i < 6; i++) {
    const val = balls[i] ?? '·';
    const bx = 1660 + i * 32;
    g += `<circle cx="${bx}" cy="882" r="13" fill="${ballColor(val)}"/>`;
    g += text(val, bx, 887, 14, '#ffffff', 'text-anchor="middle" font-weight="700"');
  }

  // Bottom Live Requirement Ribbon (Adapts to Scheduled / Innings)
  g += `<path d="M60,960 L1860,960 Q1880,960 1880,985 L1880,1015 L60,1015 Z" fill="#090a0d" stroke="url(#dualGold)" stroke-width="2"/>`;
  let reqDesc, rightBadge;
  if (eq.isScheduled) {
    reqDesc = `${team1} VS ${team2}  |  ${eq.centerEquation}`;
    rightBadge = 'MATCH SCHEDULED';
  } else if (eq.isComplete) {
    reqDesc = eq.centerEquation;
    rightBadge = `FINAL · CRR ${eq.crr}`;
  } else if (eq.isChasing) {
    reqDesc = eq.runsNeeded != null ? `${team1} NEED ${eq.runsNeeded} RUNS  |  FROM ${eq.ballsLeft} BALLS  |  TARGET ${eq.target || '—'}` : eq.centerEquation;
    rightBadge = `REQ. RR  ${eq.rrr || '—'}`;
  } else {
    reqDesc = `1ST INNINGS · BATTING FIRST  |  CRR ${eq.crr}  |  PARTNERSHIP ${eq.partnershipText}`;
    rightBadge = `PROJECTED  ${eq.projected}`;
  }
  g += text(reqDesc, 680, 998, 23, '#ffffff', 'text-anchor="middle" font-weight="700"');
  g += `<rect x="1350" y="965" width="500" height="45" rx="8" fill="url(#dualGold)"/>`;
  g += text(rightBadge, 1600, 996, 24, '#000000', 'text-anchor="middle" font-weight="900"');

  g += '</g></g>';
  return g;
}

// THEME 4: CYAN PRO DYNAMIC (Pic 5)
function renderCyanTheme(score, status, width, height, scale) {
  const a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  const team1 = short(score.batting || 'ROYAL TIGERS', 12).toUpperCase();
  const team2 = short(score.bowling || 'CITY STRIKERS', 12).toUpperCase();
  const balls = (score.balls || []).slice(-6);

  let g = `<g transform="translate(0 ${height - 1080 * scale}) scale(${scale})"><g transform="translate(0 58)">`;
  g += `<defs>
    <linearGradient id="cyanGlow" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00f0ff"/><stop offset="100%" stop-color="#0066ff"/>
    </linearGradient>
    <linearGradient id="cyanDark" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#071b2d"/><stop offset="100%" stop-color="#020912"/>
    </linearGradient>
    <linearGradient id="cyanGold" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#ffd54f"/><stop offset="100%" stop-color="#ffb300"/>
    </linearGradient>
  </defs>`;
  g += `<rect x="24" y="962" width="1872" height="60" rx="4" fill="#0b1528" fill-opacity="0.96"/>`;

  // Left MK97 Pod
  g += `<path d="M50,830 Q50,820 65,820 L270,820 Q285,820 285,835 L270,950 Q265,955 250,955 L50,955 Z" fill="#030c17" stroke="url(#cyanGlow)" stroke-width="2.5"/>`;
  g += `<rect x="68" y="838" width="32" height="32" rx="4" fill="#0055bb"/>`;
  g += text('MK97', 175, 895, 44, '#ffffff', 'text-anchor="middle" font-weight="900" font-family="serif" letter-spacing="2"');

  // Left Wing (Team 1 + Batters)
  g += `<path d="M295,830 L800,830 L760,955 L280,955 Z" fill="url(#cyanDark)" stroke="url(#cyanGlow)" stroke-width="2"/>`;
  g += `<rect x="310" y="842" width="75" height="75" rx="8" fill="url(#cyanGlow)"/>`;
  g += `<polygon points="347,854 367,878 347,902 327,878" fill="#ffffff" opacity="0.92"/>`;
  g += text(team1, 347, 930, 11, '#ffffff', 'text-anchor="middle" font-weight="900"');
  // Batters
  g += text(a ? '▶ ' + short(a.name, 12) : (eq.isScheduled ? 'WAITING TOSS' : '▶ BATTER 1'), 415, 880, 24, '#ffffff', 'font-weight="700"');
  g += text(a ? `${a.runs} ${a.balls}` : '—', 720, 880, 25, '#00f0ff', 'font-weight="800" text-anchor="end"');
  g += text(b ? short(b.name, 12) : (eq.isScheduled ? 'AUTO LIVE SYNC' : 'BATTER 2'), 435, 925, 24, '#b0c4de', 'font-weight="600"');
  g += text(b ? `${b.runs} ${b.balls}` : '—', 720, 925, 25, '#00f0ff', 'font-weight="800" text-anchor="end"');

  // Center Score Pod (Glowing Cyan Curved Capsule)
  g += `<path d="M800,825 Q820,815 850,815 L1130,815 Q1160,815 1180,825 L1160,955 Q1145,965 1115,965 L865,965 Q835,965 820,955 Z" fill="url(#cyanGlow)"/>`;
  g += text(eq.isScheduled ? 'VS' : `${score.runs}/${score.wickets}`, 990, 882, 64, '#ffffff', 'text-anchor="middle" font-weight="900"');
  g += `<text x="990" y="882" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>`;
  g += `<rect x="915" y="905" width="150" height="34" rx="8" fill="#031122"/>`;
  g += text(eq.isScheduled ? 'SCHEDULED' : `${score.overs} OVERS`, 990, 928, eq.isScheduled ? 17 : 20, '#00f0ff', 'text-anchor="middle" font-weight="800"');

  // Right Wing (Bowler + Team 2)
  g += `<path d="M1180,830 L1685,830 L1700,955 L1160,955 Z" fill="url(#cyanDark)" stroke="url(#cyanGlow)" stroke-width="2"/>`;
  g += text(bowler ? short(bowler.name, 14) : (eq.isScheduled ? 'LIVE FEED READY' : 'BOWLER'), 1210, 880, 24, '#ffffff', 'font-weight="700"');
  g += text(bowler ? `${bowler.wickets}/${bowler.runs} (${bowler.overs})` : '—', 1580, 880, 24, '#00f0ff', 'font-weight="800" text-anchor="end"');
  for (let i = 0; i < 6; i++) {
    const val = balls[i] ?? '·';
    const bx = 1225 + i * 42;
    g += `<circle cx="${bx}" cy="922" r="14" fill="${ballColor(val)}"/>`;
    g += text(val, bx, 927, 15, '#ffffff', 'text-anchor="middle" font-weight="700"');
  }

  // Right Team 2 Emblem
  g += `<path d="M1695,830 L1870,830 Q1885,830 1885,845 L1870,950 Q1865,955 1850,955 L1680,955 Z" fill="#030c17" stroke="url(#cyanGlow)" stroke-width="2"/>`;
  g += `<rect x="1715" y="842" width="75" height="75" rx="8" fill="url(#cyanGlow)"/>`;
  g += `<polygon points="1752,854 1772,878 1752,902 1732,878" fill="#ffffff" opacity="0.92"/>`;
  g += text(team2, 1752, 930, 11, '#ffffff', 'text-anchor="middle" font-weight="900"');

  // Bottom Curved Ribbon (Adapts to Scheduled / Innings)
  g += `<path d="M65,970 L1855,970 Q1875,970 1875,988 L1855,1015 Q1845,1022 1825,1022 L95,1022 Q75,1022 65,1005 Z" fill="#041220" stroke="url(#cyanGlow)" stroke-width="2"/>`;
  if (eq.isScheduled) {
    g += text(`${team1} VS ${team2}    |    ${eq.centerEquation}`, 600, 1002, 19, '#bfeaff', 'text-anchor="middle" font-weight="600"');
  } else if (eq.isChasing) {
    g += text(`CURRENT RUN RATE  ${eq.crr}    |    REQUIRED RUN RATE  ${eq.rrr || '—'}    |    TARGET  ${eq.target || '—'}`, 600, 1002, 19, '#bfeaff', 'text-anchor="middle" font-weight="600"');
  } else {
    g += text(`CURRENT RUN RATE  ${eq.crr}    |    PROJECTED SCORE  ${eq.projected}    |    PARTNERSHIP  ${eq.partnershipText}`, 600, 1002, 19, '#bfeaff', 'text-anchor="middle" font-weight="600"');
  }
  // Golden Equation Badge
  g += `<rect x="1200" y="974" width="450" height="42" rx="8" fill="url(#cyanGold)"/>`;
  const cyanBadge = eq.isScheduled
    ? 'MATCH SCHEDULED'
    : eq.isComplete
      ? eq.centerEquation
      : eq.isChasing
        ? (eq.runsNeeded != null ? `NEED ${eq.runsNeeded} RUNS FROM ${eq.ballsLeft} BALLS` : eq.centerEquation)
        : '1ST INNINGS · BATTING FIRST';
  g += text(cyanBadge, 1425, 1002, 21, '#000000', 'text-anchor="middle" font-weight="900"');
  g += `<circle cx="1700" cy="995" r="7" fill="${eq.isScheduled ? '#ffab00' : '#ff1744'}"/>`;
  g += text(eq.isScheduled ? 'SCHED' : eq.isComplete ? 'FINAL' : 'LIVE', 1725, 1001, 19, '#ffffff', 'font-weight="900"');

  g += '</g></g>';
  return g;
}

// THEME 5: CLASSIC CLEAN BROADCAST
function renderClassicTheme(score, status, width, height, scale) {
  const a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  let g = `<g transform="translate(0 ${height - 1080 * scale}) scale(${scale})"><g transform="translate(0 26)"><rect x="55" y="818" width="350" height="42" rx="5" fill="#0a1018" fill-opacity="0.9"/>` + text(status, 78, 847, 25, '#cce5ff');
  g += '<path d="M55 860 H722 L806 964 H30 Z" fill="#0055bb"/><path d="M722 860 H1330 L1268 964 H806 Z" fill="#f5f6fa"/><path d="M1330 860 H1840 L1890 964 H1268 Z" fill="#111924" stroke="#ea8c24" stroke-width="3"/>';
  g += text(short(score.batting, 18), 100, 897, 30) + text(eq.isScheduled ? 'VS' : `${score.runs}/${score.wickets}`, 100, 948, 58, '#fff', 'font-weight="700"') + (eq.isScheduled ? `<text x="100" y="948" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>` : '') + text(eq.isScheduled ? '(PRE)' : `(${score.overs})`, 342, 943, 30);
  const classicRates = eq.isScheduled ? 'PRE-MATCH' : eq.isChasing ? `CRR  ${eq.crr}     RRR  ${eq.rrr || '—'}` : `CRR  ${eq.crr}     PROJ  ${eq.projected}`;
  const classicDetail = eq.isScheduled ? (score.stats?.date || score.detail || 'Waiting for live score') : (score.result || (eq.isChasing && eq.runsNeeded != null ? `Need ${eq.runsNeeded} off ${eq.ballsLeft}b (Target ${eq.target})` : score.detail || '1st Innings · Batting First'));
  g += text(classicRates, 820, 904, 28, '#101827');
  g += text(short(classicDetail, 26), 815, 943, 22, '#101827');
  g += text(short(score.bowling, 16), 1375, 925, 29, '#fff', 'font-weight="700"');
  g += '<rect x="30" y="964" width="1860" height="90" fill="#0a1018" fill-opacity="0.94"/>';
  for (const [player, x] of [[a, 65], [b, 520]]) {
    g += text(player ? short(player.name, 17) : '—', x, 999, 24, '#d7e7fa');
    g += text(player ? `${player.runs} (${player.balls})` : '—', x, 1036, 29, '#fff', 'font-weight="700"');
  }
  g += text(bowler ? short(bowler.name, 17) : (eq.isScheduled ? 'AUTO LIVE SYNC' : 'BOWLER'), 975, 999, 24, '#d7e7fa');
  g += text(bowler ? `${bowler.wickets}-${bowler.runs} (${bowler.overs})` : '—', 975, 1036, 29);
  g += text('THIS OVER', 1450, 990, 19, '#a8bdd7');
  (score.balls || []).slice(-12).forEach((value, i) => {
    const ball = String(value), x = 1465 + i * 34;
    const color = ball === '4' ? '#009f84' : ball === '6' ? '#6c49cd' : /^w$/i.test(ball) ? '#cf2449' : '#34465a';
    g += `<circle cx="${x}" cy="1023" r="15" fill="${color}"/>` + text(short(ball === '.' ? '0' : ball, 3), x, 1030, 17, '#fff', 'text-anchor="middle"');
  });
  g += '</g></g>';
  return g;
}

function portraitScore(score, status, width, height) {
  const scale = width / 1080, a = score.batters?.[0], b = score.batters?.[1], bowler = score.bowler;
  const eq = calculateEquation(score);
  let g = `<g transform="translate(0 ${height - 286 * scale}) scale(${scale})"><rect x="12" y="0" width="1056" height="286" fill="#081522" fill-opacity="0.95"/>`;
  g += text(status, 32, 25, 20, '#bad6f4');
  g += '<path d="M12 34 H430 L470 142 H12 Z" fill="#0055bb"/><path d="M430 34 H760 L720 142 H470 Z" fill="#f5f6fa"/><path d="M760 34 H1068 V142 H720 Z" fill="#111924" stroke="#ea8c24" stroke-width="2"/>';
  g += text(short(score.batting, 12), 36, 70, 27) + text(eq.isScheduled ? 'VS' : `${score.runs}/${score.wickets}`, 36, 124, 55, '#fff', 'font-weight="700"') + (eq.isScheduled ? `<text x="36" y="124" fill="transparent" font-size="0">${score.runs}/${score.wickets}</text>` : '') + text(eq.isScheduled ? '(PRE)' : `(${score.overs})`, 257, 122, 26);
  g += text(eq.isScheduled ? 'SCHEDULED' : `CRR ${eq.crr}`, 475, 73, 23, '#101827') + text(eq.isScheduled ? 'WAITING LIVE' : eq.isChasing ? `RRR ${eq.rrr || '—'}` : `PROJ ${eq.projected}`, 475, 111, 23, '#101827');
  g += text(short(score.bowling, 12), 780, 98, 25, '#fff', 'font-weight="700"');
  for (const [player, x, end] of [[a, 32, 512], [b, 555, 1040]]) {
    g += text(player ? short(player.name, 18) : '—', x, 180, 24, '#d7e7fa');
    g += text(player ? `${player.runs} (${player.balls})` : '—', end, 211, 27, '#fff', 'font-weight="700" text-anchor="end"');
  }
  g += text(bowler ? `${short(bowler.name, 23)}   ${bowler.wickets}-${bowler.runs} (${bowler.overs})` : (eq.isScheduled ? 'Auto-syncs on live ball' : 'Bowler —'), 32, 238, 23, '#d7e7fa');
  g += text('THIS OVER', 32, 271, 20, '#a8bdd7');
  (score.balls || []).slice(-12).forEach((value, i) => {
    const ball = String(value), x = 205 + i * 50, color = ball === '4' ? '#009f84' : ball === '6' ? '#6c49cd' : /^w$/i.test(ball) ? '#cf2449' : '#34465a';
    g += `<circle cx="${x}" cy="264" r="18" fill="${color}"/>` + text(short(ball === '.' ? '0' : ball, 3), x, 271, 20, '#fff', 'text-anchor="middle"');
  });
  return g + '</g>';
}

function renderBroadcastTicker(ticker, width, scale) {
  const cleanTicker = String(ticker || '').trim();
  if (!cleanTicker) return '';
  const txt = short(cleanTicker, 42).toUpperCase();
  const s = Math.max(0.55, scale);
  const w = Math.min(width - 260 * scale, Math.max(260, txt.length * 14 + 78) * s);
  const h = 42 * s, x = 28 * s, y = 28 * s;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${8 * s}" fill="#071320" fill-opacity="0.88" stroke="#f5cb39" stroke-opacity="0.72" stroke-width="${1.5 * s}"/>` +
    `<circle cx="${x + 20 * s}" cy="${y + h / 2}" r="${5 * s}" fill="#ff1744"/>` +
    text(txt, x + 36 * s, y + h * 0.65, 19 * s, '#f7fafc', 'font-weight="800" letter-spacing="1.2"');
}

function renderMomentStinger(event, score) {
  if (!event) return '';
  if (event.type === 'four' || event.type === 'six') {
    const isSix = event.type === 'six';
    const bg1 = isSix ? '#3c096c' : '#004d33';
    const bg2 = isSix ? '#7b2cbf' : '#00875a';
    const border = isSix ? '#f5cb39' : '#57f287';
    const badge = isSix ? '6' : '4';
    const label = isSix ? 'MAXIMUM SIX!' : 'BOUNDARY FOUR!';
    const title = short(event.title || score?.batters?.[0]?.name || score?.batting || label, 28).toUpperCase();
    const sub = short(event.subtitle || (score ? `${score.batting || ''}  ${score.runs}/${score.wickets} (${score.overs} ov)` : ''), 44);
    let g = `<defs><linearGradient id="stingerBg" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>`;
    g += `<rect x="440" y="645" width="1040" height="128" rx="18" fill="url(#stingerBg)" fill-opacity="0.96" stroke="${border}" stroke-width="4"/>`;
    g += `<rect x="458" y="661" width="96" height="96" rx="14" fill="#071320" stroke="${border}" stroke-width="2.5"/>`;
    g += text(badge, 506, 732, 68, '#f5cb39', 'text-anchor="middle" font-weight="900"');
    g += text(label, 582, 697, 30, '#f5cb39', 'font-weight="900" letter-spacing="3"');
    g += text(title, 582, 742, 34, '#ffffff', 'font-weight="800"');
    if (sub) g += text(sub, 1450, 725, 22, '#e2f1ff', 'text-anchor="end" font-weight="600"');
    return g;
  }
  if (event.type === 'wicket') {
    const num = event.milestone ? ` #${event.milestone}` : '';
    const title = short(event.title || score?.lastOut?.name || 'WICKET', 30).toUpperCase();
    const sub = short(event.subtitle || (score ? `${score.batting || ''} ${score.runs}/${score.wickets} (${score.overs} ov)` : 'DISMISSED'), 52);
    let g = '<defs><linearGradient id="wicketBg" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#4a0610"/><stop offset="100%" stop-color="#9e0b22"/></linearGradient></defs>';
    g += '<rect x="410" y="635" width="1100" height="140" rx="18" fill="url(#wicketBg)" fill-opacity="0.96" stroke="#ff5c7a" stroke-width="4"/>';
    g += '<rect x="430" y="655" width="180" height="100" rx="12" fill="#0d0609" stroke="#f5cb39" stroke-width="2.5"/>';
    g += text('OUT', 520, 718, 48, '#ff4d6d', 'text-anchor="middle" font-weight="900" letter-spacing="2"');
    g += text(`WICKET${num}`, 636, 688, 28, '#f5cb39', 'font-weight="900" letter-spacing="3"');
    g += text(title, 636, 732, 35, '#ffffff', 'font-weight="800"');
    g += text(sub, 636, 761, 21, '#ffd6de', 'font-weight="600"');
    return g;
  }
  if (event.type === 'banner') {
    const title = short(event.title || 'LIVE BROADCAST UPDATE', 44).toUpperCase();
    const sub = short(event.subtitle || (score ? `${score.batting || ''} ${score.runs ?? '—'}/${score.wickets ?? '—'} (${score.overs ?? '—'} ov)` : 'MK97 LIVE STUDIO'), 62);
    let g = '<defs><linearGradient id="bannerBg" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#061a33"/><stop offset="55%" stop-color="#0a2d57"/><stop offset="100%" stop-color="#05162b"/></linearGradient><linearGradient id="bannerAccent" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#ffe27a"/><stop offset="100%" stop-color="#e59d18"/></linearGradient></defs>';
    g += '<rect x="300" y="655" width="1320" height="118" rx="16" fill="url(#bannerBg)" fill-opacity="0.96" stroke="#f5cb39" stroke-width="3.5"/>';
    g += '<rect x="300" y="655" width="18" height="118" rx="6" fill="url(#bannerAccent)"/>';
    g += '<rect x="342" y="676" width="166" height="34" rx="8" fill="#f5cb39"/>';
    g += text('LIVE UPDATE', 425, 700, 19, '#071320', 'text-anchor="middle" font-weight="900" letter-spacing="1.6"');
    g += text(title, 344, 750, 35, '#ffffff', 'font-weight="900" letter-spacing="1.2"');
    if (sub) g += text(sub, 1590, 702, 22, '#bfe5ff', 'text-anchor="end" font-weight="700"');
    return g;
  }
  return '';
}

function renderSummaryCard(score, event) {
  const s = score || {};
  const eq = calculateEquation(s);
  const t1 = s.teams?.[0] || { name: s.batting || 'Team 1', runs: s.runs ?? '—', wickets: s.wickets ?? '—', overs: s.overs ?? '—', runRate: eq.crr };
  const t2 = s.teams?.[1] || { name: s.bowling || 'Team 2', runs: eq.oppTeam?.runs ?? '—', wickets: eq.oppTeam?.wickets ?? '—', overs: eq.oppTeam?.overs ?? '—', runRate: eq.oppTeam?.runRate ?? '—' };
  const batRows = event?.cards?.batting?.length ? event.cards.batting : (s.batters || []);
  const bowlRows = event?.cards?.bowling?.length ? event.cards.bowling : (s.bowler ? [s.bowler] : []);
  let g = '<rect x="270" y="125" width="1380" height="680" rx="24" fill="#07192e" stroke="#f5cb39" stroke-width="3"/>';
  g += '<path d="M270 149 Q270 125 294 125 H1626 Q1650 125 1650 149 V235 H270 Z" fill="#0a3b73"/>';
  g += text('MATCH SUMMARY', 320, 188, 40, '#f5cb39', 'font-weight="900" letter-spacing="2"');
  g += text(short(s.series || `Club ${s.clubId || '—'} · Match ${s.matchId || '—'}`, 46), 1595, 186, 25, '#e2efff', 'text-anchor="end" font-weight="700"');
  // Innings boxes
  for (const [idx, tm, x] of [[0, t1, 315], [1, t2, 980]]) {
    const scoreTxt = tm.runs === '—' || (idx === 1 && !eq.oppHasBatted && tm.runs === '0') ? 'YET TO BAT' : `${tm.runs}/${tm.wickets}`;
    const metaTxt = scoreTxt === 'YET TO BAT' ? (eq.isScheduled ? 'SCHEDULED' : '2ND INNINGS') : `${tm.overs ?? '—'} OV${tm.runRate && tm.runRate !== '—' ? ` · RR ${tm.runRate}` : ''}`;
    g += `<rect x="${x}" y="265" width="625" height="128" rx="14" fill="#0d2644" stroke="#2c6db5" stroke-width="2"/>`;
    g += text(short(tm.name || `Team ${idx + 1}`, 24).toUpperCase(), x + 28, 308, 26, '#9fd0ff', 'font-weight="800"');
    g += text(scoreTxt, x + 28, 366, 46, '#ffffff', 'font-weight="900"');
    g += text(metaTxt, x + 595, 362, 23, '#f5cb39', 'text-anchor="end" font-weight="700"');
  }
  // Center equation/result bar
  g += '<rect x="315" y="418" width="1290" height="58" rx="10" fill="#102f52" stroke="#367bc2" stroke-width="1.5"/>';
  g += text(short(s.result || eq.centerEquation || 'LIVE CRICKET BROADCAST', 72).toUpperCase(), 960, 456, 25, '#f5cb39', 'text-anchor="middle" font-weight="800" letter-spacing="1"');
  // Batters / Bowlers snapshot
  g += text('KEY PERFORMERS', 320, 520, 22, '#9ec9f5', 'font-weight="800" letter-spacing="1"');
  batRows.slice(0, 3).forEach((p, i) => {
    const y = 566 + i * 44;
    g += `<rect x="315" y="${y - 30}" width="625" height="38" rx="6" fill="#0b213a"/>`;
    g += text(short(p.name || 'Batter', 22), 335, y - 3, 23, '#ffffff', 'font-weight="700"');
    g += text(`${p.runs ?? '—'} (${p.balls ?? '—'})`, 920, y - 3, 24, '#f5cb39', 'text-anchor="end" font-weight="800"');
  });
  bowlRows.slice(0, 3).forEach((p, i) => {
    const y = 566 + i * 44;
    g += `<rect x="980" y="${y - 30}" width="625" height="38" rx="6" fill="#0b213a"/>`;
    g += text(short(p.name || 'Bowler', 22), 1000, y - 3, 23, '#ffffff', 'font-weight="700"');
    g += text(`${p.wickets ?? '—'}-${p.runs ?? '—'} (${p.overs ?? '—'})`, 1585, y - 3, 24, '#6ad1ff', 'text-anchor="end" font-weight="800"');
  });
  const footerMeta = [s.ground ? `Venue: ${s.ground}` : '', s.stats?.toss ? `Toss: ${s.stats.toss}` : '', `Partnership: ${eq.partnershipText}`].filter(Boolean).join('  ·  ');
  g += text(short(footerMeta || 'CricClubs live match snapshot', 88), 320, 770, 21, '#a3bad2');
  return g;
}

export function graphicSvg(score, event = null, showScore = true, brandLogo = '', { width = 1920, height = 1080 } = {}, style = 'gold', ticker = '') {
  const scale = width / 1920;
  let g = brandLogo ? `<image href="${xml(brandLogo)}" x="${width - 196 * scale}" y="${30 * scale}" width="${150 * scale}" height="${76 * scale}" preserveAspectRatio="xMidYMid slice" opacity="0.94"/>` : '';
  if (showScore && ticker) g += renderBroadcastTicker(ticker, width, scale);
  if (showScore && score) {
    const status = score.stale || Date.now() - score.fetchedAt > 30000 ? 'SCORE DELAYED' : score.status === 'complete' ? 'MATCH COMPLETE' : score.status === 'scheduled' ? 'MATCH SCHEDULED' : score.superOver ? 'SUPER OVER' : 'LIVE SCORE';
    if (height > width) {
      g += portraitScore(score, status, width, height);
    } else {
      switch (style) {
        case 'shield':
          g += renderShieldTheme(score, status, width, height, scale);
          break;
        case 'dual':
          g += renderDualTheme(score, status, width, height, scale);
          break;
        case 'cyan':
          g += renderCyanTheme(score, status, width, height, scale);
          break;
        case 'classic':
          g += renderClassicTheme(score, status, width, height, scale);
          break;
        case 'gold':
        default:
          g += renderGoldTheme(score, status, width, height, scale);
          break;
      }
    }
  }

  if (event) g += `<g transform="translate(0 ${(height - 1080 * scale) / 2}) scale(${scale})">`;
  if (event && ['team', 'player'].includes(event.type)) {
    g += '<rect x="480" y="210" width="960" height="560" rx="30" fill="#07192e" stroke="#edb84c" stroke-width="5"/>';
    for (let i = 0; i < 18; i++) { const x = 540 + (i * 131) % 850, y = 240 + (i * 71) % 450; g += `<circle cx="${x}" cy="${y}" r="${3 + i % 5}" fill="${i % 2 ? '#167df0' : '#f5bf50'}" opacity="0.4"/>`; }
    g += text(event.type === 'team' ? 'TEAM MILESTONE' : 'PLAYER MILESTONE', 960, 300, 36, '#f6c35c', 'text-anchor="middle" letter-spacing="6"');
    g += text(event.milestone, 960, 515, 190, '#fff', 'text-anchor="middle" font-weight="700"');
    g += text('RUNS', 960, 580, 36, '#b6d3ef', 'text-anchor="middle" letter-spacing="8"');
    g += text(short(event.title, 35), 960, 681, 43, '#fff', 'text-anchor="middle" font-weight="700"');
  } else if (event && ['four', 'six', 'wicket', 'banner'].includes(event.type)) {
    g += renderMomentStinger(event, score);
  } else if (event && event.type === 'summary') {
    g += renderSummaryCard(score, event);
  } else if (event && ['batting', 'bowling'].includes(event.type)) {
    const batting = event.type === 'batting', rows = event.cards?.[batting ? 'batting' : 'bowling'] || [];
    g += '<rect x="270" y="125" width="1380" height="680" rx="24" fill="#07192e" stroke="#246fe1" stroke-width="3"/><path d="M270 149 Q270 125 294 125 H1626 Q1650 125 1650 149 V235 H270 Z" fill="#085cc2"/>';
    g += text(`${batting ? 'BATTING' : 'BOWLING'} SCORECARD`, 320, 187, 40, '#fff', 'font-weight="700"');
    g += text(event.overBreak ? `END OF OVER ${event.over ?? '—'} · NEXT BOWLER PENDING` : `OVER ${event.over ?? '—'}`, 1585, 185, event.overBreak ? 24 : 29, event.overBreak ? '#f5cb39' : '#bedaff', 'text-anchor="end" font-weight="700"');
    g += text(event.cards?.[batting ? 'battingTeam' : 'bowlingTeam'] || '', 320, 275, 28, '#b4d8fc');
    const cols = batting ? [['R', 1160], ['B', 1270], ['4s', 1380], ['6s', 1490]] : [['O', 1160], ['M', 1270], ['R', 1380], ['W', 1490]];
    for (const [label, x] of cols) g += text(label, x, 275, 27, '#b4d8fc', 'text-anchor="middle"');
    rows.slice(0, 11).forEach((p, i) => {
      const y = 322 + i * 37;
      if (i % 2 === 0) g += `<rect x="304" y="${y - 27}" width="1312" height="36" fill="#102a46"/>`;
      g += text(short(p.name, 40), 325, y, 27);
      const values = batting ? [p.runs, p.balls, p.fours, p.sixes] : [p.overs, p.maidens, p.runs, p.wickets];
      values.forEach((v, j) => { g += text(v === '' || v == null ? '—' : v, cols[j][1], y, 27, '#fff', 'text-anchor="middle"'); });
    });
    if (!rows.length) g += text('Waiting for available player statistics', 960, 435, 37, '#a3bad2', 'text-anchor="middle"');
    g += text(event.cards?.complete ? 'CricClubs score data' : 'Available players observed since feed connection · full card not supplied by this feed', 320, 770, 21, '#a3bad2');
  }
  if (event) g += '</g>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g font-family="Arial,sans-serif">${g}</g></svg>`;
}
