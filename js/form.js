// ╔══════════════════════════════════════════════════════════════╗
// ║  § 7  납품 등록                                                  ║
// ╚══════════════════════════════════════════════════════════════╝

function normItemName(n) {
    return (n||'').trim().replace(/\s+/g,' ').toLowerCase();
}

function findStockByName(name) {
    const key = normItemName(name);
    return stockItems.find(s => normItemName(s.name) === key);
}

// ─── 납품 등록 ───

// ── 재고 재계산 (수동 실행 전용 — 재고 탭 🔄 버튼에서 호출)
// 오늘 납품 전표 기준으로 출고 누락된 품목을 보완. 자동 차감 ON 시에만 동작.
// ★ v173: '품목 × 거래처' 단위로 '전표가 요구하는 재고 변화량'과 '이력에 이미 반영된 변화량'을 비교해 부족분만 보충한다.
//   예전엔 이력의 수량이 전표 수량과 정확히 같을 때만 '이미 반영됨'으로 봐서, 수량을 고치거나(20→25)
//   타인거래→내거래로 바꾼 전표(수정보정 이력)와 품목 등록 때 반영된 납품은 재계산 때마다 한 번 더 차감되었다.
// ★ v201: 재고 이력 사유 문자열에서 거래처 이름을 꺼낸다.
//   예: '납품차감(가나식당)' → '가나식당', '납품삭제복구(가나식당(신)·2026-12-29)' → '가나식당(신)',
//       '납품차감(가나식당) [재계산]' → '가나식당' (거래처 이름 자체에 괄호가 들어갈 수 있어 첫 '('부터 마지막 ')'까지로 자른다)
function _stockLogClientName(reason) {
    const s = String(reason || '').replace(/\s*\[재계산\]\s*$/, '');
    const a = s.indexOf('(');
    const b = s.lastIndexOf(')');
    if (a < 0 || b <= a) return '';
    return s.slice(a + 1, b).split('·')[0].trim();
}

// ★ v201: 거래처 이름이 바뀌면 재고 이력 사유의 '(옛이름)' / '(옛이름·'을 새 이름으로 바꾼다.
//   재고 재계산(recalcStockFromOrders)은 이력 사유의 거래처 이름으로 '이미 차감된 납품'을 판별하므로,
//   이름만 바꿔 두면 그 납품을 다시 차감(이중 차감)하게 된다.
//   반환: 바뀐 로그 수
function _renameClientStockLogs(oldName, newName) {
    const oldT = (oldName == null ? '' : String(oldName)).trim();
    const newT = (newName == null ? '' : String(newName)).trim();
    if (!oldT || !newT || oldT === newT) return 0;
    let n = 0;
    (typeof stockItems !== 'undefined' ? stockItems : []).forEach(si => {
        ((si && si.log) || []).forEach(l => {
            if (!l || typeof l.reason !== 'string' || !l.reason) return;
            let r = l.reason.replace('(' + oldT + ')', '(' + newT + ')');
            r = r.replace('(' + oldT + '·', '(' + newT + '·');
            if (r !== l.reason) { l.reason = r; n++; }
        });
    });
    return n;
}

// ★ v201: 전표의 납품일자를 바꾸면 그 전표로 생긴 재고 이력의 기준 날짜(originalDate)를 새 날짜로 옮긴다.
//   재고 재계산은 (originalDate || date)가 오늘인 이력으로 '이미 차감된 납품'을 판별하므로,
//   날짜만 바꾸면 같은 납품을 오늘 것으로 보고 다시 차감(이중 차감)하게 된다.
// ★ v203: 예전에는 (거래처 이름 + 옛 날짜)으로만 매칭해서, 같은 날 같은 거래처 전표가 2건이면 1건만 옮겨도
//   두 건의 이력이 모두 이동 → 🔄 재계산이 남은 1건을 못 찾아 다시 차감(이중 차감)했다.
//   이력마다 orderId를 기록하고:
//     ① orderId가 있는 이력은 같은 orderId인 것만 정확히 이동한다.
//     ② orderId가 없는 과거 이력(v2.0.2 이하)은 같은 날·같은 거래처의 전표가 1건뿐이면 전부 이동한다.
// ★ v204: 같은 날·같은 거래처 전표가 2건 이상이면 ①의 orderId 이력은 그대로 두고, orderId 없는 과거 이력만
//   '옮기는 전표의 품목별 재고 변화량'만큼 수량 분할해 옮긴다(첨부본 로직 통합):
//     · 형제 전표에 없는 품목 → 그 품목의 과거 이력 전부 이동.
//     · 형제 전표에 있는 품목 → 같은 부호(납품 −, 반품 +)의 과거 이력 중 수량이 딱 맞는 이력부터 골라
//       합계가 옮기는 전표의 변화량(rest)이 될 때까지 이동. 한 이력이 남은 몫보다 크면 한 줄을
//       '옮길 몫(qty: rest, originalDate: newDate)'과 '남길 몫(qty: q - rest, 기존 originalDate)'으로 나눈다.
//       before/after는 원본 그대로 두고 qty만 분할하며, 분할 조각에 capped/requested 표시는 옮기지 않는다.
//       (①에서 같은 orderId 이력이 이미 옮겨졌으면 그만큼을 빼고 남은 몫만 과거 이력에서 당긴다 —
//        새 전표(orderId 이력)와 과거 전표가 같은 날 섞여 있을 때 과거 이력을 이중으로 옮기지 않게.)
//   안전장치: 재고에 반영되지 않는 전표(isVoid·delegatedBy·isReturn&&noStock)는 이력 무변경,
//     첫 인자가 문자열(기존 시그니처)이면 같은 날 전표 2건 이상일 때 과거 이력은 건드리지 않는다.
//     옮기는 전표의 품목은 수정 전 상태(o.items)를 읽는다(history.js가 o.items를 바꾸기 전에 호출).
//   호환: 첫 인자는 거래처 이름(문자열, 기존 시그니처) 또는 전표 객체({clientName, id, items}) 모두 허용.
//   반환: 옮긴 로그 수(분할로 새로 옮긴 줄도 1건으로 센다)
function _moveOrderStockLogDate(orderOrClient, oldDate, newDate, orderId) {
    let c, oid, movingOrder = null;
    if (orderOrClient && typeof orderOrClient === 'object') {
        movingOrder = orderOrClient;
        c = (orderOrClient.clientName == null ? '' : String(orderOrClient.clientName)).trim();
        oid = (orderId != null && orderId !== '') ? String(orderId)
             : (orderOrClient.id != null ? String(orderOrClient.id) : '');
    } else {
        c = (orderOrClient == null ? '' : String(orderOrClient)).trim();
        oid = (orderId != null && orderId !== '') ? String(orderId) : '';
    }
    if (!c || !oldDate || !newDate || oldDate === newDate) return 0;
    const oidS = oid ? String(oid) : '';
    // ★ v204: 재고에 반영되지 않는 전표(타인거래·대납·재고 미반영 회수)는 재고 이력에 손대지 않는다
    if (movingOrder && (movingOrder.isVoid || movingOrder.delegatedBy || (movingOrder.isReturn && movingOrder.noStock))) return 0;
    const orderList = ((typeof orders !== 'undefined' && Array.isArray(orders)) ? orders : []);
    const _isStockOrder = o => !!(o && !o.isVoid && !o.delegatedBy && !(o.isReturn && o.noStock) && (o.items || []).length);
    // 같은 날·같은 거래처의 '재고에 반영되는' 내 전표 수 — orderId 없는 과거 이력은 1건일 때만 전부 옮긴다
    let sameDayOrders = 0;
    orderList.forEach(o => {
        if (!_isStockOrder(o)) return;
        if (o.date !== oldDate) return;
        if (String(o.clientName || '').trim() !== c) return;
        sameDayOrders++;
    });
    const stockList = (typeof stockItems !== 'undefined' && Array.isArray(stockItems)) ? stockItems : [];
    // 수량 분할은 전표 객체(items 포함)로 불렸을 때만 — 문자열 시그니처 호환
    const canSplit = !!(movingOrder && Array.isArray(movingOrder.items) && movingOrder.items.length);
    // 형제 전표 — 같은 날·같은 거래처의 재고 반영 전표 중 옮기는 전표를 제외한 것
    const siblings = (canSplit && sameDayOrders > 1)
        ? orderList.filter(o => o !== movingOrder && _isStockOrder(o) && o.date === oldDate && String(o.clientName || '').trim() === c)
        : [];
    const r6 = v => Math.round(v * 1e6) / 1e6;
    let n = 0;
    stockList.forEach(si => {
        const log = (si && si.log) || [];
        if (!log.length) return;
        // ① orderId가 기록된 이력 — 이 전표(orderId)의 이력만 이동 (v203 규칙 그대로)
        let movedOid = 0;
        log.forEach(l => {
            if (!l) return;
            if ((l.originalDate || l.date) !== oldDate) return;
            if (l.type !== 'auto' && l.type !== 'in' && l.type !== 'edit_adj' && l.type !== 'restore') return;
            if (!(l.orderId != null && l.orderId !== '')) return;
            if (!oidS || String(l.orderId) !== oidS) return;
            l.originalDate = newDate;
            movedOid = r6(movedOid + (Number(l.qty) || 0));
            n++;
        });
        // ② orderId가 없는 과거 이력 — 거래처 이름이 사유에 적힌 이력
        const mine = log.filter(l => {
            if (!l) return false;
            if ((l.originalDate || l.date) !== oldDate) return false;
            if (l.type !== 'auto' && l.type !== 'in' && l.type !== 'edit_adj' && l.type !== 'restore') return false;
            if (l.orderId != null && l.orderId !== '') return false;   // ①에서 처리
            const r = l.reason || '';
            return r.includes('(' + c + ')') || r.includes('(' + c + '·');
        });
        if (!mine.length) return;
        if (sameDayOrders <= 1) {
            // v203: 같은 날 전표가 1건뿐이면 어느 전표의 이력인지 분명 — 전부 이동
            mine.forEach(l => { l.originalDate = newDate; n++; });
            return;
        }
        if (!canSplit) return;   // 문자열 호출 + 같은 날 2건 이상 → 안전하게 건너뜀
        const same = it => !!it && findStockByName(it.name) === si;
        if (!siblings.some(o => (o.items || []).some(same))) {
            // 이 품목을 가진 형제 전표가 없으면 — 이 품목의 과거 이력은 전부 이 전표 몫
            mine.forEach(l => { l.originalDate = newDate; n++; });
            return;
        }
        // 옮기는 전표가 옛 날짜에 반영한 이 품목의 재고 변화량 (납품 −, 반품 +; 부분 차감 deducted 반영)
        // ★ v204: ①에서 같은 orderId 이력을 이미 옮겼으면 그만큼 빼고 남은 몫만 과거 이력에서 당긴다
        //   (수량을 늘린 수정보정 − 이력이 섞이면 남은 몫이 전표 변화량보다 커질 수 있어, 부호가 뒤집힐 때만 건너뜀)
        const fullChange = r6(-(movingOrder.items || []).filter(same).reduce((s, it) => s + _itemStockQty(it), 0));
        let rest = r6(fullChange - movedOid);
        if (!rest || Math.sign(rest) !== Math.sign(fullChange)) return;
        // ★ v205: v1.9.1 이전(부분차감인데 deducted 없음) 전표 보호 —
        //   그 시절 재고가 모자라 일부만 차감된 전표는 로그에 실제 차감량(−2 등)만 남고 전표 품목에는 deducted가 없다.
        //   이런 날 과거 이력을 전표 수량(요청량) 기준으로 나누면 형제 전표의 로그를 끌어와 🔄 재계산이 그만큼을 이중 차감한다.
        //   → 같은 날 같은 품목 전표들의 요청 합계와 과거 이력의 요청 합계(로그.requested, 없으면 qty)가 어긋나면
        //     이 전표 몫(과거 이력 합계 − 형제 요청 합계)만큼만 통째 이력으로 옮기고, 형제 로그는 쪼개지 않는다.
        let legacyNoSplit = false;
        {
            const _hasDeducted = it => !!(it && it.deducted != null && it.deducted !== '' && isFinite(Number(it.deducted)));
            const _movingItems = (movingOrder.items || []).filter(same);
            const _movingLegacy = _movingItems.some(it => !_hasDeducted(it));
            const _anyOidLog = log.some(l => l && l.orderId != null && l.orderId !== '' && l.date === oldDate);
            if (_movingLegacy && !_anyOidLog) {
                const _reqChange = o => r6(-(o.items || []).filter(same).reduce((s, it) => s + _itemStockQty(it), 0));
                const _sibChange = r6(siblings.reduce((s, o) => s + _reqChange(o), 0));
                const _reqTotal = r6(fullChange + _sibChange);
                const _poolReq = r6(mine.reduce((s, l) => s + (l.requested != null && l.requested !== '' && isFinite(Number(l.requested)) ? Number(l.requested) : (Number(l.qty) || 0)), 0));
                if (Math.abs(_poolReq - _reqTotal) > 1e-6) {
                    const _inferred = r6(_poolReq - _sibChange);
                    if (!_inferred || Math.sign(_inferred) !== Math.sign(fullChange) || Math.abs(_inferred) > Math.abs(fullChange) + 1e-6) return;
                    rest = r6(_inferred - movedOid);
                    if (!rest || Math.sign(rest) !== Math.sign(_inferred)) return;
                    legacyNoSplit = true;
                }
            }
        }
        // 같은 부호의 과거 이력만 — 수량이 딱 맞는 이력 우선
        const target = rest;
        const pool = mine.filter(l => Math.sign(Number(l.qty) || 0) === Math.sign(rest));
        pool.sort((a, b) => (Number(b.qty) === target) - (Number(a.qty) === target));
        for (const l of pool) {
            if (!rest) break;
            const q = Number(l.qty) || 0;
            if (Math.abs(q) <= Math.abs(rest)) {
                l.originalDate = newDate;
                rest = r6(rest - q);
                n++;
            } else {
                // ★ v205: v1.9.1 이전 부분차감 전표는 형제 로그를 쪼개지 않는다(이중 차감 방지)
                if (legacyNoSplit) break;
                // 한 줄을 옮길 몫과 남길 몫으로 분할 — before/after·원본 날짜는 그대로 두고 qty만 나눈다
                const moved = { ...l, qty: rest, originalDate: newDate };
                delete moved.capped; delete moved.requested;   // 분할 조각은 원래의 capped 이벤트가 아니다
                log.splice(log.indexOf(l) + 1, 0, moved);
                l.qty = r6(q - rest);
                rest = 0;
                n++;
            }
        }
    });
    return n;
}

function recalcStockFromOrders(silent = false) {
    if (!stockAutoDeduct) return 0;
    let fixedCount = 0;
    const today = todayKST();

    // ① 오늘 전표가 요구하는 재고 변화량 (일반 납품: 음수 차감 / 반품·회수: 양수 입고)
    //   ★ 오늘 전표만 대상 — 재고 이력은 최근 7일만 보관되고 과거 전표의 차감은 날짜별로 따로 추적되지 않으므로 과거 전표는 매번 다시 차감되는 심각한 버그가 됨
    //   ★ delegatedBy(대납 전표)는 남(B)이 자기 재고로 배송한 거래 — 내(A) 재고와 무관하므로 제외
    //   ★ v201: 납품(출고 out)과 반품(입고 in)의 요구량을 따로 누적한다.
    //     예전엔 하나로 합친 delta로 비교하고 '보정량이 delta보다 크면 건너뛰는' 가드가 있어, 같은 날 반품 입고(+5)와
    //     누락된 납품(-10)이 겹치면 delta=-5, missing=-10 → |missing|>|delta| 로 누락 납품 차감을 건너뛰었다.
    const need = new Map();
    orders.forEach(o => {
        if (o.date !== today) return;
        if (o.isVoid || o.delegatedBy || (o.isReturn && o.noStock) || !(o.items||[]).length) return;   // ★ v190: 재고에 입고하지 않은 회수는 제외
        const client = o.clientName || '';
        o.items.forEach(it => {
            const si = findStockByName(it.name);
            if (!si) return;
            const k = si.id + '\u0001' + client;
            const cur = need.get(k) || { si, client, out: 0, in: 0 };
            // ★ v198: 재고 0에 막혀 일부만 차감된 품목(deducted)은 실제 차감된 양만 '이미 처리된 출고'로 본다.
            //   예: 재고 5 → 10개 납품(클램프 −5, deducted:-5) → 같은 날 20개 입고 → 🔄 재계산이 요청량 −10 기준으로
            //   −5를 또 차감하던 이중 차감 방지. (진짜 누락된·로그 없는 납품은 deducted가 없어 그대로 차감된다)
            const qty = Number(it.qty) || 0;
            const effQty = (it.deducted != null && it.deducted !== '' && isFinite(Number(it.deducted)))
                ? -Number(it.deducted) : qty;
            const d = -effQty;   // 전표가 요구하는 재고 변화량 (납품 −, 반품 +)
            if (d < 0) cur.out += d; else cur.in += d;
            need.set(k, cur);
        });
    });

    // 거래처 이름이 바뀐 뒤 남은 옛 이름 이력을 되살리기 위한 판단 재료 — 지금 거래처·전표에 있는 이름 목록
    const _knownClientNames = new Set();
    (typeof clients !== 'undefined' ? clients : []).forEach(c => { if (c && c.name) _knownClientNames.add(String(c.name).trim()); });
    orders.forEach(o => { if (o && o.clientName) _knownClientNames.add(String(o.clientName).trim()); });

    // ② 이력에 이미 반영된 양과 비교해 부족분만 보충
    need.forEach(({ si, client, out, in: inQty }) => {
        const logs = si.log || [];
        // 품목 등록 때 오늘 납품이 이미 한꺼번에 반영된 품목은 건드리지 않음
        if (logs.some(l => (l.reason || '').includes('등록 시 오늘 납품 자동 반영') && (l.originalDate || l.date) === today)) return;
        const _clientMatch = l => {
            const r = l.reason || '';
            if (r.includes('(' + client + ')') || r.includes('(' + client + '·')) return true;
            // ★ v201: v2.0.0 이하에서 거래처 이름을 바꾼 뒤 이력 사유에 옛 이름이 그대로 남은 경우 되살린다.
            //   사유의 이름이 지금 어느 거래처·전표에도 없는 이름이고 현재 이름과 앞/뒤가 겹치면(예: '가나식당' → '가나식당(신)')
            //   같은 거래처의 이력으로 보고, 사유 이름도 새 이름으로 바로잡는다.
            const lc = _stockLogClientName(r);
            if (lc && lc !== client && !_knownClientNames.has(lc)) {
                const a = lc.trim(), b = client.trim();
                if (a && b && (b.startsWith(a) || a.startsWith(b))) {
                    l.reason = r.replace('(' + a + ')', '(' + b + ')').replace('(' + a + '·', '(' + b + '·');
                    return true;
                }
            }
            return false;
        };
        let loggedOut = 0, loggedIn = 0;
        logs.forEach(l => {
            if (l.type !== 'auto' && l.type !== 'in' && l.type !== 'edit_adj' && l.type !== 'restore') return;
            if ((l.originalDate || l.date) !== today) return;
            if (!_clientMatch(l)) return;
            const q = Number(l.qty) || 0;
            if (q < 0) loggedOut += q; else loggedIn += q;
        });
        // 출고(납품)·입고(반품) 각각 부족분 보정 — 부호가 반대인 보정은 하지 않는다(삭제·수동 조정한 것을 되돌리지 않기 위해)
        let missingOut = out - loggedOut;
        if (missingOut !== 0 && Math.sign(missingOut) !== Math.sign(out)) missingOut = 0;
        if (Math.abs(missingOut) > Math.abs(out)) missingOut = out;
        let missingIn = inQty - loggedIn;
        if (missingIn !== 0 && Math.sign(missingIn) !== Math.sign(inQty)) missingIn = 0;
        if (Math.abs(missingIn) > Math.abs(inQty)) missingIn = inQty;
        const missing = +(missingOut + missingIn).toFixed(6);
        if (missing === 0) return;
        // ★ v200: v198에 넣었던 '과거 차감 로그(before>0 · after=0)면 재고 0에 막힌 전표' 휴리스틱을 제거했다.
        //   정상 소진(재고 10 → 10개 납품 → 0)도 이 조건에 걸려, 같은 거래처 누락분(5개)을 재계산해도
        //   영원히 차감되지 않았다(20개 입고 후 재계산 → 15개가 돼야 하는데 20개 그대로).
        //   v1.9.8부터는 실제 부족 차감 시 전표 품목 it.deducted와 로그 capped/requested가 명시적으로 남고,
        //   위 effQty가 이미 it.deducted 기준 실제 차감량만 요구하므로 정상 소진과 부분 차감을 정확히 구분한다.
        //   (it.deducted가 있는 부분 차감 이중 차감 방지는 그대로 유지된다)
        const before = si.qty;
        si.qty = Math.max(0, +(before + missing).toFixed(6));
        const actual = +(si.qty - before).toFixed(6);
        if (actual === 0) return; // 재고가 이미 0이라 더 차감할 수 없는 경우
        const _logEntry = { // 이력은 최신순(맨 앞)으로 쌓는다
            type: missing >= 0 ? 'in' : 'auto', qty: actual, before, after: si.qty,
            reason: (missing >= 0 ? '반품/회수 입고(' : '납품차감(') + client + ') [재계산]',
            date: today, at: new Date().toISOString()
        };
        // ★ v198: 재고 0에 막혀 요청량보다 적게 움직인 경우 요청량·capped 표기
        if (Math.abs(actual) < Math.abs(missing)) { _logEntry.requested = missing; _logEntry.capped = true; }
        (si.log = si.log || []).unshift(_logEntry);
        si.log = _trimLogByDate(si.log);
        fixedCount++;
    });

    if (fixedCount > 0) {
        if (silent) {
            saveToLocal();
        } else {
            saveData();
            _markDirty('stock');
            _refreshStockIfActive();
            toast(`🔄 재고 재계산 완료 — ${fixedCount}건 출고 반영`, 'var(--green)');
        }
    }
    return fixedCount;
}

function searchDeliveryClient(q) {
    const drop = document.getElementById('clientDropdown');
    if (!q) { drop.classList.remove('open'); return; }

    const myList = clients.filter(c => matchSearch(c.name, q));
    const myNames = new Set(clients.map(c => c.name));
    const sharedList = _sharedClientsFromWs.filter(s =>
        matchSearch(s.name, q) && !myNames.has(s.name)
    );

    if (!myList.length && !sharedList.length) { drop.classList.remove('open'); return; }

    let html = myList.map(c =>
        `<div class="dropdown-item" onclick="pickDeliveryClient('${escapeAttr(c.id)}','${escapeAttr(c.name)}',null,null)">
            ${escapeHtml(c.name)}${c.phone ? ` (${escapeHtml(c.phone)})` : ''}
        </div>`).join('');

    if (sharedList.length) {
        html += `<div class="dropdown-section-label">📦 공유 거래처 <span style="font-size:10px;color:var(--text2);font-weight:400;">— 등록 없이 바로 납품·수정 가능</span></div>`;
        html += sharedList.map(s =>
            `<div class="dropdown-item dropdown-item-shared" onclick="pickDeliveryClient('__shared__','${escapeAttr(s.name)}','${escapeAttr(s.wsId)}','${escapeAttr(s.wsLabel)}')">
                ${escapeHtml(s.name)}
                <span class="shared-ws-badge">${escapeHtml(s.wsLabel)}</span>
            </div>`).join('');
    }

    drop.innerHTML = html;
    drop.classList.add('open');
}

function pickDeliveryClient(id, name, sharedWsId, sharedWsLabel) {
    // ── 공유 거래처 선택 시: clients에 추가하지 않고 가상 ID로 처리 ──
    // 가상 ID 형식: "__shared__:워크스페이스ID:거래처명"
    if (id === '__shared__') {
        // ★ Fix: 공유 거래처를 명시적으로 선택한 경우 B의 clients에 같은 이름이 있어도
        //   가상 ID(__shared__:wsId:name)를 유지 — 그렇지 않으면 B 자신의 Firebase에
        //   저장되어 A에게 반영되지 않는 문제 발생
        id = `__shared__:${sharedWsId}:${name}`;
    }

    document.getElementById('selectedClientId').value = id;
    document.getElementById('deliveryClient').value   = name;
    document.getElementById('clientDropdown').classList.remove('open');
    // 미수금 표시 (공유 거래처는 공유 캐시에서 집계)
    const hint = document.getElementById('clientUnpaidHint');
    if (hint) {
        hint.style.color = '';
        let unpaidOrders, unpaidAmt;
        if (id.startsWith('__shared__:')) {
            // 공유 캐시 + 내 orders 합산 미수금
            const fromShared = _sharedOrdersCache.filter(o => o.clientName === name && !o.isPaid);
            const fromMine   = orders.filter(o => o.clientName === name && !o.isPaid);
            unpaidOrders = [...fromShared, ...fromMine];
        } else {
            unpaidOrders = orders.filter(o => o.clientId === id && !o.isPaid);
        }
        unpaidAmt = unpaidOrders.reduce((s,o)=>s+o.total-(o.paidAmount||0), 0);
        if (unpaidAmt > 0) {
            hint.textContent = `💸 현재 미수금: ${fmt(unpaidAmt)}원 (${unpaidOrders.length}건)`;
            hint.classList.add('visible');
        } else {
            hint.textContent = '';
            hint.classList.remove('visible');
        }
    }
    showClientItemSuggestions(id);
    updateItemDatalist(id);
}

function updateItemDatalist(clientId) {
    // clientId 인자 우선; 미전달 시 DOM에서 읽기 (동기화 콜백은 '' 전달)
    if (clientId === undefined) clientId = document.getElementById('selectedClientId')?.value || '';
    const allNames = _buildItemNamesCache();
    let names;
    if (clientId) {
        const cache = _buildClientItemsCache();
        const clientNames = (cache[clientId] || []).map(it => it.name);
        const clientSet   = new Set(clientNames);
        const otherNames  = allNames.filter(n => !clientSet.has(n));
        names = [...clientNames.sort(), ...otherNames];
    } else {
        names = allNames;
    }
    const el = document.getElementById('itemDatalist');
    if (el) el.innerHTML = names.map(n=>`<option value="${escapeHtml(n)}">`).join('');
}

// 최근 단가 캐시 빌더 (품목명 → 최근 단가 배열)

function _buildRecentPricesCache() {
    if (_recentPricesCache) return _recentPricesCache;
    const cache = {}; // name → [price, ...]  (최신 납품일 순, 중복 제거, 최대 4개)
    const sorted = [...orders].sort((a, b) => (b.date||"").localeCompare(a.date||""));
    for (const o of sorted) {
        for (const it of (o.items || [])) {
            if (!it.name || it.price <= 0) continue;
            if (!cache[it.name]) cache[it.name] = [];
            if (!cache[it.name].includes(it.price)) {
                cache[it.name].push(it.price);
            }
        }
    }
    _recentPricesCache = cache;
    return cache;
}

function getRecentPrices(name) {
    const cache = _buildRecentPricesCache();
    const matched = (cache[name] || []).slice(0, 4);
    // prices 단가 캐시에 있고 목록에 없으면 추가
    if (prices[name] && !matched.includes(prices[name])) matched.push(prices[name]);
    return matched.slice(0, 4);
}

// 거래처별 최근 품목+단가 (최근 납품일 순, 중복 품목명 제거) — 캐시 활용

function getClientRecentItems(clientId, limit=30) {
    if (!clientId) return [];
    const cache = _buildClientItemsCache();
    const list  = cache[clientId] || [];
    return limit >= list.length ? list : list.slice(0, limit);
}

function showClientItemSuggestions(clientId) {
    const box   = document.getElementById('clientItemSuggest');
    const chips = document.getElementById('cisChips');
    if (!box || !chips) return;
    const items = getClientRecentItems(clientId);
    if (!items.length) { box.classList.remove('visible'); return; }
    chips.innerHTML = items.map(it => {
        const priceLabel = it.price > 0 ? `${fmt(it.price)}원` : '단가미정';
        const safeItName = escapeAttr(it.name);
        const safeCid    = escapeAttr(clientId);
        return `<div class="cis-chip">
            <button type="button" class="cis-chip-main" onclick="fillItemFromSuggest('${safeItName}',${Number(it.price)||0})" title="${escapeHtml(it.date)} 납품">
                <span class="cis-chip-name">${escapeHtml(it.name)}</span>
                <span class="cis-chip-price">${priceLabel}</span>
            </button>
            <button type="button" class="cis-chip-x" onclick="event.stopPropagation();removeClientRecentItem('${safeCid}','${safeItName}')" title="추천 목록에서 제거">✕</button>
        </div>`;
    }).join('');
    box.classList.add('visible');
}

// ★ v146→v150: "이 거래처 최근 품목" 추천에서 특정 품목을 제거.
// 납품 내역(orders)은 전혀 건드리지 않고, client.removedItems에 {name, at:제거시각}을 추가해서
// 추천/자동완성 레이어에서만 걸러지도록 함 (getClientRecentItems 경유하는 모든 곳에 자동 반영).
// v150부터: 제거 시각을 함께 저장해서, 이후 그 품목을 다시 납품하면 자동으로 추천에 되살아남
// (완전히 영구 삭제가 아니라 "이 시점까지의 이력만 숨김" — 다시 필요하면 새 전표만 등록하면 됨).
async function removeClientRecentItem(clientId, itemName) {
    const c = clients.find(cl => cl.id === clientId);
    if (!c) return;
    if (!(await customConfirm(`'${itemName}' 품목을 이 거래처의 추천 목록에서 제거할까요?\n(납품 내역·통계는 그대로 유지되고, 추천 칩에서만 빠집니다. 나중에 이 품목을 다시 납품하면 추천에 자동으로 다시 나타납니다)`, '제거', 'btn-danger'))) return;
    if (!Array.isArray(c.removedItems)) c.removedItems = [];
    const now = new Date().toISOString();
    const existing = c.removedItems.find(r => (typeof r === 'string' ? r : r.name) === itemName);
    if (existing) {
        if (typeof existing === 'string') {
            c.removedItems = c.removedItems.map(r => r === itemName ? { name: itemName, at: now } : r);
        } else {
            existing.at = now; // 이미 제거돼 있던 항목을 다시 눌렀다면 시각만 최신화
        }
    } else {
        c.removedItems.push({ name: itemName, at: now });
    }
    c.updatedAt = now;
    saveData();
    showClientItemSuggestions(clientId);
    toast('제거했습니다');
}

function fillItemFromSuggest(name, price) {
    document.getElementById('itemName').value  = name;
    if (price > 0) _setMoneyVal('itemPrice', price); else document.getElementById('itemPrice').value = '';
    onItemNameInput(name);
    // 수량 입력란으로 포커스 + 화면 스크롤
    const qtyEl = document.getElementById('itemQty');
    qtyEl.focus();
    setTimeout(() => {
        qtyEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
}

function onItemNameInput(name) {
    const hint     = document.getElementById('priceHint');
    const clientId = document.getElementById('selectedClientId').value;
    if (!name) { hint.textContent=''; return; }
    // 거래처별 최근 단가 우선
    if (clientId) {
        const clientItem = getClientRecentItems(clientId).find(it => normItemName(it.name) === normItemName(name));
        if (clientItem && clientItem.price > 0) {
            hint.innerHTML = `<span style="color:var(--accent);font-weight:700;">이 거래처 최근 단가: ${fmt(clientItem.price)}원</span>`;
            return;
        }
    }
    const recent = getRecentPrices(name);
    hint.textContent = recent.length ? `최근 단가: ${recent.map(p=>fmt(p)+'원').join(' / ')}` : '';
}

function autoFillPrice(el) {
    if (el.value !== '') return;
    const name     = document.getElementById('itemName').value.trim();
    const clientId = document.getElementById('selectedClientId').value;
    if (!name) return;
    // 거래처별 최근 단가 우선
    if (clientId) {
        const clientItem = getClientRecentItems(clientId).find(it => normItemName(it.name) === normItemName(name));
        if (clientItem && clientItem.price > 0) { _setMoneyVal('itemPrice', clientItem.price); return; }
    }
    const recent = getRecentPrices(name);
    if (recent.length > 0) _setMoneyVal('itemPrice', recent[0]);
}

function addItemToGroup() {
    const name  = document.getElementById('itemName').value.trim();
    const qty   = parseInt(document.getElementById('itemQty').value)   || 0;
    const priceRaw = document.getElementById('itemPrice').value.replace(/[^0-9]/g,'');
    const price = priceRaw === '' ? null : (parseInt(priceRaw, 10) || 0);
    const date  = document.getElementById('deliveryDate').value;
    if (!name)   return toast('❗ 품목명을 입력하세요');
    if (qty<=0)  return toast('❗ 수량을 1 이상 입력하세요');
    if (price === null) return toast('❗ 단가를 입력하세요');
    if (price < 0)      return toast('❗ 단가는 0 이상이어야 합니다');
    if (!date)   return toast('❗ 납품일자를 선택하세요');
    let group = tempGroups.find(g => g.date===date);
    if (!group) { group={date,items:[]}; tempGroups.push(group); tempGroups.sort((a,b)=>(a.date||"").localeCompare(b.date||"")); }
    group.items.push({ name, qty, price, total:qty*price });

    // ── 재고 부족 경고 (자동차감 ON이고 재고 등록된 품목일 때) ──
    if (stockAutoDeduct && !_deliveryIsVoid) {
        const si = findStockByName(name);
        if (si) {
            // tempGroups 전체에서 해당 품목 누적 수량 계산
            const totalNeeded = tempGroups.reduce((s, g) =>
                s + g.items.filter(i => normItemName(i.name) === normItemName(name))
                           .reduce((ss, i) => ss + i.qty, 0), 0);
            if (totalNeeded > si.qty) {
                toast(`⚠️ ${name} 재고 부족 — 현재 ${si.qty}${si.unit||'개'}, 필요 ${totalNeeded}${si.unit||'개'}`, 'var(--orange)', 3000);
            }
        }
    }
    document.getElementById('itemName').value  = '';
    document.getElementById('itemQty').value   = '';
    document.getElementById('itemPrice').value = '';
    document.getElementById('priceHint').textContent = '';
    renderTempGroups();
    // 키보드 내리고 화면 맨 아래로 스크롤
    document.activeElement?.blur();
    setTimeout(() => {
        const content = document.getElementById('mainContent');
        if (content) content.scrollTop = content.scrollHeight;
    }, 100);
}

function removeTempGroupItem(gi, ii) {
    tempGroups[gi].items.splice(ii,1);
    if (!tempGroups[gi].items.length) tempGroups.splice(gi,1);
    renderTempGroups();
}

async function removeTempGroup(gi) {
    if (!await customConfirm(`${tempGroups[gi].date} 날짜의 품목을 모두 삭제할까요?`)) return;
    tempGroups.splice(gi,1); renderTempGroups();
}

function renderTempGroups() {
    const grand = tempGroups.reduce((s,g)=>s+g.items.reduce((ss,i)=>ss+i.total,0),0);
    const box   = document.getElementById('tempTotalBox');
    const list  = document.getElementById('tempGroupList');
    if (!tempGroups.length) {
        list.innerHTML='';
        box.style.display='none';
        const cb = document.getElementById('deliveryConfirmBtn');
        if (cb) cb.style.display = 'none';
        return;
    }
    list.innerHTML = tempGroups.map((g,gi) => {
        const gTotal = g.items.reduce((s,i)=>s+i.total,0);
        // ★ v202: 품목 줄을 2줄 구조로 — 위: 품목명(긴 이름은 자연스럽게 줄바꿈), 아래: 수량×단가.
        //   오른쪽 합계·✕ 버튼은 한 줄 고정(nowrap·flex-shrink:0)이라 '원'이 아랫줄로 꺾이거나 숫자가 붙지 않는다.
        const rows = g.items.map((it,ii) => `
            <div class="temp-item-row">
                <div class="temp-item-info">
                    <div class="temp-item-name">${escapeHtml(it.name)}</div>
                    <div class="temp-item-meta">${escapeHtml(it.qty)}개 × ${fmt(it.price)}원</div>
                </div>
                <div class="temp-item-right">
                    <span class="temp-item-total">${fmt(it.total)}원</span>
                    <button class="temp-item-del" onclick="removeTempGroupItem(${gi},${ii})" aria-label="${escapeAttr(it.name)} 삭제" title="품목 삭제">✕</button>
                </div>
            </div>`).join('');
        return `<div class="date-group-card">
            <div class="date-group-header">
                <span class="date-group-label">📅 ${g.date}</span>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span class="date-group-subtotal">${fmt(gTotal)}원</span>
                    <button onclick="removeTempGroup(${gi})" style="padding:3px 8px;background:var(--red);color:#fff;border:none;border-radius:5px;font-size:11px;cursor:pointer;">날짜 삭제</button>
                </div>
            </div>
            ${rows}
        </div>`;
    }).join('');
    document.getElementById('tempTotal').textContent = fmt(grand)+'원';
    document.getElementById('tempDateCount').textContent = `${tempGroups.length}일 · ${tempGroups.reduce((s,g)=>s+g.items.length,0)}품목`;
    box.style.display = 'block';
    // 확정 버튼 동적 렌더링
    let confirmBtn = document.getElementById('deliveryConfirmBtn');
    if (!confirmBtn) {
        confirmBtn = document.createElement('button');
        confirmBtn.id = 'deliveryConfirmBtn';
        confirmBtn.className = 'btn btn-success btn-full';
        confirmBtn.onclick = openDeliveryConfirm;
        box.after(confirmBtn);
    }
    confirmBtn.innerHTML = `🚚 납품 확정 — <span style="font-family:'DM Mono',monospace;">${fmt(grand)}원</span>`;
    confirmBtn.onclick = openDeliveryConfirm;
    confirmBtn.style.display = 'block';
}

async function openDeliveryConfirm() {
    const clientId = document.getElementById('selectedClientId').value;
    if (!clientId)          return toast('❗ 거래처를 선택하세요');
    if (!tempGroups.length) return toast('❗ 품목을 추가하세요');
    // 가상 ID(__shared__:wsId:name)는 clients에 없으므로 가상 객체 생성
    let client;
    if (clientId.startsWith('__shared__:')) {
        const parts = clientId.split(':');
        // 형식: __shared__:wsId:name (wsId에 ':' 포함 가능하므로 index 2 이후 전체)
        const clientName = parts.slice(2).join(':');
        client = { id: clientId, name: clientName, _isSharedVirtual: true, _sharedWsId: parts[1] };
    } else {
        client = clients.find(c => c.id === clientId);
    }
    if (!client) return toast('❗ 거래처를 다시 선택하세요');

    // ── 당일 중복 거래 검사 (같은 거래처 · 같은 날짜에 같은 품목이 이미 등록돼 있는지) ──
    // 같은 날 재납품 자체는 정상적인 상황(오전/오후 추가 출고 등)이라 막지는 않고,
    // 실수로 두 번 입력하는 상황만 잡아내도록 확인 팝업으로 안내 후 진행 여부를 맡긴다.
    if (!client._isSharedVirtual) {
        const dupes = [];
        tempGroups.forEach(g => {
            const sameDay = orders.filter(o => o.clientName === client.name && o.date === g.date);
            if (!sameDay.length) return;
            const existingNames = new Set();
            sameDay.forEach(o => (o.items||[]).forEach(it => existingNames.add(normItemName(it.name))));
            g.items.forEach(it => {
                if (existingNames.has(normItemName(it.name))) dupes.push(`${g.date} · ${it.name}`);
            });
        });
        if (dupes.length > 0) {
            const msg = dupes.map(d => `· ${d}`).join('\n');
            const proceed = await customConfirm(`⚠️ 같은 날짜에 이미 등록된 품목이 있습니다.\n\n${msg}\n\n그래도 등록할까요?`, '그대로 등록', 'btn-primary');
            if (!proceed) return;
        }
    }

    // ── 재고 부족 검사 (자동차감 ON이고 타인거래 아닐 때) ──
    if (stockAutoDeduct && !_deliveryIsVoid) {
        // 품목별 총 필요 수량 집계
        const needed = {};
        tempGroups.forEach(g => {
            g.items.forEach(it => {
                const key = normItemName(it.name);
                needed[key] = (needed[key] || { name: it.name, qty: 0 });
                needed[key].qty += it.qty;
            });
        });
        const shortages = [];
        Object.values(needed).forEach(({ name, qty }) => {
            const si = findStockByName(name);
            if (si && qty > si.qty) {
                shortages.push({ name, need: qty, have: si.qty, unit: si.unit || '개' });
            }
        });
        if (shortages.length > 0) {
            const msg = shortages.map(s =>
                `· ${s.name}: 필요 ${s.need}${s.unit} / 현재 ${s.have}${s.unit} (${s.need - s.have}${s.unit} 부족)`
            ).join('\n');
            const proceed = await customConfirm(`⚠️ 재고가 부족한 품목이 있습니다.\n\n${msg}\n\n그래도 납품을 진행할까요?`, '납품 진행', 'btn-primary');
            if (!proceed) return;
        }
    }

    // 요약 정보 구성
    const dateCount = tempGroups.length;
    const itemCount = tempGroups.reduce((s, g) => s + g.items.length, 0);

    document.getElementById('deliveryConfirmSub').textContent =
        `${client.name} · ${dateCount}일 · 품목 ${itemCount}개`;

    document.getElementById('deliveryConfirmOverlay').classList.add('open');
    document.getElementById('deliveryConfirmPopup').classList.add('open');
    // ★ v195 fix: 팝업도 열릴 때 히스토리 상태를 push 해야 뒤로가기로 닫힌다(입력 중인 품목이 날아가는 앱 이탈 방지)
    if (typeof _pushModalHistory === 'function') _pushModalHistory();
    // 타인거래 · 반품/회수 토글 초기화
    _deliveryIsVoid = false;
    _deliveryIsReturn = false;
    _updateDeliveryVoidToggle();
    _updateDeliveryReturnToggle();
    _renderDeliveryConfirmSummary();
}

// 납품확정 팝업의 품목 요약 + 합계를 그린다. 반품/회수 토글 ON이면 모든 금액을 음수·빨간색으로 표시.
// 토글 핸들러에서도 재호출되어 실시간으로 부호를 갱신한다.
function _renderDeliveryConfirmSummary() {
    const sign = _deliveryIsReturn ? -1 : 1;
    let rawTotal = 0;
    let html = '';
    tempGroups.forEach(g => {
        html += `<div style="font-weight:700;color:var(--accent);margin-bottom:4px;">📅 ${g.date}</div>`;
        g.items.forEach(it => {
            rawTotal += it.total;
            // 재고 부족 힌트는 실제로 차감이 일어나는 일반 납품(타인거래·반품 아님)에서만 표시
            const si = stockAutoDeduct && !_deliveryIsVoid && !_deliveryIsReturn ? findStockByName(it.name) : null;
            const isShort = si && it.qty > si.qty;
            const stockHint = si ? `<span style="font-size:10px;color:${isShort?'var(--red)':'var(--green)'};margin-left:4px;">(재고 ${si.qty}${escapeHtml(si.unit||'개')}${isShort?' ⚠부족':''})</span>` : '';
            const lineColor = _deliveryIsReturn ? 'var(--red)' : (isShort?'var(--red)':'var(--text)');
            html += `<div style="display:flex;justify-content:space-between;align-items:baseline;color:${isShort&&!_deliveryIsReturn?'var(--red)':'var(--text2)'};padding-left:8px;margin-bottom:3px;gap:8px;">
                <span style="flex:1;min-width:0;">${escapeHtml(it.name)}${stockHint}</span>
                <span style="font-size:11px;white-space:nowrap;color:var(--text3);">${it.qty}개 × ${fmt(it.price)}원</span>
                <span style="font-family:'DM Mono',monospace;font-weight:700;color:${lineColor};white-space:nowrap;">= ${fmt(it.total*sign)}원</span>
            </div>`;
        });
    });
    document.getElementById('deliveryConfirmSummary').innerHTML = html;
    const totalEl = document.getElementById('deliveryConfirmTotal');
    totalEl.textContent = fmt(rawTotal*sign) + '원';
    totalEl.style.color = _deliveryIsReturn ? 'var(--red)' : 'var(--accent)';
}

function closeDeliveryConfirm() {
    document.getElementById('deliveryConfirmOverlay').classList.remove('open');
    document.getElementById('deliveryConfirmPopup').classList.remove('open');
    if (typeof _syncModalHistoryFlag === 'function') _syncModalHistoryFlag();
}

// ── 타인거래 토글 ──
let _deliveryIsVoid = false;
// ── 반품/회수 토글 (재고 입고 + 금액 차감, 타인거래와 동시 적용 불가) ──
let _deliveryIsReturn = false;

function toggleDeliveryVoid() {
    _deliveryIsVoid = !_deliveryIsVoid;
    if (_deliveryIsVoid && _deliveryIsReturn) { _deliveryIsReturn = false; _updateDeliveryReturnToggle(); }
    _updateDeliveryVoidToggle();
    _renderDeliveryConfirmSummary();
}

function toggleDeliveryReturn() {
    _deliveryIsReturn = !_deliveryIsReturn;
    if (_deliveryIsReturn && _deliveryIsVoid) { _deliveryIsVoid = false; _updateDeliveryVoidToggle(); }
    _updateDeliveryReturnToggle();
    if (_deliveryIsReturn) _updateDeliveryReturnOptions(true);   // ★ v190: 켜는 순간 선택지를 초기화·채움
    _renderDeliveryConfirmSummary();
}

function _updateDeliveryVoidToggle() {
    const btn = document.getElementById('deliveryVoidToggle');
    if (!btn) return;
    if (_deliveryIsVoid) {
        btn.style.background = 'rgba(245,166,35,.15)';
        btn.style.borderColor = 'var(--orange)';
        btn.style.color = 'var(--orange)';
        btn.textContent = '👤 타인거래 ON — 재고 차감만 제외됨';
    } else {
        btn.style.background = 'var(--surf2)';
        btn.style.borderColor = 'var(--border)';
        btn.style.color = 'var(--text2)';
        btn.textContent = '👤 타인거래 (재고 차감만 제외)';
    }
}

function _updateDeliveryReturnToggle() {
    const btn = document.getElementById('deliveryReturnToggle');
    if (!btn) return;
    if (_deliveryIsReturn) {
        btn.style.background = 'rgba(229,57,53,.12)';
        btn.style.borderColor = 'var(--red)';
        btn.style.color = 'var(--red)';
        btn.textContent = '↩ 반품/회수 ON — 재고 입고 · 금액 차감';
    } else {
        btn.style.background = 'var(--surf2)';
        btn.style.borderColor = 'var(--border)';
        btn.style.color = 'var(--text2)';
        btn.textContent = '↩ 반품/회수 (재고 입고 + 금액 차감)';
    }
    _updateDeliveryReturnOptions(false);   // ★ v190: 반품/회수 옵션 상자 표시·숨김
}

// ─── ★ v190: 반품/회수 옵션 — 재고 입고 여부 · 회수 사유 · 원 납품 전표 · 메모 ───
//   · 재고 입고 여부: 회수한 물건이 파손·유통기한 경과 등으로 팔 수 없으면 끄면 된다(재고는 그대로, 금액만 차감).
//   · 사유를 '파손·품질 불량' 또는 '유통기한'으로 고르면 재고 입고를 자동으로 끈다(다시 켤 수 있음).
//   · 원 납품 전표: 같은 거래처의 최근 90일 납품 중에서 고를 수 있다(선택).
const RETURN_REASONS = ['파손·품질 불량', '유통기한', '오배송·주문 착오', '단순 변심', '기타'];
const _RETURN_REASONS_NO_STOCK = ['파손·품질 불량', '유통기한'];

function _deliveryClientNameForReturn() {
    const raw = document.getElementById('selectedClientId')?.value || '';
    if (raw.startsWith('__shared__:')) return raw.split(':').slice(2).join(':');
    return (clients.find(c => c.id === raw) || {}).name || '';
}

function _updateDeliveryReturnOptions(reset) {
    const box = document.getElementById('deliveryReturnOptions');
    if (!box) return;
    box.style.display = _deliveryIsReturn ? 'block' : 'none';
    if (!_deliveryIsReturn || !reset) return;
    const chk = document.getElementById('deliveryReturnStock'); if (chk) chk.checked = true;
    const rs  = document.getElementById('deliveryReturnReason');
    if (rs) rs.innerHTML = '<option value="">회수 사유 (선택)</option>' + RETURN_REASONS.map(r => `<option value="${escapeAttr(r)}">${escapeHtml(r)}</option>`).join('');
    const nt = document.getElementById('deliveryReturnNote'); if (nt) nt.value = '';
    // 원 납품 전표 후보: 같은 거래처의 최근 90일 일반 납품
    const name   = _deliveryClientNameForReturn();
    const since  = kstAddDays(todayKST(), -90);
    const mine   = orders.filter(o => !o.delegatedBy);                                                                    // 내 전표(남이 대납한 것 제외)
    const shared = (typeof _sharedOrdersCache !== 'undefined' ? _sharedOrdersCache : []).filter(o => o._mySharedEntry);  // 내가 대납한 공유 전표
    const src = [...mine, ...shared]
        .filter(o => o.clientName === name && !o.isReturn && !o.isVoid)
        .filter(o => (o.date || '') >= since)
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''))
        .slice(0, 30);
    const of = document.getElementById('deliveryReturnOf');
    if (of) {
        of.innerHTML = '<option value="">원 납품 전표 (선택)</option>' + src.map(o => {
            const first = (o.items || [])[0] ? o.items[0].name : '';
            const more  = (o.items || []).length > 1 ? ' 외 ' + (o.items.length - 1) : '';
            return `<option value="${escapeAttr(o.id)}">${escapeHtml(o.date.slice(5))} · ${escapeHtml(first + more)} · ${fmt(o.total)}원</option>`;
        }).join('');
    }
}

function onDeliveryReturnReasonChange() {
    const v = document.getElementById('deliveryReturnReason')?.value || '';
    const chk = document.getElementById('deliveryReturnStock');
    if (chk && _RETURN_REASONS_NO_STOCK.includes(v)) chk.checked = false;
}

// (합계 표시는 _renderDeliveryConfirmSummary()에 통합됨)

// ★ v164: 확정 버튼 중복 클릭 방지 — 공유 거래처 경로는 서버 쓰기를 await 하는 동안 tempGroups가 비워지지 않아
//   빠르게 두 번 누르면 재고가 두 번 차감되고 전표가 중복 생성될 수 있었음.
let _submitOrderBusy = false;
async function submitOrder() {
    if (_submitOrderBusy) return;
    _submitOrderBusy = true;
    try { await _submitOrderImpl(); }
    catch(e) { console.error('[납품등록] 오류:', e); toast('⚠️ 납품 등록 중 오류가 발생했습니다 — 화면을 확인해 주세요', 'var(--red)', 4000); }
    finally { _submitOrderBusy = false; }   // ★ v191: 어떤 경로로 끝나도 중복 제출 잠금은 반드시 풀린다
}
async function _submitOrderImpl() {
    const clientIdRaw = document.getElementById('selectedClientId').value;
    // 가상 ID(__shared__:wsId:name) 또는 일반 ID 처리
    let client;
    if (clientIdRaw.startsWith('__shared__:')) {
        const parts = clientIdRaw.split(':');
        const sharedWsId   = parts[1];
        const clientName   = parts.slice(2).join(':');
        client = { id: clientIdRaw, name: clientName, _isSharedVirtual: true, _sharedWsId: sharedWsId };
    } else {
        client = clients.find(c => c.id === clientIdRaw);
    }
    if (!clientIdRaw || !client || !tempGroups.length) return;
    const isVoid = !!_deliveryIsVoid;
    const isReturn = !!_deliveryIsReturn;
    const isSharedVirtual = !!client._isSharedVirtual;
    const sharedTargetWsId = client._sharedWsId || null;
    // ★ v190: 반품/회수 옵션 — 재고 입고 여부 · 사유 · 원 납품 전표 · 메모
    const _roVal = id => document.getElementById(id);
    const retNoStock = isReturn && !!_roVal('deliveryReturnStock') && !_roVal('deliveryReturnStock').checked;
    const retReason  = isReturn ? (_roVal('deliveryReturnReason')?.value || '') : '';
    const retOfId    = isReturn ? (_roVal('deliveryReturnOf')?.value || '') : '';
    const retNote    = isReturn ? (_roVal('deliveryReturnNote')?.value || '').trim() : '';
    let retOfDate = '';
    if (retOfId) { const f = _findOrderAnywhere(retOfId); if (f) retOfDate = f.order.date || ''; }

    // ★ v203: 재고 이력에 전표 id(orderId)를 함께 기록해, 같은 날 같은 거래처의 전표가 여러 건일 때
    //   납품일자를 고친 전표의 이력만 정확히 옮길 수 있게 한다 — 전표 id를 재고 처리 전에 미리 만든다.
    const _orderIds = tempGroups.map(() => _uid());

    // ── 자동 재고 처리 (타인거래면 스킵) — 일반 납품은 차감, 반품/회수는 입고 ──
    // ★ 공유거래처 대납도 내가 직접 상품을 출고하는 거래이므로 내 재고에서 차감한다(타인거래와는 다름)
    // ★ v190: 재고에 입고하지 않기로 한 반품/회수(폐기·판매불가)는 재고를 건드리지 않는다
    if (stockAutoDeduct && !isVoid && !retNoStock) {
        tempGroups.forEach((group, gi) => {
            (group.items||[]).forEach(it => {
                const si = findStockByName(it.name);
                if (!si) return;
                const before = si.qty;
                const qtyNum = Number(it.qty)||0;
                si.qty = Math.max(0, si.qty + (isReturn ? qtyNum : -qtyNum));
                // ★ v191: 실제로 재고에서 움직인 양 — 재고 5개에서 10개 납품하면 −10이 아니라 −5다.
                //   이 값을 전표 품목에 기록해 두면 전표를 지울 때 실제 차감분만 돌려줄 수 있다.
                it._stockDelta = +(si.qty - before).toFixed(6);
                si.updatedAt = new Date().toISOString();
                const _reqDelta = isReturn ? qtyNum : -qtyNum;
                const _autoLog = { type: isReturn ? 'in' : 'auto', qty: it._stockDelta, before, after: si.qty,
                    reason: (isReturn ? (isSharedVirtual ? '공유대납반품입고(' : '반품/회수 입고(') : (isSharedVirtual ? '공유대납차감(' : '납품차감(')) + client.name + ')',
                    date:group.date, at:new Date().toISOString(), orderId: _orderIds[gi] };
                // ★ v198: 재고 0에 막혀 요청량보다 적게 차감된 경우 요청량·capped 표기 (재계산 이중 차감 방지·이력 추적용)
                if (!isReturn && Math.abs(_reqDelta) > 0 && Math.abs(it._stockDelta) < Math.abs(_reqDelta)) { _autoLog.requested = _reqDelta; _autoLog.capped = true; }
                (si.log = si.log||[]).unshift(_autoLog);
                si.log = _trimLogByDate(si.log);
            });
        });
    }

    const newOrders = [];
    tempGroups.forEach((group, gi) => {
        // 반품/회수: 수량·금액을 음수로 저장 → 재고(입고)·정산(차감) 전반에서 기존 수식이 그대로 상쇄 처리함
        const itemsForOrder = isReturn
            ? group.items.map(i => ({ ...i, qty: -i.qty, total: -i.total }))
            : [...group.items];
        // ★ v191: 재고가 모자라 일부만 차감된 경우에만 '실제 변동량(deducted)'을 남긴다
        //   (정상 차감이면 주문 수량만으로 전표 삭제 복구가 정확해서 데이터를 늘리지 않는다)
        itemsForOrder.forEach(it => {
            if (it._stockDelta != null && Number(it._stockDelta) !== -Number(it.qty)) it.deducted = it._stockDelta;
            delete it._stockDelta;
        });
        const total = itemsForOrder.reduce((s,i)=>s+i.total,0);
        const order = {
            id: _orderIds[gi], clientId: isSharedVirtual ? '' : clientIdRaw, clientName: client.name,
            date:group.date, items:itemsForOrder,
            total, note: retNote, isPaid:false,
            createdAt:new Date().toISOString()
        };
        if (isVoid) order.isVoid = true;
        if (isReturn) {
            order.isReturn = true;
            if (retNoStock) order.noStock = true;                 // ★ v190
            if (retReason)  order.returnReason = retReason;       // ★ v190
            if (retOfId)    { order.returnOf = retOfId; if (retOfDate) order.returnOfDate = retOfDate; }  // ★ v190
        }
        // ★ 공유 거래처 대납 표시: A의 Firebase에 저장되지만 B(SESSION_ID)가 납품한 거래
        // → A 앱에서 총매출 집계 시 제외, B 앱에서만 매출로 인식
        if (isSharedVirtual) order.delegatedBy = ((localStorage.getItem('workspaceId') || SESSION_ID) + '').toLowerCase(); // ★ wsId로 저장 (재시작 후에도 동일 식별, sync.js 비교 로직과 대소문자 일치)
        newOrders.push(order);
        // 단가 캐시 갱신 (원래 양수 단가 기준으로 저장)
        (group.items||[]).forEach(it => { if (it.price > 0) prices[it.name] = it.price; });
    });

    if (isSharedVirtual && sharedTargetWsId) {
        // ── 공유 거래처: A의 Firebase에 직접 저장 ──
        if (typeof firebase === 'undefined' || !firebase.apps.length) {
            // Firebase 미연결 시 오프라인 큐에 저장 → 재연결 시 자동 업로드
            _enqueueSharedOrder(sharedTargetWsId, newOrders);
            newOrders.forEach(order => {
                const wsItem = _getSharedWs().find(w => w.wsId === sharedTargetWsId);
                _sharedOrdersCache.push({
                    ...order,
                    _sharedWsId:    sharedTargetWsId,
                    _sharedWsLabel: wsItem?.label || sharedTargetWsId,
                    _readOnly:      false,
                    _mySharedEntry: true,
                });
            });
            toast('📤 오프라인 중 — 공유 납품이 대기 큐에 저장됩니다 (재연결 시 자동 업로드)', 'var(--orange)', 4000);
        } else {
            // Firebase 연결 중 — A의 Firebase에 직접 저장
            const db = firebase.database();
            const updates = {};
            newOrders.forEach(order => {
                updates[`workspaces/${sharedTargetWsId}/orders/${order.id}`] = order;
            });
            // A의 워크스페이스 루트 lastUpdated/writtenBy 업데이트
            // → A의 .on('value') 리스너가 워크스페이스 루트 변경을 감지해 화면에 반영
            updates[`workspaces/${sharedTargetWsId}/lastUpdated`] = new Date().toISOString();
            updates[`workspaces/${sharedTargetWsId}/writtenBy`]   = `__shared_by__:${SESSION_ID}`;
            const _addSharedToCache = () => {
                const wsItem = _getSharedWs().find(w => w.wsId === sharedTargetWsId);
                newOrders.forEach(order => {
                    if (_sharedOrdersCache.find(o => o.id === order.id)) return;
                    _sharedOrdersCache.push({
                        ...order,
                        _sharedWsId:    sharedTargetWsId,
                        _sharedWsLabel: wsItem?.label || sharedTargetWsId,
                        _readOnly:      false,
                        _mySharedEntry: true,
                    });
                });
            };
            // ★ v191p3: 서버 응답을 await 하기 전에 대기 큐와 재고 차감(saveData)을 먼저 로컬에 저장한다.
            //   예전엔 8초 응답 대기(_withTimeout)가 끝난 뒤에야 큐 등록·saveData(true)가 실행돼,
            //   대기 중 앱이 강제 종료되면 전표와 재고 차감이 함께 유실됐다.
            //   서버 전송이 성공하면 아래에서 이 전표를 대기 큐에서 제거한다.
            _enqueueSharedOrder(sharedTargetWsId, newOrders);
            saveData(true);   // 재고 차감·단가 캐시 등 즉시 로컬 저장
            try {
                // ★ v191: 서버 응답을 무한정 기다리지 않는다.
                //   신호가 약한 곳(배·부두)에서는 RTDB가 응답을 주지 않아 이 await가 풀리지 않았고,
                //   그 사이 팝업은 열린 채 재시도(_submitOrderBusy)도 막혀 전표와 재고 차감이 함께 유실됐다.
                await _withTimeout(db.ref('/').update(updates), 8000, 'sharedOrder.update');
                // ★ v191p3: 서버 저장 성공 — 선저장해 둔 대기 큐 항목을 제거한다
                _dequeueSharedOrders(sharedTargetWsId, newOrders);
                // ★ 실시간 리스너가 있으면 자동으로 _sharedOrdersCache 갱신됨
                // 리스너가 없는 경우(첫 등록 등)에만 수동으로 캐시에 추가
                if (!_sharedOrdersListeners[sharedTargetWsId]) _addSharedToCache();
                toast('✅ 공유 거래처 납품 등록 완료!', 'var(--green)');
            } catch(e) {
                // 오프라인·타임아웃·권한 오류 → 화면에는 바로 보여주고, 전표는 이미 대기 큐(localStorage)에 보관됨
                // (재고 차감도 위 saveData(true)로 이미 로컬에 저장돼 있어 앱을 닫아도 유실되지 않는다)
                _addSharedToCache();
                console.error('[공유납품] Firebase 저장 오류 — 큐 저장:', e);
                toast('⚠️ 공유 납품 저장 지연 — 대기 큐에 보관됩니다 (연결되면 자동 업로드)', 'var(--orange)', 4000);
            }
        } // end else (Firebase 연결됨)
    } else {
        // ── 일반 거래처: 내 orders에 저장 ──
        newOrders.forEach(order => {
            orders.push(order);
            _markDirtyOrder(order.id);
        });
    }
    // 거래명세서 자동 오픈을 위해 확정 직전에 거래처명·월 저장
    const _savedClientName = client.name;
    const _savedMonth = (tempGroups[0]?.date || todayKST()).slice(0, 7);
    _deliveryIsVoid = false;
    _deliveryIsReturn = false;
    tempGroups = [];
    closeDeliveryConfirm();
    // 거래처 입력창 완전 초기화 → 새 거래처 바로 입력 가능
    document.getElementById('deliveryClient').value   = '';
    document.getElementById('selectedClientId').value = '';
    document.getElementById('deliveryDate').value     = todayKST();
    // 미수금 힌트 초기화
    const hint = document.getElementById('clientUnpaidHint');
    if (hint) { hint.textContent = ''; hint.classList.remove('visible'); }
    // 품목 추천 칩 숨기기
    const suggestBox = document.getElementById('clientItemSuggest');
    if (suggestBox) suggestBox.classList.remove('visible');
    // 단가 힌트 초기화
    const priceHint = document.getElementById('priceHint');
    if (priceHint) priceHint.textContent = '';
    renderTempGroups();
    // ★ v122: 공유거래처 대납도 이제 내 재고를 차감하므로, 재고 변경분 유실 방지를 위해 항상 로컬 저장 필요
    // (기존엔 "공유 거래처 납품은 내 로컬 저장 불필요"였으나, 대납 시 재고 차감이 추가되며 전제가 깨짐)
    saveData(true);
    _safeRefresh(updateInfoCounts, updateNavBadges, renderDashboard, () => updateItemDatalist(''), _refreshSettlementIfActive, _refreshStockIfActive, _refreshUnpaidIfActive, renderOrders); // 공유 캐시 포함 내역 갱신
    // 납품 확정 후: 내역 탭 전환 → 거래명세서 자동 오픈
    // ★ v130 fix: showTab/setHistPeriod/toast가 도중에 던지면 뒤이은 showClientStatement 예약(setTimeout) 자체가
    // 안 걸려서 명세서 자동오픈이 통째로 무산될 수 있었음 — 각각 독립 실행으로 분리.
    setTimeout(() => {
        _safeRefresh(
            () => showTab('history'),
            () => setHistPeriod('today', document.querySelector('.chip.hist-period[data-p="today"]')),
            () => { if (!isSharedVirtual) { toast(isReturn ? (retNoStock ? '↩ 반품/회수 등록 완료! (재고에는 반영하지 않음)' : '↩ 반품/회수 등록 완료! (재고 입고 처리됨)') : isVoid ? '👤 타인거래로 등록 완료 (재고 차감 제외)' : '✅ 납품 등록 완료!', 'var(--green)'); } }
        );
        setTimeout(() => showClientStatement(_savedClientName, _savedMonth), 200);
    }, 80);
}

