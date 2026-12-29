// ╔══════════════════════════════════════════════════════════════╗
// ║  § 3  로컬 저장 + Firebase 동기화 트리거                               ║
// ╚══════════════════════════════════════════════════════════════╝

// ─── localStorage 변경 감지용 해시 캐시 ───
const _localHash = { clients: null, orders: null, prices: null, stock: null };

function saveToLocal() {
    // → isConnected가 아직 false여도 경량 저장으로 용량 절약
    const hasWorkspace = !!(localStorage.getItem('workspaceId'));
    const useLightMode = isConnected || hasWorkspace;
    try {
        const ordersToSave = useLightMode ? _getLightOrders() : orders.map(_minifyOrderLocal);
        const stockToSave  = useLightMode ? _getLightStock()  : stockItems;
        _cleanPrices();
        localStorage.setItem('p_clients', JSON.stringify(clients.map(_minifyClient)));
        localStorage.setItem('p_orders',  JSON.stringify(ordersToSave));
        localStorage.setItem('prices',    JSON.stringify(prices));
        localStorage.setItem('p_stock',   JSON.stringify(stockToSave));
        if (typeof _dataSig === 'function') _lastSavedSig = _dataSig();   // ★ v195: 저장된 상태 기준 재설정
    } catch(e) {
        // ── 자동 긴급 정리: 기존 키 먼저 제거 → 공간 확보 → 경량 재저장 ──
        toast('⚠️ 저장공간 부족 → 자동 정리 중...', 'var(--orange)');
        try {
            // 1단계: 기존 대용량 키 제거로 공간 확보 (데이터는 메모리에 있음)
            localStorage.removeItem('p_orders');
            localStorage.removeItem('p_stock');
            // 2단계: 저장용 임시 배열만 필터링 — 메모리(orders/stockItems)는 절대 변경 안 함
            // ★ v164: 품목(items) 제거는 하지 않는다 — 품목이 빠진 전표가 업로드되면 서버 품목을 덮어쓸 위험이 있었음.
            //   용량 확보는 6개월 지난 완납 전표를 저장 대상에서 제외하는 것으로 충분(메모리·서버 데이터는 그대로).
            const cutoff = _kstMonthsAgo(6);
            const lightOrdersForSave = orders
                .filter(o => !(o.isPaid && o.date < cutoff))
                .map(_minifyOrderLocal);
            const lightStockForSave = stockItems.map(si => ({
                ...si,
                log: _trimLogByDate(si.log)
            }));
            const removed = orders.length - lightOrdersForSave.length;
            // 3단계: 경량 데이터로 재저장
            localStorage.setItem('p_clients', JSON.stringify(clients.map(_minifyClient)));
            localStorage.setItem('p_orders',  JSON.stringify(lightOrdersForSave));
            localStorage.setItem('prices',    JSON.stringify(prices));
            localStorage.setItem('p_stock',   JSON.stringify(lightStockForSave));
            toast(`✅ 자동 정리 완료 — 저장용 전표 ${removed}건 축소, 재고 이력 축소 (메모리 유지)`, 'var(--green)');
            if (typeof updateStorageBar === 'function') updateStorageBar();
        } catch(e2) {
            // 최후 수단: 전체 앱 키 삭제 후 경량 재저장
            try {
                ['p_clients','p_orders','prices','p_stock'].forEach(k => localStorage.removeItem(k));
                localStorage.setItem('p_clients', JSON.stringify(clients.map(_minifyClient)));
                localStorage.setItem('p_orders',  JSON.stringify(_getLightOrders()));
                localStorage.setItem('prices',    JSON.stringify(prices));
                localStorage.setItem('p_stock',   JSON.stringify(_getLightStock()));
                toast('✅ 긴급 정리 완료. Firebase에서 전체 데이터를 복원합니다.', 'var(--green)');
            } catch(e3) {
                toast('⚠️ 저장 실패: 설정 탭 > 저장공간 관리에서 직접 정리해 주세요.', 'var(--red)');
            }
        }
    }
}

// ── 품목 목록 표시용 헬퍼 (오프라인 _noItems 전표 안내 포함) ──
function _fmtItems(o) {
    if (!(o.items||[]).length) return '<span style="color:var(--text3);font-size:10px;">📡 온라인 시 표시</span>';
    return (o.items||[]).map(i=>`${escapeHtml(i.name)}(${Math.abs(i.qty)})`).join(', ');
}

// ② createdAt/updatedAt 단축: "YYYY-MM-DDTHH:MM:SS.mmmZ" → "YYYY-MM-DDTHH:MM" (16자, ~8자 절감)
// 값이 없으면 null 반환 → 호출부에서 if(ts) 로 생략 처리
function _compactTs(ts) {
    if (!ts) return null;
    // ★ v190p2: ServerValue.TIMESTAMP(숫자 ms)·숫자 문자열이 들어와도 ISO로 변환
    //   (예전엔 사용하지 않는 16자로 잘라 '1766…' 같은 값이 updatedAt에 저장돼 _parseTs가 0으로 봤음)
    if (typeof ts === 'number' || /^\d{10,}$/.test(String(ts))) {
        let n = Number(ts);
        if (!isFinite(n)) return null;
        if (n < 1e11) n *= 1000; // 초 단위(10자리)면 ms로
        const d = new Date(n);
        if (isNaN(d.getTime())) return null;
        return d.toISOString().slice(0, 16);
    }
    const s = String(ts).slice(0, 16);
    return s.length >= 10 ? s : null;  // 최소 날짜 형식(10자) 미만이면 무효
}

// ① it.total 중복 제거: qty×price 로 항상 복원 가능 → 저장 시 제외
function _minifyItem(it) {
    const r = { name: it.name, qty: it.qty, price: it.price };
    // ★ v191: 재고 부족으로 일부만 차감된 경우의 '실제 재고 변동량'을 함께 보관
    //   (예: 재고 5개에서 10개 납품 → 실제 차감 −5. 삭제 복구 시 10이 아니라 5만 되돌리기 위해)
    if (it.deducted != null && Number(it.deducted) !== -Number(it.qty)) r.deducted = it.deducted;
    return r;
}

function _minifyOrder(o) {
    // totalAmount = total 항상 동일 → 제거
    // memo → note 이관 완료 → 제거
    // client → clientName 이관 완료 → 제거
    // note/paidAt/paidAmount/paidNote: 값 있을 때만 포함
    // it.total: qty×price 복원 가능 → 제거 (① 최적화)
    // createdAt/updatedAt: 16자로 단축 (② 최적화)
    const r = {
        id: o.id,
        clientId: o.clientId,
        clientName: o.clientName,
        date: o.date,
        total: o.total,
        isPaid: o.isPaid,
        items: Array.isArray(o.items) ? o.items.map(_minifyItem) : [],
    };
    const ca = _compactTs(o.createdAt);
    if (ca)            r.createdAt  = ca;
    if (o.note)        r.note       = o.note;       // ③ 빈 값 저장 방지
    if (o.notePriority && o.notePriority !== 2) r.notePriority = o.notePriority; // 메모 중요도(2=보통은 기본값이라 생략)
    if (o.paidAmount != null && o.paidAmount !== 0) r.paidAmount = o.paidAmount;
    if (o.paidMethod)  r.paidMethod = o.paidMethod;
    if (o.paidMethodDetail) r.paidMethodDetail = o.paidMethodDetail;
    if (o.paidAt)      r.paidAt     = o.paidAt;
    if (o.paidNote)    r.paidNote   = o.paidNote;
    if (o.discount)    r.discount   = o.discount;  // 할인 완납 금액
    if (o.isVoid)      r.isVoid     = true;         // 타인거래
    if (o.noStock)     r.noStock    = true;         // ★ v190: 회수한 물건을 재고에 입고하지 않은 반품/회수(폐기·판매불가)
    if (o.returnReason) r.returnReason = o.returnReason; // ★ v190: 회수 사유
    if (o.returnOf)    r.returnOf   = o.returnOf;       // ★ v190: 원 납품 전표 id
    if (o.returnOfDate) r.returnOfDate = o.returnOfDate; // ★ v190: 원 납품일(원 전표를 지워도 남음)
    if (o.isReturn)    r.isReturn   = true;         // ★ v164: 반품/회수 전표 (v105~v163은 이 줄이 빠져 저장·동기화 때마다 플래그가 사라졌음)
    if (o.invoiceIssued) r.invoiceIssued = true;    // 계산서 발급 여부 (거래명세표 체크박스)
    if (o.delegatedBy) r.delegatedBy = o.delegatedBy; // 대납자 ID (A 앱에서 매출 제외용)
    if (o.crmControlled) r.crmControlled = true; // CRM 결제 우선권 플래그
    const ua = _compactTs(o.updatedAt);
    if (ua)            r.updatedAt  = ua;
    return r;
}

// ★ v164: 로컬 저장용 — 레거시 경량 전표(_noItems) 표시를 유지해야 재시작 후에도 '품목 없음'과 구분됨
function _minifyOrderLocal(o) {
    const m = _minifyOrder(o);
    if (o._noItems && !(o.items || []).length) m._noItems = 1;
    return m;
}

// ★ v191: 전표 품목의 '실제 재고 변동량'(deducted)을 읽는 공통 헬퍼.
//   deducted가 없으면(옛 전표·재고에 없던 품목) 기존처럼 주문 수량(it.qty)을 그대로 쓴다.
function _itemStockQty(it) {
    if (!it) return 0;
    if (it.deducted != null && it.deducted !== '' && isFinite(Number(it.deducted)))
        return -Number(it.deducted);   // deducted: 실제 재고 변동(납품 −, 반품 +) → 되돌릴 때는 반대 부호
    return Number(it.qty) || 0;
}

// ★ v164: Firebase 업로드 시 전표 노드를 쓰는 유일한 창구.
//   품목이 비어 있는 레거시 경량 전표(_noItems)를 orders/{id} 통째로 쓰면 서버의 품목이 지워지므로,
//   그런 전표는 items를 제외한 필드만 경로별로 갱신한다.
const _ORDER_FIELD_KEYS = ['clientId','clientName','date','total','isPaid','note','notePriority',
    'paidAmount','paidMethod','paidMethodDetail','paidAt','paidNote','discount','isVoid','isReturn',
    'invoiceIssued','delegatedBy','crmControlled','createdAt','updatedAt',
    'noStock','returnReason','returnOf','returnOfDate'];
function _putOrderUpdate(updates, o, m) {
    if (o._noItems && !(o.items || []).length) {
        updates[`orders/${o.id}/id`] = m.id;
        _ORDER_FIELD_KEYS.forEach(k => { updates[`orders/${o.id}/${k}`] = (m[k] === undefined ? null : m[k]); });
    } else {
        updates[`orders/${o.id}`] = m;
    }
}

/**
 * ★ CRM 우선권: 서버(Firebase)의 결제 필드를 로컬 order 객체에 병합
 * CRM이 기록한 isPaid/paidAmount/paidAt/paidMethod/paidMethodDetail/crmControlled는
 * 납품 앱이 절대 덮어쓰지 않는다.
 * 단, 납품 앱 자체에서 결제 처리한 경우(crmControlled 없음)는 로컬 값 유지.
 */
function _mergeCrmPaymentFields(localMinified, serverOrder) {
    if (!serverOrder) return;
    // crmControlled 플래그가 있을 때만 CRM 결제 필드 보존
    // — 이전 조건(serverOrder.isPaid && !localMinified.isPaid)은 납품앱 기기간
    //   결제 충돌 시 잘못 적용될 수 있어 제거
    if (serverOrder.crmControlled !== true) return;
    if (serverOrder.isPaid        != null) localMinified.isPaid        = serverOrder.isPaid;
    if (serverOrder.paidAmount    != null) localMinified.paidAmount    = serverOrder.paidAmount;
    if (serverOrder.paidAt)                localMinified.paidAt        = serverOrder.paidAt;
    if (serverOrder.paidMethod)            localMinified.paidMethod    = serverOrder.paidMethod;
    if (serverOrder.paidMethodDetail)      localMinified.paidMethodDetail = serverOrder.paidMethodDetail;
    // ★ v201: CRM이 완납을 취소해 서버가 미수(isPaid false · paidAmount 0)로 내려오면 로컬에 남아 있던
    //   결제 방법·구성·수금일도 함께 지운다. (예전엔 paidMethod/paidMethodDetail/paidAt이 그대로 남아
    //   수금 수정 창이 혼합결제로 열리고 이전 구성이 보였다)
    if (!serverOrder.isPaid && !(Number(serverOrder.paidAmount) > 0)) {
        if ('paidMethod' in localMinified)       localMinified.paidMethod       = null;
        if ('paidMethodDetail' in localMinified) localMinified.paidMethodDetail = null;
        if ('paidAt' in localMinified)           localMinified.paidAt           = null;
    }
    localMinified.crmControlled = true; // 플래그 전파
}

function _minifyClient(c) {
    // isHidden: false(기본)는 생략, true일 때만 저장 (용량 절약)
    // memo → note 이관 완료 → 제거
    const r = {
        id: c.id,
        name: c.name,
    };
    const ca = _compactTs(c.createdAt);
    if (ca)          r.createdAt = ca;
    if (c.phone)     r.phone     = c.phone;
    if (c.address)   r.address   = c.address;
    if (c.note)      r.note      = c.note;
    if (Array.isArray(c.aliases) && c.aliases.length) r.aliases = c.aliases; // ★ v206: 개명 전 이름
    if (c.isHidden)  r.isHidden  = true;   // true일 때만 저장 (false는 기본값이므로 생략)
    // ★ v146: 거래처별 "최근 품목 추천"에서 제거한 품목명 목록 (비어있으면 생략, 용량 절약)
    if (Array.isArray(c.removedItems) && c.removedItems.length) r.removedItems = c.removedItems;
    const ua = _compactTs(c.updatedAt);
    if (ua)          r.updatedAt = ua;
    return r;
}

// ④ prices 오래된 단가 정리: 최근 6개월 미사용 품목 제거
function _cleanPrices() {
    const cutoff = _kstMonthsAgo(6);
    const usedNames = new Set();
    for (const o of orders) {
        if (o.date >= cutoff) {
            for (const it of (o.items||[])) if (it.name) usedNames.add(it.name);
        }
    }
    const cleaned = {};
    for (const [k, v] of Object.entries(prices)) {
        if (usedNames.has(k)) cleaned[k] = v;
    }
    prices = cleaned;
}

// Firebase 연결 중 로컬 저장용 경량 전표 (완납+3개월 이상 제외 + 필드 최소화)

function _getLightOrders() {
    // ★ v164: 완납 3개월 초과 전표는 저장에서 제외(서버에서 복원)하되, 남기는 전표의 items는 지우지 않는다.
    //   (예전에는 완납 1개월 초과 전표의 items를 지웠는데, 그 전표가 업로드되면 서버 품목이 덮어써질 위험이 있었음)
    // ★ v191p3: 오프라인에서 수정·삭제된 전표(_dirtyOrders)는 3개월이 지난 완납 전표라도 반드시 저장한다.
    //   예전엔 수정 중인 옛 완납 전표가 p_orders에서 빠져 앱 재시작 후 수정 내용과 전표 본체가 함께 사라졌다.
    const cutoff = _kstMonthsAgo(3);
    return orders
        .filter(o => !o.isPaid || o.date >= cutoff || _dirtyOrders.has(String(o.id)))
        .map(_minifyOrderLocal);
}

// Firebase 연결 중 로컬 저장용 경량 재고 (최근 7일치 이력만 유지)

function _getLightStock() {
    return stockItems.map(si => ({
        ...si,
        log: _trimLogByDate(si.log)
    }));
}

// ── 백업 데이터 공통 정규화 함수 (importJSON & restoreBackup 공유) ──

// ★ v196: 숫자가 아니거나 Infinity 인 값을 안전한 유한값으로 대체 (합계 NaN 방지)
function _safeFiniteNum(v, fallback) {
    const n = Number(v);
    return isFinite(n) ? n : fallback;
}

function normalizeBackupData(data) {
    // ★ v196: null·비객체 항목이 섞여 있어도 가져오기·복원이 중단되지 않게 거른다
    const imp_clients = toArray(data.clients).filter(c => c && typeof c === 'object');
    const imp_orders  = toArray(data.orders).filter(o => o && typeof o === 'object');

    const clients_out = imp_clients.map(c => {
        if (!c.id) c.id = _uid();
        c.id = String(c.id);                          // int id → string 타입 통일
        if (!c.note && c.memo) c.note = c.memo;       // 구버전 백업 호환 (memo → note)
        if (!c.note) c.note = '';
        if (c.isHidden === undefined) c.isHidden = false;
        return c;
    });

    const orders_out = imp_orders.map(o => {
        if (!o.id) o.id = _uid();
        o.id = String(o.id);                          // int id → string 타입 통일 (clients와 동일)
        if (o.clientId !== undefined) o.clientId = String(o.clientId); // int→string
        if (!Array.isArray(o.items)) o.items = [];  // items 누락 방어
        // ★ v196: items 안의 null·비객체 항목을 거르고, total·qty·price 가 없거나 숫자가 아니어도
        //   it.total 이 항상 유한한 숫자가 되게 한다 (NaN 전파 방지)
        o.items = o.items.filter(it => it && typeof it === 'object').map(it => {
            const qty   = _safeFiniteNum(it.qty, 0);
            const price = _safeFiniteNum(it.price, 0);
            const hasTotal = it.total !== undefined && it.total !== null && it.total !== '';
            const itTotal = hasTotal ? _safeFiniteNum(it.total, qty * price) : qty * price;
            return {
                ...it,
                name: String(it.name || '').trim(),
                total: _safeFiniteNum(itTotal, 0)
            };
        });
        // totalAmount=0이지만 items 합계가 있으면 items 기준으로 복원
        const itemsSum = _safeFiniteNum(o.items.reduce((s, i) => s + i.total, 0), 0);
        const _hasOTotal = o.total !== undefined && o.total !== null && o.total !== '';
        const _hasTAmt   = o.totalAmount !== undefined && o.totalAmount !== null && o.totalAmount !== '';
        const _oTotal = _safeFiniteNum(_hasOTotal ? o.total : (_hasTAmt ? o.totalAmount : 0), NaN);
        o.total = isFinite(_oTotal) ? _oTotal : itemsSum; // ★ v196: 비정상 total 은 items 합계로 (절대 NaN 이 되지 않음)
        if (o.total === 0 && itemsSum !== 0) o.total = itemsSum; // 0이 아닌 합계(반품/회수의 음수 포함)는 items 기준으로 복원
        // totalAmount는 읽기 호환만 유지 — 신규 저장 시 생성 안 함
        if (!o.clientName && o.client) o.clientName = o.client;
        if (!o.note && o.memo) o.note = o.memo;       // 구버전 백업 호환 (memo → note)
        if (!o.note) o.note = '';
        if (!o.isVoid) o.isVoid = false;              // isVoid 복원 (없으면 false)
        _inferReturnFlag(o);                          // ★ v164: 유실된 반품/회수 플래그 복구
        return o;
    });

    // clientId가 없는 전표는 clientName으로 재매핑
    // clientId가 있는 전표는 현재 거래처명과 다를 경우 자동 보정 (거래처명 변경 후 미반영 복구)
    const clientIdSet = new Set(clients_out.map(c => c.id));
    const clientIdMap  = {};
    clients_out.forEach(c => { clientIdMap[c.id] = c; });
    orders_out.forEach(o => {
        if (!o.clientId || !clientIdSet.has(o.clientId)) {
            const found = clients_out.find(c => c.name === (o.clientName || '').trim());
            if (found) { o.clientId = found.id; o.clientName = found.name; }
        } else {
            // clientId 일치하는 거래처가 있으면 이름을 현재 거래처명으로 보정
            const linked = clientIdMap[o.clientId];
            if (linked && linked.name !== o.clientName) {
                o.clientName = linked.name;
            }
        }
    });

    const stock_out = toArray(data.stockItems || data.stock || []).map(si => si ? (() => {
        // ★ v195: 외부 백업 JSON의 숫자 id 를 문자열로 통일(state.js 로드 정규화와 동일) + 카드 순서·이월일 보존
        const o = {
            id: String(si.id || _uid()), name: si.name || '', qty: Number(si.qty ?? 0),
            unit: si.unit || '개', low: Number(si.low ?? 10), danger: Number(si.danger ?? 3),
            note: si.note || '', log: Array.isArray(si.log) ? si.log : [],
            updatedAt: si.updatedAt || new Date().toISOString()
        };
        if (si.lastCarryDate) o.lastCarryDate = si.lastCarryDate;
        const _so = Number(si.sortOrder);
        if (si.sortOrder !== undefined && si.sortOrder !== null && si.sortOrder !== '' && isFinite(_so)) o.sortOrder = _so;
        return o;
    })() : null).filter(Boolean);
    return { clients: clients_out, orders: orders_out, stockItems: stock_out };
}

let _syncExcRetry = 0; // ★ v182: 예외로 실패한 동기화의 자동 재시도 횟수(성공하면 0으로 복귀)
async function _debouncedSyncImpl() {
    if (!workspaceRef || !isConnected) { diagLog('⏭ 동기화 스킵', `workspaceRef=${!!workspaceRef}, isConnected=${isConnected}`); return; }  // 오프라인이거나 미연결 시 즉시 중단
    // ★ v201: flushSync가 진행 중이면 동시에 업로드하지 않는다 — 둘이 각자 만든 스냅샷으로 거의 동시에 쓰면
    //   먼저 시작한 flushSync의 오래된 스냅샷이 나중에 도착해 debouncedSync가 올린 최신 내용을 덮어썼다.
    //   진행 중인 요청은 표시만 남기고, flushSync가 끝나면(_releaseFlushSyncGuard) 다시 예약한다.
    if (typeof _flushSyncInProgress !== 'undefined' && _flushSyncInProgress) {
        _pendingSyncAfterFlush = true;
        diagLog('⏭ 동기화 보류', 'flushSync 진행 중 — 끝난 뒤 다시 예약');
        return;
    }
    // ★ v99 fix: 이미 업로드 진행 중이면 중복 실행 차단 (이후 호출은 debounce 재예약으로 처리)
    if (_syncGuard) { diagLog('⏭ 동기화 스킵', `이미 진행 중 (_syncGuard, ${Math.round((Date.now()-_syncGuardSetAt)/1000)}초째)`); return; }
    diagLog('🔵 동기화 시작');
    const ch = dataHash(clients);
    const oh = dataHash(orders);
    const ph = dataHash(prices);
    const sh = dataHash(stockItems);
    let changed = false;
    let ordersChanged = false; // ★ v122: orders는 이제 단일 키가 아닌 orders/{id} 경로별로 기록되므로 별도 플래그로 추적
    const updates = {};
    if (ch !== lastHash.clients) { updates.clients    = clients.map(_minifyClient); changed = true; }
    if (oh !== lastHash.orders)  {
        const _nd = _dirtyOrders.size + _deletedOrders.size;
        if (_nd > 0 && _nd < 20) {
            // delta: 변경된 항목만 개별 경로 업로드
            // ★ CRM 우선권: 서버의 결제 필드를 읽어 merge 후 업로드
            // ★ v99 fix: _syncGuard 세팅 후 await — 이 사이에 다른 debouncedSync 진입 차단
            _syncGuard = true;
            _syncGuardSetAt = Date.now();
            const serverSnap = await _withTimeout(
                workspaceRef.child('orders').once('value'), 8000, 'orders.once(delta)'
            ).catch(e => {
                diagLog('⚠️ 서버 조회 타임아웃(delta)', String(e && e.message || e));
                // ★ v118: once() 타임아웃 시 _syncGuard 즉시 해제 (최대 16초 잠금 방지)
                _syncGuard = false; setSyncStatus('error'); return null;
            });
            if (!_syncGuard && serverSnap === null) return; // 타임아웃으로 해제된 경우 중단
            const serverOrders = serverSnap ? serverSnap.val() : {};
            for (const id of _dirtyOrders) {
                const o = orders.find(x => x.id === id);
                if (!o) continue;
                const m = _minifyOrder(o);
                const sv = serverOrders ? serverOrders[id] : null;
                // ★ v132 fix: o.crmControlled가 명시적으로 null이면(togglePaid 등에서 방금
                // "CRM 우선권 해제"로 patch한 것) 서버 값으로 되돌리지 않음. undefined(한 번도
                // CRM과 연결된 적 없는 전표)일 때만 기존처럼 서버 값을 보존 — 그 외엔
                // 납품앱에서 미수복귀를 해도 다음 동기화 때 CRM 값으로 조용히 되돌아갔음.
                if (sv && o.crmControlled !== null) _mergeCrmPaymentFields(m, sv); // CRM 결제 필드 보존
                _putOrderUpdate(updates, o, m); // ★ v164
            }
            for (const id of _deletedOrders) { updates[`orders/${id}`] = null; }
        } else {
            // full: bulk 작업·첫 동기화 시 건별 경로 업로드 (★ v122: 통짜 덮어쓰기 금지)
            // ★ CRM 우선권: 서버 결제 필드를 먼저 읽어 merge
            // ★ v99 fix: 동일하게 _syncGuard 선점 후 await
            _syncGuard = true;
            _syncGuardSetAt = Date.now();
            const serverSnap2 = await _withTimeout(
                workspaceRef.child('orders').once('value'), 8000, 'orders.once(full)'
            ).catch(e => {
                diagLog('⚠️ 서버 조회 타임아웃(full)', String(e && e.message || e));
                // ★ v118: once() 타임아웃 시 _syncGuard 즉시 해제 (최대 16초 잠금 방지)
                _syncGuard = false; setSyncStatus('error'); return null;
            });
            if (!_syncGuard && serverSnap2 === null) return; // 타임아웃으로 해제된 경우 중단
            const serverOrders2 = serverSnap2 ? serverSnap2.val() : {};
            // ★ v122 fix: updates.orders = {...} (노드 전체 교체) 대신 경로별(orders/{id}) 업데이트로 변경.
            // 전체 교체는 서버에만 있는 항목(예: 공유거래처 대납으로 상대방이 직접 써넣은 전표로
            // 아직 내 로컬에 반영 안 된 것)을 통째로 지워버리는 위험이 있었음.
            orders.forEach(o => {
                const m = _minifyOrder(o);
                // ★ v132 fix: 위 delta 경로와 동일한 이유
                if (serverOrders2 && serverOrders2[o.id] && o.crmControlled !== null) _mergeCrmPaymentFields(m, serverOrders2[o.id]);
                _putOrderUpdate(updates, o, m); // ★ v164
            });
            for (const id of _deletedOrders) { updates[`orders/${id}`] = null; }
        }
        changed = true;
        ordersChanged = true;
    }
    if (ph !== lastHash.prices)  { updates.prices     = prices;     changed = true; }
    if (sh !== lastHash.stock)   { updates.stockItems = _getLightStock(); changed = true; }
    // ★ v164: orders 페이로드는 위 await(서버 조회) 이후 시점의 orders로 만들어지므로 hash도 그 시점 기준으로 맞춘다
    //   (예전엔 await 이전 hash를 써서, 조회 중 변경이 있으면 다음 동기화가 불필요한 전체 업로드로 번졌음)
    const ohFinal = ordersChanged ? dataHash(orders) : oh;
    if (!changed) { diagLog('⏭ 동기화 종료', '변경사항 없음 (업로드 불필요)'); _syncGuard = false; return; }
    // writtenBy / version 필드: 리스너 echo 식별 + 충돌 감지
    const nowIso = new Date().toISOString();
    updates.lastUpdated = nowIso;
    updates.writtenBy   = SESSION_ID;
    // ★ v191: 거래처·재고를 전부 지운 경우 — 빈 배열은 RTDB에 저장되지 않으므로 삭제 표시를 함께 올린다
    _applyEmptyListMarkers(updates, nowIso);
    // ★ version: 업로드마다 단조 증가 (로컬 timestamp 기반)
    // _fbValueHandler에서 version이 로컬보다 작으면 서버 수신을 무시해 충돌 방지
    // ★ v180/v190: 기기 시계가 달라도 다른 기기가 내 변경을 '낡은 데이터'로 무시하지 않도록, 마지막으로 본 version보다 항상 크게 한다.
    //   (예전엔 Date.now()만 써서, 시계가 빠른 기기가 쓴 version보다 느린 기기의 version이 작으면 빠른 기기가 느린 기기의 변경을 시계 차이만큼 무시했다)
    //   실패 시 원복까지 _bumpWsVersion이 담당 (flushSync와 공통)
    const _restoreVer = _bumpWsVersion(updates);
    // ★ Problem 3 수정: 업로드 전에 dirty set을 스냅샷으로 복사해 두고
    //   실패 시 해당 id들을 다시 dirty로 복원 → 재시도 시 누락 방지
    const _deltaSnap  = _takeOrderDeltaSnapshot(); // ★ v164
    const dirtySnap   = _deltaSnap.dirty;
    const deletedSnap = _deltaSnap.deleted;
    // ★ Problem 2 수정: 업로드 진행 중에는 리스너가 echo를 덮어쓰지 못하도록 가드 설정
    _syncGuard = true;
    _syncGuardSetAt = Date.now();
    // ★ 업로드 직전 lastHash 선점 갱신 → 리스너 echo 수신 시 hash 일치로 무시
    // ★ v191: 빈 목록은 null로 올라가므로 키 존재로 판단
    if ('clients' in updates)    lastHash.clients = ch;
    if (ordersChanged)           lastHash.orders  = ohFinal;
    if ('prices' in updates)     lastHash.prices  = ph;
    if ('stockItems' in updates) lastHash.stock   = sh;
    setSyncStatus('syncing');
    // ★ v117: write 직전 isConnected 재확인 — 소켓이 이미 끊겼으면 즉시 실패 처리
    if (!isConnected) {
        diagLog('⏭ 동기화 종료', '업로드 직전 연결 끊김 감지 → hash 롤백');
        _rollbackSyncHashes(updates, ordersChanged);
        dirtySnap.forEach(id   => _dirtyOrders.add(id));
        deletedSnap.forEach(id => _deletedOrders.add(id));
        _restoreVer();
        _syncGuard = false;
        // ★ v145 fix: 즉시 🔴 대신 다른 끊김 감지와 동일하게 🟡 재연결 중 + 15초 유예.
        // 방금 입력한 전표는 바로 위에서 dirty set에 복원해 뒀으므로 재연결되면 자동 재시도된다 —
        // 데이터 유실 없이 화면 표시만 다른 끊김 경로와 일관되게 맞춘다.
        _beginErrorGrace(15000);
        return;
    }
    // ★ v182: update()가 동기적으로 던지는 예외(undefined/NaN 등)도 아래 .catch로 흘러가도록 Promise 안에서 호출 + 데이터 보정
    _withTimeout(Promise.resolve().then(() => workspaceRef.update(_fbSanitize(updates, 'debouncedSync'))), 8000, 'orders.update')
        .then(() => {
            _syncExcRetry = 0;
            diagLog('✅ 동기화 성공');
            // ★ v164: 이번에 올린 id만 추적에서 제거 — 업로드 중 새로 생긴 변경은 남겨 둔다
            _releaseOrderDeltaSnapshot(_deltaSnap);
            _syncGuard = false;
            setSyncStatus('online');
            // ★ v199: 업로드 중 도착했던 타기기 변경 — 옛 스냅샷을 재처리하지 않고 서버 최신본을 다시 받아 반영
            //   (업로드 시작 때 _bumpWsVersion으로 올린 version에 막혀 버려지던 문제)
            if (_pendingRemoteRefetch) _flushPendingRemoteRefetch();
            // ★ v164: 업로드 중 생긴 변경이 남아 있으면 한 번 더 예약 (그 사이의 debouncedSync 호출은 _syncGuard로 건너뛰었음)
            if (_dirtyOrders.size || _deletedOrders.size) debouncedSync();
        })
        .catch(e => {
            diagLog('❌ 동기화 실패', String(e && e.message || e));
            // 실패 시 lastHash 롤백 → 다음 saveData() 때 재시도
            _rollbackSyncHashes(updates, ordersChanged);
            // ★ Problem 3 수정: 스냅샷된 dirty/deleted id 복원
            dirtySnap.forEach(id   => _dirtyOrders.add(id));
            deletedSnap.forEach(id => _deletedOrders.add(id));
            _restoreVer();
            _syncGuard = false;
            console.error('동기화 실패:', e);
            setSyncStatus('error');
            // ★ v199: 업로드 실패해도 보류됐던 타기기 변경은 서버 최신본 재조회로 처리 (유실 방지)
            if (_pendingRemoteRefetch) _flushPendingRemoteRefetch();
        });
}

const debouncedSync = debounce(async () => {
    // ★ v182: 업로드 준비 중 어떤 예외가 나도 _syncGuard가 잠긴 채 "동기화 중…"에 멈추지 않도록 보호
    try {
        await _debouncedSyncImpl();
    } catch (e) {
        diagLog('❌ 동기화 예외', String(e && e.message || e));
        console.error('동기화 예외:', e);
        lastHash.clients = ''; lastHash.orders = ''; lastHash.prices = ''; lastHash.stock = '';
        _syncGuard = false;
        setSyncStatus('error');
        if (_syncExcRetry < 3 && isConnected) { _syncExcRetry++; setTimeout(() => debouncedSync(), 4000); }
    }
}, 800);

// ─── 금액 입력 필드 콤마 자동 포매터 ───────────────────────────────────────
// 금액 필드: itemPrice / ppAmount / ppTransferAmt / ppCashAmt
//           peAmount / oeditNewPrice / qpDiscountAmt

/** 금액 input 엘리먼트에 콤마 포매팅 초기화 */
function _initMoneyInput(el) {
    if (!el || el.dataset.moneyInited) return;
    el.dataset.moneyInited = '1';

    // el을 클로저로 직접 참조 (this 바인딩 문제 방지)
    function applyFormat() {
        const raw = el.value.replace(/[^0-9]/g, '');
        if (!raw) { el.value = ''; return; }
        const formatted = Number(raw).toLocaleString('ko-KR');
        if (el.value !== formatted) {
            el.value = formatted;
            try { el.setSelectionRange(formatted.length, formatted.length); } catch(e) {}
        }
    }

    // input: 일반 입력 / keyup: 안드로이드 IME 누락 보완 / change: 포커스 아웃 시 최종 보정
    el.addEventListener('input',  applyFormat);
    el.addEventListener('keyup',  applyFormat);
    el.addEventListener('change', applyFormat);

    el.addEventListener('focus', function () {
        setTimeout(() => { try { el.select(); } catch(e) {} }, 0);
    });
}

/** data-money 속성 가진 모든 필드에 일괄 초기화 */
function _initAllMoneyInputs() {
    document.querySelectorAll('[data-money]').forEach(_initMoneyInput);
}

/** 금액 input에서 순수 숫자 추출 */
function _moneyVal(id) {
    const el = document.getElementById(id);
    if (!el) return 0;
    return parseInt(el.value.replace(/[^0-9]/g, ''), 10) || 0;
}

/** 금액 input에 숫자를 콤마 포맷으로 세팅 */
function _setMoneyVal(id, num) {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = (num > 0) ? Number(num).toLocaleString('ko-KR') : '';
}

// ─── settlement / stock / unpaid 탭 조건부 즉시 렌더 헬퍼 ───
// 각 함수에서 반복되던 동일 패턴을 하나로 통합
function _refreshSettlementIfActive() {
    _markDirty('settlement');
    if (document.getElementById('pane-settlement')?.classList.contains('active')) {
        _dirty['settlement'] = false;
        if (settleUnit === 'monthly')   renderSettlement();
        if (settleUnit === 'daily')     renderSettlementDaily();
        if (settleUnit === 'quarterly') renderSettlementQuarterly();
    }
}
function _refreshStockIfActive() {
    _markDirty('stock');
    if (document.getElementById('pane-stock')?.classList.contains('active')) {
        renderStock(); _dirty['stock'] = false;
    }
}
function _refreshUnpaidIfActive() {
    if (document.getElementById('pane-unpaid')?.classList.contains('active')) renderUnpaid();
}

// ─── 메모 즉시 동기화 헬퍼 (메모 저장/삭제 공통 패턴) ───
function _saveAndFlush() {
    // ★ v119: saveData(true)가 즉시 _flushSync를 호출하므로 별도 _flushSync 불필요
    // _syncGuard 중이면 saveData(true) 내부에서 debouncedSync로 fallback됨
    saveData(true);
    saveToLocal();
}

// ★ v195: 데이터 서명 — 내용이 실제로 바뀐 저장에만 '로컬 변경 시각'을 갱신하기 위함
function _dataSig() {
    try { return dataHash(clients) + '|' + dataHash(orders) + '|' + dataHash(prices) + '|' + dataHash(stockItems); }
    catch (e) { return null; }
}
let _lastSavedSig = _dataSig();   // 로드 직후 상태 기준

function saveData(immediate) {
    invalidateOrdersCache();
    // ★ v195 fix: 내용이 그대로인 저장(예: 재고 탭 첫 진입의 이월 계산이 바꿀 게 없을 때)이
    //   lastLocalUpdated만 앞당기면, 다음 자동 연결이 '로컬이 더 최신'으로 오판해
    //   서버의 거래처·재고·단가를 통째로 덮어쓰게 된다(다른 기기 변경이 사라질 수 있음).
    //   → 내용이 실제로 바뀐 경우에만 로컬 변경 시각을 갱신한다.
    _cleanPrices();
    const _sig = _dataSig();
    const _changed = _sig === null || _lastSavedSig === null || _sig !== _lastSavedSig;
    if (_sig !== null) _lastSavedSig = _sig;
    if (_changed) {
        _localWriteTime = Date.now();
        localStorage.setItem('lastLocalUpdated', new Date().toISOString()); // 로컬 변경 시각 기록
    }
    saveToLocal();
    if (isConnected) {
        if (immediate && !_syncGuard && !_flushSyncInProgress) {
            // ★ v119: 중요 저장(납품 등록·수금 등)은 debounce 대기 없이 즉시 Firebase 업로드
            // → 백그라운드 진입 전에 이미 업로드 완료 상태를 만들어 flushSync 부담 최소화
            diagLog('⚡ saveData 즉시 업로드', '백그라운드 진입 전 선제 동기화');
            debouncedSync.cancel();
            _flushSync(); // 800ms 대기 없이 즉시 전송
        } else {
            debouncedSync();
        }
    }
    _markDirty('dashboard','clients','unpaid','delivery','history','settlement','settings');
    _renderActiveIfDirty();
}

