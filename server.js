const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 4173);
const ROOT = __dirname;
// Same data folder as 13.1, so Cumulative Stats you already saved carry over.
const DATA_DIR = process.env.DATA_DIR || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Courtwise-v13') : path.join(os.homedir(), '.courtwise-v13'));
const DATA = path.join(DATA_DIR, 'padel-data.json');
const SESSIONS = path.join(DATA_DIR, 'sessions.json');
const REPORT_KEY = process.env.REPORT_KEY || crypto.randomBytes(16).toString('hex');   // set REPORT_KEY on Render to use the set-up report
const BUILD = '2026.11.18.4500';
const ADMIN_PIN = process.env.PADEL_ADMIN_PIN || (process.env.NODE_ENV === 'production' ? '' : '2468');
if (!ADMIN_PIN) throw new Error('Set PADEL_ADMIN_PIN before starting this app in production.');
// store version: each group's admin creates their own password (kept as a salted hash in auth.json, never in the app data).
// Until one is created, the server PIN still works. A recovery code, shown once, lets the admin reset a forgotten password.
const AUTH_FILE = () => path.join(DATA_DIR, 'auth.json');
const readAuth = () => { try { return JSON.parse(fs.readFileSync(AUTH_FILE(), 'utf8')); } catch { return null; } };
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
const sameHash = (a, b) => { try { return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex')); } catch { return false; } };
const newRecovery = () => Array.from({ length: 3 }, () => crypto.randomBytes(2).toString('hex').toUpperCase()).join('-');
// Step 3 (Dec 12): a security question (picked from 5) lets the admin reset a forgotten password.
const SEC_QS = ["What was your mother’s maiden name?", "What was the name of your high school?", "What was the name of your first pet?", "In what city were you born?", "What was the make of your first car?"];
const normAns = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const resetTickets = new Map();   // one-time pass from a right answer to the reset page (10 minutes)
function saveAuth(password, recovery, sec) {
  const old = readAuth() || {}, salt = crypto.randomBytes(16).toString('hex'), rsalt = crypto.randomBytes(16).toString('hex');
  let qx = { q: old.q, qsalt: old.qsalt, qhash: old.qhash };   // keep the question unless a new one is given
  if (sec) { const qsalt = crypto.randomBytes(16).toString('hex'); qx = { q: sec.q, qsalt, qhash: hashPw(normAns(sec.answer), qsalt) }; }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(AUTH_FILE(), JSON.stringify({ salt, hash: hashPw(password, salt), rsalt, rhash: hashPw(recovery.replace(/[^A-Z0-9]/gi, '').toUpperCase(), rsalt), ...qx, at: new Date().toISOString() }));
}
function adminPassOK(pw) { const a = readAuth(); if (a && a.hash) return sameHash(hashPw(pw, a.salt), a.hash); return String(pw) === ADMIN_PIN; }
const pwProblem = (p1, p2) => !/^[A-Za-z0-9]{4,}$/.test(String(p1 || '')) ? 'Use at least 4 letters or numbers (for example 1234, golf or ace7). No spaces or symbols.' : String(p1) !== String(p2) ? 'The two passwords don’t match — type the same password twice.' : '';
fs.mkdirSync(DATA_DIR, { recursive: true });

const rosterSeed = [];   // a new club starts with an empty roster; the admin adds players

const now = () => new Date().toISOString();
const PRINT_DRAFTS = new Map();   // v78: line-ups saved for printing (id → { at, snap })
function localDate() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

// ---------- Sign-ins survive a server restart ----------
function loadSessions() {
  try {
    const s = JSON.parse(fs.readFileSync(SESSIONS, 'utf8'));
    return { admin: new Set(s.admin || []), players: new Map(Object.entries(s.players || {}).map(([k, v]) => [k, Number(v)])) };
  } catch { return { admin: new Set(), players: new Map() }; }
}
const { admin: sessions, players: playerSessions } = loadSessions();
function saveSessions() {
  while (sessions.size > 50) sessions.delete(sessions.values().next().value);
  while (playerSessions.size > 500) playerSessions.delete(playerSessions.keys().next().value);
  try { fs.writeFileSync(SESSIONS, JSON.stringify({ admin: [...sessions], players: Object.fromEntries(playerSessions) })); } catch {}
}

// ---------- Data file ----------
function initialState() {
  return {
    roster: rosterSeed.map((p, i) => ({ id: i + 1, name: p[0], rating: p[1], invited: p[2], attended: p[3], available: true, playerCode: String(10000000 + crypto.randomInt(90000000)) })),
    rounds: 3, games: 3, courts: 3, fairness: 55, balance: 75,
    schedule: [], scheduleId: '', playedDate: localDate(), cumulativeMatches: [], lastCommit: null, updatedAt: now()
  };
}
function normalize(s) {
  if (!Array.isArray(s.roster) || !Array.isArray(s.schedule)) throw new Error('invalid data');
  s.cumulativeMatches = Array.isArray(s.cumulativeMatches) ? s.cumulativeMatches : [];
  s.scheduleId = s.scheduleId || '';
  s.playedDate = s.playedDate || localDate();
  s.rounds = Number(s.rounds) || 3;
  s.games = Number(s.games) || 3;
  s.koth = s.koth === true;   // v49: 👑 King of the Hill format
  s.matchFormat = s.matchFormat === 'race' || s.matchFormat === 'total' ? s.matchFormat : '';   // v46: admin's pick ('' = by date)
  s.courts = Number(s.courts) || 3;
  s.lastCommit = s.lastCommit || null;
  s.venue = s.venue === 'indoor' ? 'indoor' : 'outdoor';
  s.altDay = s.altDay && Array.isArray(s.altDay.schedule) ? s.altDay : null;
  s.club = clubClean(s.club);   // store version: the club's own name, organizer and phone
  return s;
}
function writeStateFile(state) {
  const backup = DATA + '.bak', tmp = DATA + '.tmp', json = JSON.stringify(state, null, 2);
  if (fs.existsSync(DATA)) fs.copyFileSync(DATA, backup);
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, DATA);
}
function readStateRaw() {
  try { return normalize(JSON.parse(fs.readFileSync(DATA, 'utf8'))); } catch {}
  try { return normalize(JSON.parse(fs.readFileSync(DATA + '.bak', 'utf8'))); } catch {}
  const s = initialState(); writeStateFile(s); return s;
}
function readState() { const s = readStateRaw(); try { if (dayGuard(s)) writeUpdated(s); } catch {} return s; }
function writeUpdated(state) { state.updatedAt = now(); writeStateFile(state); return state; }
// ---------- Club settings (store version): every club sets its own name, organizer, phone and location ----------
const clubText = (v, max) => String(v == null ? '' : v).replace(/['`"\\<>${}]/g, m => (m === "'" ? '\u2019' : '')).replace(/\s+/g, ' ').trim().slice(0, max);
const SPORTS = {   // store version: sports the app supports (2-on-2 court sports)
  padel:      { name: 'Padel',           scoring: 'games',  target: 6,  winBy: 1, deciding: 'golden point' },
  pickleball: { name: 'Pickleball',      scoring: 'points', target: 11, winBy: 2, deciding: 'win by 2' },
  tennis:     { name: 'Tennis',          scoring: 'games',  target: 6,  winBy: 1, deciding: 'no-ad point' },
  platform:   { name: 'Platform Tennis', scoring: 'games',  target: 6,  winBy: 1, deciding: 'no-ad point' }
};
function clubClean(c) {
  c = c && typeof c === 'object' ? c : {};
  const num = (v, lim) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && Math.abs(n) <= lim ? n : ''; };
  return { sport: SPORTS[c.sport] ? c.sport : 'padel', name: clubText(c.name, 60) || 'My Club', admin: clubText(c.admin, 60) || 'the organizer', schedule: clubText(c.schedule, 40) || 'Match day',
    days: (Array.isArray(c.days) ? c.days : []).filter(d => ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].includes(d)).filter((d, i, a) => a.indexOf(d) === i),
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(c.time || '')) ? String(c.time) : '',
    times: c.times && typeof c.times === 'object' ? Object.fromEntries(Object.entries(c.times).filter(([d, t]) => ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].includes(d) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t)))) : {},
    sessionMins: Math.min(300, Math.max(0, Math.round(Number(c.sessionMins) || 0))),
    groupSize: Math.min(200, Math.max(0, Math.round(Number(c.groupSize) || 0))),
    venueName: clubText(c.venueName, 60), city: clubText(c.city, 60), zip: String(c.zip == null ? '' : c.zip).replace(/[^0-9A-Za-z \-]/g, '').trim().slice(0, 10),
    multiLoc: c.multiLoc === true,
    setting: ['indoor', 'outdoor', 'both'].includes(c.setting) ? c.setting : '',
    locations: (Array.isArray(c.locations) ? c.locations : []).slice(0, 20).map(l => ({ name: clubText(l && l.name, 60), zip: String(l && l.zip != null ? l.zip : '').replace(/[^0-9A-Za-z \-]/g, '').trim().slice(0, 10) })).filter(l => l.name || l.zip),
    setupDone: c.setupDone === true, hasLogo: c.hasLogo === true,
    decider: ['golden', 'noad', 'rally', 'tiebreak'].includes(c.decider) ? c.decider : '', by2: c.by2 === true || c.by2 === false ? c.by2 : null,
    sports: (Array.isArray(c.sports) ? c.sports : []).filter(k => SPORTS[k]).filter((k, i, a) => a.indexOf(k) === i),
    rules: c.rules && typeof c.rules === 'object' ? Object.fromEntries(Object.entries(c.rules).filter(([k]) => SPORTS[k]).map(([k, v]) => [k, { decider: ['golden', 'noad', 'rally', 'tiebreak'].includes(v && v.decider) ? v.decider : '', by2: v && (v.by2 === true || v.by2 === false) ? v.by2 : null }])) : {}, phone: clubText(c.phone, 30).replace(/[^0-9+()\-. ]/g, ''), lat: num(c.lat, 90), lon: num(c.lon, 180) };
}
// Plans: the price goes up with each extra sport a group adds. Change the prices here.
const PLANS = [
  { sports: 1, name: 'One sport',    price: '$4.99 / month' },
  { sports: 2, name: 'Two sports',   price: '$7.99 / month' },
  { sports: 3, name: 'Three sports', price: '$9.99 / month' },
  { sports: 4, name: 'All sports',   price: '$11.99 / month' }
];
const planFor = n => PLANS[Math.max(0, Math.min(PLANS.length, n || 1) - 1)];
const sportFile = k => path.join(DATA_DIR, `sport-${k}.json`);
const DECIDERS = { golden: ['Golden Point', 'GP'], noad: ['no-ad point', 'NA'], rally: ['deciding rally', 'DR'], tiebreak: ['tiebreak point', 'TB'] };
const SPORT_DECIDER = { padel: 'golden', pickleball: 'rally', tennis: 'noad', platform: 'noad' };
const clubOf = s => { const c = clubClean(s && s.club), sp = SPORTS[c.sport], dk = c.decider || SPORT_DECIDER[c.sport], by2 = c.by2 == null ? sp.winBy === 2 : c.by2;
  const sports = c.setupDone ? (c.sports.includes(c.sport) ? c.sports : [c.sport, ...c.sports]) : c.sports;
  return { ...c, sports, plan: planFor(sports.length), allPlans: PLANS, sportNames: Object.fromEntries(Object.keys(SPORTS).map(k => [k, SPORTS[k].name])), sportName: sp.name, scoring: sp.scoring, unit: sp.scoring === 'points' ? 'points' : 'games', target: sp.target, winBy: by2 ? 2 : 1, deciderKey: dk, deciderName: DECIDERS[dk][0], deciderShort: DECIDERS[dk][1], deciding: DECIDERS[dk][0] }; };
const siteHost = req => String((req && (req.headers['x-forwarded-host'] || req.headers.host)) || process.env.PUBLIC_HOST || 'localhost').split(',')[0].trim().replace(/[^a-zA-Z0-9.:\-]/g, '');
// store version: each sport has its own color. Padel keeps the original greens; other sports swap them for their own palette.
let SPORT_PALETTES = {};
try { SPORT_PALETTES = JSON.parse(fs.readFileSync(path.join(__dirname, 'palettes.json'), 'utf8')); } catch {}
function sportColors(text, s) {
  const pal = SPORT_PALETTES[clubOf(s).sport];
  if (!pal) return text;
  return String(text).replace(/#(155d49|17604a|13573f|153f30|1f7a4d|3fb67a|1d3327|eaf6ef|bfe3cc|dfe8e3|f4f7f3|d9ef9d)/gi, m => pal[m.toLowerCase()] || m);
}
async function zipLookup(zip) {
  try {
    const us = /^\d{5}$/.test(zip), ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json' + (us ? '&countryCode=US' : '') + '&name=' + encodeURIComponent(zip), { signal: ctl.signal });
    clearTimeout(t);
    const g = ((await r.json()) || {}).results; const x = g && g[0];
    return x ? { lat: Math.round(x.latitude * 1000) / 1000, lon: Math.round(x.longitude * 1000) / 1000, city: [x.name, x.admin1].filter(Boolean).join(', ') } : null;
  } catch { return null; }
}
function fillClub(text, s, req) {
  const c = clubOf(s), sport = c.sportName, first = c.admin.split(' ')[0] || c.admin, tel = c.phone.replace(/[^0-9+]/g, '');
  return String(text).replace(/\{\{(CLUBUP|CLUB|SPORTUP|SPORT|SCHEDULE|LOGOCSS|GROUPCSS|NEWCSS|SETCSS|SPORTKEY|DECIDERSHORT|DECIDER|UNIT|BY2|ADMINFIRST|ADMIN|PHONETEL|PHONE|SITE|LAT|LON)\}\}/g, (m, k) => ({ CLUBUP: c.name.toUpperCase(), CLUB: c.name, SPORTUP: sport.toUpperCase(), SPORT: sport, SCHEDULE: c.schedule, SPORTKEY: c.sport, DECIDER: c.deciderName, DECIDERSHORT: c.deciderShort, UNIT: c.unit, BY2: c.winBy === 2 ? '1' : '', LOGOCSS: c.hasLogo ? '' : 'display:none', NEWCSS: c.setupDone ? 'display:none' : '', SETCSS: c.setupDone ? '' : 'display:none', GROUPCSS: (c.name === 'My Club' && !c.hasLogo) ? 'display:none' : '', ADMINFIRST: first, ADMIN: c.admin, PHONETEL: tel, PHONE: c.phone || 'the organizer', SITE: siteHost(req), LAT: String(c.lat), LON: String(c.lon) })[k]);
}

function publicState(state) {
  const copy = JSON.parse(JSON.stringify(state));
  delete copy.lastCommit;
  delete copy.joinRequests;   // store: people asking to join are only for the admin
  (function hide(v) { if (Array.isArray(v)) return v.forEach(hide); if (v && typeof v === 'object') { delete v.playerCode; delete v.tier; delete v.email; delete v.phone; delete v.contact; delete v.age; Object.values(v).forEach(hide); } })(copy);
  return copy;
}

// ---------- "Ask a question": answered by Claude when ANTHROPIC_API_KEY is set on the server, otherwise from the club guide ----------
const ASK_GUIDE = [
  'The app: {{CLUB}} {{SPORT}} player app at {{SITE}}/player.html. Matches are Monday and Friday at 8:30 am. {{ADMIN}} runs the group and designed the app.',
  'Install: on iPhone open the link in Safari, tap Share then Add to Home Screen. On Android in Chrome tap Install. The app works on phones and computers.',
  'My Court tab: pick your name under Player (your phone remembers it). The green box shows the date, how many matches today, games per match and courts. Pick Match 1, 2 or 3 to see your court number, partner, your sub, opponents and the scorekeeper. Your team is always drawn at the bottom (YOUR SIDE), opponents at the top. Subs show next to the player they replace.',
  'Scorekeepers: every court in every match has one scorekeeper, marked with a star. The app picks them, usually the player with the highest attendance, and you keep score in every match you play that day, even as a sub. To enter a score: tap Enter the score, tap the team that won the court, tap the games the losing team won (the winners have 6), then Save score. Use Edit to fix a mistake. Scores go in one match at a time. Only the scorekeeper can enter that court\'s score. When the last court is saved, the day is saved to the stats automatically.',
  'Match format (rule change effective Monday Nov 23, 2026): a match is the FIRST TEAM TO WIN 6 GAMES (before Nov 23 it was a total of 6 games, e.g. 4-2). There are no ties: one team always reaches 6 (6-0 up to 6-5). Court time stays 25 minutes per match. If time is called before a team reaches 6: finish the point you are playing. If the game is then level, a Golden Point decides that game: the team that was serving keeps serving, from the box it would normally serve from. Then the team with more games wins the match (e.g. 4-3). If that leaves the games level (e.g. 4-4), including when the game Golden Point levels them, play ONE more Golden Point to decide the match: the team that last received now serves, serving from the right box. On every Golden Point the receiving team chooses which of its players receives the serve. The score stays as played. In the rankings a match Golden Point counts as half a game. To enter a time-called score: tap Time called early, enter both teams\' games, and if they are level tap who won the Golden Point.',
  'Golden Point: one deciding rally, no advantage; the receiving team chooses which of its two players receives the serve. Golden Point 3rd deuce: in a game, 1st deuce play advantage, 2nd deuce play advantage again, 3rd deuce the next rally is the Golden Point and wins the game. From Nov 23: when time is called, a level game is decided by a Golden Point, and if the match games are then level one more Golden Point decides the match (the team that last received serves, from the right box). On every Golden Point the receiving team chooses its receiver.',
  'Today\'s Results tab: every court with both teams, subs and score; a bar shows how many courts are saved; My matches shows only yours marked WON or LOST; tap a court to see it drawn.',
  'Stats tab: your rank card (rank, matches won-lost, share of games won, days played, best partner), the full player ranking with up/down arrows since the last play day, Teams today, Teams all-time and Your partners. Tap a column heading to sort, a name for details. Score = (games won + 6) / (games played + 12), shown out of 100, so the ranking settles as you play more. Attendance is not part of the ranking score. You are ranked once you have played 3 matches; if you miss 3 match days in a row you come off the ranking (your record is kept) until you have played 3 matches since coming back.',
  'Club rules: warm-ups done before 8:30. Answer the Spond invite within 8 days of play; a reminder goes out on the 8th day; courts are booked from players who accepted in Spond. If you cannot make it after accepting, find your own substitute and text {{ADMINFIRST}} right away. Every match ends within 25 minutes; if you finish early, exit the court. Disputes: settle it on your court; if you cannot agree, play the point over. If {{ADMINFIRST}} cannot be there, play goes on as usual with the posted line-up. Rain: if rain is likely, {{ADMINFIRST}} texts the day before asking who wants to play at Padel X.',
  'New this season: all scoring is in the app; everyone starts with a clean slate; subs come from attendance (the more you play, the less likely you are to be a sub); each sub is matched to one player; subs play at least half the match on the honor system and the player and sub get the same result; the app learns levels from results to keep matches close; miss 3 play days in a row and you go back to entry level.',
  'Padel basics: serve underhand after one bounce behind the service line, hit at or below the waist, diagonally into the box, two serves. A let that lands in is replayed unless it hits the fence. Let the serve bounce before returning. Your shot must bounce on their side before touching their glass or fence. You lose the point if the ball bounces twice on your side, you touch the net, it hits you or your partner, or you hit it twice. Change ends after the 1st game and every odd game. For anything else, the official FIP Rules of Padel apply.',
  'Help: the app tour (4 minutes, with voice) is at {{SITE}}/tour/ and under Rules, Watch the app tour. Printouts: Rules, Help and printouts. Dropouts and player changes: text {{ADMIN}} at {{PHONE}}.'
];
// v38: player scoring switch. Off (the default): no scorekeepers, and only the admin (or {{ADMINFIRST}}'s own player app, signed in
// with the admin PIN) can enter scores. On: the ★ scorekeepers enter scores from the player app, as before.
const playerScoringOn = s => s.playerScoring === true;
const adminPlayerId = s => Number(s.adminPlayerId) || 0;
const PAPER_GUIDE = 'Scores: there are no scorekeepers in the app right now. Write the games each team won on the paper score sheet at the courts (tick who won a Golden Point); {{ADMINFIRST}} enters the scores in the app, and they show under Today\'s Results.';
let KOTH_MINS = 20;
const KOTH_GUIDE = n => `TODAY IS KING OF THE HILL: 4 matches, each ${KOTH_MINS} minutes, first team to ${n} games. Golden Point rules apply for ties or when time is called. Match 1 is set by % wins (best 4 on the top court). Each player gets a number, #1 or #2, on the score sheet and keeps it all day; every team is one #1 and one #2. After each match the WINNERS MOVE UP one court and the LOSERS MOVE DOWN one court (top-court winners stay, bottom-court losers stay). On the paper score sheet each player writes his name on the line for the next match that matches his result and number, e.g. 'Ct 2 winner #1'. On each court Team 1 = the #1 from the first pair + the #2 from the second pair, Team 2 = the #1 from the second pair + the #2 from the first pair. A sub and the player he subbed for swap in the next match (the sub takes his spot and number). The winning team on the top court in Match 4 are the Kings of the Hill.`;
function formatGuide(s) {
  const n = scoreTotal(s), race = isRace(s), h = n / 2;
  if (s.koth) { KOTH_MINS = Number(s.matchMins) >= 1 && Number(s.matchMins) <= 50 ? Number(s.matchMins) : 20; return KOTH_GUIDE(n); }
  if (race) return `Match format (set by {{ADMINFIRST}} in the admin app, currently FIRST TEAM TO ${n} GAMES): the first team to win ${n} games wins the match. There are no ties: one team always reaches ${n} (${n}-0 up to ${n}-${n - 1}). Court time stays 25 minutes per match. If time is called before a team reaches ${n}: finish the point you are playing. If the game is then level, a Golden Point decides that game: the team that was serving keeps serving, from the box it would normally serve from. Then the team with more games wins the match (e.g. 4-3). If that leaves the games level (e.g. 4-4), including when the game Golden Point levels them, play ONE more Golden Point to decide the match: the team that last received now serves, serving from the right box. On every Golden Point the receiving team chooses which of its players receives the serve. The score stays as played. In the rankings a match Golden Point counts as half a game. {{ADMINFIRST}} can also set the format to first to 5 or first to 6 games, or best of 6 games (6 games in all).`;
  return `Match format (set by {{ADMINFIRST}} in the admin app, currently BEST OF ${n} GAMES): play ${n} games in all; the team with more games wins (e.g. 4-2).${Number.isInteger(h) ? ` If it ends ${h}-${h}, one Golden Point decides the match.` : ''} Court time stays 25 minutes per match. If time is called first: finish the point you are playing; not level → the score stands and more games wins; level → a Golden Point decides the match. On every Golden Point the receiving team chooses which of its players receives the serve. In the rankings a match Golden Point counts as half a game. {{ADMINFIRST}} can also set the format to first to 5 or first to 6 games.`;
}
const guideBase = s => ASK_GUIDE.map(p => /^Match format/.test(p) ? formatGuide(s) : p.replace('(the winners have 6)', isRace(s) ? `(the winners have ${scoreTotal(s)})` : '').replace(/From Nov 23: when time is called[^.]*\.[^.]*\./, isRace(s) ? 'When time is called, a level game is decided by a Golden Point, and if the match games are then level one more Golden Point decides the match (the team that last received serves, from the right box). On every Golden Point the receiving team chooses its receiver.' : 'When time is called and the games are level, a Golden Point decides the match. On every Golden Point the receiving team chooses its receiver.'));
const guideFor0 = s => playerScoringOn(s) ? guideBase(s) : guideBase(s).map(p => /^Scorekeepers:/.test(p) ? PAPER_GUIDE : p.replace('all scoring is in the app; ', ''));
const guideFor = s => guideFor0(s).map(p => fillClub(p, s, null));
const askHits = new Map(), joinHits = new Map();
function askLocal(q, guide = guideFor(readState())) {
  const words = String(q).toLowerCase().match(/[a-z0-9]+/g) || [], stop = new Set('the a an is are do does i my me to of in on for and or what how when who can if it you your we our with at be this that'.split(' '));
  const syn = { tie: 'level', tied: 'level', draw: 'level', even: 'level', gp: 'golden', deuce: 'golden', miss: 'cannot', cant: 'cannot', sick: 'cannot', dropout: 'substitute', sub: 'substitute', subs: 'substitute', score: 'scorekeeper', scores: 'scorekeeper', rank: 'ranking', ranked: 'ranking', install: 'home', download: 'install', phone: 'install', rain: 'rain', late: 'spond', invite: 'spond' };
  const keys = words.filter(w => !stop.has(w) && w.length > 1).flatMap(w => syn[w] ? [w, syn[w]] : [w]);
  const scored = guide.map(p => { const t = p.toLowerCase(); return { p, s: keys.reduce((n, k) => n + (t.includes(k) ? 1 : 0), 0) }; }).sort((a, b) => b.s - a.s);
  return scored[0] && scored[0].s ? scored.filter(x => x.s === scored[0].s).slice(0, 2).map(x => x.p).join('\n\n') : fillClub('I couldn’t find that in the club guide. Text {{ADMIN}} at {{PHONE}} for help.', readState(), null);
}
async function askClaude(q) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.ASK_MODEL || 'claude-haiku-5-5', max_tokens: 400,
      system: fillClub('You answer questions from players in the {{CLUB}} Monday and Friday 8:30 am padel group about their player app, club rules and padel. Use the guide below. Answer in 1-4 short, friendly sentences in plain English. If the guide does not cover it, give a short general padel answer if you are sure, otherwise say to text {{ADMINFIRST}} at {{PHONE}}. Never make up club policies, dates or scores.\n\nGUIDE:\n', readState(), null) + guideFor(readState()).join('\n'),
      messages: [{ role: 'user', content: String(q).slice(0, 600) }] })
  });
  if (!r.ok) throw new Error('ask ' + r.status);
  const j = await r.json();
  return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
}

// ---------- HTTP helpers ----------
function send(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); }
function bodyJson(req, limit = 2000000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', part => { body += part; if (body.length > limit) { reject(new Error('Request is too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid request')); } });
    req.on('error', reject);
  });
}
function serveFile(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let file = url.pathname === '/' ? '/index.html' : (url.pathname === '/players' || url.pathname === '/player') ? '/player.html' : url.pathname;
  if (url.pathname === '/tour') { res.writeHead(301, { Location: '/tour/' }); res.end(); return; }
  if (url.pathname === '/get') file = '/get.html';
  else if (file.endsWith('/')) file += 'index.html';
  // store version: each sport has its own icon (icons/<sport>/...); padel uses the files in the main folder
  const iconM = /^\/(icon(?:-180|-192|-512|-maskable-512)?\.(?:png|svg)|opening\.jpg)$/.exec(file);
  if (iconM) { try { const sp = clubOf(readStateRaw()).sport; if (sp !== 'padel') file = '/' + sp + '-' + iconM[1]; } catch {} }
  file = path.resolve(ROOT, '.' + decodeURIComponent(file));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  const types0 = { '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg' };
  // Audio is served with byte ranges: iPhones (Safari) only play audio from servers that support them.
  if (types0[path.extname(file)] === 'audio/mpeg') {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (m) {
        let start = m[1] === '' ? Math.max(0, st.size - Number(m[2])) : Number(m[1]), end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
        res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1, 'Cache-Control': 'public, max-age=3600' });
        fs.createReadStream(file, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': st.size, 'Cache-Control': 'public, max-age=3600' });
        fs.createReadStream(file).pipe(res);
      }
    });
    return;
  }
  fs.readFile(file, (err, bytes) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4' };
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    if (['.html', '.json', '.webmanifest'].includes(path.extname(file))) { let st = null; try { st = readStateRaw(); } catch {} res.end(sportColors(fillClub(bytes.toString('utf8'), st, req), st)); return; }
    res.end(bytes);
  });
}
const pinFails = new Map();
const bearer = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const isAdmin = req => sessions.has(bearer(req));
const scoreTotal = s => s && s.koth && clubOf(s).sport === 'padel' ? 5 : Math.max(1, Number(s && s.games) || 3);   // store: King of the Court in other sports uses the chosen target
const winBy2 = s => clubOf(s).winBy === 2;   // pickleball: a game must be won by 2 (11–9, 12–10, 13–11…)   // v70: 👑 King of the Hill = first to 5 games, 20 minutes, every match
// v41 rule change, effective Mon Nov 23, 2026: a match is FIRST TO 6 GAMES (was a total of 6 games). Court time stays 25 minutes.
// If time is called before a team reaches 6: a game in progress that is level is decided by a Golden Point. Then the team with more games
// wins; if the games are level, ONE more Golden Point decides the match (the team that served last receives and picks its receiver).
// Days before the change keep the old "total games" rule, so saved history is unchanged.
const RACE_FROM = process.env.RACE_FROM || '2026-11-23';
// v46: the admin picks the match format — 'total' (best of 6: a set number of games, more games wins) or 'race' (first team to 5 or 6).
// No pick yet ('') → by date, as before. Saved matches remember their own format, so history is never re-scored.
const isRace = s => { if (s && s.matchFormat === 'race') return true; if (s && s.matchFormat === 'total') return false; return String((s && s.playedDate) || '') >= RACE_FROM; };
const fmtText = (race, total) => race ? `first team to ${total} games` : `best of ${total} games (${total} games in all)`;
// Scores are in games. No ties: a Golden Point (gp = 1 or 2, the team that won it) decides a LEVEL match only.
// If time is called (25 minutes), the point in progress is played out; the games may then add up to less than the full total.
// Not level → the team with more games wins the court. Level → a Golden Point decides it.
function scoreOK(s1, s2, total, gp, race, by2) {
  const a = Number(s1), b = Number(s2), g = gp === 1 || gp === 2;
  if (s1 === '' || s2 === '' || s1 == null || s2 == null || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
  if (race && by2) { const hi = Math.max(a, b), lo = Math.min(a, b); return (hi === total && lo <= total - 2 && !g) || (hi > total && hi - lo === 2 && !g) || (a < total && b < total && (a === b ? g : !g)); }
  if (race) return (Math.max(a, b) === total && Math.min(a, b) < total && !g) || (a < total && b < total && (a === b ? g : !g));   // first to 6, or time called: more games wins, level → match Golden Point
  return a + b <= total && (a !== b || g);
}
function gpFor(s1, s2, total, gp, race) { const a = Number(s1), b = Number(s2), g = gp === 1 || gp === 2;
  if (race) return a === b && a < total && g ? gp : 0;
  return a === b && g ? gp : 0; }
// Add the finished day to Cumulative Stats and reset Match Day to zero for the next day's play.
const gamesOf = (s, m) => Number(m && m.games) || scoreTotal(s);   // v54: a match can have its own target (King of the Hill Match 4: first to 5)
function saveScore(s, match, input, by) {
  const total = gamesOf(s, match), race = isRace(s), s1 = String(input.s1 ?? ''), s2 = String(input.s2 ?? ''), a = Number(s1), b = Number(s2), gp = gpFor(s1, s2, total, Number(input.gp) || 0, race);
  if (race && winBy2(s)) {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || hi > total + 40) return { error: `Enter points for both teams — game to ${total}, win by 2.` };
    if (hi >= total && hi - lo < 2) return { error: `A game must be won by 2 points (e.g. ${total}–${total - 2} or ${total + 1}–${total - 1}).` };
    if (hi > total && hi - lo !== 2) return { error: `Past ${total}, the game ends as soon as one team is 2 points ahead (e.g. ${total + 1}–${total - 1}).` };
    if (a === b && !gp) return { error: `Time was called with the score level at ${a}–${b} — pick which team won the deciding point.` };
    match.s1 = s1; match.s2 = s2; match.gp = gp; match.submittedBy = by; match.scoreSaved = true;
    return { ok: true };
  }
  if (race) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a > total || b > total) return { error: `Enter games for both teams — first to ${total} wins.` };
    if (a === total && b === total) return { error: `Only one team can reach ${total} games.` };
    if (a === b && !gp) return { error: `Time was called with the games level at ${a}–${b} — pick which team won the match Golden Point.` };
    match.s1 = s1; match.s2 = s2; match.gp = gp; match.submittedBy = by; match.scoreSaved = true;
    return { ok: true };
  }
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a + b > total) return { error: `Enter games for both teams — they can add up to ${total} at most.` };
  if (a === b && !gp) return { error: `The games are level at ${a}–${b}. Pick which team won the Golden Point.` };
  if (!scoreOK(s1, s2, total, gp)) return { error: `The two scores must add up to ${total} games.` };
  match.s1 = s1; match.s2 = s2; match.gp = gp; match.submittedBy = by; match.scoreSaved = true;
  return { ok: true };
}
function commitDay(s) {
  const total = scoreTotal(s), matches = s.schedule.flatMap(r => (r.matches || []).map(m => ({ round: Number(r.round), ...m })));
  if (!matches.length) return { error: 'There are no scheduled matches to add.' };
  const unsaved = matches.filter(m => !m.scoreSaved || !scoreOK(m.s1, m.s2, gamesOf(s, m), Number(m.gp) || 0, isRace(s), winBy2(s)));
  if (unsaved.length) return { error: `Save all ${matches.length} court scores first. ${unsaved.length} still need a saved score.` };
  const commitId = crypto.randomBytes(6).toString('hex'), existing = new Set(s.cumulativeMatches.map(m => m.id));
  let added = 0;
  for (const m of matches) {
    const id = `${s.playedDate}:${s.scheduleId}:${m.round}:${m.court}`;
    if (existing.has(id)) continue;
    s.cumulativeMatches.push({ id, commitId, date: s.playedDate, scheduleId: s.scheduleId, round: m.round, court: m.court, courtNo: Number((s.courtNums || [])[m.court - 1]) || m.court, teams: m.teams, subbedOut: Array.isArray(m.subbedOut) ? m.subbedOut : [], subs: Array.isArray(m.subs) ? m.subs : [], s1: String(m.s1), s2: String(m.s2), gp: Number(m.gp) || 0, race: isRace(s), games: gamesOf(s, m), submittedBy: m.submittedBy || '' });
    existing.add(id); added++;
  }
  const here = new Set(s.schedule.flatMap(r => [...(r.matches || []).flatMap(m => (m.players || []).map(p => p.id)), ...(r.rest || []).map(p => p.id)]));
  const attendance = { commitId, date: s.playedDate, invited: s.roster.map(p => p.id), attended: s.roster.filter(p => here.has(p.id)).map(p => p.id) };
  applyAttendance(s, attendance, +1);
  s.attendanceLog = [...(s.attendanceLog || []), attendance];
  s.lastCommit = { commitId, date: s.playedDate, scheduleId: s.scheduleId, schedule: s.schedule, attendance, committedAt: now() };
  // Players should never be left looking at an old line-up from another day: if the published line-up isn't the one just played, take it down.
  setPubList(s, pubList(s).filter(e => !(e.date === s.playedDate && e.scheduleId !== s.scheduleId)));
  if (s.published && s.published.scheduleId !== s.scheduleId && s.published.date === s.playedDate) s.published = null;
  const doneDate = s.playedDate;
  s.schedule = []; s.scheduleId = ''; s.altDay = null; s.venue = 'outdoor';
  let promoted = '';
  if (s.planned && s.planned.playedDate && s.planned.playedDate > doneDate) { const p = s.planned; s.planned = null; unparkDay(s, p); promoted = s.playedDate; if (s.playedDate > localDate()) s.approvedFutureDate = s.playedDate; }   // v38: the planned day moves up
  return { ok: true, added, date: doneDate, promoted };
}
// The day saves itself once every court has a saved score.
function autoCommit(s) { if (s.schedule.some(r => r.kothWait || !(r.matches || []).length)) return null;   // v49: King of the Hill — the day isn't over until every match is built and saved
  const all = s.schedule.flatMap(r => r.matches || []); if (!all.length || !all.every(m => m.scoreSaved && scoreOK(m.s1, m.s2, gamesOf(s, m), Number(m.gp) || 0, isRace(s), winBy2(s)))) return null; const r = commitDay(s); return r.ok ? r : null; }
// Attendance: every roster player was invited to the day; everyone checked in (playing or sub) attended.
function applyAttendance(s, entry, sign) {
  for (const p of s.roster) {
    if (entry.invited.includes(p.id)) p.invited = Math.max(0, (Number(p.invited) || 0) + sign);
    if (entry.attended.includes(p.id)) p.attended = Math.max(0, (Number(p.attended) || 0) + sign);
  }
}
// ⌚ Watch scoring helpers: short names, court labels and every legal score for a court written out in words.
function watchKit(s) {
  const total = scoreTotal(s);
  const short = p => { const w = String((p && p.name) || '?').trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}` : w[0]; };
  const team = (m, i) => ((m.teams || [])[i] || []).map(short).join('/');
  const ctNo = c => Number((s.courtNums || [])[c - 1]) || c;
  const tag = (r, m) => `M${r} Ct${ctNo(Number(m.court))}`;
  const label = (r, m) => `${tag(r, m)}${m.scoreSaved ? ` ✓${m.s1}-${m.s2}` : ''}: ${team(m, 0)} v ${team(m, 1)}`;
  const options = (r, m) => { const total = gamesOf(s, m), A = team(m, 0), B = team(m, 1), L = [], pre = tag(r, m) + ' · ';
    if (isRace(s)) {   // v41: first to 6; time called → Golden Point decides
      for (let l = 0; l < total; l++) L.push([pre + `${A} win ${total}–${l}`, total, l, 0]);
      for (let l = 0; l < total; l++) L.push([pre + `${B} win ${total}–${l}`, l, total, 0]);
      for (let sum = 2 * total - 2; sum >= 0; sum--) for (let a = Math.min(sum, total - 1); a >= 0 && sum - a < total; a--) { const b = sum - a;
        if (a > b) L.push([pre + `⏱ ${A} win ${a}–${b}`, a, b, 0]); else if (b > a) L.push([pre + `⏱ ${B} win ${b}–${a}`, a, b, 0]);
        else { L.push([pre + `⏱ ${a}–${a}, Golden Pt ${A}`, a, b, 1]); L.push([pre + `⏱ ${a}–${a}, Golden Pt ${B}`, a, b, 2]); } }
      return L; }
    for (let w = total; w > total / 2; w--) L.push([pre + `${A} win ${w}–${total - w}`, w, total - w, 0]);
    for (let w = Math.floor(total / 2) + 1; w <= total; w++) L.push([pre + `${B} win ${w}–${total - w}`, total - w, w, 0]);
    if (total % 2 === 0) { const h = total / 2; L.push([pre + `${h}–${h}, Golden Pt ${A}`, h, h, 1]); L.push([pre + `${h}–${h}, Golden Pt ${B}`, h, h, 2]); }
    for (let sum = total - 1; sum >= 0; sum--) for (let a = sum; a >= 0; a--) { const b = sum - a;
      if (a > b) L.push([pre + `⏱ ${A} win ${a}–${b}`, a, b, 0]); else if (b > a) L.push([pre + `⏱ ${B} win ${b}–${a}`, a, b, 0]);
      else { L.push([pre + `${a}–${a}, Golden Pt ${A}`, a, b, 1]); L.push([pre + `${a}–${a}, Golden Pt ${B}`, a, b, 2]); } }
    return L; };
  return { team, tag, label, options };
}
const findMatch = (s, round, court) => s.schedule.find(x => Number(x.round) === round)?.matches?.find(x => Number(x.court) === court);


// ---------- match-day alerts (Web Push) ----------
// Built in, no extra packages: phones that turned on alerts get a notification when a new line-up is published.
// Keys and sign-ups live in DATA_DIR/push.json (the keys are made once; PUSH_PUBLIC_KEY / PUSH_PRIVATE_KEY can override them).
const https = require('node:https');
const PUSH = path.join(DATA_DIR, 'push.json');
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function readPush() {
  let p = {};
  try { p = JSON.parse(fs.readFileSync(PUSH, 'utf8')); } catch {}
  p.subs = Array.isArray(p.subs) ? p.subs : [];
  if (process.env.PUSH_PUBLIC_KEY && process.env.PUSH_PRIVATE_KEY) { p.publicKey = process.env.PUSH_PUBLIC_KEY; p.privateKey = process.env.PUSH_PRIVATE_KEY; }
  if (!p.publicKey || !p.privateKey) { const e = crypto.createECDH('prime256v1'); e.generateKeys(); p.publicKey = b64u(e.getPublicKey()); p.privateKey = b64u(e.getPrivateKey()); writePush(p); }
  return p;
}
// ---------- Player set-up tracking: who finished the practice, opened the live app, put it on their home screen ----------
// Each phone keeps a random id; picking a name in the live app ties that phone to the player. Stored in DATA_DIR/setup.json.
const SETUP = path.join(DATA_DIR, 'setup.json');
function readSetup() { try { const d = JSON.parse(fs.readFileSync(SETUP, 'utf8')); if (d && typeof d.devs === 'object') return d; } catch {} return { devs: {} }; }
function writeSetup(d) { const tmp = SETUP + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d)); fs.renameSync(tmp, SETUP); }
function trackEvent(input, rosterIds) {
  const dev = String(input.dev || ''), ev = String(input.ev || '');
  if (!/^[a-z0-9]{8,32}$/.test(dev) || !['practice', 'live', 'home', 'alerts', 'name', 'koth'].includes(ev)) return false;
  const d = readSetup();
  if (!d.devs[dev]) { if (Object.keys(d.devs).length >= 3000) return false; d.devs[dev] = {}; }
  const x = d.devs[dev], t = now(), pid = Number(input.pid) || 0;
  if (pid && rosterIds.has(pid)) x.pid = pid;
  if (ev === 'practice' && !x.practiceAt) x.practiceAt = t;
  if (ev === 'live' && !x.liveAt) x.liveAt = t;
  if (ev === 'home' && !x.homeAt) x.homeAt = t;
  if (ev === 'alerts' && !x.alertsAt) x.alertsAt = t;
  if (ev === 'koth') { if (!x.kothAt) x.kothAt = t; x.kothLast = t; x.kothN = (x.kothN || 0) + (input.again ? 0 : 1); }   // v74: 👑 opened the King of the Hill walk-through
  x.seenAt = t; writeSetup(d); return true;
}
function setupReport(s) {
  const d = readSetup(), subs = readPush().subs || [], by = new Map();
  for (const x of Object.values(d.devs)) { if (!x.pid) continue; const r = by.get(x.pid) || {}; for (const k of ['practiceAt', 'liveAt', 'homeAt', 'alertsAt']) if (x[k] && (!r[k] || x[k] < r[k])) r[k] = x[k]; if (x.seenAt && (!r.seenAt || x.seenAt > r.seenAt)) r.seenAt = x.seenAt; by.set(x.pid, r); }
  const alertIds = new Set(subs.map(x => Number(x.playerId)).filter(Boolean));
  const unnamed = Object.values(d.devs).filter(x => !x.pid && x.practiceAt).length;
  return { players: s.roster.map(p => { const r = by.get(p.id) || {}; return { id: p.id, name: p.name, here: p.available !== false, practiceAt: r.practiceAt || '', liveAt: r.liveAt || r.homeAt || '', homeAt: r.homeAt || '', alerts: alertIds.has(p.id) || !!r.alertsAt, seenAt: r.seenAt || '' }; }), unnamedPractice: unnamed, at: now() };
}
function writePush(p) { const tmp = PUSH + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(p, null, 2)); fs.renameSync(tmp, PUSH); }
function vapidAuth(endpoint, p) {
  const pub = unb64u(p.publicKey), aud = new URL(endpoint).origin;
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: p.privateKey }, format: 'jwk' });
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.PUSH_CONTACT || 'mailto:support@example.com' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${p.publicKey}`;
}
// RFC 8291 message encryption (aes128gcm)
function encryptPush(sub, text) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth), e = crypto.createECDH('prime256v1'), as = e.generateKeys(), shared = e.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce), enc = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = 65;
  return Buffer.concat([head, as, enc]);
}
function sendPush(sub, msg, p) {
  return new Promise(resolve => {
    try {
      const body = encryptPush(sub, JSON.stringify(msg)), u = new URL(sub.endpoint);
      const req = https.request({ method: 'POST', hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, timeout: 15000,
        headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, TTL: '86400', Urgency: 'high', Authorization: vapidAuth(sub.endpoint, p) } },
        r => { r.resume(); resolve(r.statusCode); });
      req.on('error', () => resolve(0)); req.on('timeout', () => { req.destroy(); resolve(0); });
      req.end(body);
    } catch { resolve(0); }
  });
}
async function pushAll(msg) {
  try { const st = readStateRaw(); msg = { ...msg, title: fillClub(msg.title || '', st, null), body: fillClub(msg.body || '', st, null) }; } catch {}
  const p = readPush(); if (!p.subs.length) return 0;
  const codes = await Promise.all(p.subs.map(s => sendPush(s, msg, p)));
  const gone = new Set(p.subs.filter((s, i) => codes[i] === 404 || codes[i] === 410).map(s => s.endpoint));
  if (gone.size) { const q = readPush(); q.subs = q.subs.filter(s => !gone.has(s.endpoint)); writePush(q); }
  return codes.filter(c => c >= 200 && c < 300).length;
}
// Published line-ups: one per play date, so players can look ahead (e.g. Friday) while today is being played.
function pubList(s) { const L = Array.isArray(s.publishedList) ? s.publishedList.filter(e => e && Array.isArray(e.schedule)) : []; if (s.published && !L.some(e => e.scheduleId === s.published.scheduleId)) L.push(s.published); return L; }
function setPubList(s, L) { const today = localDate(), cut = new Date(Date.parse(today + 'T12:00:00Z') - 14 * 864e5).toISOString().slice(0, 10);
  s.publishedList = L.filter(e => String(e.date) >= cut).sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-8); }
// Rain plan: a second (indoor) line-up for the same day. The one being worked on lives in s.schedule; the other waits in s.altDay.
function stashDay(s) { return { venue: s.venue || 'outdoor', schedule: s.schedule, scheduleId: s.scheduleId, playedDate: s.playedDate, courts: s.courts, courtNums: s.courtNums, rounds: s.rounds, here: s.roster.filter(p => p.available !== false).map(p => p.id), koth: !!s.koth, americano: !!s.americano, matchFormat: s.matchFormat, games: s.games }; }   // v76: game type travels with each line-up
function unstashDay(s, a) { s.venue = a.venue === 'indoor' ? 'indoor' : 'outdoor'; s.schedule = a.schedule || []; s.scheduleId = a.scheduleId || ''; if (a.courts) s.courts = a.courts; if (a.courtNums) s.courtNums = a.courtNums; if (a.rounds) s.rounds = a.rounds;
  if ('koth' in a) { s.koth = !!a.koth; s.americano = !!a.americano; if (a.matchFormat) s.matchFormat = a.matchFormat; if (a.games) s.games = a.games; }
  const here = new Set(a.here || []); for (const p of s.roster) p.available = here.has(p.id); }
// v38: plan ahead. One more day can wait in s.planned while Match Day keeps the current one (e.g. Fri 13 live, Mon 16 planned).
function parkDay(s) { return { ...stashDay(s), altDay: s.altDay || null, parkedAt: now() }; }
function unparkDay(s, a) { unstashDay(s, a); s.playedDate = a.playedDate; s.altDay = a.altDay || null; }
function swapDays(s) { const cur = parkDay(s), nxt = s.planned; unparkDay(s, nxt); s.planned = (cur.schedule || []).length || cur.altDay ? cur : null; if (s.playedDate > localDate()) s.approvedFutureDate = s.playedDate; }
// Reopening a saved day: whatever is on Match Day now (another day) waits as the planned day.
function parkForReopen(s, c) { if (!(s.schedule || []).length) return true; if (s.playedDate === c.date || s.planned) return false; s.planned = parkDay(s); s.schedule = []; s.scheduleId = ''; s.altDay = null; return true; }
// When the planned day is the earlier one and its date has come, it goes back on Match Day by itself (unless the admin switched today).
function dayGuard(s) { const t = localDate(); if (s.planned && s.planned.playedDate && s.planned.playedDate < s.playedDate && t >= s.planned.playedDate && s.manualDayOn !== t) { swapDays(s); return true; } return false; }
function dropPub(s, sid) { if (!sid) return; setPubList(s, pubList(s).filter(e => e.scheduleId !== sid)); if (s.published && s.published.scheduleId === sid) s.published = pubList(s).find(e => e.scheduleId === s.scheduleId) || null; }
function lineupMsg(snap) {
  const d = snap.date ? new Date(snap.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : 'today';
  if (snap.venue === 'indoor') return { title: '{{CLUB}} {{SPORT}} · ☔ rain plan: indoor line-up', body: `${d}: an INDOOR line-up is posted. Open the player app and pick it under Game to see your court.`, url: '/player.html', tag: 'lineup-' + (snap.scheduleId || '') };
  return { title: '{{CLUB}} {{SPORT}} · the line-up is out', body: `${d}: open the player app to see your court, partner and opponents.`, url: '/player.html', tag: 'lineup-' + (snap.scheduleId || '') };
}
// NOTE: the server no longer clears Match Day when it starts or when the admin signs in.
// Match Day is only cleared when the day is saved to Cumulative Stats.
readState();

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url.split('?')[0];

    if (req.method === 'GET' && url === '/api/health') return send(res, 200, { app: 'courtwise-padel-matchmaker', build: BUILD });

    // store version: the group's own logo (uploaded by the admin, kept with the data)
    if (req.method === 'GET' && url === '/club-logo.png') {
      const lf = path.join(DATA_DIR, 'club-logo.png');
      if (!fs.existsSync(lf)) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' }); return res.end(fs.readFileSync(lf));
    }
    // store version: a group can play several sports. Each sport keeps its own players, matches and stats;
    // the group's name, logo, organizer and location are shared. Switching saves one sport and opens the other.
    if (req.method === 'POST' && ['/api/admin/sports/add', '/api/admin/sports/switch', '/api/admin/sports/remove'].includes(url)) {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const q = await bodyJson(req, 2000), st = readState(), c = clubOf(st), to = String(q.sport || '');
      if (!SPORTS[to]) return send(res, 400, { error: 'Pick a sport.' });
      const gameData = s => { const g = JSON.parse(JSON.stringify(s)); delete g.club; delete g.joinRequests; return g; };
      const rules = { ...(st.club.rules || {}), [c.sport]: { decider: st.club.decider || '', by2: st.club.by2 == null ? null : st.club.by2 } };
      if (url.endsWith('remove')) {
        if (to === c.sport) return send(res, 400, { error: 'Switch to another sport before removing this one.' });
        const stamp = now().replace(/[:.]/g, '-');
        try { if (fs.existsSync(sportFile(to))) fs.renameSync(sportFile(to), path.join(DATA_DIR, `sport-${to}.removed-${stamp}.json`)); } catch {}
        st.club = clubClean({ ...st.club, sports: c.sports.filter(k => k !== to), rules });
        writeUpdated(st); return send(res, 200, { ok: true, club: clubOf(st) });
      }
      if (to === c.sport) return send(res, 200, { ok: true, club: c });
      const adding = url.endsWith('add');
      if (adding && c.sports.includes(to)) return send(res, 400, { error: 'That sport is already in your list.' });
      if (!adding && !c.sports.includes(to)) return send(res, 400, { error: 'Add that sport first.' });
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(sportFile(c.sport), JSON.stringify(gameData(st), null, 2));   // keep the sport we're leaving
      let next = null;
      if (!adding) { try { next = JSON.parse(fs.readFileSync(sportFile(to), 'utf8')); } catch {} }
      if (!next) {
        next = initialState();
        if (adding && q.copyPlayers) next.roster = st.roster.map(p => ({ id: p.id, name: p.name, phone: p.phone, email: p.email, contact: p.contact, age: p.age, playerCode: p.playerCode, tier: '', rating: 0, invited: 0, attended: 0, available: true }));
        const sp = SPORTS[to]; next.games = sp.target; next.matchFormat = 'race';
        next.courts = st.courts; next.matchMins = st.matchMins; next.venue = st.venue; next.playerScoring = st.playerScoring; next.scoreMode = st.scoreMode;
      }
      const r = rules[to] || { decider: '', by2: null };
      next.club = clubClean({ ...st.club, sport: to, sports: adding ? [...c.sports, to] : c.sports, rules, decider: r.decider, by2: r.by2 });
      next.joinRequests = st.joinRequests || [];
      const ns = normalize(next); writeUpdated(ns);
      return send(res, 200, { ok: true, club: clubOf(ns) });
    }
    // store version (testing): start over as a brand-new group — a backup is written first
    if (req.method === 'POST' && url === '/api/admin/start-over') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const q = await bodyJson(req, 2000);
      if (String(q.confirm || '').trim().toUpperCase() !== 'START OVER') return send(res, 400, { error: 'Type START OVER to confirm.' });
      const stamp = factoryReset();
      return send(res, 200, { ok: true, backup: `padel-data.before-start-over-${stamp}.json` });
    }
    // TEST APP ONLY (needs test-mode.txt next to server.js): the 🧪 "Start the test over" link on the welcome screen
    // makes the app brand new, like a first download (no group, no password, no players). Delete test-mode.txt for the store release.
    if (req.method === 'GET' && url === '/api/test/mode') return send(res, 200, { test: fs.existsSync(path.join(ROOT, 'test-mode.txt')) });
    if (req.method === 'POST' && url === '/api/test/fresh-open') {
      if (!fs.existsSync(path.join(ROOT, 'test-mode.txt'))) return send(res, 404, { error: 'Not in test mode' });
      const stamp = factoryReset();
      try {   // keep only the 5 newest copies made by fresh opens, so the disk doesn't fill up
        const olds = fs.readdirSync(DATA_DIR).filter(n => n.includes('.before-start-over-')).sort();
        const stamps = [...new Set(olds.map(n => n.split('.before-start-over-')[1]))].sort();
        const drop = new Set(stamps.slice(0, Math.max(0, stamps.length - 5)));
        for (const n of olds) if (drop.has(n.split('.before-start-over-')[1])) fs.unlinkSync(path.join(DATA_DIR, n));
      } catch {}
      return send(res, 200, { ok: true, fresh: true, stamp });
    }
    if (req.method === 'POST' && url === '/api/admin/logo') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 700000), lf = path.join(DATA_DIR, 'club-logo.png'), st = readState();
      if (input.remove) { try { fs.unlinkSync(lf); } catch {} st.club = clubClean({ ...st.club, hasLogo: false }); writeUpdated(st); return send(res, 200, { ok: true, hasLogo: false }); }
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(input.png || ''));
      const buf = m ? Buffer.from(m[1], 'base64') : null;
      if (!buf || buf.length > 500000 || buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') return send(res, 400, { error: 'Please choose a picture file (PNG or JPG).' });
      fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(lf, buf);
      st.club = clubClean({ ...st.club, hasLogo: true }); writeUpdated(st);
      return send(res, 200, { ok: true, hasLogo: true });
    }
    // store version: players ask to join; the admin approves or declines on the Roster tab
    if (req.method === 'POST' && url === '/api/join') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), t = Date.now();
      const hits = (joinHits.get(ip) || []).filter(x => t - x < 3600000); if (hits.length >= 8) return send(res, 429, { error: 'Too many requests — please try again later.' }); hits.push(t); joinHits.set(ip, hits);
      const q = await bodyJson(req, 5000), st = readState(), txt = (v, n) => clubText(v, n);
      const name = txt(q.name, 40), phone = txt(q.phone, 30).replace(/[^0-9+()\-. ]/g, ''), email = txt(q.email, 80).toLowerCase(), contact = ['text', 'call', 'email', 'whatsapp'].includes(q.contact) ? q.contact : 'text';
      if (!name || name.length < 2) return send(res, 400, { error: 'Please enter your name.' });
      if (contact === 'email' ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) : phone.replace(/\D/g, '').length < 7) return send(res, 400, { error: contact === 'email' ? 'Please enter a valid email.' : 'Please enter your mobile number.' });
      st.joinRequests = Array.isArray(st.joinRequests) ? st.joinRequests : [];
      if (st.joinRequests.length >= 100) return send(res, 429, { error: 'The organizer has a lot of requests waiting — please try again later.' });
      const lc = name.toLowerCase();
      if (st.roster.some(p => String(p.name).trim().toLowerCase() === lc) || st.joinRequests.some(r => r.name.toLowerCase() === lc)) return send(res, 200, { ok: true, already: true });
      const tier = ['good', 'better', 'best'].includes(q.tier) ? q.tier : '', age = Number(q.age) >= 5 && Number(q.age) <= 110 ? Math.round(Number(q.age)) : '';
      st.joinRequests.push({ id: crypto.randomBytes(6).toString('hex'), name, phone, email, contact, tier, age, at: now() });
      writeUpdated(st);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (url === '/api/admin/join/approve' || url === '/api/admin/join/decline')) {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const q = await bodyJson(req, 2000), st = readState(); st.joinRequests = Array.isArray(st.joinRequests) ? st.joinRequests : [];
      const r = st.joinRequests.find(x => x.id === String(q.id || ''));
      if (!r) return send(res, 404, { error: 'That request is gone — refresh the page.' });
      st.joinRequests = st.joinRequests.filter(x => x !== r);
      let added = null;
      if (url.endsWith('approve') && !st.roster.some(p => String(p.name).trim().toLowerCase() === r.name.toLowerCase())) {
        const id = Math.max(0, ...st.roster.map(p => Number(p.id) || 0)) + 1;
        added = { id, name: r.name, phone: r.phone, email: r.email, contact: r.contact, tier: r.tier, age: r.age, rating: 0, invited: 0, attended: 0, available: true, playerCode: String(10000000 + crypto.randomInt(90000000)) };
        st.roster.push(added);
      }
      writeUpdated(st);
      return send(res, 200, { ok: true, added: added ? { id: added.id, name: added.name, playerCode: added.playerCode } : null });
    }
    if (req.method === 'GET' && url === '/api/club') { const st = readState(); return send(res, 200, { ...clubOf(st), adminPlayerId: Number(st.adminPlayerId) || 0 }); }
    if (req.method === 'POST' && url === '/api/admin/club') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 5000), st = readState(), prev = clubClean(st.club);
      const keepSport = prev.setupDone && input.sport && input.sport !== prev.sport ? prev.sport : null;   // after setup, sports are added/switched in Your sports
      st.club = clubClean({ ...prev, ...input, hasLogo: prev.hasLogo, sports: prev.sports, rules: prev.rules, ...(keepSport ? { sport: keepSport } : {}) });
      if (!prev.setupDone && st.club.setupDone) st.club = clubClean({ ...st.club, sports: [st.club.sport] });
      // the ZIP code decides where the weather comes from (looked up once, when it changes)
      // a new sport (or first setup) starts on that sport's usual game: padel/tennis 1st to 6 games, pickleball game to 11
      if (st.club.sport !== prev.sport || (st.club.setupDone && !prev.setupDone)) {
        const sp = SPORTS[st.club.sport]; st.games = sp.target;
        if (st.club.sport !== prev.sport) st.club = clubClean({ ...st.club, decider: 'decider' in input ? input.decider : '', by2: 'by2' in input && st.club.sport === input.sport && input.by2 !== undefined ? input.by2 : null }); st.koth = false; st.kothMode = null; st.americano = false; st.matchFormat = 'race';
      }
      if (st.club.zip && (st.club.zip !== prev.zip || st.club.lat === '')) {
        const g = await zipLookup(st.club.zip);
        if (g) st.club = clubClean({ ...st.club, lat: g.lat, lon: g.lon, city: g.city || st.club.city });
      } else if (!st.club.zip) st.club = clubClean({ ...st.club, lat: '', lon: '' });
      // setup questionnaire: also sets the app's match settings
      if (input.setup && typeof input.setup === 'object') {
        const q = input.setup, n = (v, lo, hi) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= lo && x <= hi ? x : null; };
        if (n(q.courts, 1, 50) != null) st.courts = n(q.courts, 1, 50);
        if (n(q.rounds, 1, 8) != null) st.rounds = n(q.rounds, 1, 8);
        if (n(q.matchMins, 1, 50) != null) st.matchMins = n(q.matchMins, 1, 50);
        if (typeof q.playerScoring === 'boolean') st.playerScoring = q.playerScoring;
        if (['admin', 'players', 'switch'].includes(q.scoreMode)) st.scoreMode = q.scoreMode;
        if (q.venue === 'indoor' || q.venue === 'outdoor') st.venue = q.venue;
      }
      if ('adminPlayerId' in input) { const id = Number(input.adminPlayerId) || 0; st.adminPlayerId = st.roster.some(p => p.id === id) ? id : 0; }
      writeUpdated(st);
      return send(res, 200, { ok: true, club: clubOf(st), adminPlayerId: st.adminPlayerId || 0 });
    }
    if (req.method === 'GET' && url === '/api/state') { const s = readState(); return send(res, 200, isAdmin(req) ? s : publicState(s)); }

    // ---------- Player app (read-only) ----------
    // What players see: the line-up the admin last published, live scores for it, and standings data. No player codes.
    if (req.method === 'GET' && url === '/api/public') {
      const s = readState(), pub = s.published || null, results = {};
      if (pub) {
        const add = (round, m) => { if (m.scoreSaved !== false && m.s1 !== '' && m.s1 != null && m.s2 !== '' && m.s2 != null) results[`${round}:${m.court}`] = { s1: String(m.s1), s2: String(m.s2), gp: Number(m.gp) || 0, by: m.submittedBy || '' }; };
        if (s.scheduleId && s.scheduleId === pub.scheduleId) for (const r of s.schedule) for (const m of r.matches || []) { if (m.scoreSaved) add(Number(r.round), m); }
        for (const m of s.cumulativeMatches) if (m.scheduleId === pub.scheduleId) add(Number(m.round), m);
      }
      const resFor = e => { const R = {}; const add = (round, m) => { if (m.scoreSaved !== false && m.s1 !== '' && m.s1 != null && m.s2 !== '' && m.s2 != null) R[`${round}:${m.court}`] = { s1: String(m.s1), s2: String(m.s2), gp: Number(m.gp) || 0, by: m.submittedBy || '' }; };
        if (s.scheduleId && s.scheduleId === e.scheduleId) for (const r of s.schedule) for (const m of r.matches || []) { if (m.scoreSaved) add(Number(r.round), m); }
        for (const m of s.cumulativeMatches) if (m.scheduleId === e.scheduleId) add(Number(m.round), m); return R; };
      // The bench follows today's Roster: anyone unticked "Here" never shows as resting on the live line-up.
      const offIds = new Set((s.roster || []).filter(p => p.available === false).map(p => p.id));
      const trimBench = e => (e && s.scheduleId && e.scheduleId === s.scheduleId && Array.isArray(e.schedule)) ? { ...e, schedule: e.schedule.map(r => ({ ...r, bench: (r.bench || []).filter(p => !offIds.has(p.id)) })) } : e;
      // v33: a corrected name spelling on the Roster shows on the published line-up right away, with no republish and no alert.
      const rosterName = new Map((s.roster || []).map(p => [p.id, p.name]));
      const fixP = p => (p && !p.guest && !p.fill && rosterName.has(p.id) ? { ...p, name: rosterName.get(p.id) } : p && p.guest && rosterName.has(p.id) ? { ...p, forName: rosterName.get(p.id) } : p);
      const fixNames = e => { if (!e || !Array.isArray(e.schedule)) return e; return { ...e, schedule: e.schedule.map(r => ({ ...r, bench: (r.bench || []).map(fixP), matches: (r.matches || []).map(m => { const guestIds = new Set((m.teams || []).flat().filter(p => p && p.guest).map(p => p.id)); return { ...m, teams: (m.teams || []).map(t => (t || []).map(fixP)), scorekeeper: !playerScoringOn(s) ? null : m.scorekeeper && !guestIds.has(m.scorekeeper.id) ? fixP(m.scorekeeper) : m.scorekeeper, subs: (m.subs || []).map(x => ({ ...fixP(x), forName: rosterName.get(x.forId) || x.forName })) }; }) })) }; };
      // v46: the live line-up always shows the match format picked now in the admin app (no republish needed).
      const liveFmt = e => (e && s.scheduleId && e.scheduleId === s.scheduleId) ? { ...e, race: isRace(s), setsPerMatch: scoreTotal(s), koth: !!s.koth } : e;
      const PL = pubList(s), publishedList = PL.map(e => ({ ...fixNames(trimBench(liveFmt(e))), results: resFor(e), live: !!(s.scheduleId && s.scheduleId === e.scheduleId), rain: e.venue === 'indoor' || PL.some(x => x.date === e.date && x.scheduleId !== e.scheduleId) }));
      const slimTeam = t => (t || []).map(p => (p && p.guest ? { id: p.id, name: p.name, guest: p.guest } : { id: p.id, name: rosterName.get(p.id) || p.name }));
      return send(res, 200, {
        club: clubOf(s).name + ' ' + clubOf(s).sportName, clubInfo: clubOf(s), updatedAt: s.updatedAt, today: localDate(), playerScoring: playerScoringOn(s), adminPlayerId: adminPlayerId(s), published: fixNames(trimBench(liveFmt(pub))), results, live: !!(pub && s.scheduleId && s.scheduleId === pub.scheduleId), publishedList,
        roster: s.roster.map(p => ({ id: p.id, name: p.name })),
        matches: s.cumulativeMatches.map(m => ({ date: m.date, round: m.round, court: m.court, courtNo: m.courtNo || m.court, teams: (m.teams || []).map(slimTeam), subs: m.subs || [], subbedOut: m.subbedOut || [], s1: m.s1, s2: m.s2, gp: Number(m.gp) || 0 }))
      });
    }

    // Match-day alerts: the public key, and phones signing up / off
    if (req.method === 'POST' && url === '/api/track') {
      const input = await bodyJson(req, 2000), st = readState();
      return send(res, 200, { ok: trackEvent(input, new Set(st.roster.map(p => p.id))) });
    }
    // Daily set-up report as plain text, for the admin's nightly update. Needs the private report key (REPORT_KEY on Render, or the built-in one).
    if (req.method === 'GET' && url === '/api/setup-report') {
      const key = new URL(req.url, 'http://x').searchParams.get('key') || '';
      if (key !== REPORT_KEY) return send(res, 403, { error: 'Report key required' });
      const r = setupReport(readState()), P = r.players, day = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
      const L = (t, a) => `${t} (${a.length}): ${a.length ? a.map(p => p.name).join(', ') : '—'}`;
      const txt = [`{{CLUB}} {{SPORT}} app set-up · ${day}`,
        `Practice done: ${P.filter(p => p.practiceAt).length} of ${P.length} · App opened: ${P.filter(p => p.liveAt).length} · On home screen: ${P.filter(p => p.homeAt).length} · Alerts on: ${P.filter(p => p.alerts).length}`,
        L('✓ Practice done + app opened', P.filter(p => p.practiceAt && p.liveAt)),
        L('Practice done, app not opened yet', P.filter(p => p.practiceAt && !p.liveAt)),
        L('App opened, practice not finished', P.filter(p => !p.practiceAt && p.liveAt)),
        L('Saved to home screen', P.filter(p => p.homeAt)),
        L('Not started', P.filter(p => !p.practiceAt && !p.liveAt)),
        r.unnamedPractice ? `Also: ${r.unnamedPractice} phone(s) finished the practice but haven't picked a name yet.` : ''].filter(Boolean).join('\n');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(txt); return;
    }
    // v78: print what's on the admin's screen. The admin app saves the line-up here and the print page fetches it by a short code,
    // so it works even when an iPhone hands the page to Safari. Kept in memory for 24 hours.
    if (req.method === 'POST' && url === '/api/admin/print-draft') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 600000), snap = input && input.snap;
      if (!snap || !Array.isArray(snap.schedule)) return send(res, 400, { error: 'No line-up to print.' });
      const t = Date.now(); for (const [k, v] of PRINT_DRAFTS) if (t - v.at > 864e5) PRINT_DRAFTS.delete(k);
      if (PRINT_DRAFTS.size > 200) PRINT_DRAFTS.delete(PRINT_DRAFTS.keys().next().value);
      const id = crypto.randomBytes(9).toString('hex'); PRINT_DRAFTS.set(id, { at: t, snap }); return send(res, 200, { id });
    }
    if (req.method === 'GET' && url === '/api/print-draft') {
      const id = new URL(req.url, 'http://x').searchParams.get('id') || '', x = PRINT_DRAFTS.get(id);
      if (!x || Date.now() - x.at > 864e5) return send(res, 404, { error: 'That print link has expired. Press Print again in the admin app.' });
      return send(res, 200, x.snap);
    }
    // v74: 👑 who has opened the King of the Hill walk-through (QR code or link) — plain text, same private report key
    if (req.method === 'GET' && url === '/api/koth-report') {
      const key = new URL(req.url, 'http://x').searchParams.get('key') || '';
      if (key !== REPORT_KEY) return send(res, 403, { error: 'Report key required' });
      const st = readState(), d = readSetup(), name = new Map(st.roster.map(p => [p.id, p.name])), by = new Map(); let unnamed = 0;
      const fmt = ms => new Date(ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
      for (const x of Object.values(d.devs)) { if (!x.kothAt) continue; if (!x.pid || !name.has(x.pid)) { unnamed++; continue; }
        const f = Date.parse(x.kothAt), l = Date.parse(x.kothLast || x.kothAt), r = by.get(x.pid) || { first: f, last: l, n: 0 }; r.first = Math.min(r.first, f); r.last = Math.max(r.last, l); r.n += x.kothN || 1; by.set(x.pid, r); }
      const seen = [...by.entries()].map(([id, r]) => ({ name: name.get(id), ...r })).sort((a, b) => a.name.localeCompare(b.name));
      const notYet = st.roster.filter(p => !by.has(p.id)).map(p => p.name).sort((a, b) => a.localeCompare(b));
      const at = new Date().toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
      const txt = [`King of the Hill walk-through · ${at}`, `Opened by ${seen.length} of ${st.roster.length} players${unnamed ? ` (+ ${unnamed} phone${unnamed === 1 ? '' : 's'} with no name picked)` : ''}`, '',
        `OPENED IT (${seen.length}):`, ...(seen.length ? seen.map(p => `- ${p.name} — first ${fmt(p.first)}${p.n > 1 ? `, opened ${p.n} times, last ${fmt(p.last)}` : ''}`) : ['- nobody yet']), '',
        `NOT YET (${notYet.length}): ${notYet.join(', ') || '—'}`].join('\n');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(txt); return;
    }
    if (req.method === 'GET' && url === '/api/admin/setup') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      return send(res, 200, setupReport(readState()));
    }
    if (req.method === 'GET' && url === '/api/push/key') return send(res, 200, { key: readPush().publicKey });
    if (req.method === 'POST' && url === '/api/push/subscribe') {
      const input = await bodyJson(req), sub = input.subscription;
      if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return send(res, 400, { error: 'That alert sign-up could not be read.' });
      const p = readPush(); p.subs = p.subs.filter(x => x.endpoint !== sub.endpoint);
      if (p.subs.length >= 500) return send(res, 429, { error: 'Too many phones signed up.' });
      p.subs.push({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, playerId: Number(input.playerId) || 0, at: now() }); writePush(p);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url === '/api/push/unsubscribe') {
      const input = await bodyJson(req), p = readPush(); p.subs = p.subs.filter(x => x.endpoint !== input.endpoint); writePush(p);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url === '/api/admin/push-test') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const n = await pushAll({ title: '{{CLUB}} {{SPORT}} · test alert', body: 'Match-day alerts are working on this phone.', url: '/player.html', tag: 'test' });
      return send(res, 200, { ok: true, sent: n, phones: readPush().subs.length });
    }
    if (req.method === 'POST' && url === '/api/admin/publish') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), snap = input.snapshot;
      if (!snap || !Array.isArray(snap.schedule) || !snap.schedule.length) return send(res, 400, { error: 'There is no line-up to publish yet.' });
      if (snap.schedule.some(r => (r.matches || []).some(m => (m.teams || []).flat().some(p => !p || Number(p.id) < 0)))) return send(res, 400, { error: 'Some court spots are still empty — pick a player for each before publishing.' });
      const s = readState(); s.published = { ...snap, publishedAt: now() }; const ven = e => (e.venue === 'indoor' ? 'indoor' : 'outdoor'); s.published.venue = ven(snap); setPubList(s, [...pubList(s).filter(e => e.scheduleId !== snap.scheduleId && !(e.date === snap.date && ven(e) === ven(snap))), s.published]); writeUpdated(s);
      // Alert phones once per new line-up (re-publishing a changed line-up for the same day doesn't alert again)
      const pp = readPush(); let alerted = 0;
      if (snap.scheduleId && pp.lastAlerted !== snap.scheduleId && pp.subs.length) { pp.lastAlerted = snap.scheduleId; writePush(pp); alerted = pp.subs.length; pushAll(lineupMsg(snap)).catch(() => {}); }
      return send(res, 200, { ok: true, published: s.published, updatedAt: s.updatedAt, alerted, alertPhones: pp.subs.length });
    }
    if (req.method === 'POST' && url === '/api/admin/unpublish') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(); dropPub(s, s.scheduleId); if (s.published && s.published.scheduleId === s.scheduleId) s.published = null; writeUpdated(s);
      return send(res, 200, { ok: true, updatedAt: s.updatedAt });
    }
    // Addresses phones on the same Wi-Fi can use to reach this computer
    if (req.method === 'GET' && url === '/api/admin/info') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const lan = Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
      return send(res, 200, { port: PORT, lan });
    }

    if (req.method === 'GET' && url === '/api/admin/backup') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="Padel-backup-${localDate()}.json"` });
      return res.end(JSON.stringify({ kind: 'padel-backup', version: 1, exportedAt: now(), data: s }, null, 2));
    }
    if (req.method === 'POST' && url === '/api/admin/restore') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 20000000), incoming = input && (input.kind === 'padel-backup' || input.kind === 'ar-padel-backup') ? input.data : null;
      if (!incoming) return send(res, 400, { error: 'That file is not a padel app backup.' });
      let next; try { next = normalize(JSON.parse(JSON.stringify(incoming))); } catch { return send(res, 400, { error: 'The backup file is damaged or incomplete.' }); }
      const current = readState(), stamp = now().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-restore-${stamp}.json`), JSON.stringify(current, null, 2));
      writeUpdated(next);
      return send(res, 200, { ok: true, players: next.roster.length, matches: next.cumulativeMatches.length, days: new Set(next.cumulativeMatches.map(m => m.date)).size, updatedAt: next.updatedAt });
    }

    if (req.method === 'GET' && url === '/api/session') { const t = bearer(req); return send(res, 200, { admin: sessions.has(t), playerId: playerSessions.get(t) || null }); }

    if (req.method === 'GET' && url === '/api/admin/status') return send(res, 200, { hasPassword: !!(readAuth() || {}).hash });
    if (req.method === 'GET' && url === '/api/admin/question') { const a = readAuth() || {}; return send(res, 200, { question: Number.isInteger(a.q) && a.qhash ? SEC_QS[a.q] : null }); }
    if (req.method === 'POST' && url === '/api/admin/check-answer') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), t = Date.now();
      const rec = pinFails.get(ip) || { n: 0, until: 0 };
      if (rec.until > t) return send(res, 429, { error: `Too many tries. Try again in ${Math.ceil((rec.until - t) / 60000)} minute(s).` });
      const q = await bodyJson(req, 2000), a = readAuth() || {}, ans = normAns(q.answer);
      const ok = (a.qhash && ans && sameHash(hashPw(ans, a.qsalt), a.qhash)) || (!!process.env.PADEL_ADMIN_PIN && String(q.answer || '').trim() === String(ADMIN_PIN));
      if (!ok) { rec.n++; if (rec.n >= 5) { rec.until = t + 15 * 60000; rec.n = 0; } pinFails.set(ip, rec); return send(res, 401, { error: 'That answer isn’t right. Check the spelling and try again.' }); }
      pinFails.delete(ip);
      const ticket = crypto.randomBytes(18).toString('hex'); resetTickets.set(ticket, t + 10 * 60000);
      return send(res, 200, { ticket });
    }
    if (req.method === 'POST' && (url === '/api/admin/create' || url === '/api/admin/recover' || url === '/api/admin/change-password')) {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), t = Date.now();
      const rec = pinFails.get(ip) || { n: 0, until: 0 };
      if (rec.until > t) return send(res, 429, { error: `Too many tries. Try again in ${Math.ceil((rec.until - t) / 60000)} minute(s).` });
      const q = await bodyJson(req, 4000), a = readAuth();
      const bad = pwProblem(q.password, q.password2); if (bad) return send(res, 400, { error: bad });
      if (url.endsWith('create') && a && a.hash) return send(res, 409, { error: 'An admin password already exists. Sign in, or tap “Forgot password? Reset it”.' });
      const qi = Number(q.q), sec = url.endsWith('create') ? { q: qi, answer: q.answer } : null;
      if (sec && (!Number.isInteger(qi) || qi < 0 || qi >= SEC_QS.length)) return send(res, 400, { error: 'Pick a security question.' });
      if (sec && normAns(q.answer).length < 2) return send(res, 400, { error: 'Type the answer to your security question.' });
      if (url.endsWith('recover')) {
        const code = String(q.code || '').replace(/[^A-Z0-9]/gi, '').toUpperCase(), tk = String(q.ticket || ''), tkOk = !!tk && (resetTickets.get(tk) || 0) > t;
        if (tkOk) resetTickets.delete(tk);
        const ok = tkOk || (code && a && a.rhash && sameHash(hashPw(code, a.rsalt), a.rhash)) || (code && code === String(ADMIN_PIN).toUpperCase() && !!process.env.PADEL_ADMIN_PIN);
        if (!ok) { rec.n++; if (rec.n >= 8) { rec.until = t + 15 * 60000; rec.n = 0; } pinFails.set(ip, rec); return send(res, 401, { error: tk ? 'The reset took too long. Tap “Forgot password? Reset it” and answer again.' : 'That recovery code isn’t right. Check it and try again.' }); }
      }
      if (url.endsWith('change-password')) {
        if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
        if (!adminPassOK(q.current)) return send(res, 401, { error: 'Your current password isn’t right.' });
      }
      pinFails.delete(ip);
      const recovery = newRecovery(); saveAuth(String(q.password), recovery, sec);
      if (url.endsWith('create')) { const st = readState(); st.club = clubClean({ ...st.club, setupDone: false }); writeUpdated(st); }   // new admin → setup questions once
      sessions.clear(); const token = crypto.randomBytes(24).toString('hex'); sessions.add(token); saveSessions();   // everyone else is signed out
      return send(res, 200, { token, recovery });
    }
    if (req.method === 'POST' && url === '/api/admin/unlock') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), t = Date.now();
      const rec = pinFails.get(ip) || { n: 0, until: 0 };
      if (rec.until > t) return send(res, 429, { error: `Too many wrong PINs. Try again in ${Math.ceil((rec.until - t) / 60000)} minute(s).` });
      const input = await bodyJson(req, 20000);
      if (!adminPassOK(input.pin)) { rec.n++; if (rec.n >= 8) { rec.until = t + 15 * 60000; rec.n = 0; } pinFails.set(ip, rec); return send(res, 401, { error: readAuth() ? 'Wrong password. Try again, or tap “Forgot password? Reset it”.' : 'Incorrect admin PIN' }); }
      pinFails.delete(ip);
      const token = crypto.randomBytes(24).toString('hex');
      sessions.add(token); saveSessions();
      return send(res, 200, { token });
    }

    if (req.method === 'POST' && url === '/api/player/unlock') {
      const input = await bodyJson(req, 20000), s = readState(), p = s.roster.find(x => x.id === Number(input.playerId));
      if (!p || !p.playerCode || String(input.code).trim() !== String(p.playerCode)) return send(res, 401, { error: 'That player code does not match.' });
      const token = crypto.randomBytes(24).toString('hex');
      playerSessions.set(token, p.id); saveSessions();
      return send(res, 200, { token, playerId: p.id });
    }

    // Admin saves settings, roster or a new schedule. Saved scores already on the server are kept
    // for any court whose players did not change.
    if (req.method === 'PUT' && url === '/api/state') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), old = readState();
      if (!Array.isArray(input.roster) || !Array.isArray(input.schedule)) return send(res, 400, { error: 'Invalid app data' });
      // A play date after today is only allowed once an admin has approved it with the PIN.
      const s = { ...old, ...input, cumulativeMatches: old.cumulativeMatches, lastCommit: old.lastCommit, attendanceLog: old.attendanceLog || [], approvedFutureDate: old.approvedFutureDate || '', published: old.published || null, venue: old.venue || 'outdoor', club: old.club, joinRequests: old.joinRequests || [], altDay: old.altDay && old.altDay.playedDate === input.playedDate ? old.altDay : null, planned: (input.dropPlanned === true && old.planned && !((old.planned.schedule || []).length)) ? null : (old.planned || null), manualDayOn: old.manualDayOn || '' };   // v83: an empty planned day can be dropped when a line-up moves onto its date
      delete s.dropPlanned;
      if (old.planned && input.scheduleId && input.scheduleId === old.planned.scheduleId && input.scheduleId !== old.scheduleId) return send(res, 409, { error: `Match Day switched to ${old.playedDate} — the page is refreshing. Make your change again.` });
      const total = scoreTotal(s), sameSchedule = s.scheduleId && s.scheduleId === old.scheduleId;
      for (const r of s.schedule) {
        for (const m of r.matches || []) {
          const prev = sameSchedule ? findMatch(old, Number(r.round), Number(m.court)) : null;
          // Compare each team's line-up, so any player swap (even between the two teams) clears that court's score
          // A saved court score stays with the court even when players are swapped: whoever is in a team's spot
          // (e.g. a sub) gets that team's result. Scores only reset for a brand-new schedule or a new sets-per-match total.
          const mt = Number(m.games) || total;
          if (prev && prev.scoreSaved && scoreOK(prev.s1, prev.s2, mt, Number(prev.gp) || 0, isRace(old), winBy2(old))) {
            m.s1 = prev.s1; m.s2 = prev.s2; m.gp = gpFor(prev.s1, prev.s2, mt, Number(prev.gp) || 0, isRace(old)); m.submittedBy = prev.submittedBy || 'Admin'; m.scoreSaved = true;
          } else { m.s1 = ''; m.s2 = ''; m.gp = 0; m.submittedBy = ''; m.scoreSaved = false; }
        }
      }
      writeUpdated(normalize(s));
      return send(res, 200, { ok: true, updatedAt: s.updatedAt });
    }

    if (req.method === 'POST' && url === '/api/admin/approve-date') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 20000), date = String(input.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'Invalid date.' });
      if (!adminPassOK(input.pin)) return send(res, 403, { error: 'Incorrect admin password — the future date was not approved.' });
      const s = readState(); s.approvedFutureDate = date; writeUpdated(s);
      return send(res, 200, { ok: true, date, updatedAt: s.updatedAt });
    }

    // ⌚ Apple Watch scoring page. Plain links only (no JavaScript), so it works in the watch's web view.
    //   /w?pin=1234          → checks the PIN once, then shows today's courts (links carry a key made from the PIN, not the PIN)
    //   /w?k=KEY&m=1-2       → the scores for Match 1, Court 2
    //   /w?k=KEY&m=1-2&o=3   → saves score option 3 and shows a confirmation
    if (req.method === 'GET' && url === '/w') {
      const q = new URL(req.url, 'http://x').searchParams, key = crypto.createHash('sha256').update('watch:' + ADMIN_PIN).digest('hex').slice(0, 16);
      const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const page = (title, body) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="disabled-adaptations" content="watch"><title>${esc(title)}</title><style>body{font-family:-apple-system,sans-serif;background:#000;color:#fff;margin:0;padding:6px}h1{font-size:15px;margin:4px 2px 8px;color:#9fd36b}a{display:block;background:#1c3b2a;color:#fff;text-decoration:none;border-radius:10px;padding:10px 8px;margin:0 0 6px;font-size:14px;line-height:1.25}a.done{background:#333;color:#bbb}a.back{background:#222;text-align:center}a.red{background:#5a1d1d;text-align:center}p{font-size:14px;margin:4px 2px 10px}.ok{color:#9fd36b}.err{color:#ff8a80}</style></head><body>${body}</body></html>`); };
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), t = Date.now();
      const rec = pinFails.get(ip) || { n: 0, until: 0 };
      if (rec.until > t) return page('Locked', `<p class="err">Too many wrong PINs. Try again in ${Math.ceil((rec.until - t) / 60000)} min.</p>`);
      if (q.get('k') !== key && !adminPassOK(String(q.get('pin') || '').trim())) { rec.n++; if (rec.n >= 8) { rec.until = t + 15 * 60000; rec.n = 0; } pinFails.set(ip, rec); return page('PIN', '<p class="err">Wrong admin PIN in the link.</p>'); }
      pinFails.delete(ip);
      const s = readState(), W = watchKit(s), home = `/w?k=${key}`;
      const m = q.get('m'), o = q.get('o'), act = q.get('a'), yes = q.get('y') === '1';
      // Put the last saved day back on Match Day (takes it out of Cumulative Stats until it is saved again).
      const reopen = () => { const c = s.lastCommit; if (!c || !parkForReopen(s, c)) return false;
        s.cumulativeMatches = s.cumulativeMatches.filter(x => x.commitId !== c.commitId);
        if (c.attendance) { applyAttendance(s, c.attendance, -1); s.attendanceLog = (s.attendanceLog || []).filter(a => a.commitId !== c.commitId); }
        s.schedule = c.schedule; s.scheduleId = c.scheduleId; s.playedDate = c.date; s.lastCommit = null; return true; };
      const clear = x => { x.s1 = ''; x.s2 = ''; x.gp = 0; x.submittedBy = ''; x.scoreSaved = false; };
      if (act === 'reopen') {
        if (!yes) return page('Reopen', `<h1>Reopen the saved day?</h1><p>It comes out of Cumulative Stats until the last court is saved again.</p><a class="red" href="${home}&a=reopen&y=1">Yes, reopen</a><a class="back" href="${home}">Cancel</a>`);
        if (!reopen()) return page('Reopen', `<p class="err">There is no saved day to reopen.</p><a class="back" href="${home}">‹ Courts</a>`);
        writeUpdated(s); return page('Reopened', `<p class="ok">✓ Day reopened</p><a class="back" href="${home}">‹ Courts</a>`);
      }
      if (act === 'ra') {
        const n = s.schedule.flatMap(r => r.matches || []).filter(x => x.scoreSaved).length;
        if (!n) return page('Reset', `<p>No scores to reset on Match Day.</p><a class="back" href="${home}">‹ Courts</a>`);
        if (!yes) return page('Reset all', `<h1>Reset all ${n} score${n > 1 ? 's' : ''}?</h1><p>The line-up stays. Only today's scores are cleared.</p><a class="red" href="${home}&a=ra&y=1">Yes, reset all</a><a class="back" href="${home}">Cancel</a>`);
        fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-watch-reset-${now().replace(/[:.]/g, '-')}.json`), JSON.stringify(s, null, 2));
        for (const r of s.schedule) for (const x of r.matches || []) clear(x);
        writeUpdated(s); return page('Reset', `<p class="ok">✓ All ${n} score${n > 1 ? 's' : ''} cleared</p><a class="back" href="${home}">‹ Courts</a>`);
      }
      if (act === 'rc' && m) {
        const [rr, cc] = m.split('-').map(Number);
        let x = findMatch(s, rr, cc);
        const inLast = !x && !s.schedule.length && s.lastCommit && (s.lastCommit.schedule || []).some(r => Number(r.round) === rr && (r.matches || []).some(y => Number(y.court) === cc));
        if (!x && !inLast) return page('Reset', `<p class="err">That match is gone.</p><a class="back" href="${home}">‹ Courts</a>`);
        const shown = x || (s.lastCommit.schedule.find(r => Number(r.round) === rr).matches.find(y => Number(y.court) === cc));
        if (!yes) return page('Reset court', `<h1>Reset ${esc(W.tag(rr, shown))}${shown.scoreSaved ? ` (${esc(shown.s1)}-${esc(shown.s2)})` : ''}?</h1>${inLast ? '<p>The day was already saved, so it will be reopened.</p>' : ''}<a class="red" href="${home}&a=rc&m=${rr}-${cc}&y=1">Yes, reset court</a><a class="back" href="${home}">Cancel</a>`);
        if (inLast) { reopen(); x = findMatch(s, rr, cc); }
        clear(x); writeUpdated(s);
        return page('Reset', `<p class="ok">✓ ${esc(W.tag(rr, x))} cleared</p><a href="${home}&m=${rr}-${cc}">Enter its score</a><a class="back" href="${home}">‹ Courts</a>`);
      }
      if (!m) {
        const rows = [];
        for (const r of s.schedule) for (const mm of r.matches || []) rows.push(`<a class="${mm.scoreSaved ? 'done' : ''}" href="${home}&m=${Number(r.round)}-${Number(mm.court)}">${esc(W.label(Number(r.round), mm))}</a>`);
        const saved = s.schedule.flatMap(r => r.matches || []).some(x => x.scoreSaved);
        const empty = s.lastCommit && !s.schedule.length ? `<p>Day saved to Cumulative Stats.</p><a class="red" href="${home}&a=reopen">↺ Reopen day to fix a score</a>` : '<p>No line-up on Match Day right now.</p>';
        return page('Courts', `<h1>🎾 Pick a court</h1>${rows.join('') || empty}<a class="back" href="${home}">↻ Refresh</a>${saved ? `<a class="red" href="${home}&a=ra">↺ Reset all scores</a>` : ''}`);
      }
      const [round, court] = m.split('-').map(Number), match = findMatch(s, round, court);
      if (!match) return page('Gone', `<p class="err">That match is gone. The day may already be saved.</p><a class="back" href="${home}">‹ Courts</a>`);
      const opts = W.options(round, match);
      if (o == null) return page('Score', `<h1>${esc(W.tag(round, match))}: who won?</h1>${match.scoreSaved ? `<a class="red" href="${home}&a=rc&m=${m}">↺ Reset this court (${esc(match.s1)}-${esc(match.s2)})</a>` : ''}${opts.map((x, i) => `<a href="${home}&m=${m}&o=${i}">${esc(x[0].split(' · ')[1])}</a>`).join('')}<a class="back" href="${home}">‹ Courts</a>`);
      const x = opts[Number(o)];
      if (!x) return page('Score', `<p class="err">Pick a score from the list.</p><a class="back" href="${home}&m=${m}">‹ Back</a>`);
      const r = saveScore(s, match, { s1: x[1], s2: x[2], gp: x[3] }, 'Admin (watch)');
      if (r.error) return page('Score', `<p class="err">${esc(r.error)}</p><a class="back" href="${home}&m=${m}">‹ Back</a>`);
      const committed = autoCommit(s);
      writeUpdated(s);
      return page('Saved', `<p class="ok">✓ Saved</p><p>${esc(x[0])}</p>${committed ? '<p class="ok">Last court in. Day saved to Cumulative Stats.</p>' : ''}<a class="back" href="${home}">‹ Next court</a><a class="red" href="${home}&a=rc&m=${m}">↺ Undo this score</a>`);
    }

    if (req.method === 'POST' && url === '/api/admin/score') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 20000), round = Number(input.round), court = Number(input.court), s = readState(), match = findMatch(s, round, court);
      if (!match) return send(res, 404, { error: `Match ${round}, Court ${court} was not found.` });
      const r = saveScore(s, match, input, 'Admin');
      if (r.error) return send(res, 400, { error: r.error });
      const committed = autoCommit(s);
      writeUpdated(s);
      return send(res, 200, { ok: true, round, court, s1: match.s1, s2: match.s2, gp: match.gp, submittedBy: 'Admin', scoreSaved: true, committed, updatedAt: s.updatedAt });
    }

    if (req.method === 'POST' && url === '/api/ask') {
      const input = await bodyJson(req, 5000), q = String(input.q || '').trim();
      if (!q) return send(res, 400, { error: 'Type a question first.' });
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), now = Date.now();
      const list = (askHits.get(ip) || []).filter(t => now - t < 3600000); if (list.length >= 30) return send(res, 429, { error: 'That’s a lot of questions — try again in a little while.' }); list.push(now); askHits.set(ip, list);
      if (process.env.ANTHROPIC_API_KEY) { try { return send(res, 200, { answer: await askClaude(q), by: 'claude' }); } catch (e) { console.error('ask failed', e.message); } }
      return send(res, 200, { answer: askLocal(q, guideFor(readState())), by: 'guide' });
    }

    // Scorekeeper score entry from the player app: only the player named as scorekeeper for that court in the published line-up.
    if (req.method === 'POST' && url === '/api/player/score') {
      const input = await bodyJson(req, 20000), round = Number(input.round), court = Number(input.court), playerId = Number(input.playerId), s = readState(), pub = pubList(s).find(e => e.scheduleId === s.scheduleId) || s.published;
      if (pub && pub.scheduleId === s.scheduleId && String(pub.date) > localDate()) return send(res, 403, { error: 'Scoring for this day opens on the day of the match.' });
      if (input.scheduleId && input.scheduleId !== s.scheduleId) return send(res, 409, { error: 'This isn’t the line-up being played today (rain plan). Pick the other one under Game, or text {{ADMINFIRST}}.' });
      if (!pub || !s.scheduleId || pub.scheduleId !== s.scheduleId) return send(res, 409, { error: 'Scores for this line-up can no longer be entered here (the day may already be saved, or the line-up changed). Text {{ADMINFIRST}}.' });
      const pr = (pub.schedule || []).find(r => Number(r.round) === round), pm = pr && (pr.matches || []).find(m => Number(m.court) === court);
      if (!pm) return send(res, 404, { error: 'That match was not found.' });
      const asAdmin = isAdmin(req);   // {{ADMINFIRST}}'s own player app, signed in with the admin PIN: any court, any order
      if (!asAdmin && !playerScoringOn(s)) return send(res, 403, { error: 'Scores go on the paper score sheet right now. {{ADMINFIRST}} enters them in the app.' });
      if (!asAdmin && (!pm.scorekeeper || Number(pm.scorekeeper.id) !== playerId)) return send(res, 403, { error: 'Only this court’s scorekeeper can enter the score.' });
      const match = findMatch(s, round, court);
      if (!match) return send(res, 404, { error: 'That match was not found.' });
      // One match at a time: a scorekeeper enters their earliest unscored match first (saved scores can still be edited).
      if (!asAdmin && !match.scoreSaved) {
        const mine = (pub.schedule || []).flatMap(r => (r.matches || []).filter(m => m.scorekeeper && Number(m.scorekeeper.id) === playerId).map(m => ({ round: Number(r.round), court: Number(m.court) })));
        const open = mine.filter(x => { const sm = findMatch(s, x.round, x.court); return !(sm && sm.scoreSaved); }).sort((a, b) => a.round - b.round)[0];
        if (open && open.round < round) return send(res, 409, { error: `Enter Match ${open.round} first — score entry opens one match at a time.` });
      }
      const r = saveScore(s, match, input, asAdmin ? 'Admin' : (pm.scorekeeper.name || 'Scorekeeper'));
      if (r.error) return send(res, 400, { error: r.error });
      const committed = autoCommit(s);
      writeUpdated(s);
      return send(res, 200, { ok: true, s1: match.s1, s2: match.s2, gp: match.gp, committed: !!committed, updatedAt: s.updatedAt });
    }

    // Add the day to Cumulative Stats, then reset Match Day to zero for the next day's play.
    if (req.method === 'POST' && url === '/api/admin/commit-day') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(), r = commitDay(s);
      if (r.error) return send(res, 400, { error: r.error });
      writeUpdated(s);
      return send(res, 200, { ...r, totalCumulativeMatches: s.cumulativeMatches.length, updatedAt: s.updatedAt });
    }

    // Take the most recently saved day back out of Cumulative Stats and put it back on Match Day.
    // Reset one court's score so it can be entered again. Works on Match Day, and also on the day that was just saved
    // to Cumulative Stats (that day is brought back to Match Day first, with its other scores kept).
    if (req.method === 'POST' && url === '/api/admin/clear-score') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), round = Number(input.round), court = Number(input.court), s = readState();
      let match = findMatch(s, round, court), reopened = false;
      if (!match && !s.schedule.length && s.lastCommit && (s.lastCommit.schedule || []).some(r => Number(r.round) === round && (r.matches || []).some(m => Number(m.court) === court))) {
        const c = s.lastCommit;
        s.cumulativeMatches = s.cumulativeMatches.filter(m => m.commitId !== c.commitId);
        if (c.attendance) { applyAttendance(s, c.attendance, -1); s.attendanceLog = (s.attendanceLog || []).filter(a => a.commitId !== c.commitId); }
        s.schedule = c.schedule; s.scheduleId = c.scheduleId; s.playedDate = c.date; s.lastCommit = null; reopened = true;
        match = findMatch(s, round, court);
      }
      if (!match) return send(res, 404, { error: `Match ${round}, Court ${court} can't be reset — that day is closed. Only Match Day and the most recently saved day can be changed.` });
      match.s1 = ''; match.s2 = ''; match.gp = 0; match.submittedBy = ''; match.scoreSaved = false;
      writeUpdated(s);
      return send(res, 200, { ok: true, round, court, reopened, date: s.playedDate, updatedAt: s.updatedAt });
    }
    // v38: plan ahead / switch day
    if (req.method === 'POST' && url === '/api/admin/plan-day') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), date = String(input.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'Pick a date.' });
      const s = readState();
      if (date === s.playedDate) return send(res, 400, { error: 'That is the day you are already on.' });
      if (s.planned) return send(res, 400, { error: `You are already planning ${s.planned.playedDate}. Switch to it, or finish one day first.` });
      s.planned = parkDay(s); s.schedule = []; s.scheduleId = ''; s.altDay = null; s.venue = 'outdoor'; s.playedDate = date; s.manualDayOn = localDate();
      if (date > localDate()) s.approvedFutureDate = date;
      writeUpdated(s); return send(res, 200, { ok: true, updatedAt: s.updatedAt });
    }
    if (req.method === 'POST' && url === '/api/admin/switch-day') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(); if (!s.planned) return send(res, 400, { error: 'There is no other day to switch to.' });
      swapDays(s); s.manualDayOn = localDate(); writeUpdated(s); return send(res, 200, { ok: true, date: s.playedDate, updatedAt: s.updatedAt });
    }
    if (req.method === 'POST' && url === '/api/admin/drop-planned') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(); if (!s.planned) return send(res, 400, { error: 'There is no planned day.' });
      fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-drop-planned-${now().replace(/[:.]/g, '-')}.json`), JSON.stringify(s, null, 2));
      dropPub(s, s.planned.scheduleId); s.planned = null; writeUpdated(s); return send(res, 200, { ok: true, updatedAt: s.updatedAt });
    }
    if (req.method === 'POST' && url === '/api/admin/undo-commit') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(), c = s.lastCommit;
      if (!c) return send(res, 400, { error: 'There is no saved Match Day to undo.' });
      if (!parkForReopen(s, c)) return send(res, 400, { error: 'A new schedule is already on Match Day. Undo is only available before generating the next schedule.' });
      const before = s.cumulativeMatches.length;
      s.cumulativeMatches = s.cumulativeMatches.filter(m => m.commitId !== c.commitId);
      if (c.attendance) { applyAttendance(s, c.attendance, -1); s.attendanceLog = (s.attendanceLog || []).filter(a => a.commitId !== c.commitId); }
      s.schedule = c.schedule; s.scheduleId = c.scheduleId; s.playedDate = c.date; s.lastCommit = null;
      writeUpdated(s);
      return send(res, 200, { ok: true, removed: before - s.cumulativeMatches.length, date: c.date, updatedAt: s.updatedAt });
    }

    // Wipe Match Day and every saved day back to zero (roster and player codes are kept).
    // A copy of the data is written first, so a reset can be recovered if needed.
    // Undo the most recent "reset everything": puts back the copy the server wrote just before it.
    if (req.method === 'POST' && url === '/api/admin/undo-reset') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const files = fs.readdirSync(DATA_DIR).filter(f => /^padel-data\.before-reset-.*\.json$/.test(f)).map(f => ({ f, t: fs.statSync(path.join(DATA_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t).map(x => x.f);   // newest last
      if (!files.length) return send(res, 404, { error: 'There is no earlier reset to undo.' });
      const file = files[files.length - 1]; let back;
      try { back = normalize(JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'))); } catch { return send(res, 500, { error: 'The saved copy could not be read.' }); }
      const cur = readState(), stamp = now().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-undo-reset-${stamp}.json`), JSON.stringify(cur, null, 2));
      back.roster = cur.roster.length >= back.roster.length ? cur.roster : back.roster;   // keep roster edits made since
      writeUpdated(back);
      try { fs.renameSync(path.join(DATA_DIR, file), path.join(DATA_DIR, file.replace('before-reset', 'undone-reset'))); } catch {}
      return send(res, 200, { ok: true, from: file, matches: back.cumulativeMatches.length, days: [...new Set(back.cumulativeMatches.map(m => m.date))], matchDay: back.playedDate, scheduled: (back.schedule || []).length, updatedAt: back.updatedAt });
    }
    // v43: fix the score of ONE court on ANY saved day (Results → pick the date → ✎ Edit). Stats are rebuilt from the saved matches,
    // so rankings, player stats and the player app update by themselves. A backup is written first.
    if (req.method === 'POST' && url === '/api/admin/edit-saved-score') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), s = readState(), m = s.cumulativeMatches.find(x => x.id === String(input.id || ''));
      if (!m) return send(res, 404, { error: 'That saved match was not found — refresh and try again.' });
      const total = Number(m.games) || scoreTotal(s), race = typeof m.race === 'boolean' ? m.race : isRace({ playedDate: m.date }), s1 = String(input.s1 ?? ''), s2 = String(input.s2 ?? ''), gp = Number(input.gp) || 0;
      if (!scoreOK(s1, s2, total, gp, race, winBy2(s))) return send(res, 400, { error: race ? `First to ${total}: one team has ${total}, or time was called (more games wins; level needs the Golden Point winner).` : `The games must add up to ${total} or less; a level score needs the Golden Point winner.` });
      const stamp = now().replace(/[:.]/g, '-'); fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-edit-score-${stamp}.json`), JSON.stringify(s, null, 2));
      const was = `${m.s1}-${m.s2}${m.gp ? ' GP' + m.gp : ''}`;
      m.s1 = s1; m.s2 = s2; m.gp = gpFor(s1, s2, total, gp, race); m.editedAt = now(); m.editedFrom = was;
      writeUpdated(s);
      return send(res, 200, { ok: true, id: m.id, date: m.date, round: m.round, court: m.court, s1: m.s1, s2: m.s2, gp: m.gp, updatedAt: s.updatedAt });
    }
    // Remove one saved day from Cumulative Stats (its matches, the attendance it added, and its published line-up).
    if (req.method === 'POST' && url === '/api/admin/delete-day') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req), date = String(input.date || ''), s = readState();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'Pick a day.' });
      const stamp = now().replace(/[:.]/g, '-'); fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-delete-day-${stamp}.json`), JSON.stringify(s, null, 2));
      const before = s.cumulativeMatches.length; s.cumulativeMatches = s.cumulativeMatches.filter(m => m.date !== date);
      for (const a of (s.attendanceLog || []).filter(a => a.date === date)) applyAttendance(s, a, -1);
      s.attendanceLog = (s.attendanceLog || []).filter(a => a.date !== date);
      if (s.lastCommit && s.lastCommit.date === date) s.lastCommit = null;
      if (s.altDay && s.altDay.playedDate === date) s.altDay = null;
      setPubList(s, pubList(s).filter(e => e.date !== date)); if (s.published && s.published.date === date) s.published = null;
      writeUpdated(s);
      return send(res, 200, { ok: true, removed: before - s.cumulativeMatches.length, date, updatedAt: s.updatedAt });
    }
    // Start the day you're working on over: clears Match Day (its courts and scores) and takes that day's line-up off the player app.
    // Saved days, stats, other days' published line-ups and the roster are not touched.
    if (req.method === 'POST' && url === '/api/admin/rain') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 2000), act = String(input.action || ''), s = readState();
      const stamp = now().replace(/[:.]/g, '-'); fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-rain-${act}-${stamp}.json`), JSON.stringify(s, null, 2));
      if (act === 'add') {
        if (s.altDay) return send(res, 400, { error: 'There is already a second line-up for this day.' });
        s.altDay = stashDay(s); s.venue = s.altDay.venue === 'indoor' ? 'outdoor' : 'indoor'; s.schedule = []; s.scheduleId = '';
      } else if (act === 'switch') {
        if (!s.altDay) return send(res, 400, { error: 'There is only one line-up for this day.' });
        const cur = stashDay(s); unstashDay(s, s.altDay); s.altDay = cur;
      } else if (act === 'keep') {
        const keep = input.keep === 'indoor' ? 'indoor' : 'outdoor';
        if (!s.altDay) return send(res, 400, { error: 'There is only one line-up for this day.' });
        if (s.venue !== keep) { const cur = stashDay(s); unstashDay(s, s.altDay); s.altDay = cur; }
        dropPub(s, s.altDay.scheduleId); s.altDay = null;
        if (!s.published || s.published.scheduleId !== s.scheduleId) s.published = pubList(s).find(e => e.scheduleId === s.scheduleId) || s.published;
      } else return send(res, 400, { error: 'Unknown rain-plan action.' });
      writeUpdated(s);
      return send(res, 200, { ok: true, venue: s.venue, other: s.altDay ? s.altDay.venue : '', updatedAt: s.updatedAt });
    }
    if (req.method === 'POST' && url === '/api/admin/reset-day') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const s = readState(), stamp = now().replace(/[:.]/g, '-'), day = s.playedDate, sid = s.scheduleId;
      fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-reset-day-${stamp}.json`), JSON.stringify(s, null, 2));
      if (s.altDay) { dropPub(s, sid); if (s.published && s.published.scheduleId === sid) s.published = null; unstashDay(s, s.altDay); s.altDay = null; writeUpdated(s); return send(res, 200, { ok: true, date: day, restored: s.venue, updatedAt: s.updatedAt }); }
      setPubList(s, pubList(s).filter(e => e.scheduleId !== sid && e.date !== day)); if (s.published && (s.published.scheduleId === sid || s.published.date === day)) s.published = null;
      s.schedule = []; s.scheduleId = ''; s.venue = 'outdoor';
      writeUpdated(s);
      return send(res, 200, { ok: true, date: day, updatedAt: s.updatedAt });
    }
    if (req.method === 'POST' && url === '/api/admin/reset-all') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin access required' });
      const input = await bodyJson(req, 20000);
      if (input.confirm !== 'RESET') return send(res, 400, { error: 'Type RESET to confirm.' });
      const s = readState(), stamp = now().replace(/[:.]/g, '-'), backup = path.join(DATA_DIR, `padel-data.before-reset-${stamp}.json`);
      fs.writeFileSync(backup, JSON.stringify(s, null, 2));
      const removed = s.cumulativeMatches.length;
      for (const a of s.attendanceLog || []) applyAttendance(s, a, -1);   // put attendance back to what it was before these days
      s.attendanceLog = [];
      s.cumulativeMatches = []; s.lastCommit = null; s.schedule = []; s.scheduleId = ''; s.playedDate = localDate(); s.published = null; s.publishedList = []; s.altDay = null; s.venue = 'outdoor'; s.planned = null;   // players no longer see the old line-up
      try { writeSetup({ devs: {} }); } catch {}   // the set-up list starts over too (test phones drop off)
      writeUpdated(s);
      return send(res, 200, { ok: true, removed, backup: path.basename(backup), updatedAt: s.updatedAt });
    }

    if (req.method === 'GET') return serveFile(req, res);
    return send(res, 404, { error: 'Not found' });
  } catch (error) { if (!res.headersSent) send(res, 400, { error: error.message || 'The request could not be completed.' }); }
});
// ---- One-time repair (version 25): undo the accidental "Start fresh" of Oct 28, 2026 ----
// Puts back the most recent saved copy that still had the Oct 30 courts, then removes Oct 28 play.
// Runs once (a marker file is written), and only if Match Day is still empty — it never overwrites courts made since.
(function repairOct30() {
  const MARK = path.join(DATA_DIR, 'repair-25.done');
  try {
    if (fs.existsSync(MARK)) return;
    const cur = readState();
    if ((cur.schedule || []).length || (cur.publishedList || []).length || cur.published) { fs.writeFileSync(MARK, JSON.stringify({ at: now(), skipped: 'Match Day or a published line-up already exists' })); return; }
    const copies = fs.readdirSync(DATA_DIR).filter(f => /^padel-data\.(before|undone)-.*\.json$/.test(f))
      .map(f => ({ f, t: fs.statSync(path.join(DATA_DIR, f)).mtimeMs })).sort((x, y) => y.t - x.t);
    let back = null, from = '';
    for (const c of copies) {
      try { const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, c.f), 'utf8'));
        if (d && Array.isArray(d.schedule) && d.schedule.length && d.playedDate === '2026-10-30') { back = normalize(d); from = c.f; break; } } catch {}
    }
    if (!back) { fs.writeFileSync(MARK, JSON.stringify({ at: now(), skipped: 'no saved copy with the Oct 30 courts' })); return; }
    fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-repair-25-${now().replace(/[:.]/g, '-')}.json`), JSON.stringify(cur, null, 2));
    const drop = '2026-10-28', before = back.cumulativeMatches.length;
    back.cumulativeMatches = back.cumulativeMatches.filter(m => m.date !== drop);
    for (const a of (back.attendanceLog || []).filter(a => a.date === drop)) applyAttendance(back, a, -1);
    back.attendanceLog = (back.attendanceLog || []).filter(a => a.date !== drop);
    if (back.lastCommit && back.lastCommit.date === drop) back.lastCommit = null;
    setPubList(back, pubList(back).filter(e => e.date !== drop)); if (back.published && back.published.date === drop) back.published = null;
    if (Array.isArray(cur.roster) && cur.roster.length) back.roster = cur.roster;   // keep roster changes made since
    writeUpdated(back);
    fs.writeFileSync(MARK, JSON.stringify({ at: now(), from, removedOct28: before - back.cumulativeMatches.length, oct30Matches: back.schedule.length, published: pubList(back).map(e => e.date) }));
    console.log('Repair 25: Oct 30 courts put back from', from);
  } catch (e) { console.error('Repair 25 failed:', e.message); }
})();
// Factory reset: back to a just-downloaded app (no group, no password). Everything is copied aside first.
function factoryReset() {
  const old = readState(), stamp = now().replace(/[:.]/g, '-');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, `padel-data.before-start-over-${stamp}.json`), JSON.stringify(old, null, 2));
  try { fs.unlinkSync(path.join(DATA_DIR, 'club-logo.png')); } catch {}
  for (const k of Object.keys(SPORTS)) { try { if (fs.existsSync(sportFile(k))) fs.renameSync(sportFile(k), path.join(DATA_DIR, `sport-${k}.before-start-over-${stamp}.json`)); } catch {} }
  const fresh = normalize(initialState()); fresh.club = clubClean({}); fresh.joinRequests = [];
  writeUpdated(fresh);
  try { if (fs.existsSync(AUTH_FILE())) fs.renameSync(AUTH_FILE(), path.join(DATA_DIR, `auth.before-start-over-${stamp}.json`)); } catch {}
  sessions.clear(); playerSessions.clear(); saveSessions();
  return stamp;
}
// Testing: put a file called reset.txt (any new word inside) next to server.js and deploy — the app starts brand new once.
try {
  const rf = path.join(ROOT, 'reset.txt'), done = path.join(DATA_DIR, 'reset-applied.txt');
  const want = fs.existsSync(rf) ? fs.readFileSync(rf, 'utf8').trim() : '';
  const had = fs.existsSync(done) ? fs.readFileSync(done, 'utf8').trim() : '';
  if (want && want !== had) { factoryReset(); fs.writeFileSync(done, want); console.log('reset.txt: app reset to brand new (' + want + ')'); }
} catch (e) { console.log('reset.txt check failed:', e.message); }

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Padel club app ${BUILD} is running on port ${PORT}`);
  console.log(`Desktop: http://localhost:${PORT}`);
  if (process.env.NODE_ENV !== 'production') console.log('Local admin PIN: ' + ADMIN_PIN);
});
