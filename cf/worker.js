// aptgame.kr — Cloudflare Worker (Render server.js 대체)
// 1단계: 정적 게임 파일 + 통계·방문자 + 광고 설정 + 랭킹 + 조합장 프록시 + 주소 정리
// (카카오 로그인·스레드 자동 게시·상황판은 2단계에서 옮김. 그 전까지 해당 주소는 '점검 중' 응답)
import tossAds from '../toss-ads.json';

const J = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h } });
const dayKey = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
function weekKey(d = new Date()) { const t = new Date(d.getTime() + 9 * 3600e3); const day = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - day); return t.toISOString().slice(0, 10); }
const REDIR = { '/johapjang': '/johapjang/', '/foreon': '/foreon/', '/sashin': '/sashin/', '/toss': '/toss/', '/seoul': '/seoul/', '/hq': '/hq/', '/toss/johapjang': '/toss/johapjang/', '/toss/foreon': '/toss/foreon/' };
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|axios|node-fetch/i;
const CHAR_OK = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const clean = s => String(s || '').replace(/[<>&"'\\]/g, '').trim().slice(0, 12);

async function bump(env, g, k, n = 1) {
  await env.DB.prepare('INSERT INTO stat (day,g,k,n) VALUES (?1,?2,?3,?4) ON CONFLICT(day,g,k) DO UPDATE SET n=n+?4').bind(dayKey(), g, k, n).run();
}
async function addStat(env, g, ev, k) {
  if (!/^[a-z]{2,20}$/.test(g) || !/^[a-z_]{2,30}$/.test(ev)) return false;
  await bump(env, g, k && /^[a-z0-9_]{1,30}$/.test(k) ? ev + ':' + k : ev); return true;
}
async function countVisit(req, env, path) {
  const ua = req.headers.get('user-agent') || ''; if (!ua || BOT.test(ua)) return;
  const ip = req.headers.get('cf-connecting-ip') || '';
  const salt = (await env.DB.prepare("SELECT v FROM kv WHERE k='salt:'||?1").bind(dayKey()).first('v')) || await (async () => { const s = crypto.randomUUID(); await env.DB.prepare("INSERT OR IGNORE INTO kv (k,v) VALUES ('salt:'||?1, ?2)").bind(dayKey(), s).run(); return s; })();
  const hb = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ip + ua)); const h = [...new Uint8Array(hb)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
  await bump(env, 'visit', 'pv');
  const r = await env.DB.prepare('INSERT OR IGNORE INTO seen (day,h) VALUES (?1,?2)').bind(dayKey(), h).run(); if (r.meta.changes) await bump(env, 'visit', 'uv');
  const sec = (path.split('/')[1] || 'home').replace(/\.html$/, '').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'home'; await bump(env, 'visit', 'p_' + sec.replace(/-/g, '_').toLowerCase());
  const m = (req.headers.get('referer') || '').match(/^https?:\/\/([^/]+)/); if (m && !/aptgame\.kr$/.test(m[1])) await bump(env, 'visit', 'r_' + m[1].replace(/^www\./, '').replace(/[^a-z0-9]/gi, '_').slice(0, 30).toLowerCase());
}
async function statsJson(env, days = 120) {
  const { results } = await env.DB.prepare('SELECT day,g,k,n FROM stat WHERE day >= ?1').bind(new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)).all();
  const out = {}; for (const r of results) ((out[r.day] = out[r.day] || {})[r.g] = out[r.day][r.g] || {})[r.k] = r.n; return out;
}
async function johapjang(rest, req, env) {
  const url = env.JOHAPJANG_ORIGIN + '/' + rest + '?v=' + Math.floor(Date.now() / 30000);
  try {
    const up = await fetch(url, { headers: { 'User-Agent': 'aptgame-proxy' }, cf: { cacheTtl: 30 } });
    if (up.status !== 200) throw 0;
    if (!(rest === '' || rest.endsWith('.html'))) return new Response(up.body, { headers: { 'Content-Type': up.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' } });
    let b = await up.text();
    b = b.replace(/<meta (property="og:[^"]+"|name="twitter:[^"]+") content="[^"]*">\s*/g, '').replace('</title>', '</title><meta property="og:type" content="website"><meta property="og:site_name" content="aptgame.kr"><meta property="og:title" content="재건축 조합장 키우기 | 부동산공화국"><meta property="og:image" content="https://aptgame.kr/assets/og_johapjang.jpg">');
    return new Response(b, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
  } catch (e) { return null; }
}
function cors(req, res) {
  const o = req.headers.get('origin') || '';
  if (!/^https:\/\/[a-z0-9-]+\.(private-)?(web|apps)\.tossmini\.com$/.test(o)) return res;
  const r = new Response(res.body, res); r.headers.set('Access-Control-Allow-Origin', o); r.headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); r.headers.set('Access-Control-Allow-Headers', 'Content-Type'); return r;
}

async function handle(req, env, ctx) {
  const url = new URL(req.url); let p = decodeURIComponent(url.pathname);
  if (url.hostname === 'www.aptgame.kr') return Response.redirect('https://aptgame.kr' + url.pathname + url.search, 301);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  const body = async () => { try { return await req.json(); } catch (e) { return {}; } };
  if (REDIR[p]) return Response.redirect(url.origin + REDIR[p], 301);
  if (p === '/bluemarble' || p === '/bluemarble/') return Response.redirect(url.origin + '/', 302);

  if (p === '/api/toss-ads') { const a = tossAds[url.searchParams.get('app') || ''] || {}; const ok = v => /^ait\.[\w.]+$/.test(v || '') ? v : ''; return J({ interstitial: ok(a.interstitial), rewarded: ok(a.rewarded) }); }
  if (p === '/api/config') { const c = (env.ADSENSE_CLIENT || '').trim(); return J({ ads: { client: /^ca-pub-\d{10,20}$/.test(c) ? c : '', test: env.ADSENSE_TEST === 'on', h5: env.ADSENSE_H5 === 'on', bannerSlot: String(env.ADSENSE_BANNER_SLOT || '').replace(/\D/g, '') } }); }
  if (p === '/api/stat' && req.method === 'POST') { const b = await body(); return J({ ok: await addStat(env, String(b.g || ''), String(b.ev || ''), String(b.k || '')) }); }
  if (p === '/api/stats') return J(await statsJson(env));
  if (p === '/ads.txt') { const pub = (env.ADSENSE_CLIENT || '').replace(/^ca-/, '').trim(); return new Response(pub ? `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n` : 'not configured', { status: pub ? 200 : 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
  if (p === '/api/ping') return J({ ok: true, online: 0, rooms: 0, host: 'cloudflare' });
  if (p === '/api/ranking') { const w = weekKey(); const { results } = await env.DB.prepare('SELECT nick,total,games,best,wins,ch FROM rank WHERE week=?1 ORDER BY total DESC LIMIT 30').bind(w).all(); return J({ week: w, list: results }); }
  if (p === '/api/result' && req.method === 'POST') {
    const b = await body(), ip = req.headers.get('cf-connecting-ip') || '', k = 'rl:' + ip, last = Number(await env.DB.prepare('SELECT v FROM kv WHERE k=?1').bind(k).first('v')) || 0;
    if (Date.now() - last < 10000) return J({ ok: false });
    await env.DB.prepare('INSERT INTO kv (k,v) VALUES (?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2').bind(k, String(Date.now())).run();
    const w = weekKey();
    for (const x of (Array.isArray(b.list) ? b.list : []).slice(0, 4)) { const nick = clean(x.nick); if (!nick) continue; const nw = Math.max(0, Math.min(3000, Number(x.nw) || 0)), ch = CHAR_OK.includes(x.ch) || x.ch === 'gony' ? x.ch : '';
      await env.DB.prepare('INSERT INTO rank (week,nick,total,games,best,wins,ch) VALUES (?1,?2,?3,1,?3,?4,?5) ON CONFLICT(week,nick) DO UPDATE SET total=round((total+?3)*10)/10, games=games+1, best=max(best,?3), wins=wins+?4, ch=?5').bind(w, nick, nw, x.win ? 1 : 0, ch).run(); }
    return J({ ok: true });
  }
  // 2단계로 옮길 기능 (카카오 로그인·스레드·상황판·실시간 대전)
  if (p.startsWith('/auth/') || p.startsWith('/api/me') || ['/api/score', '/api/board', '/api/dex', '/events', '/api/send', '/api/threads-stats'].includes(p) || p.startsWith('/threads/') || p.startsWith('/api/hq')) return J({ error: 'moving', msg: '서버 이전 중이에요. 잠시 후 다시 시도해 주세요.' }, 503);

  if (p.startsWith('/johapjang/') && !p.includes('..')) { const r = await johapjang(p.slice(11).replace(/^index\.html$/, ''), req, env); if (r) return r; }
  // 정적 파일
  if (req.method === 'GET' && (p.endsWith('/') || p.endsWith('.html')) && !p.startsWith('/hq') && !p.startsWith('/toss')) ctx.waitUntil(countVisit(req, env, p).catch(() => {}));
  const res = await env.ASSETS.fetch(req);
  if (res.status !== 200) return res;
  const r = new Response(res.body, res), ct = r.headers.get('content-type') || '';
  r.headers.set('Cache-Control', ct.includes('text/html') || p.startsWith('/sashin/') || p.startsWith('/foreon/') && /\.(js|html)$/.test(p) ? 'no-cache' : 'public, max-age=3600');
  return r;
}

export default {
  async fetch(req, env, ctx) { try { return cors(req, await handle(req, env, ctx)); } catch (e) { return J({ error: 'server', msg: String(e && e.message || e) }, 500); } },
  async scheduled(ev, env, ctx) { ctx.waitUntil(env.DB.prepare("DELETE FROM seen WHERE day < ?1").bind(new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10)).run()); },
};
