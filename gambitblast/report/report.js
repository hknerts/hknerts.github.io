/* Oyuncu raporu. Bu dosyada ve sitede oyuncu verisi YOKTUR: sayfa, giriş yapan Google hesabının kendi BigQuery izniyle okur.
 * İzni olmayan hesap hiçbir şey göremez (Google Cloud > IAM). Giriş anahtarı yalnızca sayfa açıkken bellekte durur.
 * tools/rapor.js aynı kodu Mac'te kullanır. */
const CLIENT_ID = '650362862540-bv9su5l3mhg0ii4ee60n0l6o2fvrho5j.apps.googleusercontent.com'; // Google Cloud > Clients > Web application (gizli değildir)
const PROJECT = 'gambit-blast-480f5', SCOPE = 'https://www.googleapis.com/auth/bigquery.readonly', LIMIT = 50000;
const API = `https://bigquery.googleapis.com/bigquery/v2/projects/${PROJECT}`;

async function call(t, url, body) {
  const r = await fetch(API + url, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`BigQuery ${r.status}: ${j.error && j.error.message}`), { status: r.status }); return j;
}
// Kayıtlar eskiden yeniye; henüz tablo yoksa null.
async function load(t, days) {
  const ds = ((await call(t, '/datasets')).datasets || []).find(d => /^analytics_\d+$/.test(d.datasetReference.datasetId));
  if (!ds) return null;
  const id = ds.datasetReference.datasetId, tables = ((await call(t, `/datasets/${id}/tables?maxResults=1000`)).tables || []).map(x => x.tableReference.tableId).filter(x => /^events_\d{8}$/.test(x));
  if (!tables.length) return null;
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const query = `SELECT CAST(event_timestamp AS STRING), event_name, user_pseudo_id, platform, device.mobile_model_name, geo.country, app_info.version,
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
  return rows.map(x => x.f.map(c => c.v)).map(([ts, name, user, platform, model, country, ver, p]) => ({ at: Math.floor(ts / 1000), name, user, platform, model, country, ver, p: Object.fromEntries(JSON.parse(p).map(q => [q.k, q.v])) })).reverse();
}

const PRODUCT = { gm_starter: 'Başlangıç paketi', gm_bundle_knight: 'At paketi', gm_bundle_king: 'Şah paketi', gm_helper: 'Yardım paketi', gm_boss_pack: 'Boss paketi', gm_vault: 'Kraliyet kasası', gm_vault_big: 'Büyük kraliyet kasası', gm_royal_pass: 'Royal Pass', gm_noads: 'Reklamları kaldırma', gm_noads_bundle: 'Reklamsız paket', gm_road_1: 'Treasure Road 1', gm_road_2: 'Treasure Road 2', gm_road_3: 'Treasure Road 3' };
const product = id => PRODUCT[id] || (/^gm_coins_(\d+)$/.test(id) ? (+id.slice(9)).toLocaleString('tr-TR') + ' altın paketi' : id || '?');
const ITEM = { undo: 'Undo', promote: 'Promote', shuffle: 'Shuffle', pre_moves: '+3 hamle', pre_gold: 'Golden start', refill: 'Can doldurma' };
const item = k => ITEM[k] || (/^moves(\d+)_(\d+)$/.test(k) ? k.replace(/^moves(\d+)_(\d+)$/, 'Devam: +$1 hamle ($2. kez)') : k || '?');
const SOURCE = { mastery: 'Ustalık ödülü', first_win: 'Kazanma ödülü', replay: 'Tekrar kazanma ödülü', level21: 'Bölüm 21 hediyesi', chapter: 'Bölge ödülü', shop_coins: 'Mağazada video izledi', win_x2: 'Video ile ödülü ikiye katladı', streak: 'Seri ödülü', milestone: 'Bölüm hediyesi', star_chest: 'Yıldız sandığı', daily_reward: 'Günlük ödül', daily_x2: 'Video ile günlük ödülü ikiye katladı', road: 'Treasure Road', chest_x2: 'Video ile sandığı ikiye katladı', crown: 'Taç etkinliği', race: 'Yarış ödülü', gauntlet: 'Gauntlet ödülü', pass: 'Royal Pass ödülü', daily: 'Günlük bulmaca', welcome: 'Geri dönüş hediyesi', quests: 'Görev sandığı', achievement: 'Başarım ödülü' };
const PLACE = { map: 'harita', game: 'bölüm', level: 'bölüm', shop: 'mağaza' };
const REASON = { no_moves: 'hamle bitti', quit: 'çıktı', closed: 'uygulamayı kapattı' };

// Bir oyuncunun kayıtları -> okunur satırlar. k: gold (altın), buy (gerçek para), other. shop_purchase + iap_paid + altın tek satır olur.
function rowsOf(events) {
  const out = []; let buy = null;
  for (const e of events) {
    const p = e.p, near = buy && e.at - buy.at < 10000, lv = +p.level ? `, bölüm ${p.level}` : '';
    const add = (k, text, more) => { const r = { at: e.at, k, text, ...more }; out.push(r); return r; };
    switch (e.name) {
      case 'shop_purchase': case 'shop_purchase_test': buy = add('buy', product(p.detail), { id: p.detail, test: e.name.endsWith('test') ? 1 : 0 }); break;
      case 'iap_paid': if (!near || buy.id !== p.product_id || buy.price) buy = add('buy', product(p.product_id), { id: p.product_id }); buy.price = +p.price; buy.cur = p.price_currency; break;
      case 'earn_virtual_currency':
        if (p.source_type === 'iap' && near && buy.d === undefined) { buy.d = +p.value; buy.bal = +p.balance_after; if (p.test) buy.test = 1; }
        else if (p.source_type === 'iap') add('buy', product(p.source), { d: +p.value, bal: +p.balance_after, test: p.test ? 1 : 0 });
        else add('gold', (SOURCE[p.source] || p.source) + lv, { d: +p.value, bal: +p.balance_after }); break;
      case 'spend_virtual_currency': add('gold', (+p.quantity > 1 ? p.quantity + ' × ' : '') + item(p.item_name) + ' aldı' + lv, { d: -p.value, bal: +p.balance_after }); break;
      case 'app_store_refund': add('buy', 'Para iadesi: ' + product(p.product_id)); break;
      case 'booster_used': add('other', `${item(p.item_name)} kullandı (${p.left} kaldı)${lv}`); break;
      case 'level_start': add('other', `Bölüm ${p.level} başladı (${p.attempt}. deneme)`); break;
      case 'level_end': add('other', p.success === '1' ? `Bölüm ${p.level} kazandı: ${p.stars || '?'} yıldız, ${p.moves_left} hamle kaldı` : `Bölüm ${p.level} kaybetti: ${REASON[p.reason] || p.reason}`); break;
      case 'ads_reward': add('other', 'Ödüllü video izledi'); break;
      case 'ads_show': if (p.ad_type === 'interstitial') add('other', 'Reklam gösterildi'); break;
      case 'shop_open': add('other', 'Mağazayı açtı'); break;
      case 'shop_buy_tap': add('other', `${product(p.detail)} düğmesine bastı`); break;
      case 'app_leave': add('other', `Oyundan çıktı (${PLACE[p.place] || p.place}${lv})`, { bal: +p.coins }); break;
      case 'app_remove': add('other', 'Oyunu sildi'); break;
      case 'first_open': add('other', 'Oyunu ilk kez açtı'); break;
      case 'js_error': add('other', 'Hata: ' + p.message); break;
    }
  }
  return out;
}
function build(events, days, sample) {
  const by = new Map(), levels = {};
  for (const e of events) {
    if (!by.has(e.user)) by.set(e.user, []); by.get(e.user).push(e);
    if (e.name === 'level_end' && e.p.replay !== '1') { const l = levels[e.p.level] = levels[e.p.level] || { n: +e.p.level, win: 0, lose: 0, who: new Set() }; e.p.success === '1' ? l.win++ : (l.lose++, l.who.add(e.user)); }
  }
  const players = [...by].map(([id, ev], i) => { // no: ilk görülme sırası
    const z = ev[ev.length - 1], rows = rowsOf(ev), bal = rows.filter(r => r.bal !== undefined).pop(), lv = Math.max(0, ...ev.filter(e => /^level_/.test(e.name)).map(e => +e.p.level || 0));
    return { id, no: i + 1, model: z.model, platform: z.platform, country: z.country, ver: z.ver, last: z.at, bal: bal ? bal.bal : null, level: lv, rows };
  }).sort((a, b) => b.last - a.last);
  return { made: Date.now(), days, sample, cut: events.length >= LIMIT, first: events.length ? events[0].at : 0, last: events.length ? events[events.length - 1].at : 0, players,
    levels: Object.values(levels).filter(l => l.lose).map(l => ({ n: l.n, win: l.win, lose: l.lose, who: l.who.size })).sort((a, b) => b.lose - a.lose || a.n - b.n).slice(0, 10) };
}

function show(D) {
const $=i=>document.getElementById(i);for(const i of ['notes','sum','list','tabs','rows','levels'])$(i).textContent='';
const el=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e},n=v=>v.toLocaleString('tr-TR'),tm=t=>new Date(t).toLocaleString('tr-TR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}),money=(v,c)=>v.toLocaleString('tr-TR',{style:'currency',currency:c||'EUR'});
let cur=null,tab='gold';const all=D.players.flatMap(p=>p.rows),paid=all.filter(r=>r.k==='buy'&&r.price&&!r.test),rev={};paid.forEach(r=>rev[r.cur]=(rev[r.cur]||0)+r.price);

$('when').textContent='Hazırlandı: '+tm(D.made)+(D.last?' · Kayıtlar: '+tm(D.first)+' ile '+tm(D.last)+' arası':'');
const note=t=>$('notes').append(el('p',t,'note'));if(D.sample)note('Bu bir ÖRNEK. Buradaki oyuncular ve satın almalar uydurma.');if(D.cut)note('Kayıt çok fazla, yalnızca en yeni '+LIMIT+' kayıt gösteriliyor.');
for(const [t,v] of [['Oyuncu',n(D.players.length)],['Satın alma',n(paid.length)],['Ödenen tutar',Object.entries(rev).map(([c,v])=>money(v,c)).join(' + ')||'0'],['Harcanan altın',n(-all.filter(r=>r.d<0).reduce((a,r)=>a+r.d,0))]]){const c=el('div',undefined,'card');c.append(el('b',v),el('span',t,'soft'));$('sum').append(c)}

function list(){const q=$('q').value.trim().toLowerCase();$('list').textContent='';const f=D.players.filter(p=>!q||[p.id,p.model,p.country,'oyuncu '+p.no].join(' ').toLowerCase().includes(q));
 for(const p of f){const b=el('button'),buys=p.rows.filter(r=>r.k==='buy').length;b.append(el('div','Oyuncu '+p.no+(buys?' · '+buys+' satın alma':'')),el('div',[p.model,p.country].filter(Boolean).join(', ')||'?','soft'));b.setAttribute('aria-pressed',p===cur);b.onclick=()=>{cur=p;draw()};$('list').append(b)}if(!f.length)$('list').append(el('p','Oyuncu bulunamadı.','soft'))}
function draw(){list();$('tabs').textContent='';$('rows').textContent='';if(!cur)return;$('pname').textContent='Oyuncu '+cur.no+(cur.bal===null?'':': '+n(cur.bal)+' altını var');$('pinfo').textContent=[cur.model,cur.country,cur.ver&&'sürüm '+cur.ver,cur.level&&'en yüksek bölüm '+cur.level,'son kayıt '+tm(cur.last)].filter(Boolean).join(' · ');$('pid').textContent='Analytics ID: '+cur.id;
 for(const [k,t] of [['gold','Altın ve satın alma'],['all','Hepsi']]){const b=el('button',t);b.setAttribute('aria-pressed',tab===k);b.onclick=()=>{tab=k;draw()};$('tabs').append(b)}
 const rs=cur.rows.filter(r=>tab==='all'||r.k!=='other').reverse();for(const r of rs){const tr=el('tr',undefined,r.k==='buy'?'buy':'');tr.append(el('td',tm(r.at)),el('td',r.text+(r.price?' satın aldı, '+money(r.price,r.cur):r.k==='buy'&&r.id?' satın aldı':'')+(r.test?' (test)':'')),el('td',r.d===undefined?'':(r.d>0?'+':'−')+n(Math.abs(r.d)),'num '+(r.d>0?'plus':'minus')),el('td',r.bal===undefined?'':n(r.bal),'num'));$('rows').append(tr)}
 if(!rs.length){const td=el('td','Bu oyuncunun altın kaydı yok. "Hepsi"ne bas.');td.colSpan=4;const tr=el('tr');tr.append(td);$('rows').append(tr)}}
$('q').oninput=list;for(const l of D.levels){const tr=el('tr');tr.append(el('td','Bölüm '+l.n),el('td',n(l.lose),'num'),el('td',n(l.win),'num'),el('td',n(l.who),'num'));$('levels').append(tr)}if(!D.levels.length){const td=el('td','Henüz kayıt yok.');td.colSpan=4;const tr=el('tr');tr.append(td);$('levels').append(tr)}
cur=D.players.find(p=>p.rows.some(r=>r.price))||D.players.find(p=>p.rows.some(r=>r.k==='buy'))||D.players[0]||null;draw();
}

function login() {
  const $ = i => document.getElementById(i), say = t => { $('msg').textContent = t; }; let token = '';
  const open = async () => {
    say('Kayıtlar okunuyor…'); $('go').disabled = $('again').disabled = true;
    try {
      const ev = await load(token, 30);
      if (!ev) say('Kayıt bulunamadı. Ya ilk tablo henüz oluşmadı ya da bu hesabın izni yok.');
      else { show(build(ev, 30, false)); say(''); $('login').hidden = true; $('report').hidden = $('bar').hidden = false; }
    } catch (e) { // hata olunca eski kayıtlar ekranda kalmaz
      $('report').hidden = $('bar').hidden = true; $('login').hidden = false;
      say(e.status === 403 ? 'Bu hesabın raporu görme izni yok.' : e.status === 401 ? 'Girişin süresi doldu, yeniden gir.' : 'Olmadı: ' + e.message);
    }
    $('go').disabled = $('again').disabled = false;
  };
  $('go').onclick = () => {
    if (!CLIENT_ID) return say('Giriş henüz kurulmadı.');
    if (!window.google || !google.accounts) return say('Google girişi yüklenemedi. Reklam engelleyiciyi kapatıp sayfayı yenile.');
    google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, prompt: 'select_account', error_callback: () => say('Giriş tamamlanmadı.'),
      callback: r => { if (!r.access_token || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return say('BigQuery okuma izni verilmedi. Yeniden girip kutuyu işaretle.'); token = r.access_token; open(); } }).requestAccessToken();
  };
  $('again').onclick = open; $('out').onclick = () => { token = ''; location.reload(); };
}
if (typeof module !== 'undefined') module.exports = { load, build };
else if (window.KAYIT) { document.getElementById('login').hidden = true; document.getElementById('report').hidden = false; show(window.KAYIT); }
else login();
