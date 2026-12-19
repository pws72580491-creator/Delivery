// ╔══════════════════════════════════════════════════════════════╗
// ║  § 5  UI 코어 — toast · 테마 · 탭 · 모달 · 바텀네비                     ║
// ╚══════════════════════════════════════════════════════════════╝

// ╔══════════════════════════════════════════════════════════════╗
// ║  § 4  부분 렌더링 엔진                                              ║
// ╚══════════════════════════════════════════════════════════════╝
// ════════════════════════════════════════════════════════════════
// 탭별 더티 플래그: true = 데이터 변경됨 → 탭 진입 시 렌더링 실행
// 불필요한 DOM 재계산·페인트 제거
// Firebase 동기화 콜백(_fullRender)은 전체 더티 → 현재 탭만 즉시 렌더
// ────────────────────────────────────────────────────────────────
const _dirty = {
    dashboard:  true,
    clients:    true,
    delivery:   true,
    history:    true,
    stock:      true,
    settlement: true,
    unpaid:     true,
    // backup·settings 는 _dirty 미포함 → 탭 진입 시 항상 렌더
};

// 하나 이상의 탭을 더티 마킹 (인수 없으면 전체 더티)
function _markDirty(...tabs) {
    const keys = tabs.length ? tabs : Object.keys(_dirty);
    keys.forEach(t => { if (t in _dirty) _dirty[t] = true; });
}

// 탭 이름으로 렌더링 실행
function _renderTab(name) {
    if      (name === 'dashboard') {
        renderDashboard();
    } else if (name === 'clients') {
        const cl = document.getElementById('clientList');
        const tb = document.getElementById('clientToggleBtn');
        if (cl) cl.style.display = clientListVisible ? 'block' : 'none';
        if (tb) tb.textContent   = clientListVisible ? '숨기기' : '보이기';
        renderClients();
    } else if (name === 'delivery') {
        updateItemDatalist();
        renderTempGroups();
    } else if (name === 'history') {
        renderOrders();
    } else if (name === 'stock') {
        applyAutoDeductUI();
        checkEggInitBanner();
        renderStock();
    } else if (name === 'settlement') {
        const st = document.getElementById('settlementTable');
        const sb = document.getElementById('settleToggleBtn');
        if (st) st.style.display = 'none';     // ★ v184: 목록은 새 창에서만 보여준다
        if (sb) sb.textContent   = '보이기';
        if (settleUnit === 'monthly')   renderSettlement();
        if (settleUnit === 'daily')     renderSettlementDaily();
        if (settleUnit === 'quarterly') renderSettlementQuarterly();
    } else if (name === 'unpaid') {
        renderUnpaid();
    } else if (name === 'backup') {
        renderBackupTab();
    } else if (name === 'settings') {
        updateInfoCounts();
        setTimeout(updateStorageBar, 100);
    }
}

// 현재 활성 탭이 더티면 즉시 렌더 (_dirty 미포함 탭은 항상 렌더)
function _renderActiveIfDirty() {
    const active = document.querySelector('.pane.active')
                   ?.id?.replace('pane-', '') || 'dashboard';
    const isDirty = !(active in _dirty) || _dirty[active];
    if (!isDirty) return;
    _renderTab(active);
    if (active in _dirty) _dirty[active] = false;
}

// ★ v114: toast 큐 시스템 — 동시에 여러 메시지가 와도 순서대로 표시
const _toastQueue = [];
let _toastBusy = false;

function toast(msg, color, duration) {
    _toastQueue.push({ msg, color, duration });
    if (!_toastBusy) _toastNext();
}

function _toastNext() {
    if (!_toastQueue.length) { _toastBusy = false; return; }
    _toastBusy = true;
    const { msg, color, duration } = _toastQueue.shift();
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.style.borderColor = color || 'var(--border)';
    el.classList.add('show');
    const showMs = duration || 2400;
    clearTimeout(el._t);
    el._t = setTimeout(() => {
        el.classList.remove('show');
        // 사라지는 애니메이션(280ms) 후 다음 항목 표시
        setTimeout(_toastNext, 300);
    }, showMs);
}

// ─── 테마 ───

// 상태바/하단 시스템 내비게이션 바용 theme-color 메타 태그.
// ★ v161: 라이트/다크 배경을 그대로 따라가게(#f2f2fb / #0c0c13) 했더니 라이트 모드에서
// 내비 바가 다크 배경색 그대로 남아 검게 보이는 경우가 있었음(명시적 테마 선택 없이
// OS 자동감지로만 라이트가 적용된 경로 등) — 애초에 배경색과 맞추는 대신 브랜드 퍼플로
// 고정해 라이트/다크 어느 쪽이든 항상 같은 색으로 보이게 한다. isLight 매개변수는 기존
// 호출부(applyTheme/toggleTheme/initSystemTheme)와의 호환을 위해 남겨두되 더는 사용하지 않음.
function _syncThemeColorMeta(isLight) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#6c63ff');
}

function applyTheme() {
    // 레거시 darkMode 키 마이그레이션
    const legacyDark = localStorage.getItem('darkMode');
    if (legacyDark !== null && localStorage.getItem('theme') === null) {
        if (legacyDark === '0') localStorage.setItem('theme', 'light');
        // darkMode='1'은 기본(dark)이므로 별도 설정 불필요
    }
    const theme = localStorage.getItem('theme');
    const isLight = theme === 'light';
    const isDarkOverride = theme === 'dark';
    document.body.classList.toggle('light', isLight);
    // OS가 라이트모드일 때 사용자가 다크를 명시 선택한 경우 CSS 미디어쿼리 충돌 방지
    document.body.classList.toggle('theme-override-dark', isDarkOverride);
    document.getElementById('themeBtn').textContent = isLight ? '🌙' : '☀️';
    if (theme) _syncThemeColorMeta(isLight); // 명시적 선택이 없으면 initSystemTheme()이 OS 기준으로 처리
}

function toggleTheme() {
    const isLight = document.body.classList.toggle('light');
    localStorage.setItem('theme', isLight ? 'light' : 'dark');
    // 다크 선택 시 OS 라이트모드 CSS 미디어쿼리 충돌 방지 클래스 토글
    document.body.classList.toggle('theme-override-dark', !isLight);
    document.getElementById('themeBtn').textContent = isLight ? '🌙' : '☀️';
    _syncThemeColorMeta(isLight);
}

// ─── 탭 ───

function showTab(name) {
    if (name !== 'stock' && typeof stockReorderExit === 'function') stockReorderExit(); // ★ v184: 순서 편집 중 다른 탭으로 가면 조용히 종료
    document.querySelectorAll('.tab, .pane').forEach(el => el.classList.remove('active'));
    const tab  = document.querySelector(`.tab[data-tab="${name}"]`);
    const pane = document.getElementById('pane-' + name);
    if (tab)  { tab.classList.add('active'); tab.scrollIntoView({behavior:'smooth',inline:'center',block:'nearest'}); }
    if (pane) pane.classList.add('active');
    const content = document.getElementById('mainContent');
    if (content) content.scrollTop = 0;

    // ── 탭별 UI 상태 동기화 (렌더링과 별개) ──────────────────────
    if (name === 'delivery') {
        const dInput = document.getElementById('deliveryDate');
        if (!dInput.value || dInput.value < todayKST()) dInput.value = todayKST();
        // ★ v115: 납품 탭 진입 시 거래처 검색창 자동 포커스 → 키보드 즉시 표시
        // delivery 탭이 여전히 활성 상태일 때만 포커스 (submitOrder 후 history 탭 전환 시 오작동 방지)
        setTimeout(() => {
            const cl = document.getElementById('deliveryClient');
            if (cl && document.getElementById('pane-delivery')?.classList.contains('active')) cl.focus();
        }, 150);
    }
    if (name === 'history') {
        initHistPeriod();
        document.querySelectorAll('#pane-history .sort-btn').forEach(b => {
            b.classList.toggle('active',
                b.id === 'histSort' + histSortMode.charAt(0).toUpperCase() + histSortMode.slice(1));
        });
    }
    if (name === 'clients') {
        const cl = document.getElementById('clientList');
        const tb = document.getElementById('clientToggleBtn');
        if (cl) cl.style.display = clientListVisible ? 'block' : 'none';
        if (tb) tb.textContent   = clientListVisible ? '숨기기' : '보이기';
    }
    if (name === 'settlement') {
        const st = document.getElementById('settlementTable');
        const sb = document.getElementById('settleToggleBtn');
        if (st) st.style.display = 'none';     // ★ v184: 목록은 새 창에서만 보여준다
        if (sb) sb.textContent   = '보이기';
    }
    if (name === 'stock') {
        const sdInput = document.getElementById('stockViewDate');
        if (sdInput) {
            sdInput.min = stockLogMinDate(); // 로그 보관 한계(최근 7일) 이전 선택 차단
            if (!sdInput.value) sdInput.value = todayKST();
        }
        refreshStockCarryover(true);  // 재고 이월은 정합성상 항상 실행
        // refreshStockCarryover가 항상 renderStock()을 호출하므로 dirty 해제
        _dirty['stock'] = false;
    }

    // ── 더티 플래그 체크 → 변경 있을 때만 렌더링 ─────────────────
    // _dirty 미포함 탭(backup, settings)은 항상 렌더
    if (!(name in _dirty) || _dirty[name] !== false) {
        _renderTab(name);
        if (name in _dirty) _dirty[name] = false;
    }
}

function initTabs() {
    document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
}

// ─── 모달 열기/닫기 (뒤로가기 버튼 지원 포함) ───
let _modalHistoryPushed = false;

const _MODAL_IDS = [
    'payEditModal','partialPayModal',
    // ★ v190p2: 진단 로그 창은 Firebase 창 위에 겹쳐 열리므로 반드시 그보다 앞(먼저 닫힐 순서)에 둔다
    'diagLogModal','firebaseModal','detailModal','statementModal','settleListModal','dailyReportModal',
    'clientEditModal','orderEditModal',
    'stockEditModal','stockAdjModal','stockLogModal',
    'bulkPayPopup','deliveryConfirmPopup','memoPopup',
    'customConfirmModal','deadQueueModal' // ★ v114
];

function _anyModalOpen() {
    return _MODAL_IDS.some(id => document.getElementById(id)?.classList.contains('open'));
}

// ★ v195: 모달 외 팝업(바텀시트류)까지 포함한 '열린 레이어' 여부와 히스토리 상태 헬퍼.
//   · 퀵페이·일괄완납·납품확정 팝업은 히스토리를 push 하지 않아, 단독으로 열린 상태에서 뒤로가기가
//     팝업을 닫지 못하고 앱을 벗어났다.
//   · 팝업을 뒤로가기로 닫았는데 그 아래 모달(예: 명세표)이 남아 있으면, 남은 모달을 위해
//     히스토리 상태를 다시 push 해야 다음 뒤로가기가 그 모달을 닫는다.
const _POPUP_IDS = ['quickPayPopup','bulkPayPopup','deliveryConfirmPopup','moreSheetOverlay','memoViewPopup','memoDetailPopup'];
function _anyOverlayOpen() {
    return _anyModalOpen() || _POPUP_IDS.some(id => document.getElementById(id)?.classList.contains('open'));
}
function _pushModalHistory() {
    if (!_modalHistoryPushed) {
        history.pushState({ modalOpen: true }, '');
        _modalHistoryPushed = true;
    }
}
function _syncModalHistoryFlag() {
    if (!_anyOverlayOpen()) _modalHistoryPushed = false;
}
function _repushIfOverlayOpen() {
    if (_anyOverlayOpen()) {
        history.pushState({ modalOpen: true }, '');
        _modalHistoryPushed = true;
    }
}

function openModal(id)  {
    const el = document.getElementById(id);
    el.classList.add('open');
    // 모달 시트 스크롤 항상 맨 위로 초기화
    const sheet = el.querySelector('.modal-sheet');
    if (sheet) sheet.scrollTop = 0;
    if (id === 'firebaseModal') { applyWsLockUI(); renderSharedWsList(); }
    _pushModalHistory();
    // 모달 내 금액 필드 콤마 포매터 초기화 (동적 생성 필드 대비)
    el.querySelectorAll('[data-money]').forEach(_initMoneyInput);
}

function closeModal(id) {
    document.getElementById(id).classList.remove('open');
    // ★ v192p2: 확인창이 어떤 경로로 닫혀도(오버레이 클릭·뒤로가기·다른 코드의 closeModal) 대기 중인 약속을 취소(false)로 정리
    if (id === 'customConfirmModal' && typeof _cancelCustomConfirmIfPending === 'function') _cancelCustomConfirmIfPending();
    _syncModalHistoryFlag();
}

// 브라우저/안드로이드 이전(뒤로가기) 버튼 → 최상위 모달 닫기
window.addEventListener('popstate', () => {
    _modalHistoryPushed = false;
    // ★ v192p3: 확인창(z-index 9000)은 상세보기·퀵페이 등 어떤 창 위에든 겹쳐 열리므로,
    //   떠 있으면 무조건 확인창부터 닫는다. (예전엔 아래 모달·팝업이 먼저 닫혀 확인창만 남았다)
    //   closeModal → _cancelCustomConfirmIfPending 이 대기 중이던 약속을 '취소'로 정리한다.
    if (document.getElementById('customConfirmModal')?.classList.contains('open')) {
        closeModal('customConfirmModal');
        _repushIfOverlayOpen();
        return;
    }
    // 메모 상세 팝업 (더 안쪽 레이어이므로 먼저 처리)
    if (document.getElementById('memoDetailPopup')?.classList.contains('open')) { closeMemoDetail(); _repushIfOverlayOpen(); return; }
    // 메모 작성 팝업 (★ v190p2: 뒤로가기로 닫힐 때 대상 id도 함께 초기화)
    if (document.getElementById('memoPopup')?.classList.contains('open'))      { closeMemoPopup(); _repushIfOverlayOpen(); return; }
    // 메모 모아보기 팝업
    if (document.getElementById('memoViewPopup')?.classList.contains('open'))   { closeMemoView(); _repushIfOverlayOpen();   return; }
    // 더보기 시트
    if (document.getElementById('moreSheetOverlay')?.classList.contains('open')) { closeMoreSheet(); _repushIfOverlayOpen(); return; }
    // 퀵페이 팝업류 전용 처리
    if (document.getElementById('bulkPayPopup')?.classList.contains('open'))      { closeBulkPayPopup(); _repushIfOverlayOpen(); return; }
    if (document.getElementById('deliveryConfirmPopup')?.classList.contains('open')) { closeDeliveryConfirm(); _repushIfOverlayOpen(); return; }
    if (document.getElementById('quickPayPopup')?.classList.contains('open'))     { closeQuickPay(); _repushIfOverlayOpen(); return; }
    for (const id of _MODAL_IDS) {
        const el = document.getElementById(id);
        if (el?.classList.contains('open')) {
            // ★ v192p2: 확인창이 뒤로가기로 닫힐 때도 취소(false)로 반드시 resolve → 대기 중이던 납품 확정 등이 멈추지 않는다
            if (id === 'customConfirmModal') closeModal(id);
            else el.classList.remove('open');
            _repushIfOverlayOpen();
            return;
        }
    }
    history.back();
});

// 모달 외부 클릭 닫기 + 드롭다운 외부 클릭 닫기 (통합 핸들러)
document.addEventListener('click', e => {
    // 모달 오버레이 직접 클릭 시 닫기
    ['firebaseModal','detailModal','statementModal','settleListModal','dailyReportModal','partialPayModal','payEditModal','clientEditModal','orderEditModal','stockEditModal','stockAdjModal','stockLogModal','diagLogModal','customConfirmModal'].forEach(id => {
        const el = document.getElementById(id);
        if (el && e.target === el) closeModal(id);
    });
    // 납품 거래처 드롭다운 외부 클릭 시 닫기
    if (!e.target.closest('#deliveryClient') && !e.target.closest('#clientDropdown'))
        document.getElementById('clientDropdown')?.classList.remove('open');
    // 거래처 카드 툴팁 외부 클릭 시 닫기
    if (!e.target.closest('.client-card'))
        document.querySelectorAll('.client-card.show-tooltip').forEach(el => el.classList.remove('show-tooltip'));
});

// ★ v152: 입력창 더블탭 → 전체 선택 (품목명·수량·단가 등을 매번 지우지 않고 바로 덮어쓸 수 있게)
// 검색창 3곳은 기존에 개별 ondblclick="this.select()"로 처리돼 있었는데, 그 외 모든 입력창
// (수정 모달의 품목행 등 동적으로 그려지는 것 포함)엔 빠져 있어서 전역 위임 방식으로 통일.
document.addEventListener('dblclick', e => {
    const t = e.target;
    const skip = ['checkbox', 'radio', 'file', 'range', 'color', 'hidden'];
    if (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !skip.includes(t.type))) {
        t.select();
    }
});

// ─── 바텀 네비 ───

function bnavGo(tab, btnEl) {
    showTab(tab);
    // 바텀 네비 active 상태 업데이트
    updateBnavActive(tab);
    // 햅틱 피드백
    if (navigator.vibrate) navigator.vibrate(8);
}

function updateBnavActive(tab) {
    document.querySelectorAll('.bnav-item[data-tab]').forEach(b => {
        b.classList.toggle('active', b.dataset.tab === tab);
    });
    // 더보기에 속한 탭이면 더보기 버튼 하이라이트
    const moreTabs = ['stock','settlement','backup','settings'];
    const moreBtn = document.querySelector('.bnav-item[data-tab="_more"]');
    if (moreBtn) moreBtn.classList.toggle('active', moreTabs.includes(tab));
}

function openMoreSheet() {
    const overlay = document.getElementById('moreSheetOverlay');
    overlay.classList.add('open');
    // 현재 탭 표시
    const activePane = document.querySelector('.pane.active');
    const currentTab = activePane?.id?.replace('pane-', '') || '';
    overlay.querySelectorAll('.more-item').forEach(item => {
        const tabName = item.getAttribute('onclick')?.match(/bnavGo\('(\w+)'/)?.[1];
        item.style.borderColor = tabName === currentTab ? 'var(--accent)' : 'var(--border)';
        item.style.color = tabName === currentTab ? 'var(--accent)' : '';
    });
    if (navigator.vibrate) navigator.vibrate(6);
    _pushModalHistory();
}

function closeMoreSheet() {
    document.getElementById('moreSheetOverlay').classList.remove('open');
    _syncModalHistoryFlag();
}

// showTab 호출 시 바텀 네비 자동 동기화
showTab = _safeWrap(showTab, function(name) { updateBnavActive(name); });

// ─── 미수금 배지 업데이트 ───

function updateNavBadges() {
    // ★ v190p2: 미수금 합계·거래처 수 모두 '거래처별 상쇄 후 음수 제거' 공통 기준(state.js)으로 계산
    let unpaidCount = 0, totalUnpaid = 0, unpaidOrderCount = 0;
    // ★ v195: 내역·일보와 같은 기준(_myAllOrders — 내 전표 + 내가 대납한 공유 전표)으로 배지 집계
    const _mineAll = _myAllOrders();
    for (const o of _mineAll) {
        if (!o.isPaid) unpaidOrderCount++;
    }
    const _uMap = _clientUnpaidMap(_mineAll);
    for (const k in _uMap) {
        if (_uMap[k] > 0) { unpaidCount++; totalUnpaid += _uMap[k]; }
    }

    // 거래처 배지
    const bc = document.getElementById('bnavBadgeClients');
    if (bc) {
        if (unpaidCount > 0) {
            bc.textContent = unpaidCount > 99 ? '99+' : unpaidCount;
            bc.classList.add('visible');
        } else {
            bc.classList.remove('visible');
        }
    }
    // 내역 배지 (미수금 전표 수)
    const bh = document.getElementById('bnavBadgeHistory');
    if (bh) {
        if (unpaidOrderCount > 0) {
            bh.textContent = unpaidOrderCount > 99 ? '99+' : unpaidOrderCount;
            bh.classList.add('visible');
        } else {
            bh.classList.remove('visible');
        }
    }

    // 거래처 탭 미수금 알림 바
    const alertBar = document.getElementById('unpaidAlertBar');
    const alertSub = document.getElementById('unpaidAlertSub');
    if (alertBar && alertSub) {
        if (unpaidCount > 0) {
            alertBar.classList.add('visible');
            alertSub.textContent = `미수 거래처 ${unpaidCount}곳 · 총 ${fmt(totalUnpaid)}원`;
        } else {
            alertBar.classList.remove('visible');
        }
    }
    // 미수 탭 배지
    const bu = document.querySelector('.tab[data-tab="unpaid"]');
    if (bu) {
        bu.style.position = 'relative';
        let badgeEl = bu.querySelector('.tab-badge');
        if (!badgeEl) {
            badgeEl = document.createElement('span');
            badgeEl.className = 'tab-badge';
            badgeEl.style.cssText = 'position:absolute;top:2px;right:2px;min-width:14px;height:14px;line-height:14px;padding:0 3px;border-radius:7px;background:#ef4444;color:#fff;font-size:9px;font-weight:900;text-align:center;';
            bu.appendChild(badgeEl);
        }
        if (unpaidCount > 0) {
            badgeEl.textContent = unpaidCount > 99 ? '99+' : unpaidCount;
            badgeEl.style.display = 'block';
        } else {
            badgeEl.style.display = 'none';
        }
    }
}

