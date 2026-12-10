// 부동산 공화국 — 온라인 대전 서버 (외부 패키지 없이 Node.js 기본 모듈만 사용)
// - 정적 파일 제공 (public/)
// - 자동 매칭: 접속한 순서대로 4명씩 방 생성 (2명 이상이면 30초 뒤 자동 시작)
// - 실시간 중계: Server-Sent Events(받기) + POST(보내기)
// - 전체 주간 랭킹: ranking.json 에 닉네임별 누적 순자산 저장
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const accounts = require('./accounts');
const threads = require('./threads');
const hqdecide = require('./hqdecide');
// 재건축 조합장 키우기: GitHub Pages(johapjang-game 저장소)를 실시간으로 가져와 /johapjang/ 에서 보여줌
const JH_ORIGIN = process.env.JOHAPJANG_ORIGIN || 'https://qudrhs0122-oss.github.io/johapjang-game';
const JH_OG = '<meta property="og:type" content="website"><meta property="og:site_name" content="aptgame.kr"><meta property="og:title" content="재건축 조합장 키우기 | 부동산공화국"><meta property="og:description" content="10년 뒤 입주할 수 있을까, 아니면 먼저 해임당할까? 선택형 재건축 경영 시뮬레이션"><meta property="og:url" content="https://aptgame.kr/johapjang/"><meta property="og:image" content="https://aptgame.kr/assets/og2.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="https://aptgame.kr/johapjang/"><script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2150655592231599" crossorigin="anonymous"></script><script src="/auth.js" defer></script>';
function proxyJohapjang(rest, res, fallback) {
  // 깃허브 페이지 CDN 캐시(최대 10분)를 피하려고 30초 단위 버전 쿼리를 붙임 → 수정 후 30초 안에 반영
  const url = JH_ORIGIN + '/' + rest + '?v=' + Math.floor(Date.now() / 30000);
  const lib = url.startsWith('https:') ? https : http;
  let done = false;
  const fail = () => { if (!done) { done = true; fallback(); } };
  const rq = lib.get(url, { headers: { 'User-Agent': 'aptgame-proxy' }, timeout: 8000 }, up => {
    if (up.statusCode !== 200) { up.resume(); return fail(); }
    done = true;
    const ct = up.headers['content-type'] || 'application/octet-stream';
    const isHtml = rest === '' || rest.endsWith('.html');
    if (!isHtml) {
      res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'public, max-age=300' });
      return up.pipe(res);
    }
    let b = ''; up.setEncoding('utf8');
    up.on('data', d => { b += d; });
    up.on('end', () => {
      b = b.replace(/<meta (property="og:[^"]+"|name="twitter:[^"]+") content="[^"]*">\s*/g, '');
      b = b.replace('</title>', '</title>' + JH_OG);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(b);
    });
  });
  rq.on('timeout', () => { rq.destroy(); fail(); });
  rq.on('error', fail);
}

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const RANK_FILE = path.join(__dirname, 'ranking.json');
const ROOM_SIZE = 4;
const DEFAULT_PUB = 'ca-pub-2150655592231599'; // 애드센스 게시자 ID
const DEFAULT_BANNER_SLOT = '4104692035';      // 애드센스 '게임 배너' 광고 단위
const AUTO_START_MS = 30000;      // 2명 이상 모이면 30초 뒤 시작
const RECONNECT_MS = 60000;       // 게임 중 연결 끊김 허용 시간
const MIME = { '.webmanifest': 'application/manifest+json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };

/* ---------------- 연결 / 방 ---------------- */
const clients = new Map();   // cid -> { cid, res, nick, char, room, online, lastSeen, dropTimer }
const rooms = new Map();     // id -> { id, players:[cid], state:'waiting'|'playing', host, timer, startAt }
let roomSeq = 0;

function send(cid, ev, data) {
  const c = clients.get(cid);
  if (!c || !c.res) return;
  try { c.res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) {}
}
function toRoom(room, ev, data, except) { room.players.forEach(cid => { if (cid !== except) send(cid, ev, data); }); }
const clean = s => String(s || '').replace(/[<>&"'`\\]/g, '').trim().slice(0, 8);
const CHAR_OK = ['', 'young', 'cash', 'rebuild', 'gangnam'];

function roster(room) {
  return {
    room: room.id, state: room.state, startIn: room.startAt ? Math.max(0, room.startAt - Date.now()) : null, host: room.host,
    players: room.players.map((cid, seat) => { const c = clients.get(cid) || {}; return { cid, seat, nick: c.nick, char: c.char, online: !!c.online }; }),
  };
}
function emitRoster(room) { toRoom(room, 'roster', roster(room)); }

function findRoom() {
  for (const r of rooms.values()) if (r.state === 'waiting' && r.players.length < ROOM_SIZE) return r;
  const r = { id: ++roomSeq, players: [], state: 'waiting', host: null, timer: null, startAt: null };
  rooms.set(r.id, r);
  return r;
}
function startRoom(r) {
  if (r.state !== 'waiting' || r.players.length < 2) return;
  clearTimeout(r.timer); r.timer = null;
  r.state = 'playing';
  r.host = r.players[0];
  const info = roster(r);
  toRoom(r, 'start', info);
  console.log(`[room ${r.id}] start with ${r.players.length} players`);
}
function scheduleStart(r) {
  if (r.state !== 'waiting') return;
  if (r.players.length >= ROOM_SIZE) return startRoom(r);
  if (r.players.length >= 2 && !r.timer) {
    r.startAt = Date.now() + AUTO_START_MS;
    r.timer = setTimeout(() => startRoom(r), AUTO_START_MS);
  }
  if (r.players.length < 2 && r.timer) { clearTimeout(r.timer); r.timer = null; r.startAt = null; }
}
function leaveRoom(cid, reason) {
  const c = clients.get(cid); if (!c || !c.room) return;
  const r = rooms.get(c.room); c.room = null;
  if (!r) return;
  if (r.state === 'waiting') {
    r.players = r.players.filter(x => x !== cid);
    if (r.host === cid) r.host = r.players[0] || null;
    if (!r.players.length) { clearTimeout(r.timer); rooms.delete(r.id); return; }
    scheduleStart(r); emitRoster(r);
  } else {
    if (r.host === cid) {
      toRoom(r, 'hostLeft', { reason }, cid);
      r.players.forEach(x => { const o = clients.get(x); if (o && o.room === r.id) o.room = null; });
      rooms.delete(r.id);
      console.log(`[room ${r.id}] closed (host left)`);
    } else {
      r.players = r.players.filter(x => x !== cid);
      send(r.host, 'left', { cid, reason });
      if (r.players.length <= 0) rooms.delete(r.id);
    }
  }
}

/* ---------------- 광고 통계 (일별 노출·제안·시청 횟수) ---------------- */
const STAT_FILE = path.join(__dirname, 'stats.json');
let stats = {}; try { stats = JSON.parse(fs.readFileSync(STAT_FILE, 'utf8')) || {}; } catch (e) {}
let statT = null;
function dayKey() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
// 방문자 집계: 페이지(HTML) 요청만, 봇 제외. IP는 저장하지 않고 그날만 쓰는 무작위 솔트로 해시해 '오늘 처음 온 사람'만 셈
let visDay = '', visSalt = '', visSeen = new Set();
function countVisit(req, rel) {
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|axios|node-fetch|render/i.test(ua)) return;
  const d = dayKey(); if (d !== visDay) { visDay = d; visSalt = crypto.randomBytes(16).toString('hex'); visSeen = new Set(); }
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const h = crypto.createHash('sha256').update(visSalt + ip + ua).digest('hex').slice(0, 16);
  const day = (stats[d] = stats[d] || {}); const v = (day.visit = day.visit || {});
  v.pv = (v.pv || 0) + 1; if (!visSeen.has(h)) { visSeen.add(h); v.uv = (v.uv || 0) + 1; }
  const sec = (rel.split('/')[1] || 'home').replace(/\.html$/, '').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'home';
  const pk = 'p_' + sec.replace(/-/g, '_').toLowerCase(); if (Object.keys(v).length < 80 || v[pk]) v[pk] = (v[pk] || 0) + 1;
  const ref = String(req.headers.referer || ''); const m = ref.match(/^https?:\/\/([^/]+)/); if (m && !/aptgame\.kr$/.test(m[1])) { const rk = 'r_' + m[1].replace(/^www\./, '').replace(/[^a-z0-9]/gi, '_').slice(0, 30).toLowerCase(); if (Object.keys(v).length < 80 || v[rk]) v[rk] = (v[rk] || 0) + 1; }
  clearTimeout(statT); statT = setTimeout(() => fs.writeFile(STAT_FILE, JSON.stringify(stats), () => {}), 2000);
}
function addStat(g, ev, k) {
  if (!/^[a-z]{2,20}$/.test(g) || !/^[a-z_]{2,30}$/.test(ev)) return false;
  const d = dayKey(), key = k && /^[a-z0-9_]{1,30}$/.test(k) ? ev + ':' + k : ev;
  const day = (stats[d] = stats[d] || {}); const gg = (day[g] = day[g] || {});
  if (Object.keys(gg).length > 300) return false;
  gg[key] = (gg[key] || 0) + 1;
  const keys = Object.keys(stats).sort(); while (keys.length > 120) delete stats[keys.shift()];
  clearTimeout(statT); statT = setTimeout(() => fs.writeFile(STAT_FILE, JSON.stringify(stats), () => {}), 2000);
  return true;
}

/* ---------------- 랭킹 ---------------- */
function weekKey(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600 * 1000); // 한국 시간 기준
  const day = (k.getUTCDay() + 6) % 7; k.setUTCDate(k.getUTCDate() - day);
  return `${k.getUTCFullYear()}-${k.getUTCMonth() + 1}-${k.getUTCDate()}`;
}
let ranking = { w: weekKey(), p: {} };
try { const r = JSON.parse(fs.readFileSync(RANK_FILE, 'utf8')); if (r && r.w) ranking = r; } catch (e) {}
function rankNow() { if (ranking.w !== weekKey()) ranking = { w: weekKey(), p: {} }; return ranking; }
let saveT = null;
function saveRanking() { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFile(RANK_FILE, JSON.stringify(ranking), () => {}), 500); }
const lastPost = new Map();
function addResults(list, ip) {
  const now = Date.now();
  if (now - (lastPost.get(ip) || 0) < 10000) return false; // 10초에 1번
  lastPost.set(ip, now);
  const r = rankNow();
  (Array.isArray(list) ? list : []).slice(0, 4).forEach(x => {
    const nick = clean(x.nick); if (!nick) return;
    const nw = Math.max(0, Math.min(3000, Number(x.nw) || 0));
    const e = r.p[nick] || { total: 0, games: 0, best: 0, wins: 0, ch: '' };
    e.total = Math.round((e.total + nw) * 10) / 10; e.games++; e.best = Math.max(e.best, nw);
    if (x.win) e.wins++; e.ch = CHAR_OK.includes(x.ch) || x.ch === 'gony' ? x.ch : '';
    r.p[nick] = e;
  });
  saveRanking();
  return true;
}

/* ---------------- HTTP ---------------- */
function body(req) {
  return new Promise(res => {
    let b = ''; req.on('data', d => { b += d; if (b.length > 2e5) req.destroy(); });
    req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch (e) { res({}); } });
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

function handleMsg(c, m) {
  const t = m && m.t, d = (m && m.d) || {};
  if (t === 'join') {
    if (c.room) leaveRoom(c.cid, 'rejoin');
    c.nick = clean(d.nick) || '익명'; c.char = CHAR_OK.includes(d.char) ? d.char : '';
    const r = findRoom(); r.players.push(c.cid); c.room = r.id;
    if (!r.host) r.host = c.cid;
    scheduleStart(r); emitRoster(r);
    console.log(`[room ${r.id}] ${c.nick} joined (${r.players.length}/${ROOM_SIZE})`);
  } else if (t === 'start') {
    const r = rooms.get(c.room); if (r && r.host === c.cid) startRoom(r);
  } else if (t === 'leave') {
    leaveRoom(c.cid, 'leave');
  } else if (t === 'relay') {
    const r = rooms.get(c.room); if (!r || r.state !== 'playing') return;
    if (c.cid === r.host) {
      if (d.to === 'all') toRoom(r, d.ev, d.data, c.cid);
      else if (r.players.includes(d.to)) send(d.to, d.ev, d.data);
    } else {
      send(r.host, d.ev, Object.assign({}, d.data, { from: c.cid }));
    }
  }
}

function serveStatic(p, res) {
  let rel; try { rel = decodeURIComponent(p === '/' ? '/index.html' : p); } catch (e) { res.writeHead(400); return res.end(); }
  let fp = path.normalize(path.join(PUBLIC, rel));
  if (!fp.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(fp, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const ext = path.extname(fp).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' || rel.startsWith('/sashin/') ? 'no-cache' : 'public, max-age=3600', 'Last-Modified': st.mtime.toUTCString() });
    fs.createReadStream(fp).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url.replace(/^\/+/, '/'), 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }
  let p = url.pathname;

  // 토스 미니앱(앱인토스)에서 온라인 대전·랭킹 API 호출 허용
  const origin = req.headers.origin || '';
  if (/^https:\/\/[a-z0-9-]+\.(private-)?(web|apps)\.tossmini\.com$/.test(origin) && (p.startsWith('/api/') || p === '/events')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }

  // 엔딩 공유 페이지: 카톡 미리보기에 그 엔딩 그림·제목이 뜨고, 누르면 게임으로
  const em = p.match(/^\/seoul\/e\/(e\d{1,2})\/?$/);
  if (em) {
    let E = {}; try { E = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'seoul/ends.json'), 'utf8')); } catch (e) { }
    const k = em[1], e = E[k]; if (!e) { res.writeHead(302, { Location: '/seoul/' }); return res.end(); }
    const H = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const n = H((url.searchParams.get('n') || '').replace(/[<>&"'\n]/g, '').slice(0, 10)), w = H((url.searchParams.get('w') || '').replace(/[^0-9.,억만원\- ]/g, '').slice(0, 14));
    const good = e.p !== 4 && !['e16', 'e17', 'e21', 'e22', 'e24'].includes(k);
    const title = `${n ? n + '님은' : '친구는'} '${e.t}' 엔딩!${w ? ' (순자산 ' + w + ')' : ''}`;
    const desc = good ? '20년 서울 내 집 마련 인생, 40가지 엔딩 중 당신은 어디까지? 나의 첫 번째 서울 아파트 구하기' : '20년을 버텼는데 이 결말… 당신은 더 잘할 수 있을까요? 나의 첫 번째 서울 아파트 구하기';
    const img = `https://aptgame.kr/assets/end/${k}.jpg?v=1`, me = H(`https://aptgame.kr/seoul/e/${k}${url.search}`);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
    return res.end(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | 나의 첫 번째 서울 아파트 구하기</title>
<meta name="description" content="${desc}"><meta property="og:type" content="website"><meta property="og:site_name" content="aptgame.kr"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:url" content="${me}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="800"><meta property="og:image:height" content="400"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}"><link rel="canonical" href="https://aptgame.kr/seoul/"><meta name="robots" content="noindex">
<style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;background:#16133a;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center}.w{max-width:440px;width:100%;padding:20px;text-align:center}.w img{width:100%;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.4)}.k{color:#ffd66b;font-weight:800;font-size:13px;letter-spacing:2px;margin:18px 0 6px}h1{font-size:22px;margin:0 0 6px}p{color:#cfcbe8;font-size:14px;line-height:1.6;margin:0 0 20px}a.b{display:block;background:linear-gradient(#ffd34d,#f5b301);color:#2a1f00;font-weight:900;font-size:18px;padding:16px;border-radius:16px;text-decoration:none}small{display:block;margin-top:14px;color:#8f8ab0}</style></head>
<body><div class="w"><img src="/assets/end/${k}.jpg?v=1" alt="${H(e.t)}"><div class="k">${H(e.r)} · 엔딩 ${k.slice(1)}/40</div><h1>${title}</h1><p>${desc}</p><a class="b" href="/seoul/?from=share_${k}">🏠 나도 내 엔딩 찾으러 가기</a><small>aptgame.kr · 무료 웹게임</small></div></body></html>`);
  }

  // 카카오 로그인 · 계정 랭킹
  if (p.startsWith('/auth/') || p === '/api/me' || p === '/api/me/delete' || p === '/api/score' || p === '/api/board' || p === '/api/dex') {
    if (await accounts.handle(req, res, p, url, json, body)) return;
  }

  // 실시간 받기 (SSE)
  if (p === '/events') {
    const cid = (url.searchParams.get('cid') || '').replace(/[^a-z0-9]/gi, '').slice(0, 32) || crypto.randomBytes(8).toString('hex');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ cid })}\n\n`);
    let c = clients.get(cid);
    if (!c) { c = { cid, nick: '', char: '', room: null }; clients.set(cid, c); }
    if (c.res && c.res !== res) { try { c.res.end(); } catch (e) {} }
    c.res = res; c.online = true; clearTimeout(c.dropTimer);
    const r = c.room && rooms.get(c.room);
    if (r) { if (r.state === 'waiting') emitRoster(r); else if (r.host !== cid) send(r.host, 'back', { cid }); else toRoom(r, 'hostBack', {}, cid); }
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
    req.on('close', () => {
      clearInterval(ping);
      if (c.res !== res) return;
      c.res = null; c.online = false;
      const rr = c.room && rooms.get(c.room);
      const wait = rr && rr.state === 'playing' ? RECONNECT_MS : 8000;
      if (rr && rr.state === 'playing' && rr.host !== cid) send(rr.host, 'away', { cid });
      c.dropTimer = setTimeout(() => { leaveRoom(cid, 'disconnect'); clients.delete(cid); }, wait);
    });
    return;
  }

  // 보내기 (여러 메시지를 한 번에)
  if (p === '/api/send' && req.method === 'POST') {
    const b = await body(req);
    const c = clients.get(String(b.cid || ''));
    if (!c) return json(res, 404, { ok: false, error: 'no-session' });
    (Array.isArray(b.msgs) ? b.msgs : []).slice(0, 200).forEach(m => handleMsg(c, m));
    return json(res, 200, { ok: true });
  }
  // 광고 설정 (Render 환경변수로 관리 — 코드 수정 없이 켜고 끌 수 있음)
  // 토스 미니앱 광고 그룹 ID (번들 재업로드 없이 켜기 위함). toss-ads.json 에 앱별로 기록
  if (p === '/api/toss-ads') {
    let all = {}; try { all = JSON.parse(fs.readFileSync(path.join(__dirname, 'toss-ads.json'), 'utf8')); } catch (e) {}
    const a = all[url.searchParams.get('app') || ''] || {};
    return json(res, 200, { interstitial: /^ait\.[\w.]+$/.test(a.interstitial || '') ? a.interstitial : '', rewarded: /^ait\.[\w.]+$/.test(a.rewarded || '') ? a.rewarded : '' });
  }
  if (p === '/api/config') {
    const client = (process.env.ADSENSE_CLIENT || DEFAULT_PUB).trim();
    return json(res, 200, { ads: { client: /^ca-pub-\d{10,20}$/.test(client) ? client : '', test: process.env.ADSENSE_TEST === 'on', h5: process.env.ADSENSE_H5 === 'on', bannerSlot: (process.env.ADSENSE_BANNER_SLOT || DEFAULT_BANNER_SLOT).replace(/\D/g, '') } });
  }
  if (p === '/api/stat' && req.method === 'POST') {
    const b = await body(req);
    return json(res, 200, { ok: addStat(String(b.g || ''), String(b.ev || ''), String(b.k || '')) });
  }
  if (p === '/api/stats') return json(res, 200, stats);
  if (p === '/ads.txt') {
    const pub = (process.env.ADSENSE_CLIENT || DEFAULT_PUB).replace(/^ca-/, '').trim();
    res.writeHead(pub ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(pub ? `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n` : 'not configured');
  }
  if (p.startsWith('/api/hq/')) { if (await hqdecide.handle(req, res, url)) return; }
  if ((p === '/api/hq' || p.startsWith('/hq/')) && hqdecide.gate(req, res, p)) return;
  if (p.startsWith('/threads/')) { if (await threads.handle(req, res, url)) return; }
  if (p === '/api/hq') { let d; try { d = require('./company/hq.js').build(); d.threads = threads.status(); d.hq = hqdecide.status(req); } catch (e) { return json(res, 500, { error: 'hq' }); } return json(res, 200, d); }
  if (p === '/api/threads-stats') return json(res, 200, threads.status()); // 마케팅팀용 공개 통계(게시 글 반응만)
  if (p === '/hq') { res.writeHead(301, { Location: '/hq/' }); return res.end(); }
  if (p === '/api/ping') return json(res, 200, { ok: true, online: [...clients.values()].filter(c => c.online).length, rooms: rooms.size });
  if (p === '/api/ranking') {
    const r = rankNow();
    const list = Object.entries(r.p).sort((a, b) => b[1].total - a[1].total).slice(0, 30).map(([nick, e]) => Object.assign({ nick }, e));
    return json(res, 200, { week: r.w, list });
  }
  if (p === '/api/result' && req.method === 'POST') {
    const b = await body(req);
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0];
    return json(res, 200, { ok: addResults(b.list, ip) });
  }

  // 게임 주소
  if (p === '/bluemarble' || p === '/bluemarble/') {
    if (p.endsWith('/')) { res.writeHead(301, { Location: '/bluemarble' }); return res.end(); }
    p = '/game.html';
  }
  if (p === '/johapjang') { res.writeHead(301, { Location: '/johapjang/' }); return res.end(); }
  if (p === '/foreon') { res.writeHead(301, { Location: '/foreon/' }); return res.end(); }
  if (p === '/sashin') { res.writeHead(301, { Location: '/sashin/' }); return res.end(); }
  if (p === '/toss') { res.writeHead(301, { Location: '/toss/' }); return res.end(); }
  if (p === '/toss/johapjang' || p === '/toss/foreon') { res.writeHead(301, { Location: p + '/' }); return res.end(); }
  if (p === '/seoul') { res.writeHead(301, { Location: '/seoul/' }); return res.end(); }
  if (req.method === 'GET' && (p.endsWith('/') || p.endsWith('.html')) && !p.startsWith('/hq') && !p.startsWith('/toss')) { try { countVisit(req, p); } catch (e) {} }
  if (p.startsWith('/johapjang/') && !p.includes('..')) {
    const rest = p.slice('/johapjang/'.length).replace(/^index\.html$/, '');
    const local = p.endsWith('/') ? p + 'index.html' : p;
    return proxyJohapjang(rest, res, () => serveStatic(local, res));
  }
  if (p.endsWith('/') && p !== '/') p += 'index.html';
  // 정적 파일
  serveStatic(p, res);
});

process.on('uncaughtException', e => console.error('uncaught', e));
hqdecide.start();
// 통계·랭킹 영구 보관: 시작 때 aptgame-data에서 복원, 30분마다 저장. 운영팀용 요약은 게임 저장소 company/live/stats.json
(async () => {
  try {
    const st = await hqdecide.loadData('live/stats.json');
    if (st && typeof st === 'object') for (const [d, day] of Object.entries(st)) { stats[d] = stats[d] || {}; for (const [g, gg] of Object.entries(day || {})) { stats[d][g] = stats[d][g] || {}; for (const [k, v] of Object.entries(gg || {})) stats[d][g][k] = Math.max(stats[d][g][k] || 0, +v || 0); } }
    const rk = await hqdecide.loadData('live/ranking.json');
    if (rk && rk.w === weekKey() && (!ranking.p || !Object.keys(ranking.p).length)) ranking = rk;
  } catch (e) { console.error('live restore', e.message); }
})();
async function liveSave() {
  try {
    await hqdecide.saveData('live/stats.json', stats, 'stats');
    await hqdecide.saveData('live/ranking.json', ranking, 'ranking');
    const days = Object.keys(stats).sort().slice(-14), now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    const th = threads.status();
    const snap = { 생성: now + ' KST', 설명: 'aptgame.kr 서버가 30분마다 자동으로 남기는 운영 요약 (가동 중이면 생성 시각이 계속 갱신됨)', 서버가동: true, 일별통계: Object.fromEntries(days.map(d => [d, stats[d]])), 이번주랭킹참가자: Object.keys((rankNow().p) || {}).length, 스레드: { 연결: th.connected, 게시: Object.entries(th.posted || {}).map(([id, v]) => ({ id, at: v.at, url: v.url, 반응: v.stat })) } };
    await hqdecide.saveMain('company/live/stats.json', JSON.stringify(snap, null, 1), '[서버] 운영 요약');
  } catch (e) { console.error('live save', e.message); }
}
setInterval(liveSave, 30 * 60e3); setTimeout(liveSave, 90e3);
threads.start().catch(e => console.error('threads', e.message));
accounts.load().then(() => server.listen(PORT, () => console.log(`부동산 공화국 서버 실행 중: http://localhost:${PORT}`)));
