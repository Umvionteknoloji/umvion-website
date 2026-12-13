/**
 * Umvion – site istatistikleri ve gizli yönetim paneli (Cloudflare Worker + D1)
 *
 * Bağlantılar (Cloudflare → Worker → Settings):
 *   DB              D1 veritabanı bağlantısı (umvion-istatistik)
 *   PANEL_PASSWORD  panel şifresi (Secret)
 *
 * Uç noktalar:
 *   POST /t        sitenin gönderdiği sayfa görüntüleme / olay sinyali
 *   GET  /panel    şifreli yönetim paneli (?d=1 | 7 | 30 | 90)
 *
 * Gizlilik: çerez kullanılmaz, IP adresi saklanmaz. Tekil ziyaretçi sayımı için IP + tarayıcı
 * bilgisinden, her gün değişen tek yönlü bir özet (hash) üretilir; ertesi gün aynı kişi
 * tanınamaz. Kayıtlar 13 ay sonra silinir.
 */

// ---- Ayarlar -------------------------------------------------------------
const SITE_HOSTS = ['www.umvion.com', 'umvion.com'];
const ALLOWED_ORIGINS = ['https://www.umvion.com', 'https://umvion.com'];
const KEEP_DAYS = 400;
const SESSION_DAYS = 7;
const TZ_OFFSET_MIN = 180; // Türkiye saati (UTC+3)
const EVENTS = {
  'umi-popup-acildi': 'UMİ tanıtım penceresi gösterildi',
  'umi-popup-tikla': 'UMİ tanıtım penceresinden tıklama',
  'umi-demo-gonder': 'UMİ demo talebi gönderildi',
  'iletisim-gonder': 'İletişim formu gönderildi',
  'peplink-kart': 'Peplink kartla ödemeye geçildi',
  'peplink-havale': 'Peplink havale bildirimi gönderildi',
};
// --------------------------------------------------------------------------

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|monitor/i;
const enc = new TextEncoder();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');

function localDay(ms) {
  return new Date(ms + TZ_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}
async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS hits (
      ts INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL,
      ref TEXT, country TEXT, device TEXT, browser TEXT, visitor TEXT)`),
    db.prepare('CREATE INDEX IF NOT EXISTS hits_day ON hits(day)'),
    db.prepare('CREATE INDEX IF NOT EXISTS hits_ts ON hits(ts)'),
  ]);
  // şehir sütunu sonradan eklendi; varsa hata verir, yok sayılır
  try { await db.prepare('ALTER TABLE hits ADD COLUMN city TEXT').run(); } catch (e) {}
  schemaReady = true;
}

function deviceOf(ua, width) {
  if (/ipad|tablet/i.test(ua) || (width >= 700 && width < 1100 && /android/i.test(ua))) return 'Tablet';
  if (/mobi|iphone|android/i.test(ua) || (width && width < 700)) return 'Mobil';
  return 'Masaüstü';
}
function browserOf(ua) {
  if (/edg\//i.test(ua)) return 'Edge';
  if (/opr\//i.test(ua)) return 'Opera';
  if (/samsungbrowser/i.test(ua)) return 'Samsung';
  if (/chrome|crios/i.test(ua)) return 'Chrome';
  if (/firefox|fxios/i.test(ua)) return 'Firefox';
  if (/safari/i.test(ua)) return 'Safari';
  return 'Diğer';
}
function cleanPath(p) {
  let s = String(p || '/').split('?')[0].split('#')[0].slice(0, 120);
  s = s.replace(/\.html$/, '').replace(/\/index$/, '/');
  return s || '/';
}
function refHost(r) {
  try {
    const h = new URL(r).hostname.replace(/^www\./, '');
    return SITE_HOSTS.some((s) => s.replace(/^www\./, '') === h) ? '' : h.slice(0, 80);
  } catch { return ''; }
}

// ---- Sinyal kaydı --------------------------------------------------------
async function track(request, env) {
  const origin = request.headers.get('Origin') || '';
  const ua = request.headers.get('User-Agent') || '';
  const ok = new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] } });
  if (!ALLOWED_ORIGINS.includes(origin) || BOT.test(ua) || !ua) return ok;
  let d;
  try { d = JSON.parse(await request.text()); } catch { return ok; }
  const kind = d.e && EVENTS[d.e] ? d.e : 'pv';
  const now = Date.now();
  const day = localDay(now);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const salt = await sha256hex('umvion-salt|' + (env.PANEL_PASSWORD || '') + '|' + day);
  const visitor = (await sha256hex(salt + '|' + ip + '|' + ua)).slice(0, 16);
  await ensureSchema(env.DB);
  await env.DB.prepare('INSERT INTO hits (ts, day, kind, path, ref, country, city, device, browser, visitor) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(now, day, kind, cleanPath(d.p), kind === 'pv' ? refHost(d.r) : '', (request.cf && request.cf.country) || '', ((request.cf && request.cf.city) || '').slice(0, 60), deviceOf(ua, +d.w || 0), browserOf(ua), visitor)
    .run();
  return ok;
}

// ---- Oturum --------------------------------------------------------------
async function sessionValid(request, env) {
  const m = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)us=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!exp || !sig || Date.now() > +exp) return false;
  return safeEqual(sig, await hmacHex(env.PANEL_PASSWORD, 'session|' + exp));
}
async function sessionCookie(env) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const sig = await hmacHex(env.PANEL_PASSWORD, 'session|' + exp);
  return `us=${encodeURIComponent(exp + '.' + sig)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
}

// ---- Sayfa iskeleti ------------------------------------------------------
const CSS = `
:root{--ink:#0e1a3a;--soft:#4a5672;--muted:#7a849b;--blue:#1f5ae0;--line:#dde3ee;--mist:#f3f6fb;--grid:#e8ecf4}
*{box-sizing:border-box}body{margin:0;font-family:"Onest","Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--mist);font-size:15px;line-height:1.5}
a{color:var(--blue)}.wrap{max-width:1180px;margin:0 auto;padding:0 24px}
header{background:#fff;border-bottom:1px solid var(--line)}header .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;height:64px}
header b{font-size:17px}header small{color:var(--soft);margin-left:8px}
.ranges{display:flex;gap:6px;flex-wrap:wrap}.ranges a{padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);text-decoration:none;font-size:14px}
.ranges a[aria-current]{border-color:var(--blue);color:var(--blue);background:#eef3fe;font-weight:600}
main{padding:12px 0 48px}.row{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:16px}
h1{font-size:22px;margin:0}.live{display:inline-flex;align-items:center;gap:8px;color:var(--soft);font-size:14px}
.live i{width:9px;height:9px;border-radius:50%;background:#12a672;box-shadow:0 0 0 4px rgba(18,166,114,.15)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.kpi,.card{background:#fff;border:1px solid var(--line);border-radius:14px}
.kpi{padding:16px 18px}.kpi span{display:block;color:var(--soft);font-size:14px}.kpi b{display:block;font-size:28px;letter-spacing:-.02em;margin-top:2px}
.kpi small{color:var(--muted);font-size:13px}
.card{padding:18px 20px;margin-top:12px}.card h2{font-size:16px;margin:0 0 2px}.card p.sub{margin:0 0 12px;color:var(--soft);font-size:13px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}
.chart{position:relative}.chart svg{display:block;width:100%;height:auto;overflow:visible}
.chart .bar{fill:var(--blue)}.chart .hit{fill:transparent;cursor:default;outline:none}
.chart g.col:hover .bar,.chart g.col:focus .bar{fill:#1746b3}.chart g.col:focus .hit{stroke:var(--blue);stroke-width:1}
.axis{fill:var(--muted);font-size:11px}.gridl{stroke:var(--grid);stroke-width:1}
.tip{position:absolute;pointer-events:none;background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13px;box-shadow:0 10px 24px -12px rgba(14,26,58,.35);white-space:nowrap;display:none}
.tip b{font-size:16px;display:block}.tip span{color:var(--soft)}
table.list{width:100%;border-collapse:collapse;font-size:14px}table.list td{padding:7px 0;border-top:1px solid var(--line);vertical-align:middle}
table.list tr:first-child td{border-top:0}table.list td.n{text-align:right;font-variant-numeric:tabular-nums;width:60px;font-weight:600}
.lbl{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.track{height:6px;border-radius:3px;background:var(--mist);margin-top:4px}.track i{display:block;height:100%;border-radius:3px;background:#9fb8f2}
.empty{color:var(--muted);font-size:14px;padding:8px 0}
details{margin-top:10px}summary{cursor:pointer;color:var(--soft);font-size:13px}details table{margin-top:8px}
.login{min-height:100vh;display:grid;place-items:center;padding:24px}.login form{background:#fff;border:1px solid var(--line);border-radius:18px;padding:32px;width:min(380px,100%);display:grid;gap:14px}
.login h1{font-size:20px}.login p{margin:0;color:var(--soft);font-size:14px}.login input{font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:10px}
.login input:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px #e3ebfd}.login button{font:inherit;font-weight:600;padding:12px;border:0;border-radius:999px;background:var(--blue);color:#fff;cursor:pointer}
.err{color:#9b2c22;background:#fdecea;border-radius:8px;padding:8px 10px;font-size:14px}
.note{color:var(--muted);font-size:12px;margin-top:20px}
.upd{display:flex;align-items:center;justify-content:flex-end;gap:12px;padding-top:12px;font-size:13px;color:var(--soft)}
.upd button{display:inline-flex;align-items:center;gap:8px;font:inherit;font-size:13px;color:var(--soft);background:#fff;border:1px solid var(--line);border-radius:999px;padding:4px 12px;cursor:pointer}
.upd button i{width:8px;height:8px;border-radius:50%;background:#12a672;animation:pulse 2s ease-out infinite}
.upd button[aria-pressed=false] i{background:#b8c2d9;animation:none}
.upd small.stale{color:#9b2c22}.upd small.stale::after{content:' · bağlantı sorunu, tekrar denenecek'}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(18,166,114,.45)}70%,100%{box-shadow:0 0 0 8px rgba(18,166,114,0)}}
@media(prefers-reduced-motion:reduce){.upd button i{animation:none}}
@media(max-width:900px){.kpis{grid-template-columns:1fr 1fr}.grid2,.grid3{grid-template-columns:1fr}}
`;
function page(title, body) {
  return new Response(`<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } });
}
function loginPage(error) {
  return page('Giriş · Umvion İstatistik', `<div class="login"><form method="POST" action="/panel/giris">
<h1>Umvion İstatistik</h1><p>Yönetim paneline girmek için şifrenizi yazın.</p>
${error ? `<div class="err">${esc(error)}</div>` : ''}
<input type="password" name="sifre" autocomplete="current-password" placeholder="Şifre" required autofocus>
<button type="submit">Giriş yap</button></form></div>`);
}

// ---- Panel ---------------------------------------------------------------
function listCard(title, sub, rows, labelFn = (x) => x) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  const body = rows.length
    ? `<table class="list">${rows.map((r) => `<tr><td><span class="lbl" title="${esc(labelFn(r.k))}">${esc(labelFn(r.k))}</span><div class="track"><i style="width:${Math.max(2, (r.n / max) * 100).toFixed(1)}%"></i></div></td><td class="n">${fmt(r.n)}</td></tr>`).join('')}</table>`
    : '<div class="empty">Henüz veri yok.</div>';
  return `<section class="card"><h2>${esc(title)}</h2><p class="sub">${esc(sub)}</p>${body}</section>`;
}
function dailyChart(series) {
  const W = 1100, H = 240, L = 40, B = 26, T = 10;
  const n = series.length, max = Math.max(4, ...series.map((s) => s.v));
  const step = Math.pow(10, Math.floor(Math.log10(max))) * (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 2 : 1);
  const top = Math.ceil(max / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const cw = (W - L) / n, bw = Math.max(3, Math.min(28, cw - 2));
  let grid = '';
  for (let v = 0; v <= top; v += step) grid += `<line class="gridl" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const every = Math.ceil(n / 10);
  const cols = series.map((s, i) => {
    const x = L + i * cw + (cw - bw) / 2, h = y(0) - y(s.v);
    const r = Math.min(4, bw / 2, h);
    const path = s.v > 0
      ? `M${x} ${y(0)}V${y(s.v) + r}q0 -${r} ${r} -${r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z`
      : '';
    const lab = i % every === 0 ? `<text class="axis" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${s.d.slice(8, 10)}.${s.d.slice(5, 7)}</text>` : '';
    return `<g class="col" tabindex="0" data-d="${s.d}" data-v="${s.v}" data-p="${s.p}"><rect class="hit" x="${L + i * cw}" y="${T}" width="${cw}" height="${H - T - B}"/>${path ? `<path class="bar" d="${path}"/>` : ''}</g>${lab}`;
  }).join('');
  const table = `<details><summary>Tablo olarak göster</summary><table class="list">${series.map((s) => `<tr><td>${s.d.split('-').reverse().join('.')}</td><td class="n">${fmt(s.v)}</td><td class="n">${fmt(s.p)}</td></tr>`).join('')}</table></details>`;
  return `<div class="chart" id="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Günlük ziyaretçi sayısı">${grid}${cols}</svg><div class="tip" id="tip"></div></div>${table}
`;
}

const PAGE_NAMES = { '/': 'Ana sayfa', '/umi': 'Dijital Helpdesk (UMİ)', '/hizmetler': 'Hizmetlerimiz', '/hakkimizda': 'Hakkımızda', '/referanslar': 'Referanslar',
  '/iletisim': 'İletişim', '/peplink-lisans': 'Peplink lisans', '/tima': 'Tima', '/visita': 'Visita', '/offerta': 'Offerta', '/spesa': 'Spesa',
  '/gizlilik-politikasi': 'Gizlilik politikası', '/teslimat-ve-iade': 'Teslimat ve iade', '/mesafeli-hizmet-sozlesmesi': 'Mesafeli hizmet sözleşmesi' };
const COUNTRY = { TR: 'Türkiye', DE: 'Almanya', US: 'ABD', GB: 'Birleşik Krallık', NL: 'Hollanda', FR: 'Fransa', AZ: 'Azerbaycan', CY: 'Kıbrıs', CA: 'Kanada', '': 'Bilinmiyor' };
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['tr'], { type: 'region' }); } catch (e) {}
function countryName(k) {
  if (COUNTRY[k]) return COUNTRY[k];
  try { return (regionNames && regionNames.of(k)) || k; } catch (e) { return k; }
}
const CITY_TR = { Istanbul: 'İstanbul', Izmir: 'İzmir', Eskisehir: 'Eskişehir', Sanliurfa: 'Şanlıurfa', Mugla: 'Muğla', Canakkale: 'Çanakkale', Corum: 'Çorum', Usak: 'Uşak', Diyarbakir: 'Diyarbakır', Kirklareli: 'Kırklareli', Tekirdag: 'Tekirdağ', Kutahya: 'Kütahya', Aydin: 'Aydın', Balikesir: 'Balıkesir' };
function cityLabel(k) {
  const [city, cc] = String(k).split('|');
  return (CITY_TR[city] || city || 'Bilinmiyor') + (cc ? ' · ' + countryName(cc) : '');
}


const PANEL_JS = `<script>(function(){
// Grafik ipucu (olay devri sayesinde yenilemeden sonra da çalışır)
function tipFor(g){var c=g.closest('.chart'),t=c&&c.querySelector('.tip');if(!t)return;var r=g.getBoundingClientRect(),cr=c.getBoundingClientRect(),d=g.getAttribute('data-d').split('-').reverse().join('.');
t.textContent='';var b=document.createElement('b');b.textContent=Number(g.getAttribute('data-v')).toLocaleString('tr-TR')+' ziyaretçi';
var s=document.createElement('span');s.textContent=d+' · '+Number(g.getAttribute('data-p')).toLocaleString('tr-TR')+' sayfa görüntüleme';
t.appendChild(b);t.appendChild(s);t.style.display='block';var x=r.left-cr.left+r.width/2-t.offsetWidth/2;x=Math.max(0,Math.min(x,cr.width-t.offsetWidth));t.style.left=x+'px';t.style.top='0px';}
function hide(e){var c=e.target.closest&&e.target.closest('.chart');if(c){var t=c.querySelector('.tip');if(t)t.style.display='none';}}
document.addEventListener('pointerover',function(e){var g=e.target.closest&&e.target.closest('g.col');if(g)tipFor(g);});
document.addEventListener('focusin',function(e){var g=e.target.closest&&e.target.closest('g.col');if(g)tipFor(g);});
document.addEventListener('pointerout',function(e){if(e.target.closest&&e.target.closest('g.col')&&!(e.relatedTarget&&e.relatedTarget.closest&&e.relatedTarget.closest('g.col')))hide(e);});
document.addEventListener('focusout',hide);
// Otomatik yenileme
var on=true,busy=false,btn=document.getElementById('autoref'),upd=document.getElementById('lastupd');
btn.addEventListener('click',function(){on=!on;btn.setAttribute('aria-pressed',on);btn.querySelector('span').textContent=on?'Canlı · 30 sn’de bir yenileniyor':'Otomatik yenileme durduruldu';if(on)refresh();});
function refresh(){if(!on||busy||document.visibilityState!=='visible')return;busy=true;
fetch(location.href,{credentials:'same-origin',cache:'no-store'}).then(function(r){return r.text();}).then(function(h){
var doc=new DOMParser().parseFromString(h,'text/html'),m=doc.querySelector('main');if(!m){location.reload();return;}
var open=document.querySelector('main details[open]')!==null;document.querySelector('main').innerHTML=m.innerHTML;
if(open){var d=document.querySelector('main details');if(d)d.open=true;}
var u=doc.getElementById('lastupd');if(u)upd.textContent=u.textContent;upd.classList.remove('stale');
}).catch(function(){upd.classList.add('stale');}).then(function(){busy=false;});}
setInterval(refresh,30000);document.addEventListener('visibilitychange',refresh);
})();</script>`;

async function panel(request, env) {
  const url = new URL(request.url);
  const days = [1, 7, 30, 90].includes(+url.searchParams.get('d')) ? +url.searchParams.get('d') : 7;
  const now = Date.now();
  const days_list = [...Array(days)].map((_, i) => localDay(now - (days - 1 - i) * 864e5));
  const from = days_list[0];
  const prevFrom = localDay(now - (2 * days - 1) * 864e5), prevTo = localDay(now - days * 864e5);
  await ensureSchema(env.DB);
  const db = env.DB;
  const q = (sql, ...b) => db.prepare(sql).bind(...b);
  const [tot, prev, daily, pages, refs, countries, cities, devices, browsers, events, live] = await db.batch([
    q(`SELECT COUNT(*) pv, COUNT(DISTINCT day||visitor) v FROM hits WHERE kind='pv' AND day>=?`, from),
    q(`SELECT COUNT(*) pv, COUNT(DISTINCT day||visitor) v FROM hits WHERE kind='pv' AND day>=? AND day<=?`, prevFrom, prevTo),
    q(`SELECT day d, COUNT(DISTINCT visitor) v, COUNT(*) p FROM hits WHERE kind='pv' AND day>=? GROUP BY day`, from),
    q(`SELECT path k, COUNT(*) n FROM hits WHERE kind='pv' AND day>=? GROUP BY path ORDER BY n DESC LIMIT 10`, from),
    q(`SELECT ref k, COUNT(DISTINCT day||visitor) n FROM hits WHERE kind='pv' AND day>=? GROUP BY ref ORDER BY n DESC LIMIT 10`, from),
    q(`SELECT country k, COUNT(DISTINCT day||visitor) n FROM hits WHERE kind='pv' AND day>=? GROUP BY country ORDER BY n DESC LIMIT 8`, from),
    q(`SELECT COALESCE(city,'')||'|'||country k, COUNT(DISTINCT day||visitor) n FROM hits WHERE kind='pv' AND day>=? AND city IS NOT NULL AND city!='' GROUP BY k ORDER BY n DESC LIMIT 12`, from),
    q(`SELECT device k, COUNT(DISTINCT day||visitor) n FROM hits WHERE kind='pv' AND day>=? GROUP BY device ORDER BY n DESC`, from),
    q(`SELECT browser k, COUNT(DISTINCT day||visitor) n FROM hits WHERE kind='pv' AND day>=? GROUP BY browser ORDER BY n DESC`, from),
    q(`SELECT kind k, COUNT(*) n FROM hits WHERE kind!='pv' AND day>=? GROUP BY kind ORDER BY n DESC`, from),
    q(`SELECT COUNT(DISTINCT visitor) n FROM hits WHERE ts>?`, now - 5 * 60000),
  ]);
  // eski kayıtları temizle (arka planda)
  db.prepare('DELETE FROM hits WHERE ts<?').bind(now - KEEP_DAYS * 864e5).run().catch(() => {});

  const t = tot.results[0] || { pv: 0, v: 0 }, p = prev.results[0] || { pv: 0, v: 0 };
  const byDay = Object.fromEntries(daily.results.map((r) => [r.d, r]));
  const series = days_list.map((d) => ({ d, v: byDay[d] ? byDay[d].v : 0, p: byDay[d] ? byDay[d].p : 0 }));
  const change = (a, b) => (b ? `${a >= b ? '▲' : '▼'} %${Math.abs(Math.round(((a - b) / b) * 100))} önceki döneme göre` : 'önceki dönem verisi yok');
  const umiViews = (pages.results.find((r) => r.k === '/umi') || {}).n || 0;
  const evMap = Object.fromEntries(events.results.map((r) => [r.k, r.n]));
  const label = { 1: 'Bugün', 7: 'Son 7 gün', 30: 'Son 30 gün', 90: 'Son 90 gün' }[days];

  const body = `<header><div class="wrap"><span><b>Umvion İstatistik</b><small>www.umvion.com</small></span>
<nav class="ranges" aria-label="Dönem">${[1, 7, 30, 90].map((d) => `<a href="/panel?d=${d}"${d === days ? ' aria-current="page"' : ''}>${{ 1: 'Bugün', 7: '7 gün', 30: '30 gün', 90: '90 gün' }[d]}</a>`).join('')}
<a href="/panel/cikis">Çıkış</a></nav></div></header>
<div class="wrap upd"><button type="button" id="autoref" aria-pressed="true"><i></i><span>Canlı · 30 sn’de bir yenileniyor</span></button><small id="lastupd">Son güncelleme: ${new Date(now + TZ_OFFSET_MIN * 60000).toISOString().slice(11, 19)}</small></div>
<main><div class="wrap">
<div class="row"><h1>${label}</h1><span class="live"><i></i>Şu an sitede: <b>${fmt(live.results[0].n)}</b></span></div>
<div class="kpis">
<div class="kpi"><span>Ziyaretçi</span><b>${fmt(t.v)}</b><small>${change(t.v, p.v)}</small></div>
<div class="kpi"><span>Sayfa görüntüleme</span><b>${fmt(t.pv)}</b><small>${change(t.pv, p.pv)}</small></div>
<div class="kpi"><span>Ziyaretçi başına sayfa</span><b>${t.v ? (t.pv / t.v).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) : '0'}</b><small>ortalama</small></div>
<div class="kpi"><span>UMİ sayfası görüntüleme</span><b>${fmt(umiViews)}</b><small>${fmt(evMap['umi-demo-gonder'] || 0)} demo talebi</small></div>
</div>
${days > 1 ? `<section class="card"><h2>Günlük ziyaretçi</h2><p class="sub">Her gün siteye gelen tekil ziyaretçi sayısı</p>${dailyChart(series)}</section>` : ''}
<div class="grid2">
${listCard('En çok görüntülenen sayfalar', 'Sayfa görüntüleme', pages.results, (k) => PAGE_NAMES[k] || k)}
${listCard('Ziyaretçilerin geldiği yerler', 'Ziyaretçi · “Doğrudan”: adresi yazarak veya yer imiyle gelenler', refs.results, (k) => k || 'Doğrudan')}
</div>
${listCard('Olaylar', 'Formlar, demo talepleri ve tanıtım penceresi', Object.keys(EVENTS).map((k) => ({ k, n: evMap[k] || 0 })).filter((r) => r.n > 0), (k) => EVENTS[k] || k)}
<div class="grid2">
${listCard('Ülkeler', 'Ziyaretçi', countries.results, countryName)}
${listCard('Şehirler', 'Ziyaretçi · IP adresine göre yaklaşık konum', cities.results, cityLabel)}
</div>
<div class="grid2">
${listCard('Cihazlar', 'Ziyaretçi', devices.results)}
${listCard('Tarayıcılar', 'Ziyaretçi', browsers.results)}
</div>
<p class="note">Ziyaretçi sayısı çerezsiz ölçülür; aynı kişinin farklı günlerdeki ziyaretleri ayrı sayılır. Arama motoru botları sayılmaz. Saatler Türkiye saatine göredir.</p>
</div></main>`;
  return page(`${label} · Umvion İstatistik`, body + PANEL_JS);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/t') {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
        if (request.method === 'POST') return await track(request, env);
      }
      if (url.pathname === '/panel' || url.pathname.startsWith('/panel/')) {
        if (!env.PANEL_PASSWORD || !env.DB) return page('Ayar eksik', '<div class="login"><form><h1>Ayar eksik</h1><p>PANEL_PASSWORD veya DB bağlantısı tanımlı değil.</p></form></div>');
        if (url.pathname === '/panel/giris' && request.method === 'POST') {
          const f = await request.formData();
          const pw = String(f.get('sifre') || '');
          if (!safeEqual(await sha256hex(pw), await sha256hex(env.PANEL_PASSWORD))) {
            await new Promise((r) => setTimeout(r, 1200));
            return loginPage('Şifre hatalı.');
          }
          return new Response(null, { status: 303, headers: { Location: '/panel', 'Set-Cookie': await sessionCookie(env) } });
        }
        if (url.pathname === '/panel/cikis') {
          return new Response(null, { status: 303, headers: { Location: '/panel', 'Set-Cookie': 'us=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' } });
        }
        if (!(await sessionValid(request, env))) return loginPage('');
        return await panel(request, env);
      }
      return new Response('Bulunamadı', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
    } catch (e) {
      console.log('Hata', String(e && e.stack || e));
      return new Response('Beklenmeyen bir hata oluştu.', { status: 500 });
    }
  },
};
