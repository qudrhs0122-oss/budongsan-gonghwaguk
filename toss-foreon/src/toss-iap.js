// 토스 미니앱 전용 인앱 결제 — 올림픽파크포레온에서 탈출하기
// 상품은 앱인토스 콘솔에 등록된 '이름'으로 찾습니다(SKU 하드코딩 없음). 웹(aptgame.kr)에는 이 파일이 없어서 유료 상품이 보이지 않습니다.
//  [추천]  첫 탈출 패키지 (소모품·1회 한정) : 생존 키트 3 + 부활권 3 + 비상 가방 3
//          프리미엄 패스 (비소모품)          : 광고 제거 + 탈출 공략집 + 강화 손전등 + 캐릭터 스킨 팩
//  [영구]  탈출 공략집 / 광고 제거 / 강화 손전등(배터리 2배·빛 +) / 캐릭터 스킨 팩(4색)
//  [소모]  생존 키트 3회 / 부활권 3장 / 비상 가방 3개(판 중에 꺼내 쓰는 🍗📄👟🔦)
//  [응원]  개발자 응원하기 (소모품) : 응원 배지 +1
import { IAP as T } from '@apps-in-toss/web-framework';

const K = { noads: 'fIapNoads', kit: 'fIapKit', rev: 'fIapRev', guide: 'fIapGuide', lamp: 'fIapLamp', skin: 'fIapSkin', pass: 'fIapPass', bag: 'fIapBag', fan: 'fIapFan', pack: 'fIapPack', done: 'fIapDone', skinSel: 'fSkin' };
const NONCON = ['noads', 'guide', 'lamp', 'skin', 'pass'];
// 이름 매칭 — 순서 중요(패키지·패스를 먼저 검사)
const MATCH = { pack: /패키지/, pass: /프리미엄\s*패스/, noads: /광고\s*제거/, kit: /생존\s*키트/, rev: /부활권/, guide: /공략집/, lamp: /손전등/, skin: /스킨/, bag: /비상\s*가방/, fan: /응원/ };
const own = k => !!get(K[k], 0) || (['noads', 'guide', 'lamp', 'skin'].includes(k) && !!get(K.pass, 0));
const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const sup = f => { try { return !!(f && (!f.isSupported || f.isSupported())); } catch (e) { return false; } };
const $ = s => document.querySelector(s);
let items = [];
const kindOf = p => Object.keys(MATCH).find(k => MATCH[k].test((p && (p.displayName || p.name)) || '')) || null;
const skuOf = k => { const p = items.find(x => kindOf(x) === k); return p ? p.sku : null; };
const kindBySku = sku => { const p = items.find(x => x.sku === sku); return p ? kindOf(p) : null; };
const price = k => { const p = items.find(x => kindOf(x) === k); return p ? (p.displayAmount || '') : ''; };
const toast = (t) => { try { window.say ? say(t, 2600) : alert(t); } catch (e) {} };
const beacon = (ev, k) => { try { navigator.sendBeacon && navigator.sendBeacon('https://aptgame.kr/api/stat', new Blob([JSON.stringify({ g: 'foreon', ev, k })], { type: 'application/json' })); } catch (e) {} };

function grant(kind, orderId) {
  const done = get(K.done, []);
  if (orderId && done.includes(orderId)) return true;
  const add = (k, n) => set(K[k], get(K[k], 0) + n);
  if (NONCON.includes(kind)) set(K[kind], 1);
  else if (kind === 'kit' || kind === 'rev' || kind === 'bag') add(kind, 3);
  else if (kind === 'fan') add('fan', 1);
  else if (kind === 'pack') { add('kit', 3); add('rev', 3); add('bag', 3); set(K.pack, 1); }
  else return false;
  if (orderId) { done.push(orderId); set(K.done, done.slice(-200)); }
  beacon('iap_grant', kind); return true;
}
function applyNoads() {
  if (!own('noads')) return;
  window.ADS_ON = true; window.__NOADS = true;
  window.adBreak = o => { if (o.type === 'reward') { try { o.adViewed && o.adViewed(); } catch (e) {} } try { o.adBreakDone && o.adBreakDone({ breakStatus: 'viewed' }); } catch (e) {} };
}
async function init() {
  applyNoads();
  if (!sup(T.getProductItemList)) return;
  try { const r = await T.getProductItemList(); items = (r && r.products) || []; } catch (e) { items = []; }
  if (sup(T.getPendingOrders)) try {
    const r = await T.getPendingOrders();
    for (const o of (r && r.orders) || []) if (grant(kindBySku(o.sku), o.orderId)) await T.completeProductGrant({ params: { orderId: o.orderId } });
  } catch (e) {}
  if (sup(T.getCompletedOrRefundedOrders)) try {
    let key = null; const has = {};
    for (let i = 0; i < 20; i++) {
      const pg = await T.getCompletedOrRefundedOrders(key ? { key } : undefined); if (!pg) break;
      for (const o of pg.orders || []) { const k = kindBySku(o.sku); if (NONCON.includes(k)) has[k] = o.status === 'COMPLETED' || has[k] === true; }
      if (!pg.hasNext) break; key = pg.nextKey;
    }
    for (const k of NONCON) if (k in has) set(K[k], has[k] ? 1 : 0);
  } catch (e) {}
  applyNoads();
}
let busy = false, cleanup = null;
function buy(kind, onDone) {
  const sku = skuOf(kind);
  if (!sku || !sup(T.createOneTimePurchaseOrder)) { toast('지금은 상점을 열 수 없어요. 토스 앱을 최신 버전으로 업데이트해 주세요.'); return; }
  if (busy) return; busy = true;
  const end = () => { busy = false; try { cleanup && cleanup(); } catch (e) {} cleanup = null; };
  try {
    cleanup = T.createOneTimePurchaseOrder({
      options: { sku, processProductGrant: ({ orderId }) => grant(kind, orderId) },
      onEvent: e => { end(); if (e && e.type === 'success') { if (kind === 'noads' || kind === 'pass') applyNoads(); try { onDone && onDone(); } catch (x) {} } },
      onError: () => { end(); toast('결제가 완료되지 않았어요. 결제됐다면 다음 실행 때 자동으로 지급돼요.'); },
    });
  } catch (e) { end(); toast('결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
}
const DESC = {
  pack: ['🎁', '첫 탈출 패키지', '생존 키트 3회 + 부활권 3장 + 비상 가방 3개를 한 번에! 따로 사는 것보다 훨씬 저렴해요. (1회 한정)'],
  pass: ['💎', '프리미엄 패스', '광고 제거 + 탈출 공략집 + 강화 손전등 + 캐릭터 스킨 팩을 모두 영구로. 한 번 사면 계속 적용돼요.'],
  guide: ['📖', '탈출 공략집', '시설 7곳 미션 정답(금고 비밀번호·락커 번호)이 미션 창에 보이고, 단지 전체 지도가 처음부터 밝혀져요. 🔒 히든 엔딩 조건도 공개! (영구)'],
  noads: ['✨', '광고 제거', '준비물·부활 보상을 광고 없이 바로 받아요. (영구)'],
  lamp: ['🔦', '강화 손전등', '배터리가 2배 오래가고 빛이 더 멀리 닿아요. 밤이 훨씬 덜 무서워져요. (영구)'],
  skin: ['🎨', '캐릭터 스킨 팩', '골드·네온·레드·유령 4가지 색으로 캐릭터를 꾸며요. 구매 후 아래에서 고를 수 있어요. (영구)'],
  kit: ['🎒', '생존 키트 3회', () => `서치라이트·체력 +1·러닝화·배치도를 모두 챙기고 시작해요. 3판 자동 적용. (남은 ${get(K.kit, 0)}회)`],
  rev: ['🎫', '부활권 3장', () => `잡혀도 광고 없이 그 자리에서 부활해요. (보유 ${get(K.rev, 0)}장)`],
  bag: ['🧰', '비상 가방 3개', () => `판마다 하나씩 열려요. 🍗치킨·📄등기부등본·👟러닝화·🔦서치라이트를 원할 때 눌러서 써요. (보유 ${get(K.bag, 0)}개)`],
  fan: ['💛', '개발자 응원하기', () => `재밌게 하셨다면 커피 한 잔 응원! 기록 화면에 💛 응원 배지가 쌓여요. (배지 ${get(K.fan, 0)}개)`],
};
const has = k => items.some(x => kindOf(x) === k);
function card(k, hot) {
  if (!has(k)) return ''; const [ic, n, d] = DESC[k];
  const owned = NONCON.includes(k) ? own(k) : (k === 'pack' && !!get(K.pack, 0));
  return `<div class="shopI" style="border-color:${hot ? '#ff5a7a' : '#ffc400'}${hot ? ';background:rgba(255,90,122,.08)' : ''}"><span class="ic">${ic}</span><div><b>${n}</b>${hot ? ' <small style="color:#ff8aa0;font-weight:800">추천</small>' : ''}<small>${typeof d === 'function' ? d() : d}</small></div>${owned ? `<button disabled>${k === 'pack' ? '구매 완료 ✓' : '보유 중 ✓'}</button>` : `<button data-buy="${k}">${price(k) || '구매'}</button>`}</div>`;
}
function skinPick() {
  if (!own('skin')) return '';
  const cur = get(K.skinSel, ''); const L = [['', '기본'], ['gold', '골드'], ['neon', '네온'], ['red', '레드'], ['ghost', '유령']];
  return `<div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:6px 0 2px">${L.map(([v, n]) => `<button data-skin="${v}" style="padding:6px 10px;border-radius:10px;border:1px solid ${cur === v ? '#ffc400' : 'rgba(255,255,255,.25)'};background:${cur === v ? 'rgba(255,196,0,.2)' : 'transparent'};color:#fff;font-weight:700">${n}</button>`).join('')}</div>`;
}
function shop(box) {
  if (!items.length) return;
  const sec = (t, ks, hot) => { const h = ks.map(k => card(k, hot)).join(''); return h ? `<h3 style="margin-top:14px;text-align:center">${t}</h3>${h}` : ''; };
  const showPack = !get(K.pack, 0), showPass = !get(K.pass, 0);
  const h = sec('🔥 추천', [showPack && 'pack', showPass && 'pass'].filter(Boolean), true)
    + sec('💎 영구 아이템', ['guide', 'noads', 'lamp', 'skin']) + (own('skin') ? '<p class="small" style="text-align:center;margin:8px 0 0">🎨 내 캐릭터 색</p>' + skinPick() : '')
    + sec('🎒 소모 아이템', ['kit', 'rev', 'bag'])
    + sec('💛 응원', ['fan']);
  if (!h) return;
  box.insertAdjacentHTML('beforeend', h + `<p class="small" style="text-align:center">결제는 토스에서 안전하게 진행돼요. 게임을 끝까지 즐기는 데 꼭 필요한 상품은 아니에요.</p>`);
  box.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => buy(b.dataset.buy, () => { const k = b.dataset.buy; toast(k === 'fan' ? '💛 응원 고마워요! 배지가 하나 늘었어요' : `${DESC[k][0]} ${DESC[k][1]} 구매 완료!`); beacon('iap_buy', k); try { openTitleMenu('shop'); } catch (e) {} }));
  box.querySelectorAll('[data-skin]').forEach(b => b.onclick = () => { set(K.skinSel, b.dataset.skin); beacon('skin', b.dataset.skin || 'base'); try { openTitleMenu('shop'); } catch (e) {} });
}
window.IAPF = {
  guide: () => own('guide'),
  map: () => own('guide'),
  lampPro: () => own('lamp'),
  skin: () => (own('skin') && get(K.skinSel, '')) || null,
  fan: () => get(K.fan, 0),
  bag() { const n = get(K.bag, 0); if (n <= 0) return null; set(K.bag, n - 1); beacon('bag_use', ''); return { chicken: 1, deed: 1, shoe: 1, lamp: 1 }; },
  onStart() { const n = get(K.kit, 0); if (n <= 0) return null; set(K.kit, n - 1); beacon('kit_use', ''); return { lamp: 1, hp: 1, shoe: 1, map: 1 }; },
  endHtml(html) {
    if (!html.includes('bRevive')) return html;
    const n = get(K.rev, 0);
    const btn = n > 0 ? `<button class="btn y" id="bRevT">🎫 부활권으로 바로 부활 (보유 ${n}장)</button>` : (items.some(x => kindOf(x) === 'rev') ? `<button class="btn g" id="bRevBuy">🎫 부활권 3장 사기 · ${price('rev')}</button>` : '');
    return html.replace('<button class="btn y" id="bRevive">', btn + '<button class="btn y" id="bRevive">');
  },
  bindEnd() {
    const use = () => { const n = get(K.rev, 0); if (n <= 0 || !$('#bRevive')) return; set(K.rev, n - 1); window.__freeReward = 1; beacon('rev_use', ''); $('#bRevive').click(); };
    if ($('#bRevT')) $('#bRevT').onclick = use;
    if ($('#bRevBuy')) $('#bRevBuy').onclick = () => buy('rev', () => { const b = $('#bRevBuy'); if (b) { b.id = 'bRevT'; b.className = 'btn y'; b.textContent = `🎫 부활권으로 바로 부활 (보유 ${get(K.rev, 0)}장)`; b.onclick = use; } });
  },
  shop, buy,
};
window.addEventListener('pagehide', () => { try { cleanup && cleanup(); } catch (e) {} });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
