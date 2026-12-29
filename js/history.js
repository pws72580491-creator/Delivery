// ╔══════════════════════════════════════════════════════════════╗
// ║  § 8  내역 조회                                                  ║
// ╚══════════════════════════════════════════════════════════════╝

// ─── 내역 조회 ───

function initHistPeriod() {
    const today = todayKST();
    // 이미 사용자가 설정한 날짜가 있으면 덮어쓰지 않음
    if (!document.getElementById('histStart').value)
        document.getElementById('histStart').value = today;
    if (!document.getElementById('histEnd').value)
        document.getElementById('histEnd').value = today;
    // 네비 날짜 초기화
    const navEl = document.getElementById('histNavDate');
    if (navEl && !navEl.value) navEl.value = today;
}

function clearHistPeriodActive() {
    document.querySelectorAll('.hist-period').forEach(b => b.classList.remove('active'));
}

// ─── 내역 탭 날짜 네비 ───
function histDateNav(delta) {
    const el = document.getElementById('histNavDate');
    const cur = el.value || todayKST();
    el.value = kstAddDays(cur, delta);
    histDateNavSet(el.value);
}
function histDateNavToday() {
    const today = todayKST();
    document.getElementById('histNavDate').value = today;
    histDateNavSet(today);
}
function histDateNavSet(dateStr) {
    document.getElementById('histStart').value = dateStr;
    document.getElementById('histEnd').value   = dateStr;
    clearHistPeriodActive();
    renderOrders();
}

function setHistPeriod(p, btn) {
    const todayStr = todayKST();
    let start, end = todayStr;
    if (p==='today') {
        start = todayStr;
    } else if (p==='week') {
        // KST 기준 이번 주 일요일 계산
        const dow = kstDow(todayStr);
        start = kstAddDays(todayStr, -dow);
    } else if (p==='lastweek') {
        // 지난주 일요일 ~ 토요일
        const dow = kstDow(todayStr);
        const thisSun = kstAddDays(todayStr, -dow);
        start = kstAddDays(thisSun, -7);
        end   = kstAddDays(thisSun, -1);
    } else if (p==='month') {
        start = todayStr.slice(0,7) + '-01';
    } else if (p==='lastmonth') {
        // 지난달 1일 ~ 말일 — ★ v190p2: 날짜 문자열로 계산 (기기 시간대가 KST가 아니어도 달이 밀리지 않게)
        const [ty, tm] = todayStr.split('-').map(Number);
        const y = tm === 1 ? ty - 1 : ty;
        const m = tm === 1 ? 12 : tm - 1;
        const mm = String(m).padStart(2,'0');
        const lastDay = new Date(y, m, 0).getDate();
        start = `${y}-${mm}-01`;
        end   = `${y}-${mm}-${String(lastDay).padStart(2,'0')}`;
    } else {
        start = '2000-01-01'; end = '2099-12-31';
    }
    document.getElementById('histStart').value = start;
    document.getElementById('histEnd').value   = end;
    // 네비 날짜도 시작일로 동기화
    const navEl = document.getElementById('histNavDate');
    if (navEl) navEl.value = start;
    clearHistPeriodActive();
    if (btn) btn.classList.add('active');
    renderOrders();
}

// ─── 검색어 하이라이트 ───

function highlight(text, q) {
    const safeText = escapeHtml(text);
    if (!q || !text) return safeText;
    const safeQ = escapeHtml(q);
    // 일반 문자열 매칭 시도
    const idx = safeText.toLowerCase().indexOf(safeQ.toLowerCase());
    if (idx !== -1) {
        return safeText.slice(0, idx)
            + `<mark style="background:rgba(var(--accent-rgb),.22);color:var(--accent);border-radius:3px;padding:0 2px;">${safeText.slice(idx, idx + safeQ.length)}</mark>`
            + safeText.slice(idx + safeQ.length);
    }
    // 초성 매칭 — 글자 단위로 일치하는 구간 하이라이트
    const qCho = extractChosung(q);
    const tCho = extractChosung(text);
    if (qCho === q) return safeText; // 초성 없는 일반 문자열인데 위에서 못 찾은 경우 → 매칭 없음
    const choStart = tCho.indexOf(qCho);
    if (choStart !== -1) {
        return safeText.slice(0, choStart)
            + `<mark style="background:rgba(var(--accent-rgb),.22);color:var(--accent);border-radius:3px;padding:0 2px;">${safeText.slice(choStart, choStart + qCho.length)}</mark>`
            + safeText.slice(choStart + qCho.length);
    }
    return safeText;
}

function setHistSort(mode, btn) {
    histSortMode = mode;
    document.querySelectorAll('#pane-history .sort-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderOrders();
}

function setHistPayFilter(f, btn) {
    histPayFilter = f;
    document.querySelectorAll('#histPayChips .chip').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderOrders();
}

// ── 거래 건수 위젯 업데이트 (선택된 기간 기준) ──
function _updateTodayCountWidget(filteredOrders, start, end) {
    const todayStr = todayKST();
    // 기간 라벨 결정
    let periodLabel = '오늘 거래';
    if (start && end) {
        if (start === end) {
            periodLabel = start === todayStr ? '오늘 거래' : `${start.slice(5).replace('-','/')} 거래`;
        } else {
            periodLabel = `${start.slice(5).replace('-','/')}~${end.slice(5).replace('-','/')} 거래`;
        }
    }
    // ★ delegatedBy 판단: A 입장(내 orders)에서는 delegatedBy 있으면 대납 거래(매출 제외)
    //   B 입장(_mySharedEntry로 들어온 항목)에서는 이미 "내가 대납한 것"만 필터링되어 들어오므로 매출에 포함
    const base = (filteredOrders || []).filter(o => !o.isVoid && (o._mySharedEntry || !o.delegatedBy));
    const count = base.length;
    const amt   = base.reduce((s, o) => s + o.total, 0);

    const numEl   = document.getElementById('todayCountNum');
    const amtEl   = document.getElementById('todayCountAmt');
    const tbox    = document.getElementById('todayCountBox');
    const labelEl = document.getElementById('todayCountLabel');
    if (numEl)   numEl.textContent   = count;
    if (amtEl)   amtEl.textContent   = fmt(amt) + '원';
    if (labelEl) labelEl.textContent = periodLabel;
    if (tbox) {
        tbox.style.borderColor = count > 0 ? 'var(--accent)' : 'var(--border)';
        tbox.style.background  = count > 0 ? 'rgba(108,99,255,0.07)' : 'var(--surf3)';
    }
}

function renderOrders() {
    const q     = document.getElementById('histSearch')?.value || '';
    const start = document.getElementById('histStart')?.value || '';
    const end   = document.getElementById('histEnd')?.value || '';

    // 내 납품 내역 + 공유 워크스페이스 납품 내역 합산
    const allOrders = [
        ...orders,
        ..._sharedOrdersCache,
    ];
    const filtered = allOrders.filter(o => {
        // ★ v197: 수금 메모(paidNote)도 검색 대상에 포함 (예: "12/31" 로 결제 예정일 검색)
        const mSearch = matchSearch(o.clientName||'',q) || (o.items||[]).some(i=>matchSearch(i.name,q)) || matchSearch(o.paidNote||'',q);
        const mDate   = (!start||o.date>=start) && (!end||o.date<=end);
        const mPay    = histPayFilter==='all'?true:histPayFilter==='return'?!!o.isReturn:histPayFilter==='unpaid'?!o.isPaid:o.isPaid;   // ★ v190: '↩ 반품만'
        return mSearch && mDate && mPay ;
    });

    const _et       = o => o.isPaid && o.discount > 0 ? o.total - o.discount : o.total;
    // ★ delegatedBy: A 입장에선 남이 대납한 거래는 매출 제외, B 입장(_mySharedEntry)에선 본인이 대납한 매출이므로 포함
    const _isMine   = o => o._mySharedEntry || !o.delegatedBy;
    const totalAmt  = filtered.filter(o=>!o.isVoid && _isMine(o)).reduce((s,o)=>s+_et(o),0);
    const paidAmt     = filtered.filter(o=>!o.isVoid && _isMine(o)).reduce((s,o)=>s+_actualPaid(o),0);
    // ★ v201: 미수금을 대시보드·정산·미수 탭과 같은 기준(거래처별 상쇄: _sumUnpaidByClient)으로 계산한다.
    //   예전엔 총매출−수금(전 거래처 합산)이라, 다른 거래처의 미반납 반품(-)이 가나식당의 미수금을 깎았다.
    const unpaidAmt   = _sumUnpaidByClient(filtered.filter(o => !o.isVoid && _isMine(o)));
    // 수금방법별 집계 (paidMethodDetail 우선, 없으면 paidMethod 기준)
    let cashAmt = 0, transferAmt = 0, mixedAmt = 0, otherPaidAmt = 0;
    filtered.filter(o=>!o.isVoid && _isMine(o)).forEach(o => { // ★ v178: 수금 합계와 같이 남이 대납한 전표 제외
        const got = _actualPaid(o);
        // ★ v201: 수금 처리된 반품 전표(got < 0)도 해당 수금 방법 합계에서 차감한다(예: 현금 100,000 + 반품 -20,000 → 현금 80,000)
        if (got === 0) return;
        if (o.paidMethod === 'mixed') {
            if (o.paidMethodDetail) {
                transferAmt += (o.paidMethodDetail.transfer || 0);
                cashAmt     += (o.paidMethodDetail.cash     || 0);
            } else {
                mixedAmt += got; // 구버전 mixed: 별도 항목
            }
        } else if (o.paidMethod === 'transfer') transferAmt += got;
        else if (o.paidMethod === 'other') otherPaidAmt += got;
        else cashAmt += got;
    });
    document.getElementById('hstatTotal').textContent  = fmt(totalAmt)+'원';
    document.getElementById('hstatPaid').textContent   = fmt(paidAmt)+'원';
    document.getElementById('hstatUnpaid').textContent = fmt(unpaidAmt)+'원';
    // 수금방법 분리 표시
    const bdEl = document.getElementById('hstatBreakdown');
    if (bdEl) {
        if (paidAmt > 0) {
            document.getElementById('hstatCash').textContent     = '💵 ' + fmt(cashAmt) + '원';
            document.getElementById('hstatTransfer').textContent = '🏦 ' + fmt(transferAmt) + '원';
            // 구버전 mixed 항목이 있으면 추가 표시
            const mixedEl = document.getElementById('hstatMixed');
            if (mixedEl) mixedEl.textContent = mixedAmt > 0 ? '💳 ' + fmt(mixedAmt) + '원' : '';
            if (mixedEl) mixedEl.style.display = mixedAmt > 0 ? '' : 'none';
            bdEl.style.display = 'flex';
        } else {
            bdEl.style.display = 'none';
        }
    }

    // 이 기간 중 회수된 "과거" 미수금 (납품일은 선택 기간 밖 · 결제일만 선택 기간 안) — 위 수금액과 이중집계 안 되게 분리 집계
    let recovCash = 0, recovNonCash = 0;
    allOrders.forEach(o => {
        if (o.isVoid || !_isMine(o)) return;
        const got = _actualPaid(o);
        if (got <= 0 || !o.paidAt) return;
        const orderDateInRange = (!start||o.date>=start) && (!end||o.date<=end);
        if (orderDateInRange) return; // 이미 위 수금액에 포함됨
        const paidDate = kstDateOfIso(o.paidAt) || o.paidAt.slice(0,10); // ★ v178: paidAt은 UTC 시각 — 한국 시간 새벽(0~9시) 수금이 전날로 잡히던 문제
        const paidInRange = (!start||paidDate>=start) && (!end||paidDate<=end);
        if (!paidInRange) return;
        if (!(matchSearch(o.clientName||'',q) || (o.items||[]).some(i=>matchSearch(i.name,q)) || matchSearch(o.paidNote||'',q))) return; // ★ v197: 수금 메모 검색 포함
        if (o.paidMethod === 'mixed' && o.paidMethodDetail) {
            recovCash    += (o.paidMethodDetail.cash     || 0);
            recovNonCash += (o.paidMethodDetail.transfer || 0);
        } else if (o.paidMethod === 'transfer' || o.paidMethod === 'other' || o.paidMethod === 'mixed') {
            recovNonCash += got; // 이체 / 기타 / 구버전 mixed(상세 없음) → 비현금으로 통합
        } else {
            recovCash += got;
        }
    });
    const recovEl = document.getElementById('hstatRecov');
    if (recovEl) {
        if (recovCash > 0 || recovNonCash > 0) {
            document.getElementById('hstatRecovCash').textContent     = '💵 ' + fmt(recovCash) + '원';
            document.getElementById('hstatRecovTransfer').textContent = '🏦 ' + fmt(recovNonCash) + '원';
            recovEl.style.display = 'block';
        } else {
            recovEl.style.display = 'none';
        }
    }

    // ── 거래 건수 위젯 업데이트 (선택된 기간 기준) ──
    _updateTodayCountWidget(filtered, start, end);

    const el = document.getElementById('orderList');
    if (!filtered.length) {
        el.innerHTML = '<div class="empty"><div class="empty-icon">📋</div><div class="empty-text">납품 내역이 없습니다</div></div>';
        return;
    }

    // ── 거래처·월별 매출 합계 (카드 우측 "이번달 ○○원" 표시용) ──
    // ★ v157: 현재 필터(기간·검색·수금상태)와 무관하게 해당 거래처의 그 달 전체 매출을 집계.
    //   ★ v166 정책: 타인 대납은 제외하지만 타인거래(isVoid)는 '월 매출'에 포함한다
    //   (타인거래가 빠지는 건 '당일 매출'뿐). 할인완납은 실청구액, 반품/회수는 음수로 상쇄.
    const _monthTotalMap = {};
    allOrders.forEach(o => {
        if (!_isMine(o) || !o.clientName || !o.date) return;
        const k = o.clientName + '|' + o.date.slice(0, 7);
        _monthTotalMap[k] = (_monthTotalMap[k] || 0) + _et(o);
    });
    const _curMonth = todayKST().slice(0, 7);

    // ── 전표 카드 HTML ──
    // ★ v190: 반품/회수 전표의 부가 정보(사유 · 재고 미반영 · 원 납품)
    const _retInfoHTML = o => {
        const parts = _returnInfoParts(o);
        return parts.length ? `<div class="order-return-info">↩ ${escapeHtml(parts.join(' · '))}</div>` : '';
    };
    const orderCardHTML = o => {
        const cName = escapeAttr(o.clientName || '');
        const cId   = escapeAttr(o.clientId   || '');
        const oId   = escapeAttr(o.id         || '');
        const voided   = !!o.isVoid;
        const isReturn = !!o.isReturn;
        const readOnly  = false; // 공유 내역도 수정/결제/삭제 가능
        // 타인거래도 미수/완납 상태 반영한 카드 색상 / 반품·회수는 별도 색상
        const cardClass = `order-card ${isReturn ? 'return ' : ''}${voided ? ('voided ' + (o.isPaid ? 'paid' : 'unpaid')) : (o.isPaid ? 'paid' : 'unpaid')}`;
        // 타인거래: 👤배지 + 수금 상태 배지 같이 표시 (수금 처리 가능)
        const payBadge = `<span class="pay-badge ${o.isPaid?'paid':((o.paidAmount||0)>0?'':'unpaid')}" style="${(o.paidAmount||0)>0&&!o.isPaid?'background:#3b82f625;color:#60a5fa;':''}" onclick="${o.isPaid ? `togglePaid('${oId}')` : `openQuickPay('${oId}')` }">${o.isPaid?(o.discount>0?`✂️ 할인완납`:'✅ 완납'):(o.paidAmount||0)>0?'💳 부분':'⚠ 미수'}</span>`;
        // ★ 대납 뱃지: A 화면(내 orders, delegatedBy 있음)에선 "매출제외", B 화면(_mySharedEntry)에선 "내 매출"로 구분 표시
        const delegatedBadge = o.delegatedBy
            ? (o._mySharedEntry
                ? `<span style=\"font-size:10px;background:#dbeafe;color:#1d4ed8;border-radius:4px;padding:1px 5px;display:inline-block;margin-bottom:2px;\">🔄 대납(내 매출)</span>`
                : `<span style=\"font-size:10px;background:#fef3c7;color:#92400e;border-radius:4px;padding:1px 5px;display:inline-block;margin-bottom:2px;\">🔄 대납(매출제외)</span>`)
            : '';
        // 반품/회수 전표: 수금 배지 대신 전용 배지(클릭 동작 없음 — 정산에는 음수로 자동 반영됨)
        const badgeHtml = isReturn
            ? `<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">${delegatedBadge}<span class="return-badge">↩ 반품/회수</span></div>`
            : voided
                ? `<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">${delegatedBadge}<span class="void-badge">👤 타인거래</span>${payBadge}</div>`
                : delegatedBadge
                    ? `<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">${delegatedBadge}${payBadge}</div>`
                    : payBadge;
        // 이 전표가 속한 달의 거래처 총액 (현재 달이면 "이번달", 과거 달이면 "8월" 식으로 표시)
        const _mon    = (o.date || '').slice(0, 7);
        const _mKey   = (o.clientName && _mon) ? o.clientName + '|' + _mon : '';
        const monthTotalHtml = (_mKey && (_mKey in _monthTotalMap))
            ? `<div class="order-month-total">${_mon === _curMonth ? '이번달' : parseInt(_mon.slice(5, 7), 10) + '월'} <b>${fmt(_monthTotalMap[_mKey])}원</b></div>`
            : '';
        const memoLabel = o.note ? '📝 메모수정' : '📝 메모';
        const memoPriority = memoPriorityLevel(o); // 1=낮음 2=보통(기본) 3=높음
        const memoClass = o.note ? `memo-btn has-memo priority-${memoPriority}` : 'memo-btn';

        let memoBodyHtml = '';
        if (o.note) {
            // 현재 메모 표시 (중요도별 색상)
            memoBodyHtml = `<div class="order-memo-body priority-${memoPriority}" onclick="openMemoPopup('${oId}')">${escapeHtml(o.note)}</div>`;
        } else {
            // 메모 없으면 같은 거래처의 가장 최근 이전 메모 표시
            const prevMemo = orders
                .filter(x => x.clientName === o.clientName && x.id !== o.id && x.note && x.note.trim())
                .sort((a, b) => (b.date||'').localeCompare(a.date||'') || (b.id||'').localeCompare(a.id||''))
                [0];
            if (prevMemo) {
                const prevPriority = memoPriorityLevel(prevMemo);
                memoBodyHtml = `<div class="order-memo-body order-memo-prev priority-${prevPriority}" style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px;">
                    <div onclick="openMemoPopup('${oId}')" style="flex:1;min-width:0;">
                        <span class="order-memo-prev-label">이전 메모 · ${prevMemo.date}</span>${escapeHtml(prevMemo.note)}
                    </div>
                    <button onclick="deletePrevMemo('${escapeAttr(prevMemo.id)}')" style="flex-shrink:0;background:none;border:none;font-size:14px;color:var(--text3);padding:2px 4px;cursor:pointer;line-height:1;" title="이전 메모 삭제">🗑️</button>
                </div>`;
            }
        }
        // ★ v197: 수금 메모(결제일 등) — 일반 메모(주황)와 구분되는 파란 블록. 탭하면 상세 팝업(수금 수정 연결)으로.
        const paidNoteTxt = (o.paidNote == null ? '' : String(o.paidNote)).trim();
        const paidNoteHtml = paidNoteTxt
            ? `<div class="order-paid-note" onclick="showOrderDetail('${oId}')" title="탭하여 상세 보기 · 수금 수정"><span class="order-paid-note-label">💳 수금 메모</span> ${highlight(paidNoteTxt, q)}</div>`
            : '';
        return `<div class="${cardClass}">
            <div class="order-top">
                <div style="display:flex;flex-direction:column;gap:4px;">
                    <div class="order-client-name" onclick="showClientStatement('${cName}','${o.date.slice(0,7)}')">${highlight(o.clientName||'(거래처없음)', q)}</div>
                    <div class="order-date">${escapeHtml(o.date)}</div>
                    <button class="${memoClass}" onclick="openMemoPopup('${oId}')">📝 ${o.note ? '메모수정' : '메모'}</button>
                </div>
                ${badgeHtml}
            </div>
            <div class="order-items">${(o.items||[]).map(i=>`${highlight(i.name,q)} ${escapeHtml(Math.abs(i.qty))}개 × ${fmt(i.price)}원`).join('<br>')}</div>
            ${_retInfoHTML(o)}
            ${memoBodyHtml}
            ${paidNoteHtml}
            <div class="order-bottom"><div class="order-total">${fmt(o.total)}원</div>${monthTotalHtml}</div>
            <div class="order-actions">
                <button class="btn btn-ghost btn-sm" onclick="showOrderDetail('${oId}')">🔍<span class="btn-label">상세</span></button>
                ${o._sharedWsId
                    ? `<span class="shared-order-badge">📦 ${escapeHtml(o._sharedWsLabel||o._sharedWsId||'공유')}</span>`
                    : voided
                        ? `<button class="btn btn-primary btn-sm" onclick="openOrderEdit('${oId}')">✏️<span class="btn-label">수정</span></button><button class="btn btn-ghost btn-sm" onclick="toggleVoidOrder('${oId}')" style="color:var(--green);border-color:rgba(32,192,92,.4);">↩<span class="btn-label">내거래로</span></button>`
                        : `<button class="btn btn-primary btn-sm" onclick="openOrderEdit('${oId}')">✏️<span class="btn-label">수정</span></button>`
                }
                ${o._sharedWsId ? '' : `<button class="btn btn-ghost btn-sm" onclick="openClientEditFromHistory('${cId}','${cName}')">🏪<span class="btn-label">거래처</span></button>`}
                <button class="btn btn-danger btn-sm" onclick="deleteOrder('${oId}')">🗑️<span class="btn-label">삭제</span></button>
            </div>
        </div>`;
    };

    // ── 날짜순 ──
    if (histSortMode === 'date') {
        const sorted = [...filtered].sort((a,b) => {
            if (b.date > a.date) return 1;
            if (b.date < a.date) return -1;
            return (b.createdAt||'') > (a.createdAt||'') ? 1 : -1;
        });
        el.innerHTML = sorted.map(orderCardHTML).join('');
        return;
    }

    // ── 거래처순 / 최근거래순: 거래처별 그룹 ──
    const groupMap = {};
    filtered.forEach(o => {
        const key = o.clientName || '(거래처없음)';
        if (!groupMap[key]) groupMap[key] = { name:key, orders:[] };
        groupMap[key].orders.push(o);
    });
    Object.values(groupMap).forEach(g => {
        // 각 그룹 내부: 날짜 내림차순, 같은 날엔 등록시각 내림차순
        g.orders.sort((a,b) => {
            if (b.date > a.date) return 1;
            if (b.date < a.date) return -1;
            return (b.createdAt||'') > (a.createdAt||'') ? 1 : -1;
        });
        // lastDate: 그룹 내 가장 최신 날짜 (정렬 후 첫 번째)
        g.lastDate = g.orders[0]?.date || '';
        g.lastAt   = g.orders[0]?.createdAt || '';
        g.unpaid   = g.orders.filter(o=>!o.isPaid).reduce((s,o)=>s+o.total,0);
        const _et  = o => o.isPaid && o.discount > 0 ? o.total - o.discount : o.total;
        g.total    = g.orders.reduce((s,o)=>s+_et(o),0);
    });
    const groups = Object.values(groupMap);
    if (histSortMode === 'recent') {
        // 최근 납품일 내림차순 → 같은 날이면 등록시각 내림차순
        groups.sort((a,b) => {
            if (b.lastDate > a.lastDate) return 1;
            if (b.lastDate < a.lastDate) return -1;
            return (b.lastAt||'') > (a.lastAt||'') ? 1 : -1;
        });
    } else {
        groups.sort((a,b) => a.name.localeCompare(b.name,'ko'));
    }
    el.innerHTML = groups.map(g => `
        <div style="margin-bottom:10px;">
            <div style="border:1px solid var(--border);border-radius:10px;overflow:hidden;">
                ${g.orders.map(orderCardHTML).join('')}
            </div>
        </div>`).join('');
}

async function togglePaid(id) {
    // 완납 → 미수 복귀 전용 (미수→완납은 openQuickPay로)
    const foundToggle = _findOrderAnywhere(id);
    if (!foundToggle) return;
    const o = foundToggle.order;
    if (o.isPaid) {
        // ★ v198: 미수 복귀 시 수금 메모(paidNote)도 함께 삭제된다는 안내를 확인창에 명시
        const _paidNoteNotice = o.paidNote ? `\n\n(💳 수금 메모 "${o.paidNote}"도 함께 삭제됩니다)` : '';
        if (!await customConfirm('완납을 취소하고 미수로 되돌릴까요?' + _paidNoteNotice)) return;
        const patch = { isPaid: false, paidAmount: 0, paidAt: null, paidNote: null,
                        paidMethod: null, discount: null, paidMethodDetail: null,
                        crmControlled: null, dlControlled: null };
        // ★ v113 fix: 완납→미수 복귀 후 statementModal이 열려있으면 즉시 갱신
        // ★ v130 fix: 지금 사용자가 보고 있는 화면(명세표)부터 맨 먼저, 그리고 각각 독립적으로
        // 안전하게 갱신 — 이 중 하나가 예외를 던져도 나머지(특히 명세표)는 계속 갱신됨
        const _refreshStatement = () => {
            if (document.getElementById('statementModal')?.classList.contains('open')) {
                const month = (o.date || '').slice(0, 7);
                showClientStatement(o.clientName, month);
            }
        };
        if (foundToggle.isShared) {
            const ok = await _patchSharedOrder(foundToggle.sharedWsId, id, patch);
            if (ok) {
                _safeRefresh(_refreshStatement, renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
                toast('🔴 미수로 변경');
                // 공유 전표도 CRM 역방향 패치 (미수금 상태로 반영)
                _afterDlPayPatch(id, { ...o, ...patch });
            }
        } else {
            Object.assign(o, patch);
            _markDirtyOrder(id);
            _saveAndFlush();
            _safeRefresh(_refreshStatement, renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
            toast('🔴 미수로 변경');
            _afterDlPayPatch(id, o);
        }
    } else {
        openQuickPay(id);
    }
}

// ─── 수금방법 퀵 선택 팝업 ───
function openQuickPay(orderId) {
    const foundQp = _findOrderAnywhere(orderId);
    if (!foundQp) return;
    const o = foundQp.order;
    document.getElementById('qpOrderId').value = orderId;
    document.getElementById('qpTitle').textContent = o.clientName || '수금 처리';
    document.getElementById('qpSub').textContent   = o.date + ' · ' + fmt(o.total) + '원';
    const remain = o.total - (o.paidAmount || 0);
    document.getElementById('qpCashAmt').textContent     = fmt(remain) + '원';
    document.getElementById('qpTransferAmt').textContent = fmt(remain) + '원';
    // 할인 영역 초기화
    document.getElementById('qpDiscountBody').style.display = 'none';
    document.getElementById('qpDiscountToggle').classList.remove('open');
    document.getElementById('qpDiscountAmt').value = '';
    document.getElementById('qpDiscountPreview').textContent = '';
    document.getElementById('quickPayOverlay').classList.add('open');
    document.getElementById('quickPayPopup').classList.add('open');
    // ★ v195 fix: 팝업도 열릴 때 히스토리 상태를 push 해야 뒤로가기로 닫힌다(예전엔 단독으로 열린 팝업에서 뒤로가기가 앱을 벗어났다)
    if (typeof _pushModalHistory === 'function') _pushModalHistory();
}

function toggleQpDiscount() {
    const body   = document.getElementById('qpDiscountBody');
    const toggle = document.getElementById('qpDiscountToggle');
    const open   = body.style.display !== 'none';
    body.style.display = open ? 'none' : 'block';
    toggle.classList.toggle('open', !open);
    if (!open) setTimeout(() => document.getElementById('qpDiscountAmt')?.focus(), 80);
}

function updateQpDiscountPreview() {
    const orderId = document.getElementById('qpOrderId').value;
    // ★ v195 fix: 공유 전표도 _findOrderAnywhere 로 찾는다 — 예전엔 orders(내 전표)만 뒤져서
    //   공유 전표 할인완납 때 미리보기가 표시되지 않았다.
    const o = _findOrderAnywhere(orderId)?.order;
    if (!o) return;
    const remain  = o.total - (o.paidAmount || 0);
    const input   = _moneyVal('qpDiscountAmt');
    const preview = document.getElementById('qpDiscountPreview');
    if (input <= 0) { preview.textContent = ''; return; }
    if (input > remain) {
        preview.innerHTML = `<span style="color:var(--red);">⚠ 청구금액(${fmt(remain)}원)을 초과합니다</span>`;
        return;
    }
    const discount = remain - input;
    if (discount === 0) {
        preview.innerHTML = `<span style="color:var(--green);">할인 없음 → 전액 완납</span>`;
    } else {
        preview.innerHTML = `실수령 <strong>${fmt(input)}원</strong> · <span style="color:var(--orange);">할인 ${fmt(discount)}원</span> → ✅ 완납`;
    }
}

async function confirmQuickPayDiscount(method) {
    const orderId = document.getElementById('qpOrderId').value;
    const foundDisc = _findOrderAnywhere(orderId);
    if (!foundDisc) return;
    const o = foundDisc.order;
    const remain = o.total - (o.paidAmount || 0);
    const input  = _moneyVal('qpDiscountAmt');
    if (input <= 0) return toast('❗ 실수령액을 입력하세요');
    if (input > remain) return toast('❗ 실수령액이 청구금액보다 많습니다');
    const discount = remain - input;
    // ★ v198: 이전에 다른 방법(또는 혼합)으로 부분 수금한 전표면 'mixed'로 전환하고 실수령 input 만큼만 누적
    const _mp = _resolvePaidMethodPatch(o, method, input);
    const patch = {
        isPaid:     true,
        paidAmount: (o.paidAmount || 0) + input,
        paidAt:     new Date().toISOString(),
        paidMethod: _mp.paidMethod,
        crmControlled: null,
    };
    if (_mp.paidMethodDetail !== undefined) patch.paidMethodDetail = _mp.paidMethodDetail;
    if (discount > 0) patch.discount = (o.discount || 0) + discount;
    const icon = method === 'transfer' ? '🏦' : '💵';
    const msg  = discount > 0 ? `${icon} 할인 완납 (할인 ${fmt(discount)}원)` : `${icon} 완납 처리`;
    // ★ v113 fix: patch 적용 후 closeQuickPay 호출 — 순서가 바뀌면 showClientStatement 시점에 o.isPaid가 false라 미수로 보임
    if (foundDisc.isShared) {
        const ok = await _patchSharedOrder(foundDisc.sharedWsId, orderId, patch);
        if (ok) {
            closeQuickPay(true);
            _safeRefresh(renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
            toast(msg, 'var(--green)');
            _afterDlPayPatch(orderId, o);
        }
    } else {
        Object.assign(o, patch);
        _markDirtyOrder(orderId);
        closeQuickPay(true);
        _saveAndFlush();
        _safeRefresh(renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
        toast(msg, 'var(--green)');
        _afterDlPayPatch(orderId, o);
    }
}

// ─── 명세표에서 퀵페이 열기 (결제 후 명세표 자동 갱신) ───
let _qpStatementCtx = null; // { clientName, month }

function openQuickPayFromStatement(orderId, clientName, month) {
    const foundQps = _findOrderAnywhere(orderId);
    if (!foundQps) return;
    const o = foundQps.order;
    if (o.isPaid) { showOrderDetail(orderId); return; } // 완납이면 상세만
    _qpStatementCtx = { clientName, month };
    openQuickPay(orderId);
}

function closeQuickPay(paid = false) {
    document.getElementById('quickPayOverlay').classList.remove('open');
    document.getElementById('quickPayPopup').classList.remove('open');
    if (typeof _syncModalHistoryFlag === 'function') _syncModalHistoryFlag();
    // 결제 완료 후 명세표가 열려있으면 갱신, 취소면 컨텍스트만 초기화
    if (_qpStatementCtx) {
        const { clientName, month } = _qpStatementCtx;
        _qpStatementCtx = null;
        if (paid && document.getElementById('statementModal')?.classList.contains('open')) {
            showClientStatement(clientName, month);
        }
    }
}

async function confirmQuickPay(method) {
    const orderId = document.getElementById('qpOrderId').value;
    const foundCqp = _findOrderAnywhere(orderId);
    if (!foundCqp) return;
    const o = foundCqp.order;
    // ★ v198: 이전에 다른 방법(또는 혼합)으로 부분 수금한 전표면 'mixed'로 전환하고 실수령 잔액만큼 누적
    const _mp = _resolvePaidMethodPatch(o, method, o.total - (o.paidAmount || 0));
    const patch = {
        isPaid: true, paidAmount: o.total,
        paidAt: new Date().toISOString(),
        paidMethod: _mp.paidMethod, crmControlled: null
    };
    if (_mp.paidMethodDetail !== undefined) patch.paidMethodDetail = _mp.paidMethodDetail;
    const icon = method === 'transfer' ? '🏦' : '💵';
    const label = icon + ' ' + (method === 'transfer' ? '계좌이체' : '현금') + ' 완납 처리';
    if (foundCqp.isShared) {
        // ★ v113 fix: _patchSharedOrder 성공 확인 후 팝업 닫기 (구버전 데이터로 statement 갱신 방지)
        const ok = await _patchSharedOrder(foundCqp.sharedWsId, orderId, patch);
        if (ok) {
            closeQuickPay(true);
            _safeRefresh(renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
            toast(label, 'var(--green)');
            // 공유 전표도 CRM 역방향 패치 (wsId는 crm-sync가 _sharedWsId로 판단)
            _afterDlPayPatch(orderId, o);
        }
    } else {
        // ★ v113 fix: Object.assign 먼저 실행해 o.isPaid=true 반영 후 closeQuickPay 호출
        // (closeQuickPay 내부에서 showClientStatement를 바로 호출하므로 patch가 적용된 상태여야 함)
        Object.assign(o, patch);
        _markDirtyOrder(orderId);
        closeQuickPay(true);
        _saveAndFlush();
        _safeRefresh(renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
        toast(label, 'var(--green)');
        _afterDlPayPatch(orderId, o);
    }
}

function toggleVoidOrder(id) {
    const o = orders.find(o => o.id === id);
    if (!o) return;
    const wasVoid   = !!o.isVoid;
    const newIsVoid = !wasVoid;

    // ★ v179: 재고 보정 — 수정 화면의 전환 로직(v166)과 같은 기준.
    //   내거래 전표 = 그 수량만큼 재고에서 차감돼 있음 / 타인거래 전표 = 재고에 반영된 수량 0.
    //   예전엔 이 버튼이 재고를 건드리지 않아, '내거래로' 전환한 전표가 차감 없이 내거래가 되고
    //   그 뒤 삭제·수정하면 차감된 적 없는 수량이 재고에 더해지거나 이중 차감됐다.
    let stockAdjusted = false;
    if (stockAutoDeduct && !o.isReturn && !o.delegatedBy) {
        const reasonLabel = wasVoid ? '타인거래→내거래 전환반영' : '내거래→타인거래 전환복구';
        // ★ v195 fix: 재고가 모자라 일부만 차감된 전표(deducted)를 반영한다.
        //   · 내거래 → 타인거래: 실제 차감됐던 양(_itemStockQty)만 복구하고 deducted 표시는 지운다.
        //     (예전엔 주문 수량을 복구해 재고 5에서 10개 납품 → 타인거래 전환 시 10개가 복구됐다)
        //   · 타인거래 → 내거래: 수량만큼(재고 한도 내) 차감하고, 실제 변동을 deducted 에 기록한다.
        //     (예전엔 deducted를 전혀 기록하지 않아 나중에 삭제할 때 주문 수량 전체가 복구됐다)
        (o.items || []).forEach(it => {
            const si = findStockByName(it.name);
            if (!si) return;
            const before = si.qty;
            if (newIsVoid) {
                const restoreQ = _itemStockQty(it);            // 내거래일 때 실제로 차감돼 있던 양(양수)
                si.qty = Math.max(0, +(before + restoreQ).toFixed(6));
                delete it.deducted;                            // 타인거래 전표는 재고에 반영되지 않음
            } else {
                const want = Number(it.qty) || 0;
                si.qty = Math.max(0, +(before - want).toFixed(6));
                const delta = +(si.qty - before).toFixed(6);   // 실제 변동(음수)
                if (delta !== -want) it.deducted = delta; else delete it.deducted;
            }
            const actual = +(si.qty - before).toFixed(6);
            if (actual === 0) return;
            (si.log = si.log || []).unshift({
                type: 'edit_adj', qty: actual, before, after: si.qty,
                reason: reasonLabel + '(' + (o.clientName || '') + ')',
                date: todayKST(), originalDate: o.date, at: new Date().toISOString(), orderId: o.id   // ★ v203: 전표 id 기록(같은 날 복수 전표 날짜 이동 구분)
            });
            si.log = _trimLogByDate(si.log);
            stockAdjusted = true;
        });
    }

    o.isVoid = newIsVoid;
    o.updatedAt = new Date().toISOString();
    _markDirtyOrder(id); // delta sync 마킹
    saveData();
    _safeRefresh(renderOrders, renderDashboard, updateInfoCounts, updateNavBadges, _refreshUnpaidIfActive, _refreshSettlementIfActive);
    if (newIsVoid) toast(stockAdjusted ? '👤 타인거래로 변경 — 차감했던 재고 복구' : '👤 타인거래로 변경 — 재고 영향 없음', 'var(--orange)');
    else           toast(stockAdjusted ? '↩ 내 거래로 변경 — 재고 차감 반영' : '↩ 내 거래로 변경 — 재고는 수동 확인 필요', 'var(--green)');
}

// ★ v190: 전표 삭제 시 재고 보정 공통 처리 — 공유 대납 삭제·일반 삭제가 같은 로직을 쓴다.
//   ① _askStockRestoreOnDelete: 확인창을 띄우고 대상 품목을 추림 (취소면 null)
//   ② _applyStockRestoreOnDelete: 재고에 반영하고 로그를 남김
//   둘을 나눠 둔 이유: 공유 전표는 A의 Firebase 삭제가 성공한 뒤에만 재고를 건드려야 한다.
async function _askStockRestoreOnDelete(o, shared) {
    // 재고에 입고하지 않은 회수(isReturn && noStock)·타인거래는 재고 확인 없음
    if (!stockAutoDeduct || o.isVoid || (o.isReturn && o.noStock)) return null;
    // ★ v191: 남이 대납한 전표(o.delegatedBy)는 내 재고에서 차감된 적이 없다
    //   (내 워크스페이스에 들어와 있을 뿐) → 내 재고를 건드리지 않는다.
    //   단, 공유 캐시에서 내가 대납한 전표(shared=true)는 내 재고에서 차감됐으므로 그대로 보정한다.
    if (o.delegatedBy && !shared) return null;
    const matched = (o.items || []).filter(it => findStockByName(it.name));
    if (!matched.length) return null;
    const isReturn = !!o.isReturn;
    const doRestore = await customConfirm(
        `자동 재고 차감이 켜져 있습니다.\n\n` +
        `이 ${shared ? '공유 대납 ' : ''}${isReturn ? '반품/회수' : '납품'} 전표(${o.clientName} · ${o.date})의\n` +
        `재고를 ${isReturn ? '다시 차감' : '복구'}할까요?\n\n` +
        matched.map(it => {
            const q = _itemStockQty(it);   // ★ v191: 실제 차감됐던 양 (재고가 모자라 일부만 차감된 경우 포함)
            return `· ${it.name} ${q > 0 ? '+' : ''}${q}${findStockByName(it.name)?.unit || ''}`;
        }).join('\n'),
        isReturn ? '재고 차감' : '재고 복구', 'btn-primary'
    );
    return doRestore ? { matched, isReturn } : null;
}

// 실제 재고 반영 — 납품 전표는 수량만큼 복구(+), 반품/회수 전표는 입고했던 수량만큼 다시 차감
function _applyStockRestoreOnDelete(o, matched, isReturn, shared) {
    if (!matched || !matched.length) return false;
    const reasonPrefix = shared
        ? (isReturn ? '공유대납반품삭제차감(' : '공유대납삭제복구(')
        : (isReturn ? '반품전표삭제차감(' : '납품삭제복구(');
    matched.forEach(it => {
        const si = findStockByName(it.name);
        if (!si) return;
        const before = si.qty;
        // ★ v191: 실제 차감됐던 양만 돌려준다 (재고 5개에서 10개 납품 → +10이 아니라 +5)
        si.qty = Math.max(0, before + _itemStockQty(it));
        si.updatedAt = new Date().toISOString();
        (si.log = si.log || []).unshift({
            type: 'restore', qty: si.qty - before, before, after: si.qty,
            reason: reasonPrefix + o.clientName + '·' + o.date + ')',
            date: todayKST(), originalDate: o.date, at: new Date().toISOString(), orderId: o.id   // ★ v203: 전표 id 기록
        });
        si.log = _trimLogByDate(si.log);
    });
    return true;
}

async function deleteOrder(id) {
    if (!await customConfirm('전표를 삭제할까요?')) return;

    // 공유 내역이면 A의 Firebase에서 삭제
    const foundAnywhere = _findOrderAnywhere(id);
    if (!foundAnywhere) return;
    if (foundAnywhere.isShared) {
        const o = foundAnywhere.order;
        // ── 자동 재고 보정 (공유 대납 전표 — 내가 대납한 거래이므로 삭제 시 내 재고도 복구) ──
        const askShared = await _askStockRestoreOnDelete(o, true);
        const ok = await _patchSharedOrder(foundAnywhere.sharedWsId, id, null);
        if (ok) {
            if (askShared && _applyStockRestoreOnDelete(o, askShared.matched, askShared.isReturn, true)) {
                saveData(true); // ★ 재고 변경분을 내 로컬/Firebase에 저장
                _refreshStockIfActive();
                toast(o.isReturn ? '↩ 재고가 다시 차감되었습니다' : '↩ 재고가 복구되었습니다', 'var(--green)');
            }
            renderOrders();
            updateInfoCounts();
            renderDashboard();
            updateNavBadges();
            _refreshUnpaidIfActive();
            _refreshSettlementIfActive();
            // 명세표가 열려 있으면 갱신
            const statModal = document.getElementById('statementModal');
            if (statModal?.classList.contains('open')) {
                const clientNameEl = statModal.querySelector('[data-client-name]');
                const monthEl = statModal.querySelector('[data-month]');
                if (clientNameEl && monthEl) showClientStatement(clientNameEl.dataset.clientName, monthEl.dataset.month);
            }
            toast('🗑️ 공유 전표 삭제 완료');
        }
        return;
    }

    const o = orders.find(o=>o.id===id);
    if (!o) return;

    // ── 자동 재고 보정 (stockAutoDeduct ON이고 타인거래가 아니고 재고에 등록된 품목이 있을 때) ──
    // 일반 납품 삭제 → 차감했던 재고를 복구(+) / 반품·회수 삭제 → 입고했던 재고를 다시 차감(-)
    // ★ v190: 공유 대납 삭제와 같은 헬퍼(_askStockRestoreOnDelete / _applyStockRestoreOnDelete)를 쓴다
    const askNormal = await _askStockRestoreOnDelete(o, false);
    if (askNormal && _applyStockRestoreOnDelete(o, askNormal.matched, askNormal.isReturn, false)) {
        // 재고 갱신은 아래 공통 처리에서
        toast(askNormal.isReturn ? '↩ 재고가 다시 차감되었습니다' : '↩ 재고가 복구되었습니다', 'var(--green)');
    }

    orders = orders.filter(o=>o.id!==id);
    _markDeletedOrder(id); // delta sync 마킹
    saveData();
    _safeRefresh(renderOrders, updateInfoCounts, renderDashboard, updateNavBadges, _refreshUnpaidIfActive, _refreshStockIfActive, _refreshSettlementIfActive);
    toast('🗑️ 전표 삭제 완료');
}

// ─── 내역탭 거래처 정보 수정 ───

function openClientEditFromHistory(clientId, clientName) {
    // clientId로 먼저 찾고, 없으면 이름으로 탐색
    const c = clients.find(c => c.id === clientId)
           || clients.find(c => c.name === clientName);
    if (!c) {
        return toast('❗ 거래처 정보를 찾을 수 없습니다\n(거래처 탭에서 먼저 등록해주세요)');
    }
    document.getElementById('ceditClientId').value  = c.id;
    document.getElementById('ceditName').value      = c.name;
    document.getElementById('ceditPhone').value     = c.phone   || '';
    document.getElementById('ceditAddress').value   = c.address || '';
    document.getElementById('ceditNote').value      = c.note    || '';
    document.getElementById('ceditNewName').value   = '';
    // 이름 변경 섹션 접기 초기화
    document.getElementById('ceditRenameBody').style.display = 'none';
    document.getElementById('ceditRenameArrow').textContent  = '▼';
    openModal('clientEditModal');
}

function toggleCeditRename() {
    const body  = document.getElementById('ceditRenameBody');
    const arrow = document.getElementById('ceditRenameArrow');
    const open  = body.style.display !== 'none';
    body.style.display  = open ? 'none' : 'block';
    arrow.textContent   = open ? '▼' : '▲';
    if (!open) setTimeout(() => document.getElementById('ceditNewName').focus(), 50);
}

function saveClientEditFromHistory() {
    const id      = document.getElementById('ceditClientId').value;
    const phone   = document.getElementById('ceditPhone').value.trim();
    const address = document.getElementById('ceditAddress').value.trim();
    const note    = document.getElementById('ceditNote').value.trim();
    const newName = document.getElementById('ceditNewName').value.trim();

    const c = clients.find(c => c.id === id);
    if (!c) return toast('❗ 거래처를 찾을 수 없습니다');

    // 이름 변경 처리
    if (newName && newName !== c.name) {
        // 중복 체크
        const dup = clients.some(x => x.name.toLowerCase() === newName.toLowerCase() && x.id !== id);
        if (dup) return toast('❗ 이미 존재하는 거래처명입니다');
        const oldName = c.name;
        c.name = newName;
        // ★ v191: 공개(sharedClients) 목록도 새 이름으로 교체 — 상대방 대납 전표 필터가 옛 이름으로 남지 않게
        _renameMySharedClient(oldName, newName);
        // ★ v201: 재고 이력 사유의 '(옛이름)'도 새 이름으로 — 안 바꾸면 🔄 재고 재계산이 이미 차감된 납품을 또 차감한다
        if (typeof _renameClientStockLogs === 'function') _renameClientStockLogs(oldName, newName);
        // ★ v203: 상대방 워크스페이스의 공유(대납) 전표 clientName은 바꾸지 않는다(서버 전송 0건) —
        //   '옛 이름 → 내 거래처 id' 로컬 별칭만 기억해 미수금 집계 키가 갈라지지 않게 한다
        if (typeof _renameSharedClientOrders === 'function') _renameSharedClientOrders(oldName, newName);
        // 관련 전표에 이름 일괄 반영
        let orderCount = 0;
        const oldNameTrim = oldName.trim();
        orders.forEach(o => {
            const idMatch   = o.clientId && o.clientId === id;
            const nameMatch = (o.clientName || '').trim() === oldNameTrim;
            if (idMatch || nameMatch) {
                o.clientName = newName;
                if (!o.clientId || o.clientId !== id) {
                    o.clientId = id;
                }
                _markDirtyOrder(o.id); // delta sync 마킹
                orderCount++;
            }
        });
        toast(`✅ 거래처명 변경 완료 (전표 ${orderCount}건 반영)`, 'var(--green)');
    }

    c.phone     = phone;
    c.address   = address;
    c.note      = note;
    c.updatedAt = new Date().toISOString();

    saveData();
    renderOrders();
    renderClients();
    renderDashboard();
    updateNavBadges();
    _refreshSettlementIfActive();
    closeModal('clientEditModal');
    if (!newName) toast('✅ 거래처 정보가 수정되었습니다', 'var(--green)');
}

// ─── 전표 수정 ───
// ★ v191p2: 전표를 '수정'해 저장할 때 품목별 실제 재고 변동량(deducted)을 보존·갱신한다.
//   예전엔 편집 화면의 품목을 다시 만들면서 name/qty/price/total만 담아 deducted가 사라졌고,
//   재고가 모자라 일부만 차감된 전표(재고 5개에서 10개 납품 → deducted:-5)를 한 번만 수정해도
//   그 뒤 삭제할 때 주문 수량(10)을 복구해 재고가 과복구됐다.
//   · deducted가 없던 품목은 주문 수량이 곧 실제 변동이었던 것으로 본다(기존 동작과 동일)
//   · 이번 수정으로 재고가 더/덜 움직였으면(adjMap) 그만큼을 품목별로 나눠 담는다
//   · 정상 차감(−qty)과 같아지면 기록하지 않는다(_minifyItem 규칙과 동일 — 저장 용량 절약)
function _applyOeditDeducted(rows, oldItems, adjMap) {
    const r6 = v => Math.round(v * 1e6) / 1e6;
    const keyOf = it => normItemName((it && it.name) || '');
    const oldByKey = {};
    (oldItems || []).forEach(it => { const k = keyOf(it); (oldByKey[k] = oldByKey[k] || []).push(it); });
    const newByKey = {};
    rows.forEach(r => { const k = keyOf(r); (newByKey[k] = newByKey[k] || []).push(r); });
    Object.keys(newByKey).forEach(k => {
        const olds = oldByKey[k] || [];
        const news = newByKey[k];
        const adj  = Number((adjMap || {})[k]) || 0;   // 이번 수정으로 실제 움직인 재고량 (음수 = 더 차감)
        // 옛 품목과 같은 순서로 짝지어 '되돌릴 수량'을 물려준다 (짝이 없는 새 품목은 주문 수량)
        const base = news.map((r, i) => (i < olds.length) ? _itemStockQty(olds[i]) : (Number(r.qty) || 0));
        // 되돌릴 수량 합계는 '옛 합계 − 이번 변동'이어야 한다 — 차이는 수량이 바뀐 품목에 우선 담는다
        const oldSum = olds.reduce((s, it) => s + _itemStockQty(it), 0);
        const newSum = base.reduce((s, v) => s + v, 0);
        let rest = r6(oldSum - adj - newSum);
        if (rest !== 0) {
            // 수량이 실제로 바뀐 품목에 우선 담는다(바뀜 폭 비중) — 없으면 주문 수량 비중
            const w = news.map((r, i) => {
                const before = (i < olds.length) ? (Number(olds[i].qty) || 0) : 0;
                return Math.abs((Number(r.qty) || 0) - before);
            });
            let wSum = w.reduce((s, v) => s + v, 0);
            const weight = wSum > 0 ? w : news.map(r => Math.abs(Number(r.qty) || 0));
            if (wSum === 0) wSum = weight.reduce((s, v) => s + v, 0);
            news.forEach((r, i) => {
                const share = wSum > 0 ? weight[i] / wSum : 1 / news.length;
                const add   = (i === news.length - 1) ? rest : r6(rest * share);
                base[i] = r6(base[i] + add);
                rest    = r6(rest - add);
            });
        }
        news.forEach((r, i) => {
            const ded = r6(-base[i]);
            if (ded !== -Number(r.qty)) r.deducted = ded;
            else delete r.deducted;
        });
    });
    return rows;
}

let _oeditItems = [];   // 현재 편집 중인 품목 배열
let _oeditIsReturn = false; // 현재 편집 중인 전표가 반품/회수 전표인지 (수량 입력 UI 부호 처리용)

function openOrderEdit(id) {
    // 공유 내역 포함 탐색
    const found = _findOrderAnywhere(id);
    if (!found) return toast('❗ 전표를 찾을 수 없습니다');
    const o = found.order;
    // 공유 내역이면 모달에 표시
    // ★ v190p2: 모달 '헤더' 제목(#orderEditTitle)만 바꾼다 — 예전엔 #orderEditTitle이 없어
    //   같은 창의 '품목 목록' 제목(.card-title)을 덮어써 안내 문구가 영구히 사라졌음
    const editTitle = document.getElementById('orderEditTitle');
    if (editTitle) editTitle.textContent = found.isShared ? `📦 공유 납품 수정 (${found.sharedWsId})` : (o.isReturn ? '↩ 반품/회수 수정' : '✏️ 납품 내역 수정');
    document.getElementById('oeditOrderId').value    = id;
    document.getElementById('oeditClientName').value = o.clientName || '';
    document.getElementById('oeditDate').value       = o.date || '';
    document.getElementById('oeditNote').value       = o.note || '';
    _oeditItems = (o.items || []).map(it => ({ ...it }));  // 깊은 복사
    _oeditIsReturn = !!o.isReturn; // 반품/회수 전표면 수량 입력 UI를 양수로 보여주고 저장 시 부호 반전
    // ③ 타인거래 토글 초기화 — 반품/회수 전표는 타인거래와 동시에 적용될 수 없으므로 토글 자체를 숨기고 OFF로 고정
    const voidWrap = document.getElementById('oeditVoidToggleWrap');
    if (voidWrap) voidWrap.style.display = o.isReturn ? 'none' : 'flex';
    _applyOeditVoidUI(o.isReturn ? false : !!o.isVoid);
    // ★ v190: 반품/회수 전표면 재고 입고 여부·사유를 고칠 수 있다
    const retWrap = document.getElementById('oeditReturnWrap');
    if (retWrap) {
        retWrap.style.display = o.isReturn ? 'block' : 'none';
        if (o.isReturn) {
            const chk = document.getElementById('oeditReturnStock'); if (chk) chk.checked = !o.noStock;
            const rs  = document.getElementById('oeditReturnReason');
            if (rs) {
                const cur = o.returnReason || '';
                const opts = RETURN_REASONS.includes(cur) || !cur ? RETURN_REASONS : [...RETURN_REASONS, cur];
                rs.innerHTML = '<option value="">회수 사유 (선택)</option>' + opts.map(r => `<option value="${escapeAttr(r)}"${r === cur ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('');
            }
            const info = document.getElementById('oeditReturnOfInfo');
            if (info) { const t = _returnInfoParts(o).filter(x => x.startsWith('원 납품')); info.textContent = t.length ? '↩ ' + t[0] : ''; info.style.display = t.length ? 'block' : 'none'; }
        }
    }
    renderOeditItems();
    openModal('orderEditModal');
}

// ③ 타인거래 토글 UI 적용
function _applyOeditVoidUI(isVoid) {
    const sw   = document.getElementById('oeditVoidSwitch');
    const knob = document.getElementById('oeditVoidKnob');
    if (!sw || !knob) return;
    // data-void 속성으로 상태 관리 (DOM 스타일 비교 취약점 제거)
    sw.dataset.void = isVoid ? '1' : '0';
    if (isVoid) {
        sw.style.background   = 'rgba(245,166,35,0.25)';
        sw.style.borderColor  = 'rgba(245,166,35,0.6)';
        knob.style.background = 'var(--orange)';
        knob.style.transform  = 'translateX(20px)';
    } else {
        sw.style.background   = 'var(--surf3)';
        sw.style.borderColor  = 'var(--border)';
        knob.style.background = 'var(--dim-fill)'; // ★ v183: 글자색(text3)이 아닌 채움색 — index.html 초기값과 동일
        knob.style.transform  = 'translateX(0)';
    }
}

// ③ 토글 클릭 시 상태 전환
function toggleOeditVoid() {
    const sw   = document.getElementById('oeditVoidSwitch');
    if (!sw) return;
    // 현재 ON 여부: knob이 오른쪽으로 이동해 있으면 ON
    const knob = document.getElementById('oeditVoidKnob');
    const isCurrentlyVoid = sw.dataset.void === '1';
    _applyOeditVoidUI(!isCurrentlyVoid);
}

function renderOeditItems() {
    const list = document.getElementById('oeditItemList');
    if (!_oeditItems.length) {
        // items가 없는 경우: _noItems 전표(오프라인 저장 시 압축됨)인지 일반 빈 전표인지 구분 불가
        // → 안내 메시지 표시
        list.innerHTML = '<div style="text-align:center;color:var(--text3);font-size:13px;padding:12px 0;margin-bottom:8px;">품목이 없습니다. 온라인 연결 후 앱을 재실행하면 품목이 복원됩니다.<br>직접 추가하셔도 됩니다.</div>';
    } else {
        list.innerHTML = _oeditItems.map((it, i) => {
            const isLast = i === _oeditItems.length - 1;
            const nextNameSel = isLast ? null : `.oedit-item-row:nth-child(${i+2}) .oedit-item-input`;
            const onPriceEnter = isLast
                ? `if(event.key==='Enter'){event.preventDefault();const nn=document.getElementById('oeditNewName');if(nn&&nn.value.trim()){nn.focus();}else{saveOrderEdit();}}`
                : `if(event.key==='Enter'){event.preventDefault();document.querySelectorAll('.oedit-item-row')[${i+1}].querySelectorAll('.oedit-item-input')[0].focus();}`;
            return `
            <div class="oedit-item-row">
                <div class="oedit-item-name">
                    <input class="oedit-item-input" type="text" value="${escapeHtml(it.name||'')}"
                        enterkeyhint="next"
                        oninput="_oeditItems[${i}].name=this.value;_oeditRecalc()"
                        onkeydown="if(event.key==='Enter'){event.preventDefault();this.closest('.oedit-item-row').querySelectorAll('.oedit-item-input')[1].focus();}"
                        style="width:100%;font-weight:700;">
                </div>
                <div class="oedit-qty-wrap">
                    <input class="oedit-item-input" type="number" value="${Math.abs(it.qty||0)}" min="1"
                        enterkeyhint="next"
                        oninput="_oeditItems[${i}].qty=(parseInt(this.value)||0)*(_oeditIsReturn?-1:1);_oeditItems[${i}].total=_oeditItems[${i}].qty*_oeditItems[${i}].price;_oeditRecalc()"
                        onkeydown="if(event.key==='Enter'){event.preventDefault();this.closest('.oedit-item-row').querySelectorAll('.oedit-item-input')[2].focus();}">
                </div>
                <div class="oedit-price-wrap">
                    <input class="oedit-item-input" type="text" inputmode="numeric" value="${(it.price||0)>0?Number(it.price).toLocaleString('ko-KR'):0}" min="0"
                        data-oedit-price="${i}"
                        enterkeyhint="${isLast ? 'next' : 'next'}"
                        oninput="(function(el,idx){const v=parseInt(el.value.replace(/[^0-9]/g,''))||0;_oeditItems[idx].price=v;_oeditItems[idx].total=_oeditItems[idx].qty*v;_oeditRecalc();const f=v>0?v.toLocaleString('ko-KR'):el.value;if(el.value!==f){const s=el.selectionStart;el.value=f;try{el.setSelectionRange(f.length,f.length);}catch(e){}};})(this,${i})"
                        onkeydown="${onPriceEnter}">
                </div>
                <button class="oedit-del-btn" onclick="_oeditItems.splice(${i},1);renderOeditItems()">✕</button>
            </div>`;
        }).join('');
    }
    _oeditRecalc();
}

function _oeditRecalc() {
    const total = _oeditItems.reduce((s, it) => s + (Number(it.qty)||0) * (Number(it.price)||0), 0);
    const el = document.getElementById('oeditTotal');
    if (el) { el.textContent = fmt(total) + '원'; el.style.color = total < 0 ? 'var(--red)' : ''; }
}

// ★ v163: 납품 내역 수정 모달 — 입력란 탭/포커스 시 기존 값 전체 선택
// (품목명/수량/단가 등 새 값을 바로 덮어쓸 수 있도록) — readonly인 거래처 칸은 제외.
// 품목 행은 수정할 때마다 renderOeditItems()로 다시 그려지므로, 각 input에 직접 거는 대신
// 모달 전체에 위임 리스너 하나만 걸어 새로 생기는 input에도 자동 적용되게 한다.
(function _initOeditSelectAllOnFocus() {
    const modal = document.getElementById('orderEditModal');
    if (!modal) return;
    function selectable(el) {
        if (!el || el.readOnly || el.disabled) return false;
        if (el.tagName === 'TEXTAREA') return true;
        if (el.tagName === 'INPUT') {
            const t = (el.type || 'text').toLowerCase();
            return t === 'text' || t === 'number' || t === 'tel' || t === 'search';
        }
        return false;
    }
    let justFocused = null;
    modal.addEventListener('focusin', function (e) {
        const el = e.target;
        if (!selectable(el)) return;
        justFocused = el;
        try { el.select(); } catch (err) {}
    });
    // 모바일(특히 iOS)에서 탭 직후 mouseup이 선택을 다시 커서 위치로 풀어버리는 것을 방지
    modal.addEventListener('mouseup', function (e) {
        if (e.target === justFocused) {
            e.preventDefault();
            justFocused = null;
        }
    });
})();

function oeditAddItem() {
    const name  = (document.getElementById('oeditNewName').value  || '').trim();
    const qty   = parseInt(document.getElementById('oeditNewQty').value)   || 0;
    const price = _moneyVal('oeditNewPrice');
    if (!name)  return toast('❗ 품목명을 입력하세요');
    if (qty <= 0) return toast('❗ 수량을 1 이상 입력하세요');
    const signedQty = _oeditIsReturn ? -qty : qty;
    _oeditItems.push({ name, qty: signedQty, price, total: signedQty * price });
    document.getElementById('oeditNewName').value  = '';
    document.getElementById('oeditNewQty').value   = '';
    document.getElementById('oeditNewPrice').value = '';
    renderOeditItems();
    document.getElementById('oeditNewName').focus();
}

async function saveOrderEdit() {
    const id   = document.getElementById('oeditOrderId').value;
    const date = document.getElementById('oeditDate').value;
    const note = document.getElementById('oeditNote').value.trim();
    if (!date) return toast('❗ 납품 일자를 선택하세요');
    if (!_oeditItems.length) return toast('❗ 품목을 1개 이상 추가하세요');
    // 품목명 공백 체크
    if (_oeditItems.some(it => !(it.name||'').trim())) return toast('❗ 품목명을 모두 입력하세요');

    // 공유 내역 포함 탐색
    const foundEdit = _findOrderAnywhere(id);
    if (!foundEdit) return toast('❗ 전표를 찾을 수 없습니다');
    const o = foundEdit.order;
    // ★ v191: 수정 전 금액·실제 수령액 — 완납 전표를 금액 늘려 고칠 때 차액을 미수로 남기는 판단에 쓴다
    const _beforeTotal = Number(o.total || 0);
    const _beforePaid  = (o.paidAmount != null) ? Number(o.paidAmount) : (_beforeTotal - (Number(o.discount) || 0));
    const _beforeDate  = o.date;   // ★ v201: 납품일자 변경 감지 — 재고 이력의 기준 날짜를 옮기기 위해

    // ── 공유 내역이면 A의 Firebase에 저장하되, 내가 대납한 거래이므로 내 재고도 수량 차이만큼 보정 ──
    if (foundEdit.isShared) {
        const items = _oeditItems.map(it => ({
            name:  (it.name||'').trim(),
            qty:   Number(it.qty)   || 0,
            price: Number(it.price) || 0,
            total: (Number(it.qty)||0) * (Number(it.price)||0)
        }));
        const total = items.reduce((s, it) => s + it.total, 0);
        const oeditSw = document.getElementById('oeditVoidSwitch');
        const newIsVoidShared = oeditSw ? oeditSw.dataset.void === '1' : !!o.isVoid;
        const wasVoidShared = !!o.isVoid;
        // ★ v190: 반품/회수의 '재고 입고' 여부·사유 변경 반영
        const wasNoStockS = !!(o.isReturn && o.noStock);
        let newNoStockS = wasNoStockS;
        if (o.isReturn) {
            const _c = document.getElementById('oeditReturnStock'), _r = document.getElementById('oeditReturnReason');
            if (_c) newNoStockS = !_c.checked;
        }
        const oldItemsShared = [...(o.items||[])]; // Firebase 저장 전에 수정 전 품목 스냅샷 확보
        items.forEach(it => { if (it.price > 0) prices[it.name] = it.price; });

        // ── 자동 재고 보정 계획 (수정 전후 수량 차이 반영) ──
        // ★ v166: '재고에 반영돼 있는 수량'을 기준으로 계산한다 — 내거래면 그 전표 수량만큼 차감돼 있고, 타인거래면 0.
        //   수정 전 상태(oldMap)와 수정 후 상태(newMap)의 차이만큼만 보정하므로 내거래↔타인거래를 몇 번 왕복해도 재고가 어긋나지 않는다.
        // ★ v191p2: 실제 재고 반영은 저장 성공 후에 하지만, patch의 deducted에 넣어야 하므로 '계산'은 먼저 해 둔다.
        const sharedStockAdj = {};
        const sharedAdjPlan  = [];
        const doStockShared  = stockAutoDeduct && !(wasVoidShared && newIsVoidShared) && !(wasNoStockS && newNoStockS);
        const reasonLabelShared = wasVoidShared ? '타인거래→내거래 전환반영' : (newIsVoidShared ? '내거래→타인거래 전환복구' : (wasNoStockS !== newNoStockS ? '회수 재고반영 변경' : '공유대납수정보정'));
        if (doStockShared) {
            const oldMap = {};
            // ★ v195 fix: 실제로 재고에 반영돼 있던 양 (부분 차감 deducted 포함)
            const oldReflected = {};
            if (!wasVoidShared && !wasNoStockS) {
                oldItemsShared.forEach(it => {
                    const key = normItemName(it.name);
                    oldMap[key] = (oldMap[key]||0) + (Number(it.qty)||0);
                    oldReflected[key] = (oldReflected[key]||0) + _itemStockQty(it);
                });
            }
            const newMap = {};
            if (!newIsVoidShared && !newNoStockS) {
                items.forEach(it => {
                    const key = normItemName(it.name);
                    newMap[key] = (newMap[key]||0) + (Number(it.qty)||0);
                });
            }
            const allKeys = new Set([...Object.keys(oldMap), ...Object.keys(newMap)]);
            allKeys.forEach(key => {
                // ★ v195 fix: 내거래→타인거래 전환은 '실제 차감됐던 양'만 복구한다
                const diff = (newIsVoidShared && !wasVoidShared)
                    ? -(oldReflected[key]||0)
                    : (newMap[key]||0) - (oldMap[key]||0);
                if (diff === 0) return;
                const itemName = (items.find(it=>normItemName(it.name)===key)||oldItemsShared.find(it=>normItemName(it.name)===key)||{}).name||key;
                const si = findStockByName(itemName);
                if (!si) return;
                const actual = Math.max(0, si.qty - diff) - si.qty;   // 재고가 모자라면 실제 변동은 더 작다
                if (actual !== 0) sharedStockAdj[key] = (sharedStockAdj[key] || 0) + actual;
                sharedAdjPlan.push({ itemName, diff });
            });
        }

        // ★ v191p2: deducted(실제 재고 변동량)를 보존·갱신해 함께 저장한다
        // ★ v195 fix: 수정 전이 타인거래·재고 미반영 회수였으면 '되돌릴 수량'의 기준이 0이어야 한다
        //   (예전엔 그 전표 품목의 주문 수량을 기준으로 삼아, 타인거래→내거래 전환 시 deducted 가 과대 기록됐다)
        const patch = { date, items: _applyOeditDeducted(items, (wasVoidShared || wasNoStockS) ? [] : oldItemsShared, sharedStockAdj), total, note };
        patch.isVoid = newIsVoidShared;
        if (o.isReturn) {
            patch.noStock = newNoStockS ? true : null;
            const _r2 = document.getElementById('oeditReturnReason');
            if (_r2) patch.returnReason = _r2.value || null;
        }
        // ★ v201: 공유(대납) 전표도 일반 전표와 같은 규칙으로 금액 수정 시 완납·미수·할인·수금액을 보정한다.
        //   예전엔 이 분기에 보정이 빠져 있어, 완납 100,000원 전표를 200,000원으로 고쳐도 차액 100,000원이 미수로 남지 않고
        //   다 받은 것으로 남았다.
        let _paidShortS = 0, _discountAdjustedS = 0, _autoCompletedS = false;
        if (!o.isPaid) {
            if ((o.paidAmount || 0) >= total && total > 0) {
                patch.isPaid = true; patch.paidAmount = total; patch.discount = null;
                _autoCompletedS = true;
            } else if ((o.paidAmount || 0) > total) {
                patch.paidAmount = 0; patch.discount = null;
            }
        } else {
            if (total > _beforeTotal) {
                if (total > _beforePaid) {
                    patch.paidAmount = _beforePaid; patch.isPaid = false; patch.discount = null;
                    _paidShortS = total - _beforePaid;
                } else if (o.discount > 0) {
                    if ((o.paidAmount || 0) >= total) { patch.paidAmount = total; patch.discount = null; }
                } else {
                    patch.paidAmount = total;
                }
            } else if (total < _beforeTotal) {
                if ((Number(o.discount) || 0) > 0) {
                    if (_beforePaid >= total) {
                        patch.isPaid = true; patch.paidAmount = total; patch.discount = null;
                    } else {
                        patch.isPaid = true; patch.paidAmount = _beforePaid; patch.discount = total - _beforePaid;
                        _discountAdjustedS = total - _beforePaid;
                    }
                } else {
                    patch.paidAmount = total;
                }
            }
        }
        // ★ v201: 혼합결제 상세 합계가 보정된 수금액을 넘지 않게 비례 배분으로 맞춘다
        if (o.paidMethod === 'mixed' && o.paidMethodDetail) {
            const _paidAfterS = (patch.paidAmount != null) ? patch.paidAmount : (o.paidAmount || 0);
            const _cappedDetS = _capMixedDetailToPaid(o.paidMethodDetail, _paidAfterS);
            if (_cappedDetS) patch.paidMethodDetail = _cappedDetS;
        }
        const ok = await _patchSharedOrder(foundEdit.sharedWsId, id, patch);
        if (ok) {
            // ── 자동 재고 보정 — 저장 성공 후에만 적용 ──
            if (sharedAdjPlan.length) {
                sharedAdjPlan.forEach(plan => {
                    const si = findStockByName(plan.itemName);
                    if (!si) return;
                    const before = si.qty;
                    si.qty = Math.max(0, before - plan.diff);
                    const actual = si.qty - before;
                    (si.log = si.log||[]).unshift({
                        type: 'edit_adj', qty: actual, before, after: si.qty,
                        reason: reasonLabelShared + '(' + (o.clientName||'') + ')',
                        date: todayKST(), originalDate: date, at: new Date().toISOString(), orderId: o.id // ★ v174: 전표 날짜 기록 / ★ v203: 전표 id 기록
                    });
                    si.log = _trimLogByDate(si.log);
                });
                saveData(true); // ★ 재고 변경분을 내 로컬/Firebase에 저장
                _refreshStockIfActive();
            }
            closeModal('orderEditModal');
            // ★ v130 fix: 렌더/갱신 체인 중 하나가 던지면 뒤쪽(특히 명세표 갱신·완료 토스트)이
            // 통째로 실행 안 되던 문제 — 명세표 갱신을 맨 앞으로, 전부 독립 실행으로 분리.
            _safeRefresh(
                () => { if (document.getElementById('statementModal')?.classList.contains('open')) showClientStatement(o.clientName, (patch.date || o.date).slice(0, 7)); },
                renderOrders, renderDashboard, updateInfoCounts, updateNavBadges,
                _refreshUnpaidIfActive, _refreshSettlementIfActive,
                () => toast(_paidShortS > 0
                    ? `✏️ 공유 납품 내역이 수정되었습니다 — 늘어난 ${fmt(_paidShortS)}원은 미수로 남습니다`
                    : _discountAdjustedS > 0
                        ? `💚 공유 납품 내역이 수정되었습니다 — 할인 ${fmt(_discountAdjustedS)}원으로 맞췄습니다`
                        : _autoCompletedS
                            ? '💚 공유 납품 내역이 수정되었습니다 — 완납 처리되었습니다'
                            : '✅ 공유 납품 내역이 수정되었습니다', 'var(--green)')
            );
        }
        return;
    }

    // ③ 타인거래 토글 — 재고 보정 분기에 필요하므로 미리 계산
    const oeditSw   = document.getElementById('oeditVoidSwitch');
    const newIsVoid = oeditSw ? oeditSw.dataset.void === '1' : !!o.isVoid;
    const wasVoid   = !!o.isVoid;
    // ★ v190: 반품/회수의 '재고 입고' 여부 — 재고에 입고하지 않은 회수는 '재고에 반영된 수량 0'으로 본다
    const wasNoStock = !!(o.isReturn && o.noStock);
    let newNoStock = wasNoStock;
    const _retChk = document.getElementById('oeditReturnStock');
    if (o.isReturn && _retChk) newNoStock = !_retChk.checked;

    // ── 자동 재고 보정 (수정 전후 수량 차이 반영) ──
    // ★ v166: '재고에 반영돼 있는 수량'을 기준으로 계산한다.
    //   · 내거래 전표 = 그 전표의 수량만큼 재고에서 차감돼 있음 / 타인거래 전표 = 차감된 수량 0
    //   · 수정 전 상태(oldMap)와 수정 후 상태(newMap)의 차이만큼만 보정
    //   → 내거래→타인거래: 차감분을 되돌려 복구, 타인거래→내거래: 새 수량 전체 차감, 몇 번 왕복해도 재고가 어긋나지 않음.
    //   (예전엔 내거래→타인거래 때 복구를 안 해서, 왕복하면 두 번 차감됐음)
    const _oeditStockAdj = {};   // ★ v191p2: 이번 수정으로 실제 움직인 재고량 { 정규화이름: 변동 }
    if (stockAutoDeduct && !o.delegatedBy && !(wasVoid && newIsVoid) && !(wasNoStock && newNoStock)) {
        // 수정 전 품목 맵 { 정규화된이름: qty } — 타인거래였다면 반영된 적 없으므로 비워둠
        const oldMap = {};
        // ★ v195 fix: 실제로 재고에 반영돼 있던 양 (부분 차감 deducted 포함)
        const oldReflected = {};
        if (!wasVoid && !wasNoStock) {
            (o.items||[]).forEach(it => {
                const key = normItemName(it.name);
                oldMap[key] = (oldMap[key]||0) + (Number(it.qty)||0);
                oldReflected[key] = (oldReflected[key]||0) + _itemStockQty(it);
            });
        }
        // 수정 후 품목 맵 — 타인거래로 끝나면 재고에 반영되는 수량은 0
        const newMap = {};
        if (!newIsVoid && !newNoStock) {
            _oeditItems.forEach(it => {
                const key = normItemName(it.name);
                newMap[key] = (newMap[key]||0) + (Number(it.qty)||0);
            });
        }
        // 모든 품목명 합집합
        const allKeys = new Set([...Object.keys(oldMap), ...Object.keys(newMap)]);
        const reasonLabel = wasVoid ? '타인거래→내거래 전환반영' : (newIsVoid ? '내거래→타인거래 전환복구' : (wasNoStock !== newNoStock ? '회수 재고반영 변경' : '납품수정보정'));
        allKeys.forEach(key => {
            const oldQty = oldMap[key]||0;
            const newQty = newMap[key]||0;
            // ★ v195 fix: 내거래→타인거래 전환은 주문 수량이 아니라 '실제 차감됐던 양'만 복구한다
            const diff   = (newIsVoid && !wasVoid)
                ? -(oldReflected[key]||0)
                : newQty - oldQty; // 양수면 더 납품, 음수면 덜 납품
            if (diff === 0) return;
            // 품목명은 newMap에 있으면 새 이름으로, 없으면 oldMap 이름으로 탐색
            const itemName = (_oeditItems.find(it=>normItemName(it.name)===key)||o.items.find(it=>normItemName(it.name)===key)||{}).name||key;
            const si = findStockByName(itemName);
            if (!si) return;
            const before = si.qty;
            // diff > 0 → 추가 납품 → 재고 감소 / diff < 0 → 수량 감소 → 재고 증가
            si.qty = Math.max(0, before - diff);
            const actual = si.qty - before;
            if (actual !== 0) _oeditStockAdj[key] = (_oeditStockAdj[key] || 0) + actual;
            // 수정보정은 증가/감소 모두 'edit_adj' 사용
            // 'in' 사용 시 입고 통계 오염 및 refreshStockCarryover todayIn 이중 합산 문제 발생
            const logType = 'edit_adj';
            (si.log = si.log||[]).unshift({
                type: logType, qty: actual, before, after: si.qty,
                reason: reasonLabel + '(' + (o.clientName||'') + ')',
                date: todayKST(), originalDate: date, at: new Date().toISOString(), orderId: o.id // ★ v174: 전표 날짜 기록 / ★ v203: 전표 id 기록
            });
            si.log = _trimLogByDate(si.log);
        });
        // 재고 갱신은 아래 공통 처리에서
    }

    // ★ v191p2: deducted(실제 재고 변동량)를 보존하고 이번 수정의 재고 보정분을 반영한다
    // ★ v195 fix: 수정 전이 타인거래·재고 미반영 회수였으면 '되돌릴 수량'의 기준이 0이어야 한다
    //   (예전엔 그 전표 품목의 주문 수량을 기준으로 삼아, 타인거래→내거래 전환 시 deducted 가 과대 기록됐다)
    const items = _applyOeditDeducted(_oeditItems.map(it => ({
        name:  (it.name||'').trim(),
        qty:   Number(it.qty)   || 0,
        price: Number(it.price) || 0,
        total: (Number(it.qty)||0) * (Number(it.price)||0)
    })), (wasVoid || wasNoStock) ? [] : o.items, _oeditStockAdj);
    const total = items.reduce((s, it) => s + it.total, 0);

    // ★ v201: 납품일자를 바꾸면 이 전표로 생긴 재고 이력의 기준 날짜(originalDate)도 새 날짜로 옮긴다.
    //   안 옮기면 🔄 재고 재계산이 '어제 차감된 납품'을 오늘 것도 다시 차감(이중 차감)한다.
    // ★ v203: 전표 객체와 orderId를 함께 넘겨 같은 날 복수 전표 중 이 전표의 이력만 정확히 옮긴다.
    if (_beforeDate !== date && typeof _moveOrderStockLogDate === 'function') {
        _moveOrderStockLogDate(o, _beforeDate, date, o.id);
    }
    o.date  = date;
    o.items = items;
    o.total = total;
    o.note  = note;
    o.updatedAt = new Date().toISOString();
    _markDirtyOrder(o.id); // delta sync 마킹
    // ③ 타인거래 토글 반영 (oeditSw/newIsVoid/wasVoid는 재고 보정 단계에서 이미 계산됨)
    o.isVoid = newIsVoid;
    if (o.isReturn) {   // ★ v190: 회수 재고반영 여부·사유 저장
        if (newNoStock) o.noStock = true; else delete o.noStock;
        const _rr = document.getElementById('oeditReturnReason')?.value || '';
        if (_rr) o.returnReason = _rr; else delete o.returnReason;
    }
    // 재고 반영은 위 자동 재고 보정 단계에서 newIsVoid/wasVoid 기준으로 이미 처리됨
    // ── paidAmount 캡핑: 새 합계보다 초과 지불된 경우 조정 ──
    let _autoCompleted = false;
    let _paidShort = 0;   // ★ v191: 완납 전표를 금액 늘려 수정해 생긴 차액 (미수로 남김)
    let _discountAdjusted = 0;   // ★ v191p4: 총액 감소로 할인액을 다시 맞춘 금액
    if (!o.isPaid) {
        if ((o.paidAmount||0) >= total && total > 0) {
            o.isPaid     = true;
            o.paidAmount = total;
            // 수정으로 완납 처리 시 discount는 의미 없으므로 초기화
            delete o.discount;
            _autoCompleted = true;
        } else if ((o.paidAmount||0) > total) {
            o.paidAmount = 0;
            delete o.discount;
        }
    } else {
        // ★ v191: 이미 완납인 전표를 금액 늘려 수정하면 늘어난 차액은 미수로 남긴다.
        //   예전엔 새 합계 전체를 수령액으로 덮어써(10,000원 완납 → 20,000원 수정 시 20,000원 다 받은 것으로 기록)
        //   받지 않은 돈이 사라졌다.
        // ★ v191p3: '총액이 실제로 늘어났을 때(total > _beforeTotal)'에만 증액 처리를 한다.
        //   할인 완납 전표(총액 10,000 · 실수령 9,000 · 할인 1,000)는 실수령액(_beforePaid)이 총액보다 작아
        //   메모·날짜만 고쳐도 total > _beforePaid로 오판돼 미수로 풀리고 할인이 지워졌다.
        //   총액이 그대로거나 줄면 기존 완납·할인 상태를 그대로 보존한다.
        if (total > _beforeTotal) {
            if (total > _beforePaid) {
                o.paidAmount = _beforePaid;
                o.isPaid     = false;
                delete o.discount;          // 미수로 돌아갔으므로 할인 표시는 의미가 없다
                _paidShort   = total - _beforePaid;
            } else if (o.discount > 0) {
                // 할인 완납 전표인데 새 합계가 실수령액 이하이면 할인은 의미가 없어짐
                if ((o.paidAmount||0) >= total) {
                    o.paidAmount = total;
                    delete o.discount;
                }
            } else {
                o.paidAmount = total;
            }
        } else if (total < _beforeTotal) {
            // 총액이 줄어든 경우 — 완납 유지
            // ★ v191p4: 할인 완납 전표(예: 총액 10,000 · 실수령 9,000 · 할인 1,000)의 총액을 조금 줄이면
            //   할인액도 함께 맞춰야 총액 = 실수령액 + 할인액이 정확해진다.
            //   예) 10,000 → 9,500으로 고치면 실수령 9,000 + 할인 500 = 9,500 (예전엔 할인 1,000이 남아 장부가 10,000으로 어긋났다)
            if ((Number(o.discount) || 0) > 0) {
                if (_beforePaid >= total) {
                    // 실수령액이 새 총액 이상 → 할인 없이 완납
                    o.isPaid     = true;
                    o.paidAmount = total;
                    delete o.discount;
                } else {
                    // 실수령액 < 새 총액 → 차액만큼이 할인액 (완납 유지)
                    o.isPaid     = true;
                    o.paidAmount = _beforePaid;
                    o.discount   = total - _beforePaid;
                    _discountAdjusted = o.discount;
                }
            } else {
                o.paidAmount = total;
            }
        }
        // total === _beforeTotal: 금액 변화가 없으므로 isPaid / paidAmount / discount를 그대로 보존
    }
    // ★ v201: 혼합결제 전표의 수금액이 새 총액에 맞춰 줄면(캡핑) paidMethodDetail 합계도 수금액에 맞춘다.
    //   예) 이체 7만+현금 3만=10만, 총액 15만 → 9만으로 수정 시 수금액 9만에 맞춰 6.3만+2.7만으로 비례 보정
    if (o.paidMethod === 'mixed' && o.paidMethodDetail) {
        const _cappedDet = _capMixedDetailToPaid(o.paidMethodDetail, o.paidAmount || 0);
        if (_cappedDet) o.paidMethodDetail = _cappedDet;
    }
    // 단가 캐시 갱신
    items.forEach(it => { if (it.price > 0) prices[it.name] = it.price; });

    saveData();
    closeModal('orderEditModal');
    // ★ v130 fix: 같은 이유 — 명세표 갱신을 맨 앞으로, 전부 독립 실행으로 분리
    _safeRefresh(
        () => { if (document.getElementById('statementModal')?.classList.contains('open')) showClientStatement(o.clientName, o.date.slice(0, 7)); },
        renderOrders, renderDashboard, updateInfoCounts, updateNavBadges,
        () => updateItemDatalist(o.clientId || ''),
        _refreshUnpaidIfActive, _refreshStockIfActive, _refreshSettlementIfActive,
        () => {
            const voidMsg = newIsVoid !== wasVoid
                ? (newIsVoid ? ' · 👤 타인거래로 변경' : ' · ↩ 내거래로 변경')
                : '';
            toast(_paidShort > 0
                ? `✏️ 수정 완료 — 늘어난 ${fmt(_paidShort)}원은 미수로 남습니다` + voidMsg
                : _discountAdjusted > 0
                    ? `💚 수정 완료 — 할인 ${fmt(_discountAdjusted)}원으로 맞췄습니다 (총액 = 실수령 + 할인)` + voidMsg
                    : _autoCompleted
                        ? '💚 수정 완료 — 단가 감소로 완납 처리되었습니다' + voidMsg
                        : '✅ 납품 내역이 수정되었습니다' + voidMsg, 'var(--green)');
        }
    );
}

// 반품/회수 전표의 부가 정보 문구 목록 — 사유, 재고 미반영, 원 납품(전표가 남아 있으면 품목·금액까지)
function _returnInfoParts(o) {
    if (!o || !o.isReturn) return [];
    const parts = [];
    if (o.returnReason) parts.push('사유: ' + o.returnReason);
    if (o.noStock) parts.push('재고 미반영(폐기·판매불가)');
    if (o.returnOf || o.returnOfDate) {
        const f   = o.returnOf ? _findOrderAnywhere(o.returnOf) : null;
        const src = f ? f.order : null;
        const d   = src ? src.date : (o.returnOfDate || '');
        let extra = '';
        if (src) {
            const its = src.items || [];
            extra = ' (' + (its[0] ? its[0].name : '') + (its.length > 1 ? ' 외 ' + (its.length - 1) : '') + ' · ' + fmt(src.total) + '원)';
        }
        parts.push('원 납품 ' + d + extra);
    }
    return parts;
}

function showOrderDetail(id) {
    const foundDetail = _findOrderAnywhere(id);
    if (!foundDetail) return;
    const o = foundDetail.order;
    const sharedBadgeDetail = foundDetail.isShared
        ? `<span style="font-size:10px;background:#e0e7ff;color:#4f46e5;border-radius:4px;padding:2px 6px;margin-left:6px;font-weight:700;">📦 ${escapeHtml(o._sharedWsId)}</span>` : '';
    const returnBadgeDetail = o.isReturn
        ? `<span class="return-badge" style="margin-left:6px;">↩ 반품/회수</span>` : '';
    // ★ v197: 수금 메모(결제일 등)·수금 정보 표시 및 수금 수정 연결
    const paidNoteTxtDetail = (o.paidNote == null ? '' : String(o.paidNote)).trim();
    const payMetaDetail = [];
    if ((o.paidAmount || 0) > 0) payMetaDetail.push(fmt(o.paidAmount) + '원');
    if (o.paidAt) payMetaDetail.push((typeof kstDateOfIso === 'function' ? kstDateOfIso(o.paidAt) : '') || String(o.paidAt).slice(0,10));
    if (o.paidMethod) payMetaDetail.push(_methodLabel(o.paidMethod));
    const payDetailHtml = (paidNoteTxtDetail || payMetaDetail.length)
        ? `<div class="order-paid-note detail">${payMetaDetail.length ? `<div style="color:var(--text2);"><strong>💳 수금:</strong> ${escapeHtml(payMetaDetail.join(' · '))}</div>` : ''}${paidNoteTxtDetail ? `<div><strong>💳 수금 메모:</strong> ${escapeHtml(paidNoteTxtDetail)}</div>` : ''}</div>` : '';
    // 수금 기록이 있는 전표(완납·부분·할인완납)는 상세에서 바로 수금 수정으로 이동 (공유 전표도 openPayEdit가 처리)
    // ★ v200: 반품/회수 전표라도 수금 메모(paidNote)가 적혀 있으면 '✏️ 수금 메모 수정' 버튼으로 수정·삭제할 길을 만든다.
    //   (openPayEdit는 반품 전표를 금액·방법 비활성·메모만 편집 모드로 보호한다. 수금 메모가 없는 반품은 버튼을 숨김)
    const payEditBtnDetail = o.isReturn
        ? (paidNoteTxtDetail
            ? `<button class="btn btn-ghost btn-sm" onclick="closeModal('detailModal');openPayEdit('${escapeAttr(o.id)}','${escapeAttr(o.clientName||'')}','${escapeAttr(String(o.date||'').slice(0,7))}')">✏️ 수금 메모 수정</button>` : '')
        : ((o.isPaid || (o.paidAmount || 0) > 0 || paidNoteTxtDetail)
            ? `<button class="btn btn-ghost btn-sm" onclick="closeModal('detailModal');openPayEdit('${escapeAttr(o.id)}','${escapeAttr(o.clientName||'')}','${escapeAttr(String(o.date||'').slice(0,7))}')">✏️ 수금 수정</button>` : '');
    document.getElementById('detailContent').innerHTML = `
        <div style="margin-bottom:14px;">
            <div style="font-size:18px;font-weight:700;margin-bottom:4px;">${escapeHtml(o.clientName||'(없음)')}${sharedBadgeDetail}${returnBadgeDetail}</div>
            <div style="font-size:13px;color:var(--text2);">납품일: ${escapeHtml(o.date)}</div>
            ${_returnInfoParts(o).map(t => `<div style="font-size:12px;color:var(--red);margin-top:3px;">↩ ${escapeHtml(t)}</div>`).join('')}
        </div>
        <div style="overflow-x:auto;">
        <table class="detail-table">
            <thead><tr><th>품목</th><th class="text-center">수량</th><th class="text-right">단가</th><th class="text-right">금액</th></tr></thead>
            <tbody>
                ${o._noItems
                    ? `<tr><td colspan="4" style="text-align:center;color:var(--text2);padding:12px;font-size:12px;">📡 품목 상세는 온라인 연결 후 Firebase에서 조회됩니다</td></tr>`
                    : (o.items||[]).map(it=>`<tr><td>${escapeHtml(it.name)}</td><td class="text-center">${escapeHtml(Math.abs(it.qty))}</td><td class="text-right">${fmt(it.price)}원</td><td class="text-right">${fmt(it.qty*it.price)}원</td></tr>`).join('')
                }
            </tbody>
            <tfoot>
                <tr style="font-weight:700;"><td colspan="3">합계</td><td class="text-right">${fmt(o.total)}원</td></tr>
            </tfoot>
        </table>
        </div>
        ${o.note?`<div class="order-memo-body priority-${memoPriorityLevel(o)}" style="margin-top:12px;" onclick="closeModal('detailModal');openMemoPopup('${escapeAttr(o.id)}')"><strong>메모:</strong> ${escapeHtml(o.note)}</div>`:''}
        ${payDetailHtml}
        <div style="display:flex;gap:8px;margin-top:16px;justify-content:flex-end;flex-wrap:wrap;">
            <button class="btn btn-ghost btn-sm" onclick="closeModal('detailModal');openOrderEdit('${escapeAttr(o.id)}')">✏️ 수정</button>
            <button class="btn btn-ghost btn-sm" onclick="closeModal('detailModal');openMemoPopup('${escapeAttr(o.id)}')">📝 메모</button>
            ${payEditBtnDetail}
            ${o.isReturn ? '' : (o.isPaid ? `<button class="btn btn-ghost btn-sm" onclick="closeModal('detailModal');togglePaid('${escapeAttr(o.id)}')">↩️ 미수 복귀</button>` : `<button class="btn btn-accent btn-sm" onclick="closeModal('detailModal');openQuickPay('${escapeAttr(o.id)}')">💳 수금</button>`)}
        </div>`;
    openModal('detailModal');
}

