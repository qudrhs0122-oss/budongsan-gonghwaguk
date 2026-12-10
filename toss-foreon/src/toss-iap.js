// 토스 미니앱 전용 인앱 결제 — 올림픽파크포레온에서 탈출하기
// 상품은 앱인토스 콘솔에 등록된 '이름'으로 찾습니다(SKU 하드코딩 없음). 웹(aptgame.kr)에는 이 파일이 없어서 유료 상품이 보이지 않습니다.
//  · 광고 제거 (비소모품)       : 광고 없이 준비물·부활 보상을 바로 받음
//  · 생존 키트 3회 (소모품)     : 서치라이트+체력+1+러닝화+배치도로 3판 시작
//  · 부활권 3장 (소모품)        : 광고 없이 그 자리에서 부활
//  · 탈출 공략집 (비소모품)     : 시설 미션 정답(비밀번호·락커 번호) 표시 + 단지 전체 지도 + 히든 엔딩 조건 공개
import { IAP as T } from '@apps-in-toss/web-framework';

const K = { noads: 'fIapNoads', kit: 'fIapKit', rev: 'fIapRev', guide: 'fIapGuide', done: 'fIapDone' };
const NONCON = ['noads', 'guide'];
const MATCH = { noads: /광고\s*제거/, kit: /생존\s*키트/, rev: /부활권/, guide: /공략집/ };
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
  if (kind === 'noads') set(K.noads, 1);
  else if (kind === 'kit') set(K.kit, get(K.kit, 0) + 3);
  else if (kind === 'rev') set(K.rev, get(K.rev, 0) + 3);
  else if (kind === 'guide') set(K.guide, 1);
  else return false;
  if (orderId) { done.push(orderId); set(K.done, done.slice(-200)); }
  beacon('iap_grant', kind); return true;
}
function applyNoads() {
  window.ADS_ON = true;
  window.adBreak = o => { if (o.type === 'reward') { try { o.adViewed && o.adViewed(); } catch (e) {} } try { o.adBreakDone && o.adBreakDone({ breakStatus: 'viewed' }); } catch (e) {} };
}
async function init() {
  if (get(K.noads, 0)) applyNoads();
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
  if (get(K.noads, 0)) applyNoads();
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
      onEvent: e => { end(); if (e && e.type === 'success') { if (kind === 'noads') applyNoads(); try { onDone && onDone(); } catch (x) {} } },
      onError: () => { end(); toast('결제가 완료되지 않았어요. 결제됐다면 다음 실행 때 자동으로 지급돼요.'); },
    });
  } catch (e) { end(); toast('결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
}
const DESC = {
  guide: ['📖', '탈출 공략집', '시설 7곳 미션 정답(금고 비밀번호·락커 번호)이 미션 창에 보이고, 단지 전체 지도가 처음부터 밝혀져요. 🔒 히든 엔딩 조건도 공개! 한 번 사면 계속 적용돼요.'],
  kit: ['🎒', '생존 키트 3회', () => `서치라이트·체력 +1·러닝화·배치도를 모두 챙기고 시작해요. 3판 동안 자동 적용. (남은 횟수 ${get(K.kit, 0)}회)`],
  rev: ['🎫', '부활권 3장', () => `잡혀도 광고 없이 그 자리에서 부활해요. (보유 ${get(K.rev, 0)}장)`],
  noads: ['✨', '광고 제거', '준비물·부활 보상을 광고 없이 바로 받아요. 한 번 사면 계속 적용돼요.'],
};
function shop(box) {
  if (!items.length) return;
  const card = k => { if (!items.some(x => kindOf(x) === k)) return ''; const [ic, n, d] = DESC[k]; const own = NONCON.includes(k) && !!get(K[k], 0);
    return `<div class="shopI" style="border-color:#ffc400"><span class="ic">${ic}</span><div><b>${n}</b><small>${typeof d === 'function' ? d() : d}</small></div>${own ? '<button disabled>보유 중 ✓</button>' : `<button data-buy="${k}">${price(k) || '구매'}</button>`}</div>`; };
  const h = card('guide') + card('kit') + card('rev') + card('noads');
  if (!h) return;
  box.insertAdjacentHTML('beforeend', `<h3 style="margin-top:16px;text-align:center">💎 프리미엄</h3>${h}<p class="small" style="text-align:center">결제는 토스에서 안전하게 진행돼요. 게임을 끝까지 즐기는 데 꼭 필요한 상품은 아니에요.</p>`);
  box.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => buy(b.dataset.buy, () => { toast(`${DESC[b.dataset.buy][0]} ${DESC[b.dataset.buy][1]} 구매 완료!`); beacon('iap_buy', b.dataset.buy); try { openTitleMenu('shop'); } catch (e) {} }));
}
window.IAPF = {
  guide: () => !!get(K.guide, 0),
  map: () => !!get(K.guide, 0),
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
