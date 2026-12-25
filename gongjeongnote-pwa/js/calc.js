/* 공정노트 PWA — 견적 계산식 (기존 엑셀 템플릿 계산식 재활용)
 *
 * 기존 엑셀(자동계산-견적서-범용템플릿.xlsx) 계산식과 동일한 규칙:
 *   · 적용 단가 H = IF(ISBLANK(직접 입력 단가 G), 기준 단가 F, G)
 *   · 줄 공급가액 I = 수량 E × 적용 단가 H          → 원 단위 반올림(ROUND, 0)
 *   · 공종 소계 = 줄 공급가액 합계
 *   · A. 직접공사비 소계 = 공종 소계 합계
 *   · B. 기업이윤 = ROUND(A × 이윤율, 0)
 *   · C. 공급가액 합계 = A + B
 *   · D. 부가가치세 (별도) = ROUND(C × 10%, 0)  /  미적용 = 0
 *     D'. 부가가치세 (포함) = C − ROUND(C ÷ 1.1, 0)  (합계에서 역산해 공급가액·부가세 분리)
 *   · E. 총 청구금액 = C + D
 *   · 지급 회차: 1~3회차 = ROUND(E × 비율, 0), 잔금(4회차) = E − 앞 회차 합계 (1원 오차 보정)
 */
(function (global) {
  'use strict';

  var VAT_RATE = 0.1;

  var PAY_ROWS = [
    { key: 'deposit', label: '계약금', timing: '계약 체결일로부터 3영업일 이내' },
    { key: 'mid1', label: '1차 중도금', timing: '주요 자재 반입 및 기초 공정 완료 시 (공정 사진 확인)' },
    { key: 'mid2', label: '2차 중도금', timing: '주요 마감 공정 착수 또는 중간검수 완료 시' },
    { key: 'balance', label: '잔금', timing: '준공·검수·인수 확인 후 3영업일 이내 (하자 보수비 상당액만 유보 가능)' }
  ];

  var VAT_MODES = [
    { key: 'exclusive', label: '부가세 별도' },
    { key: 'inclusive', label: '부가세 포함' },
    { key: 'none', label: '미적용' }
  ];

  /** 엑셀 ROUND(양수, 0) 동등 — 반원은 올림(0.5 → 1), 부동소수점 오차 보정 */
  function roundWon(v) {
    if (typeof v !== 'number' || !isFinite(v) || v === 0) return 0;
    var sign = v < 0 ? -1 : 1;
    return sign * Math.round(Math.abs(v) + 1e-9);
  }

  function toNum(v, fallback) {
    if (v === '' || v === null || v === undefined) return fallback;
    var n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
    return isFinite(n) ? n : fallback;
  }

  /** 직접 입력 단가: 빈칸·공백·숫자아님 → null (기준 단가 사용) / 0 이상 숫자 → 그 값 */
  function parseDirect(v) {
    if (v === '' || v === null || v === undefined) return null;
    var s = String(v).replace(/,/g, '').trim();
    if (s === '') return null;
    var n = Number(s);
    if (!isFinite(n) || n < 0) return null;
    return n;
  }

  /** H열 적용 단가 = IF(ISBLANK(직접 입력), 기준 단가, 직접 입력) */
  function appliedPrice(item) {
    var d = parseDirect(item && item.directPrice);
    if (d !== null) return d;
    var b = toNum(item && item.basePrice, 0);
    return b > 0 ? b : 0;
  }

  function isDirectApplied(item) {
    return parseDirect(item && item.directPrice) !== null;
  }

  /** I열 공급가액 = ROUND(수량 × 적용 단가, 0) */
  function lineAmount(item) {
    var q = toNum(item && item.qty, 0);
    var p = appliedPrice(item);
    if (q <= 0 || p <= 0) return 0;
    return roundWon(q * p);
  }

  function normalizeVatMode(mode) {
    return mode === 'inclusive' || mode === 'none' ? mode : 'exclusive';
  }

  function compute(quote) {
    quote = quote || {};
    var meta = quote.meta || {};
    var sectionsIn = Array.isArray(quote.sections) ? quote.sections : [];
    var sections = [];
    var directCost = 0;
    var itemCount = 0;

    sectionsIn.forEach(function (sec) {
      var items = Array.isArray(sec.items) ? sec.items : [];
      var outItems = items.map(function (it) {
        var amount = lineAmount(it);
        itemCount += 1;
        return {
          item: it,
          applied: appliedPrice(it),
          directApplied: isDirectApplied(it),
          amount: amount
        };
      });
      var subtotal = outItems.reduce(function (s, x) { return s + x.amount; }, 0);
      directCost += subtotal;
      sections.push({ name: sec.name || '기타', items: outItems, subtotal: subtotal, count: outItems.length });
    });

    var marginRate = Math.max(0, toNum(meta.marginRate, 0));
    var margin = roundWon(directCost * marginRate);
    var supplyTotal = directCost + margin; // C. 공급가액 합계 (A + B)

    var vatMode = normalizeVatMode(meta.vatMode);
    var vat = 0;
    var netSupply = supplyTotal;
    var total = supplyTotal;

    if (vatMode === 'exclusive') {
      vat = roundWon(supplyTotal * VAT_RATE);
      total = supplyTotal + vat;
      netSupply = supplyTotal;
    } else if (vatMode === 'inclusive') {
      // 합계(C)가 부가세 포함 금액 — 합계에서 역산해 공급가액·부가세 분리
      total = supplyTotal;
      netSupply = roundWon(total / (1 + VAT_RATE));
      vat = total - netSupply;
    } else {
      vat = 0;
      total = supplyTotal;
      netSupply = supplyTotal;
    }

    // 지급 회차 — 기본 35/55/0/10
    var ratiosIn = Array.isArray(meta.payRatios) ? meta.payRatios : [0.35, 0.55, 0, 0.10];
    var ratios = PAY_ROWS.map(function (_, i) { return Math.max(0, toNum(ratiosIn[i], 0)); });
    var payments = [];
    var paidSoFar = 0;
    PAY_ROWS.forEach(function (row, i) {
      var amount;
      if (i < 3) {
        amount = roundWon(total * ratios[i]);
        paidSoFar += amount;
      } else {
        amount = total - paidSoFar; // 잔금 = 총 청구금액 − 앞 회차 합계 (1원 오차 보정)
      }
      payments.push({
        key: row.key,
        label: row.label,
        timing: row.timing,
        ratio: ratios[i],
        amount: amount,
        active: ratios[i] > 0
      });
    });
    var payTotal = payments.reduce(function (s, p) { return s + p.amount; }, 0);
    var ratioSum = ratios.reduce(function (s, r) { return s + r; }, 0);

    return {
      sections: sections,
      itemCount: itemCount,
      sectionCount: sections.length,
      directCost: directCost,       // A
      marginRate: marginRate,
      margin: margin,               // B
      supplyTotal: supplyTotal,     // C (A + B)
      vatMode: vatMode,
      vatRate: vatMode === 'exclusive' ? VAT_RATE : (vatMode === 'inclusive' ? VAT_RATE : 0),
      vat: vat,                     // D
      total: total,                 // E
      netSupply: netSupply,         // 공급가액 (포함 모드에서는 역산된 세전 공급가액)
      payments: payments,
      payTotal: payTotal,
      ratioSum: ratioSum,
      ratioOk: Math.abs(ratioSum - 1) < 1e-9,
      payMatches: payTotal === total
    };
  }

  /** 1234567 → "1,234,567" */
  function comma(n) {
    var num = roundWon(toNum(n, 0));
    return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatWon(n) {
    return comma(n) + '원';
  }

  /** 금액 한글 표기 (계약서 미리보기용) — 예: 1967460 → "일백구십육만칠천사백육십" */
  function wonToKorean(num) {
    var n = roundWon(toNum(num, 0));
    if (n <= 0) return '영';
    var digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
    var small = ['', '십', '백', '천'];
    var big = ['', '만', '억', '조'];
    var groups = [];
    var v = n;
    while (v > 0) {
      groups.push(v % 10000);
      v = Math.floor(v / 10000);
    }
    var out = '';
    for (var gi = groups.length - 1; gi >= 0; gi--) {
      var g = groups[gi];
      if (g === 0) continue;
      var str = String(g).padStart(4, '0');
      var s = '';
      for (var i = 0; i < 4; i++) {
        var d = Number(str[i]);
        if (d === 0) continue;
        s += (d === 1 && i > 0 ? '' : digits[d]) + small[3 - i];
      }
      out += s + big[gi];
    }
    return out;
  }

  /** 비율(0.35) → "35%" / 12.5% 표시 */
  function formatPct(r, digits) {
    var v = toNum(r, 0) * 100;
    var d = typeof digits === 'number' ? digits : 2;
    var s = v.toFixed(d).replace(/\.?0+$/, '');
    if (s === '' || s === '-0') s = '0';
    return s + '%';
  }

  global.GJN_CALC = {
    VAT_RATE: VAT_RATE,
    PAY_ROWS: PAY_ROWS,
    VAT_MODES: VAT_MODES,
    roundWon: roundWon,
    toNum: toNum,
    parseDirect: parseDirect,
    appliedPrice: appliedPrice,
    isDirectApplied: isDirectApplied,
    lineAmount: lineAmount,
    normalizeVatMode: normalizeVatMode,
    compute: compute,
    comma: comma,
    formatWon: formatWon,
    wonToKorean: wonToKorean,
    formatPct: formatPct
  };
})(typeof window !== 'undefined' ? window : this);
