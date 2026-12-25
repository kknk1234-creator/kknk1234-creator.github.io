/* 공정노트 PWA — 이용권(Entitlement) 상태 머신
 *
 * 표준 상태: free / pro_active / pro_past_due / pro_refunded / pro_expired
 *   · free          : 무료 (저장 3건 한도, 4건째부터 읽기 전용 보존)
 *   · pro_active    : PRO 활성 (PRO 6종 사용 가능)
 *   · pro_past_due  : 결제 미납 — 유예기간(기본 7일) 내 PRO 유지, 지나면 pro_expired
 *   · pro_refunded  : 환불 완료 — 즉시 PRO 회수
 *   · pro_expired   : 기간 만료 — 즉시 PRO 회수
 *
 * 표준 웹훅 이벤트(결제·정산은 클로드/결제 측 담당, 이 파일은 수신 결과만 반영):
 *   { event_id, type, user_id, plan, status, period_start, period_end, grace_ends_at?, signature? }
 *   event_id 멱등성 키 — 같은 event_id는 한 번만 적용한다.
 *   signature = HMAC-SHA256(secret, timestamp + "." + rawBody) hex — 검증은 서버/게이트웨이에서,
 *   클라이언트는 verifySignature()로 같은 규칙을 재현할 수 있다(검수용).
 *
 * 검수용(실결제 아님): simulate(kind) · enableDemo() · disableDemo() — 화면에 항상 '검수/시뮬레이션' 배지 표시.
 */
(function (global) {
  'use strict';

  var KEY = 'gjn.pwa.v1.entitlement';
  var GRACE_DAYS = 7;
  var DEMO_DAYS = 30;
  /* 운영 설정 — 무료 체험 일수(기기당 1회)와 구매 링크는 여기만 고치면 된다 */
  var TRIAL_DAYS = 30;
  var PRICE_LABEL = 'PRO 30일 9,000원';
  var PURCHASE_URL = '';   // 판매 페이지 주소를 넣으면 '이용권 구매' 버튼이 나타난다
  var TRIAL_KEY = 'gjn.pwa.v1.trial';
  /* 이용권 코드 검증용 공개키 (서명용 비밀키는 저장소에 절대 넣지 않는다) */
  var LICENSE_PUBLIC_JWK = {"kty": "EC", "crv": "P-256", "x": "FUklUyoNEwUpfTl62WYGor3qgOJ6_1cR7NWJyk2p3xk", "y": "Agbj_NioKAwBzsdkBEHe8VDUpnHF07Ga2WThiwL7iuo"};
  /* 시뮬레이터·데모·로컬 웹훅은 개발 PC(localhost)에서만 동작한다 */
  var IS_REVIEW = /^(localhost|127\.0\.0\.1|\[::1\])$/.test((global.location && global.location.hostname) || '');
  var MAX_PROCESSED = 200;
  var DAY_MS = 24 * 60 * 60 * 1000;

  var STATES = ['free', 'pro_active', 'pro_past_due', 'pro_refunded', 'pro_expired'];
  var STATE_LABEL = {
    free: '무료',
    pro_active: 'PRO 활성',
    pro_past_due: 'PRO 결제 미납 (유예기간)',
    pro_refunded: 'PRO 환불됨',
    pro_expired: 'PRO 기간 만료'
  };
  var PLAN_LABEL = {
    pro_monthly: 'PRO 월간',
    pro_yearly: 'PRO 연간',
    demo: '검수용 데모 PRO',
    trial: '무료 체험',
    pro_pass: 'PRO 이용권'
  };

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function iso(d) { return new Date(d).toISOString(); }
  function parseISO(s) {
    if (!s) return null;
    var t = Date.parse(s);
    return isFinite(t) ? t : null;
  }
  function addDaysISO(isoStr, days) {
    var t = parseISO(isoStr);
    if (t === null) return null;
    return iso(t + days * DAY_MS);
  }
  function genEventId() {
    return 'evt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function defaultState() {
    return {
      status: 'free',
      plan: null,
      userId: null,
      periodStart: null,
      periodEnd: null,
      graceEndsAt: null,
      source: null,       // 'simulation' | 'webhook' | 'demo' | null
      demo: false,
      licenseCode: null,
      updatedAt: null,
      lastEventId: null,
      lastEventType: null,
      processed: {},      // event_id -> { at, type, status }
      transitions: []     // 최근 상태 전이 기록 (최대 20)
    };
  }

  var state = null;

  function loadRaw() {
    var raw = lsGet(KEY);
    if (!raw) return defaultState();
    var s = null;
    try { s = JSON.parse(raw); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') return defaultState();
    var d = defaultState();
    Object.keys(d).forEach(function (k) { if (s[k] === undefined) s[k] = d[k]; });
    if (STATES.indexOf(s.status) === -1) s.status = 'free';
    if (!s.processed || typeof s.processed !== 'object') s.processed = {};
    if (!Array.isArray(s.transitions)) s.transitions = [];
    // 운영 주소에서는 체험·이용권 코드로 켠 PRO만 인정 (이전 시뮬레이터로 켠 상태는 무료로 되돌림)
    if (!IS_REVIEW && (s.status === 'pro_active' || s.status === 'pro_past_due') &&
        s.source !== 'trial' && s.source !== 'license') return d;
    return s;
  }

  function persist() {
    lsSet(KEY, JSON.stringify(state));
  }

  function recordTransition(from, to, reason) {
    state.transitions.unshift({ at: iso(Date.now()), from: from, to: to, reason: reason || '' });
    if (state.transitions.length > 20) state.transitions.length = 20;
  }

  /** 시간 경과에 따른 자동 강등(만료).
   *  · pro_active  : periodEnd <= now → pro_expired
   *  · pro_past_due: graceEndsAt <= now → pro_expired
   *  변경이 있으면 true */
  function normalize(nowMs) {
    var now = nowMs || Date.now();
    var changed = false;
    if (state.status === 'pro_active' && !state.demo) {
      var pe = parseISO(state.periodEnd);
      if (pe !== null && now >= pe) {
        var from = state.status;
        state.status = 'pro_expired';
        state.updatedAt = iso(now);
        recordTransition(from, 'pro_expired', 'period_end 경과 자동 만료');
        changed = true;
      }
    } else if (state.status === 'pro_past_due') {
      var ge = parseISO(state.graceEndsAt);
      if (ge !== null && now >= ge) {
        var from2 = state.status;
        state.status = 'pro_expired';
        state.updatedAt = iso(now);
        recordTransition(from2, 'pro_expired', '유예기간 종료 자동 만료');
        changed = true;
      }
    }
    return changed;
  }

  function ensure() {
    if (!state) state = loadRaw();
    if (normalize()) persist();
    return state;
  }

  function get() {
    return ensure();
  }

  /** PRO 권한 보유 여부 — pro_active 이거나 유예기간 내 pro_past_due */
  function isPro() {
    var s = ensure();
    if (s.status === 'pro_active') return true;
    if (s.status === 'pro_past_due') {
      var ge = parseISO(s.graceEndsAt);
      return ge === null || Date.now() < ge;
    }
    return false;
  }

  function tick() {
    if (!state) state = loadRaw();
    var changed = normalize();
    if (changed) persist();
    return changed;
  }

  function statusLabel() {
    var s = ensure();
    return STATE_LABEL[s.status] || s.status;
  }

  function planLabel() {
    var s = ensure();
    return s.plan ? (PLAN_LABEL[s.plan] || s.plan) : '-';
  }

  /** 표준 웹훅 페이로드 적용 (동기 · 멱등)
   *  payload = { event_id, type, user_id, plan, status, period_start, period_end, grace_ends_at?, source? }
   *  return { applied, duplicate, state, error? } */
  function handleWebhook(payload) {
    ensure();
    var p = payload || {};
    if (!p.event_id || typeof p.event_id !== 'string') {
      return { applied: false, duplicate: false, error: 'event_id 누락', state: state };
    }
    if (state.processed[p.event_id]) {
      return { applied: false, duplicate: true, state: state };
    }
    var target = p.status;
    if (STATES.indexOf(target) === -1) {
      return { applied: false, duplicate: false, error: 'status 값이 표준 상태가 아닙니다: ' + target, state: state };
    }
    var from = state.status;

    if (target === 'pro_active') {
      state.status = 'pro_active';
      state.plan = p.plan || state.plan || 'pro_monthly';
      state.userId = p.user_id || state.userId || null;
      state.periodStart = p.period_start || iso(Date.now());
      state.periodEnd = p.period_end || addDaysISO(iso(Date.now()), 30);
      state.graceEndsAt = null;
      state.demo = false;
    } else if (target === 'pro_past_due') {
      state.status = 'pro_past_due';
      state.plan = p.plan || state.plan || 'pro_monthly';
      state.userId = p.user_id || state.userId || null;
      if (p.period_end) state.periodEnd = p.period_end;
      state.graceEndsAt = p.grace_ends_at || addDaysISO(state.periodEnd || iso(Date.now()), GRACE_DAYS);
      state.demo = false;
    } else if (target === 'pro_refunded') {
      state.status = 'pro_refunded';
      state.periodStart = p.period_start || state.periodStart;
      state.periodEnd = p.period_end || state.periodEnd;
      state.graceEndsAt = null;
      state.demo = false;
    } else if (target === 'pro_expired') {
      state.status = 'pro_expired';
      state.periodStart = p.period_start || state.periodStart;
      state.periodEnd = p.period_end || state.periodEnd;
      state.graceEndsAt = null;
      state.demo = false;
    } else {
      // free
      state.status = 'free';
      state.plan = null;
      state.demo = false;
      state.graceEndsAt = null;
    }

    state.source = p.source || 'webhook';
    state.userId = state.userId || p.user_id || null;
    state.updatedAt = iso(Date.now());
    state.lastEventId = p.event_id;
    state.lastEventType = p.type || null;
    state.processed[p.event_id] = { at: state.updatedAt, type: p.type || null, status: target };
    var keys = Object.keys(state.processed);
    if (keys.length > MAX_PROCESSED) {
      keys.sort(function (a, b) { return String(state.processed[a].at).localeCompare(String(state.processed[b].at)); });
      keys.slice(0, keys.length - MAX_PROCESSED).forEach(function (k) { delete state.processed[k]; });
    }
    if (from !== target) recordTransition(from, target, 'webhook ' + (p.type || ''));
    persist();
    return { applied: true, duplicate: false, state: state };
  }

  /** 검수용 시뮬레이션 — 실제 결제 아님. 표준 웹훅 페이로드를 만들어 handleWebhook에 태운다. */
  function buildSimPayload(kind, userId) {
    var now = iso(Date.now());
    var uid = userId || (state && state.userId) || 'local_reviewer';
    var base = { event_id: genEventId(), user_id: uid, plan: 'pro_monthly', source: 'simulation' };
    if (kind === 'approved') {
      return Object.assign(base, { type: 'payment.approved', status: 'pro_active', period_start: now, period_end: addDaysISO(now, 30) });
    }
    if (kind === 'renew_fail') {
      return Object.assign(base, { type: 'payment.failed', status: 'pro_past_due', period_start: state.periodStart || now, period_end: state.periodEnd || addDaysISO(now, 30), grace_ends_at: addDaysISO(now, GRACE_DAYS) });
    }
    if (kind === 'refund') {
      return Object.assign(base, { type: 'refund.completed', status: 'pro_refunded', period_start: state.periodStart || now, period_end: state.periodEnd || now });
    }
    if (kind === 'expire') {
      return Object.assign(base, { type: 'subscription.expired', status: 'pro_expired', period_start: state.periodStart || now, period_end: state.periodEnd || now });
    }
    // reset
    return Object.assign(base, { type: 'entitlement.reset', status: 'free', plan: null, period_start: null, period_end: null });
  }

  function simulate(kind) {
    ensure();
    var payload = buildSimPayload(kind);
    var res = handleWebhook(payload);
    res.payload = payload;
    return res;
  }

  /** 검수용 데모 PRO 토글 (실결제 아님 · 화면에 '검수용' 표시) */
  function enableDemo(days) {
    ensure();
    var now = iso(Date.now());
    var d = days || DEMO_DAYS;
    var from = state.status;
    state.status = 'pro_active';
    state.plan = 'demo';
    state.demo = true;
    state.source = 'demo';
    state.periodStart = now;
    state.periodEnd = addDaysISO(now, d);
    state.graceEndsAt = null;
    state.updatedAt = now;
    if (from !== 'pro_active') recordTransition(from, 'pro_active', '검수용 데모 PRO');
    persist();
    return state;
  }
  function disableDemo() {
    ensure();
    var from = state.status;
    state.status = 'free';
    state.plan = null;
    state.demo = false;
    state.source = 'demo_end';
    state.periodStart = null;
    state.periodEnd = null;
    state.graceEndsAt = null;
    state.updatedAt = iso(Date.now());
    if (from !== 'free') recordTransition(from, 'free', '검수용 데모 PRO 종료');
    persist();
    return state;
  }
  function reset() {
    state = defaultState();
    state.updatedAt = iso(Date.now());
    persist();
    return state;
  }

  /** 웹훅 서명 검증 재현 — HMAC-SHA256(secret, timestamp + "." + rawBody) → hex */
  function bytesToHex(buf) {
    var b = new Uint8Array(buf);
    var out = '';
    for (var i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, '0');
    return out;
  }
  function computeSignature(secret, timestamp, rawBody) {
    if (!global.crypto || !global.crypto.subtle) return Promise.reject(new Error('Web Crypto 미지원(HTTPS 필요)'));
    var enc = new TextEncoder();
    return global.crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      .then(function (key) {
        return global.crypto.subtle.sign('HMAC', key, enc.encode(String(timestamp) + '.' + String(rawBody)));
      })
      .then(bytesToHex);
  }
  function verifySignature(secret, timestamp, rawBody, signatureHex) {
    return computeSignature(secret, timestamp, rawBody).then(function (expected) {
      var a = String(expected);
      var b = String(signatureHex || '').replace(/^sha256=/, '').toLowerCase();
      if (a.length !== b.length) return false;
      var diff = 0;
      for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return diff === 0;
    });
  }

  /* ── 무료 체험 (기기당 1회 · 카드 등록 없음) ── */
  function trialUsed() { return !!lsGet(TRIAL_KEY); }
  function canStartTrial() {
    ensure();
    return !trialUsed() && !isPro() && state.source !== 'license';
  }
  function startTrial() {
    if (!canStartTrial()) return { ok: false, error: '무료 체험은 기기당 한 번만 사용할 수 있습니다.' };
    var now = iso(Date.now());
    if (!lsSet(TRIAL_KEY, now)) return { ok: false, error: '브라우저 저장소를 사용할 수 없어 체험을 시작하지 못했습니다.' };
    activate('trial', 'trial', now, addDaysISO(now, TRIAL_DAYS), '무료 체험 시작');
    return { ok: true, state: state };
  }
  function activate(plan, source, start, end, reason) {
    var from = state.status;
    state.status = 'pro_active';
    state.plan = plan;
    state.source = source;
    state.demo = false;
    state.periodStart = start;
    state.periodEnd = end;
    state.graceEndsAt = null;
    state.updatedAt = iso(Date.now());
    recordTransition(from, 'pro_active', reason);
    persist();
  }

  /* ── 이용권 코드: GJN1.<payload>.<서명> · ECDSA P-256 · 만료일은 발급 때 고정 ── */
  function b64uToBytes(t) {
    var bin = global.atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function verifyLicense(raw) {
    var BAD = '이용권 코드가 올바르지 않습니다. 받은 코드를 전체 복사해 붙여넣어 주세요.';
    var code = String(raw || '').replace(/\s+/g, '');
    var m = /^GJN1\.([\w-]+)\.([\w-]+)$/.exec(code);
    if (!m) return Promise.resolve({ ok: false, error: BAD });
    if (!global.crypto || !global.crypto.subtle) return Promise.resolve({ ok: false, unavailable: true, error: '이 브라우저에서는 코드를 확인할 수 없습니다. 크롬 최신 버전에서 열어 주세요.' });
    var alg = { name: 'ECDSA', namedCurve: 'P-256' };
    return global.crypto.subtle.importKey('jwk', LICENSE_PUBLIC_JWK, alg, false, ['verify']).then(function (key) {
      return global.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64uToBytes(m[2]), new TextEncoder().encode('GJN1.' + m[1]));
    }).then(function (valid) {
      if (!valid) return { ok: false, error: BAD };
      var p = JSON.parse(new TextDecoder().decode(b64uToBytes(m[1])));
      if (!p || !p.i || parseISO(p.s) === null || parseISO(p.e) === null) return { ok: false, error: BAD };
      return { ok: true, code: code, payload: p };
    }).catch(function () { return { ok: false, error: BAD }; });
  }
  function redeemLicense(raw) {
    return verifyLicense(raw).then(function (r) {
      if (!r.ok) return r;
      ensure();
      var end = parseISO(r.payload.e);
      if (end <= Date.now()) return { ok: false, error: '사용 기간이 끝난 이용권 코드입니다.' };
      if (state.source === 'license' && isPro() && end <= parseISO(state.periodEnd)) {
        return { ok: false, error: '이미 같거나 더 긴 이용권이 적용되어 있습니다.' };
      }
      state.licenseCode = r.code;
      state.lastEventId = r.payload.i;
      activate('pro_pass', 'license', r.payload.s, r.payload.e, '이용권 코드 적용');
      return { ok: true, state: state };
    });
  }
  /** 앱 시작 시 저장된 코드를 다시 검증 — 저장값만 바꿔 만든 이용권은 해제 */
  function recheckLicense() {
    ensure();
    if (state.source !== 'license' || state.status !== 'pro_active') return Promise.resolve(false);
    return verifyLicense(state.licenseCode).then(function (r) {
      if (r.unavailable) return false;
      if (r.ok && r.payload.e === state.periodEnd) return false;
      reset();
      return true;
    });
  }

  /** 무료 3건 초과 보존 규칙: 저장 순서 index가 3 이상이면 무료에서 읽기 전용 */
  function accessForIndex(index, freeLimit) {
    var limit = typeof freeLimit === 'number' ? freeLimit : 3;
    if (isPro()) return 'edit';
    return index < limit ? 'edit' : 'readonly';
  }

  var API = {
    KEY: KEY,
    GRACE_DAYS: GRACE_DAYS,
    DEMO_DAYS: DEMO_DAYS,
    STATES: STATES,
    STATE_LABEL: STATE_LABEL,
    get: get,
    isPro: isPro,
    tick: tick,
    statusLabel: statusLabel,
    planLabel: planLabel,
    IS_REVIEW: IS_REVIEW,
    TRIAL_DAYS: TRIAL_DAYS,
    PRICE_LABEL: PRICE_LABEL,
    PURCHASE_URL: PURCHASE_URL,
    canStartTrial: canStartTrial,
    startTrial: startTrial,
    redeemLicense: redeemLicense,
    recheckLicense: recheckLicense,
    computeSignature: computeSignature,
    verifySignature: verifySignature,
    accessForIndex: accessForIndex
  };
  if (IS_REVIEW) {
    API.handleWebhook = handleWebhook;
    API.buildSimPayload = buildSimPayload;
    API.simulate = simulate;
    API.enableDemo = enableDemo;
    API.disableDemo = disableDemo;
    API.reset = reset;
    /** 테스트·검수용 시간 이동(저장된 시각을 과거로) — 실제 시계는 건드리지 않음 */
    API.__setStateForTest = function (patch) {
      ensure();
      Object.keys(patch || {}).forEach(function (k) { state[k] = patch[k]; });
      persist();
      return state;
    };
  }

  global.GJN_ENTITLEMENT = API;
})(typeof window !== 'undefined' ? window : this);
