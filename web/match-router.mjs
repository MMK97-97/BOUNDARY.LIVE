// Clean URL Deep-Link & Native Browser History Router for MK97 Cricket Live Studio.
// Zero dependencies, strictly validated numeric IDs, safe for both GitHub Pages & Cloud Studio.

const VALID_ID = /^[1-9]\d{0,11}$/;
const VALID_TABS = new Set(['live', 'scorecard', 'commentary', 'info']);
const VALID_PAGES = new Set(['home', 'matches', 'studio', 'match']);

/**
 * Parse deep-link route from URL string or window.location-like object.
 * Supports:
 *   ?club=300&match=1013(&tab=scorecard|live|commentary|info)
 *   #match/300/1013(/scorecard|live|commentary|info)
 *   #matches | #studio | #home
 */
export function parseAppRoute(input = '') {
  const empty = { page: 'home', clubId: '', matchId: '', tab: '', explicit: false };
  try {
    let search = '';
    let hash = '';
    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (!trimmed) return empty;
      const u = /^https?:/i.test(trimmed)
        ? new URL(trimmed)
        : new URL(trimmed, 'https://mk97.local/');
      search = u.search || '';
      hash = u.hash || '';
    } else if (input && typeof input === 'object') {
      search = String(input.search || '');
      hash = String(input.hash || '');
    }

    const cleanHash = String(hash || '').replace(/^#\/?/, '').trim();
    if (cleanHash) {
      const parts = cleanHash.split('/').filter(Boolean);
      const head = (parts[0] || '').toLowerCase();

      if (head === 'match' && VALID_ID.test(parts[1] || '') && VALID_ID.test(parts[2] || '')) {
        const hTab = String(parts[3] || '').toLowerCase();
        return {
          page: 'match',
          clubId: parts[1],
          matchId: parts[2],
          tab: VALID_TABS.has(hTab) ? hTab : '',
          explicit: true
        };
      }

      if (head === 'matches' || head === 'studio') {
        return { page: head, clubId: '', matchId: '', tab: '', explicit: true };
      }
      if (head === 'home') {
        return { page: 'home', clubId: '', matchId: '', tab: '', explicit: false };
      }
    }

    const params = new URLSearchParams(search);
    const qClub = String(params.get('club') || params.get('clubId') || '').trim();
    const qMatch = String(params.get('match') || params.get('matchId') || '').trim();
    const qTab = String(params.get('tab') || '').trim().toLowerCase();
    if (VALID_ID.test(qClub) && VALID_ID.test(qMatch)) {
      return {
        page: 'match',
        clubId: qClub,
        matchId: qMatch,
        tab: VALID_TABS.has(qTab) ? qTab : '',
        explicit: true
      };
    }

    return empty;
  } catch {
    return empty;
  }
}

/**
 * Build canonical clickable share URL for a specific match scorecard.
 */
export function buildMatchShareUrl(clubId, matchId, baseHref = 'https://mmk97-97.github.io/BOUNDARY.LIVE/') {
  const c = String(clubId || '').trim();
  const m = String(matchId || '').trim();
  if (!VALID_ID.test(c) || !VALID_ID.test(m)) return '';
  try {
    const u = new URL(baseHref || 'https://mmk97-97.github.io/BOUNDARY.LIVE/');
    if (!/^https?:$/i.test(u.protocol)) return `https://mmk97-97.github.io/BOUNDARY.LIVE/?club=${c}&match=${m}`;
    u.search = `?club=${c}&match=${m}`;
    u.hash = '';
    return u.toString();
  } catch {
    return `https://mmk97-97.github.io/BOUNDARY.LIVE/?club=${c}&match=${m}`;
  }
}

/**
 * Build clean URL hash fragment for browser history navigation.
 */
export function buildAppHash({ page = 'home', clubId = '', matchId = '', tab = '' } = {}) {
  const p = VALID_PAGES.has(page) ? page : 'home';
  if (p === 'match') {
    const c = String(clubId || '').trim();
    const m = String(matchId || '').trim();
    if (VALID_ID.test(c) && VALID_ID.test(m)) {
      const t = VALID_TABS.has(tab) && (tab === 'commentary' || tab === 'info') ? `/${tab}` : '';
      return `#match/${c}/${m}${t}`;
    }
    return '#home';
  }
  return p === 'home' ? '#home' : `#${p}`;
}
