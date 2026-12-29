/* Player report. This file and this site hold NO player data: the page reads BigQuery with the permission of the Google account that signs in.
 * An account without permission sees nothing (Google Cloud > IAM). The access token stays in memory while the page is open.
 * tools/rapor.js uses the same code on the Mac. After a change, raise ?v= in index.html. */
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
      FROM UNNEST(event_params) WHERE NOT REGEXP_CONTAINS(key, r'^(ga_|firebase_|engag)')))
    FROM \`${PROJECT}.${id}.events_*\` WHERE _TABLE_SUFFIX BETWEEN '${from}' AND '99999999' AND user_pseudo_id IS NOT NULL
      AND event_name NOT IN ('user_engagement', 'screen_view') ORDER BY event_timestamp DESC LIMIT ${LIMIT}`;
  let r = await call(t, '/queries', { query, useLegacySql: false, location: ds.location, timeoutMs: 60000, maxResults: 10000 });
  const job = r.jobReference.jobId, rows = [];
  for (;;) {
    if (r.jobComplete) rows.push(...(r.rows || []));
    if (r.jobComplete && !r.pageToken) break;
    r = await call(t, `/queries/${job}?location=${ds.location}&timeoutMs=60000&maxResults=10000${r.pageToken ? '&pageToken=' + encodeURIComponent(r.pageToken) : ''}`);
  }
  return rows.map(x => x.f.map(c => c.v)).map(([ts, name, user, platform, model, country, ver, uid, p]) => ({ at: Math.floor(ts / 1000), name, user, platform, model, country, ver, uid, p: Object.fromEntries(JSON.parse(p).map(q => [q.k, q.v])) })).reverse();
}

const PRODUCT = { gm_starter: 'Starter Pack', gm_bundle_knight: 'Knight Bundle', gm_bundle_king: 'King Bundle', gm_helper: 'Helper Pack', gm_boss_pack: 'Boss Pack', gm_vault: 'Royal Vault', gm_vault_big: 'Big Royal Vault', gm_royal_pass: 'Royal Pass', gm_noads: 'Remove Ads', gm_noads_bundle: 'No Ads Bundle', gm_road_1: 'Treasure Road, Step 1', gm_road_2: 'Treasure Road, Step 2', gm_road_3: 'Treasure Road, Step 3' };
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
    const add = (k, text, more) => { const r = { at: e.at, k, text, ...more }; out.push(r); return r; };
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
function build(events, days, sample) {
  // One player = every install (user_pseudo_id) that shares a player number (user_id, kept in the cloud save).
  const by = new Map(), levels = {}, up = new Map(), root = x => { while (up.has(x)) x = up.get(x); return x; };
  for (const e of events) if (e.uid) { const a = root('i' + e.user), b = root('u' + e.uid); if (a !== b) up.set(a, b); }
  for (const e of events) {
    const who = root('i' + e.user); if (!by.has(who)) by.set(who, []); by.get(who).push(e);
    if (e.name === 'level_end' && e.p.replay !== '1') { const l = levels[e.p.level] = levels[e.p.level] || { n: +e.p.level, win: 0, lose: 0, who: new Set() }; e.p.success === '1' ? l.win++ : (l.lose++, l.who.add(who)); }
  }
  const players = [...by.values()].map((ev, i) => { // no: order of first appearance
    const z = ev[ev.length - 1], rows = rowsOf(ev), bal = rows.filter(r => r.bal !== undefined).pop(), lv = Math.max(0, ...ev.filter(e => /^level_/.test(e.name)).map(e => +e.p.level || 0));
    return { ids: [...new Set(ev.map(e => e.user))].reverse(), no: i + 1, model: z.model, platform: z.platform, country: z.country, ver: z.ver, last: z.at, bal: bal ? bal.bal : null, level: lv, rows };
  }).sort((a, b) => b.last - a.last);
  return { made: Date.now(), days, sample, cut: events.length >= LIMIT, first: events.length ? events[0].at : 0, last: events.length ? events[events.length - 1].at : 0, players,
    levels: Object.values(levels).filter(l => l.lose).map(l => ({ n: l.n, win: l.win, lose: l.lose, who: l.who.size })).sort((a, b) => b.lose - a.lose || a.n - b.n).slice(0, 10) };
}

function show(D) {
const $=i=>document.getElementById(i);for(const i of ['notes','sum','list','tabs','rows','levels'])$(i).textContent='';
const el=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e},n=v=>v.toLocaleString('en-GB'),tm=t=>new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}),money=(v,c)=>v.toLocaleString('en-GB',{style:'currency',currency:c||'EUR'});
let cur=null,tab='gold';const all=D.players.flatMap(p=>p.rows),paid=all.filter(r=>r.k==='buy'&&r.price&&!r.test),rev={};paid.forEach(r=>rev[r.cur]=(rev[r.cur]||0)+r.price);

$('when').textContent='Updated: '+tm(D.made)+(D.last?' · Events from '+tm(D.first)+' to '+tm(D.last):'');
const note=t=>$('notes').append(el('p',t,'note'));if(D.sample)note('This is a SAMPLE. These players and purchases are made up.');if(D.cut)note('Too many events: only the newest '+LIMIT+' are shown.');
for(const [t,v] of [['Players',n(D.players.length)],['Purchases',n(paid.length)],['Amount paid',Object.entries(rev).map(([c,v])=>money(v,c)).join(' + ')||'0'],['Coins spent',n(-all.filter(r=>r.d<0).reduce((a,r)=>a+r.d,0))]]){const c=el('div',undefined,'card');c.append(el('b',v),el('span',t,'soft'));$('sum').append(c)}

function list(){const q=$('q').value.trim().toLowerCase();$('list').textContent='';const f=D.players.filter(p=>!q||[...p.ids,p.model,p.country,'player '+p.no].join(' ').toLowerCase().includes(q));
 for(const p of f){const b=el('button'),buys=p.rows.filter(r=>r.k==='buy').length;b.append(el('div','Player '+p.no+(buys?' · '+buys+(buys===1?' purchase':' purchases'):'')),el('div',[p.model,p.country].filter(Boolean).join(', ')||'?','soft'));b.setAttribute('aria-pressed',p===cur);b.onclick=()=>{cur=p;draw()};$('list').append(b)}if(!f.length)$('list').append(el('p','No player found.','soft'))}
function draw(){list();$('tabs').textContent='';$('rows').textContent='';if(!cur)return;$('pname').textContent='Player '+cur.no+(cur.bal===null?'':': '+n(cur.bal)+' coins left');$('pinfo').textContent=[cur.model,cur.country,cur.ver&&'version '+cur.ver,cur.level&&'highest level '+cur.level,'last event '+tm(cur.last)].filter(Boolean).join(' · ');$('pid').textContent='Analytics ID: '+cur.ids.join(', ')+(cur.ids.length>1?' ('+cur.ids.length+' installs of the same player)':'');
 for(const [k,t] of [['gold','Coins and purchases'],['all','Everything']]){const b=el('button',t);b.setAttribute('aria-pressed',tab===k);b.onclick=()=>{tab=k;draw()};$('tabs').append(b)}
 const rs=cur.rows.filter(r=>tab==='all'||r.k!=='other').reverse();for(const r of rs){const tr=el('tr',undefined,r.k==='buy'?'buy':'');tr.append(el('td',tm(r.at)),el('td',(r.k==='buy'&&r.id?'Purchased ':'')+r.text+(r.price?', '+money(r.price,r.cur):'')+(r.test?' (test)':'')),el('td',r.d===undefined?'':(r.d>0?'+':'−')+n(Math.abs(r.d)),'num '+(r.d>0?'plus':'minus')),el('td',r.bal===undefined?'':n(r.bal),'num'));$('rows').append(tr)}
 if(!rs.length){const td=el('td','No coin events for this player. Try "Everything".');td.colSpan=4;const tr=el('tr');tr.append(td);$('rows').append(tr)}}
$('q').oninput=list;for(const l of D.levels){const tr=el('tr');tr.append(el('td','Level '+l.n),el('td',n(l.lose),'num'),el('td',n(l.win),'num'),el('td',n(l.who),'num'));$('levels').append(tr)}if(!D.levels.length){const td=el('td','No events yet.');td.colSpan=4;const tr=el('tr');tr.append(td);$('levels').append(tr)}
cur=D.players.find(p=>p.rows.some(r=>r.price))||D.players.find(p=>p.rows.some(r=>r.k==='buy'))||D.players[0]||null;draw();
}

function login() {
  const $ = i => document.getElementById(i), say = t => { $('msg').textContent = t; }; let token = '';
  const open = async () => {
    say('Loading events…'); $('go').disabled = $('again').disabled = true;
    try {
      const ev = await load(token, 30);
      if (!ev) say('No data found. Either the first table is not there yet, or this account has no permission.');
      else { show(build(ev, 30, false)); say(''); $('login').hidden = true; $('report').hidden = $('bar').hidden = false; }
    } catch (e) { // never leave old data on screen after an error
      $('report').hidden = $('bar').hidden = true; $('login').hidden = false;
      say(e.status === 403 ? 'This account has no permission to see the report.' : e.status === 401 ? 'Your session has expired. Please sign in again.' : 'Something went wrong: ' + e.message);
    }
    $('go').disabled = $('again').disabled = false;
  };
  $('go').onclick = () => {
    if (!CLIENT_ID) return say('Sign-in is not set up yet.');
    if (!window.google || !google.accounts) return say('Google sign-in could not load. Turn off your ad blocker and refresh the page.');
    google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, prompt: 'select_account', error_callback: () => say('Sign-in was not completed.'),
      callback: r => { if (!r.access_token || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return say('BigQuery read access was not granted. Sign in again and tick the box.'); token = r.access_token; open(); } }).requestAccessToken();
  };
  $('again').onclick = open; $('out').onclick = () => { token = ''; location.reload(); };
}
if (typeof module !== 'undefined') module.exports = { load, build };
else if (window.REPORT_DATA) { document.getElementById('login').hidden = true; document.getElementById('report').hidden = false; show(window.REPORT_DATA); }
else login();
