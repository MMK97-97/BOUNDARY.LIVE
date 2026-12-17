import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { load } from 'cheerio';
import { createNotificationStore, formatRelativeTime, buildLiveMatchAlerts } from '../../web/notifications.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('createNotificationStore tracks alerts, deduplicates rapid repeats, syncs live matches, and supports markAllRead/clear', () => {
  let clock = 1_700_000_000_000;
  const store = createNotificationStore({ nowFn: () => clock });

  assert.equal(store.unreadCount(), 0);
  store.push({ message: 'Camera ready with Hardware OIS', tone: 'success' });
  assert.equal(store.unreadCount(), 1);
  // Rapid duplicate within 8s is deduplicated
  clock += 2000;
  store.push({ message: 'Camera ready with Hardware OIS', tone: 'success' });
  assert.equal(store.list().length, 1);

  const liveRes = store.syncLiveMatches([
    { clubId: '1507', matchId: '3960', status: 'live', team1: 'Titans', team2: 'Rhinos', t1Score: '88/2 (10.2)' },
    { clubId: '1507', matchId: '3959', status: 'complete', team1: 'Hawks', team2: 'Bulls' }
  ]);
  assert.equal(liveRes.liveAlerts.length, 1);
  assert.equal(liveRes.added, 1);
  assert.equal(store.unreadCount(), 2);

  // Second sync of same live match does not duplicate alert
  const repeat = store.syncLiveMatches([
    { clubId: '1507', matchId: '3960', status: 'live', team1: 'Titans', team2: 'Rhinos', t1Score: '92/2 (11.0)' }
  ]);
  assert.equal(repeat.added, 0);

  store.markAllRead();
  assert.equal(store.unreadCount(), 0);

  store.clear();
  assert.equal(store.list().length, 0);
});

test('formatRelativeTime and buildLiveMatchAlerts format cleanly', () => {
  const now = 1_700_000_600_000;
  assert.equal(formatRelativeTime(now - 5000, now), 'Just now');
  assert.equal(formatRelativeTime(now - 45000, now), '45s ago');
  assert.equal(formatRelativeTime(now - 180000, now), '3m ago');
  assert.equal(formatRelativeTime(now - 7200000, now), '2h ago');

  const alerts = buildLiveMatchAlerts([], {
    clubId: '300', matchId: '1020', status: 'live', batting: 'ICAT', bowling: 'RBCC', runs: '110', wickets: '3', overs: '14.2', series: 'FWCWL'
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, 'ICAT vs RBCC');
  assert.match(alerts[0].detail, /110\/3 \(14\.2 ov\)/);
});

test('v57 merges Profile into fixed 3-line menu, removes top-right profile icon, wires real Notifications Center, and fixes settings gear SVG', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const $ = load(html);

  // Top-right profile icon removed from header
  assert.equal($('.cb-header .profile-button').length, 0, 'Profile button must be removed from top-right header');
  assert.equal($('.cb-header [data-route="account"]').length, 0, 'Account route must not be in top-right header');

  // Merged Profile Hero Card is first element inside #homeMenu
  const firstMenuBtn = $('#homeMenu > button').first();
  assert.equal(firstMenuBtn.attr('id'), 'homeMenuProfile');
  assert.equal(firstMenuBtn.attr('data-route'), 'account');
  assert.equal($('#homeMenu [data-route="account"]').length, 1, 'No duplicate account button in menu');

  // Real Notifications button + panel (bell no longer routes directly to stats)
  assert.equal($('.cb-header #notificationsButton').length, 1);
  assert.equal($('.cb-header #notificationsButton').attr('data-route'), undefined);
  assert.equal($('#notificationsPanel #notificationsList').length, 1);
  assert.equal($('#notificationsPanel #notifMarkRead').length, 1);
  assert.equal($('#notificationsPanel #notifClear').length, 1);

  // Precision symmetric gear icon & smooth bell icon
  const settingsPath = $('#i-settings path').attr('d') || '';
  assert.ok(settingsPath.startsWith('M19.4 15'), 'Settings icon uses crisp symmetric gear path');
  assert.equal($('#i-settings circle').attr('r'), '3');
  const bellPath = $('#i-bell path').first().attr('d') || '';
  assert.ok(bellPath.startsWith('M18 8A6 6'), 'Bell icon uses smooth rounded path');

  // Fixed positioning for #homeMenu so scrolling never hides the 3-line dropdown
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  assert.ok(css.includes('.design-v19 .cb-app .home-menu{\n  position:fixed!important;') || css.includes('.cb-app .home-menu{position:fixed'), '3-line menu uses fixed positioning');
  assert.match($('#appVersionBadge').text(), /Build v(5[7-9]|[6-9]\d|\d{3,})/);
});
