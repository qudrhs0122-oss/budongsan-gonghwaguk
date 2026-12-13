# 포레온 탈출 QA 봇 — 게임 안내(길찾기)를 따라 실제로 끝까지 플레이하며 버그를 찾는다.
# 사용: python3 tools/qa/foreon_bot.py [판수] [모드: god|normal]
#  - god: 무적 상태로 진행 흐름(시설 7곳 → 최종 카운트다운 → 게이트 → 엔딩)만 검사
#  - normal: 무적 없이 실제 난이도로 플레이(사망·부활 흐름 포함)
# 결과: /tmp/foreon_qa.json, 스크린샷 /tmp/foreon_qa/*.png
import sys, json, os, time, http.server, threading, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'foreon')
N = int(sys.argv[1]) if len(sys.argv) > 1 else 3
MODE = sys.argv[2] if len(sys.argv) > 2 else 'god'
OUT = '/tmp/foreon_qa'; os.makedirs(OUT, exist_ok=True)

BOT_JS = r"""
window.__bot = {
  log: [], stuck: 0, lastPos: '', steps: 0, facOrder: [],
  setDir(d) { for (const k of ['arrowup','arrowdown','arrowleft','arrowright','shift']) keys[k] = 0; if (d) keys['arrow' + d] = 1; },
  tick(god) {
    const B = this; B.steps++;
    const st = document.querySelector('#sStory.on');
    if (st) { const n = st.querySelector('#stN') || st.querySelector('.btn'); n && n.click(); return 'story'; }
    if (KP) { const code = KP.f.ms.code; for (const c of code) kpPress(c); kpPress('✔'); B.log.push('keypad:' + KP?.f?.id); return 'kp'; }
    if (state === 'end') return 'end';
    if (state !== 'play') { const pop = document.querySelector('#sPop.on #popX'); pop && pop.click(); return 'state:' + state; }
    if (god) { P.inv = 5; P.hp = 3; P.bat = 100; }
    if (!ROUTE || !ROUTE.length || B.steps % 6 === 0) calcRoute();
    let d = null;
    if (ROUTE && ROUTE.length) {
      // 이동 중이면 '들어가는 칸' 기준으로 다음 방향을 고른다
      const bx = P.prog < 1 ? P.nx : P.tx, by = P.prog < 1 ? P.ny : P.ty;
      let i = ROUTE.findIndex(c => c % W === bx && ((c / W) | 0) === by); i = i < 0 ? 0 : i + 1;
      if (i >= ROUTE.length) i = ROUTE.length - 1;
      const nx = ROUTE[i] % W, ny = (ROUTE[i] / W) | 0;
      d = nx > bx ? 'right' : nx < bx ? 'left' : ny > by ? 'down' : ny < by ? 'up' : null;
      if (Math.abs(nx - bx) + Math.abs(ny - by) > 1) { calcRoute(); }
    } else {
      // 목표 바로 옆 칸이면 목표 칸으로 한 걸음
      const tg = target(); if (tg) { const tx = Math.floor(tg.x), ty = Math.floor(tg.y); d = tx > P.tx ? 'right' : tx < P.tx ? 'left' : ty > P.ty ? 'down' : ty < P.ty ? 'up' : null;
        // 목표(입구) 칸 위에 서 있으면 한 칸 비켜섰다 다시 밟기
        if (!d) { for (const [dd, dx, dy] of [['down',0,1],['up',0,-1],['left',-1,0],['right',1,0]]) if (!solidT(P.tx + dx, P.ty + dy)) { d = dd; break; } B.bounce = (B.bounce || 0) + 1; } }
    }
    B.setDir(d); keys['shift'] = 1;
    update(1 / 30);
    const pos = (INDOOR ? INDOOR.id + ':' + INDOOR.lv.key : 'out') + '@' + P.tx + ',' + P.ty;
    if (pos === B.lastPos) B.stuck++; else { B.stuck = 0; B.lastPos = pos; }
    if (INDOOR && B.facOrder[B.facOrder.length - 1] !== INDOOR.id) B.facOrder.push(INDOOR.id);
    return 'play';
  },
  local() { calcRoute(); let s=''; for(let y=P.ty-5;y<=P.ty+5;y++){ for(let x=P.tx-8;x<=P.tx+8;x++){ const tg=target(); const T=tg&&Math.floor(tg.x)===x&&Math.floor(tg.y)===y; s+=(x===P.tx&&y===P.ty)?'P':T?'T':(x<0||y<0||x>=W||y>=H)?' ':(INDOOR&&INDOOR.lv.exits.some(e=>x>=e.x0&&x<=e.x1&&y>=e.y0&&y<=e.y1))?'E':SOLID.has(M[y*W+x])?'#':'.'; } s+='\n'; } return s; },
  snapshot() { return { pst: [P.tx,P.ty,P.nx,P.ny,+P.prog.toFixed(2),!!P.hidden,+(P.freeze||0).toFixed(2),!!P.blocked,P.dir,doorCD.toFixed(2)].join(' '), keys: Object.keys(keys).filter(k=>keys[k]).join('+'), route: ROUTE ? ROUTE.length : -1, items: ITEMS.filter(o => o.k === 'mo' && !o.gone).map(o => o.t + (o.n || o.no || '') + '@' + o.x + ',' + o.y).join(' '), ms: INDOOR && INDOOR.ms ? JSON.stringify({got: INDOOR.ms.got, seq: INDOOR.ms.seq, knows: INDOOR.ms.knows, no: INDOOR.ms.no, ready: INDOOR.ms.ready}) : '', state, indoor: INDOOR ? INDOOR.id + ':' + INDOOR.lv.key : null, pos: [P.tx, P.ty], hp: P.hp, fuses, need: NEED, done: FAC.filter(f => f.done).map(f => f.id), gateOpen, finalT: +finalT.toFixed(1), now: +now.toFixed(1), killer, msg: (document.querySelector('#msg')||{}).innerText || '', target: target() }; }
};
"""

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self): self.send_response(204); self.end_headers()

def run():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8791), functools.partial(Quiet, directory=ROOT))
    pass
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    results = []
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        for g in range(N):
            p = b.new_page(viewport={'width': 400, 'height': 800}, has_touch=True, is_mobile=True)
            errs = []; p.on('pageerror', lambda e: errs.append(str(e)[:300]))
            p.goto('http://127.0.0.1:8791/index.html'); p.wait_for_timeout(1500)
            p.evaluate(BOT_JS)
            p.evaluate("document.getElementById('bStart').click()"); p.wait_for_timeout(300)
            res = {'game': g, 'mode': MODE, 'result': None, 'stuck': None, 'steps': 0}
            t0 = time.time(); last_done = None; same = 0; stuck_snap = None
            for chunk in range(900):  # 최대 900 × 120틱 ≈ 1시간 게임시간
                r = p.evaluate(f"(()=>{{let r; for(let i=0;i<120;i++){{ r=__bot.tick({str(MODE=='god').lower()}); if(r==='end') break; }} return [r, __bot.stuck, __bot.steps]}})()")
                res['steps'] = r[2]
                if r[0] == 'end': break
                if r[1] > 900:  # 30초 동안 같은 칸
                    stuck_snap = p.evaluate("__bot.snapshot()"); stuck_snap['map'] = p.evaluate("__bot.local()"); p.screenshot(path=f'{OUT}/stuck_{MODE}_{g}.png'); break
                snap = p.evaluate("__bot.snapshot()")
                key = (len(snap['done']), snap['indoor'], snap.get('ms'))
                if key != last_done: last_done = key; same = 0
                else: same += 1
                if same > 60:  # 게임시간 약 4분 동안 진행 없음
                    stuck_snap = snap; stuck_snap['map'] = p.evaluate("__bot.local()"); p.screenshot(path=f'{OUT}/stuck_{MODE}_{g}.png'); break
            snap = p.evaluate("__bot.snapshot()")
            res.update({'final': snap, 'facOrder': p.evaluate("__bot.facOrder"), 'keypads': p.evaluate("__bot.log.length"), 'errors': errs, 'secs': round(time.time() - t0, 1), 'stuck': stuck_snap})
            end_txt = p.evaluate("(document.querySelector('#sEnd.on, .scr.on')||{}).innerText||''")[:200]
            res['endText'] = end_txt
            res['result'] = 'stuck' if stuck_snap else ('end' if snap['state'] == 'end' else 'timeout')
            p.screenshot(path=f'{OUT}/end_{MODE}_{g}.png')
            results.append(res); p.close()
            print(json.dumps({k: res[k] for k in ('game', 'result', 'secs', 'steps', 'facOrder')}, ensure_ascii=False), 'done=', snap['done'], 'killer=', snap['killer'], 'errs=', len(errs), flush=True)
            if stuck_snap: print('  STUCK', json.dumps({k: stuck_snap[k] for k in ('indoor','pos','pst','keys','target','route','items','ms','msg')}, ensure_ascii=False)); print(stuck_snap['map'])
        b.close()
    json.dump(results, open('/tmp/foreon_qa.json', 'w'), ensure_ascii=False, indent=1)

run()
