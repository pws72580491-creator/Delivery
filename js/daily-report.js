// ═══════════════════════════════════════════════════════════════════════
// ★ v188: 일보(日報) Excel — 세로=품목, 가로=거래처 양식 (수기 일보 용지와 같은 모양)
//   · 그날 납품 전표를 '품목 × 거래처' 표로 만들어 엑셀(.xlsx)로 내려받는다.
//   · 가로: 품목 | 재고(전일) | 신규(입고) | 거래처 … (한 장에 17곳, 넘치면 다음 장) | 총·판매·재고(첫 장만)
//   · 세로: 재고 탭에서 정한 카드 순서대로(달걀 구역 → 기타), 묶음 사이는 빈 줄.
//   · 기존 엑셀 내보내기(SheetJS 무료판)는 테두리·병합·인쇄 설정을 쓸 수 없어서, 서식이 있는 xlsx를 직접 만든다
//     (외부 라이브러리 없음 · 인터넷 없이도 동작).
//   · 타인거래(isVoid)·남이 대납한 전표(delegatedBy)는 제외, 내가 대납한 공유 전표는 포함 — 내가 실제로 납품한 것만 일보에 담는다.
// ═══════════════════════════════════════════════════════════════════════

// ─── 1) 데이터 모으기 ───────────────────────────────────────────────────
function _drWeekday(dateStr) {
    const d = new Date(dateStr + 'T00:00:00+09:00');
    return ['일', '월', '화', '수', '목', '금', '토'][new Date(d.getTime() + 9 * 3600e3).getUTCDay()];
}

// 그날 '반품/회수 입고'로 들어온 수량 — 일보에서는 거래처 칸에 음수(판매 차감)로 이미 반영되므로 '신규'에서는 뺀다
function _drReturnInQty(si, dateStr) {
    return (si.log || []).filter(l => l.type === 'in'
            && /^(반품\/회수 입고|공유대납반품입고)\(/.test(String(l.reason || ''))
            && ((l.at ? kstDateOfIso(l.at) : '') || l.date) === dateStr)
        .reduce((s, l) => s + Math.abs(Number(l.qty) || 0), 0);
}

function _drCollect(dateStr, opt) {
    const mine   = orders.filter(o => o.date === dateStr && !o.isVoid && !o.delegatedBy);
    const shared = (typeof _sharedOrdersCache !== 'undefined' ? _sharedOrdersCache : []).filter(o => o.date === dateStr && !o.isVoid);
    const list   = [...mine, ...shared];

    // 거래처별 집계
    const clientMap = new Map();
    const noStockRet = new Map();            // ★ v190: 재고에 입고하지 않은 회수 수량(품목별) — 재고 수식(총−판매)이 실제 재고와 맞도록 '신규'에서 뺀다
    const extraNames = new Map();            // 재고에 없는 품목: key → 표시 이름
    list.forEach(od => {
        const nm = (od.clientName || '(거래처 없음)').trim();
        let c = clientMap.get(nm);
        if (!c) { c = { name: nm, first: od.createdAt || '', amount: 0, qty: new Map() }; clientMap.set(nm, c); }
        else if (od.createdAt && (!c.first || od.createdAt < c.first)) c.first = od.createdAt;
        c.amount += Number(od.total) || 0;
        (od.items || []).forEach(it => {
            const si  = findStockByName(it.name);
            const key = si ? 'S:' + si.id : 'N:' + normItemName(it.name);
            if (!si && !extraNames.has(key)) extraNames.set(key, String(it.name || '').trim());
            if (si && od.isReturn && od.noStock) noStockRet.set(key, (noStockRet.get(key) || 0) + Math.abs(Number(it.qty) || 0));
            c.qty.set(key, (c.qty.get(key) || 0) + (Number(it.qty) || 0));
        });
    });
    let clients = [...clientMap.values()];
    if (opt.sort === 'name') clients.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    else clients.sort((a, b) => (a.first || '').localeCompare(b.first || '') || a.name.localeCompare(b.name, 'ko'));

    // 품목 줄 (재고 탭 카드 순서 그대로) — 묶음이 바뀌면 빈 줄
    const inRange = dateStr >= stockLogMinDate();
    const rows = [];
    let lastGrp = null;
    _stockGroups([...stockItems]).forEach(g => g.arr.forEach(si => {
        const grp = g.key === 'egg' ? '달걀' : (String(si.name).trim().split(/\s+/)[0] || '');
        if (lastGrp !== null && grp !== lastGrp) rows.push({ kind: 'sep' });
        lastGrp = grp;
        const prev = inRange ? Number(getPrevStockAtDate(si, dateStr).qty) : null;
        const neu  = inRange ? Number(getInOutAtDate(si, dateStr).inQty) - _drReturnInQty(si, dateStr) - (noStockRet.get('S:' + si.id) || 0) : null;
        rows.push({ kind: 'item', key: 'S:' + si.id, label: si.name, prev: isFinite(prev) ? prev : null, neu: isFinite(neu) ? neu : null });
    }));
    if (extraNames.size) {                    // 재고에 등록되지 않은 품목이 납품된 경우에도 빠지지 않게 아래에 덧붙임
        rows.push({ kind: 'sep' });
        extraNames.forEach((label, key) => rows.push({ kind: 'item', key, label, prev: null, neu: null }));
    }

    // 납품·입고가 없고 재고도 0인 품목 숨기기
    let items = rows;
    if (opt.hideEmpty) {
        const sold = key => clients.some(c => (c.qty.get(key) || 0) !== 0);
        items = rows.filter(r => r.kind === 'sep' || sold(r.key) || (r.neu || 0) !== 0 || (r.prev || 0) !== 0);
        // 연속·맨앞·맨뒤 빈 줄 정리
        const cleaned = [];
        items.forEach(r => { if (r.kind === 'sep' && (!cleaned.length || cleaned[cleaned.length - 1].kind === 'sep')) return; cleaned.push(r); });
        while (cleaned.length && cleaned[cleaned.length - 1].kind === 'sep') cleaned.pop();
        items = cleaned;
    }
    return { dateStr, clients, items, orderCount: list.length, inRange };
}

// ─── 2) 표(셀·병합·서식) 만들기 ────────────────────────────────────────
// 서식 번호 (styles.xml의 cellXfs 순서와 같아야 함)
const _DR_S = { DEF: 0, TITLE: 1, DATE: 2, TH: 3, NAME: 4, QTY: 5, AMT: 6, SEP: 7, SUM: 8, LABEL: 9, PAGE: 10, STK: 11, GRAND: 12, SOLD: 13 };

function _drColName(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
function _drRef(r, c) { return _drColName(c) + r; }

function _drBuildSheet(data, opt) {
    const N      = opt.perPage;                       // 한 장에 들어가는 거래처 칸 수
    const blocks = Math.max(1, Math.ceil(data.clients.length / N));
    const cStart = 4;                                 // D열부터 거래처
    const cEnd   = cStart + N - 1;
    const cTot = cEnd + 1, cSold = cEnd + 2, cLeft = cEnd + 3;   // 오른쪽 '재고(총·판매·재고)'
    const lastCol = cLeft;

    const cells = new Map();                          // 'r,c' → {v, f, s}
    const merges = [];
    const rowHt  = new Map();
    const breaks = [];
    const put = (r, c, v, s, f) => cells.set(r + ',' + c, { v, s, f });
    const style = (r, c, s) => { const k = r + ',' + c; if (!cells.has(k)) cells.set(k, { v: undefined, s }); };
    const merge = (r1, c1, r2, c2, v, s) => {
        merges.push(_drRef(r1, c1) + ':' + _drRef(r2, c2));
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) put(r, c, (r === r1 && c === c1) ? v : undefined, s);
    };

    const itemCount = data.items.length;
    const BLOCK_ROWS = 4 + itemCount + 1 + 3 + 1;     // 제목·날짜·머리글2 + 품목 + 금액 + 메모3 + 여백1
    const [yy, mm, dd] = data.dateStr.split('-');
    const dateText = `${yy} 년  ${Number(mm)} 월  ${Number(dd)} 일  ${_drWeekday(data.dateStr)}요일`;

    // 한 품목의 (블록별) 셀 위치를 나중에 '판매' 합계에 쓰기 위해 기록
    const itemRowIdx = [];                            // data.items 인덱스 → [블록0 행, 블록1 행, …]
    for (let b = 0; b < blocks; b++) {
        const base = b * BLOCK_ROWS + 1;
        const first = b === 0;
        // 제목
        merge(base, 1, base, lastCol, '일  보', _DR_S.TITLE); rowHt.set(base, 30);
        // 날짜 · 쪽 표시
        merge(base + 1, 1, base + 1, 9, dateText, _DR_S.DATE);
        merge(base + 1, lastCol - 3, base + 1, lastCol, `${b + 1} / ${blocks} 쪽`, _DR_S.PAGE);
        rowHt.set(base + 1, 20);
        // 머리글 (2줄)
        const h1 = base + 2, h2 = base + 3;
        merge(h1, 1, h2, 1, '품 목', _DR_S.TH);
        if (opt.stock) { merge(h1, 2, h2, 2, '재고', _DR_S.TH); merge(h1, 3, h2, 3, '신규', _DR_S.TH); }
        else { merge(h1, 2, h2, 2, '', _DR_S.TH); merge(h1, 3, h2, 3, '', _DR_S.TH); }
        for (let k = 0; k < N; k++) {
            const cl = data.clients[b * N + k];
            merge(h1, cStart + k, h2, cStart + k, cl ? cl.name : '', _DR_S.TH);
        }
        if (first && opt.stock) {
            merge(h1, cTot, h1, cLeft, '재고', _DR_S.TH);
            put(h2, cTot, '총', _DR_S.TH); put(h2, cSold, '판매', _DR_S.TH); put(h2, cLeft, '재고', _DR_S.TH);
        }
        rowHt.set(h1, 20); rowHt.set(h2, 20);

        // 품목 줄
        data.items.forEach((it, i) => {
            const r = base + 4 + i;
            if (it.kind === 'sep') {
                for (let c = 1; c <= (first && opt.stock ? lastCol : cEnd); c++) style(r, c, _DR_S.SEP);
                rowHt.set(r, 7); return;
            }
            rowHt.set(r, 17);
            (itemRowIdx[i] = itemRowIdx[i] || [])[b] = r;
            put(r, 1, it.label, _DR_S.NAME);
            // 재고 · 신규 (첫 장에만 값, 다음 장은 빈 칸)
            if (opt.stock && first) {
                if (it.prev !== null) put(r, 2, it.prev, _DR_S.STK); else style(r, 2, _DR_S.STK);
                if (it.neu !== null && it.neu !== 0) put(r, 3, it.neu, _DR_S.STK); else style(r, 3, _DR_S.STK);
            } else { style(r, 2, _DR_S.STK); style(r, 3, _DR_S.STK); }
            // 거래처 수량
            for (let k = 0; k < N; k++) {
                const cl = data.clients[b * N + k];
                const q  = cl ? (cl.qty.get(it.key) || 0) : 0;
                if (q !== 0) put(r, cStart + k, q, _DR_S.QTY); else style(r, cStart + k, _DR_S.QTY);
            }
        });
        // 금액 줄
        const ra = base + 4 + itemCount;
        put(ra, 1, '금액(원)', _DR_S.LABEL);
        style(ra, 2, _DR_S.AMT); style(ra, 3, _DR_S.AMT);
        for (let k = 0; k < N; k++) {
            const cl = data.clients[b * N + k];
            if (cl) put(ra, cStart + k, cl.amount, _DR_S.AMT); else style(ra, cStart + k, _DR_S.AMT);
        }
        rowHt.set(ra, 19);
        // 메모 줄 3개
        for (let m = 0; m < 3; m++) {
            const rm = ra + 1 + m;
            put(rm, 1, m === 0 ? '메 모' : '', _DR_S.LABEL);
            for (let c = 2; c <= cEnd; c++) style(rm, c, _DR_S.NAME);
            rowHt.set(rm, 19);
        }
        if (b < blocks - 1) breaks.push(base + BLOCK_ROWS - 1);   // 이 행 다음에서 쪽 나눔
    }

    // 첫 장 오른쪽 '총·판매·재고' (엑셀 수식 — 숫자를 고치면 자동 계산)
    if (opt.stock) {
        const amountRows = [];
        for (let b = 0; b < blocks; b++) amountRows.push(b * BLOCK_ROWS + 1 + 4 + itemCount);
        data.items.forEach((it, i) => {
            if (it.kind !== 'item') return;
            const r = 1 + 4 + i;
            // 판매 = 모든 장의 이 품목 줄 합계
            const ranges = itemRowIdx[i].map(rr => `${_drRef(rr, cStart)}:${_drRef(rr, cEnd)}`).join(',');
            const sold = data.clients.reduce((s, cl) => s + (cl.qty.get(it.key) || 0), 0);
            put(r, cSold, sold, _DR_S.SOLD, `SUM(${ranges})`);
            if (it.prev !== null) {
                const total = it.prev + (it.neu || 0);
                put(r, cTot, total, _DR_S.SUM, `${_drRef(r, 2)}+${_drRef(r, 3)}`);
                put(r, cLeft, total - sold, _DR_S.SUM, `${_drRef(r, cTot)}-${_drRef(r, cSold)}`);
            } else { style(r, cTot, _DR_S.SUM); style(r, cLeft, _DR_S.SUM); }
        });
        // 금액 합계
        const ra = 1 + 4 + itemCount;
        const grand = data.clients.reduce((s, c) => s + c.amount, 0);
        const sumF = amountRows.map(rr => `SUM(${_drRef(rr, cStart)}:${_drRef(rr, cEnd)})`).join('+');
        merge(ra, cTot, ra, cLeft, grand, _DR_S.GRAND);
        cells.get(ra + ',' + cTot).f = sumF;
        // 금액 줄 오른쪽 안내
    }

    // 열 너비
    const colW = [];
    colW[1] = 17; colW[2] = 6; colW[3] = 6;
    for (let c = cStart; c <= cEnd; c++) colW[c] = 8.4;
    colW[cTot] = 6.5; colW[cSold] = 6.5; colW[cLeft] = 6.5;
    const hidden = new Set();
    if (!opt.stock) { hidden.add(2); hidden.add(3); hidden.add(cTot); hidden.add(cSold); hidden.add(cLeft); }

    // 인쇄 배율: A4 가로 한 장에 '한 블록(거래처 17곳 × 품목 전체)'이 들어가도록 계산.
    //   (엑셀의 '한 쪽에 맞춤'은 수동 쪽 나눔을 무시하므로, 배율을 직접 정하고 블록마다 쪽 나눔을 넣는다)
    let wPx = 0; for (let c = 1; c <= lastCol; c++) if (!hidden.has(c)) wPx += Math.floor((colW[c] || 8.4) * 8 + 5);   // 글꼴·기기마다 열 폭이 조금씩 달라 한 글자 8px로 넉넉히 계산
    let hPt = 0; for (let r = 1; r <= BLOCK_ROWS; r++) hPt += rowHt.get(r) || 16;
    const hPx = hPt * 96 / 72;
    const scale = Math.max(30, Math.min(100, Math.floor(Math.min(1045 * 0.95 / wPx, 698 * 0.95 / hPx) * 100)));
    return { cells, merges, rowHt, breaks, colW, hidden, lastCol, lastRow: blocks * BLOCK_ROWS, scale };
}

// ─── 3) xlsx 파일(zip) 만들기 ──────────────────────────────────────────
function _drEsc(s) {
    return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))
                    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function _drSheetXml(sh) {
    const rows = new Map();
    sh.cells.forEach((cell, k) => { const [r, c] = k.split(',').map(Number); if (!rows.has(r)) rows.set(r, []); rows.get(r).push([c, cell]); });
    let data = '';
    [...rows.keys()].sort((a, b) => a - b).forEach(r => {
        const ht = sh.rowHt.get(r);
        data += `<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>`;
        rows.get(r).sort((a, b) => a[0] - b[0]).forEach(([c, cell]) => {
            const ref = _drRef(r, c);
            if (cell.f) {
                data += `<c r="${ref}" s="${cell.s}"><f>${_drEsc(cell.f)}</f><v>${Number(cell.v) || 0}</v></c>`;
            } else if (cell.v === undefined || cell.v === null || cell.v === '') {
                data += `<c r="${ref}" s="${cell.s}"/>`;
            } else if (typeof cell.v === 'number') {
                data += `<c r="${ref}" s="${cell.s}"><v>${cell.v}</v></c>`;
            } else {
                data += `<c r="${ref}" s="${cell.s}" t="inlineStr"><is><t xml:space="preserve">${_drEsc(cell.v)}</t></is></c>`;
            }
        });
        data += '</row>';
    });
    let cols = '';
    for (let c = 1; c <= sh.lastCol; c++) cols += `<col min="${c}" max="${c}" width="${sh.colW[c] || 8.4}" customWidth="1"${sh.hidden.has(c) ? ' hidden="1"' : ''}/>`;
    const merges = sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const brks = sh.breaks.length ? `<rowBreaks count="${sh.breaks.length}" manualBreakCount="${sh.breaks.length}">${sh.breaks.map(b => `<brk id="${b}" max="16383" man="1"/>`).join('')}</rowBreaks>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${_drRef(sh.lastRow, sh.lastCol)}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>${cols}</cols><sheetData>${data}</sheetData>${merges}<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" scale="${sh.scale}" orientation="landscape"/>${brks}</worksheet>`;
}

function _drStylesXml() {
    const bd = '<border><left style="thin"><color rgb="FF808080"/></left><right style="thin"><color rgb="FF808080"/></right><top style="thin"><color rgb="FF808080"/></top><bottom style="thin"><color rgb="FF808080"/></bottom><diagonal/></border>';
    const fnt = (sz, bold) => `<font>${bold ? '<b/>' : ''}<sz val="${sz}"/><name val="맑은 고딕"/><family val="2"/></font>`;
    const xf = (font, fill, border, numFmt, h, wrap) =>
        `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${numFmt ? ' applyNumberFormat="1"' : ''} applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center"${wrap ? ' wrapText="1"' : ''}/></xf>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0;[Red]\\-#,##0"/><numFmt numFmtId="165" formatCode="#,##0"/><numFmt numFmtId="166" formatCode="&quot;합계 &quot;#,##0"/><numFmt numFmtId="167" formatCode="#,##0;[Red]\\-#,##0;"/></numFmts>
<fonts count="6">${fnt(10, 0)}${fnt(18, 1)}${fnt(11, 1)}${fnt(9, 1)}${fnt(9.5, 0)}${fnt(10, 1)}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3E3E3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4F4F4"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${bd}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">${xf(0, 0, 0, 0, 'general', 0)}${xf(1, 0, 0, 0, 'center', 0)}${xf(2, 0, 0, 0, 'left', 0)}${xf(3, 2, 1, 0, 'center', 1)}${xf(4, 0, 1, 0, 'left', 0)}${xf(5, 0, 1, 164, 'center', 0)}${xf(4, 0, 1, 165, 'right', 0)}${xf(4, 0, 1, 0, 'center', 0)}${xf(5, 3, 1, 164, 'center', 0)}${xf(3, 2, 1, 0, 'left', 0)}${xf(4, 0, 0, 0, 'right', 0)}${xf(4, 3, 1, 164, 'center', 0)}${xf(5, 3, 1, 166, 'center', 0)}${xf(5, 3, 1, 167, 'center', 0)}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

// CRC-32 (zip 필수) + 무압축(store) zip 작성
let _drCrcTable = null;
function _drCrc32(bytes) {
    if (!_drCrcTable) { _drCrcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); _drCrcTable[n] = c >>> 0; } }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = _drCrcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}
function _drZip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    const u16 = n => [n & 255, (n >>> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
    files.forEach(f => {
        const name = enc.encode(f.name), data = enc.encode(f.text), crc = _drCrc32(data);
        const local = new Uint8Array([0x50, 0x4B, 0x03, 0x04, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
        parts.push(local, name, data);
        central.push({ name, crc, size: data.length, offset });
        offset += local.length + name.length + data.length;
    });
    let cdSize = 0;
    central.forEach(e => {
        const hdr = new Uint8Array([0x50, 0x4B, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(e.crc), ...u32(e.size), ...u32(e.size), ...u16(e.name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.offset)]);
        parts.push(hdr, e.name); cdSize += hdr.length + e.name.length;
    });
    parts.push(new Uint8Array([0x50, 0x4B, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(cdSize), ...u32(offset), ...u16(0)]));
    return new Blob(parts, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function _drBuildXlsx(data, opt) {
    const sh = _drBuildSheet(data, opt);
    const files = [
        { name: '[Content_Types].xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
        { name: '_rels/.rels', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
        { name: 'xl/workbook.xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="일보" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
        { name: 'xl/_rels/workbook.xml.rels', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: 'xl/styles.xml', text: _drStylesXml() },
        { name: 'xl/worksheets/sheet1.xml', text: _drSheetXml(sh) },
    ];
    return _drZip(files);
}

// ─── 4) 화면(창) 연결 ──────────────────────────────────────────────────
function _drReadOptions() {
    return {
        date:      document.getElementById('drDate')?.value || todayKST(),
        sort:      document.getElementById('drSort')?.value || 'entry',
        perPage:   Math.min(24, Math.max(6, parseInt(document.getElementById('drPerPage')?.value, 10) || 17)),
        stock:     !!document.getElementById('drStock')?.checked,
        hideEmpty: !!document.getElementById('drHideEmpty')?.checked,
    };
}

function openDailyReportModal() {
    const d = document.getElementById('histNavDate')?.value || todayKST();
    const el = document.getElementById('drDate'); if (el) el.value = d;
    onDailyReportChange();
    openModal('dailyReportModal');
}

function onDailyReportChange() {
    const o = _drReadOptions();
    const box = document.getElementById('drPreview'); if (!box) return;
    if (!o.date) { box.textContent = '날짜를 선택하세요'; return; }
    const data = _drCollect(o.date, o);
    const itemN = data.items.filter(r => r.kind === 'item').length;
    const pages = Math.max(1, Math.ceil(data.clients.length / o.perPage));
    if (!data.orderCount) {
        box.innerHTML = `<b>${o.date} (${_drWeekday(o.date)})</b> 납품 내역이 없어요 — 거래처 칸이 빈 <b>빈 양식</b>이 만들어집니다.`;
    } else {
        box.innerHTML = `<b>${o.date} (${_drWeekday(o.date)})</b> · 거래처 <b>${data.clients.length}곳</b> · 품목 <b>${itemN}개</b> · 전표 ${data.orderCount}건 → <b>${pages}장</b>`;
    }
    if (o.stock && !data.inRange) box.innerHTML += `<br><span style="color:var(--orange);">⚠ 재고 이력은 최근 ${STOCK_LOG_KEEP_DAYS}일만 보관돼, 이 날짜의 재고·신규 칸은 비워집니다.</span>`;
}

function makeDailyReportExcel() {
    const o = _drReadOptions();
    if (!o.date) return toast('❗ 날짜를 선택하세요');
    try {
        const data = _drCollect(o.date, o);
        const blob = _drBuildXlsx(data, o);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `일보_${o.date}.xlsx`;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        toast(`📄 일보 ${o.date} 엑셀을 만들었어요`, 'var(--green)', 2500);
        closeModal('dailyReportModal');
    } catch (e) {
        console.error('일보 엑셀 생성 실패:', e);
        toast('❌ 일보 엑셀을 만들지 못했습니다: ' + (e && e.message || e), 'var(--red)', 4000);
    }
}
