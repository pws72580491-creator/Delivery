// ╔══════════════════════════════════════════════════════════════╗
// ║  § 0  전역 상태 & 설정                                             ║
// ╚══════════════════════════════════════════════════════════════╝

'use strict';

// ─── Firebase 설정 (하드코딩 — 워크스페이스 ID만 입력하면 됨) ───
const FIREBASE_CONFIG = {
    apiKey: "AIzaSyD9AaPcjjI842XYEz6Man4tgzZmcoFdSHE",
    authDomain: "test-b1713.firebaseapp.com",
    databaseURL: "https://test-b1713-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "test-b1713",
    storageBucket: "test-b1713.firebasestorage.app",
    messagingSenderId: "96408145171",
    appId: "1:96408145171:web:30a300ff2f7b735d929ee6",
    measurementId: "G-LXQ1XZMV02"
};

// ─── 사용설명서 URL (GitHub raw 주소 — 직접 수정하세요) ───
// ★ v164: 기본은 앱과 같은 도메인의 ./manual.md(오프라인 열람 가능)를 먼저 읽고, 실패할 때만 이 주소로 폴백한다.
// 예: 'https://raw.githubusercontent.com/YOUR_ID/YOUR_REPO/main/manual.md'
const MANUAL_URL = 'https://raw.githubusercontent.com/pws72580491-creator/Delivery/main/manual.md';

// ─── 탭 순서 ───
const TAB_ORDER = ['dashboard','clients','unpaid','delivery','history','stock','settlement','backup','settings'];

// ─── 상태 ───
let clients    = _loadJSON('p_clients')   || _loadJSON('clients')   || [];
let orders     = (_loadJSON('p_orders') || _loadJSON('orders') || [])
    .map(o => {
        // ★ v164: 레거시 경량 저장 전표(_noItems)는 플래그를 유지한다.
        //   예전에는 여기서 플래그를 지워서, 품목이 비어 있는 전표를 업로드할 때 서버의 품목까지 덮어쓰는 사고가 가능했음.
        //   (업로드 경로는 _putOrderUpdate가 플래그를 보고 items 필드를 건드리지 않음)
        if (o._noItems) { o._noItems = true; }
        if (!Array.isArray(o.items)) o.items = [];
        else o.items = o.items.map(it => ({
            ...it,
            name: (it.name||'').trim(),
            total: it.total ?? (Number(it.qty)||0) * (Number(it.price)||0)  // ① it.total 복원
        }));
        return o;
    });
let prices     = _loadJSON('prices')      || {};

// 거래처 데이터 정규화 (외부 백업 호환)
clients = clients.map(c => {
    if (typeof c === 'string') return { id: _uid(), name: c, phone:'', address:'', note:'', createdAt: new Date().toISOString() };
    if (!c.id) c.id = _uid();
    c.id = String(c.id);                          // int id → string 타입 통일
    if (!c.note && c.memo) c.note = c.memo;       // 구버전 백업 호환 (memo → note)
    if (!c.note) c.note = '';
    // isHidden: 저장된 값 보존 (false면 목록에 표시, true면 숨겨짐)
    if (c.isHidden === undefined) c.isHidden = false;
    // ★ v150 fix: v147의 removedItems는 품목명 문자열만 저장해서 "언제 제거했는지" 정보가 없었고,
    // 그 결과 제거 이후 그 품목을 다시 납품해도 영원히 추천 목록에서 안 보이는 문제가 있었음
    // (신고 사례와 일치: "새롭게 추가해도 추가된 목록은 나타나지 않는다"). 문자열 항목을
    // {name, at} 형태로 1회 변환 — at을 "지금"으로 채워서, 이 시점 이후의 새 납품부터는
    // 다시 추천에 나타나게 된다(이전 납품 기록에 대해서만 계속 숨김 유지).
    if (Array.isArray(c.removedItems) && c.removedItems.some(r => typeof r === 'string')) {
        const now = new Date().toISOString();
        c.removedItems = c.removedItems.map(r => typeof r === 'string' ? { name: r, at: now } : r);
    }
    return c;
});

// 납품 데이터 정규화 (외부 백업 호환)
orders = orders.map(o => {
    if (!o.id) o.id = _uid();
    o.id = String(o.id);                           // int id → string 타입 통일 (clients와 동일)
    if (!o.clientName && o.client) o.clientName = o.client;
    if (o.clientId !== undefined) o.clientId = String(o.clientId); // int→string 타입 통일
    if (!o.clientId) {
        const found = clients.find(c => c.name === o.clientName);
        o.clientId = found ? found.id : '';
    } else {
        // clientId가 있으면 현재 거래처 이름과 다를 경우 자동 보정 (거래처명 변경 후 미반영 복구)
        const linked = clients.find(c => c.id === o.clientId);
        if (linked && linked.name !== o.clientName) {
            o.clientName = linked.name;
        }
    }
    o.total = Number(o.total ?? o.totalAmount ?? 0);
    if (!o.note && o.memo) o.note = o.memo;       // 구버전 백업 호환 (memo → note)
    if (!o.note) o.note = '';
    if (!o.isVoid) o.isVoid = false;              // isVoid 복원 (없으면 false)
    _inferReturnFlag(o);                          // ★ v164: 유실된 반품/회수 플래그 복구
    return o;
});

let tempGroups = [];
let editingClientId = null;

// ─── 재고 ───
let stockItems     = (_loadJSON('p_stock') || []).map(si => {
    if (!si) return null;
    const o = {
        // ★ v190p2: 외부 백업 JSON의 숫자 id가 들어와도 문자열로 통일 (stock.js의 id.replace 예외 방지)
        id: String(si.id || _uid()), name: (si.name || '').trim(), qty: Number(si.qty ?? 0),
        unit: si.unit || '개', low: Number(si.low ?? 10), danger: Number(si.danger ?? 3),
        note: si.note || '', log: Array.isArray(si.log) ? si.log : [],
        updatedAt: si.updatedAt || new Date().toISOString()
    };
    // ★ v173: lastCarryDate는 예전엔 여기서 버려져 앱을 켤 때마다 이월 재계산이 다시 돌았음.
    // ★ v184: 값이 없을 때 'undefined'를 넣던 것을 없앴다(undefined 필드가 업로드를 막는 원인 중 하나였음) + sortOrder(카드 순서) 보존.
    if (si.lastCarryDate) o.lastCarryDate = si.lastCarryDate;
    const _so = Number(si.sortOrder);
    if (si.sortOrder !== undefined && si.sortOrder !== null && si.sortOrder !== '' && isFinite(_so)) o.sortOrder = _so;
    return o;
}).filter(Boolean);
let stockSortMode  = 'name';
// 최초 실행(null) 또는 '1'이면 ON — 기본값 ON
let stockAutoDeduct = localStorage.getItem('stockAutoDeduct') !== '0';
let _adjType = 'in';

// ─── 성능 캐시 ───
// orders가 바뀔 때마다 invalidateOrdersCache()로 무효화
let _itemNamesCache    = null;  // 전체 품목명 Set → 정렬 배열
let _clientItemsCache  = null;  // clientId → [{name,price,date}]
let _clientStatsCache  = null;  // clientId/name → {count,total,unpaid,lastDate}
let _recentPricesCache = null;  // 품목명 → 최근 단가 배열 (getRecentPrices 캐시)

// ╔══════════════════════════════════════════════════════════════╗
// ║  § 1  유틸리티                                                   ║
// ╚══════════════════════════════════════════════════════════════╝

function _loadJSON(key) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch(e) { return null; }
}

function _uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}

function todayKST() {
    // 항상 UTC+9(KST) 기준 날짜 반환 — 기기 시간대와 무관하게 정확
    const d = new Date();
    return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ISO(UTC) 시각 → 한국 시간(KST) 날짜 'YYYY-MM-DD' (잘못된 값이면 '')
function kstDateOfIso(iso) {
    const t = Date.parse(iso);
    return isNaN(t) ? '' : new Date(t + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ★ v190p2: 'YYYY-MM-DD'의 요일(0=일 ~ 6=토)을 기기 시간대와 무관하게 계산
//   (new Date('YYYY-MM-DD').getDay()는 UTC 자정으로 해석돼 KST 외 기기에서 하루 밀렸음)
function kstDow(dateStr) {
    if (!dateStr) return 0;
    const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return 0;
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// 재고 이력 보관 기간(일). 오늘을 포함해 최근 N일의 이력만 보관하고 그 이전 이력은 삭제한다.
// ★ v186: 2일(어제·오늘) → 7일. 재고 이월 계산은 어제 기준이라 2일로도 충분했지만, 지난 며칠의 재고를 날짜별로 확인할 수 있게 늘렸다.
//   (이력은 재고 데이터와 함께 동기화되므로 늘리면 업로드되는 재고 데이터 크기도 함께 커진다)
const STOCK_LOG_KEEP_DAYS = 7;
// 재고 이력을 조회할 수 있는 가장 오래된 날짜 (오늘 포함 N일 → 오늘 기준 N-1일 전)
function stockLogMinDate() { return kstAddDays(todayKST(), -(STOCK_LOG_KEEP_DAYS - 1)); }

// ★ v173: 정리 기준을 '납품 날짜(date)'가 아니라 '기록된 시각(at, KST)'으로 한다.
//   예전엔 2일 넘은 날짜로 납품을 등록하면 그 이력이 만들자마자 지워졌는데, 재고 수량 보정(normStock)은
//   '가장 최근 이력의 after'를 기준으로 하므로 방금 차감한 수량이 다음 동기화 때 원래대로 되돌아갔다.
//   이력은 기록 순서(at)대로 오래된 것부터 지워야 '가장 최근 이력'이 항상 남는다.
function _trimLogByDate(log) {
    if (!Array.isArray(log)) return [];
    const minDate = stockLogMinDate();  // 최근 STOCK_LOG_KEEP_DAYS일(오늘 포함)만 유지
    return log.filter(l => {
        const d = (l.at ? kstDateOfIso(l.at) : '') || l.date || null;
        return d && d >= minDate;
    });
}

// KST 기준 현재 날짜+시각 반환
// dateStr: 'YYYY-MM-DD HH:MM' (화면 표시용)
// key:     'YYYY-MM-DDTHH-MM-SS' (Firebase 정렬키용, 특수문자 제거)

function nowKST() {
    const kstIso = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
    const dateStr = kstIso.slice(0, 16).replace('T', ' ');   // 'YYYY-MM-DD HH:MM'
    const key     = kstIso.slice(0, 19).replace(/[:.]/g, '-'); // 'YYYY-MM-DDTHH-MM-SS'
    return { dateStr, key };
}

// KST 날짜 문자열(YYYY-MM-DD)에 days를 더해 새 날짜 문자열 반환

function kstAddDays(dateStr, days) {
    // +09:00으로 파싱하면 UTC로 변환되므로, 다시 +9h 오프셋을 더해 KST 날짜 추출
    const utcMs = Date.parse(dateStr + 'T00:00:00+09:00') + days * 86400000;
    return new Date(utcMs + 9 * 3600000).toISOString().slice(0, 10);
}

// KST 기준으로 n개월 전 날짜 문자열 반환 (new Date() UTC 오프셋 버그 방지)
function _kstMonthsAgo(n) {
    let [y, m, d] = todayKST().split('-').map(Number);
    m -= n;
    while (m <= 0) { m += 12; y--; }
    const maxDay = new Date(y, m, 0).getDate();
    d = Math.min(d, maxDay);
    return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}

function fmt(n) {
    const v = Number(n);
    return isNaN(v) ? '0' : v.toLocaleString('ko-KR');
}

// 전표의 실제 수령액 반환 (할인 완납 시 paidAmount = 실수령액, total - discount)
// 완납이어도 할인이 있으면 paidAmount를 우선 사용
function _actualPaid(o) {
    if (!o.isPaid) {
        // ★ v189: 반품/회수 전표(total<0)가 결제 처리 전이면 수금은 0이다.
        //   예전엔 Math.min(total, 0) = total(음수)이 되어 '수금 −X'로 집계됐고, 그 결과 미수 = 매출 − 수금 이
        //   회수 금액만큼 오히려 늘어나(납품 70,000 − 회수 14,000인데 미수 70,000으로 표시) 회수가 미수에서 차감되지 않았다.
        //   (회수 금액은 이미 매출·미수에 음수로 들어가 있으므로 여기서 또 빼면 이중 반영)
        if (o.total < 0) return Math.max(o.total, Math.min(0, o.paidAmount || 0));
        return Math.min(o.total, o.paidAmount || 0);
    }
    // 할인 완납: paidAmount = 실수령액 (total보다 작음)
    if (o.discount > 0 && o.paidAmount != null) return o.paidAmount;
    return o.total;
}

// ★ v201: 혼합결제 상세(이체+현금) 합계가 실제 수금액(paidAmount)을 넘으면 비례 배분으로 맞춘다.
//   예) 이체 70,000 + 현금 30,000 = 100,000 전표의 총액을 90,000으로 줄여 수금액이 90,000으로 캡핑되면
//       이체 63,000 + 현금 27,000으로 비율을 유지해 맞춘다(합계가 수금액 이하면 그대로 두고 null 반환).
function _capMixedDetailToPaid(detail, paid) {
    if (!detail) return null;
    const t = Number(detail.transfer) || 0;
    const c = Number(detail.cash) || 0;
    const sum = t + c;
    const target = Number(paid) || 0;
    if (sum <= target) return null;
    if (target <= 0) return { transfer: 0, cash: 0 };
    const newCash = Math.min(target, Math.max(0, Math.round(target * c / sum)));
    const newTransfer = target - newCash;
    return { transfer: Math.max(0, newTransfer), cash: Math.max(0, newCash) };
}

// ★ v190p2: 전표 한 건의 남은 미수액 (청구액 − 실제 수금액)
//   청구액은 할인 완납 전표면 실청구액(total−discount), 그 외는 total.
//   반품/회수 전표(total<0)는 그대로 음수가 되어 같은 거래처의 미수금과 상쇄된다.
function _orderRemain(o) {
    const charge = (o.isPaid && o.discount > 0) ? (o.total - o.discount) : Number(o.total || 0);
    return charge - _actualPaid(o);
}

// ★ v190p2: 미수금 집계 공통 기준 (전 화면 통일)
//   전표별로 0 이상으로 자르지 않고 거래처별로 (청구액 − 수금액)을 모두 더한 뒤
//   마지막에 거래처 단위로만 0 이상으로 자른다 → 반품/회수가 같은 거래처의 미수금에서 정확히 상쇄되고,
//   한 거래처의 음수(차감 여력)가 다른 거래처의 미수금을 깎지 않는다. (대시보드 '미수금 현황'과 같은 기준)
//   ★ v195: 남이 대납한 전표(delegatedBy, 내가 대납한 _mySharedEntry 아님)는 내 미수금이 아니므로 제외하고,
//           내가 대납한 공유 전표(_mySharedEntry)는 내 매출·미수에 포함한다(내역·일보와 같은 기준).
function _clientUnpaidMap(list) {
    const m = {};
    for (const o of (list || [])) {
        if (o.isPaid) continue;        // 완납 전표는 미수 0 (모든 화면이 같은 기준)
        if (o.delegatedBy && !o._mySharedEntry) continue;   // 남이 대납한 전표는 내 미수금이 아님
        const remain = _orderRemain(o);
        if (!remain) continue;
        const key = _orderClientKey(o);
        m[key] = (m[key] || 0) + remain;
    }
    return m;
}

// 거래처 단위로 상쇄한 뒤 음수를 버린 미수금 합계
function _sumUnpaidByClient(list) {
    return Object.values(_clientUnpaidMap(list)).reduce((s, v) => s + Math.max(0, v), 0);
}

// ★ v195: 내 매출·미수 집계 공통 전표 목록 — 내역 탭·일보와 정확히 같은 기준.
//   내 전표(orders) + 내가 대납한 공유 전표(_sharedOrdersCache 중 _mySharedEntry / delegatedBy 없음).
//   남이 나에게 대납한 전표(orders의 delegatedBy, _mySharedEntry 없음)는 내 매출·미수가 아니므로 제외.
//   대시보드·정산·미수·배지·거래처 카드 합계가 모두 이 목록을 써서 화면 간 금액이 일치한다.
function _myAllOrders() {
    const shared = (typeof _sharedOrdersCache !== 'undefined' && Array.isArray(_sharedOrdersCache)) ? _sharedOrdersCache : [];
    return [...orders, ...shared].filter(o => o && (o._mySharedEntry || !o.delegatedBy));
}

// ★ v203: 거래처 이름 변경 별칭(로컬 전용) — 내 거래처 이름을 바꿔도 상대방 워크스페이스의 공유(대납) 전표 clientName은
//   옛 이름 그대로 남는다(상대방 거래처이므로 변경 금지, 서버 전송도 0건).
//   미수금·거래처 통계 집계 키(_orderClientKey)가 '거래처 id'와 '옛 이름'으로 갈라지지 않게,
//   옛 이름 → 내 거래처 id 매핑만 이 기기에 기억해 두고 집계할 때만 같은 거래처로 묶는다.
//   (서버로 보내지 않는 로컬 별칭 — 백업/동기화 대상 아님)
let _clientRenameAliases = (() => {
    try {
        const v = JSON.parse(localStorage.getItem('delivClientRenameAliases') || '{}');
        return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    } catch (e) { return {}; }
})();
function _saveClientRenameAliases() {
    try { localStorage.setItem('delivClientRenameAliases', JSON.stringify(_clientRenameAliases)); } catch (e) {}
}
// ★ v206: 별칭은 거래처 정보(c.aliases)에 저장해 동기화·백업에 함께 실린다. localStorage 값은 v205 기록 읽기용.
function _rememberClientRenameAlias(oldName, clientId) {
    const n = (oldName == null ? '' : String(oldName)).trim();
    if (!n) return;
    const now = new Date().toISOString();
    (Array.isArray(clients) ? clients : []).forEach(c => {
        const cur = Array.isArray(c.aliases) ? c.aliases : [];
        const mine = String(c.id) === String(clientId);
        if (cur.includes(n) === mine) return;
        c.aliases = mine ? [...cur, n] : cur.filter(x => x !== n);
        c.updatedAt = now;
    });
    if (clientId) _clientRenameAliases[n] = String(clientId);   // ★ v207: 이 기기의 사본
    else delete _clientRenameAliases[n];
    _saveClientRenameAliases();
}
function _clientRenameAliasId(name) {
    const n = (name == null ? '' : String(name)).trim();
    if (!n) return '';
    const c = (typeof clients !== 'undefined' && Array.isArray(clients))
        ? clients.find(cl => cl && Array.isArray(cl.aliases) && cl.aliases.includes(n)) : null;
    if (c) return String(c.id);
    return _clientRenameAliases[n] ? String(_clientRenameAliases[n]) : '';
}
// ★ v206: v205가 이 기기에만 저장한 별칭을 거래처 정보로 옮긴다 (동기화 연결 시에는 최초 수신 후에만)
function _migrateClientAliases() {
    if (localStorage.getItem('workspaceId') && !_initialLoadDone) return;
    // ★ v207: 구버전 기기·옛 백업이 지운 별칭만 복구. 다른 거래처로 옮겨진 별칭은 그대로 둔다.
    const old = Object.entries(_clientRenameAliases).filter(([n, id]) =>
        clients.some(c => String(c.id) === String(id)) && !clients.some(c => Array.isArray(c.aliases) && c.aliases.includes(n)));
    if (!old.length) return;
    old.forEach(([n, id]) => _rememberClientRenameAlias(n, id));
    saveData();
}

// ★ v195: 거래처 집계 키 — 내 전표(clientId 있음)와 내가 대납한 공유 전표(clientId 없음)를 같은 거래처로 묶는다.
//   clientId가 없으면 같은 이름의 거래처 id로 보정하고, 그래도 없으면 이름을 쓴다.
// ★ v203: 이름을 바꾼 내 거래처의 옛 이름으로 남아 있는 공유 전표는 로컬 별칭으로 같은 거래처 id에 묶는다.
// ★ v205: 옛 이름에 대한 별칭이 있으면 같은 이름의 새 거래처보다 별칭을 우선한다 — 개명한 거래처의 옛 이름과
//   같은 이름으로 새 거래처를 만들어도, 옛 이름 그대로 남은 공유(대납) 전표는 원래(개명한) 거래처에 묶인다.
//   (내 전표는 clientId가 있으므로 이 분기와 무관 — 새 거래처에 납품한 내 전표는 새 거래처 id 그대로 집계된다.)
function _orderClientKey(o) {
    if (o.clientId) return o.clientId;
    const _cl = (typeof clients !== 'undefined' && Array.isArray(clients)) ? clients : [];
    const aliasId = (typeof _clientRenameAliasId === 'function') ? _clientRenameAliasId(o.clientName) : '';
    if (aliasId && _cl.some(cl => cl.id === aliasId)) return aliasId;
    const c = _cl.find(cl => cl.name === o.clientName);
    if (c) return c.id;
    return (o.clientName || '');
}

// ★ v205: 거래처 이름(현재 이름 또는 옛 이름) → 내 거래처 id. 현재 이름이 있으면 그 거래처, 없으면 옛 이름 별칭.
function _clientLookupId(name) {
    const n = (name == null ? '' : String(name)).trim();
    if (!n) return '';
    const _cl = (typeof clients !== 'undefined' && Array.isArray(clients)) ? clients : [];
    const c = _cl.find(cl => cl && cl.name === n);
    if (c) return c.id;
    const aliasId = (typeof _clientRenameAliasId === 'function') ? _clientRenameAliasId(n) : '';
    return (aliasId && _cl.some(cl => cl.id === aliasId)) ? aliasId : '';
}

// ★ v205: 거래처 집계 키에 해당하는 표시 이름 — clients의 현재 이름을 우선하고, 없으면 fallback
function _clientDisplayName(key, fallback) {
    const _cl = (typeof clients !== 'undefined' && Array.isArray(clients)) ? clients : [];
    const c = _cl.find(cl => cl && cl.id === key);
    if (c && c.name) return c.name;
    return fallback || key || '(없음)';
}

// ★ v205: 해당 거래처 id로 개명되기 전 옛 이름들(로컬 별칭) — 공유 서버 조회에 함께 쓴다
function _clientAliasNames(clientId) {
    const id = (clientId == null ? '' : String(clientId));
    if (!id) return [];
    const c = clients.find(cl => cl && String(cl.id) === id);
    const local = Object.keys(_clientRenameAliases || {}).filter(n => String(_clientRenameAliases[n]) === id);
    return [...new Set([...((c && c.aliases) || []), ...local])];
}

// ★ v205: 전표가 거래처 이름(화면에서 누른 현재 이름, 또는 옛 이름)에 해당하는지 — 개명 별칭이 걸린 공유(대납) 전표도
//   같은 거래처로 본다. 현재 거래처가 있으면 그 id와 집계 키를 비교하고, 없으면 별칭 id → 이름 순으로 비교한다.
function _orderMatchesClientName(o, name) {
    if (!o) return false;
    const n = (name == null ? '' : String(name)).trim();
    if (!n) return false;
    const key = _orderClientKey(o);
    const cid = _clientLookupId(n);
    if (cid) return key === cid;
    return key === n || o.clientName === name || (o.clientName != null && String(o.clientName).trim() === n);
}

// 안정적 hash: 객체 키 삽입 순서에 무관하게 동일한 결과 보장
function dataHash(v) {
    return JSON.stringify(v, (_, val) =>
        (val && typeof val === 'object' && !Array.isArray(val))
            ? Object.keys(val).sort().reduce((acc, k) => { acc[k] = val[k]; return acc; }, {})
            : val
    );
}

function toArray(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    return Object.values(v);
}

function debounce(fn, ms) {
    let t;
    const f = (...a) => { clearTimeout(t); t = setTimeout(()=>fn(...a), ms); };
    f.cancel = () => { clearTimeout(t); t = null; };
    return f;
}

// ★ v106 fix: Firebase Promise 타임아웃 래퍼
// 백그라운드 복귀 직후 소켓이 죽어있는 상태에서 .once()/.update() 호출 시
// 응답이 영원히 오지 않아 Promise가 멈추는 경우가 있음 → 일정 시간 후 강제로 reject
function _withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`[timeout] ${label || 'firebase op'} (${ms}ms)`));
        }, ms);
        promise.then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); }
        );
    });
}

// ★ v182: Firebase는 undefined·NaN·Infinity가 하나라도 섞인 데이터를 올리면 update()가 '즉시 예외'를 던진다.
//   이 예외는 Promise 체인 밖에서 발생해 .catch가 받지 못했고, 동기화 표시가 "동기화 중…"에 멈추며
//   _syncGuard(업로드 잠금)가 풀리지 않아 그 뒤의 모든 업로드가 막혔다(재고 탭에서 자주 발생).
//   업로드 직전에 문제 값을 찾아 진단 로그에 경로를 남기고, 해당 값을 제거(undefined)/비움(NaN→null)한 사본을 올린다.
function _fbFindBad(v, path) {
    if (v === undefined) return path || '(root)';
    if (typeof v === 'number' && !isFinite(v)) return path || '(root)';
    if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) {
            const r = _fbFindBad(v[k], path + '/' + k);
            if (r) return r;
        }
    }
    return null;
}
function _fbSanitize(payload, label) {
    let bad = null;
    try { bad = _fbFindBad(payload, ''); } catch (e) { bad = null; }
    if (!bad) return payload;
    try { diagLog('⚠️ 업로드 데이터 보정', `${label || ''} ${bad} — undefined/NaN 값을 제거하고 업로드`); } catch (e) {}
    console.warn('[업로드 데이터 보정]', label, bad);
    return JSON.parse(JSON.stringify(payload)); // undefined는 제거, NaN/Infinity는 null(=필드 없음)
}

// ★ v108: 동기화 진단 로그
// 백그라운드 복귀 후 동기화 오류 등이 발생하는 원인을 사용자가 직접 들여다볼 수 있도록
// 핵심 동기화 이벤트(연결 상태 전환, 가드 설정/해제, 타임아웃 등)를 시각과 함께 남김.
// 개인정보(거래처명·금액 등)는 절대 기록하지 않고 상태 전환 이벤트만 기록.
const _DIAG_LOG_KEY = 'syncDiagLog';
const _DIAG_LOG_MAX = 300;
let _diagLog = [];
(function _loadDiagLog() {
    try {
        const raw = localStorage.getItem(_DIAG_LOG_KEY);
        if (raw) _diagLog = JSON.parse(raw) || [];
    } catch (e) { _diagLog = []; }
})();
let _diagLogSaveTimer = null;
function _diagLogPersist() {
    clearTimeout(_diagLogSaveTimer);
    _diagLogSaveTimer = setTimeout(() => {
        try { localStorage.setItem(_DIAG_LOG_KEY, JSON.stringify(_diagLog)); } catch (e) { /* 용량 초과 시 무시 */ }
    }, 500);
}
function diagLog(event, detail) {
    const t = new Date();
    const hh = String(t.getHours()).padStart(2,'0');
    const mm = String(t.getMinutes()).padStart(2,'0');
    const ss = String(t.getSeconds()).padStart(2,'0');
    _diagLog.push({ t: `${t.getMonth()+1}/${t.getDate()} ${hh}:${mm}:${ss}`, event, detail: detail || '' });
    if (_diagLog.length > _DIAG_LOG_MAX) _diagLog.splice(0, _diagLog.length - _DIAG_LOG_MAX);
    _diagLogPersist();
}
function diagLogText() {
    if (!_diagLog.length) return '(기록된 로그가 없습니다)';
    return _diagLog.map(l => `[${l.t}] ${l.event}${l.detail ? ' — ' + l.detail : ''}`).join('\n');
}
function diagLogClear() {
    _diagLog = [];
    try { localStorage.removeItem(_DIAG_LOG_KEY); } catch(e) {}
}

// ─── HTML 이스케이프 (XSS 방지) ───

function escapeHtml(str) {
    if (!str && str !== 0) return '';
    return String(str)
        .replace(/&/g,'&amp;')
        .replace(/</g,'&lt;')
        .replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;')
        .replace(/'/g,'&#39;');
}

// onclick 속성 내 작은따옴표+큰따옴표 이스케이프

function escapeAttr(str) {
    // ★ v195 fix: & 를 먼저 이스케이프한다 — 예전엔 & 를 그대로 두어, 데이터에 '&#39;' 같은 HTML 엔티티가
    //   들어 있으면 속성 파싱 때 ' 로 복원되어 따옴표/JS 문자열을 빠져나갈 수 있었다(공유 거래처 이름 등).
    return String(str||'').replace(/&/g,'&amp;').replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;');
}

// 메모 중요도(1=낮음 2=보통 3=높음) — class 속성에 그대로 꽂아 넣는 값이라
// 손상되거나 조작된 백업 데이터가 들어와도 1/2/3 외의 값은 절대 통과시키지 않음
function memoPriorityLevel(o) {
    const p = Number(o && o.notePriority);
    return (p === 1 || p === 3) ? p : 2;
}

// ★ v130 fix: 결제/미수복귀 처리 후 renderOrders·renderDashboard·... ·showClientStatement를
// 한 줄에 순서대로 그냥 호출하던 곳이 13군데 있었는데, 그 중 아무거나 하나라도 예외를 던지면
// 그 뒤에 나오는 함수(특히 현재 열려있는 명세표 갱신)는 아예 실행조차 안 됨 — 데이터는
// 이미 바뀌었는데 화면만 안 바뀐 것처럼 보이는 원인이 됨. 하나씩 독립적으로 실행해서
// 하나가 실패해도 나머지는 계속 갱신되도록 보장.
function _safeRefresh(...fns) {
    fns.forEach(fn => {
        try { fn(); } catch (e) { console.error('[화면 갱신 실패]', fn && fn.name || '(익명)', e); }
    });
}

// 초성 검색
const CHO = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

function extractChosung(str) {
    return [...str].map(c => {
        const code = c.charCodeAt(0) - 44032;
        return code>=0 && code<11172 ? CHO[Math.floor(code/588)] : c;
    }).join('');
}

function matchSearch(target, q) {
    if (!q) return true;
    const t = target.toLowerCase(), query = q.toLowerCase();
    // 일반 문자열 포함 검색
    if (t.includes(query)) return true;
    // 초성 검색: 쿼리가 순수 자음(초성)으로만 이루어진 경우에만 적용
    // 예) 'ㅂㄹ' → 초성 검색 O / '벨렘' → 일반 검색만 O (초성 혼합 방지)
    const isChoOnly = /^[ㄱ-ㅎ]+$/.test(q);
    if (isChoOnly) {
        const tCho = extractChosung(target);
        if (tCho.includes(q)) return true;
    }
    return false;
}

// ─── 함수 래퍼 (monkey-patch 안전화) ───
// fn이 존재하는 함수일 때만 래핑 → 정의 순서 무관하게 안전
function _safeWrap(fn, extra) {
    if (typeof fn !== 'function') { console.warn('_safeWrap: 대상 함수를 찾을 수 없습니다'); return fn || (() => {}); }
    return function(...args) { const r = fn.apply(this, args); extra.apply(this, args); return r; };
}

// ─── 커스텀 confirm 다이얼로그 (Promise 기반) ───
// 사용법: if (!await customConfirm('삭제할까요?')) return;
// okLabel: 확인 버튼 텍스트 / okClass: 버튼 CSS 클래스 (btn-danger|btn-primary)
// ★ v192p2: 확인/취소 버튼을 누르지 않고 뒤로가기(popstate)·오버레이 클릭·closeModal 등
//   다른 경로로 창이 닫혀도 Promise가 영원히 대기 상태로 남지 않도록 '취소(false)' 처리 핸들러를 등록해 둔다.
let _cancelPendingCustomConfirm = null;   // 대기 중인 customConfirm이 있으면 취소(false)로 정리하는 함수
function _cancelCustomConfirmIfPending() {
    const cancel = _cancelPendingCustomConfirm;
    _cancelPendingCustomConfirm = null;
    if (typeof cancel === 'function') { try { cancel(); } catch (e) {} return true; }
    return false;
}
function customConfirm(msg, okLabel = '확인', okClass = 'btn-danger') {
    return new Promise(resolve => {
        const modal     = document.getElementById('customConfirmModal');
        const msgEl     = document.getElementById('customConfirmMsg');
        const okBtn     = document.getElementById('customConfirmOkBtn');
        const cancelBtn = document.getElementById('customConfirmCancelBtn');
        if (!modal) { resolve(window.confirm(msg)); return; } // fallback
        // 이전에 남아 있던 확인창이 있으면 취소로 정리
        _cancelCustomConfirmIfPending();
        msgEl.textContent = msg;
        okBtn.textContent = okLabel;
        okBtn.className   = `btn ${okClass}`;
        okBtn.style.flex  = '2';
        let _settled = false;
        const cleanup = (val) => {
            if (_settled) return;
            _settled = true;
            if (_cancelPendingCustomConfirm === cancelByBack) _cancelPendingCustomConfirm = null;
            closeModal('customConfirmModal');
            resolve(val);
        };
        const cancelByBack = () => cleanup(false);
        _cancelPendingCustomConfirm = cancelByBack;
        okBtn.onclick     = () => cleanup(true);
        cancelBtn.onclick = () => cleanup(false);
        openModal('customConfirmModal');
    });
}

// ─── 로컬 저장 (스마트 모드) ───
// Firebase 연결 중이거나 워크스페이스 ID가 설정된 경우: 경량 저장 (용량 최소화)
// 순수 오프라인(워크스페이스 ID 없음): 전체 저장
// Firebase 업로드(debouncedSync)는 항상 전체 데이터 사용 (별도 경로)

// ╔══════════════════════════════════════════════════════════════╗
// ║  § 2  성능 캐시 빌드                                               ║
// ╚══════════════════════════════════════════════════════════════╝

function invalidateOrdersCache() {
    _itemNamesCache    = null;
    _clientItemsCache  = null;
    _clientStatsCache  = null;
    _recentPricesCache = null;
}

// ★ fix: sync.js removeSharedWs에서 호출 — clients 캐시만 선택 무효화
function invalidateClientsCache() {
    _clientStatsCache = null;
    _clientItemsCache = null;
}

function _buildClientStatsCache() {
    if (_clientStatsCache) return _clientStatsCache;
    const m = {};
    // ★ v195: 내가 대납한 공유 전표도 내 매출·미수에 포함(대시보드·미수·내역과 같은 기준)
    for (const o of _myAllOrders()) {
        const key = _orderClientKey(o);
        if (!m[key]) m[key] = { count:0, total:0, unpaid:0, lastDate:'' };
        m[key].count++;
        // ★ v123 fix: 할인 완납 전표는 실청구액(total-discount)으로 집계 — 원래 raw total을 그대로 더해
        // 거래처 카드의 "총 매출" 표시가 할인분만큼 부풀려 보이던 문제 (settlement.js 미수 집계 버그와 동일 원인)
        m[key].total += (o.isPaid && o.discount > 0) ? (o.total - o.discount) : o.total;
        // ★ v190p2: 전표별 0-클램프 대신 거래처 단위로 합산(반품/회수 상쇄) — 아래에서 마지막에 한 번만 음수를 자른다
        if (!o.isPaid) m[key].unpaid += _orderRemain(o);
        if (o.date > m[key].lastDate) m[key].lastDate = o.date;
    }
    // 거래처별 합산이 끝난 뒤 최종값만 0 이상으로 보정 (core/dashboard와 같은 기준)
    for (const k in m) if (m[k].unpaid < 0) m[k].unpaid = 0;
    _clientStatsCache = m;
    return m;
}

function _buildItemNamesCache() {
    if (_itemNamesCache) return _itemNamesCache;
    const all = new Set();
    for (const o of orders) for (const it of (o.items||[])) if (it.name) all.add(it.name);
    _itemNamesCache = [...all].sort();
    return _itemNamesCache;
}

function _buildClientItemsCache() {
    if (_clientItemsCache) return _clientItemsCache;
    // clientId → 날짜 내림차순으로 품목명 첫 등장만 수집
    // clientId 없는 전표는 clientName을 fallback 키로 사용
    const tmp = {}; // key → [{name,price,date,createdAt}]
    // ★ v151 fix: date만으로 정렬하면 같은 날짜에 같은 품목이 두 번 납품된 경우(드물지 않음 —
    // deliveryDate 기본값이 항상 "오늘"이라 하루에 여러 건 등록이 흔함) 동률 처리 순서가 배열
    // 원래 순서(먼저 등록된 건)로 고정되어, v150의 "제거 이후 재납품 시 추천 복귀" 로직이 같은
    // 날짜 재납품에서는 무력화될 수 있었음. date가 같으면 createdAt(실제 등록 시각)으로 한 번
    // 더 정렬해 진짜 최신 항목이 "첫 등장"으로 채택되도록 보강.
    const sorted = [...orders].sort((a,b) => {
        const d = (b.date||"").localeCompare(a.date||"");
        return d !== 0 ? d : (b.createdAt||"").localeCompare(a.createdAt||"");
    });
    for (const o of sorted) {
        const cid = o.clientId || ('name:' + (o.clientName || ''));
        if (!cid) continue;
        if (!tmp[cid]) tmp[cid] = { seen:{}, list:[] };
        for (const it of (o.items||[])) {
            if (!tmp[cid].seen[it.name]) {
                tmp[cid].seen[it.name] = true;
                tmp[cid].list.push({ name:it.name, price:it.price, date:o.date, createdAt:o.createdAt||'' });
            }
        }
    }
    _clientItemsCache = {};
    // ★ v124 fix: 거래처당 10개로 캐시가 잘려있어, 품목 종류가 10개를 넘는 거래처는
    // 11번째 이후 품목이 "최근 품목" 칩과 "이 거래처 최근 단가" 자동완성 둘 다에서 영구히 안 보였음.
    // → 30개로 상향 (cis-chips는 flex-wrap이라 늘어나도 레이아웃 안전, 잘림 없음)
    // ★ v146→v150 fix: 거래처별로 "제거" 처리한 품목(client.removedItems)은 추천 목록에서 제외.
    // v147까지는 이름만 보고 영구히 걸러서, 제거 후 그 품목을 다시 납품해도 평생 추천에 안 뜨는
    // 문제가 있었음("새로 추가해도 안 보인다" 신고와 일치). v150부터는 제거 시각(at)을 같이 저장해서,
    // 그 시각 "이후"에 새로 납품된 적이 있으면(createdAt이 at보다 뒤) 다시 정상적으로 노출된다.
    for (const cid in tmp) {
        const c = clients.find(cl => cl.id === cid);
        const removedList = (c && Array.isArray(c.removedItems) && c.removedItems.length) ? c.removedItems : null;
        const list = removedList ? tmp[cid].list.filter(it => {
            const rec = removedList.find(r => (typeof r === 'string' ? r : r.name) === it.name);
            if (!rec) return true;                    // 제거 이력 없음 → 노출
            const removedAt = typeof rec === 'string' ? null : rec.at;
            if (!removedAt) return false;               // 시각 정보 없는 구버전 잔여 항목 → 안전하게 계속 숨김
            return !!(it.createdAt && it.createdAt > removedAt); // 제거 이후 재납품 있으면 다시 노출
        }) : tmp[cid].list;
        _clientItemsCache[cid] = list.slice(0, 30);
    }
    return _clientItemsCache;
}

let histPayFilter = 'all';
let histSortMode  = 'date'; // 'date' | 'client' | 'recent'
let settleFilter  = 'all';
let settleListVisible = false;  // 기본값 숨기기
let settleUnit = 'monthly'; // 'monthly' | 'daily' | 'quarterly'
let clientListVisible = false;  // 기본값 숨기기 (복구/동기화 후 즉시 반영)
let showHiddenClients = false; // 숨긴 거래처 포함 표시 여부


// Firebase
let workspaceRef = null;
let isConnected  = false;
// ★ v120: 리스너 중복 등록 방지 — 핸들러 참조 보관
let _connectedRef     = null;  // .info/connected ref
let _connectedHandler = null;  // .info/connected 핸들러
let _workspaceHandler = null;  // workspaceRef value 핸들러
let _initialLoadDone = false;  // 전역 선언 — _fbValueHandler에서 접근 가능
// ★ v191p2: 워크스페이스가 있는데 서버 초기 스냅샷(.get)을 한 번도 받지 못한 상태.
//   _initialLoadDone은 리스너를 살리려고 실패해도 true로 두지만, 이 값이 true인 동안은
//   로컬 전표가 경량본(완납 3개월 초과 제외)이므로 '전체 로드 완료'로 판정하면 안 된다
//   (그 상태의 백업이 partial:false로 기록돼 옛 전표가 빠진 파일이 정상 백업처럼 보였음).
let _initialLoadFailed = false;
const SESSION_ID = Math.random().toString(36).slice(2);
let lastHash = { clients:'', orders:'', prices:'', stock:'' };

// ★ v190: 업로드용 version 증가 + 실패 시 원복 — debouncedSync(storage.js)·flushSync(app.js) 공통.
//   version은 "마지막으로 본 version보다 항상 크게" 올린다(v180: 기기 시계 차이로 다른 기기가 내 변경을
//   낡은 데이터로 무시하지 않도록). 반환한 함수를 업로드 실패/중단 시 호출하면 직전 값으로 되돌아가고,
//   실패한 시도의 version이 남아 다른 기기의 정상 변경이 무시되는 일을 막는다(v164).
function _bumpWsVersion(updates) {
    updates.version = Math.max(Date.now(), (parseInt(localStorage.getItem('ws_version') || '0', 10) || 0) + 1);
    const prevVer = localStorage.getItem('ws_version');
    localStorage.setItem('ws_version', String(updates.version));
    return () => {
        if (localStorage.getItem('ws_version') !== String(updates.version)) return; // 그 사이 다른 업로드가 갱신했으면 건드리지 않음
        if (prevVer === null) localStorage.removeItem('ws_version'); else localStorage.setItem('ws_version', prevVer);
    };
}

// ★ v190: 업로드 실패/중단 시 lastHash 되돌리기 — 다음 saveData/동기화가 같은 변경을 다시 올리게 한다.
//   debouncedSync·flushSync 공통 (updates에 담긴 항목만 되돌린다).
// ★ v191: 빈 목록은 null(=노드 삭제)로 올라가므로 truthy 검사 대신 키 존재로 판단한다.
function _rollbackSyncHashes(updates, ordersChanged) {
    if ('clients' in updates)    lastHash.clients = '';
    if (ordersChanged)           lastHash.orders  = '';
    if ('prices' in updates)     lastHash.prices  = '';
    if ('stockItems' in updates) lastHash.stock   = '';
}

// ★ v191: Firebase RTDB는 빈 배열([])을 저장하지 않는다(경로가 사라짐).
//   그래서 '전부 지웠다'는 사실이 다른 기기에 전달되지 않아, 지운 거래처·재고가 그 기기에 그대로 남고
//   그 기기가 다시 올리면 서버에 되살아났다. → 목록이 비면 노드를 지우면서 '지운 시각' 표시를 함께 남긴다.
//   (새 기기 첫 실행처럼 '아직 받은 적 없음'과 구분하기 위해 표시가 있을 때만 삭제로 해석한다)
function _applyEmptyListMarkers(updates, nowIso) {
    const ts = nowIso || new Date().toISOString();
    if ('clients' in updates) {
        if (!(updates.clients || []).length) { updates.clients = null; updates.clientsClearedAt = ts; }
        else                                 { updates.clientsClearedAt = null; }
    }
    if ('stockItems' in updates) {
        if (!(updates.stockItems || []).length) { updates.stockItems = null; updates.stockClearedAt = ts; }
        else                                    { updates.stockClearedAt = null; }
    }
    return updates;
}

// ★ v164: 백업 저장 위치 — 실시간 리스너 대상(workspaces/{id}) 밖에 둔다. (backup.js, sync.js 공용)
const BACKUP_NODE_SUFFIX = '__backups';

// ─── Delta sync 트래킹 ───
// 변경된 order id만 추적 → debouncedSync에서 건별 업로드 (payload 최소화)
const _dirtyOrders   = new Set(); // 변경/추가된 order id
const _deletedOrders = new Set(); // 삭제된 order id

// ★ v191: 오프라인에서 남긴 수정·삭제 표시를 localStorage에 남긴다.
//   예전엔 메모리 Set뿐이라 앱을 닫는 순간 사라졌고, 오프라인에서 지운 전표가 다음 실행 때
//   서버에서 되살아났다(미수·재고가 함께 틀어짐). 업로드가 실제로 성공한 뒤에만 지운다.
const _DIRTY_ORDERS_KEY   = 'p_dirty_orders';
const _DELETED_ORDERS_KEY = 'p_deleted_orders';
function _persistOrderDelta() {
    try {
        localStorage.setItem(_DIRTY_ORDERS_KEY,   JSON.stringify([..._dirtyOrders]));
        localStorage.setItem(_DELETED_ORDERS_KEY, JSON.stringify([..._deletedOrders]));
    } catch (e) { /* 저장공간 부족 시에도 동기화는 계속 진행 */ }
}
function _restoreOrderDelta() {
    try {
        const d = JSON.parse(localStorage.getItem(_DIRTY_ORDERS_KEY)   || '[]');
        const x = JSON.parse(localStorage.getItem(_DELETED_ORDERS_KEY) || '[]');
        (Array.isArray(d) ? d : []).forEach(id => _dirtyOrders.add(String(id)));
        (Array.isArray(x) ? x : []).forEach(id => _deletedOrders.add(String(id)));
        // 같은 id가 양쪽에 있으면 삭제 표시를 우선한다
        _deletedOrders.forEach(id => _dirtyOrders.delete(id));
    } catch (e) { /* 손상된 값은 무시 */ }
}
_restoreOrderDelta();
function _markDirtyOrder(id) {
    _dirtyOrders.add(String(id));
    _deletedOrders.delete(String(id));
    // ★ 수정 전표 updatedAt 자동 갱신 (Firebase 충돌 판단 기준)
    const o = orders.find(x => String(x.id) === String(id));
    if (o && !o._skipUpdatedAt) o.updatedAt = new Date().toISOString();
    _persistOrderDelta();
}
function _markDeletedOrder(id) { _deletedOrders.add(String(id)); _dirtyOrders.delete(String(id)); _persistOrderDelta(); }
function _clearOrderDelta()    { _dirtyOrders.clear(); _deletedOrders.clear(); _persistOrderDelta(); }

// ★ v164: 업로드가 성공한 시점의 스냅샷만 제거 — 업로드 중 새로 생긴 변경(dirty)은 지우지 않는다.
//   예전엔 성공 후 _clearOrderDelta()로 전부 지워서, 업로드 진행 중에 편집한 전표가 다음 동기화까지 누락될 수 있었음.
//   같은 전표를 업로드 도중 다시 고친 경우(updatedAt이 달라짐)에도 dirty를 유지한다.
function _takeOrderDeltaSnapshot() {
    const stamps = new Map();
    _dirtyOrders.forEach(id => {
        const o = orders.find(x => String(x.id) === id);
        stamps.set(id, o ? (o.updatedAt || '') : null);
    });
    return { dirty: new Set(_dirtyOrders), deleted: new Set(_deletedOrders), stamps };
}
function _releaseOrderDeltaSnapshot(snap) {
    if (!snap) return;
    snap.dirty.forEach(id => {
        const o = orders.find(x => String(x.id) === id);
        const cur = o ? (o.updatedAt || '') : null;
        if (cur === snap.stamps.get(id)) _dirtyOrders.delete(id);
    });
    snap.deleted.forEach(id => _deletedOrders.delete(id)); // 삭제 후 같은 id가 다시 생기면 _markDirtyOrder가 이미 deleted에서 뺐음
    _persistOrderDelta(); // ★ v191: 실제 업로드가 끝난 시점의 추적 상태를 저장
}

// ★ v164: 반품/회수 전표 플래그 복구
//   v105~v163의 _minifyOrder가 isReturn을 저장 대상에서 빠뜨려, 저장·동기화 때마다 플래그가 사라졌음.
//   반품 전표는 total<0 이고 품목 수량이 전부 음수이므로 그 특징으로 되살린다.
function _inferReturnFlag(o) {
    if (!o || o.isReturn) return o;
    if (Number(o.total) < 0) {
        const items = Array.isArray(o.items) ? o.items : [];
        if (!items.length || items.every(it => Number(it.qty) < 0)) o.isReturn = true;
    }
    return o;
}

// ★ v164: 'YYYY-MM-DDTHH:MM'(Z 없음, _compactTs 결과)도 UTC로 해석 — Z가 없으면 기기 로컬(KST)로 읽혀 9시간 어긋남
function _parseTs(ts) {
    if (!ts) return 0;
    // ★ v190p2: ServerValue.TIMESTAMP(숫자 ms)나 숫자 문자열도 정상 해석 (예전엔 0으로 처리돼 최신 여부 판단이 흐려졌음)
    if (typeof ts === 'number' || /^\d{10,}$/.test(String(ts))) {
        let n = Number(ts);
        if (!isFinite(n)) return 0;
        if (n < 1e11) n *= 1000; // 초 단위(10자리)로 들어온 경우
        const d = new Date(n);
        return isNaN(d.getTime()) ? 0 : d.getTime();
    }
    let s = String(ts);
    if (s.length === 10) s += 'T00:00:00Z';
    else if (!/(?:Z|[+-]\d\d:?\d\d)$/.test(s)) s += 'Z';
    const t = Date.parse(s);
    return isNaN(t) ? 0 : t;
}

// ★ v164: 같은 id가 두 번 들어온 경우(예전 복원 기능이 남긴 인덱스 키 잔재 등) 최신 하나만 남긴다
function _dedupeOrdersById(list) {
    const m = new Map();
    for (const o of list) {
        const id = String(o.id);
        const prev = m.get(id);
        if (!prev || String(o.updatedAt || '') >= String(prev.updatedAt || '')) m.set(id, o);
    }
    return m.size === list.length ? list : [...m.values()];
}
function _orderListFromFb(raw) {
    return _dedupeOrdersById(toArray(raw).map(_normOrderFromFb));
}

// ★ v164: 서버 스냅샷으로 orders를 교체하기 직전에, 아직 업로드되지 않은 로컬 변경(dirty/deleted)을 다시 얹는다.
//   예전엔 다른 기기의 변경이 도착하면 오프라인에서 만든 전표가 통째로 사라질 수 있었음.
function _overlayPendingOrders(list) {
    if (!_dirtyOrders.size && !_deletedOrders.size) return list;
    const out = list.filter(o => !_deletedOrders.has(String(o.id)));
    const idx = new Map(out.map((o, i) => [String(o.id), i]));
    for (const id of _dirtyOrders) {
        const local = orders.find(x => String(x.id) === id);
        if (!local) continue;
        let o2 = local;
        const srv = idx.has(id) ? out[idx.get(id)] : null;
        // 레거시 경량 전표(품목 없음)가 서버의 완전한 전표를 덮지 않도록 품목은 서버 것을 유지
        if (srv && local._noItems && !(local.items || []).length && (srv.items || []).length) {
            o2 = { ...local, items: srv.items };
            delete o2._noItems;
        }
        if (idx.has(id)) out[idx.get(id)] = o2; else { idx.set(id, out.length); out.push(o2); }
    }
    return out;
}

// ─── 동기화 가드 플래그 ───
// _syncGuard: debouncedSync 업로드가 진행 중일 때 true
//   → 리스너가 업로드 응답 echo를 받아 로컬 데이터를 덮어쓰는 것을 차단
let _syncGuard = false;
let _syncGuardSetAt = 0;     // ★ v106 fix: _syncGuard=true로 전환된 시각 (워치독이 박제 감지에 사용)
// ★ v201: flushSync 진행 중에 들어온 동기화 요청(debouncedSync) 표시.
//   flushSync와 debouncedSync가 동시에 업로드하면 오래된 스냅샷이 나중에 서버를 덮어쓸 수 있어, 진행 중인 debouncedSync는
//   건너뛰고 이 표시를 남겼다가 flushSync가 끝나면 다시 예약한다.
let _pendingSyncAfterFlush = false;
let _intentionalDisconnect = false; // ★ v110: _goOfflineForBackground()의 의도된 goOffline 여부 (오류 표시 오인 방지)
let _errorGraceTimer = null; // ★ v144: 소켓 끊김 감지 후 바로 🔴 표시하지 않고 유예시간(15초) 동안 🟡 재연결 중으로 표시 — 그 안에 복구되면 🔴 노출 안 됨
// ★ v199: 업로드(_syncGuard·flushSync) 중 도착한 타기기 변경 표시.
//   업로드 시작 때 _bumpWsVersion으로 ws_version을 미리 올려 두기 때문에, 그 사이 도착한 타기기 스냅샷은
//   version 검사(오래된 데이터)로 버려지거나 _pendingFbSnap에 담겼다가 업로드 후 version 검사에 다시 걸려 사라졌다.
//   → 도착 사실만 남겨 두고, 업로드가 끝나면 서버 최신본을 다시 받아(workspaceRef.get) 반영한다.
let _pendingRemoteRefetch = false;
let _pendingRemoteRetry = 0;   // 서버 재조회 실패 시 자동 재시도 횟수(성공하면 0으로 복귀)
let _rtPollTimer   = null;   // 실시간 폴링 백업 타이머
// _connectGuard: _doConnect의 초기 .get() 처리가 완료되기 전 true
//   → .on() 리스너가 먼저 실행되는 레이스 컨디션 방지
let _connectGuard = false;

// ─── Firebase 데이터 정규화 헬퍼 ───
// Firebase에서 받은 raw 데이터를 앱 내부 포맷으로 변환 (4곳 공통 사용)
// ★ v191: 서버 수신 시 항목 단위 병합 — 한 기기의 변경이 다른 기기의 동시 수정을 통째로 지우지 않게 한다.
//   · 양쪽에 있는 항목: 더 최근에 수정된 쪽(updatedAt / 최근 이력)을 쓴다.
//   · 서버에 없는 내 항목: 서버의 마지막 변경(lastUpdated) 이후에 만든 것만 남긴다
//     (다른 기기에서 지운 항목이 되살아나지 않도록).
function _stockTs(si) {
    if (!si) return 0;
    let t = _parseTs(si.updatedAt);
    (Array.isArray(si.log) ? si.log : []).forEach(l => { const lt = _parseTs(l && l.at); if (lt > t) t = lt; });
    return t;
}
function _mergeById(incoming, localList, keyOf, tsOf, serverMs) {
    const out = Array.isArray(incoming) ? incoming.slice() : [];
    const idx = new Map();
    out.forEach((it, i) => { const k = keyOf(it); if (k != null && !idx.has(k)) idx.set(k, i); });
    for (const loc of (localList || [])) {
        const k = keyOf(loc);
        if (k == null) continue;
        if (!idx.has(k)) {
            const t = tsOf(loc);
            if (t && t > (serverMs || 0)) { idx.set(k, out.length); out.push(loc); } // 내가 만든 새 항목만 보존
            continue;
        }
        const i = idx.get(k);
        if (tsOf(loc) > tsOf(out[i])) out[i] = loc;  // 더 최근에 수정한 쪽
    }
    return out;
}
function _clientKeyOf(c) { return (c && c.id != null) ? String(c.id) : null; }
function _clientTsOf(c)  { return c ? _parseTs(c.updatedAt || c.createdAt) : 0; }

// ★ v191p2: '전부 삭제' 표시(clientsClearedAt/stockClearedAt)와 항목 시각의 경계 처리
//   아래 세 경우는 '지우지 않는' 쪽으로 판단해, 새로 만든 항목이 의도치 않게 사라지지 않게 한다.
//   · 로컬 저장 시각이 '분' 단위(16자)로 잘려 같은 분에 만든 항목이 삭제 표시보다 조금 앞설 수 있음(1분 유예)
//   · 옛 백업에서 가져온 항목은 시각 정보가 아예 없음
//   · 이 기기에서 방금 만든 항목은 아직 서버에 올라가기 전임
//   (삭제 표시를 따라야 하는 항목은 그대로 지운다 — 확실히 오래된 항목만 지운다)
const _CLEAR_GRACE_MS = 60 * 1000;
const _localNewIds = { clients: new Set(), stock: new Set() };   // 이번 실행에서 이 기기가 새로 만든 항목 id
function _markLocalNewItem(kind, id) {
    const set = _localNewIds[kind];
    if (set && id != null) set.add(String(id));
}
function _isLocalNewItem(kind, id) {
    const set = _localNewIds[kind];
    return !!(set && id != null && set.has(String(id)));
}
function _survivesClear(tsMs, clearMs, kind, id) {
    if (!clearMs) return true;                 // 삭제 표시가 없으면 지우지 않음
    if (_isLocalNewItem(kind, id)) return true; // 이 기기에서 방금 만든 항목
    if (!tsMs) return true;                     // 시각 없는 옛 항목은 삭제 표시로 지우지 않음
    return tsMs > clearMs - _CLEAR_GRACE_MS;    // 같은 분(1분 이내) 경계도 살림
}
// 삭제 표시 시각보다 확실히 오래된 항목만 남기고 거른다
function _filterClearedList(list, clearMs, tsOf, kind) {
    return (list || []).filter(it => _survivesClear(tsOf(it), clearMs, kind, it && it.id));
}
function _mergeClientsById(incoming, serverMs) { return _mergeById(incoming, clients,     _clientKeyOf, _clientTsOf, serverMs); }
function _mergeStockById(incoming, serverMs)   { return _mergeById(incoming, stockItems,  _clientKeyOf, _stockTs,    serverMs); }
// 단가는 이름→가격 사전이라 삭제 추적이 없다 — 서버 값을 먼저 쓰고 내게만 있는 품목 단가를 덧붙인다
function _mergePricesFromServer(incoming) {
    const out = { ...(incoming || {}) };
    for (const [k, v] of Object.entries(prices || {})) if (!(k in out)) out[k] = v;
    return out;
}

function _normClientFromFb(c) {
    if (!c.id) c.id = _uid();
    c.id = String(c.id);
    if (!c.note && c.memo) c.note = c.memo; // 구버전 백업 호환
    if (!c.note) c.note = '';
    if (c.isHidden === undefined) c.isHidden = false;
    return c;
}
function _normOrderFromFb(o) {
    if (!o.id) o.id = _uid();
    o.id = String(o.id);
    o.total = Number(o.total ?? o.totalAmount ?? 0);
    if (!o.clientName && o.client) o.clientName = o.client;
    if (!Array.isArray(o.items)) o.items = [];
    if (!o.note && o.memo) o.note = o.memo; // 구버전 백업 호환
    if (!o.note) o.note = '';
    // isVoid: Firebase에서 undefined로 오면 명시적으로 false 처리
    if (!o.isVoid) o.isVoid = false;
    // date: undefined이면 startsWith() 호출 시 TypeError 방지
    if (!o.date) o.date = '';
    // ★ CRM 우선권: crmControlled 플래그 유지
    if (o.crmControlled) o.crmControlled = true;
    _inferReturnFlag(o); // ★ v164
    return o;
}

// ★ v192: 다른 기기가 공개 거래처를 '전부 해제'한 표시(sharedClientsClearedAt)를 앱을 켜 둔 상태에서도 즉시 반영한다.
//   · 이 기기에 아직 서버로 못 올린 변경(mySharedClientsDirty)이 있으면 건드리지 않는다(이 기기 설정 보호)
//   · 서버 목록이 비어 있고 해제 표시만 있을 때만 해제로 해석한다(목록이 있으면 목록 우선)
//   · 로컬 목록을 비우고 화면을 다시 그린다. 서버로 재업로드하지 않는다(해제 되살아남 방지)
//   · 반환값: 로컬 목록이 실제로 비워졌는지
function _applySharedClientsClearedFromServer(serverClearedVal) {
    try {
        const clearedMs = _parseTs(serverClearedVal);
        if (!clearedMs) return false;
        if (localStorage.getItem('mySharedClientsDirty') === '1') return false;   // 아직 못 올린 내 변경 보호
        // 이 기기에서 해제 표시보다 나중에 목록을 바꿨다면(방금 다시 켠 경우) 늦게 도착한 옛 스냅샷으로 지우지 않는다
        const _localMs = Number(localStorage.getItem('mySharedClientsUpdatedAt') || 0) || 0;
        if (_localMs && _localMs > clearedMs) return false;
        let cur = [];
        try { cur = JSON.parse(localStorage.getItem('mySharedClients') || '[]'); } catch (e) { cur = []; }
        if (!Array.isArray(cur)) cur = [];
        if (!cur.length) return false;                                          // 이미 비어 있음 — 안내 불필요
        localStorage.setItem('mySharedClients', '[]');
        try { if (document.getElementById('sharedWsList')) renderSharedWsList(); } catch (e) {}
        try { if (typeof diagLog === 'function') diagLog('🔄 공개 거래처 목록 비움 반영', '다른 기기에서 전부 해제'); } catch (e) {}
        return true;
    } catch (e) { return false; }
}

// ─── Firebase 실시간 리스너 핸들러 (workspaceRef.on('value', ...) 공용) ───
// ★ v190: 공유 납품·CRM 결제 수신 시 쓰는 orders 개별 merge 공통 헬퍼.
//   서버 스냅샷을 기준으로 추가/갱신만 하고, 서버에 없는 내 로컬 전표는 건드리지 않는다.
//   ★ v200: opts.isCrm(CRM_EXTERNAL 결제 알림)이면 아직 업로드 전인 내 수정(_dirtyOrders) 전표라도
//     결제 필드만 병합한다 — 납품앱에서 CRM 우선권을 명시적으로 해제한 전표(local.crmControlled === null)가
//     아니고 서버 전표가 CRM 결제 전표(o.crmControlled === true)면, 기존 _mergeCrmPaymentFields로
//     결제 필드(isPaid·paidAmount·paidAt·paidMethod·paidMethodDetail·crmControlled)만 반영하고
//     내 메모(note)·품목(items) 등 로컬 수정은 그대로 보존한다.
//     (메모 수정 직후 CRM 완납이 도착해 서버는 완납인데 내 화면은 미수로 남던 이중 수금 위험 방지)
//   반환값: 실제로 orders가 바뀌었는지 여부
function _mergeIncomingOrders(incoming, opts) {
    const isCrm = !!(opts && opts.isCrm);
    let changed = false;
    incoming.forEach(o => {
        const id = String(o.id);
        // ★ v199: 아직 서버에 올라가지 않은 내 삭제(_deletedOrders)는 되살리지 않는다.
        //   (삭제가 서버에 올라가기 전에 공유 납품·CRM 알림이 오면 orders.push로 되살아나던 문제)
        //   ★ v200: CRM 결제 알림이라도 삭제한 전표는 되살리지 않는다.
        if (_deletedOrders.has(id)) return;
        const idx = orders.findIndex(x => String(x.id) === id);
        // ★ v199: 아직 서버에 올라가지 않은 내 로컬 수정(_dirtyOrders)은 덮어쓰지 않는다.
        //   (CRM 결제·공유 납품 알림이 업로드 전에 도착해 방금 고친 메모 등이 사라지던 문제)
        //   일반 수신 경로(_overlayPendingOrders)와 같은 보호 원칙.
        //   ★ v200: 단, CRM 결제 알림이면 결제 필드만 병합한다(아래).
        if (_dirtyOrders.has(id)) {
            const local = idx >= 0 ? orders[idx] : null;
            // 명시적으로 CRM 우선권을 해제한 전표(local.crmControlled === null)는 CRM 값으로 되돌리지 않는다
            if (!(isCrm && local && local.crmControlled !== null)) return;
            // 서버 전표가 CRM 결제 전표(crmControlled === true)일 때만 값이 바뀐다(_mergeCrmPaymentFields가 판단)
            const _before = [local.isPaid, local.paidAmount, local.paidAt, local.paidMethod, local.paidMethodDetail];
            _mergeCrmPaymentFields(local, o);
            const _after = [local.isPaid, local.paidAmount, local.paidAt, local.paidMethod, local.paidMethodDetail];
            if (dataHash(_before) !== dataHash(_after)) changed = true;
            return;
        }
        if (idx < 0) {
            orders.push(o);
            changed = true;
        } else if (dataHash(orders[idx]) !== dataHash(o)) {
            orders[idx] = o;
            changed = true;
        }
    });
    return changed;
}

// ★ v199: 업로드가 진행 중인지 — debouncedSync의 _syncGuard 또는 flushSync의 _flushSyncInProgress
function _isUploadInProgress() {
    return _syncGuard || (typeof _flushSyncInProgress !== 'undefined' && !!_flushSyncInProgress);
}

// ★ v199: 업로드 도중 도착한 타기기 변경을 업로드 종료 후 서버 최신본으로 반영한다.
//   · _syncGuard 중 받은 옛 스냅샷(_pendingFbSnap)을 그대로 다시 처리하면, 업로드 시작 때 _bumpWsVersion으로
//     올린 version 때문에 '오래된 데이터'로 버려진다.
//   · 업로드 성공 후에는 서버의 top-level writtenBy/version이 내 업로드(SESSION_ID)로 덮여 있어
//     일반 _fbValueHandler 경로(echo 차단·version 검사)로는 서버에 합쳐진 최신 내용을 읽을 수 없다.
//   · 그래서 서버에서 최신 스냅샷을 다시 받아 '강제 재조회(force)' 모드로 병합한다.
//     (자기 echo 검사·version 검사·업로드 중 보류만 건너뛰고, 거래처·전표·단가·재고 병합과
//      _overlayPendingOrders의 로컬 변경 보호는 그대로 거친다)
async function _flushPendingRemoteRefetch() {
    if (!_pendingRemoteRefetch) return;
    if (_isUploadInProgress()) return;                                   // 업로드가 끝날 때 다시 호출된다
    if (!workspaceRef || !isConnected || !_initialLoadDone || _connectGuard) return;
    _pendingRemoteRefetch = false;
    try {
        const snap = await _withTimeout(workspaceRef.get(), 8000, 'pendingRemote.get');
        if (_isUploadInProgress() || _connectGuard) {
            _pendingRemoteRefetch = true;                                // 그 사이 다시 업로드/연결 처리 시작
            return;
        }
        if (snap && snap.val()) {
            _pendingRemoteRetry = 0;
            _fbValueHandler(snap, { force: true });
        }
    } catch (e) {
        _pendingRemoteRefetch = true;
        diagLog('⚠️ 업로드 중 타기기 변경 재조회 실패', String(e && e.message || e));
        if (_pendingRemoteRetry < 2 && isConnected) {
            _pendingRemoteRetry++;
            setTimeout(() => { if (_pendingRemoteRefetch) _flushPendingRemoteRefetch(); }, 3000);
        }
    }
}

function _fbValueHandler(snap, _opts) {
    try {
        const d = snap.val();
        if (!d) return;
        // ★ v199: 업로드 종료 후 서버 최신본을 다시 받아 반영하는 '강제 재조회' 모드
        //   (force: true) — 자기 echo(writtenBy === SESSION_ID)·version 검사·업로드 중 보류를 건너뛰고
        //   아래 병합 블록(거래처·전표·단가·재고)으로 서버 최신 상태를 반영한다.
        const _force = !!(_opts && _opts.force);
        // ★ v192: 공유 거래처 '전부 해제' 표시(sharedClientsClearedAt)는 실시간으로 바로 반영한다.
        //   _saveMySharedClients 는 sharedClients 계열 두 경로만 쓰므로(writtenBy·version 미변경)
        //   다른 기기의 스냅샷이 '내가 올린 echo'나 '낡은 version'으로 보여 기존 차단문에 걸릴 수 있어,
        //   그 검사보다 먼저 처리한다. 서버 목록이 비어 있을 때만 해제로 해석한다(목록이 있으면 목록 우선).
        if (d.sharedClientsClearedAt && !(d.sharedClients && toArray(d.sharedClients).length)) {
            if (_applySharedClientsClearedFromServer(d.sharedClientsClearedAt)) {
                toast('🔄 다른 기기에서 공유 거래처 공개 설정이 모두 해제되어 반영됐습니다', 'var(--accent)', 2500);
            }
        }
        if (!_initialLoadDone) return;  // 초기 .get() 처리 전 차단
        if (_connectGuard)     return;  // 초기 연결 중 레이스 컨디션 차단
        if (!_force && d.writtenBy === SESSION_ID) return; // 자기 자신이 올린 echo 차단
        // ★ v191p2: 서버 스냅샷을 실제로 받았으니 '초기 로드 실패' 상태를 푼다 — 이제 전체 로드로 본다
        if (typeof _initialLoadFailed !== 'undefined') _initialLoadFailed = false;

        // ★ version 기반 충돌 감지: 서버 version이 로컬보다 낮으면 stale 수신 무시
        // 단, CRM/공유납품 경로의 writtenBy가 있는 경우 version 체크 완전 우회
        // → 이들은 자체 우선권 로직(CRM_EXTERNAL, __shared_by__)으로 처리됨
        const _isCrmOrShared = typeof d.writtenBy === 'string' &&
            (d.writtenBy === 'CRM_EXTERNAL' || d.writtenBy.startsWith('__shared_by__:'));
        if (_force) {
            // ★ v199: 강제 재조회 모드 — 서버 version이 내 업로드보다 낮거나(업로드가 version을 덮음)
            //   writtenBy가 내 세션이어도, 서버에 합쳐진 최신 내용을 반영해야 하므로 검사를 건너뛴다.
            //   version은 더 큰 값만 받아 기록한다(다른 기기의 다음 version과 비교 기준).
            if (d.version) {
                const localVer = parseInt(localStorage.getItem('ws_version') || '0', 10);
                if (d.version > localVer) localStorage.setItem('ws_version', String(d.version));
            }
        } else {
        // ★ v199: 업로드 중(_syncGuard·flushSync, _bumpWsVersion 이후 포함) 도착한 타기기 변경은
        //   version 검사보다 먼저 잡아 둔다 — 업로드 시작 때 미리 올린 ws_version 때문에
        //   '오래된 데이터'로 버려지지 않게. 업로드가 끝나면 서버 최신본을 다시 받아 반영한다.
        //   단, CRM/공유납품 알림(_isCrmOrShared)은 version 검사를 우회하는 자체 즉시 병합 경로를 그대로 쓴다.
        if (!_isCrmOrShared && _isUploadInProgress()) {
            if (d.version) {
                const _lvGuard = parseInt(localStorage.getItem('ws_version') || '0', 10);
                if (d.version > _lvGuard) localStorage.setItem('ws_version', String(d.version));
            }
            _pendingRemoteRefetch = true;
            diagLog('⏸ 업로드 중 타기기 변경 감지', '업로드 완료 후 서버 최신본 재조회 예약');
            return;
        }
        if (d.version && !_isCrmOrShared) {
            const localVer = parseInt(localStorage.getItem('ws_version') || '0', 10);
            if (d.version < localVer) {
                console.info('[충돌감지] 서버 version이 로컬보다 낮음 — 수신 무시',
                    'server:', d.version, 'local:', localVer);
                return;
            }
            // 수신 성공 시 로컬 version 갱신
            localStorage.setItem('ws_version', String(d.version));
        }

        // ★ v96: B가 공유 납품 저장 시 writtenBy = "__shared_by__:{B의 SESSION_ID}"
        // → A 화면에서 즉시 orders만 갱신 (타임스탬프 비교 우회)
        // ★ v99 fix: 전체 교체 대신 개별 order merge — 다기기 동시 작업 시 내 데이터 보호
        if (typeof d.writtenBy === 'string' && d.writtenBy.startsWith('__shared_by__:')) {
            if (d.orders) {
                const incoming = _orderListFromFb(d.orders);
                // 서버에서 온 orders map 기준으로 기존 orders를 개별 merge (★ v190: 공통 헬퍼)
                const changed = _mergeIncomingOrders(incoming);
                // ★ v164: 아직 올리지 못한 로컬 변경이 있으면 hash를 '동기화됨'으로 덮지 않는다(다음 업로드 판정 유지)
                // ★ v199: dirty/deleted로 건너뛴 전표 때문에 changed가 false여도 대기 중인 변경의 재업로드 흐름을 유지
                const _pend = _dirtyOrders.size || _deletedOrders.size;
                if (changed) {
                    lastHash.orders = _pend ? '' : dataHash(orders);
                    saveToLocal();
                    _fullRender();
                    setSyncStatus('online');
                    toast('📦 공유 납품이 등록됐습니다', 'var(--accent)', 2500);
                    if (_pend) debouncedSync();
                } else if (_pend) {
                    lastHash.orders = '';
                    debouncedSync();
                }
            }
            return;
        }

        // ★ CRM 외부에서 결제 패치한 경우: 타임스탬프 비교 우회 + orders만 즉시 갱신
        // ★ v99 fix: 전체 교체 대신 개별 order merge — 내 로컬 전표 보호
        if (d.writtenBy === 'CRM_EXTERNAL') {
            if (d.orders) {
                const incoming = _orderListFromFb(d.orders);
                // ★ v203: 병합 직전 각 전표의 결제 상태(완납·수금액)를 기억해 두고, 병합 후 '실제로 상태가 바뀐 전표'만 보고 안내 문구를 고른다.
                //   (v201은 incoming 배열 전체에 완납 전표가 하나라도 있으면 취소 알림도 '결제 처리됨'으로 떴다)
                const _crmBefore = new Map();
                incoming.forEach(o => {
                    const id = String(o.id);
                    const cur = orders.find(x => String(x.id) === id);
                    _crmBefore.set(id, cur ? { isPaid: !!cur.isPaid, paidAmount: Number(cur.paidAmount) || 0 } : null);
                });
                // ★ v190: 공유 납품 경로와 같은 merge 헬퍼를 쓴다 (로컬에만 있는 항목은 건드리지 않음)
                // ★ v200: CRM 결제 알림이므로 dirty 전표에도 결제 필드만 병합한다
                const changed = _mergeIncomingOrders(incoming, { isCrm: true });
                const _pend = _dirtyOrders.size || _deletedOrders.size; // ★ v164 (위와 동일)
                if (changed) {
                    lastHash.orders = _pend ? '' : dataHash(orders);
                    saveToLocal();
                    _fullRender();
                    setSyncStatus('online');
                    if (_pend) debouncedSync();
                    // ★ v203: 실제로 상태가 바뀐 전표만 비교해 결제(완납·증액)와 취소(미수화·감액)를 구분한다
                    let _crmPayChanged = false, _crmCancelChanged = false;
                    incoming.forEach(o => {
                        const id = String(o.id);
                        const cur = orders.find(x => String(x.id) === id);
                        if (!cur) return;
                        const b = _crmBefore.get(id) || null;
                        const bPaid = b ? b.isPaid : false;
                        const bAmt  = b ? b.paidAmount : 0;
                        const aPaid = !!cur.isPaid;
                        const aAmt  = Number(cur.paidAmount) || 0;
                        if (bPaid === aPaid && bAmt === aAmt) return;   // 상태 변화 없음 — 알림 판단에서 제외
                        let up;
                        if (bPaid !== aPaid) up = aPaid;               // 미수 → 완납(결제) / 완납 → 미수(취소)
                        else up = aAmt > bAmt;                          // 부분 수금 증액(결제) / 감액(취소)
                        if (up) _crmPayChanged = true; else _crmCancelChanged = true;
                    });
                    if (_crmPayChanged && _crmCancelChanged) toast('💳 CRM 결제 정보가 업데이트됐습니다 (결제·취소 반영)', 'var(--green)', 3000);
                    else if (_crmCancelChanged) toast('💳 CRM에서 결제가 취소됨 — 미수로 업데이트됐습니다', 'var(--orange)', 3000);
                    else if (_crmPayChanged)    toast('💳 CRM에서 결제 처리됨 — 화면이 업데이트됐습니다', 'var(--green)', 3000);
                    else                        toast('💳 CRM 결제 정보가 업데이트됐습니다', 'var(--green)', 3000);
                } else if (_pend) {
                    lastHash.orders = '';
                    debouncedSync();
                }
            }
            return;
        }

        // ★ writtenBy가 명시된 경우(현행 앱): 다른 세션이면 무조건 수락
        //   writtenBy 없는 구버전 데이터만 timestamp 비교로 stale 여부 판단
        //   (이 체크를 제거하지 않으면 기기 간 시계 오차로 결제 변경이 차단됨)
        if (!d.writtenBy) {
            const serverUpdatedAt = d.lastUpdated ? new Date(d.lastUpdated).getTime() : 0;
            const lastLocalMs = (() => {
                const s = localStorage.getItem('lastLocalUpdated');
                return s ? new Date(s).getTime() : 0;
            })();
            const localWriteMs = Math.max(_localWriteTime, lastLocalMs);
            const RECENT_WINDOW_MS = 8_000;
            if (localWriteMs > 0 && localWriteMs >= serverUpdatedAt &&
                (Date.now() - localWriteMs) < RECENT_WINDOW_MS) return;
        }
        } // end if (!_force) — 업로드 중이 아닐 때 도착한 최신 스냅샷이므로 남아 있던 재조회 예약은 해제
        _pendingRemoteRefetch = false;

        let changed = false;
        let _needUpload = false;
        let _pricesChanged = false;
        const _srvMs = _parseTs(d.lastUpdated);
        // ★ v191: 거래처 — 항목 단위로 병합 (동시 수정 시 한쪽이 통째로 사라지지 않게)
        if (d.clients) {
            const inc    = toArray(d.clients).map(_normClientFromFb);
            const merged = _mergeClientsById(inc, _srvMs);
            const _keptLocal = merged.length !== inc.length || merged.some((c, i) => c !== inc[i]);
            const h = dataHash(_keptLocal ? inc : merged); // 내가 지킨 항목이 있으면 서버 기준 hash → 다음 동기화가 올린다
            if (h !== lastHash.clients) {
                clients = merged; lastHash.clients = h; changed = true;
                if (_keptLocal) _needUpload = true;
            }
        } else if (d.clientsClearedAt) {
            // ★ v191: 다른 기기에서 '전부 삭제'한 경우 (빈 배열은 저장되지 않으므로 표시로 전달됨)
            // ★ v191p2: 같은 분에 만든 항목·시각 없는 옛 항목·이 기기에서 방금 만든 항목은 살린다
            const kept = _filterClearedList(clients, _parseTs(d.clientsClearedAt), _clientTsOf, 'clients');
            if (kept.length !== clients.length) { clients = kept; changed = true; }
            if (kept.length) {
                // 서버는 이 목록을 '비어 있음'으로 보고 있다 — 살아남은 항목은 다음 동기화에서 다시 올린다
                // (【즉시 해제】 다음 업로드가 clientsClearedAt:null을 함께 보내 삭제 표시를 지운다)
                lastHash.clients = dataHash([]);
                _needUpload = true;
            }
        }
        if (d.orders) {
            const inc = _orderListFromFb(d.orders);
            const h = dataHash(inc);                       // 서버 상태의 hash
            if (h !== lastHash.orders) {
                // ★ v164: 업로드 전인 로컬 변경(dirty/deleted)을 서버 데이터 위에 다시 얹는다
                const merged = _overlayPendingOrders(inc);
                _needUpload = merged !== inc;
                orders = merged;
                lastHash.orders = h;                       // 서버 기준 hash → 로컬과 달라져 다음 동기화에서 올라감
                changed = true;
            }
        } else {
            // ★ v191p3: 워크스페이스는 있는데 서버에 orders 노드가 없는 경우
            //   (다른 기기에서 마지막 전표까지 지워 RTDB에서 빈 orders 노드가 사라짐 → 스냅샷에 d.orders 없음)
            //   → 오프라인에서 새로 만들거나 수정 중인 전표(_dirtyOrders)는 반드시 보존하고,
            //     원래 서버에 있던(추적 중이 아닌) 전표만 정리한다.
            const merged = _overlayPendingOrders([]);
            if (merged.length !== orders.length || merged.some((o, i) => o !== orders[i])) {
                orders = merged;
                changed = true;
            }
            lastHash.orders = dataHash([]);          // 서버의 실제 상태(빈 목록) 기준 hash
            if (orders.length) _needUpload = true;   // 남긴 dirty 전표는 서버가 빈 목록이므로 다시 올린다
        }
        if (d.prices) {
            const mergedP = _mergePricesFromServer(d.prices);
            const _keptP   = Object.keys(mergedP).length !== Object.keys(d.prices).length;
            const h = dataHash(_keptP ? d.prices : mergedP);
            if (h !== lastHash.prices) { prices = mergedP; lastHash.prices = h; _pricesChanged = true; if (_keptP) _needUpload = true; }
        }
        // ★ v191: 재고 — 항목 단위 병합 (재고 동시 수정이 통째로 날아가지 않게)
        if (d.stockItems) {
            const inc    = toArray(d.stockItems).map(normStock);
            const merged = _mergeStockById(inc, _srvMs);
            const _keptLocal = merged.length !== inc.length || merged.some((s, i) => s !== inc[i]);
            const h = dataHash(_keptLocal ? inc : merged);
            if (h !== lastHash.stock) {
                stockItems = merged; lastHash.stock = h; changed = true;
                if (_keptLocal) _needUpload = true;
            }
        } else if (d.stockClearedAt) {
            // ★ v191: 다른 기기에서 재고를 전부 삭제한 경우
            // ★ v191p2: 거래처와 같은 규칙 — 새로 만든·시각 없는 항목은 살린다
            const kept = _filterClearedList(stockItems, _parseTs(d.stockClearedAt), _stockTs, 'stock');
            if (kept.length !== stockItems.length) { stockItems = kept; changed = true; }
            if (kept.length) {
                lastHash.stock = dataHash([]);
                _needUpload = true;
            }
        }
        if (changed) {
            saveToLocal();
            _fullRender();
            setSyncStatus('online');
            toast('🔄 다른 기기에서 변경된 내용이 반영됐습니다', 'var(--accent)', 2500);
            if (_needUpload) debouncedSync();
        } else if (_pricesChanged) {
            saveToLocal(); // ★ v164: prices만 바뀐 경우에도 로컬에 반영 (예전엔 저장이 빠져 재시작 시 되돌아갔음)
        }
        // ★ v191p2: 화면 변화는 없지만 서버 목록을 다시 맞춰야 하는 경우(삭제 표시 위에 살린 항목)
        if (!changed && _needUpload) debouncedSync();
    } catch(e) {
        console.error('[_fbValueHandler] 처리 중 오류:', e);
        // 오류가 발생해도 리스너는 유지됨 — 다음 이벤트에서 재시도
    }
}
let _localWriteTime = 0; // 로컬 변경 시각 — Firebase 리스너 경쟁 방지용
let backupDirHandle = null;  // File System Access API 디렉토리 핸들

