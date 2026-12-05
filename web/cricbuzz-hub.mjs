// Cricbuzz-style Live Match Carousel, Interactive 5-Tab Match Center (Live, Scorecard, Commentary, Info, Broadcast)
// & Bottom Navigation controller. 100% client-side, zero tracking, preserves all MK97 broadcast studio features.

import { calculateEquation, parseOversToBalls } from './score-graphic.mjs';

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

export function ballTone(raw) {
  const b = String(raw ?? '').trim().toUpperCase();
  if (b === '4' || /^4[A-Z]+/.test(b) || /NB\+?4/.test(b)) return 'four';
  if (b === '6' || /^6[A-Z]+/.test(b) || /NB\+?6/.test(b)) return 'six';
  if (b === 'W' || /^W\+/.test(b) || b === 'OUT' || b === 'RO') return 'wicket';
  if (/WD|NB/.test(b)) return 'extra';
  return 'dot';
}

export function buildCarouselCards({ score = null, scheduleMatches = [] } = {}) {
  const seen = new Set();
  const cards = [];
  if (score?.clubId && score?.matchId) {
    const key = `${score.clubId}:${score.matchId}`;
    seen.add(key);
    const t1 = score.teams?.[0] || { name: score.batting || 'Team 1', code: teamMonogram(score.batting), runs: score.runs, wickets: score.wickets, overs: score.overs };
    const t2 = score.teams?.[1] || { name: score.bowling || 'Team 2', code: teamMonogram(score.bowling), runs: '', wickets: '', overs: '' };
    const eq = calculateEquation(score);
    cards.push({
      clubId: score.clubId,
      matchId: score.matchId,
      status: score.status || 'live',
      series: score.series || `Club ${score.clubId}`,
      ground: score.ground || '',
      team1: t1.name || score.batting || 'Team A',
      t1Code: t1.code || teamMonogram(t1.name || score.batting),
      t1Score: t1.runs !== '' && t1.runs != null && !(score.status === 'scheduled') ? `${t1.runs}/${t1.wickets ?? 0} (${t1.overs ?? '—'})` : '',
      team2: t2.name || score.bowling || 'Team B',
      t2Code: t2.code || teamMonogram(t2.name || score.bowling),
      t2Score: t2.runs !== '' && t2.runs != null && (Number(t2.runs) > 0 || Number(t2.wickets) > 0 || parseOversToBalls(t2.overs) > 0)
        ? `${t2.runs}/${t2.wickets ?? 0} (${t2.overs ?? '—'})`
        : '',
      summary: eq.isScheduled
        ? (score.stats?.date || 'Scheduled · Tap to open')
        : (score.result || (eq.isChasing && eq.runsNeeded != null ? `Need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls` : `CRR ${eq.crr} · Proj ${eq.projected}`)),
      active: true,
      loaded: true
    });
  }
  for (const m of scheduleMatches || []) {
    if (!m?.clubId || !m?.matchId) continue;
    const key = `${m.clubId}:${m.matchId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push({
      clubId: String(m.clubId),
      matchId: String(m.matchId),
      league: m.league || '',
      status: m.status || 'scheduled',
      series: m.series || m.league || `Club ${m.clubId}`,
      ground: m.ground || '',
      team1: m.team1 || 'Team A',
      t1Code: m.t1Code || teamMonogram(m.team1),
      t1Score: m.t1Score || '',
      team2: m.team2 || 'Team B',
      t2Code: m.t2Code || teamMonogram(m.team2),
      t2Score: m.t2Score || '',
      summary: m.result || [m.date, m.ground].filter(Boolean).join(' · ') || 'Tap to load live score',
      active: false,
      loaded: false,
      raw: m
    });
    if (cards.length >= 16) break;
  }
  return cards;
}

export function installCricbuzzHub({
  state,
  ui,
  openStudio,
  loadMatch,
  selectLeague,
  refreshSchedule,
  notice
}) {
  let activeTab = 'live';
  let lastCarouselSig = '';
  let lastCenterSig = '';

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

  $('cbTabs')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-tab]');
    if (btn) setTab(btn.dataset.cbTab);
  });

  $('cbLeaguePills')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-club]');
    if (!btn) return;
    const clubId = btn.dataset.cbClub;
    if (clubId === 'refresh') {
      refreshSchedule?.({ force: true });
      return;
    }
    if (clubId === 'custom') {
      ui?.panel('match');
      return;
    }
    selectLeague?.(clubId);
  });

  $('cbTryDemoBtn')?.addEventListener('click', async () => {
    try {
      await loadMatch('986', '300');
    } catch (err) {
      notice(err?.message || 'Could not load example match.', 'error');
    }
  });

  $('cbBottomNav')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cb-nav]');
    if (!btn) return;
    const target = btn.dataset.cbNav;
    for (const b of $('cbBottomNav').querySelectorAll('button[data-cb-nav]')) {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-current', b === btn ? 'page' : 'false');
    }
    if (target === 'home') {
      $('home')?.scrollTo?.({ top: 0, behavior: 'smooth' });
      setTab('live');
    } else if (target === 'matches') {
      ui?.panel('match');
    } else if (target === 'golive') {
      openStudio?.();
    } else if (target === 'scorecard') {
      if (state.score) {
        setTab('scorecard');
        $('cbMatchCenter')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      } else {
        ui?.panel('score');
      }
    } else if (target === 'more') {
      ui?.panel('streamSettings');
    }
  });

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

  function renderCarousel() {
    const track = $('cbCarouselTrack');
    if (!track) return;
    const cards = buildCarouselCards({ score: state.score, scheduleMatches: state.scheduleMatches });
    const sig = JSON.stringify([
      state.scheduleLoading,
      state.scoreLoading,
      cards.map(c => `${c.clubId}:${c.matchId}:${c.status}:${c.t1Score}:${c.t2Score}:${c.summary}:${c.active}`)
    ]);
    if (sig === lastCarouselSig) return;
    lastCarouselSig = sig;

    if (!cards.length) {
      const empty = el('div', null, 'cb-carousel-empty');
      empty.append(
        el('strong', state.scheduleLoading ? 'Scanning live CricClubs matches…' : 'Featured Live Matches'),
        el('p', state.scheduleLoading ? 'Checking league schedule for live & upcoming games.' : 'Pick a league above, enter a Match ID, or preview FWCWL Match #986.')
      );
      if (!state.scheduleLoading) {
        const row = el('div', null, 'cb-empty-actions');
        const demo = el('button', 'Load Match #986', 'primary cb-mini-btn');
        demo.type = 'button';
        demo.addEventListener('click', () => loadMatch('986', '300').catch(err => notice(err.message, 'error')));
        const enter = el('button', '+ Enter Match ID', 'secondary cb-mini-btn');
        enter.type = 'button';
        enter.addEventListener('click', () => ui?.panel('match'));
        row.append(demo, enter);
        empty.append(row);
      }
      track.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const card of cards) {
      const article = el('article', null, 'cb-card' + (card.active ? ' active' : '') + ` status-${card.status}`);
      const top = el('div', null, 'cb-card-top');
      const series = el('span', `${card.series} · #${card.matchId}`, 'cb-card-series');
      const badge = el(
        'span',
        card.status === 'live' ? '● LIVE' : card.status === 'complete' ? 'RESULT' : 'UPCOMING',
        `cb-pill ${card.status}`
      );
      top.append(series, badge);

      const body = el('button', null, 'cb-card-body');
      body.type = 'button';
      body.setAttribute('aria-label', `Load ${card.team1} vs ${card.team2}`);
      const makeTeamRow = (code, name, scoreStr, cls = '') => {
        const r = el('div', null, 'cb-team-row');
        const left = el('span', null, 'cb-team-left');
        left.append(el('i', code.slice(0, 3), `cb-flag ${cls}`), el('b', name));
        r.append(left, el('strong', scoreStr || (card.status === 'scheduled' ? '—' : 'Yet to bat'), 'cb-team-score'));
        return r;
      };
      body.append(
        makeTeamRow(card.t1Code, card.team1, card.t1Score, 't1'),
        makeTeamRow(card.t2Code, card.team2, card.t2Score, 't2'),
        el('p', card.summary, 'cb-card-summary')
      );
      body.addEventListener('click', async () => {
        if (state.live || state.starting || state.stopping) {
          notice('Stop the active stream before switching matches.', 'error');
          return;
        }
        try {
          await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {});
          setTab('live');
        } catch (err) {
          notice(err?.message || 'Could not load match.', 'error');
        }
      });

      const foot = el('div', null, 'cb-card-foot');
      const bLive = el('button', 'Live', 'cb-link-btn'); bLive.type = 'button';
      const bCard = el('button', 'Scorecard', 'cb-link-btn'); bCard.type = 'button';
      const bStream = el('button', 'Stream →', 'cb-stream-btn'); bStream.type = 'button';
      bLive.addEventListener('click', async () => {
        if (!card.active) { try { await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {}); } catch (e) { notice(e.message, 'error'); return; } }
        setTab('live');
        $('cbMatchCenter')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
      bCard.addEventListener('click', async () => {
        if (!card.active) { try { await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {}); } catch (e) { notice(e.message, 'error'); return; } }
        setTab('scorecard');
        $('cbMatchCenter')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
      bStream.addEventListener('click', async () => {
        if (!card.active && !state.live && !state.starting) {
          try { await loadMatch(card.matchId, card.clubId, card.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: card.raw } : {}); } catch {}
        }
        openStudio?.();
      });
      foot.append(bLive, bCard, bStream);

      article.append(top, body, foot);
      frag.append(article);
    }
    track.replaceChildren(frag);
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
        if (idx === 0 && row.sub) {
          td.append(el('strong', val), el('small', row.sub, 'cb-cell-sub'));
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
    if (emptyBox) emptyBox.hidden = Boolean(s);
    if (tabsBox) tabsBox.hidden = !s;
    bodyBox.hidden = !s;
    if (!s) {
      lastCenterSig = '';
      return;
    }

    const sig = JSON.stringify([
      activeTab,
      s.clubId, s.matchId, s.status, s.stale, s.runs, s.wickets, s.overs, s.result,
      s.batters, s.bowler, s.balls, s.cards?.batting?.length, s.cards?.bowling?.length,
      s.inningsCards?.length, s.commentary?.length
    ]);
    if (sig === lastCenterSig) return;
    lastCenterSig = sig;

    const eq = calculateEquation(s);
    const frag = document.createDocumentFragment();

    if (activeTab === 'live') {
      // Score Header Banner
      const head = el('div', null, 'cb-live-head');
      const scoreRow = el('div', null, 'cb-live-score-row');
      scoreRow.append(
        el('div', null, 'cb-live-main')
      );
      scoreRow.firstChild.append(
        el('span', s.batting || 'BATTING', 'cb-live-team'),
        el('strong', eq.isScheduled ? 'VS ' + (s.bowling || 'TBA') : `${s.runs}/${s.wickets}`, 'cb-live-runs'),
        el('span', eq.isScheduled ? 'Scheduled' : `(${s.overs} ov)`, 'cb-live-overs')
      );
      const rates = el('div', null, 'cb-live-rates');
      if (!eq.isScheduled) {
        rates.append(el('span', `CRR ${eq.crr}`));
        if (eq.isComplete) rates.append(el('span', 'FINAL', 'final'));
        else if (eq.isChasing && eq.rrr) rates.append(el('span', `REQ ${eq.rrr}`, 'req'));
        else if (!eq.isChasing) rates.append(el('span', `PROJ ${eq.projected}`));
      }
      scoreRow.append(rates);
      head.append(scoreRow);

      const statusText = eq.isScheduled
        ? ([s.stats?.date, s.ground].filter(Boolean).join(' · ') || 'Scheduled match — auto-updates live when scoring starts')
        : (s.result || (eq.isChasing && eq.runsNeeded != null ? `${s.batting} need ${eq.runsNeeded} runs in ${eq.ballsLeft} balls (Target ${eq.target})` : `v ${s.bowling} · 1st Innings`));
      head.append(el('p', statusText, 'cb-live-status'));
      frag.append(head);

      // Recent Balls Strip
      if (Array.isArray(s.balls) && s.balls.length) {
        const rail = el('div', null, 'cb-recent-rail');
        rail.append(el('span', 'Recent', 'cb-recent-label'));
        const list = el('div', null, 'cb-recent-balls');
        for (const raw of s.balls.slice(-12)) {
          const txt = String(raw) === '.' ? '0' : String(raw);
          list.append(el('span', txt, `cb-ball ${ballTone(raw)}`));
        }
        rail.append(list);
        frag.append(rail);
      }

      // Active Batters Table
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

      // Active Bowler Table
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

      // Key Live Stats Strip (Partnership / Last Wicket / Toss)
      const metaItems = [];
      if (s.stats?.partnership?.runs != null) metaItems.push(['Partnership', `${s.stats.partnership.runs} (${s.stats.partnership.balls ?? '—'})`]);
      if (s.lastOut?.name) metaItems.push(['Last Wkt', `${s.lastOut.name} ${s.lastOut.runs ?? ''}${s.lastOut.balls != null ? `(${s.lastOut.balls})` : ''}`]);
      if (s.stats?.toss) metaItems.push(['Toss', s.stats.toss]);
      if (metaItems.length) {
        const strip = el('div', null, 'cb-key-stats');
        for (const [k, v] of metaItems) {
          const item = el('div');
          item.append(el('span', k), el('strong', v));
          strip.append(item);
        }
        frag.append(strip);
      }

      // Quick Broadcast Action Row inside Live Tab
      const cta = el('div', null, 'cb-live-actions');
      const goBtn = el('button', '📹 Stream This Match Live →', 'primary');
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => openStudio?.());
      const gfxBtn = el('button', 'Score Graphics', 'secondary');
      gfxBtn.type = 'button';
      gfxBtn.addEventListener('click', () => ui?.panel('graphics'));
      const shareBtn = el('button', 'Share', 'secondary');
      shareBtn.type = 'button';
      shareBtn.addEventListener('click', () => ui?.panel('share'));
      cta.append(goBtn, gfxBtn, shareBtn);
      frag.append(cta);
    } else if (activeTab === 'scorecard') {
      const innings = Array.isArray(s.inningsCards) && s.inningsCards.length
        ? s.inningsCards
        : [{
            id: s.innings || '1',
            team: s.batting || 'Current Innings',
            runs: s.runs,
            wickets: s.wickets,
            overs: s.overs,
            batting: s.cards?.batting?.length ? s.cards.batting : (s.batters || []),
            bowlers: s.cards?.bowling?.length ? s.cards.bowling : (s.bowler ? [s.bowler] : []),
            fallOfWickets: s.stats?.fow ? [s.stats.fow] : []
          }];

      for (const [idx, inn] of innings.entries()) {
        const det = el('details', null, 'cb-innings-card');
        if (idx === innings.length - 1) det.open = true;
        const sum = el('summary', null, 'cb-innings-head');
        sum.append(
          el('strong', `${inn.team || `Innings ${idx + 1}`}`),
          el('span', `${inn.runs ?? '—'}-${inn.wickets ?? '—'} (${inn.overs ?? '—'} Ov)`, 'cb-innings-total')
        );
        det.append(sum);

        if (inn.batting?.length) {
          det.append(makeTable(
            [['Batter', 'text'], ['R', 'num'], ['B', 'num'], ['4s', 'num'], ['6s', 'num'], ['SR', 'num']],
            inn.batting.map(p => ({
              sub: p.status || '',
              cells: [p.name || '—', p.runs ?? '—', p.balls ?? '—', p.fours ?? '—', p.sixes ?? '—', p.strikeRate || formatStrikeRate(p.runs, p.balls)]
            }))
          ));
        } else {
          det.append(el('p', 'Full batting rows load when CricClubs supplies full scorecard data.', 'helper'));
        }
        if (inn.bowlers?.length) {
          det.append(makeTable(
            [['Bowler', 'text'], ['O', 'num'], ['M', 'num'], ['R', 'num'], ['W', 'num'], ['ECO', 'num']],
            inn.bowlers.map(b => ({
              cells: [b.name || '—', b.overs ?? '—', b.maidens ?? '0', b.runs ?? '—', b.wickets ?? '—', b.economy || formatEconomy(b.runs, b.overs)]
            }))
          ));
        }
        if (inn.fallOfWickets?.length) {
          det.append(el('p', `Fall of Wickets: ${inn.fallOfWickets.join(' · ')}`, 'cb-fow-line'));
        }
        frag.append(det);
      }

      const fullBtn = el('button', 'Open Full Scorecard & Import Tools ↗', 'secondary full');
      fullBtn.type = 'button';
      fullBtn.addEventListener('click', () => ui?.panel('score'));
      frag.append(fullBtn);
    } else if (activeTab === 'commentary') {
      const items = Array.isArray(s.commentary) ? s.commentary : [];
      if (items.length) {
        const feed = el('div', null, 'cb-comm-list');
        for (const item of items.slice(0, 30)) {
          const row = el('div', null, 'cb-comm-row');
          const ov = el('span', item.over || '•', 'cb-comm-over');
          const txt = el('p', item.text || '', 'cb-comm-text');
          const low = String(item.text || '');
          if (/\bSIX\b|maximum/i.test(low)) ov.classList.add('six');
          else if (/\bFOUR\b|boundary/i.test(low)) ov.classList.add('four');
          else if (/\bOUT\b|\bWICKET\b|\bbowled\b|\bcaught\b/i.test(low)) ov.classList.add('wicket');
          row.append(ov, txt);
          feed.append(row);
        }
        frag.append(feed);
      } else {
        const empty = el('div', null, 'cb-comm-empty');
        empty.append(
          el('strong', 'Live Ball-by-Ball Feed'),
          el('p', 'CricClubs live summary feed shows recent balls above; full text commentary appears automatically whenever the league scorecard provides it.')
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
      const dl = el('dl', null, 'cb-info-list');
      const rows = [
        ['Match', `${s.batting || 'Team A'} vs ${s.bowling || 'Team B'}`],
        ['Series', s.series || 'CricClubs League'],
        ['Match ID', `#${s.matchId} · Club ${s.clubId}`],
        ['Venue', s.ground || '—'],
        ['Date', s.stats?.date || '—'],
        ['Toss', s.stats?.toss || '—'],
        ['Status', s.result || (s.status === 'complete' ? 'Completed' : s.status === 'scheduled' ? 'Scheduled' : 'Live')],
        ['Data Source', `${s.source || 'CricClubs'} · Updated ${new Date(s.fetchedAt).toLocaleTimeString()}`]
      ];
      for (const [k, v] of rows) {
        const row = el('div');
        row.append(el('dt', k), el('dd', v));
        dl.append(row);
      }
      frag.append(dl);
      const statsBtn = el('button', 'Open Match Analytics & Momentum ↗', 'secondary full');
      statsBtn.type = 'button';
      statsBtn.addEventListener('click', () => ui?.panel('stats'));
      frag.append(statsBtn);
    }

    bodyBox.replaceChildren(frag);
  }

  function update() {
    renderLeaguePills();
    renderCarousel();
    renderMatchCenter();
    const pill = $('cbHeaderLivePill');
    if (pill) {
      pill.textContent = state.live ? '● ON AIR' : state.score?.status === 'live' ? '● LIVE' : 'STUDIO';
      pill.className = 'cb-header-pill' + (state.live ? ' on-air' : state.score?.status === 'live' ? ' live' : '');
    }
  }

  update();
  return { update, setTab };
}
