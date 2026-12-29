// ╔══════════════════════════════════════════════════════════════╗
// ║  § CRM 연동  결제 양방향 동기 (거래장 → CRM 역방향 패치)             ║
// ╚══════════════════════════════════════════════════════════════╝

// ─── CRM 연동 설정 (결제 양방향 동기) ───────────────────────────────────────
// CRM 앱의 Firebase 프로젝트 설정값을 입력하세요.
// 비워두면 CRM 역방향 패치가 비활성화됩니다.
const CRM_FIREBASE_CFG = {
    apiKey:            "AIzaSyBfSu4_0u_7nSEqo9-HQVKINgF_l59YkE8",
    authDomain:        "crm-accounting-d7bd0.firebaseapp.com",
    databaseURL:       "https://crm-accounting-d7bd0-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId:         "crm-accounting-d7bd0",
    storageBucket:     "crm-accounting-d7bd0.firebasestorage.app",
    messagingSenderId: "329588634587",
    appId:             "1:329588634587:web:ebf56826605b7263486dfe",
};

// ★ v177: CRM 연동 사용 스위치. CRM 연동을 시작하기 전까지는 false — 입금 처리마다 외부 CRM DB를 조회하던 호출과
//   재시도 큐 적재를 모두 끈다. 연동을 시작할 때 true로 바꾸면 된다(위 CRM_FIREBASE_CFG 설정값은 그대로 보존).
const CRM_SYNC_USER_ON = false;

// CRM 연동 활성화 여부 (스위치가 켜져 있고 databaseURL이 있을 때만)
const CRM_SYNC_ENABLED = CRM_SYNC_USER_ON && !!(CRM_FIREBASE_CFG.databaseURL);

// ─── CRM Firebase Named Instance 확보 ────────────────────────────────────────
function _getCrmApp() {
    if (!CRM_SYNC_ENABLED) return null;
    try { return firebase.app('crm_link'); }
    catch (e) { return firebase.initializeApp(CRM_FIREBASE_CFG, 'crm_link'); }
}

/**
 * 거래장에서 결제 처리 후 → CRM Firebase의 해당 transaction 결제 필드 동기화
 * CRM에서 이미 _napumId 로 연결된 거래(transaction)만 패치합니다.
 *
 * @param {string} orderId  - 거래장 order.id
 * @param {object} order    - 결제 처리된 order 객체 (isPaid, paidAmount, paidAt, paidMethod 포함)
 */
async function _patchCrmTransaction(orderId, order) {
    if (!CRM_SYNC_ENABLED) return false;
    if (typeof firebase === 'undefined') return false;

    // 거래장 workspaceId 확보
    // 공유 납품 전표(_sharedWsId가 있는 전표)는 원본 워크스페이스(A)의 wsId로 napumKey 구성
    let wsId;
    if (order && order._sharedWsId) {
        // 공유 전표: A의 워크스페이스 ID 사용 (CRM의 _napumId는 A_wsId:orderId 형식)
        wsId = order._sharedWsId;
    } else {
        wsId = localStorage.getItem('workspaceId');
    }
    if (!wsId) { console.warn('[CRM패치] workspaceId 없음'); return false; }

    // CRM에서 이 order를 가리키는 napumKey 형식: "wsId:orderId"
    const napumKey = `${wsId}:${orderId}`;

    try {
        const crmDb = _getCrmApp().database();

        // CRM transactions 에서 _napumId === napumKey 인 항목 검색
        const txSnap = await crmDb.ref('transactions').orderByChild('_napumId').equalTo(napumKey).once('value');
        if (!txSnap.exists()) {
            console.info('[CRM패치] 해당 napumKey의 CRM 거래 없음 (아직 미동기):', napumKey);
            return null; // ★ v114: null = 미연동(재시도 불필요), false = 오류(재시도 필요), true = 성공
        }

        // 결제 필드 구성
        const _isPaid = !!order.isPaid;
        const patch = {
            status:     _isPaid ? '수금완료' : (order.paidAmount > 0 ? '부분수금' : '미수금'),
            paidAmount: order.paidAmount || 0,
            // 완납취소 시 null로 명시 — || 연산자로 현재 시각/cash가 잘못 채워지는 것을 방지
            paidAt:     _isPaid ? (order.paidAt || new Date().toISOString()) : null,
            paidMethod: _isPaid ? (order.paidMethod || 'cash') : null,
            paidMethodDetail: _isPaid ? (order.paidMethodDetail || null) : null,
            discount:   order.discount || null,
            updatedAt:  new Date().toISOString(),
            // 거래장 우선권 플래그: CRM이 이 필드를 다시 덮어쓰지 않도록
            // (단, CRM에서 다시 처리하면 crmControlled=true로 재취득)
            dlControlled: true,
        };

        // 매칭된 CRM transaction(들) 모두 패치
        const updates = {};
        txSnap.forEach(child => {
            Object.keys(patch).forEach(k => {
                updates[`transactions/${child.key}/${k}`] = patch[k];
            });
        });
        await crmDb.ref('/').update(updates);

        console.info('[CRM패치] 성공:', napumKey, '→ status:', patch.status, 'paidAmount:', patch.paidAmount);
        return true;
    } catch (e) {
        console.warn('[CRM패치] 실패:', e.message, '| napumKey:', napumKey);
        return false;
    }
}

/**
 * 결제 처리 후 CRM 역방향 패치 공통 헬퍼.
 * toast는 호출부에서 이미 표시하므로 여기선 추가 toast만 띄움.
 */
function _afterDlPayPatch(orderId, order) {
    if (!CRM_SYNC_ENABLED) return;
    _patchCrmWithRetry(orderId, order, 0);
}

const _CRM_RETRY_DELAYS = [2000, 5000, 15000, 60000]; // 1·2·3·4차 재시도 간격(ms)

// ★ v114: CRM 패치 실패 큐 — 앱 재시작 후에도 재시도 보장
const _CRM_FAIL_QUEUE_KEY = '_crmPatchFailQueue';

function _getCrmFailQueue() {
    try { return JSON.parse(localStorage.getItem(_CRM_FAIL_QUEUE_KEY) || '[]'); } catch { return []; }
}
function _saveCrmFailQueue(q) {
    try { localStorage.setItem(_CRM_FAIL_QUEUE_KEY, JSON.stringify(q)); } catch(e) {}
}

/** ★ v114: 앱 시작 시 또는 Firebase 재연결 시 CRM 실패 큐 일괄 재시도 */
async function _flushCrmFailQueue() {
    if (!CRM_SYNC_ENABLED) return;
    const queue = _getCrmFailQueue();
    if (!queue.length) return;
    const remaining = [];
    let successCnt = 0;
    for (const item of queue) {
        // ★ v114: _patchCrmTransaction은 예외를 내부에서 흡수하므로 try-catch 불필요
        // 반환값: true=성공, null=CRM에 거래없음(미연동), false=오류발생
        const result = await _patchCrmTransaction(item.orderId, item.order);
        if (result === true) {
            successCnt++;
            // 성공 — remaining에 추가 안 함 (제거)
        } else if (result === null) {
            // CRM에 거래 없음(미연동) — 재시도해도 같은 결과이므로 제거
            console.info('[CRM큐] 미연동 항목 제거:', item.orderId);
        } else {
            // result === false: 오류 발생 — 재시도 큐에 유지
            const fc = (item.failCount || 0) + 1;
            if (fc >= 6) {
                console.warn('[CRM큐] 최대 재시도(6회) 초과 — 항목 제거:', item.orderId);
            } else {
                remaining.push({ ...item, failCount: fc });
            }
        }
    }
    _saveCrmFailQueue(remaining);
    if (successCnt > 0) toast(`📊 CRM 미반영 결제 ${successCnt}건 복구됨`, 'var(--green)', 3000);
}

function _patchCrmWithRetry(orderId, order, attempt) {
    _patchCrmTransaction(orderId, order)
        .then(ok => {
            // ★ v118: true/null/false 명시 분기 (null은 falsy라 if(ok)로는 구분 불가)
            if (ok === true) {
                toast('📊 CRM에도 반영됨', 'var(--green)', 2500);
                // 성공 시 fail 큐에서 제거
                const q = _getCrmFailQueue().filter(i => i.orderId !== orderId);
                _saveCrmFailQueue(q);
            } else if (ok === null) {
                // CRM에 거래 없음 — 재시도 불필요 (연동 전 주문)
                console.info('[CRM패치] 미연동 주문 (CRM에 거래 없음):', orderId);
            } else {
                // false: 오류 발생 — catch로 넘기지 않으므로 여기서 재시도
                console.warn(`[CRM패치] 실패 반환 (시도 ${attempt + 1})`);
                if (attempt < _CRM_RETRY_DELAYS.length) {
                    const delay = _CRM_RETRY_DELAYS[attempt];
                    setTimeout(() => _patchCrmWithRetry(orderId, order, attempt + 1), delay);
                } else {
                    const q = _getCrmFailQueue();
                    const existIdx = q.findIndex(i => i.orderId === orderId);
                    const entry = { orderId, order, failCount: attempt + 1, savedAt: new Date().toISOString(), lastError: 'false returned' };
                    if (existIdx >= 0) q[existIdx] = entry; else q.push(entry);
                    _saveCrmFailQueue(q);
                    toast('⚠️ CRM 반영 실패 — 다음 연결 시 자동 재시도됩니다', 'var(--orange)', 5000);
                }
            }
        })
        .catch(e => {
            console.warn(`[CRM패치] 실패 (시도 ${attempt + 1}):`, e.message);
            if (attempt < _CRM_RETRY_DELAYS.length) {
                // 지수 백오프 재시도
                const delay = _CRM_RETRY_DELAYS[attempt];
                console.info(`[CRM패치] ${delay / 1000}초 후 재시도 (${attempt + 2}차)`);
                setTimeout(() => _patchCrmWithRetry(orderId, order, attempt + 1), delay);
            } else {
                // ★ v114: 최대 재시도 초과 → localStorage에 저장 (앱 재시작 후 재시도)
                console.warn('[CRM패치] 최대 재시도 초과 → fail 큐 저장:', orderId);
                const q = _getCrmFailQueue();
                const existIdx = q.findIndex(i => i.orderId === orderId);
                const entry = { orderId, order, failCount: attempt + 1, savedAt: new Date().toISOString(), lastError: e.message };
                if (existIdx >= 0) q[existIdx] = entry;
                else q.push(entry);
                _saveCrmFailQueue(q);
                toast('⚠️ CRM 반영 실패 — 다음 연결 시 자동 재시도됩니다', 'var(--orange)', 5000);
            }
        });
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  § 공유 내역 편집 헬퍼 — B가 A의 Firebase에 직접 반영             ║
// ╚══════════════════════════════════════════════════════════════╝

// ★ v192p3: 트랜잭션 결과 스냅샷에 '서버 데이터가 없다'고 확인되는 경우에만 true.
//   exists()가 없는 모의·구버전 환경은 val()로 판정하고, 판정할 수 없으면 데이터가 있는 것으로 본다.
function _txSnapshotMissing(sn) {
    if (!sn) return false;
    if (typeof sn.exists === 'function') return !sn.exists();
    if (typeof sn.val === 'function') return sn.val() == null;
    return false;
}

/**
 * 공유 내역(o._sharedWsId가 있는 전표)의 변경을 A의 Firebase에 저장
 * @param {string} wsId       - A의 워크스페이스 ID
 * @param {string} orderId    - 전표 ID
 * @param {object|null} patch - null이면 삭제, 아니면 업데이트할 필드
 */
async function _patchSharedOrder(wsId, orderId, patch) {
    if (!wsId || !orderId) return false;
    if (typeof firebase === 'undefined' || !firebase.apps.length) {
        toast('❗ 공유 내역 수정은 Firebase 연결이 필요합니다', 'var(--red)', 3500);
        return false;
    }
    try {
        const ref = firebase.database().ref(`workspaces/${wsId}/orders/${orderId}`);
        if (patch === null) {
            // ★ v191: 응답이 오지 않는 상황(배·부두 등 약한 신호)에서도 멈추지 않게 타임아웃
            await _withTimeout(ref.remove(), 8000, 'sharedOrder.remove');
        } else {
            // ★ v114: transaction으로 충돌 방지 + revision 증가 + ServerValue.TIMESTAMP
            // ★ v192p3: 상대가 전표를 먼저 삭제했으면 콜백이 current=null 을 받아 '아무것도 쓰지 않는'
            //   트랜잭션으로 끝난다. 이때 SDK는 committed:true + 빈 스냅샷을 돌려주므로 committed 만 보면
            //   성공으로 오판한다(캐시 수정·보관함 정리·return true). 그래서 ①결과 스냅샷에 전표가 실제로
            //   남아 있는지, ②중단(committed:false: 재시도 초과·충돌)되지 않았는지를 함께 확인한다.
            const txRes = await _withTimeout(ref.transaction(current => {
                if (!current) return current; // 삭제된 전표면 그대로 둔다(반영 여부는 아래 결과로 판정)
                return {
                    ...current,
                    ...patch,
                    revision:  (current.revision || 0) + 1,
                    updatedAt: firebase.database.ServerValue.TIMESTAMP,
                };
            }), 8000, 'sharedOrder.transaction');
            const _snapGone = !!txRes && _txSnapshotMissing(txRes.snapshot);
            if (txRes && (txRes.committed === false || _snapGone)) {
                if (_snapGone) {
                    // 서버에 전표가 없다고 확인된 경우 → 이 기기 목록에서도 정리(유령 전표가 계속 보이지 않게)
                    const _goneIdx = _sharedOrdersCache.findIndex(o => o.id === orderId);
                    if (_goneIdx >= 0) _sharedOrdersCache.splice(_goneIdx, 1);
                    toast('⚠️ 이미 삭제된 전표입니다 — 상대방이 삭제해 수정이 반영되지 않았습니다', 'var(--orange)', 4000);
                } else {
                    // 전표는 남아 있지만 경합·재시도 초과로 중단됨 → 내용은 건드리지 않고 다시 시도하도록 안내
                    toast('⚠️ 상대방이 먼저 바꿔 반영하지 못했습니다 — 잠시 후 다시 시도해 주세요', 'var(--orange)', 4000);
                }
                return false;
            }
        }
        // _sharedOrdersCache 즉시 갱신
        if (patch === null) {
            const idx = _sharedOrdersCache.findIndex(o => o.id === orderId);
            if (idx >= 0) _sharedOrdersCache.splice(idx, 1);
        } else {
            const cached = _sharedOrdersCache.find(o => o.id === orderId);
            if (cached) Object.assign(cached, patch);
        }
        // ★ v192: 서버에 정상 반영됐으니 보관함에 남은 같은 전표의 옛 항목을 지운다
        //   (나중에 '재시도'로 옛 내용이 서버의 최신 내용을 덮어쓰는 사고 방지)
        if (typeof _purgeDeadSharedEntries === 'function') _purgeDeadSharedEntries(wsId, [orderId]);
        return true;
    } catch(e) {
        // ★ v191: 오프라인·타임아웃이면 사용자가 한 변경을 잃지 않게 화면에 반영하고 대기 큐에 넣는다
        //   (다음 연결 때 자동으로 다시 보낸다). 권한 오류는 재시도해도 안 되므로 실패로 알린다.
        const _denied = !!(e && (e.code === 'PERMISSION_DENIED' || /permission[_ -]?denied/i.test(String(e.message || ''))));
        if (!_denied) {
            if (patch === null) {
                const idx = _sharedOrdersCache.findIndex(o => o.id === orderId);
                if (idx >= 0) _sharedOrdersCache.splice(idx, 1);
                if (typeof _queueSharedOrderDelete === 'function') _queueSharedOrderDelete(wsId, orderId);
            } else {
                const cached = _sharedOrdersCache.find(o => o.id === orderId);
                if (cached) Object.assign(cached, patch);
                const _retryOrder = cached || { id: orderId, _sharedWsId: wsId, ...patch };
                if (typeof _queueSharedOrderPatchForRetry === 'function') _queueSharedOrderPatchForRetry(_retryOrder);
            }
            console.warn('[공유편집] 저장 지연 — 대기 큐에 보관:', e && e.message);
            toast('⚠️ 공유 내역 저장이 지연됐습니다 — 연결되면 자동으로 다시 보냅니다', 'var(--orange)', 4000);
            return true;
        }
        console.error('[공유편집] Firebase 오류:', e);
        toast('❗ 공유 내역 저장 실패: ' + e.message, 'var(--red)', 4000);
        return false;
    }
}

/**
 * ★ v203: 거래처 이름이 바뀌어도 상대방 워크스페이스(공유 대납 전표)의 clientName은 절대 바꾸지 않는다.
 *   v201에서는 _sharedOrdersCache의 clientName까지 새 이름으로 바꾸고 상대방 서버에 _patchSharedOrder({ clientName })까지 보냈다.
 *   그러나 공유 전표의 clientName은 상대방 워크스페이스의 거래처 이름이다 — 상대방 거래처 목록(sharedClients)은
 *   옛 이름 그대로라 미수금이 갈라지고, 상대방의 공유 필터(allowedNames)에 걸려 전표가 보이지 않게 될 수 있었다.
 *   v203부터는 상대방 서버 전송(_patchSharedOrder) 0건, 공유 캐시의 clientName도 원본 그대로 둔다.
 *   대신 '옛 이름 → 내 거래처 id' 별칭만 이 기기에 기억해(_rememberClientRenameAlias), 미수금 집계 키(_orderClientKey)가
 *   옛 이름으로 남아 있는 공유 전표를 같은 거래처로 묶는다(로컬 집계 전용 — 서버로 보내지 않음).
 *   반환: 옛 이름으로 남아 있는 공유 전표 수(참고용 — 아무것도 변경하지 않음)
 */
function _renameSharedClientOrders(oldName, newName) {
    try {
        const oldT = (oldName == null ? '' : String(oldName)).trim();
        const newT = (newName == null ? '' : String(newName)).trim();
        if (!oldT || !newT || oldT === newT) return 0;
        const affected = (typeof _sharedOrdersCache !== 'undefined' && Array.isArray(_sharedOrdersCache))
            ? _sharedOrdersCache.filter(o => o && String(o.clientName || '').trim() === oldT).length : 0;
        // 상대방 서버·공유 캐시의 전표는 건드리지 않는다 (_patchSharedOrder 호출 0건)
        // 내 거래처 id를 옛 이름에 매핑해 두면 _orderClientKey가 공유 전표(옛 이름 그대로)를 같은 거래처로 묶는다
        if (typeof _rememberClientRenameAlias === 'function') {
            const c = (typeof clients !== 'undefined' && Array.isArray(clients))
                ? clients.find(cl => cl && cl.name === newT) : null;
            _rememberClientRenameAlias(oldT, c ? c.id : null);
        }
        return affected;
    } catch (e) { return 0; }
}

/**
 * orders 또는 _sharedOrdersCache에서 전표 ID로 전표를 찾아 반환
 * @returns {{ order, isShared, sharedWsId }}
 */
function _findOrderAnywhere(id) {
    const myOrder = orders.find(o => o.id === id);
    if (myOrder) return { order: myOrder, isShared: false, sharedWsId: null };
    const sharedOrder = _sharedOrdersCache.find(o => o.id === id);
    if (sharedOrder) return { order: sharedOrder, isShared: true, sharedWsId: sharedOrder._sharedWsId };
    return null;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  § CRM 일괄 재동기화 — 놓친 거래/결제 따라잡기 (v99)              ║
// ╚══════════════════════════════════════════════════════════════╝

/**
 * 결제 정보가 있는 모든 전표(내 전표 + 공유 전표)를 CRM에 일괄 재패치합니다.
 * - 일시적 오류·오프라인 등으로 CRM에 반영되지 못한 결제 내역을 따라잡기 위한
 *   수동 "재동기화" 기능입니다.
 * - _patchCrmTransaction은 CRM에 해당 napumKey 거래가 없으면 조용히 스킵하므로
 *   안전하게 전체를 순회해도 무방합니다(미연동 주문은 통계에서 "미연동"으로 집계).
 * - Firebase RTDB 과다 호출 방지를 위해 순차 처리 + 약간의 딜레이를 둡니다.
 */
async function resyncAllPaymentsToCrm() {
    if (!CRM_SYNC_ENABLED) {
        toast('❗ CRM 연동이 꺼져 있습니다 (crm-sync.js의 CRM_SYNC_USER_ON · CRM_FIREBASE_CFG 확인)', 'var(--red)');
        return;
    }
    if (typeof firebase === 'undefined' || !firebase.apps.length || !isConnected) {
        toast('❗ Firebase에 연결된 상태에서만 재동기화할 수 있습니다', 'var(--red)');
        return;
    }

    // 결제(완납/부분/미수 전환 등) 정보가 한 번이라도 기록된 전표만 대상
    const targets = [
        ...orders,
        ..._sharedOrdersCache,
    ].filter(o => !o.isVoid && (o.isPaid || (o.paidAmount || 0) > 0));

    if (!targets.length) {
        toast('✅ 재동기화할 결제 내역이 없습니다');
        return;
    }

    toast(`🔄 CRM 재동기화 시작 — ${targets.length}건 확인 중...`, 'var(--accent)', 3000);

    let synced = 0, skipped = 0, failed = 0;
    for (const o of targets) {
        try {
            const ok = await _patchCrmTransaction(o.id, o);
            if (ok) synced++; else skipped++;
        } catch (e) {
            failed++;
            console.warn('[CRM재동기화] 오류:', o.id, e.message);
        }
        // RTDB 과다 호출 방지 — 건당 약간의 간격
        await new Promise(r => setTimeout(r, 150));
    }

    const summary = `🔄 CRM 재동기화 완료 — 반영 ${synced}건 / 미연동 ${skipped}건` +
        (failed > 0 ? ` / 실패 ${failed}건` : '');
    toast(summary, failed > 0 ? 'var(--orange)' : 'var(--green)', 5000);
    console.info('[CRM재동기화]', { total: targets.length, synced, skipped, failed });
}
