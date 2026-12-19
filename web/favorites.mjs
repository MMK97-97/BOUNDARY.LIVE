// Local Favorite Teams & Pinned Matches Store (zero tracking, zero server storage).
// Allows players and league fans to follow their teams across FWCWL, TPL, and TCL.

const STORAGE_KEY = 'mk97.favorites.v1';
const MAX_ITEMS = 24;

const norm = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const cleanName = v => String(v || '').trim().slice(0, 80);

export function createFavoritesStore({ storage = null } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  let data = { teams: [], matches: [] };

  function load() {
    if (!store) return;
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        data = {
          teams: Array.isArray(parsed.teams) ? parsed.teams.map(cleanName).filter(Boolean).slice(0, MAX_ITEMS) : [],
          matches: Array.isArray(parsed.matches) ? parsed.matches.map(v => String(v).trim()).filter(Boolean).slice(0, MAX_ITEMS) : []
        };
      }
    } catch {}
  }

  function save() {
    if (!store) return;
    try { store.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
  }

  load();

  function hasTeam(name) {
    const k = norm(name);
    return Boolean(k && data.teams.some(t => norm(t) === k));
  }

  function toggleTeam(name) {
    const clean = cleanName(name);
    const k = norm(clean);
    if (!k) return false;
    const idx = data.teams.findIndex(t => norm(t) === k);
    if (idx >= 0) {
      data.teams.splice(idx, 1);
      save();
      return false;
    }
    data.teams.unshift(clean);
    if (data.teams.length > MAX_ITEMS) data.teams = data.teams.slice(0, MAX_ITEMS);
    save();
    return true;
  }

  function hasMatch(clubId, matchId) {
    if (!clubId || !matchId) return false;
    return data.matches.includes(`${clubId}:${matchId}`);
  }

  function toggleMatch(clubId, matchId) {
    if (!clubId || !matchId) return false;
    const key = `${clubId}:${matchId}`;
    const idx = data.matches.indexOf(key);
    if (idx >= 0) {
      data.matches.splice(idx, 1);
      save();
      return false;
    }
    data.matches.unshift(key);
    if (data.matches.length > MAX_ITEMS) data.matches = data.matches.slice(0, MAX_ITEMS);
    save();
    return true;
  }

  function isCardFollowed(card) {
    if (!card) return false;
    return hasMatch(card.clubId, card.matchId) || hasTeam(card.team1) || hasTeam(card.team2) || hasTeam(card.batting) || hasTeam(card.bowling);
  }

  return {
    hasTeam,
    toggleTeam,
    hasMatch,
    toggleMatch,
    isCardFollowed,
    listTeams: () => [...data.teams],
    listMatches: () => [...data.matches],
    count: () => data.teams.length + data.matches.length
  };
}
