/* Player report. This file and this site hold NO player data: the page reads BigQuery with the permission of the Google account that signs in.
 * An account without permission sees nothing (Google Cloud > IAM). The access token stays in memory while the page is open.
 * The last result is kept in this browser only, so opening the page costs no query. Only Refresh asks BigQuery. Sign out deletes it.
 * tools/report.js uses the same code on the Mac. After a change, raise ?v= in index.html. */
const CLIENT_ID = '650362862540-bv9su5l3mhg0ii4ee60n0l6o2fvrho5j.apps.googleusercontent.com'; // Google Cloud > Clients > Web application (not a secret)
const PROJECT = 'gambit-blast-480f5', SCOPE = 'https://www.googleapis.com/auth/bigquery.readonly', LIMIT = 50000;
const API = `https://bigquery.googleapis.com/bigquery/v2/projects/${PROJECT}`;

async function call(t, url, body) {
  const r = await fetch(API + url, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`BigQuery ${r.status}: ${j.error && j.error.message}`), { status: r.status }); return j;
}
// Oldest event first; null when there is no table yet.
async function load(t, days) {
  const ds = ((await call(t, '/datasets')).datasets || []).find(d => /^analytics_\d+$/.test(d.datasetReference.datasetId));
  if (!ds) return null;
  const id = ds.datasetReference.datasetId, tables = ((await call(t, `/datasets/${id}/tables?maxResults=1000`)).tables || []).map(x => x.tableReference.tableId).filter(x => /^events_\d{8}$/.test(x));
  if (!tables.length) return null;
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const query = `SELECT CAST(event_timestamp AS STRING), event_name, user_pseudo_id, platform, device.mobile_model_name, geo.country, app_info.version, user_id,
    TO_JSON_STRING(ARRAY(SELECT AS STRUCT key AS k, COALESCE(value.string_value, CAST(value.int_value AS STRING), CAST(value.double_value AS STRING), CAST(value.float_value AS STRING)) AS v
      FROM UNNEST(event_params) WHERE NOT REGEXP_CONTAINS(key, r'^(ga_|firebase_|engag|session_)'))),
    (SELECT CAST(value.int_value AS STRING) FROM UNNEST(event_params) WHERE key = 'engagement_time_msec')
    FROM \`${PROJECT}.${id}.events_*\` WHERE _TABLE_SUFFIX BETWEEN '${from}' AND '99999999' AND user_pseudo_id IS NOT NULL
      AND event_name != 'screen_view' ORDER BY event_timestamp DESC LIMIT ${LIMIT}`;
  let r = await call(t, '/queries', { query, useLegacySql: false, location: ds.location, timeoutMs: 60000, maxResults: 10000 });
  const job = r.jobReference.jobId, rows = [];
  for (;;) {
    if (r.jobComplete) rows.push(...(r.rows || []));
    if (r.jobComplete && !r.pageToken) break;
    r = await call(t, `/queries/${job}?location=${ds.location}&timeoutMs=60000&maxResults=10000${r.pageToken ? '&pageToken=' + encodeURIComponent(r.pageToken) : ''}`);
  }
  return rows.map(x => x.f.map(c => c.v)).map(([ts, name, user, platform, model, country, ver, uid, p, ms]) => ({ ms: +ms || 0, at: Math.floor(ts / 1000), name, user, platform, model, country, ver, uid, p: Object.fromEntries(JSON.parse(p).map(q => [q.k, q.v])) })).reverse();
}

const PRODUCT = { gm_starter: 'Starter Pack', gm_bundle_knight: 'Knight Bundle', gm_bundle_king: 'King Bundle', gm_helper: 'Helper Pack', gm_boss_pack: 'Boss Pack', gm_vault: 'Royal Vault', gm_vault_big: 'Big Royal Vault', gm_royal_pass: 'Royal Pass', gm_noads: 'Remove Ads', gm_noads_bundle: 'No Ads Bundle', gm_road_1: 'Treasure Road, Step 1', gm_road_2: 'Treasure Road, Step 2', gm_road_3: 'Treasure Road, Step 3', sim_test: 'Simulator purchase' };
const product = id => PRODUCT[id] || (/^gm_coins_(\d+)$/.test(id) ? (+id.slice(9)).toLocaleString('en-GB') + ' coins' : id || '?');
const ITEM = { undo: 'Undo', promote: 'Promote', shuffle: 'Shuffle', pre_moves: '+3 moves', pre_gold: 'Golden start', refill: 'Life refill' };
const item = k => ITEM[k] || (/^moves(\d+)_(\d+)$/.test(k) ? k.replace(/^moves(\d+)_(\d+)$/, 'Continue with +$1 moves (no. $2)') : k || '?');
const SOURCE = { mastery: 'Mastery reward', first_win: 'Win reward', replay: 'Replay win reward', level21: 'Level 21 gift', chapter: 'Chapter reward', shop_coins: 'Watched a video in the shop', win_x2: 'Doubled the win reward with a video', streak: 'Streak reward', milestone: 'Level gift', star_chest: 'Star chest', daily_reward: 'Daily reward', daily_x2: 'Doubled the daily reward with a video', road: 'Treasure Road', chest_x2: 'Doubled the chest with a video', crown: 'Crown event', race: 'Race reward', gauntlet: 'Gauntlet reward', pass: 'Royal Pass reward', daily: 'Daily puzzle', welcome: 'Welcome back gift', quests: 'Quest chest', achievement: 'Achievement reward' };
const PLACE = { map: 'map', game: 'level', level: 'level', shop: 'shop' };
const REASON = { no_moves: 'out of moves', quit: 'quit', closed: 'closed the app' };

// One player's events -> readable rows. k: gold (coins), buy (real money), other. shop_purchase + iap_paid + coins become one row.
function rowsOf(events) {
  const out = []; let buy = null;
  for (const e of events) {
    const p = e.p, near = buy && e.at - buy.at < 10000, lv = +p.level ? `, level ${p.level}` : '';
    const add = (k, text, more) => { const r = { at: e.at, k, text, ...more }; if (r.id === 'sim_test') r.test = 1; out.push(r); return r; };
    switch (e.name) {
      case 'shop_purchase': case 'shop_purchase_test': buy = add('buy', product(p.detail), { id: p.detail, test: e.name.endsWith('test') ? 1 : 0 }); break;
      case 'iap_paid': if (!near || buy.id !== p.product_id || buy.price) buy = add('buy', product(p.product_id), { id: p.product_id }); buy.price = +p.price; buy.cur = p.price_currency; break;
      case 'earn_virtual_currency':
        if (p.source_type === 'iap' && near && buy.d === undefined) { buy.d = +p.value; buy.bal = +p.balance_after; if (p.test) buy.test = 1; }
        else if (p.source_type === 'iap') add('buy', product(p.source), { id: p.source, d: +p.value, bal: +p.balance_after, test: p.test ? 1 : 0 });
        else add('gold', (SOURCE[p.source] || p.source) + lv, { d: +p.value, bal: +p.balance_after }); break;
      case 'spend_virtual_currency': add('gold', 'Bought ' + (+p.quantity > 1 ? p.quantity + ' × ' : '') + item(p.item_name) + lv, { d: -p.value, bal: +p.balance_after }); break;
      case 'app_store_refund': add('buy', 'Refund: ' + product(p.product_id)); break;
      case 'booster_used': add('other', `Used ${item(p.item_name)} (${p.left} left)${lv}`); break;
      case 'level_start': add('other', `Started level ${p.level} (attempt ${p.attempt})`); break;
      case 'level_end': add('other', p.success === '1' ? `Won level ${p.level}: ${p.stars || '?'} stars, ${p.moves_left} moves left` : `Lost level ${p.level}: ${REASON[p.reason] || p.reason}`); break;
      case 'ads_reward': add('other', 'Watched a rewarded video'); break;
      case 'ads_show': if (p.ad_type === 'interstitial') add('other', 'Ad shown'); break;
      case 'shop_open': add('other', 'Opened the shop'); break;
      case 'shop_buy_tap': add('other', `Tapped buy: ${product(p.detail)}`); break;
      case 'app_leave': add('other', `Left the game (${PLACE[p.place] || p.place}${lv})`, { bal: +p.coins }); break;
      case 'app_remove': add('other', 'Uninstalled the game'); break;
      case 'first_open': add('other', 'Opened the game for the first time'); break;
      case 'js_error': add('other', 'Error: ' + p.message); break;
    }
  }
  return out;
}
const ADPLACE = { win_x2: 'Double the win reward', hard_start: 'Help before a hard level', daily_x2: 'Double the daily reward', chest_x2: 'Double the chest', shop_coins: 'Free coins in the shop', free_booster: 'Free booster', level_end: 'Between levels', continue: 'Continue after losing' };
const GOTITEM = { ...SOURCE, intro: 'Tutorial gift', iap: 'Purchase' };
// Google opens every new Android build on its own test phones: Android, no country, never finished a level.
const isBot = ev => ev.every(e => e.platform === 'ANDROID' && !e.country && e.name !== 'level_end');
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0), dayOf = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const nextDay = t => { const d = new Date(t); d.setDate(d.getDate() + 1); return d.getTime(); };

// events (oldest first) + filters -> everything the page shows. o: days (0 = all), platform ('' = both), bots (true = show them too)
function build(all, o = {}) {
  // One player = every install (user_pseudo_id) that shares a player number (user_id, kept in the cloud save).
  const up = new Map(), root = x => { while (up.has(x)) x = up.get(x); return x; }, by = new Map();
  for (const e of all) if (e.uid) { const a = root('i' + e.user), b = root('u' + e.uid); if (a !== b) up.set(a, b); }
  for (const e of all) { const w = root('i' + e.user); if (!by.has(w)) by.set(w, []); by.get(w).push(e); }
  const lastAt = all.length ? all[all.length - 1].at : 0, from = o.days ? dayOf(lastAt) - (o.days - 1) * 864e5 - 36e5 : 0;
  let bots = 0; const players = [];
  [...by.values()].forEach((whole, i) => { // no: order of first appearance, the same under every filter
    const bot = isBot(whole); if (bot) bots++; if (bot && !o.bots) return;
    const ev = whole.filter(e => e.at >= from && (!o.platform || e.platform === o.platform)); if (!ev.length) return;
    const z = ev[ev.length - 1], rows = rowsOf(ev), bal = rows.filter(r => r.bal !== undefined), ends = ev.filter(e => e.name === 'level_end' && e.p.replay !== '1');
    const place = ev.filter(e => e.country).pop();
    players.push({ ev, rows, bot, no: i + 1, ids: [...new Set(ev.map(e => e.user))].reverse(), model: z.model, platform: z.platform, country: place ? place.country : '', ver: z.ver, first: whole[0].at, last: z.at,
      isNew: whole[0].at >= from && whole.some(e => e.name === 'first_open'), bal: bal.length ? bal[bal.length - 1].bal : null, level: Math.max(0, ...ev.filter(e => /^level_(start|end)$/.test(e.name)).map(e => +e.p.level || 0)),
      ms: sum(ev, e => e.ms || 0), visits: ev.filter(e => e.name === 'session_start').length, wins: ends.filter(e => e.p.success === '1').length, losses: ends.filter(e => e.p.success !== '1').length, buys: rows.filter(r => r.k === 'buy' && !/^Refund/.test(r.text)), days: new Set(whole.map(e => dayOf(e.at))) });
  });
  const ev = players.flatMap(p => p.ev.map(e => Object.assign(Object.create(e), { who: p.no }))), is = (...n) => ev.filter(e => n.includes(e.name)), who = a => new Set(a.map(e => e.who)).size;
  const count = (a, f, v = () => 1) => { const m = new Map(); for (const e of a) { const k = f(e), q = m.get(k) || { name: k, v: 0, who: new Set() }; q.v += v(e); q.who.add(e.who); m.set(k, q); } return [...m.values()].map(q => ({ name: q.name, v: q.v, who: q.who.size })).sort((a, b) => b.v - a.v); };
  // days
  const days = []; if (ev.length) { const a = Math.min(...players.map(p => p.ev[0].at)); for (let d = dayOf(a); d <= lastAt; d = nextDay(d)) days.push({ d, fresh: new Set(), back: new Set(), ms: 0, ends: 0 }); }
  const at = new Map(days.map(d => [d.d, d])); for (const p of players) for (const e of p.ev) { const d = at.get(dayOf(e.at)); if (!d) continue; (p.isNew && dayOf(p.first) === d.d ? d.fresh : d.back).add(p.no); d.ms += e.ms || 0; if (e.name === 'level_end') d.ends++; }
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, who: new Set(), n: 0 })); for (const e of ev) { const h = hours[new Date(e.at).getHours()]; h.who.add(e.who); if (e.name === 'level_end') h.n++; }
  // came back: of the players whose first day is at least n days ago, how many opened the game on day n
  const today = dayOf(lastAt), back = [1, 3, 7, 14, 30].map(n => { const q = players.filter(p => p.isNew && Math.round((today - dayOf(p.first)) / 864e5) >= n); return { n, of: q.length, yes: q.filter(p => [...p.days].some(d => Math.round((d - dayOf(p.first)) / 864e5) === n)).length }; });
  // levels
  const L = new Map(), lv = n => { if (!L.has(n)) L.set(n, { n, win: 0, lose: 0, who: new Set(), secs: [], left: [], tries: [], cont: 0, stop: 0 }); return L.get(n); };
  for (const e of is('level_end')) { if (e.p.replay === '1' || !+e.p.level) continue; const l = lv(+e.p.level); l.who.add(e.who); if (e.p.success === '1') { l.win++; if (+e.p.seconds) l.secs.push(+e.p.seconds); if (e.p.moves_left !== undefined) l.left.push(+e.p.moves_left); if (+e.p.attempt) l.tries.push(+e.p.attempt); } else l.lose++; }
  for (const e of is('continue_accept')) if (+e.p.level && e.p.daily !== '1') lv(+e.p.level).cont++;
  for (const p of players) if (p.level) lv(p.level).stop++;
  const avg = a => a.length ? sum(a, x => x) / a.length : null, levels = [...L.values()].map(l => ({ n: l.n, win: l.win, lose: l.lose, plays: l.win + l.lose, who: l.who.size, secs: avg(l.secs), left: avg(l.left), tries: avg(l.tries), cont: l.cont, stop: l.stop })).sort((a, b) => a.n - b.n);
  const top = Math.max(0, ...players.map(p => p.level)), reach = Array.from({ length: top }, (_, i) => ({ n: i + 1, v: players.filter(p => p.level > i).length }));
  // coins, boosters, ads, offers, errors
  const earned = is('earn_virtual_currency'), spent = is('spend_virtual_currency'), rev = {}, sales = players.flatMap(p => p.buys.map(b => ({ ...b, no: p.no, country: p.country, model: p.model }))).sort((a, b) => b.at - a.at);
  for (const b of sales) if (b.price && !b.test) rev[b.cur] = (rev[b.cur] || 0) + b.price;
  const real = sales.filter(b => !b.test), boost = {}; for (const [n, k] of [['booster_earned', 'got'], ['booster_used', 'used']]) for (const e of is(n)) (boost[item(e.p.item_name)] = boost[item(e.p.item_name)] || { got: 0, used: 0 })[k] += +e.p.quantity || 1;
  const ads = {}; for (const [n, k] of [['ads_offer', 'offer'], ['ads_tap', 'tap'], ['ads_show', 'show'], ['ads_reward', 'reward'], ['ads_fail', 'fail']]) for (const e of is(n)) { const q = e.p.place || '?', a = ads[q] = ads[q] || { place: ADPLACE[q] || q, offer: 0, tap: 0, show: 0, reward: 0, fail: 0 }; a[k]++; }
  const offers = is('continue_offer'), yes = is('continue_accept'), errs = new Map(); for (const e of is('js_error')) { const q = errs.get(e.p.message) || { text: e.p.message, n: 0, who: new Set(), models: new Set(), last: 0 }; q.n++; q.who.add(e.who); q.models.add(e.model); q.last = e.at; errs.set(e.p.message, q); }
  return { players: players.sort((a, b) => b.last - a.last), bots, first: ev.length ? Math.min(...players.map(p => p.ev[0].at)) : 0, last: lastAt, days: days.map(d => ({ d: d.d, fresh: d.fresh.size, back: d.back.size, ms: d.ms, ends: d.ends })), hours: hours.map(h => ({ h: h.h, v: h.who.size, n: h.n })), back,
    levels, reach, reasons: count(is('level_end').filter(e => e.p.success !== '1' && e.p.replay !== '1'), e => ({ no_moves: 'Out of moves', quit: 'Quit the level', closed: 'Closed the game' })[e.p.reason] || e.p.reason || '?'),
    earned: count(earned, e => e.p.source_type === 'iap' ? 'Purchases' : SOURCE[e.p.source] || e.p.source, e => +e.p.value || 0), spent: count(spent, e => item(e.p.item_name).replace(/ \(no\. \d+\)$/, ''), e => +e.p.value || 0), boost: Object.entries(boost).map(([name, b]) => ({ name, ...b })).sort((a, b) => b.used - a.used || b.got - a.got), gotFrom: count(is('booster_earned'), e => GOTITEM[e.p.source] || e.p.source, e => +e.p.quantity || 1),
    ads: Object.values(ads).sort((a, b) => b.offer + b.fail + b.show - a.offer - a.fail - a.show), sales, real, rev, shop: [['Opened the shop', who(is('shop_open'))], ['Tapped a buy button', who(is('shop_buy_tap'))], ['Bought something', new Set(real.map(s => s.no)).size]].map(([name, v]) => ({ name, v })),
    cont: { offer: offers.length, near: offers.filter(e => e.p.near_win === '1').length, coins: yes.filter(e => e.p.method === 'coins').length, free: yes.filter(e => e.p.method !== 'coins').length, no: is('continue_decline').length }, errs: [...errs.values()].map(q => ({ ...q, who: q.who.size, models: [...q.models].join(', ') })).sort((a, b) => b.n - a.n),
    platforms: count(players, p => ({ IOS: 'iPhone and iPad', ANDROID: 'Android' })[p.platform] || p.platform), countries: count(players, p => p.country || 'Unknown'), models: count(players, p => p.model || 'Unknown') };
}

function show(all, o = {}) {
  const $ = i => document.getElementById(i), el = (t, x, c) => { const e = document.createElement(t); if (x !== undefined && x !== null) e.textContent = x; if (c) e.className = c; return e; }, put = (id, ...x) => { $(id).textContent = ''; $(id).append(...x); };
  const n = v => v.toLocaleString('en-GB'), one = v => v === null || v === undefined ? '–' : v.toLocaleString('en-GB', { maximumFractionDigits: 1 }), pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–', plural = (v, w) => `${n(v)} ${w}${v === 1 ? '' : 's'}`;
  const tm = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), clock = t => new Date(t).toLocaleTimeString('en-GB'), day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), money = (v, c) => v.toLocaleString('en-GB', { style: 'currency', currency: c || 'EUR' });
  const dur = ms => { const m = Math.round(ms / 6e4); return ms <= 0 ? '0 min' : m < 1 ? 'under 1 min' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + m % 60 + ' min'; }, sec = s => s === null ? '–' : s < 60 ? Math.round(s) + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
  const F = { days: 30, platform: '', bots: false }; let D, cur = null, tab = 'gold', sort = { k: 'lose', d: -1 }, who = 'last';

  /* ---------- small chart kit ---------- */
  const tip = $('tip'), hover = (e, head, lines) => { const on = x => { tip.textContent = ''; tip.append(el('b', head)); for (const l of lines) tip.append(el('div', l)); tip.hidden = false; const w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x.clientX - w / 2)) + 'px'; tip.style.top = Math.max(8, x.clientY - tip.offsetHeight - 14) + 'px'; }; e.onpointermove = e.onpointerdown = on; e.onpointerleave = () => { tip.hidden = true; }; return e; };
  const nice = m => { if (m <= 4) return Math.max(1, Math.ceil(m)); const p = 10 ** Math.floor(Math.log10(m)); return [1, 1.5, 2, 3, 4, 6, 8, 10].map(x => x * p).find(x => x >= m && x % 2 === 0); };
  const none = t => el('p', t, 'soft none');
  // columns: [{ label, head, lines, vals }], stacked in the order of colors
  function cols(id, data, colors, name) {
    const max = nice(Math.max(1, ...data.map(d => sum(d.vals, v => v)))), box = el('div', undefined, 'cols'), plot = el('div', undefined, 'plot'), foot = el('div', undefined, 'foot'), step = Math.ceil(data.length / (innerWidth < 700 ? 6 : 12)); box.setAttribute('role', 'img'); box.setAttribute('aria-label', name);
    for (const f of max % 2 || max < 4 ? [0, 1] : [0, .5, 1]) { const g = el('i', undefined, 'grid'); g.style.bottom = f * 100 + '%'; g.append(el('span', n(max * f))); plot.append(g); }
    data.forEach((d, i) => { const c = hover(el('div', undefined, 'col'), d.head, d.lines), b = el('div', undefined, 'bar'); d.vals.map((v, k) => [v, colors[k]]).filter(x => x[0]).reverse().forEach(([v, col]) => { const s = el('u'); s.style.height = v / max * 100 + '%'; s.style.background = col; b.append(s); }); c.append(b); plot.append(c); foot.append(el('span', i % step ? '' : d.label)); });
    box.append(plot, foot); put(id, box);
  }
  function bars(id, rows, empty, fmt = n, limit = 8) {
    if (!rows.length) return put(id, none(empty)); const max = Math.max(...rows.map(r => r.v), 1), box = el('div', undefined, 'bars'), cut = rows.length > limit + 1 ? limit : rows.length, top = rows.slice(0, cut), rest = rows.slice(cut); if (rest.length) top.push({ name: `${rest.length} more`, v: sum(rest, r => r.v) });
    for (const r of top) { const line = hover(el('div', undefined, 'hb'), r.name, [r.tip || fmt(r.v), ...(r.who ? [plural(r.who, 'player')] : [])]), t = el('div', undefined, 'track'), u = el('u'); u.style.width = Math.max(r.v ? 1 : 0, Math.min(100, r.v / max * 100)) + '%'; t.append(u); line.append(el('span', r.name), t, el('b', fmt(r.v))); box.append(line); } put(id, box);
  }
  function line(points, fmt) { // [{ x: time, v }]
    const NS = 'http://www.w3.org/2000/svg', W = 600, H = 110, lo = Math.min(...points.map(p => p.v)), hi = Math.max(...points.map(p => p.v)), a = points[0].x, b = points[points.length - 1].x, X = p => b > a ? (p.x - a) / (b - a) * W : W / 2, Y = p => hi > lo ? H - 6 - (p.v - lo) / (hi - lo) * (H - 12) : H / 2;
    const s = document.createElementNS(NS, 'svg'), mk = (d, c) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', c); s.append(p); }; s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', `Coin balance from ${fmt(points[0].v)} to ${fmt(points[points.length - 1].v)}`);
    let d = ''; points.forEach((p, i) => { d += i ? `H${X(p).toFixed(1)}V${Y(p).toFixed(1)}` : `M${X(p).toFixed(1)} ${Y(p).toFixed(1)}`; }); mk(`${d}V${H}H${X(points[0]).toFixed(1)}Z`, 'area'); mk(d, 'ln');
    const box = el('div', undefined, 'line'); box.append(s, el('span', fmt(hi), 'hi'), el('span', fmt(lo), 'lo')); box.onpointermove = e => { const q = box.getBoundingClientRect(), x = (e.clientX - q.left) / q.width * W, p = points.reduce((m, c) => Math.abs(X(c) - x) < Math.abs(X(m) - x) ? c : m); hover(box, tm(p.x), [fmt(p.v) + ' coins']); }; box.onpointerleave = () => { tip.hidden = true; }; return box;
  }
  const table = (id, heads, rows, empty) => { if (!rows.length) return put(id, none(empty)); const t = el('table'), h = el('tr'), b = el('tbody'), th = el('thead'); for (const [x, num] of heads) h.append(el('th', x, num ? 'num' : '')); for (const r of rows) { const tr = el('tr'); r.forEach((x, i) => { const td = el('td', x instanceof Node ? null : x, heads[i][1] ? 'num' : ''); if (x instanceof Node) td.append(x); tr.append(td); }); b.append(tr); } th.append(h); t.append(th, b); put(id, t); };
  const tiles = (id, a) => put(id, ...a.map(([t, v, s]) => { const c = el('div', undefined, 'card tile'); c.append(el('span', t, 'soft'), el('b', v), el('span', s || '', 'soft')); return c; }));

  /* ---------- sections ---------- */
  function overview() {
    const P = D.players, act = P.filter(p => p.wins + p.losses), ends = sum(P, p => p.wins + p.losses), wins = sum(P, p => p.wins), ms = sum(P, p => p.ms), visits = sum(P, p => p.visits), fresh = P.filter(p => p.isNew).length;
    tiles('kpi', [['Players', n(P.length), `${n(fresh)} new, ${n(P.length - fresh)} returning`], ['Play time per player', dur(P.length ? ms / P.length : 0), dur(ms) + ' in total'], ['Visits', n(visits), `${one(P.length ? visits / P.length : 0)} per player`], ['Levels finished', n(ends), `by ${plural(act.length, 'player')}`], ['Levels won', pct(wins, ends), `${n(wins)} won, ${n(ends - wins)} lost`], ['Purchases', n(D.real.length), Object.entries(D.rev).map(([c, v]) => money(v, c)).join(' + ') || 'no revenue yet']]);
    const say = [], hard = D.levels.filter(l => l.plays >= 3 && l.lose).sort((a, b) => b.lose / b.plays - a.lose / a.plays || b.lose - a.lose)[0], fail = sum(D.ads, a => a.fail), seen = sum(D.ads, a => a.show);
    if (hard) say.push(['Hardest level', `Level ${hard.n}: ${hard.lose} of ${hard.plays} tries were lost.`]); if (D.reasons[0]) say.push(['Main reason for losing', `${D.reasons[0].name}, ${D.reasons[0].v} of ${sum(D.reasons, r => r.v)} times.`]);
    const c = D.cont; if (c.offer) say.push(['Continue after losing', `Offered ${plural(c.offer, 'time')}, accepted ${n(c.free + c.coins)} (${c.free} free, ${c.coins} with coins).`]); if (fail + seen) say.push(['Ads', seen ? `Shown ${plural(seen, 'time')}. No ad was available ${plural(fail, 'time')}.` : `Asked for ${plural(fail, 'time')}, but no ad was available.`]); if (D.errs[0]) say.push(['Most common error', `${D.errs[0].text} (${plural(D.errs[0].n, 'time')}, ${plural(D.errs[0].who, 'player')}).`]);
    put('say', ...(say.length ? say.map(([a, b]) => { const d = el('div'); d.append(el('b', a), el('span', b)); return d; }) : [none('Not enough events yet.')]));
    cols('byday', D.days.map(d => ({ label: day(d.d), head: day(d.d), lines: [`${n(d.fresh)} new`, `${n(d.back)} returning`, `${plural(d.ends, 'level')} finished`, dur(d.ms) + ' played'], vals: [d.back, d.fresh] })), ['var(--c1)', 'var(--c2)'], 'Players per day'); $('oneday').hidden = D.days.length > 1;
    table('bydayt', [['Day'], ['New', 1], ['Returning', 1], ['Levels finished', 1], ['Play time', 1]], [...D.days].reverse().map(d => [day(d.d), n(d.fresh), n(d.back), n(d.ends), dur(d.ms)]), 'No events yet.');
    cols('byhour', D.hours.map(h => ({ label: h.h + ':00', head: `${h.h}:00 to ${h.h + 1}:00`, lines: [plural(h.v, 'player'), `${plural(h.n, 'level')} finished`], vals: [h.v] })), ['var(--c1)'], 'Players by hour of the day');
    put('back', ...D.back.map(b => { const d = el('div'); d.append(el('span', 'Day ' + b.n, 'soft'), el('b', b.of ? pct(b.yes, b.of) : '–'), el('span', b.of ? `${b.yes} of ${b.of}` : 'too early', 'soft')); return d; }));
    bars('plat', D.platforms, 'No players yet.'); bars('ctry', D.countries, 'No players yet.'); bars('mod', D.models, 'No players yet.', n, 6);
  }
  function levels() {
    const plays = sum(D.levels, l => l.plays), win = sum(D.levels, l => l.win), mean = k => { const a = D.levels.filter(l => l[k] !== null), w = sum(a, l => l.win); return w ? sum(a, l => l[k] * l.win) / w : null; };
    tiles('lkpi', [['Highest level reached', n(D.reach.length), 'by any player'], ['Win rate', pct(win, plays), `${n(plays)} tries on ${plural(D.levels.filter(l => l.plays).length, 'level')}`], ['Tries to win', one(mean('tries')), 'average per won level'], ['Time to win', sec(mean('secs')), 'average per won level']]);
    const data = D.levels.filter(l => l.plays), many = data.length > 60; $('lsub').textContent = many ? 'The 60 levels with the most losses, in level order.' : 'Every finished try, by level.'; const pick = many ? [...data].sort((a, b) => b.lose - a.lose).slice(0, 60).sort((a, b) => a.n - b.n) : data;
    if (pick.length) cols('lchart', pick.map(l => ({ label: l.n, head: 'Level ' + l.n, lines: [`${n(l.win)} won`, `${n(l.lose)} lost`, `${pct(l.win, l.plays)} win rate`, plural(l.who, 'player')], vals: [l.win, l.lose] })), ['var(--c1)', 'var(--c3)'], 'Won and lost tries by level'); else put('lchart', none('No finished levels yet.'));
    if (D.reach.length) cols('reach', D.reach.map(r => ({ label: r.n, head: 'Level ' + r.n, lines: [`${plural(r.v, 'player')} got here`, pct(r.v, D.reach[0].v) + ' of those who played'], vals: [r.v] })), ['var(--c1)'], 'Players who reached each level'); else put('reach', none('No levels started yet.'));
    bars('why', D.reasons, 'No lost levels yet.'); ltable();
  }
  function ltable() {
    const H = [['n', 'Level'], ['plays', 'Tries'], ['win', 'Won'], ['lose', 'Lost'], ['rate', 'Win rate'], ['tries', 'Tries to win'], ['secs', 'Time to win'], ['left', 'Moves left'], ['cont', 'Continues'], ['who', 'Players'], ['stop', 'Stopped here']], val = (l, k) => k === 'rate' ? (l.plays ? l.win / l.plays : 2) : l[k] === null ? -1 : l[k];
    const rows = [...D.levels].sort((a, b) => (val(a, sort.k) - val(b, sort.k)) * sort.d || a.n - b.n), t = el('table'), h = el('tr'), b = el('tbody'), th = el('thead'); if (!rows.length) return put('ltable', none('No levels yet.'));
    for (const [k, x] of H) { const q = el('th', undefined, k === 'n' ? '' : 'num'), bt = el('button', x + (sort.k === k ? (sort.d < 0 ? ' ↓' : ' ↑') : '')); q.setAttribute('aria-sort', sort.k === k ? (sort.d < 0 ? 'descending' : 'ascending') : 'none'); bt.onclick = () => { sort = { k, d: sort.k === k ? -sort.d : k === 'n' || k === 'rate' ? 1 : -1 }; ltable(); }; q.append(bt); h.append(q); }
    for (const l of rows) { const tr = el('tr'), m = el('td', undefined, 'num'), w = el('span', undefined, 'meter'), u = el('u'); u.style.width = l.plays ? l.win / l.plays * 100 + '%' : 0; w.append(u); m.append(...(l.plays ? [w, pct(l.win, l.plays)] : ['–'])); tr.append(el('td', 'Level ' + l.n), ...[n(l.plays), n(l.win), n(l.lose)].map(x => el('td', x, 'num')), m, ...[one(l.tries), sec(l.secs), one(l.left), n(l.cont), n(l.who), l.stop ? n(l.stop) : '–'].map(x => el('td', x, 'num'))); b.append(tr); }
    th.append(h); t.append(th, b); put('ltable', t);
  }
  function coins() {
    const got = sum(D.earned, e => e.v), out = sum(D.spent, e => e.v), bal = D.players.filter(p => p.bal !== null), buyers = new Set(D.real.map(s => s.no)).size;
    tiles('ckpi', [['Revenue', Object.entries(D.rev).map(([c, v]) => money(v, c)).join(' + ') || '0', plural(D.real.length, 'purchase') + ' without tests'], ['Players who bought', pct(buyers, D.players.length), `${n(buyers)} of ${n(D.players.length)}`], ['Coins earned', n(got), 'gifts, wins and purchases'], ['Coins spent', n(out), pct(out, got) + ' of the coins earned'], ['Coins left per player', bal.length ? n(Math.round(sum(bal, p => p.bal) / bal.length)) : '–', 'average balance']]);
    table('sales', [['Time'], ['Player'], ['Product'], ['Country'], ['Price', 1]], D.sales.map(s => { const b = el('button', 'Player ' + s.no, 'link'); b.onclick = () => { cur = D.players.find(p => p.no === s.no); go('players'); }; return [tm(s.at), b, s.text + (s.test ? ' (test)' : ''), s.country || '–', s.price ? money(s.price, s.cur) : '–']; }), 'No purchases in this period.');
    bars('earned', D.earned, 'No coins earned yet.'); bars('spent', D.spent, 'No coins spent yet.'); bars('shop', D.shop.some(s => s.v) ? D.shop : [], 'Nobody opened the shop yet.');
    const c = D.cont; bars('cont', c.offer ? [{ name: 'Continued for free', v: c.free }, { name: 'Continued with coins', v: c.coins }, { name: 'Said no', v: c.no }] : [], 'No continue offers yet.'); $('contsub').textContent = c.offer ? `Offered ${plural(c.offer, 'time')}, ${n(c.near)} of them close to winning.` : '';
    table('boost', [['Booster'], ['Received', 1], ['Used', 1]], D.boost.map(b => [b.name, n(b.got), n(b.used)]), 'No boosters yet.'); bars('gotfrom', D.gotFrom, 'No boosters yet.', n, 6);
  }
  function health() {
    const s = k => sum(D.ads, a => a[k]), off = s('offer'), tap = s('tap'), hit = s('show'), fail = s('fail');
    tiles('akpi', [['Video button seen', n(off), 'times'], ['Video button tapped', n(tap), pct(tap, off) + ' of the times seen'], ['Ads shown', n(hit), 'videos and ads between levels'], ['No ad available', n(fail), pct(fail, fail + hit) + ' of the requests'], ['Game errors', n(sum(D.errs, e => e.n)), plural(D.errs.length, 'kind') + ' of error']]);
    table('ads', [['Where'], ['Button seen', 1], ['Tapped', 1], ['Shown', 1], ['Watched to the end', 1], ['No ad', 1]], D.ads.map(a => [a.place, n(a.offer), n(a.tap), n(a.show), n(a.reward), n(a.fail)]), 'No ad events yet.');
    table('errs', [['Error'], ['Phones'], ['Times', 1], ['Players', 1], ['Last seen', 1]], D.errs.map(e => [e.text, e.models, n(e.n), n(e.who), tm(e.last)]), 'No errors in this period.');
  }
  function list() {
    const q = $('q').value.trim().toLowerCase(), key = { last: p => p.last, level: p => p.level, ms: p => p.ms, bal: p => p.bal === null ? -1 : p.bal, buys: p => p.buys.length }[who], f = D.players.filter(p => !q || [...p.ids, p.model, p.country, 'player ' + p.no].join(' ').toLowerCase().includes(q)).sort((a, b) => key(b) - key(a) || b.last - a.last); put('list');
    for (const p of f) { const b = el('button'), t = el('div', undefined, 'pn'); t.append(el('span', 'Player ' + p.no)); if (p.bot) t.append(el('em', 'test phone')); { const r = p.buys.filter(b => !b.test).length, t0 = p.buys.length - r; if (r) t.append(el('em', plural(r, 'purchase'))); if (t0) t.append(el('em', plural(t0, 'test purchase'))); } b.append(t, el('div', [p.level && 'level ' + p.level, dur(p.ms), p.model, p.country].filter(Boolean).join(' · '), 'soft')); b.setAttribute('aria-pressed', p === cur); b.onclick = () => { cur = p; detail(); }; $('list').append(b); } if (!f.length) put('list', none('No player found.'));
  }
  function detail() {
    if (cur && !D.players.includes(cur)) cur = D.players.find(p => p.no === cur.no); cur = cur || D.players.find(p => p.buys.some(b => !b.test)) || D.players[0]; list(); $('one').hidden = !cur; if (!cur) return;
    const p = cur; $('pname').textContent = 'Player ' + p.no; $('pinfo').textContent = [p.model, p.country, p.ver && 'version ' + p.ver, 'first seen ' + tm(p.first), 'last seen ' + tm(p.last)].filter(Boolean).join(' · '); $('pid').textContent = 'Analytics ID: ' + p.ids.join(', ') + (p.ids.length > 1 ? ` (${p.ids.length} installs of the same player)` : '');
    tiles('pkpi', [['Level', p.level ? n(p.level) : '–', 'highest'], ['Coins', p.bal === null ? '–' : n(p.bal), 'left'], ['Play time', dur(p.ms), plural(p.visits, 'visit')], ['Win rate', pct(p.wins, p.wins + p.losses), `${p.wins} won, ${p.losses} lost`]]);
    const pts = p.rows.filter(r => r.bal !== undefined && !isNaN(r.bal)).map(r => ({ x: r.at, v: r.bal })); $('balbox').hidden = pts.length < 3; if (pts.length > 2) put('bal', line(pts, n));
    put('tabs', ...[['gold', 'Coins and purchases'], ['level', 'Levels'], ['all', 'Everything']].map(([k, t]) => { const b = el('button', t); b.setAttribute('aria-pressed', tab === k); b.onclick = () => { tab = k; detail(); }; return b; })); put('rows');
    const rs = p.rows.filter(r => tab === 'all' || (tab === 'gold' ? r.k !== 'other' : /^(Started|Won|Lost) level/.test(r.text))).reverse(); let d0 = 0;
    for (const r of rs) { if (dayOf(r.at) !== d0) { d0 = dayOf(r.at); const td = el('td', day(d0)), tr = el('tr', undefined, 'day'); td.colSpan = 4; tr.append(td); $('rows').append(tr); }
      const tr = el('tr', undefined, r.k === 'buy' ? 'buy' : ''); tr.append(el('td', clock(r.at)), el('td', (r.k === 'buy' && r.id ? 'Purchased ' : '') + r.text + (r.price ? ', ' + money(r.price, r.cur) : '') + (r.test ? ' (test)' : '')), el('td', r.d === undefined ? '' : (r.d > 0 ? '+' : '−') + n(Math.abs(r.d)), 'num ' + (r.d > 0 ? 'plus' : 'minus')), el('td', r.bal === undefined ? '' : n(r.bal), 'num')); $('rows').append(tr); }
    if (!rs.length) { const td = el('td', 'Nothing here for this player. Try "Everything".'); td.colSpan = 4; const tr = el('tr'); tr.append(td); $('rows').append(tr); }
  }
  const DRAW = { overview, levels, coins, health, players: detail };
  function go(sec) { for (const b of document.querySelectorAll('#nav button')) b.setAttribute('aria-pressed', b.dataset.sec === sec); for (const s of document.querySelectorAll('[data-page]')) s.hidden = s.dataset.page !== sec; go.now = sec; DRAW[sec](); }
  function refresh() {
    D = build(all, F); $('when').textContent = (o.made ? `Updated ${tm(o.made)} · ` : '') + (D.last ? `Events from ${tm(D.first || D.last)} to ${tm(D.last)}` : 'No events yet'); put('notes'); const note = t => $('notes').append(el('p', t, 'note'));
    if (o.sample) note('This is a SAMPLE. These players and purchases are made up.'); if (all.length >= LIMIT) note(`Too many events: only the newest ${n(LIMIT)} are shown.`); $('botbox').hidden = !D.bots; $('bott').textContent = `Show ${plural(D.bots, 'automatic test phone')}`; go(go.now || (document.querySelector('#nav [aria-pressed=true]') || { dataset: { sec: 'overview' } }).dataset.sec);
  }
  for (const b of document.querySelectorAll('#nav button')) b.onclick = () => go(b.dataset.sec); $('fdays').onchange = e => { F.days = +e.target.value; refresh(); }; $('fplat').onchange = e => { F.platform = e.target.value; refresh(); }; $('fbots').onchange = e => { F.bots = e.target.checked; refresh(); };
  F.days = +$('fdays').value; F.platform = $('fplat').value; F.bots = $('fbots').checked; $('q').oninput = list; $('psort').onchange = e => { who = e.target.value; list(); }; who = $('psort').value; addEventListener('scroll', () => { tip.hidden = true; }, { passive: true }); refresh();
}

const KEEP = 'gambit-report', SPOT = './last-result'; // Cache Storage of this browser
const saved = async () => { try { const r = await (await caches.open(KEEP)).match(SPOT); return r ? await r.json() : null; } catch (e) { return null; } };
const save = async d => { try { await (await caches.open(KEEP)).put(SPOT, new Response(JSON.stringify(d))); } catch (e) { /* private window: the page still works, it just does not remember */ } };
const forget = async () => { try { await caches.delete(KEEP); } catch (e) { /* nothing saved */ } };

function login() {
  const $ = i => document.getElementById(i), say = t => { $('msg').textContent = $('state').textContent = t; }; let token = '', until = 0;
  const view = on => { $('login').hidden = on; $('report').hidden = $('bar').hidden = !on; }, busy = b => { $('go').disabled = $('again').disabled = b; };
  const open = async () => {
    say('Loading events…'); busy(true);
    try {
      const events = await load(token, 60);
      if (!events) say('No data found. Either the first table is not there yet, or this account has no permission.');
      else { const d = { events, made: Date.now() }; await save(d); view(true); show(d.events, d); say(''); }
    } catch (e) {
      if (e.status === 401) token = '';
      if (e.status === 403) { await forget(); view(false); } // no permission: do not leave old data here
      say(e.status === 403 ? 'This account has no permission to see the report.' : e.status === 401 ? 'Your session has expired. Please try again.' : 'Something went wrong: ' + e.message);
    }
    busy(false);
  };
  const ask = prompt => {
    if (token && Date.now() < until) return open();
    if (!CLIENT_ID) return say('Sign-in is not set up yet.');
    if (!window.google || !google.accounts) return say('Google sign-in could not load. Turn off your ad blocker and refresh the page.');
    google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, prompt, error_callback: () => say('Sign-in was not completed.'),
      callback: r => { if (!r.access_token || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return say('BigQuery read access was not granted. Sign in again and tick the box.'); token = r.access_token; until = Date.now() + (r.expires_in - 60) * 1000; open(); } }).requestAccessToken();
  };
  $('go').onclick = () => ask('select_account'); $('again').onclick = () => ask(''); $('out').onclick = async () => { token = ''; await forget(); location.reload(); };
  saved().then(d => { if (d && $('report').hidden) { view(true); show(d.events, d); } });
}
if (typeof module !== 'undefined') module.exports = { load, build };
else if (window.REPORT_DATA) { document.getElementById('login').hidden = true; document.getElementById('report').hidden = false; show(window.REPORT_DATA.events, window.REPORT_DATA); }
else login();
