/* 공정노트 PWA v2 — 화면·상태·이벤트 (Vanilla JS · 외부 요청 0건)
 * 무료: 견적서 작성/수정 · 공종·품목 선택 · 자동계산 · 부가세 3모드 · 고객용 PDF/공유 · 저장 3건 · 3분 빠른 견적 · 계정/백업
 * PRO(이용권 활성 시 실제 작동): 무제한 저장(검색·필터·정렬·복제) / 원가·순이익 분석 /
 *   공종별 자동 견적 / 계약서·하자보증서 / 고객·현장·공정사진 관리 / 업체 로고·브랜드 적용
 * 이용권 상태 머신: js/entitlement.js · 계정/동기화 어댑터: js/account.js · 백업/복구: js/backup.js
 */
(function () {
  'use strict';

  var CALC = window.GJN_CALC;
  var STORE = window.GJN_STORE;
  var MASTER = window.GJN_MASTER;
  var ENT = window.GJN_ENTITLEMENT;
  var ACCT = window.GJN_ACCOUNT;
  var BACKUP = window.GJN_BACKUP;
  var FREE_LIMIT = 3;

  var MASTER_BY_ID = {};
  MASTER.items.forEach(function (m) { MASTER_BY_ID[m.id] = m; });

  var ICON = {
    lock: '<svg class="lock-ico" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="4" y="9" width="12" height="8.5" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M6.8 9V6.6a3.2 3.2 0 016.4 0V9" stroke="currentColor" stroke-width="1.7"/></svg>',
    search: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor" stroke-width="1.7"/><path d="M13.2 13.2L17 17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'
  };

  var PRO_FEATURES = [
    { key: 'unlimited', num: '01', title: '무제한 저장', desc: '견적서를 3건 제한 없이 저장하고 검색·필터·정렬·복제합니다.', lock: '무제한 저장 사용하기' },
    { key: 'profit', num: '02', title: '원가·순이익 분석', desc: '품목별 원가를 입력해 예상 원가·순이익·마진율·손익분기를 확인합니다.', lock: '원가·순이익 분석 사용하기' },
    { key: 'presets', num: '03', title: '공종별 자동 견적', desc: '욕실·주방·부분 인테리어 프리셋으로 면적에 맞춰 품목을 자동 구성합니다.', lock: '프리셋 견적 적용하기' },
    { key: 'contract', num: '04', title: '계약서·하자보증서 생성', desc: '현재 견적의 고객명·금액으로 계약서 요약과 하자보증서를 만들어 PDF로 인쇄합니다.', lock: '계약서 저장하기' },
    { key: 'field', num: '05', title: '고객·현장·공정사진 관리', desc: '고객·현장 상태와 시공 전·중·후 공정사진을 이 기기에 정리합니다.', lock: '현장 관리 시작하기' },
    { key: 'brand', num: '06', title: '업체 로고 및 브랜드 적용', desc: '내 상호·로고·연락처·컬러를 고객용 견적서·계약서·보증서에 적용합니다.', lock: '내 견적서에 브랜드 적용하기' }
  ];
  var PRO_BY_KEY = {};
  PRO_FEATURES.forEach(function (f) { PRO_BY_KEY[f.key] = f; });

  var PRESETS = [
    { key: 'bath_single', mark: '1', name: '욕실 단품 교체', desc: '욕실 1칸 · 철거~타일·도기·수전 기본 구성', defArea: 3.3, fixtures: true },
    { key: 'bath_full', mark: '2', name: '욕실 전체 600각', desc: '욕실 2칸 · 600×600 포세린 바닥 포함 전체', defArea: 6.6, fixtures: true },
    { key: 'kitchen_tile', mark: '3', name: '주방·타일', desc: '주방 벽·거실 바닥 타일 + 설비', defArea: 19.8, fixtures: false },
    { key: 'partial', mark: '4', name: '부분 인테리어', desc: '목공·전기·설비·도배·바닥 부분 공사', defArea: 33.0, fixtures: false }
  ];
  var PRESET_BY_KEY = {};
  PRESETS.forEach(function (p) { PRESET_BY_KEY[p.key] = p; });

  var QUICK_PRESETS = ['bath_single', 'bath_full', 'kitchen_tile'];
  var BRAND_COLORS = ['#1D4ED8', '#0B7A57', '#0F172A', '#C2410C', '#6D28D9'];
  var EXAMPLE_COST_RATE = 0.65;
  var SQM_PER_PYEONG = 3.3058;
  var FIELD_STAGES = [
    { key: 'before', label: '시공 전' },
    { key: 'during', label: '시공 중' },
    { key: 'after', label: '시공 후' }
  ];
  var FIELD_STATUS = ['상담', '실측', '시공중', '완료'];

  var state = {
    ids: [],
    quotes: {},
    draft: null,
    draftMeta: null,
    activeId: null,
    previewId: null,
    route: 'list',
    proKey: null,
    lastRouteKey: '',
    picker: { category: '전체', query: '', addedCount: 0, addedIds: {} },
    pro: {
      preset: 'bath_single',
      area: 3.3,
      fixtures: true,
      brand: clone(STORE.BRAND_DEFAULT)
    },
    list: { query: '', filter: 'all', sort: 'recent' },
    ent: null,
    account: null,
    acct: { mode: 'signin', error: '', info: '', resetCode: null, resetEmail: null },
    backup: { encrypt: false, mode: 'merge', error: '', info: '', needPassword: false, lastFile: '', pending: null },
    field: { selectedSiteId: null, stage: 'before', photos: [], loaded: false },
    printDoc: null,
    sheet: null,
    modal: null,
    installPrompt: null
  };

  /* ───────────────────────── 공통 유틸 ───────────────────────── */
  function $(id) { return document.getElementById(id); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function won(n) { return CALC.formatWon(n); }
  function comma(n) { return CALC.comma(n); }
  function setText(id, text) { var el = $(id); if (el) el.textContent = text; }
  function safeColor(c) { return /^#[0-9A-Fa-f]{6}$/.test(c || '') ? c : '#1D4ED8'; }
  function fmtDT(isoStr) {
    if (!isoStr) return '-';
    var d = new Date(isoStr);
    if (!isFinite(d.getTime())) return String(isoStr);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtD(isoStr) {
    if (!isoStr) return '-';
    var d = new Date(isoStr);
    if (!isFinite(d.getTime())) return String(isoStr);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function ratioInputValue(r) {
    var v = Math.round((Number(r) || 0) * 10000) / 100;
    return String(v);
  }

  function validUntilOf(meta) {
    if (!meta || !meta.date) return '';
    return STORE.addDaysISO(meta.date, CALC.toNum(meta.validDays, 0));
  }

  /* ───────────────────────── 이용권(Entitlement) 헬퍼 ───────────────────────── */
  function isPro() { return ENT.isPro(); }

  function trialBtnHtml(testid) {
    return ENT.canStartTrial()
      ? '<button type="button" class="btn primary block" data-action="start-trial" data-testid="' + testid + '">' + ENT.TRIAL_DAYS + '일 무료 체험 시작</button>' : '';
  }

  function quoteIndex(id) { return state.ids.indexOf(id); }
  function isQuoteLocked(id) { return !isPro() && quoteIndex(id) >= FREE_LIMIT; }

  function activeBrand() {
    if (isPro()) return STORE.loadBrand();
    return STORE.normalizeBrand(STORE.BRAND_DEFAULT);
  }

  function updateEntBadge() {
    var badge = $('ab-ent-badge');
    if (!badge) return;
    var s = state.ent || ENT.get();
    if (isPro()) {
      badge.hidden = false;
      badge.textContent = s.demo ? 'PRO · 검수용' : (s.plan === 'trial' ? 'PRO 체험' : 'PRO');
      badge.className = 'ab-ent on' + (s.demo ? ' demo' : '');
    } else {
      badge.hidden = true;
    }
  }

  /* ───────────────────────── 저장소 ───────────────────────── */
  function persistDraft() {
    if (state.draft && state.draftMeta) {
      STORE.saveDraft({ quote: state.draft, meta: state.draftMeta });
    } else {
      STORE.clearDraft();
    }
  }

  function ensureDataSeeded() {
    var ids = STORE.loadIds();
    if (ids === null) {
      var sample = STORE.createSampleQuote();
      STORE.saveQuote(sample);
      STORE.saveIds([sample.id]);
    }
  }

  function loadQuoteIntoDraft(id) {
    var q = state.quotes[id];
    if (!q) return false;
    state.draft = clone(q);
    state.draftMeta = { mode: 'edit', id: id };
    state.activeId = id;
    STORE.saveActive(id);
    persistDraft();
    return true;
  }

  function workingQuote() {
    if (state.draft) return state.draft;
    if (state.activeId && state.quotes[state.activeId]) return state.quotes[state.activeId];
    return null;
  }

  /** 미리보기 대상 — previewId(읽기 전용 보존본 포함) 우선, 없으면 작성 중 견적 */
  function previewQuote() {
    if (state.previewId && state.quotes[state.previewId]) {
      if (state.draft && state.draftMeta && state.draftMeta.id === state.previewId) return state.draft;
      return state.quotes[state.previewId];
    }
    return workingQuote();
  }

  function isDraftDirty() {
    if (!state.draft || !state.draftMeta) return false;
    if (state.draftMeta.mode === 'new') return true;
    var saved = state.quotes[state.draftMeta.id];
    if (!saved) return true;
    return JSON.stringify(saved) !== JSON.stringify(state.draft);
  }

  function findItem(itemId) {
    if (!state.draft) return null;
    for (var i = 0; i < state.draft.sections.length; i++) {
      var sec = state.draft.sections[i];
      for (var j = 0; j < sec.items.length; j++) {
        if (sec.items[j].id === itemId) return sec.items[j];
      }
    }
    return null;
  }

  function addItemToDraft(item) {
    var d = state.draft;
    if (!d) return;
    var cat = item.category || '기타';
    var sec = null;
    for (var i = 0; i < d.sections.length; i++) {
      if (d.sections[i].name === cat) { sec = d.sections[i]; break; }
    }
    if (!sec) { sec = { name: cat, items: [] }; d.sections.push(sec); }
    sec.items.push(item);
  }

  /** 이미 저장된 견적을 편집 중이면 즉시 저장본에도 반영 (PRO 도구의 자동 저장) */
  function softSaveWorking() {
    if (!state.draft) return;
    persistDraft();
    if (state.draftMeta && state.draftMeta.mode === 'edit' && state.draftMeta.id) {
      var id = state.draftMeta.id;
      if (!state.quotes[id] || isQuoteLocked(id)) return;
      var q = clone(state.draft);
      q.id = id;
      q.updatedAt = new Date().toISOString();
      state.quotes[id] = q;
      STORE.saveQuote(q);
    }
  }

  function reloadAllData() {
    ensureDataSeeded();
    state.ids = STORE.loadIds() || [];
    state.quotes = {};
    state.ids.forEach(function (id) {
      var q = STORE.loadQuote(id);
      if (q) state.quotes[id] = q;
    });

    state.activeId = STORE.loadActive();
    if (!state.activeId || !state.quotes[state.activeId]) state.activeId = state.ids[0] || null;

    state.draft = null;
    state.draftMeta = null;
    state.previewId = null;
    var saved = STORE.loadDraft();
    if (saved && saved.quote && saved.meta) {
      if (saved.meta.mode === 'new' || (saved.meta.id && state.quotes[saved.meta.id])) {
        state.draft = saved.quote;
        state.draftMeta = saved.meta;
      }
    }
    if (!state.draft && state.activeId) loadQuoteIntoDraft(state.activeId);

    state.pro.brand = STORE.loadBrand();
    state.list = { query: '', filter: 'all', sort: 'recent' };
    state.field.selectedSiteId = null;
    state.field.stage = 'before';
    state.field.photos = [];
    state.field.loaded = false;
    if (!$('view-pro').hidden && state.proKey === 'field') loadFieldPhotos();
  }

  function applySessionUser(user) {
    state.account = user || null;
    STORE.setNamespace(user ? ACCT.namespaceOf(user.userId) : null);
    reloadAllData();
  }

  /* ───────────────────────── 라우팅 ───────────────────────── */
  function parseHash() {
    var h = location.hash || '#/list';
    if (h.indexOf('#/pro/') === 0) return { view: 'pro', proKey: decodeURIComponent(h.slice(6)) };
    if (h === '#/edit') return { view: 'edit', proKey: null };
    if (h === '#/preview') return { view: 'preview', proKey: null };
    if (h === '#/pro') return { view: 'pro', proKey: null };
    if (h === '#/account') return { view: 'account', proKey: null };
    return { view: 'list', proKey: null };
  }

  function navigate(hash) {
    if (location.hash === hash) {
      render();
    } else {
      location.hash = hash;
    }
  }

  function render() {
    state.ent = ENT.get();
    var r = parseHash();
    state.route = r.view;
    state.proKey = r.proKey || null;
    var views = { list: $('view-list'), edit: $('view-edit'), preview: $('view-preview'), pro: $('view-pro'), account: $('view-account') };
    Object.keys(views).forEach(function (k) {
      if (views[k]) views[k].hidden = (k !== r.view);
    });
    document.body.classList.toggle('route-edit', r.view === 'edit');
    if (r.view === 'list') renderList();
    else if (r.view === 'edit') renderEditor();
    else if (r.view === 'preview') renderPreview();
    else if (r.view === 'account') renderAccount();
    else renderPro();
    updateTabbar(r.view);
    updateEntBadge();
    renderSheet();
    renderModal();

    var routeKey = r.view + '|' + (r.proKey || '');
    if (routeKey !== state.lastRouteKey) {
      state.lastRouteKey = routeKey;
      window.scrollTo(0, 0);
    }
  }

  function updateTabbar(view) {
    var tabs = document.querySelectorAll('.tabbar [data-nav]');
    Array.prototype.forEach.call(tabs, function (b) {
      b.classList.toggle('on', b.dataset.nav === view);
      if (b.dataset.nav === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var badge = $('tb-slot-badge');
    if (badge) {
      badge.textContent = String(state.ids.length);
      badge.hidden = false;
    }
  }

  /* ───────────────────────── 프리셋 구성 (3분 빠른 견적 · PRO 자동 견적 공용) ───────────────────────── */
  function presetSpecs(key, areaInput, fixtures) {
    var def = PRESET_BY_KEY[key] || PRESETS[0];
    var area = CALC.toNum(areaInput, def.defArea);
    if (area <= 0) area = def.defArea;
    var fix = fixtures !== false;
    var r1 = function (v) { return String(Math.round(v * 10) / 10); };
    var list = [];
    function add(id, qty) { if (MASTER_BY_ID[id]) list.push({ id: id, qty: typeof qty === 'number' ? r1(qty) : qty }); }

    if (key === 'bath_single' || key === 'bath_full') {
      var rooms = key === 'bath_full' ? 2 : 1;
      add('m01', rooms);
      add('m06', rooms);
      add('m05', area + rooms * 0.7);
      add('m07', area * 3.2);
      if (key === 'bath_full') add('m10', area * 1.0);   // 600×600 포세린 바닥
      else add('m08', area * 1.0);
      add('m09', area * 4.2);
      if (fix) { add('m12', rooms); add('m13', rooms); add('m14', rooms); }
      add('m15', area * 0.8);
      add('m16', rooms);
      add('m17', rooms);
      add('m18', rooms);
      add('m20', rooms);
      add('m21', rooms);
      add('m24', rooms);
      add('m25', 1);
    } else if (key === 'kitchen_tile') {
      add('m03', 1);
      add('m04', 1);
      add('m11', area * 1.2);
      add('m10', area * 0.8);
      add('m09', area * 2.0);
      add('m06', 2);
      add('m33', 1);
      add('m31', 2);
      add('m30', 1);
      add('m27', 1);
      add('m25', 1);
      add('m22', 1);
      add('m23', 1);
    } else {
      add('m03', 1);
      add('m04', 1);
      add('m28', area * 0.4);
      add('m29', 1);
      add('m30', 1);
      add('m31', 2);
      add('m32', 1);
      add('m10', area * 0.9);
      add('m09', area * 0.9);
      add('m34', area * 2.4);
      add('m35', area * 2.4);
      add('m36', area * 0.8);
      add('m37', area * 0.8);
      add('m19', 1);
      add('m22', 1);
      add('m23', 1);
      add('m26', 1);
      add('m27', 1);
    }
    return list;
  }

  function buildPresetQuote(key, area, fixtures) {
    var specs = presetSpecs(key, area, fixtures);
    var sections = [];
    var byCat = {};
    specs.forEach(function (s) {
      var m = MASTER_BY_ID[s.id];
      if (!m) return;
      var it = STORE.itemFromMaster(m);
      it.qty = s.qty;
      if (!byCat[m.category]) { byCat[m.category] = { name: m.category, items: [] }; sections.push(byCat[m.category]); }
      byCat[m.category].items.push(it);
    });
    var q = STORE.createEmptyQuote();
    q.sections = sections;
    var src = workingQuote();
    if (src && src.meta) {
      q.meta.marginRate = src.meta.marginRate;
      q.meta.vatMode = src.meta.vatMode;
    }
    return q;
  }

  function presetTempQuote() {
    var tq = buildPresetQuote(state.pro.preset, state.pro.area, state.pro.fixtures);
    return { meta: tq.meta, sections: tq.sections };
  }

  /* ───────────────────────── 화면 1 · 견적함 ───────────────────────── */
  function listEntries() {
    return state.ids.map(function (id, i) { return { id: id, q: state.quotes[id], index: i }; })
      .filter(function (x) { return !!x.q; });
  }

  function quickStartHtml() {
    var btns = QUICK_PRESETS.map(function (key) {
      var def = PRESET_BY_KEY[key];
      var tq = buildPresetQuote(key, def.defArea, def.fixtures);
      var c = CALC.compute(tq);
      return '<button type="button" class="quick-btn" data-action="quick-start" data-key="' + key + '" data-testid="quick-start-' + key + '">' +
        '<span class="qb-mark">' + def.mark + '</span>' +
        '<span class="qb-body"><b>' + esc(def.name) + '</b>' +
        '<span class="qb-meta">' + c.itemCount + '품목 · 예상 ' + comma(c.total) + '원~</span></span>' +
        '<span class="qb-go">시작 ›</span>' +
      '</button>';
    }).join('');
    return '' +
      '<section class="card card-pad quick-start" data-testid="quick-start">' +
        '<div class="card-title">3분 빠른 견적 시작 <span class="pill blue">프리셋 원탭</span></div>' +
        '<p class="card-desc">누르면 품목이 자동으로 채워집니다 — <b>1. 현장 → 2. 품목 → 3. 고객 공유</b></p>' +
        '<div class="quick-list">' + btns + '</div>' +
        '<div class="note-box">예시 단가 기준이며, 현장에서 수량·단가만 고치면 됩니다.</div>' +
      '</section>';
  }

  function listToolbarHtml() {
    if (!isPro()) {
      return '<section class="card card-pad list-toolbar locked" data-testid="list-toolbar">' +
        '<div class="card-title">견적서 검색 · 필터 · 정렬 <span class="pill pro">PRO</span></div>' +
        '<p class="card-desc">저장한 견적서를 현장명·고객명으로 검색하고, 부가세·금액·현장명 순으로 정리합니다.</p>' +
        '<div class="form-foot"><button type="button" class="btn locked block" data-action="pro-lock" data-feature="검색 · 필터 · 정렬" data-testid="toolbar-lock-btn">' + ICON.lock + '<span>PRO 기능으로 열기</span></button></div>' +
      '</section>';
    }
    var filters = [['all', '전체'], ['exclusive', '부가세 별도'], ['inclusive', '부가세 포함'], ['none', '부가세 미적용'], ['sample', '예시 샘플']];
    var sorts = [['recent', '최신순'], ['oldest', '오래된순'], ['total_desc', '금액 높은순'], ['total_asc', '금액 낮은순'], ['name', '현장명순']];
    return '<section class="card card-pad list-toolbar" data-testid="list-toolbar">' +
      '<div class="card-title">견적서 검색 · 필터 · 정렬 <span class="pill green">PRO 작동</span></div>' +
      '<div class="search-wrap">' + ICON.search + '<input class="input" data-role="list-query" data-testid="list-query" type="search" inputmode="search" placeholder="현장명·고객명·주소 검색" autocomplete="off" value="' + esc(state.list.query) + '"></div>' +
      '<div class="toolbar-row">' +
        '<select class="input" data-role="list-filter" data-testid="list-filter" aria-label="부가세 필터">' +
          filters.map(function (f) { return '<option value="' + f[0] + '"' + (state.list.filter === f[0] ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('') +
        '</select>' +
        '<select class="input" data-role="list-sort" data-testid="list-sort" aria-label="정렬">' +
          sorts.map(function (s) { return '<option value="' + s[0] + '"' + (state.list.sort === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') +
        '</select>' +
      '</div>' +
    '</section>';
  }

  function renderList() {
    var view = $('view-list');
    var pro = isPro();
    var count = state.ids.length;
    var full = !pro && count >= FREE_LIMIT;

    var slots = '';
    for (var i = 0; i < 3; i++) slots += '<span class="' + (i < count ? 'on' : '') + '"></span>';

    var cards = state.ids.map(function (id, idx) {
      var q = state.quotes[id];
      if (!q) return '';
      var c = CALC.compute(q);
      var meta = q.meta || {};
      var locked = !pro && idx >= FREE_LIMIT;
      var vatLabel = meta.vatMode === 'inclusive' ? '부가세 포함' : (meta.vatMode === 'none' ? '부가세 미적용' : '부가세 별도');
      var vatCls = meta.vatMode === 'inclusive' ? 'green' : (meta.vatMode === 'none' ? 'grey' : 'blue');
      return '' +
        '<article class="card quote-card' + (locked ? ' readonly-card' : '') + '" data-quote-card="' + esc(id) + '" data-testid="quote-card-' + esc(id) + '"' +
          ' data-search="' + esc(((meta.siteName || '') + ' ' + (meta.customer || '') + ' ' + (meta.phone || '') + ' ' + (meta.address || '')).toLowerCase()) + '"' +
          ' data-vat="' + esc(meta.vatMode || 'exclusive') + '" data-sample="' + (q.isSample ? '1' : '0') + '"' +
          ' data-total="' + c.total + '" data-updated="' + esc(q.updatedAt || q.createdAt || '') + '" data-name="' + esc(meta.siteName || '') + '" data-index="' + idx + '">' +
          '<div class="qc-top">' +
            '<div style="min-width:0">' +
              '<div class="qc-site">' + esc(meta.siteName || '(현장명 없음)') + '</div>' +
              '<div class="qc-meta">' + esc(meta.customer || '고객 미입력') + ' · ' + esc(meta.date || '-') + ' · 품목 ' + c.itemCount + '건</div>' +
              '<div class="qc-tags">' +
                (q.isSample ? '<span class="pill amber">예시 샘플</span>' : '<span class="pill grey">내 견적</span>') +
                '<span class="pill ' + vatCls + '">' + vatLabel + '</span>' +
                '<span class="pill grey">' + esc(meta.date ? ('유효 ~' + validUntilOf(meta)) : '-') + '</span>' +
                (locked ? '<span class="pill red" data-testid="readonly-badge-' + esc(id) + '">읽기 전용 보존</span>' : '') +
              '</div>' +
            '</div>' +
            '<div class="qc-amount"><div class="k">총 청구금액</div><div class="v num" data-role="qc-total">' + won(c.total) + '</div></div>' +
          '</div>' +
          (locked ? '<div class="readonly-note">무료 한도(3건) 초과 보존본입니다 — 데이터는 지워지지 않았고, 편집·복제는 PRO에서 다시 열립니다. 고객용 PDF 보기·삭제는 가능합니다.</div>' : '') +
          '<div class="qc-actions">' +
            '<button type="button" class="btn soft" data-action="edit-quote" data-id="' + esc(id) + '">' + (locked ? '편집 잠금' : '편집') + '</button>' +
            '<button type="button" class="btn" data-action="preview-quote" data-id="' + esc(id) + '">고객용 PDF</button>' +
            '<button type="button" class="btn" data-action="duplicate-quote" data-id="' + esc(id) + '">복제</button>' +
            '<button type="button" class="btn danger" data-action="delete-quote" data-id="' + esc(id) + '">삭제</button>' +
          '</div>' +
        '</article>';
    }).join('');

    var draftBanner = '';
    if (state.draft && state.draftMeta && state.draftMeta.mode === 'new') {
      var dq = state.draft;
      draftBanner = '<section class="card card-pad" data-testid="draft-banner" style="margin-top:10px">' +
        '<div class="card-title">작성 중인 새 견적 (아직 저장 전)</div>' +
        '<p class="card-desc">' + esc(dq.meta.siteName || '(현장명 없음)') + ' · 품목 ' + CALC.compute(dq).itemCount + '건</p>' +
        '<div class="btn-row" style="margin-top:9px">' +
          '<button type="button" class="btn primary" data-action="resume-draft">이어서 작성</button>' +
          '<button type="button" class="btn danger" data-action="discard-draft">초안 버리기</button>' +
        '</div></section>';
    }

    var listBlock = count
      ? '<div class="sec-block" data-testid="quote-list">' + cards + '<div class="card empty-box" data-testid="list-empty" hidden><b>조건에 맞는 견적서가 없습니다</b>검색어나 필터를 바꿔 보세요.</div></div>'
      : '<section class="card empty-box" data-testid="quote-list"><b>저장된 견적서가 없습니다</b>새 견적 작성을 눌러 첫 견적서를 만들어 보세요.</section>';

    view.innerHTML = '' +
      '<div class="view-head">' +
        '<div><div class="kicker">공정노트 · 모바일 견적서</div><h1>견적함</h1><div class="sub">견적서는 이 기기에만 저장됩니다 (서버 전송 0건)</div></div>' +
      '</div>' +
      quickStartHtml() +
      '<section class="card card-pad" data-testid="slot-card">' +
        '<div class="slot-bar">' +
          '<div class="slot-meter" aria-hidden="true">' + slots + '</div>' +
          '<span class="slot-count" data-testid="slot-count">' + (pro ? ('저장 ' + count + '건 · PRO') : ('저장 ' + count + '/3')) + '</span>' +
        '</div>' +
        '<div class="slot-bar" style="margin-top:8px">' +
          '<span class="pill ' + (pro ? 'green' : (full ? 'amber' : 'blue')) + '">' +
            (pro ? (state.ent.demo ? 'PRO 활성 (검수용 데모) · 무제한 저장' : (state.ent.plan === 'trial' ? 'PRO 무료 체험 중 · 무제한 저장' : 'PRO 활성 · 무제한 저장')) :
              (full ? '무료 슬롯 가득 참 · 4건 이상은 PRO' : '무료 저장 ' + count + '/3 · ' + (FREE_LIMIT - count) + '건 더 저장 가능')) +
          '</span>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block big" data-action="new-quote" data-testid="new-quote-btn">＋ 새 견적 작성' + (full ? ' (PRO 잠금)' : '') + '</button></div>' +
      '</section>' +
      draftBanner +
      listToolbarHtml() +
      listBlock +
      '<section class="card card-pad" style="margin-top:10px" data-testid="free-pro-info">' +
        '<div class="card-title">무료 · PRO 기능 안내</div>' +
        '<p class="card-desc"><b>무료</b> — 견적서 작성·수정 / 공종·품목 선택 / 수량·단가 자동계산 / 부가세 별도·포함·미적용 / 고객용 PDF·공유 / 3분 빠른 견적 / 저장 3건 / 계정·백업</p>' +
        '<p class="card-desc" style="margin-top:5px"><b>PRO</b> — 무제한 저장·검색·정렬 / 원가·순이익 분석 / 공종별 자동 견적 / 계약서·하자보증서 / 고객·현장·공정사진 / 업체 로고·브랜드</p>' +
        '<div class="note-box">단가는 기존 공정노트 엑셀 단가마스터 41개 품목의 <b>가상 예시 단가</b>입니다. 실제 시장 가격을 보증하지 않습니다.</div>' +
      '</section>';

    if (pro) applyListFilterDom();
  }

  /** PRO: 검색·필터·정렬을 카드 DOM에 즉시 적용 (입력 중 포커스 유지) */
  function applyListFilterDom() {
    var box = document.querySelector('[data-testid="quote-list"]');
    if (!box) return;
    var cards = Array.prototype.slice.call(box.querySelectorAll('[data-quote-card]'));
    var empty = $('list-empty');
    if (!isPro()) { cards.forEach(function (c) { c.hidden = false; }); if (empty) empty.hidden = true; return; }
    var term = (state.list.query || '').trim().toLowerCase();
    var filter = state.list.filter || 'all';
    var sort = state.list.sort || 'recent';

    var visible = cards.filter(function (c) {
      if (term && (c.dataset.search || '').indexOf(term) === -1) return false;
      if (filter === 'sample') return c.dataset.sample === '1';
      if (filter !== 'all') return c.dataset.vat === filter;
      return true;
    });

    visible.sort(function (a, b) {
      if (sort === 'recent') return String(b.dataset.updated).localeCompare(String(a.dataset.updated));
      if (sort === 'oldest') return String(a.dataset.updated).localeCompare(String(b.dataset.updated));
      if (sort === 'total_desc') return Number(b.dataset.total) - Number(a.dataset.total);
      if (sort === 'total_asc') return Number(a.dataset.total) - Number(b.dataset.total);
      if (sort === 'name') return String(a.dataset.name).localeCompare(String(b.dataset.name), 'ko');
      return 0;
    });

    cards.forEach(function (c) { c.hidden = true; });
    visible.forEach(function (c) { c.hidden = false; box.insertBefore(c, empty || null); });
    if (empty) empty.hidden = visible.length > 0;
  }

  /* ───────────────────────── 화면 2 · 작성(편집) ───────────────────────── */
  function sectionsHtml(calc) {
    var out = '';
    var n = 0;
    calc.sections.forEach(function (sec, si) {
      out += '<div class="sec-block" data-sec-index="' + si + '" data-sec-name="' + esc(sec.name) + '">' +
        '<div class="sec-head"><div class="sec-name">' + esc(sec.name) + ' <span class="cnt">' + sec.count + '품목</span></div>' +
        '<div class="sec-sub"><small>소계</small><span class="num" data-role="sec-subtotal">' + comma(sec.subtotal) + '</span>원</div></div>';
      sec.items.forEach(function (x, ii) {
        n += 1;
        var it = x.item;
        var baseHint = (it.basePrice !== null && it.basePrice !== undefined) ? ('기준 ' + comma(it.basePrice)) : '기준 단가 없음';
        var subline = [it.spec, it.unit].filter(function (s) { return s; }).join(' · ') + (it.masterId ? '' : ' · 직접 품목');
        var dv = (it.directPrice === null || it.directPrice === undefined) ? '' : String(it.directPrice);
        out += '' +
          '<div class="item-card" data-item-id="' + esc(it.id) + '" data-sec-index="' + si + '" data-testid="item-' + esc(it.id) + '">' +
            '<div class="ic-top">' +
              '<span class="ic-idx">' + n + '</span>' +
              '<div class="ic-name"><b>' + esc(it.name) + '</b><span>' + esc(subline) + '</span></div>' +
              '<div class="ic-amt num"><small>공급가액</small><span data-role="line-amt">' + comma(x.amount) + '</span></div>' +
            '</div>' +
            '<div class="ic-grid">' +
              '<div class="field"><label>수량 <span class="hint">' + esc(it.unit || '') + '</span></label>' +
                '<div class="stepper">' +
                  '<button type="button" data-action="qty-step" data-step="-1" aria-label="수량 감소">−</button>' +
                  '<input data-role="qty" inputmode="decimal" value="' + esc(String(it.qty)) + '" aria-label="' + esc(it.name) + ' 수량">' +
                  '<button type="button" data-action="qty-step" data-step="1" aria-label="수량 증가">+</button>' +
                '</div></div>' +
              '<div class="field"><label>단가 <span class="hint" data-role="base-hint">' + esc(baseHint) + '</span></label>' +
                '<input class="input ' + (x.directApplied ? 'override' : '') + '" data-role="direct" inputmode="decimal" placeholder="' + ((it.basePrice !== null && it.basePrice !== undefined) ? '기준 단가 사용' : '단가 입력') + '" value="' + esc(dv) + '" aria-label="' + esc(it.name) + ' 직접 입력 단가"></div>' +
            '</div>' +
            '<div class="applied-line ' + (x.directApplied ? 'overridden' : '') + '" data-role="applied-line">' +
              '<span>적용 단가 <b class="num" data-role="applied">' + comma(x.applied) + '</b>원</span>' +
              '<span data-role="applied-mode">' + (x.directApplied ? '직접 입력 단가 적용' : '기준 단가 적용') + '</span>' +
            '</div>' +
            '<div class="ic-bottom">' +
              '<input class="ic-note" data-role="note" placeholder="품목 메모 (고객용 미표시)" value="' + esc(it.note || '') + '" aria-label="품목 메모">' +
              '<div class="ic-acts">' +
                '<button type="button" data-action="move-item" data-dir="-1" ' + (ii === 0 ? 'disabled' : '') + ' aria-label="위로 이동">↑</button>' +
                '<button type="button" data-action="move-item" data-dir="1" ' + (ii === sec.items.length - 1 ? 'disabled' : '') + ' aria-label="아래로 이동">↓</button>' +
                '<button type="button" class="del" data-action="delete-item" aria-label="품목 삭제">삭제</button>' +
              '</div>' +
            '</div>' +
          '</div>';
      });
      out += '</div>';
    });
    return out || '<div class="card empty-box" data-testid="items-empty"><b>품목이 없습니다</b>아래 [＋ 품목 추가]를 눌러 공종·품목을 선택하세요.</div>';
  }

  function vatNoteText(mode) {
    if (mode === 'inclusive') return '부가세 포함 — 단가·합계가 부가세 포함 금액입니다. 합계에서 부가세를 역산해 공급가액과 분리합니다.';
    if (mode === 'none') return '부가세 미적용 — 부가세 0원으로 계산합니다.';
    return '부가세 별도 — 공급가액 합계(C)에 10%를 더해 총 청구금액을 계산합니다.';
  }

  function editorStepsHtml(q, calc) {
    var s1 = !!String((q.meta && q.meta.siteName) || '').trim();
    var s2 = calc.itemCount > 0;
    var s3 = s1 && s2;
    function chip(i, label, cls) {
      return '<span class="step-chip ' + cls + '" id="step-' + i + '" data-testid="step-' + i + '"><i>' + i + '</i>' + label + '</span>';
    }
    return '<div class="step-indicator" data-testid="step-indicator" aria-label="견적 진행 단계">' +
      chip(1, '현장', s1 ? 'done' : 'cur') +
      '<span class="step-arrow" aria-hidden="true">›</span>' +
      chip(2, '품목', s2 ? (s1 ? 'done' : '') : (s1 ? 'cur' : '')) +
      '<span class="step-arrow" aria-hidden="true">›</span>' +
      chip(3, '고객 공유', s3 ? 'cur' : '') +
    '</div>';
  }

  function updateStepUI(calc) {
    var q = state.draft;
    if (!q) return;
    var s1 = !!String((q.meta && q.meta.siteName) || '').trim();
    var s2 = calc.itemCount > 0;
    var s3 = s1 && s2;
    var e1 = $('step-1'), e2 = $('step-2'), e3 = $('step-3');
    if (e1) e1.className = 'step-chip ' + (s1 ? 'done' : 'cur');
    if (e2) e2.className = 'step-chip ' + (s2 ? (s1 ? 'done' : '') : (s1 ? 'cur' : ''));
    if (e3) e3.className = 'step-chip ' + (s3 ? 'cur' : '');
  }

  function slotPillText() {
    if (isPro()) return 'PRO · 무제한';
    return '저장 ' + state.ids.length + '/3';
  }

  function renderEditor() {
    var view = $('view-edit');
    var q = state.draft;
    if (!q) {
      view.innerHTML = '' +
        '<div class="view-head"><div><div class="kicker">견적서 작성</div><h1>작성</h1></div></div>' +
        '<section class="card empty-box"><b>작성 중인 견적서가 없습니다</b>새 견적서를 만들거나 견적함에서 견적을 골라 편집하세요.' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="new-quote" data-testid="new-quote-empty">＋ 새 견적 작성</button></div></section>';
      return;
    }
    var meta = q.meta;
    var calc = CALC.compute(q);
    var isNew = state.draftMeta && state.draftMeta.mode === 'new';
    var lockedDraft = !isNew && state.draftMeta && state.draftMeta.id && isQuoteLocked(state.draftMeta.id);
    var validUntil = validUntilOf(meta);
    var pro = isPro();

    var vatBtns = CALC.VAT_MODES.map(function (m) {
      return '<button type="button" data-action="set-vat" data-mode="' + m.key + '" data-testid="vat-' + m.key + '" class="' + (calc.vatMode === m.key ? 'on' : '') + '" aria-pressed="' + (calc.vatMode === m.key ? 'true' : 'false') + '">' + m.label + '</button>';
    }).join('');

    var payRows = calc.payments.map(function (p, i) {
      return '' +
        '<div class="pay-row ' + (p.active ? '' : 'off') + '" data-pay-index="' + i + '">' +
          '<div class="pl"><b>' + p.label + '</b><span>' + (p.active ? esc(p.timing) : '해당 없음 (비율 0%)') + '</span></div>' +
          '<div class="pr"><input class="input" data-role="ratio" data-idx="' + i + '" inputmode="decimal" value="' + ratioInputValue(p.ratio) + '" aria-label="' + p.label + ' 비율(%)"><small>%</small></div>' +
          '<div class="pa num" data-role="pay-amount">' + comma(p.amount) + '원</div>' +
        '</div>';
    }).join('');

    var ratioSumText = '지급 비율 합계 ' + CALC.formatPct(calc.ratioSum) + ' — ' + (calc.ratioOk ? '정상 (100%)' : '확인 필요: 합계가 100%가 아닙니다');

    view.innerHTML = '' +
      '<div class="view-head">' +
        '<div><div class="kicker">견적서 작성 · ' + (isNew ? '새 견적 (저장 전)' : (pro ? 'PRO · 무제한 저장' : '저장 ' + state.ids.length + '/3')) + '</div>' +
        '<h1 id="ed-title">' + esc(meta.siteName || '새 견적서') + '</h1>' +
        '<div class="sub">' + (isNew ? '아직 저장되지 않았습니다 · [고객 공유 · PDF]를 누르면 저장 후 공유 화면으로 이동' : '[저장]을 눌러 변경 사항을 이 기기에 저장') + '</div></div>' +
        '<button type="button" class="btn primary" data-action="save-draft" data-testid="save-btn">저장</button>' +
      '</div>' +
      editorStepsHtml(q, calc) +
      (lockedDraft ? '<div class="sample-banner" data-testid="readonly-banner" style="margin-bottom:10px"><span><b>읽기 전용 보존본</b> — 무료 한도(3건)를 넘는 견적이라 편집·저장이 잠겼습니다. 고객용 PDF 보기·삭제는 가능합니다.</span></div>' : '') +

      '<section class="editor-head" aria-label="견적 요약">' +
        '<div class="eh-top">' +
          '<div style="min-width:0">' +
            '<div class="kicker">총 청구금액</div>' +
            '<div class="eh-total" style="border-top:0;padding-top:2px;margin-top:2px"><div class="v num" id="editor-total" data-testid="editor-total">' + won(calc.total) + '</div></div>' +
            '<div class="eh-sub"><span>공급가액 <b class="num" id="ed-supply">' + comma(calc.netSupply) + '</b>원</span><span>부가세 <b class="num" id="ed-vat">' + comma(calc.vat) + '</b>원</span></div>' +
          '</div>' +
          '<span class="pill blue" id="ed-slot-pill">' + (isNew ? '저장 전' : slotPillText()) + '</span>' +
        '</div>' +
        '<div class="seg" role="group" aria-label="부가세 계산 모드" data-testid="vat-seg">' + vatBtns + '</div>' +
        '<div class="seg-note" id="vat-note">' + vatNoteText(calc.vatMode) + '</div>' +
      '</section>' +

      '<div class="sec-block">' +
        '<div class="sec-head"><div class="sec-name">품목 <span class="cnt" id="ed-item-count">' + calc.itemCount + '건 · ' + calc.sectionCount + '공종</span></div>' +
        '<div class="sec-sub"><small>직접공사비</small><span class="num" id="ed-direct">' + comma(calc.directCost) + '</span>원</div></div>' +
        '<div id="editor-items">' + sectionsHtml(calc) + '</div>' +
        '<div class="add-row"><button type="button" class="add-item-btn" data-action="open-picker" data-testid="add-item-btn">＋ 품목 추가 (공종·품목 선택)</button></div>' +
      '</div>' +

      '<section class="card total-card" style="margin-top:12px" aria-label="합계 계산">' +
        '<div class="t-row"><div class="l"><b>A.</b> 직접공사비 소계</div><div class="r num" id="sum-a" data-testid="sum-a">' + won(calc.directCost) + '</div></div>' +
        '<div class="t-row"><div class="l"><b>B.</b> 기업이윤 <span class="rate-chip" style="padding:0"><input class="inline-num" id="margin-input" data-role="margin" data-testid="margin-input" inputmode="decimal" value="' + ratioInputValue(calc.marginRate) + '" aria-label="기업이윤율(%)" style="width:52px;min-height:44px;border:1px solid var(--line);border-radius:7px;text-align:right;padding:0 6px;font-size:16px;font-weight:700;background:#FBFCFE;font-variant-numeric:tabular-nums">%</span></div><div class="r num" id="sum-b" data-testid="sum-b">' + won(calc.margin) + '</div></div>' +
        '<div class="t-row"><div class="l"><b>C.</b> 공급가액 합계 <span class="rate-chip">A + B</span></div><div class="r num" id="sum-c" data-testid="sum-c">' + won(calc.supplyTotal) + '</div></div>' +
        '<div class="t-row"><div class="l"><b>D.</b> 부가가치세 <span class="rate-chip" id="sum-d-rate">' + (calc.vatMode === 'exclusive' ? '10% 별도' : (calc.vatMode === 'inclusive' ? '10% 포함' : '미적용')) + '</span></div><div class="r num" id="sum-d" data-testid="sum-d">' + won(calc.vat) + '</div></div>' +
        '<div class="t-row main-total"><div class="l">E. 총 청구금액</div><div class="r num" id="sum-e" data-testid="sum-e">' + won(calc.total) + '</div></div>' +
      '</section>' +

      '<section class="card card-pad" style="margin-top:10px" aria-label="지급 회차별 금액">' +
        '<div class="card-title">지급 회차별 금액 <span class="pill grey">기본 35 / 55 / 0 / 10</span></div>' +
        '<div class="card-desc">1~3회차는 총 청구금액 × 비율(반올림), 잔금은 총 청구금액에서 앞 회차를 뺀 나머지입니다.</div>' +
        '<div style="margin-top:6px">' + payRows + '</div>' +
        '<div class="pay-foot"><span>회차 합계</span><span><b class="num" id="pay-total" data-testid="pay-total">' + comma(calc.payTotal) + '</b>원</span></div>' +
        '<div class="check-line ' + (calc.payMatches ? '' : 'bad') + '" id="pay-check" data-testid="pay-check">' + (calc.payMatches ? '회차 합계 = 총 청구금액 (일치)' : '확인 필요: 회차 합계가 총 청구금액과 다릅니다') + '</div>' +
        '<div class="check-line ' + (calc.ratioOk ? '' : 'bad') + '" id="ratio-sum-check" data-testid="ratio-sum-check" style="margin-top:6px">' + ratioSumText + '</div>' +
      '</section>' +

      '<section class="card card-pad" style="margin-top:10px" data-testid="meta-card">' +
        '<div class="card-title">기본 정보 <span class="pill blue">고객 전달용</span></div>' +
        '<div class="form-grid">' +
          '<div class="field full"><label>현장명</label><input class="input" data-role="meta" data-field="siteName" data-testid="meta-site" value="' + esc(meta.siteName) + '" placeholder="예: 연지자이 107동 1202호" autocomplete="off"></div>' +
          '<div class="field"><label>고객명</label><input class="input" data-role="meta" data-field="customer" data-testid="meta-customer" value="' + esc(meta.customer) + '" placeholder="고객 이름" autocomplete="off"></div>' +
          '<div class="field"><label>연락처</label><input class="input" type="tel" inputmode="tel" data-role="meta" data-field="phone" data-testid="meta-phone" value="' + esc(meta.phone) + '" placeholder="010-0000-0000" autocomplete="off"></div>' +
          '<div class="field full"><label>공사 주소</label><input class="input" data-role="meta" data-field="address" data-testid="meta-address" value="' + esc(meta.address) + '" placeholder="공사 현장 주소" autocomplete="off"></div>' +
          '<div class="field"><label>작성일</label><input class="input" type="date" data-role="meta" data-field="date" data-testid="meta-date" value="' + esc(meta.date) + '"></div>' +
          '<div class="field"><label>유효기간 <span class="hint" id="ed-valid-until">~ ' + esc(validUntil) + '</span></label><input class="input" type="number" inputmode="numeric" min="0" step="1" data-role="meta" data-field="validDays" data-testid="meta-valid-days" value="' + esc(String(meta.validDays)) + '" aria-label="유효기간 일수"></div>' +
          '<div class="field full"><label>특이사항 <span class="hint">고객용 견적서 하단에 표시</span></label><textarea class="input" data-role="meta" data-field="memo" data-testid="meta-memo" placeholder="예: 현장 실측 후 최종 확정">' + esc(meta.memo) + '</textarea></div>' +
          '<div class="field full"><label>내부 메모 <span class="hint">고객용 견적서·PDF에 표시되지 않음</span></label><textarea class="input" data-role="meta" data-field="internalMemo" data-testid="meta-internal-memo" placeholder="내부 확인용 메모 (비노출)">' + esc(meta.internalMemo) + '</textarea></div>' +
        '</div>' +
      '</section>' +
      '<div class="editor-cta no-print" data-testid="editor-cta">' +
        '<button type="button" class="btn primary big block" data-action="save-and-share" data-testid="share-cta">고객 공유 · PDF →</button>' +
      '</div>';
  }

  function recalcEditorUI() {
    var q = state.draft;
    if (!q || !$('view-edit') || $('view-edit').hidden) return;
    var calc = CALC.compute(q);

    setText('editor-total', won(calc.total));
    setText('ed-supply', comma(calc.netSupply));
    setText('ed-vat', comma(calc.vat));
    setText('ed-direct', comma(calc.directCost));
    setText('ed-item-count', calc.itemCount + '건 · ' + calc.sectionCount + '공종');
    setText('sum-a', won(calc.directCost));
    setText('sum-b', won(calc.margin));
    setText('sum-c', won(calc.supplyTotal));
    setText('sum-d', won(calc.vat));
    setText('sum-e', won(calc.total));
    setText('sum-d-rate', calc.vatMode === 'exclusive' ? '10% 별도' : (calc.vatMode === 'inclusive' ? '10% 포함' : '미적용'));
    setText('vat-note', vatNoteText(calc.vatMode));
    setText('ed-valid-until', '~ ' + (validUntilOf(q.meta) || '-'));

    var secEls = document.querySelectorAll('#editor-items .sec-block');
    calc.sections.forEach(function (sec, si) {
      var secEl = secEls[si];
      if (!secEl) return;
      var st = secEl.querySelector('[data-role="sec-subtotal"]');
      if (st) st.textContent = comma(sec.subtotal);
      sec.items.forEach(function (x) {
        var card = secEl.querySelector('.item-card[data-item-id="' + x.item.id + '"]');
        if (!card) return;
        var amt = card.querySelector('[data-role="line-amt"]');
        if (amt) amt.textContent = comma(x.amount);
        var applied = card.querySelector('[data-role="applied"]');
        if (applied) applied.textContent = comma(x.applied);
        var mode = card.querySelector('[data-role="applied-mode"]');
        if (mode) mode.textContent = x.directApplied ? '직접 입력 단가 적용' : '기준 단가 적용';
        var line = card.querySelector('[data-role="applied-line"]');
        if (line) line.classList.toggle('overridden', x.directApplied);
        var dir = card.querySelector('[data-role="direct"]');
        if (dir) dir.classList.toggle('override', x.directApplied);
      });
    });

    calc.payments.forEach(function (p, i) {
      var row = document.querySelector('.pay-row[data-pay-index="' + i + '"]');
      if (!row) return;
      var amt = row.querySelector('[data-role="pay-amount"]');
      if (amt) amt.textContent = comma(p.amount) + '원';
      row.classList.toggle('off', !p.active);
      var timing = row.querySelector('.pl span');
      if (timing) timing.textContent = p.active ? p.timing : '해당 없음 (비율 0%)';
    });
    setText('pay-total', comma(calc.payTotal));
    var pc = $('pay-check');
    if (pc) {
      pc.textContent = calc.payMatches ? '회차 합계 = 총 청구금액 (일치)' : '확인 필요: 회차 합계가 총 청구금액과 다릅니다';
      pc.classList.toggle('bad', !calc.payMatches);
    }
    var rc = $('ratio-sum-check');
    if (rc) {
      rc.textContent = '지급 비율 합계 ' + CALC.formatPct(calc.ratioSum) + ' — ' + (calc.ratioOk ? '정상 (100%)' : '확인 필요: 합계가 100%가 아닙니다');
      rc.classList.toggle('bad', !calc.ratioOk);
    }
    var pill = $('ed-slot-pill');
    if (pill) {
      var isNew = state.draftMeta && state.draftMeta.mode === 'new';
      pill.textContent = isNew ? '저장 전' : slotPillText();
    }
    updateStepUI(calc);
  }

  function refreshEditor() {
    renderEditor();
    recalcEditorUI();
  }

  /* ───────────── 작성 동작 ───────────── */
  function startNewQuote() {
    if (!isPro() && state.ids.length >= FREE_LIMIT) {
      state.modal = { type: 'pro-limit' };
      renderModal();
      return;
    }
    state.draft = STORE.createEmptyQuote();
    state.draftMeta = { mode: 'new', id: null };
    state.previewId = null;
    persistDraft();
    state.modal = null;
    renderModal();
    navigate('#/edit');
  }

  function startFromPreset(key, area, fixtures, quick) {
    var def = PRESET_BY_KEY[key] || PRESETS[0];
    if (!isPro() && state.ids.length >= FREE_LIMIT) {
      state.modal = { type: 'pro-limit' };
      renderModal();
      return;
    }
    if (state.modal) { state.modal = null; renderModal(); }
    state.draft = buildPresetQuote(key, area === undefined ? def.defArea : area, fixtures);
    state.draftMeta = { mode: 'new', id: null };
    state.previewId = null;
    persistDraft();
    navigate('#/edit');
    toast((quick ? '3분 빠른 견적 · ' : '자동 견적 · ') + def.name + ' — 품목을 채웠습니다');
  }

  function saveDraft() {
    if (!state.draft) return false;
    var isNew = !state.draftMeta || state.draftMeta.mode === 'new' || !state.draftMeta.id;
    if (isNew && !isPro() && state.ids.length >= FREE_LIMIT) {
      state.modal = { type: 'pro-limit' };
      renderModal();
      return false;
    }
    if (!isNew && isQuoteLocked(state.draftMeta.id)) {
      state.modal = { type: 'readonly' };
      renderModal();
      return false;
    }
    var q = clone(state.draft);
    if (!q.meta) q.meta = STORE.defaultMeta();
    if (isNew) {
      q.id = STORE.genId('q_');
      q.isSample = false;
      q.createdAt = q.createdAt || new Date().toISOString();
    } else {
      q.id = state.draftMeta.id;
    }
    q.updatedAt = new Date().toISOString();
    state.quotes[q.id] = q;
    STORE.saveQuote(q);
    if (isNew) {
      state.ids.push(q.id);
      STORE.saveIds(state.ids);
    }
    state.draft = clone(q);
    state.draftMeta = { mode: 'edit', id: q.id };
    state.activeId = q.id;
    state.previewId = null;
    STORE.saveActive(q.id);
    persistDraft();
    state.modal = null;
    toast(isPro() ? ('저장했습니다 · PRO 저장 ' + state.ids.length + '건') : ('저장했습니다 · 저장 ' + state.ids.length + '/3'));
    render();
    return true;
  }

  function saveAndShare() {
    if (!state.draft) return;
    var isNew = !state.draftMeta || state.draftMeta.mode === 'new' || !state.draftMeta.id;
    var dirty = isDraftDirty();
    if (isNew || dirty) {
      var ok = saveDraft();
      if (!ok) return;
    }
    state.previewId = state.draftMeta && state.draftMeta.id ? state.draftMeta.id : null;
    navigate('#/preview');
  }

  function duplicateQuote(id) {
    if (!isPro() && state.ids.length >= FREE_LIMIT) {
      state.modal = { type: 'pro-limit' };
      renderModal();
      return;
    }
    var src = state.quotes[id];
    if (!src) return;
    var c = clone(src);
    c.id = STORE.genId('q_');
    c.isSample = false;
    c.createdAt = c.updatedAt = new Date().toISOString();
    c.meta.siteName = (c.meta.siteName || '견적') + ' (복사)';
    c.contract = null;
    state.quotes[c.id] = c;
    STORE.saveQuote(c);
    state.ids.push(c.id);
    STORE.saveIds(state.ids);
    toast(isPro() ? '견적서를 복제했습니다 · 총 ' + state.ids.length + '건' : '견적서를 복제했습니다 · 저장 ' + state.ids.length + '/3');
    render();
  }

  function doDeleteQuote(id) {
    if (!state.quotes[id]) return;
    delete state.quotes[id];
    STORE.removeQuote(id);
    state.ids = state.ids.filter(function (x) { return x !== id; });
    STORE.saveIds(state.ids);
    if (state.activeId === id) {
      state.activeId = state.ids[0] || null;
      STORE.saveActive(state.activeId);
    }
    if (state.draftMeta && state.draftMeta.id === id) {
      state.draft = null;
      state.draftMeta = null;
      STORE.clearDraft();
    }
    if (state.previewId === id) state.previewId = null;
    toast('견적서를 삭제했습니다');
    if ((state.route === 'edit' || state.route === 'preview') && !state.draft) {
      state.modal = null;
      navigate('#/list');
    } else {
      state.modal = null;
      render();
    }
  }

  function setVat(mode) {
    if (!state.draft) return;
    state.draft.meta.vatMode = CALC.normalizeVatMode(mode);
    persistDraft();
    refreshEditor();
  }

  function qtyStep(btn) {
    var card = btn.closest('.item-card');
    if (!card) return;
    var it = findItem(card.dataset.itemId);
    if (!it) return;
    var cur = CALC.toNum(it.qty, 0);
    var step = Number(btn.dataset.step);
    var next = Math.max(0, Math.round((cur + step) * 1000) / 1000);
    it.qty = String(next);
    var input = card.querySelector('[data-role="qty"]');
    if (input) input.value = String(next);
    persistDraft();
    recalcEditorUI();
  }

  function moveItem(btn) {
    var card = btn.closest('.item-card');
    if (!card) return;
    var secIdx = Number(card.dataset.secIndex);
    var sec = state.draft.sections[secIdx];
    if (!sec) return;
    var idx = -1;
    for (var i = 0; i < sec.items.length; i++) if (sec.items[i].id === card.dataset.itemId) { idx = i; break; }
    var dir = Number(btn.dataset.dir);
    var j = idx + dir;
    if (idx < 0 || j < 0 || j >= sec.items.length) return;
    var tmp = sec.items[idx];
    sec.items[idx] = sec.items[j];
    sec.items[j] = tmp;
    persistDraft();
    refreshEditor();
  }

  function deleteItem(btn) {
    var card = btn.closest('.item-card');
    if (!card) return;
    var secIdx = Number(card.dataset.secIndex);
    var sec = state.draft.sections[secIdx];
    if (!sec) return;
    sec.items = sec.items.filter(function (it) { return it.id !== card.dataset.itemId; });
    if (sec.items.length === 0) state.draft.sections.splice(secIdx, 1);
    persistDraft();
    refreshEditor();
    toast('품목을 삭제했습니다');
  }

  /* ───────────────────────── 품목 선택 바텀시트 ───────────────────────── */
  function openPicker() {
    state.picker = { category: '전체', query: '', addedCount: 0, addedIds: {} };
    state.sheet = 'picker';
    renderSheet();
  }

  function pickerChipHtml() {
    var cats = ['전체'].concat(MASTER.categoryNames);
    return cats.map(function (c) {
      return '<button type="button" class="chip ' + (state.picker.category === c ? 'on' : '') + '" data-action="picker-cat" data-cat="' + esc(c) + '" data-testid="picker-cat-' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
  }

  function pickerMasterList() {
    var q = (state.picker.query || '').trim().toLowerCase();
    var cat = state.picker.category;
    return MASTER.items.filter(function (m) {
      if (cat !== '전체' && m.category !== cat) return false;
      if (!q) return true;
      return (m.name + ' ' + (m.spec || '') + ' ' + m.category).toLowerCase().indexOf(q) !== -1;
    });
  }

  function renderPickerList() {
    var chips = $('picker-chips');
    if (chips) chips.innerHTML = pickerChipHtml();
    var list = $('picker-list');
    if (!list) return;
    var items = pickerMasterList();
    if (!items.length) {
      list.innerHTML = '<div class="picker-empty">검색 결과가 없습니다. 아래 <b>직접 품목 추가</b>로 품목을 입력하세요.</div>';
      return;
    }
    list.innerHTML = items.map(function (m) {
      var added = !!state.picker.addedIds[m.id];
      return '' +
        '<button type="button" class="picker-row ' + (added ? 'added' : '') + '" data-action="add-master-item" data-master-id="' + m.id + '" data-testid="pick-' + m.id + '">' +
          '<span class="pr-main"><b>' + esc(m.name) + '</b><span>' + esc((m.spec && m.spec !== '-' ? m.spec + ' · ' : '') + m.unit + ' · ' + m.category) + '</span></span>' +
          '<span class="pr-price num">' + comma(m.price) + '원<small>예시 단가</small></span>' +
          '<span class="pr-add">' + (added ? '추가됨 ✓' : '+ 추가') + '</span>' +
        '</button>';
    }).join('');
  }

  function pickerSheetHtml() {
    var catOpts = MASTER.categoryNames.concat(MASTER.categoryNames.indexOf('기타') === -1 ? ['기타'] : []);
    return '' +
      '<div class="sheet-root" data-testid="picker-sheet">' +
        '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
        '<div class="sheet-panel" role="dialog" aria-modal="true" aria-label="품목 추가">' +
          '<div class="sheet-head"><h2>품목 추가 · 단가마스터 41품목</h2>' +
            '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">✕</button></div>' +
          '<div class="sheet-body">' +
            '<div class="search-wrap">' + ICON.search +
              '<input class="input" id="picker-search" type="search" inputmode="search" placeholder="품명·규격 검색 (예: 타일, 환풍기)" autocomplete="off" value="' + esc(state.picker.query) + '"></div>' +
            '<div class="chips" id="picker-chips">' + pickerChipHtml() + '</div>' +
            '<div class="picker-list" id="picker-list"></div>' +
            '<div class="picker-custom">' +
              '<h3>직접 품목 추가</h3>' +
              '<div class="form-grid">' +
                '<div class="field full"><label>품명 *</label><input class="input" id="custom-name" data-testid="custom-name" placeholder="예: 현장 추가 자재" autocomplete="off"></div>' +
                '<div class="field"><label>규격</label><input class="input" id="custom-spec" data-testid="custom-spec" placeholder="선택" autocomplete="off"></div>' +
                '<div class="field"><label>단위</label><input class="input" id="custom-unit" data-testid="custom-unit" value="식" autocomplete="off"></div>' +
                '<div class="field"><label>단가(원) *</label><input class="input" id="custom-price" data-testid="custom-price" inputmode="decimal" placeholder="0"></div>' +
                '<div class="field"><label>수량</label><input class="input" id="custom-qty" data-testid="custom-qty" inputmode="decimal" value="1"></div>' +
                '<div class="field full"><label>공종</label><select class="input" id="custom-cat" data-testid="custom-cat">' +
                  catOpts.map(function (c) { return '<option value="' + esc(c) + '"' + (c === '기타' ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
                '</select></div>' +
              '</div>' +
              '<div class="form-foot"><button type="button" class="btn soft block" data-action="add-custom-item" data-testid="add-custom-btn">＋ 직접 품목 추가</button></div>' +
            '</div>' +
          '</div>' +
          '<div class="sheet-foot"><button type="button" class="btn primary block" data-action="close-sheet" data-testid="picker-done">완료 · <span id="picker-added-count">' + state.picker.addedCount + '</span>개 추가</button></div>' +
        '</div>' +
      '</div>';
  }

  function addMasterFromPicker(btn) {
    var id = btn.dataset.masterId;
    var m = MASTER_BY_ID[id];
    if (!m || !state.draft) return;
    addItemToDraft(STORE.itemFromMaster(m));
    state.picker.addedCount += 1;
    state.picker.addedIds[id] = (state.picker.addedIds[id] || 0) + 1;
    persistDraft();
    btn.classList.add('added');
    var addEl = btn.querySelector('.pr-add');
    if (addEl) addEl.textContent = '추가됨 ✓';
    setText('picker-added-count', String(state.picker.addedCount));
    refreshEditor();
    toast('추가: ' + m.name);
  }

  function addCustomFromPicker() {
    var nameEl = $('custom-name');
    if (!nameEl || !state.draft) return;
    var name = nameEl.value.trim();
    if (!name) { toast('품명을 입력해 주세요'); nameEl.focus(); return; }
    var priceRaw = ($('custom-price').value || '').trim();
    var price = CALC.parseDirect(priceRaw);
    if (price === null) { toast('단가(원)를 숫자로 입력해 주세요'); $('custom-price').focus(); return; }
    var qty = CALC.toNum($('custom-qty').value, 1);
    if (qty <= 0) qty = 1;
    var cat = $('custom-cat').value || '기타';
    var item = STORE.newItem({
      category: cat,
      name: name,
      spec: ($('custom-spec').value || '').trim(),
      unit: ($('custom-unit').value || '식').trim() || '식',
      qty: String(qty),
      basePrice: null,
      directPrice: price
    });
    addItemToDraft(item);
    state.picker.addedCount += 1;
    persistDraft();
    setText('picker-added-count', String(state.picker.addedCount));
    nameEl.value = '';
    var specEl = $('custom-spec'); if (specEl) specEl.value = '';
    var priceEl = $('custom-price'); if (priceEl) priceEl.value = '';
    var qtyEl = $('custom-qty'); if (qtyEl) qtyEl.value = '1';
    refreshEditor();
    toast('직접 품목을 추가했습니다: ' + name);
  }

  /* ───────────────────────── 화면 3 · 고객용 미리보기·PDF ───────────────────────── */
  function quoteNoOf(q) {
    var raw = String(q.id || 'DRAFT').replace(/^q_/, '').replace(/^q_sample$/, 'SAMPLE').toUpperCase();
    return 'GJN-' + raw.slice(-6);
  }

  function vatSummaryRows(calc) {
    if (calc.vatMode === 'inclusive') {
      return { vatLabel: '부가가치세 (포함)', note: '단가는 부가세 포함 금액이며, 총 청구금액에서 부가세를 역산한 금액입니다.' };
    }
    if (calc.vatMode === 'none') {
      return { vatLabel: '부가가치세 (미적용)', note: '부가세를 적용하지 않은 금액입니다.' };
    }
    return { vatLabel: '부가가치세 (10%)', note: '단가는 부가세 별도 금액입니다.' };
  }

  /** 고객제출용 견적서 — 원가·기업이윤·내부 메모·품목 메모·직접 단가 입력은 절대 포함하지 않는다 */
  function buildCustomerSheet(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var brand = activeBrand();
    var proBrand = isPro();
    var color = safeColor(brand.color);
    var validUntil = validUntilOf(meta);
    var vs = vatSummaryRows(calc);

    var rows = '';
    calc.sections.forEach(function (sec) {
      if (!sec.count) return;
      var secHead = '<tr class="sec-row"><td colspan="3">' + esc(sec.name) + '</td><td class="r num">' + comma(sec.subtotal) + '</td></tr>';
      var secRest = '';
      sec.items.forEach(function (x, idx) {
        var it = x.item;
        var itemRow = '<tr>' +
          '<td class="item-name"><b>' + esc(it.name) + '</b>' + (it.spec ? '<span>' + esc(it.spec) + '</span>' : '') + '</td>' +
          '<td class="c num">' + esc(String(it.qty)) + ' ' + esc(it.unit || '') + '</td>' +
          '<td class="r num">' + comma(x.applied) + '</td>' +
          '<td class="r num">' + comma(x.amount) + '</td>' +
        '</tr>';
        if (idx === 0) rows += '<tbody class="sec-group">' + secHead + itemRow + '</tbody>';
        else secRest += itemRow;
      });
      if (secRest) rows += '<tbody>' + secRest + '</tbody>';
    });
    if (!rows) rows = '<tbody><tr><td colspan="4" style="text-align:center;color:#64748B;padding:16px 0">등록된 품목이 없습니다.</td></tr></tbody>';

    var payRows = calc.payments.map(function (p) {
      return '<tr>' +
        '<td class="pay-label"><b>' + p.label + '</b></td>' +
        '<td class="c num">' + CALC.formatPct(p.ratio) + '</td>' +
        '<td class="r num">' + comma(p.amount) + '원</td>' +
        '<td class="timing">' + (p.active ? esc(p.timing) : '해당 없음 (비율 0%)') + '</td>' +
      '</tr>';
    }).join('');

    return '' +
      '<div class="sheet-top">' +
        '<div class="sheet-biz">' +
          (brand.logo ? '<img class="biz-logo" src="' + esc(brand.logo) + '" alt="업체 로고">' : '') +
          '<div class="biz-text">' +
            '<div class="biz-name">' + esc(brand.name) + '</div>' +
            '<div class="biz-meta">대표 ' + esc(brand.owner) + ' · ' + esc(brand.phone) + '<br>사업자등록번호 ' + esc(brand.bizNo) + '<br>' + esc(brand.address) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="sheet-doc"><div class="doc-title" style="color:' + color + '">견적서</div><div class="doc-no">No. ' + esc(quoteNoOf(q)) + '</div></div>' +
      '</div>' +
      '<div class="sheet-info">' +
        '<div class="si"><div class="k">현장명</div><div class="v">' + esc(meta.siteName || '-') + '</div></div>' +
        '<div class="si"><div class="k">고객명</div><div class="v">' + esc(meta.customer || '-') + '</div></div>' +
        '<div class="si"><div class="k">연락처</div><div class="v">' + esc(meta.phone || '-') + '</div></div>' +
        '<div class="si"><div class="k">작성일 · 유효기간</div><div class="v">' + esc(meta.date || '-') + ' · ' + esc(String(meta.validDays)) + '일 (~' + esc(validUntil || '-') + ')</div></div>' +
        '<div class="si full"><div class="k">공사 주소</div><div class="v">' + esc(meta.address || '-') + '</div></div>' +
        ((proBrand && brand.account && brand.account !== STORE.BRAND_DEFAULT.account) ? '<div class="si full"><div class="k">입금 계좌</div><div class="v">' + esc(brand.account) + '</div></div>' : '') +
      '</div>' +
      '<table class="sheet-table">' +
        '<colgroup><col style="width:50%"><col style="width:13%"><col style="width:15%"><col style="width:22%"></colgroup>' +
        '<thead><tr><th>품명 / 규격</th><th class="c">수량</th><th class="r">단가(원)</th><th class="r">공급가액(원)</th></tr></thead>' +
        rows +
      '</table>' +
      '<table class="sheet-summary">' +
        '<tr><td>공급가액</td><td class="r num">' + comma(calc.netSupply) + '원</td></tr>' +
        '<tr><td>' + vs.vatLabel + '</td><td class="r num">' + comma(calc.vat) + '원</td></tr>' +
        '<tr class="grand"><td>총 청구금액</td><td class="r num">' + comma(calc.total) + '원</td></tr>' +
      '</table>' +
      '<div class="sheet-vat-note">' + vs.note + '</div>' +
      '<div class="sheet-block-title">지급 일정</div>' +
      '<table class="sheet-pay">' +
        '<colgroup><col style="width:19%"><col style="width:9%"><col style="width:20%"><col style="width:52%"></colgroup>' +
        '<tbody>' + payRows + '</tbody>' +
      '</table>' +
      (meta.memo ? '<div class="sheet-memo"><div class="k">특이사항</div><div class="v">' + esc(meta.memo) + '</div></div>' : '') +
      '<div class="sheet-notes">' +
        '<p>※ 이 견적서는 작성일(' + esc(meta.date || '-') + ')로부터 ' + esc(String(meta.validDays)) + '일간(' + esc(validUntil || '-') + '까지) 유효합니다.</p>' +
        '<p>※ 단가·수량·공사 범위는 현장 실측과 자재 선택에 따라 달라질 수 있습니다.</p>' +
        '<p>※ 지급 시기·하자담보 범위는 관련 법령과 서면 합의에 따릅니다.</p>' +
        (q.isSample ? '<p>※ 샘플(가상 예시) 견적서입니다. 실제 금액이 아닙니다.</p>' : '') +
      '</div>';
  }

  function buildShareText(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var validUntil = validUntilOf(meta);
    var brand = activeBrand();
    var lines = [];
    lines.push('[공정노트 견적서] ' + (meta.siteName || '(현장명 미입력)'));
    if (isPro() && brand && brand.name && brand.name !== STORE.BRAND_DEFAULT.name) lines.push('시공사: ' + brand.name + (brand.phone ? ' · ' + brand.phone : ''));
    lines.push('고객: ' + (meta.customer || '-') + (meta.phone ? ' (' + meta.phone + ')' : ''));
    if (meta.address) lines.push('주소: ' + meta.address);
    lines.push('작성일: ' + (meta.date || '-') + ' · 유효기간: ' + String(meta.validDays) + '일 (~' + (validUntil || '-') + ')');
    lines.push('');
    calc.sections.forEach(function (sec) {
      if (!sec.count) return;
      lines.push('■ ' + sec.name);
      sec.items.forEach(function (x) {
        var it = x.item;
        lines.push('- ' + it.name + ' ' + it.qty + (it.unit || '') + ' × ' + comma(x.applied) + '원 = ' + comma(x.amount) + '원');
      });
    });
    lines.push('');
    lines.push('공급가액: ' + comma(calc.netSupply) + '원');
    lines.push((calc.vatMode === 'inclusive' ? '부가가치세(포함): ' : (calc.vatMode === 'none' ? '부가가치세(미적용): ' : '부가가치세: ')) + comma(calc.vat) + '원');
    lines.push('총 청구금액: ' + comma(calc.total) + '원');
    lines.push('');
    lines.push('지급 일정');
    calc.payments.forEach(function (p) {
      if (!p.active) return;
      lines.push('- ' + p.label + ' (' + CALC.formatPct(p.ratio) + '): ' + comma(p.amount) + '원');
    });
    if (meta.memo) {
      lines.push('');
      lines.push('특이사항: ' + meta.memo);
    }
    if (q.isSample) {
      lines.push('');
      lines.push('※ 샘플(가상 예시) 견적서입니다.');
    }
    return lines.join('\n');
  }

  function renderPreview() {
    var view = $('view-preview');
    var q = previewQuote();
    if (!q) {
      view.innerHTML = '' +
        '<div class="view-head"><div><div class="kicker">고객용 견적서</div><h1>미리보기 · PDF</h1></div></div>' +
        '<section class="card empty-box"><b>미리 볼 견적서가 없습니다</b>견적함에서 견적을 만들거나 선택하세요.' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="new-quote">＋ 새 견적 작성</button></div></section>';
      return;
    }
    var isNewDraft = state.draft && state.draftMeta && state.draftMeta.mode === 'new' && (!state.previewId || state.previewId === state.draftMeta.id);
    var dirty = isDraftDirty();
    var calc = CALC.compute(q);
    var brand = activeBrand();
    var color = safeColor(brand.color);
    var readOnlyPreview = state.previewId && isQuoteLocked(state.previewId);

    var banner = '';
    if (readOnlyPreview) {
      banner += '<div class="sample-banner preview-note no-print" data-testid="preview-readonly-banner" style="background:var(--amber-soft)"><span><b>읽기 전용 보존본</b> — 무료 한도(3건)를 넘어 보존 중인 견적입니다. 보기·PDF 출력·공유는 가능하고 편집·복제는 PRO에서 열립니다.</span></div>';
    }
    if (isNewDraft) {
      banner += '<div class="sample-banner preview-note no-print" data-testid="preview-banner" style="background:var(--amber-soft)">' +
        '<span>아직 저장하지 않은 새 견적서입니다. 무료 저장 슬롯에 저장하려면 [저장]을 누르세요.</span>' +
        '<button type="button" class="btn primary sm" data-action="save-from-preview" data-testid="save-from-preview" style="flex:0 0 auto">저장</button></div>';
    } else if (dirty && !readOnlyPreview) {
      banner += '<div class="sample-banner preview-note no-print" data-testid="preview-banner" style="background:var(--cobalt-soft);border-color:var(--cobalt-line);color:#1E3A8A">' +
        '<span>편집 중인 변경 사항이 반영되어 있습니다 (아직 저장 전).</span>' +
        '<button type="button" class="btn primary sm" data-action="save-from-preview" data-testid="save-from-preview" style="flex:0 0 auto">저장</button></div>';
    }
    if (q.isSample) {
      banner += '<div class="sample-banner preview-note no-print" data-testid="sample-banner"><span><b>예시 샘플 견적서</b> — 이름·단가·금액은 모두 가상의 예시 값입니다.</span></div>';
    }
    var tips = isPro()
      ? '<div class="note-box no-print" style="margin-bottom:10px" data-testid="preview-tip">PRO 브랜드 적용 중 — <b>' + esc(brand.name) + '</b>' + (brand.logo ? ' · 로고 적용' : '') + ' · 원가·이윤·내부 메모는 이 화면과 PDF에 표시되지 않습니다.</div>'
      : '<div class="note-box no-print" style="margin-bottom:10px" data-testid="preview-tip">무료 버전은 예시 업체 정보(<b>' + esc(STORE.BRAND_DEFAULT.name) + '</b>)로 발행됩니다. 내 상호·로고·컬러 적용은 <b>PRO 기능</b>입니다. · 원가·이윤·내부 메모는 이 화면과 PDF에 표시되지 않습니다.</div>';

    var shareText = buildShareText(q);

    view.innerHTML = '' +
      '<div class="view-head"><div><div class="kicker">고객 전달용 · A4 · 인쇄 준비</div><h1>미리보기 · PDF</h1><div class="sub">' + esc(q.meta.siteName || '(현장명 없음)') + ' · 총 청구금액 ' + won(calc.total) + '</div></div></div>' +
      '<div class="preview-actions no-print">' +
        '<button type="button" class="btn primary" data-action="print" data-testid="print-btn">PDF 저장 / 인쇄</button>' +
        '<button type="button" class="btn soft" data-action="share" data-testid="share-btn">텍스트 공유</button>' +
      '</div>' +
      '<div class="preview-actions no-print" style="margin-top:-2px">' +
        (isPro()
          ? '<button type="button" class="btn" data-action="open-pro" data-key="contract" data-testid="preview-contract-link">계약서 · 하자보증서 만들기</button>'
          : '<button type="button" class="btn locked" data-action="pro-lock" data-feature="계약서·하자보증서 생성" data-testid="preview-contract-lock">' + ICON.lock + '<span>계약서 · 하자보증서 (PRO)</span></button>') +
      '</div>' +
      banner + tips +
      '<article class="a4-sheet" id="print-sheet" data-testid="print-sheet" style="--sheet-brand:' + color + '">' + buildCustomerSheet(q) + '</article>' +
      '<details class="share-text no-print" data-testid="share-text-details">' +
        '<summary>견적 요약 텍스트 보기 (복사용)</summary>' +
        '<textarea readonly id="share-text-area" data-testid="share-text-area" aria-label="견적 요약 텍스트">' + esc(shareText) + '</textarea>' +
        '<div class="btn-row" style="margin-top:6px"><button type="button" class="btn soft" data-action="copy-text" data-testid="copy-btn">요약 텍스트 복사</button></div>' +
      '</details>';
  }

  function copyTextToClipboard(text) {
    return new Promise(function (resolve) {
      var done = function (ok) { resolve(ok); };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
          return;
        }
      } catch (e) { /* fallthrough */ }
      done(fallbackCopy(text));
    });
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function showShareFallback() {
    var details = document.querySelector('[data-testid="share-text-details"]');
    if (details) details.open = true;
    var ta = $('share-text-area');
    if (ta) {
      try { ta.focus(); ta.select(); } catch (e) { /* noop */ }
    }
  }

  function shareQuote() {
    var q = previewQuote();
    if (!q) return;
    var text = buildShareText(q);
    var title = '견적서 · ' + (q.meta.siteName || '공정노트');
    if (navigator.share) {
      try {
        navigator.share({ title: title, text: text }).then(function () {
          toast('공유 창을 열었습니다');
        }, function (err) {
          if (err && err.name === 'AbortError') return;
          copyTextToClipboard(text).then(function (ok) {
            if (ok) toast('텍스트 견적 요약을 복사했습니다 — 붙여넣어 보내세요');
            else { showShareFallback(); toast('복사가 제한된 환경입니다 — 펼쳐진 요약 텍스트를 길게 눌러 복사하세요'); }
          });
        });
        return;
      } catch (e) { /* fallthrough */ }
    }
    copyTextToClipboard(text).then(function (ok) {
      if (ok) toast('텍스트 견적 요약을 복사했습니다 — 붙여넣어 보내세요');
      else { showShareFallback(); toast('복사가 제한된 환경입니다 — 펼쳐진 요약 텍스트를 길게 눌러 복사하세요'); }
    });
  }

  function copyShareText() {
    var q = previewQuote();
    if (!q) return;
    copyTextToClipboard(buildShareText(q)).then(function (ok) {
      if (ok) toast('견적 요약 텍스트를 복사했습니다');
      else { showShareFallback(); toast('복사가 제한된 환경입니다 — 요약 텍스트를 길게 눌러 복사하세요'); }
    });
  }

  /** 임의 텍스트 공유(계약서·보증서) — navigator.share 없으면 클립보드 복사 */
  function sharePlainText(title, text) {
    if (navigator.share) {
      try {
        navigator.share({ title: title, text: text }).then(function () { toast('공유 창을 열었습니다'); }, function (err) {
          if (err && err.name === 'AbortError') return;
          copyTextToClipboard(text).then(function (ok) { toast(ok ? '텍스트를 복사했습니다 — 붙여넣어 보내세요' : '복사가 제한된 환경입니다'); });
        });
        return;
      } catch (e) { /* fallthrough */ }
    }
    copyTextToClipboard(text).then(function (ok) {
      toast(ok ? '텍스트를 복사했습니다 — 붙여넣어 보내세요' : '복사가 제한된 환경입니다');
    });
  }

  /* ───────────────────────── 계약서 · 하자보증서 (PRO 04) ───────────────────────── */
  function docNoOf(q, prefix) {
    var base = String((q.meta && q.meta.date) || STORE.todayISO()).replace(/-/g, '');
    var tail = String(q.id || 'DRAFT').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
    return prefix + '-' + base + '-' + (tail || 'NEW');
  }

  function contractMetaOf(q) {
    if (!q.contract || typeof q.contract !== 'object') q.contract = {};
    if (typeof q.contract.terms !== 'string') q.contract.terms = '';
    if (typeof q.contract.start !== 'string') q.contract.start = '';
    if (typeof q.contract.end !== 'string') q.contract.end = '';
    return q.contract;
  }

  function contractCategoryLine(calc) {
    var cats = calc.sections.filter(function (s) { return s.count > 0; }).map(function (s) { return s.name; });
    return cats.length ? cats.join(', ') : '-';
  }

  function buildContractDoc(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var cm = contractMetaOf(q);
    var b = activeBrand();
    var color = safeColor(b.color);
    var no = docNoOf(q, 'C');
    var validUntil = validUntilOf(meta);
    var payRows = calc.payments.map(function (p) {
      return '<tr><td><b>' + p.label + '</b></td><td class="c num">' + CALC.formatPct(p.ratio) + '</td><td class="r num">' + comma(p.amount) + '원</td><td class="timing">' + (p.active ? esc(p.timing) : '해당 없음') + '</td></tr>';
    }).join('');

    var period = (cm.start || cm.end) ? (esc(cm.start || '____-__-__') + ' ~ ' + esc(cm.end || '____-__-__') + (cm.days ? ' (' + esc(String(cm.days)) + '일간)' : '')) : '협의 (착공일부터 준공일까지)';

    return '' +
    '<article class="a4-sheet doc-contract" data-doc="contract" style="--sheet-brand:' + color + '">' +
      '<div class="sheet-top">' +
        '<div class="sheet-biz">' +
          (b.logo ? '<img class="biz-logo" src="' + esc(b.logo) + '" alt="업체 로고">' : '') +
          '<div class="biz-text"><div class="biz-name">' + esc(b.name) + '</div>' +
          '<div class="biz-meta">대표 ' + esc(b.owner) + ' · ' + esc(b.phone) + '<br>사업자등록번호 ' + esc(b.bizNo) + '<br>' + esc(b.address) + '</div></div>' +
        '</div>' +
        '<div class="sheet-doc"><div class="doc-title" style="color:' + color + '">공사계약서</div><div class="doc-no">No. ' + esc(no) + '</div></div>' +
      '</div>' +
      '<div class="doc-subtitle">단품·부분공사 표준계약서 요약본 (욕실 리모델링 · 타일 · 방수 · 도배 · 설비 · 창호 · 가구)</div>' +
      '<table class="doc-kv">' +
        '<tr><th>계약번호</th><td>' + esc(no) + '</td><th>계약일</th><td>' + esc(meta.date || STORE.todayISO()) + '</td></tr>' +
        '<tr><th>고객명</th><td>' + esc(meta.customer || '(고객명 미입력)') + '</td><th>연락처</th><td>' + esc(meta.phone || '-') + '</td></tr>' +
        '<tr><th>공사 현장</th><td colspan="3">' + esc(meta.siteName || '-') + ' · ' + esc(meta.address || '-') + '</td></tr>' +
        '<tr><th>공사 내용</th><td colspan="3">' + esc(contractCategoryLine(calc)) + ' · 품목 ' + calc.itemCount + '건 / 공종 ' + calc.sectionCount + '개 (' + esc(meta.siteName || '현장') + ')</td></tr>' +
        '<tr><th>계약 금액</th><td colspan="3"><b>금 ' + comma(calc.total) + '원 (일금 ' + CALC.wonToKorean(calc.total) + '원 정)</b> · ' + (calc.vatMode === 'inclusive' ? '부가세 포함' : (calc.vatMode === 'none' ? '부가세 미적용' : '부가세 별도')) + '</td></tr>' +
        '<tr><th>공사 기간</th><td colspan="3">' + period + '</td></tr>' +
      '</table>' +
      '<div class="sheet-block-title">지급 일정</div>' +
      '<table class="sheet-pay"><colgroup><col style="width:17%"><col style="width:11%"><col style="width:22%"><col style="width:50%"></colgroup><tbody>' + payRows + '</tbody></table>' +
      '<div class="sheet-block-title">계약 조항 (요약)</div>' +
      '<ol class="doc-articles">' +
        '<li><b>제1조 (계약의 구성·공사 범위)</b> 이 계약은 계약서 본문, 상세 견적서, 추가·변경공사 확인서, 문자·카카오톡 등 서면 합의로 이루어지며 공사 범위·금액은 상세 견적서를 기준으로 합니다. 시공 범위는 견적서의 항목에 한하며, 시공사는 합의된 공사금액을 임의로 인상하지 않습니다. 철거 후 드러난 기존 시설물의 하자·노후는 추가·변경공사로 처리합니다.</li>' +
        '<li><b>제2조 (추가·변경공사)</b> 고객 요청 변경, 철거 후 발견된 숨은 하자, 견적서에 없는 작업은 공사 내용·금액·기간·지급기일을 사전에 서면으로 합의한 뒤 진행합니다. 구두 요청만으로는 효력이 없으며, 당초 견적서에 포함된 작업을 추가공사로 중복 청구하지 않습니다.</li>' +
        '<li><b>제3조 (대금 지급·해제·정산)</b> 공사대금은 위 지급 일정에 따라 지급합니다. 지급이 지연되면 7일 이상의 기한을 정해 이행을 최고하고, 그 기한까지 지급되지 않으면 계약을 해제할 수 있으며 미지급액에 연 6%의 지연손해금을 가산합니다. 계약금은 해약금 성격을 가지되 위약금은 총 공사금액의 10%를 한도로 합니다. 고객 귀책으로 이행 착수 후 해제되면 시공사가 입증하는 실제 손해를 정산하고, 시공사 귀책으로 해제되면 기성 정산·환급과 함께 총 공사금액의 10%를 배상합니다.</li>' +
        '<li><b>제4조 (하자담보책임 및 무상 보수)</b> 시공사는 시공상 하자에 대하여 <b>방수 공사 3년, 그 외 시공 2년, 제품 본체는 제조사 보증조건(A/S)</b>에 따라 무상 보수합니다. 기산일은 준공·검수·인수 확인서 작성일 또는 실제 인도일 중 먼저 도래한 날입니다. 소모품·자연 소모, 사용자 과실, 고객 지급 자재의 하자, 기존 설비·외부 요인은 제외하되 시공으로 기존 시설물이 손상된 경우에는 시공사가 보수합니다.</li>' +
        '<li><b>제5조 (시공 기준·준공 검수·하자 접수)</b> 시공은 관련 법령·시방서와 제조사 시공 지침에 따르며, 욕실 바닥 구배는 1/100 이상으로 물이 고이지 않게 시공합니다. 공사 완료 후 고객은 준공 통지일부터 7일 이내에 검수하고 보완할 부분을 알립니다. 하자는 사진과 함께 통지하며 시공사는 접수일부터 7일 이내에 현장을 확인하고 보수 범위·일정을 안내합니다.</li>' +
        '<li><b>제6조 (공정 사진·개인정보·분쟁 해결)</b> 공사 전·중·후 사진은 계약 이행·검수·하자 판정 목적으로만 사용하며, 홍보용 사용은 별도 동의를 받습니다. 개인정보는 계약 이행 목적으로만 이용하고 하자 대응 기간을 포함해 3년 보관 후 파기합니다(법령상 보존 의무 서류 제외). 분쟁은 서면 협의 → 소비자분쟁조정 → 관할법원 순으로 해결합니다.</li>' +
      '</ol>' +
      '<div class="sheet-memo"><div class="k">특약사항</div><div class="v">' + esc(cm.terms || '없음') + '</div></div>' +
      '<table class="doc-sign">' +
        '<tr><th>시공사</th><th>고객</th></tr>' +
        '<tr><td>상호: ' + esc(b.name) + '<br>대표자: ' + esc(b.owner) + ' (서명 또는 인)<br>사업자등록번호: ' + esc(b.bizNo) + '<br>주소: ' + esc(b.address) + '<br>연락처: ' + esc(b.phone) + '</td>' +
        '<td>성명: ' + esc(meta.customer || '') + ' (서명 또는 인)<br>연락처: ' + esc(meta.phone || '') + '<br>주소(현장): ' + esc(meta.address || '') + '</td></tr>' +
        '<tr><td class="sign-date">' + esc(meta.date || STORE.todayISO()) + '</td><td class="sign-date">' + esc(meta.date || STORE.todayISO()) + '</td></tr>' +
      '</table>' +
      '<div class="sheet-notes">' +
        '<p>※ 본 계약서는 견적서(' + esc(quoteNoOf(q)) + ')를 기준으로 자동 작성된 단품·부분공사 표준계약서 요약본입니다. 서명 전 내용을 확인하고, 세부 조항은 정식 계약서로 보완하세요.</p>' +
        '<p>※ 견적 유효기간: ' + esc(meta.date || '-') + ' ~ ' + esc(validUntil || '-') + ' · 계약 내용은 법률 자문이 아닙니다.</p>' +
      '</div>' +
    '</article>';
  }

  function buildWarrantyDoc(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var b = activeBrand();
    var color = safeColor(b.color);
    var no = docNoOf(q, 'W');
    var today = STORE.todayISO();

    return '' +
    '<article class="a4-sheet doc-warranty" data-doc="warranty" style="--sheet-brand:' + color + '">' +
      '<div class="sheet-top">' +
        '<div class="sheet-biz">' +
          (b.logo ? '<img class="biz-logo" src="' + esc(b.logo) + '" alt="업체 로고">' : '') +
          '<div class="biz-text"><div class="biz-name">' + esc(b.name) + '</div>' +
          '<div class="biz-meta">대표 ' + esc(b.owner) + ' · ' + esc(b.phone) + '<br>사업자등록번호 ' + esc(b.bizNo) + '<br>' + esc(b.address) + '</div></div>' +
        '</div>' +
        '<div class="sheet-doc"><div class="doc-title" style="color:' + color + '">하자보증서</div><div class="doc-no">No. ' + esc(no) + '</div></div>' +
      '</div>' +
      '<table class="doc-kv">' +
        '<tr><th>보증 대상</th><td colspan="3">' + esc(meta.siteName || '-') + ' · ' + esc(meta.address || '-') + '</td></tr>' +
        '<tr><th>고객명</th><td>' + esc(meta.customer || '(고객명 미입력)') + '</td><th>연락처</th><td>' + esc(meta.phone || '-') + '</td></tr>' +
        '<tr><th>공사 내용</th><td colspan="3">' + esc(contractCategoryLine(calc)) + ' · 품목 ' + calc.itemCount + '건 / 공종 ' + calc.sectionCount + '개</td></tr>' +
        '<tr><th>도급 금액</th><td colspan="3">' + comma(calc.total) + '원 (' + esc(quoteNoOf(q)) + ' 견적 기준)</td></tr>' +
        '<tr><th>시공일·발급일</th><td colspan="3">시공일 ' + esc(meta.date || '-') + ' · 발급일 ' + esc(today) + '</td></tr>' +
      '</table>' +
      '<div class="sheet-block-title">보증 기간</div>' +
      '<table class="sheet-table doc-warranty-table"><colgroup><col style="width:34%"><col style="width:24%"><col style="width:42%"></colgroup>' +
        '<thead><tr><th>공종</th><th class="c">무상 보수기간</th><th>비고</th></tr></thead>' +
        '<tbody>' +
          '<tr><td><b>방수 공사</b></td><td class="c num"><b>3년</b></td><td>욕실·베란다 바닥·벽 방수</td></tr>' +
          '<tr><td><b>그 외 시공</b></td><td class="c num"><b>2년</b></td><td>타일·도기·수전·설비·도배·마루·창호·전기·조명 등</td></tr>' +
          '<tr><td><b>제품 본체</b></td><td class="c num"><b>제조사 A/S</b></td><td>도기·수전·조명기구·환풍기 등 제조사 보증조건 (시공·설치 불량은 위 기간 적용)</td></tr>' +
        '</tbody>' +
      '</table>' +
      '<div class="doc-body">' +
        '<p><b>1. 보증 범위</b> — 시공상 하자에 대하여 위 기간 동안 무상으로 보수합니다. 기산일은 준공·검수·인수 확인서 작성일 또는 실제 인도일 중 먼저 도래한 날이며, 법령상 더 긴 기간이 정해진 하자는 해당 법령을 따릅니다.</p>' +
        '<p><b>2. 무상 보수 제외</b> — ① 소모품·자연 소모(실리콘·줄눈·전구·패킹 등) ② 사용자 과실(충격·긁힘·이염·곰팡이·결로·임의 개조) ③ 고객 지급 자재의 품질·규격 하자 ④ 기존 설비·외부 요인(윗집 누수, 구조 변형, 자연재해). 다만 시공으로 기존 시설물이 손상된 경우에는 시공사가 보수합니다.</p>' +
        '<p><b>3. 하자 접수</b> — 하자를 발견하면 사진과 함께 아래 연락처로 알려주세요. 시공사는 접수일부터 7일 이내에 현장을 확인하고 원인과 보수 범위·일정을 안내합니다. 급격한 누수·감전 우려가 있으면 먼저 단수·전원 차단 등 조치를 하시고 지체 없이 연락 주세요.</p>' +
        '<p><b>4. 원인 판정</b> — 시공 전·중·후 공정 사진과 검수 기록으로 판정하며, 다툼이 있으면 한국소비자원·공인 감정기관의 감정에 따를 수 있습니다.</p>' +
      '</div>' +
      '<div class="sheet-memo"><div class="k">하자 접수처</div><div class="v">' + esc(b.name) + ' · ' + esc(b.phone) + (b.email ? ' · ' + esc(b.email) : '') + '</div></div>' +
      '<table class="doc-sign">' +
        '<tr><th>발급자 (시공사)</th><th>고객 확인</th></tr>' +
        '<tr><td>상호: ' + esc(b.name) + '<br>대표자: ' + esc(b.owner) + ' (서명 또는 인)<br>사업자등록번호: ' + esc(b.bizNo) + '<br>연락처: ' + esc(b.phone) + '</td>' +
        '<td>성명: ' + esc(meta.customer || '') + '<br>연락처: ' + esc(meta.phone || '') + '<br>수령일: ' + esc(today) + '</td></tr>' +
      '</table>' +
      '<div class="sheet-notes"><p>※ 본 하자보증서는 견적서(' + esc(quoteNoOf(q)) + ')를 기준으로 자동 발급된 문서입니다. 보증 범위·기간은 관련 법령과 서면 합의에 따릅니다.</p></div>' +
    '</article>';
  }

  function buildContractText(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var cm = contractMetaOf(q);
    var b = activeBrand();
    var lines = [];
    lines.push('[공정노트 계약서] 단품·부분공사 표준계약서 (요약본)');
    lines.push('계약번호: ' + docNoOf(q, 'C') + ' · 계약일: ' + (meta.date || STORE.todayISO()));
    lines.push('시공사: ' + b.name + ' (대표 ' + b.owner + ', 사업자등록번호 ' + b.bizNo + ', ' + b.phone + ')');
    lines.push('고객: ' + (meta.customer || '(미입력)') + (meta.phone ? ' (' + meta.phone + ')' : ''));
    lines.push('공사 현장: ' + (meta.siteName || '-') + ' · ' + (meta.address || '-'));
    lines.push('공사 내용: ' + contractCategoryLine(calc) + ' · 품목 ' + calc.itemCount + '건');
    lines.push('계약 금액: 금 ' + comma(calc.total) + '원 (일금 ' + CALC.wonToKorean(calc.total) + '원 정)');
    lines.push('지급 일정:');
    calc.payments.filter(function (p) { return p.active; }).forEach(function (p) {
      lines.push('- ' + p.label + ' ' + CALC.formatPct(p.ratio) + ' ' + comma(p.amount) + '원 (' + p.timing + ')');
    });
    lines.push('');
    lines.push('제1조(계약의 구성·공사 범위) 계약서·상세 견적서·서면 합의로 이루어지며 공사 범위·금액은 상세 견적서를 기준으로 합니다. 합의된 공사금액은 임의로 인상하지 않습니다.');
    lines.push('제2조(추가·변경공사) 변경·숨은 하자·견적 외 작업은 내용·금액·기간을 사전에 서면으로 합의한 뒤 진행합니다. 구두 요청만으로는 효력이 없습니다.');
    lines.push('제3조(대금 지급·해제·정산) 지급 지연 시 7일 이상 기한을 정해 최고하고, 미지급액에 연 6% 지연손해금. 계약금 위약금은 총 공사금액의 10% 한도. 시공사 귀책 해제 시 기성 정산·환급 및 총 공사금액의 10% 배상.');
    lines.push('제4조(하자담보·무상 보수) 방수 3년 · 그 외 시공 2년 · 제품 본체 제조사 A/S. 소모품·사용자 과실·고객 지급 자재·기존 설비 하자는 제외.');
    lines.push('제5조(시공 기준·검수·하자 접수) 욕실 바닥 구배 1/100 이상. 준공 통지 후 7일 내 검수, 하자 접수 후 7일 내 현장 확인.');
    lines.push('제6조(공정 사진·개인정보·분쟁) 공정 사진은 계약 이행 목적, 홍보는 별도 동의. 개인정보 3년 보관 후 파기. 분쟁은 협의 → 소비자분쟁조정 → 관할법원.');
    if (cm.terms) lines.push('특약사항: ' + cm.terms);
    lines.push('');
    lines.push('※ 견적서를 기준으로 자동 작성된 표준계약서 요약본입니다. 서명 전 내용을 확인하세요.');
    return lines.join('\n');
  }

  function buildWarrantyText(q) {
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var b = activeBrand();
    var lines = [];
    lines.push('[공정노트 하자보증서] No. ' + docNoOf(q, 'W'));
    lines.push('보증 대상: ' + (meta.siteName || '-') + ' · ' + (meta.address || '-'));
    lines.push('고객: ' + (meta.customer || '(미입력)') + (meta.phone ? ' (' + meta.phone + ')' : ''));
    lines.push('공사 내용: ' + contractCategoryLine(calc) + ' · 품목 ' + calc.itemCount + '건');
    lines.push('도급 금액: ' + comma(calc.total) + '원 · 발급일: ' + STORE.todayISO());
    lines.push('보증 기간:');
    lines.push('- 방수 공사: 3년');
    lines.push('- 그 외 시공: 2년');
    lines.push('- 제품 본체: 제조사 A/S (시공·설치 불량은 위 기간 적용)');
    lines.push('제외: 소모품·자연 소모 / 사용자 과실 / 고객 지급 자재 하자 / 기존 설비·외부 요인');
    lines.push('하자 접수: ' + b.name + ' · ' + b.phone + (b.email ? ' · ' + b.email : ''));
    return lines.join('\n');
  }

  function renderPrintDoc() {
    var box = $('print-doc');
    if (!box) return;
    var pd = state.printDoc;
    if (!pd) { box.innerHTML = ''; return; }
    var q = state.quotes[pd.quoteId] || (state.draft && state.draftMeta && state.draftMeta.id === pd.quoteId ? state.draft : null) || (state.draft && !state.draftMeta.id ? state.draft : null) || workingQuote();
    if (!q) { box.innerHTML = ''; return; }
    box.innerHTML = pd.type === 'contract' ? buildContractDoc(q) : buildWarrantyDoc(q);
  }

  function doPrintDoc(type) {
    var q = workingQuote();
    if (!q) { toast('먼저 견적서를 작성해 주세요'); return; }
    state.printDoc = { type: type, quoteId: q.id || null };
    renderPrintDoc();
    document.body.classList.add('has-print-doc');
    try { window.print(); } catch (e) { /* noop */ }
    setTimeout(function () { document.body.classList.remove('has-print-doc'); }, 1200);
  }

  function saveContractRecord() {
    var q = workingQuote();
    if (!q) return;
    var docs = STORE.loadDocs();
    var rec = {
      id: STORE.genId('d_'),
      quoteId: q.id || null,
      siteName: (q.meta && q.meta.siteName) || '',
      customer: (q.meta && q.meta.customer) || '',
      contractNo: docNoOf(q, 'C'),
      warrantyNo: docNoOf(q, 'W'),
      total: CALC.compute(q).total,
      createdAt: new Date().toISOString()
    };
    docs.unshift(rec);
    STORE.saveDocs(docs);
    contractMetaOf(q).savedAt = rec.createdAt;
    softSaveWorking();
    toast('계약서·하자보증서 발급 기록을 저장했습니다 (' + rec.contractNo + ')');
    render();
  }

  /* ───────────────────────── 화면 4 · PRO ───────────────────────── */
  function renderPro() {
    var view = $('view-pro');
    if (state.proKey) {
      if (!PRO_BY_KEY[state.proKey]) { navigate('#/pro'); return; }
      if (isPro()) {
        view.innerHTML = proWorkHtml(state.proKey);
        if (state.proKey === 'field' && !state.field.loaded) {
          state.field.loaded = true;
          loadFieldPhotos().then(function () {
            if (state.route === 'pro' && state.proKey === 'field') renderPro();
          });
        }
      } else {
        view.innerHTML = proPreviewHtml(state.proKey);
      }
      return;
    }
    view.innerHTML = proListHtml();
  }

  function proListHtml() {
    var pro = isPro();
    var cards = PRO_FEATURES.map(function (f) {
      return '' +
        '<article class="card pro-card" data-testid="pro-card-' + f.key + '">' +
          '<div class="pc-top"><span class="pro-num">' + f.num + '</span>' +
            '<div style="min-width:0"><h3>' + f.title + '</h3><div class="pc-desc">' + f.desc + '</div></div></div>' +
          '<div class="pc-foot">' +
            '<span class="pill ' + (pro ? 'green' : 'pro') + '">' + (pro ? 'PRO 활성 · 사용 가능' : '잠김 · 미리보기 가능') + '</span>' +
            '<button type="button" class="btn ' + (pro ? 'primary' : 'soft') + '" data-action="open-pro" data-key="' + f.key + '" data-testid="pro-open-' + f.key + '">' + (pro ? '열기' : '미리보기 열기') + '</button></div>' +
        '</article>';
    }).join('');

    var statusCard = pro
      ? '<section class="card card-pad" data-testid="pro-status-card"><div class="card-title">이용권 상태 <span class="pill green">' + esc(ENT.statusLabel()) + (state.ent.demo ? ' · 검수용 데모' : '') + '</span></div>' +
        '<p class="card-desc">PRO 6종이 실제로 작동합니다' + (state.ent.periodEnd ? (' · ' + (state.ent.demo ? '검수용 만료' : '이용 만료') + ' ' + fmtD(state.ent.periodEnd)) : '') + ' · <button type="button" class="link-btn" data-action="go-account" data-testid="go-account-link">설정에서 이용권 상태·백업 관리</button></p></section>'
      : '<section class="card card-pad" data-testid="pro-status-card"><div class="card-title">이용권 상태 <span class="pill grey">무료</span></div>' +
        '<p class="card-desc">무료로 견적 작성·PDF 공유·3분 빠른 견적을 사용할 수 있고, PRO 6종은 미리보기로 보여드립니다. <button type="button" class="link-btn" data-action="go-account" data-testid="go-account-link">이용권 코드 입력</button></p>' + (ENT.canStartTrial() ? '<div class="form-foot">' + trialBtnHtml('trial-start-pro') + '</div><p class="tiny muted" style="margin-top:6px">카드 등록 없음 · 기간이 끝나면 자동으로 무료로 돌아가고 요금은 청구되지 않습니다.</p>' : '') + '</section>';

    return '' +
      '<div class="view-head"><div><div class="kicker">공정노트 PRO</div><h1>PRO 기능</h1><div class="sub">' + (pro ? 'PRO 활성 — 6종 모두 실제로 저장·편집·출력됩니다' : '잠긴 기능도 모두 실제 화면으로 미리 볼 수 있습니다') + '</div></div></div>' +
      statusCard +
      '<section class="pro-hero">' +
        '<div class="k">PRO FEATURES · 6</div>' +
        '<h2>작업은 더 빠르게, 견적은 더 정확하게</h2>' +
        '<p>무제한 저장 · 원가·순이익 분석 · 공종별 자동 견적 · 계약서·하자보증서 · 고객·현장·공정사진 관리 · 업체 로고·브랜드 적용</p>' +
      '</section>' +
      '<div class="pro-grid">' + cards + '</div>' +
      (pro ? '' : '<div class="note-box">미리보기는 모두 열리며, 실제 적용·저장·내보내기는 무료 체험 또는 이용권으로 열립니다.</div>');
  }

  /* ── 무료: v1 미리보기 6종 (잠금 유지) ── */
  function proPreviewHtml(key) {
    var f = PRO_BY_KEY[key];
    var body = '';
    if (key === 'unlimited') body = proUnlimitedBody();
    else if (key === 'profit') body = proProfitBody();
    else if (key === 'presets') body = proPresetsBody();
    else if (key === 'contract') body = proContractBody();
    else if (key === 'field') body = proFieldBody();
    else if (key === 'brand') body = proBrandBody();

    return '' +
      '<div data-testid="pro-view" data-pro-key="' + key + '">' +
        '<div class="pro-view-head">' +
          '<button type="button" class="back-btn" data-action="back-to-pro" data-testid="pro-back">‹ PRO 목록</button>' +
          '<h2>' + f.title + '</h2>' +
          '<span class="pro-preview-tag">미리보기</span>' +
        '</div>' +
        body +
        '<div class="pro-lockbar">' +
          '<p><b>미리보기 화면</b>입니다. 실제 적용·저장·내보내기는 PRO 기능으로 열립니다.</p>' +
          '<button type="button" class="btn locked" data-action="pro-lock" data-feature="' + esc(f.title) + '" data-testid="pro-lock-' + key + '">' + ICON.lock + '<span>' + f.lock + '</span></button>' +
        '</div>' +
      '</div>';
  }

  function proUnlimitedBody() {
    var rows = state.ids.map(function (id, i) {
      var q = state.quotes[id];
      if (!q) return '';
      var c = CALC.compute(q);
      var searchName = ((q.meta.siteName || '') + ' ' + (q.meta.customer || '')).toLowerCase();
      return '<div class="pro-slot" data-name="' + esc(searchName) + '">' +
        '<div style="min-width:0"><div class="ps-name">' + (i + 1) + '. ' + esc(q.meta.siteName || '(현장명 없음)') + '</div>' +
        '<div class="ps-meta">' + esc(q.meta.customer || '고객 미입력') + ' · ' + esc(q.meta.date || '-') + ' · ' + comma(c.total) + '원</div></div>' +
        '<span class="pill green">저장됨</span></div>';
    }).join('') +
      '<div class="pro-slot" data-pro-extra="1"><div><div class="ps-name">4. 빈 슬롯</div><div class="ps-meta">무제한 슬롯 — PRO에서 열림</div></div><span class="pill pro">PRO</span></div>' +
      '<div class="pro-slot" data-pro-extra="1"><div><div class="ps-name">5. 빈 슬롯</div><div class="ps-meta">무제한 슬롯 — PRO에서 열림</div></div><span class="pill pro">PRO</span></div>' +
      '<div class="pro-slot" data-pro-extra="1"><div><div class="ps-name">6. 빈 슬롯</div><div class="ps-meta">무제한 슬롯 — PRO에서 열림</div></div><span class="pill pro">PRO</span></div>';

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">견적서 저장 슬롯 <span class="pill pro" data-testid="unlimited-badge">4건 이상 저장은 PRO</span></div>' +
        '<p class="card-desc">무료는 3건까지, PRO는 3건 제한 없이 저장합니다.</p>' +
        '<div class="search-wrap" style="margin-top:8px">' + ICON.search +
          '<input class="input" data-role="pro-search" data-testid="pro-search" inputmode="search" placeholder="견적서 검색 (현장명·고객명) — 미리보기" autocomplete="off"></div>' +
        '<div id="pro-slot-list" style="margin-top:6px">' + rows + '</div>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">백업 · 내보내기</div>' +
        '<p class="card-desc">견적서를 JSON 파일 하나로 내보내 다른 기기로 옮기거나 보관할 수 있습니다.</p>' +
        '<div class="btn-row" style="margin-top:9px">' +
          '<button type="button" class="btn locked" data-action="pro-lock" data-feature="무제한 저장 · JSON 백업" data-testid="pro-lock-backup">' + ICON.lock + '<span>JSON 백업 내보내기</span></button>' +
        '</div>' +
      '</section>';
  }

  function proProfitBody() {
    var q = workingQuote() || STORE.createEmptyQuote();
    var calc = CALC.compute(q);
    var base = calc.supplyTotal;
    var estCost = CALC.roundWon(base * EXAMPLE_COST_RATE);
    var estProfit = base - estCost;
    var estMargin = base > 0 ? (estProfit / base * 100) : 0;
    var costPct = Math.round(EXAMPLE_COST_RATE * 100);
    var profitPct = 100 - costPct;

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">원가·순이익 분석 <span class="pill violet" data-testid="profit-sample-tag">미리보기 · 예시 원가율 ' + costPct + '%</span></div>' +
        '<p class="card-desc">' + esc(q.meta.siteName || '작성 중 견적') + ' · 공급가액 <b class="num">' + comma(base) + '원</b> 기준</p>' +
        '<div class="profit-grid">' +
          '<div class="profit-cell"><div class="k">예상 원가 (' + costPct + '%)</div><div class="v num" data-testid="profit-cost">' + comma(estCost) + '원</div></div>' +
          '<div class="profit-cell hi"><div class="k">예상 순이익</div><div class="v num" data-testid="profit-net">' + comma(estProfit) + '원</div></div>' +
          '<div class="profit-cell"><div class="k">예상 마진율</div><div class="v num" data-testid="profit-rate">' + estMargin.toFixed(1) + '%</div></div>' +
        '</div>' +
        '<div class="cost-bar"><div class="c" style="width:' + costPct + '%"></div><div class="p" style="width:' + profitPct + '%"></div></div>' +
        '<div class="cost-legend"><span>예상 원가 ' + costPct + '%</span><span>예상 순이익 ' + profitPct + '%</span></div>' +
        '<div class="note-box warn">위 수치는 <b>예시 원가율 ' + costPct + '%</b>를 적용한 가상 미리보기입니다. 실제 매입·노무 원가가 아닙니다.</div>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">원가 항목 관리 (PRO)</div>' +
        '<ul class="guide-list">' +
          '<li><span class="gno">1</span><div>품목별 원가율·직접 원가를 입력하면 실제 예상 원가와 순이익이 계산됩니다.</div></li>' +
          '<li><span class="gno">2</span><div>손익분기 공급가액과 필요 이윤율을 한 화면에서 확인하고 CSV로 내보냅니다.</div></li>' +
        '</ul>' +
      '</section>';
  }

  function presetPreviewHtml() {
    var def = PRESET_BY_KEY[state.pro.preset] || PRESETS[0];
    var tq = presetTempQuote();
    var calc = CALC.compute(tq);
    var lines = [];
    var shown = 0;
    calc.sections.forEach(function (sec) {
      sec.items.forEach(function (x) {
        if (shown >= 6) return;
        shown += 1;
        lines.push('<div class="preset-line"><span class="n">' + esc(x.item.name) + (x.item.spec ? ' <span class="muted">' + esc(x.item.spec) + '</span>' : '') + ' <span class="muted">' + esc(String(x.item.qty)) + esc(x.item.unit) + '</span></span><span class="a num">' + comma(x.amount) + '원</span></div>');
      });
    });
    if (calc.itemCount > shown) {
      lines.push('<div class="preset-line"><span class="n muted">… 외 ' + (calc.itemCount - shown) + '품목</span><span class="a muted">자동 구성</span></div>');
    }
    return '' +
      '<div class="card-title" style="margin-top:4px">자동 구성 미리보기 <span class="pill violet">예시 단가 · 예시 수량</span></div>' +
      '<div>' + lines.join('') + '</div>' +
      '<div class="t-row" style="border-top:1.5px solid var(--line);border-bottom:0;margin-top:4px">' +
        '<div class="l"><b>예상 총 청구금액</b> <span class="tiny muted">' + esc(def.name) + ' · ' + CALC.comma(calc.itemCount) + '품목 · 이윤율 ' + CALC.formatPct(calc.marginRate) + '</span></div>' +
        '<div class="r num" data-testid="preset-total">' + comma(calc.total) + '원</div>' +
      '</div>' +
      '<div class="note-box">현재 작성 중인 견적의 이윤율·부가세 설정을 적용한 <b>예시</b>입니다. 실제 수량은 현장 실측에 따라 달라집니다.</div>';
  }

  function proPresetsBody() {
    var def = PRESET_BY_KEY[state.pro.preset] || PRESETS[0];
    var pro = isPro();
    var cards = PRESETS.map(function (p) {
      var on = p.key === state.pro.preset;
      return '<button type="button" class="card preset-card ' + (on ? 'on' : '') + '" data-action="preset-select" data-key="' + p.key + '" data-testid="preset-' + p.key + '">' +
        '<div class="preset-row"><span class="preset-ico">' + p.mark + '</span><div class="pt"><b>' + p.name + '</b><span>' + p.desc + '</span></div>' +
        (on ? '<span class="pill blue">선택</span>' : '') + '</div></button>';
    }).join('');

    var area = CALC.toNum(state.pro.area, def.defArea);
    return '' +
      '<div class="pro-grid" style="margin-top:0">' + cards + '</div>' +
      '<section class="card card-pad" style="margin-top:10px">' +
        '<div class="card-title">면적 · 옵션 <span class="pill blue">' + def.name + '</span></div>' +
        '<div class="preset-opts">' +
          '<div class="field"><label>면적 (㎡) <span class="hint" data-testid="preset-pyeong">약 ' + (area / SQM_PER_PYEONG).toFixed(1) + '평</span></label>' +
            '<div class="stepper">' +
              '<button type="button" data-action="preset-area-step" data-step="-1" aria-label="면적 감소">−</button>' +
              '<input data-role="preset-area" data-testid="preset-area" inputmode="decimal" value="' + esc(String(state.pro.area)) + '" aria-label="면적(제곱미터)">' +
              '<button type="button" data-action="preset-area-step" data-step="1" aria-label="면적 증가">+</button>' +
            '</div></div>' +
          (pro ? '<div class="field"><label>면적 (평)</label>' +
            '<div class="stepper" style="padding:0">' +
              '<input data-role="preset-pyeong-input" data-testid="preset-pyeong-input" inputmode="decimal" value="' + esc((area / SQM_PER_PYEONG).toFixed(1)) + '" aria-label="면적(평)" style="text-align:center">' +
            '</div></div>' : '') +
          (def.fixtures ?
            '<div class="field"><label>옵션</label>' +
              '<label class="check-toggle" style="display:flex;align-items:center;gap:7px;min-height:44px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:#FBFCFE;font-size:13px;font-weight:700">' +
                '<input type="checkbox" data-role="preset-fixtures" data-testid="preset-fixtures" ' + (state.pro.fixtures !== false ? 'checked' : '') + ' style="width:20px;height:20px;accent-color:var(--cobalt)"> 도기·수전 교체 포함</label></div>'
            : '<div class="field"><label>옵션</label><div class="note-box" style="margin-top:0">타일·설비 중심 구성</div></div>') +
        '</div>' +
        '<div id="preset-preview-box" class="preset-preview" data-testid="preset-preview-box">' + presetPreviewHtml() + '</div>' +
        (pro ? '<div class="form-foot"><button type="button" class="btn primary block big" data-action="preset-apply" data-testid="preset-apply">이 프리셋으로 새 견적 만들기 →</button></div>' : '') +
      '</section>';
  }

  function proContractBody() {
    var q = workingQuote() || STORE.createEmptyQuote();
    var calc = CALC.compute(q);
    var meta = q.meta || {};
    var cm = contractMetaOf(q);
    var b = activeBrand();
    var pro = isPro();
    var payLines = calc.payments.filter(function (p) { return p.active; }).map(function (p) {
      return p.label + ' ' + comma(p.amount) + '원(' + CALC.formatPct(p.ratio) + ')';
    }).join(' / ');
    var customer = meta.customer || '(고객명 미입력)';
    var site = meta.siteName || '(현장명 미입력)';
    var docs = STORE.loadDocs().filter(function (d) { return !q.id || d.quoteId === q.id || d.siteName === site; });

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">계약서 요약 <span class="pill ' + (pro ? 'green' : 'violet') + '">' + (pro ? 'PRO 작동 · 현재 견적 자동 반영' : '현재 견적 자동 반영') + '</span></div>' +
        '<div class="doc-preview" data-testid="contract-preview" style="margin-top:6px">' +
          '<h4>단품·부분공사 표준계약서 (요약)</h4>' +
          '<div class="dp-row"><span class="k">고객</span><span class="v" data-testid="contract-customer">' + esc(customer) + '</span></div>' +
          '<div class="dp-row"><span class="k">시공자</span><span class="v">' + esc(b.name) + '</span></div>' +
          '<div class="dp-row"><span class="k">공사 장소</span><span class="v">' + esc(meta.address || site) + '</span></div>' +
          '<div class="dp-row"><span class="k">공사 내용</span><span class="v">' + esc(site) + ' · 품목 ' + calc.itemCount + '건 / 공종 ' + calc.sectionCount + '개</span></div>' +
          '<div class="dp-row"><span class="k">계약 금액</span><span class="v" data-testid="contract-total">금 ' + comma(calc.total) + '원 (일금 ' + CALC.wonToKorean(calc.total) + '원 정)</span></div>' +
          '<div class="dp-row"><span class="k">지급 일정</span><span class="v">' + esc(payLines || '-') + '</span></div>' +
          '<div class="dp-row"><span class="k">작성일</span><span class="v">' + esc(meta.date || '-') + '</span></div>' +
          '<div class="dp-note">※ ' + (pro ? '계약서 요약입니다. [계약서 PDF 저장/인쇄]로 조항 요약본 전체를 A4로 출력합니다.' : '미리보기 요약입니다. 실제 계약서는 조항 전문과 별지가 포함되며 PRO에서 생성·저장합니다.') + ' 계약 내용은 법률 자문이 아니므로 서명 전 직접 확인하세요.</div>' +
        '</div>' +
      '</section>' +
      (pro ?
        '<section class="card card-pad">' +
          '<div class="card-title">계약 조건 <span class="pill blue">선택 입력</span></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label>공사 시작일</label><input class="input" type="date" data-role="contract-start" data-testid="contract-start" value="' + esc(cm.start || '') + '"></div>' +
            '<div class="field"><label>공사 완료일</label><input class="input" type="date" data-role="contract-end" data-testid="contract-end" value="' + esc(cm.end || '') + '"></div>' +
            '<div class="field full"><label>특약사항 <span class="hint">계약서에 인쇄됩니다</span></label><textarea class="input" data-role="contract-terms" data-testid="contract-terms" placeholder="예: 현장 추가 자재는 별도 협의">' + esc(cm.terms || '') + '</textarea></div>' +
          '</div>' +
          '<div class="btn-row" style="margin-top:9px">' +
            '<button type="button" class="btn primary" data-action="contract-print" data-testid="contract-print">계약서 PDF 저장/인쇄</button>' +
            '<button type="button" class="btn soft" data-action="contract-share" data-testid="contract-share">계약서 텍스트 공유</button>' +
          '</div>' +
        '</section>' :
        '') +
      '<section class="card card-pad">' +
        '<div class="card-title">하자보증서 <span class="pill ' + (pro ? 'green' : 'violet') + '">' + (pro ? 'PRO 작동' : '미리보기') + '</span></div>' +
        '<div class="warranty-card" style="margin-top:6px" data-testid="warranty-preview">' +
          '<h4>하자보증서</h4>' +
          '<p class="tiny muted" style="margin-top:3px">보증 대상: ' + esc(site) + ' · ' + esc(customer) + ' · 발급일 ' + esc(STORE.todayISO()) + '</p>' +
          '<ul class="warranty-list">' +
            '<li><span>방수 공사</span><b>3년</b></li>' +
            '<li><span>그 외 시공</span><b>2년</b></li>' +
            '<li><span>제품 본체</span><b>제조사 A/S</b></li>' +
          '</ul>' +
          '<div class="dp-note">※ ' + (pro ? '보증 범위·기간은 관련 법령과 서면 합의에 따르며, 사용자 부주의·천재지변·제3자 시공 변경은 제외됩니다.' : '미리보기입니다. 보증 범위·기간은 관련 법령과 서면 합의에 따르며, 사용자 부주의·천재지변·제3자 시공 변경은 제외됩니다.') + '</div>' +
        '</div>' +
        (pro ?
          '<div class="btn-row" style="margin-top:9px">' +
            '<button type="button" class="btn primary" data-action="warranty-print" data-testid="warranty-print">보증서 PDF 저장/인쇄</button>' +
            '<button type="button" class="btn soft" data-action="warranty-share" data-testid="warranty-share">보증서 텍스트 공유</button>' +
          '</div>' +
          '<div class="form-foot"><button type="button" class="btn block" data-action="contract-save" data-testid="contract-save">발급 기록 저장 (계약서·보증서 번호)</button></div>' +
          '<div class="tiny muted" style="margin-top:6px" data-testid="contract-nos">계약번호 ' + esc(docNoOf(q, 'C')) + ' · 보증서번호 ' + esc(docNoOf(q, 'W')) + '</div>' +
          (docs.length ? '<div class="card-title" style="margin-top:10px">발급 기록</div>' + docs.slice(0, 5).map(function (d) {
            return '<div class="hist-row"><div class="hi"><b>' + esc(d.contractNo) + ' · ' + esc(d.siteName || '-') + '</b><span>' + esc(d.customer || '-') + ' · ' + esc(fmtDT(d.createdAt)) + '</span></div><span class="ha num">' + comma(d.total) + '원</span></div>';
          }).join('') : '') :
          '<div class="btn-row" style="margin-top:9px">' +
            '<button type="button" class="btn locked" data-action="pro-lock" data-feature="하자보증서 저장" data-testid="pro-lock-warranty">' + ICON.lock + '<span>하자보증서 저장</span></button>' +
          '</div>') +
      '</section>' +
      (!pro ? '' : '');
  }

  function proFieldBody() {
    var hist = state.ids.map(function (id) {
      var q = state.quotes[id];
      if (!q) return '';
      var c = CALC.compute(q);
      return '<div class="hist-row"><div class="hi"><b>' + esc(q.meta.customer || '고객 미입력') + ' · ' + esc(q.meta.siteName || '(현장명 없음)') + '</b>' +
        '<span>' + esc(q.meta.date || '-') + ' · 품목 ' + c.itemCount + '건' + (q.isSample ? ' · 예시' : '') + '</span></div>' +
        '<span class="ha num">' + comma(c.total) + '원</span></div>';
    }).join('');

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">시공 전 · 중 · 후 타임라인 <span class="pill amber">샘플 자리</span></div>' +
        '<div class="timeline-steps">' +
          '<div class="tl-step"><div class="tl-photo">샘플 사진 자리<br>시공 전</div><div class="st">시공 전</div><div class="dt">철거 완료 · 사진 0장</div></div>' +
          '<div class="tl-step"><div class="tl-photo">샘플 사진 자리<br>시공 중</div><div class="st">시공 중</div><div class="dt">방수 2회 · 사진 0장</div></div>' +
          '<div class="tl-step"><div class="tl-photo">샘플 사진 자리<br>시공 후</div><div class="st">시공 후</div><div class="dt">준공 검수 · 사진 0장</div></div>' +
        '</div>' +
        '<p class="tiny muted" style="margin-top:7px">위 칸은 <b>샘플 자리 표시</b>입니다. 실제 공정사진은 PRO에서 저장·관리합니다.</p>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">고객 · 현장 이력 <span class="pill grey">' + state.ids.length + '건 저장됨</span></div>' +
        (hist || '<p class="card-desc">저장된 견적서가 없습니다.</p>') +
      '</section>';
  }

  function brandPreviewHtml() {
    var b = state.pro.brand;
    var q = workingQuote() || STORE.createEmptyQuote();
    var calc = CALC.compute(q);
    var color = safeColor(b.color);
    return '' +
      '<div class="brand-preview" style="--sheet-brand:' + color + '">' +
        '<div class="bp-top">' +
          (b.logo ? '<img class="biz-logo" src="' + esc(b.logo) + '" alt="로고 미리보기" data-testid="brand-logo-preview">' : '') +
          '<div style="min-width:0;flex:1"><div class="bp-name">' + esc(b.name || '상호') + '</div>' +
          '<div class="bp-meta">대표 ' + esc(b.owner || '-') + ' · ' + esc(b.phone || '-') + (b.bizNo ? ' · 사업자등록번호 ' + esc(b.bizNo) : '') + (b.address ? '<br>' + esc(b.address) : '') + '</div></div>' +
          '<div class="bp-doc" style="color:' + color + '">견적서</div>' +
        '</div>' +
        '<div class="bp-line"><span>현장</span><b>' + esc(q.meta.siteName || '(현장명)') + '</b></div>' +
        '<div class="bp-line"><span>고객</span><b>' + esc(q.meta.customer || '(고객명)') + '</b></div>' +
        '<div class="bp-line"><span>총 청구금액</span><b class="num" style="color:' + color + '">' + won(calc.total) + '</b></div>' +
        '<div class="bp-line"><span>입금 계좌</span><b>' + esc(b.account || '-') + '</b></div>' +
      '</div>';
  }

  function proBrandBody() {
    var b = state.pro.brand;
    var pro = isPro();
    var fields = [
      ['name', '상호', 'full'], ['owner', '대표자', ''], ['phone', '연락처', ''],
      ['bizNo', '사업자등록번호', ''], ['address', '사업장 주소', 'full'],
      ['account', '입금 계좌', 'full'], ['email', '이메일', 'full']
    ];
    var inputs = fields.map(function (f) {
      return '<div class="field ' + f[2] + '"><label>' + f[1] + '</label>' +
        '<input class="input" data-role="brand-input" data-field="' + f[0] + '" data-testid="brand-' + f[0] + '" value="' + esc(b[f[0]] || '') + '" autocomplete="off"></div>';
    }).join('');
    var swatches = BRAND_COLORS.map(function (c) {
      return '<button type="button" class="brand-swatch ' + (safeColor(b.color).toLowerCase() === c.toLowerCase() ? 'on' : '') + '" data-action="brand-color" data-color="' + c + '" aria-label="브랜드 컬러 ' + c + '"><i style="background:' + c + '"></i></button>';
    }).join('');

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">업체 정보 <span class="pill ' + (pro ? 'green' : 'violet') + '">' + (pro ? 'PRO 작동 · 영속 저장' : '미리보기 · 저장 안 됨') + '</span></div>' +
        '<div class="form-grid">' + inputs + '</div>' +
        '<div class="field" style="margin-top:9px"><label>브랜드 컬러</label><div class="brand-swatches">' + swatches +
          '<input type="color" class="brand-color-input" data-role="brand-color-custom" data-testid="brand-color-custom" value="' + safeColor(b.color) + '" aria-label="브랜드 컬러 직접 선택"></div></div>' +
        (pro ?
          '<div class="field" style="margin-top:9px"><label>로고 이미지 <span class="hint">최대 320px로 리사이즈해 저장</span></label>' +
            '<input class="input file-input" type="file" accept="image/*" data-role="brand-logo-input" data-testid="brand-logo-input">' +
            (b.logo ? '<div class="logo-row"><img class="logo-thumb" src="' + esc(b.logo) + '" alt="업체 로고"><button type="button" class="btn sm danger" data-action="brand-logo-remove" data-testid="brand-logo-remove">로고 제거</button></div>' : '') +
          '</div>' +
          '<div class="form-foot"><button type="button" class="btn primary block" data-action="brand-save" data-testid="brand-save-btn">브랜드 저장</button></div>' +
          '<div class="tiny muted" style="margin-top:6px" data-testid="brand-saved">' + (STORE.hasBrand() && b.savedAt ? ('저장됨 · ' + fmtDT(b.savedAt)) : '아직 저장 전 — 저장하면 고객용 견적서·계약서·보증서 헤더에 적용됩니다') + '</div>'
          : '') +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">고객용 견적서 헤더 미리보기</div>' +
        '<div id="brand-preview-box" data-testid="brand-preview">' + brandPreviewHtml() + '</div>' +
        (!pro ? '<div class="note-box">위 입력값은 미리보기용이며 저장되지 않습니다. 실제 적용·로고 업로드는 PRO에서 열립니다.</div>' : '<div class="note-box">저장 즉시 고객용 견적서 · 계약서 · 하자보증서 PDF 헤더에 실시간 반영됩니다.</div>') +
      '</section>';
  }

  /* ───────────────────────── PRO 실제 작동 화면 6종 ───────────────────────── */
  function proWorkHtml(key) {
    var f = PRO_BY_KEY[key];
    var body = '';
    if (key === 'unlimited') body = proUnlimitedWork();
    else if (key === 'profit') body = proProfitWork();
    else if (key === 'presets') body = proPresetsBody();
    else if (key === 'contract') body = proContractBody();
    else if (key === 'field') body = proFieldWork();
    else if (key === 'brand') body = proBrandBody();

    return '' +
      '<div data-testid="pro-view" data-pro-key="' + key + '" data-pro-active="1">' +
        '<div class="pro-view-head">' +
          '<button type="button" class="back-btn" data-action="back-to-pro" data-testid="pro-back">‹ PRO 목록</button>' +
          '<h2>' + f.title + '</h2>' +
          '<span class="pill green" data-testid="pro-active-tag">PRO 작동</span>' +
        '</div>' +
        body +
      '</div>';
  }

  /* PRO 01 — 무제한 저장 (검색·필터·정렬·복제·삭제·편집) */
  function proUnlimitedWork() {
    var entries = listEntries();
    var term = (state.list.query || '').trim().toLowerCase();
    var filter = state.list.filter || 'all';
    var sort = state.list.sort || 'recent';
    var shown = entries.filter(function (x) {
      var hay = ((x.q.meta.siteName || '') + ' ' + (x.q.meta.customer || '') + ' ' + (x.q.meta.phone || '') + ' ' + (x.q.meta.address || '')).toLowerCase();
      if (term && hay.indexOf(term) === -1) return false;
      if (filter === 'sample') return !!x.q.isSample;
      if (filter !== 'all') return (x.q.meta.vatMode || 'exclusive') === filter;
      return true;
    });
    shown.sort(function (a, b) {
      if (sort === 'recent') return String(b.q.updatedAt || '').localeCompare(String(a.q.updatedAt || ''));
      if (sort === 'oldest') return String(a.q.updatedAt || '').localeCompare(String(b.q.updatedAt || ''));
      if (sort === 'total_desc') return CALC.compute(b.q).total - CALC.compute(a.q).total;
      if (sort === 'total_asc') return CALC.compute(a.q).total - CALC.compute(b.q).total;
      if (sort === 'name') return String(a.q.meta.siteName || '').localeCompare(String(b.q.meta.siteName || ''), 'ko');
      return 0;
    });

    var rows = shown.map(function (x) {
      var c = CALC.compute(x.q);
      return '<div class="pro-slot work-slot" data-testid="work-slot-' + esc(x.id) + '">' +
        '<div style="min-width:0"><div class="ps-name">' + esc(x.q.meta.siteName || '(현장명 없음)') + (x.q.isSample ? ' <span class="pill amber">예시</span>' : '') + '</div>' +
        '<div class="ps-meta">' + esc(x.q.meta.customer || '고객 미입력') + ' · ' + esc(x.q.meta.date || '-') + ' · ' + comma(c.total) + '원</div></div>' +
        '<div class="slot-acts">' +
          '<button type="button" class="btn sm soft" data-action="edit-quote" data-id="' + esc(x.id) + '">편집</button>' +
          '<button type="button" class="btn sm" data-action="duplicate-quote" data-id="' + esc(x.id) + '">복제</button>' +
          '<button type="button" class="btn sm danger" data-action="delete-quote" data-id="' + esc(x.id) + '">삭제</button>' +
        '</div></div>';
    }).join('');

    var filters = [['all', '전체'], ['exclusive', '부가세 별도'], ['inclusive', '부가세 포함'], ['none', '부가세 미적용'], ['sample', '예시 샘플']];
    var sorts = [['recent', '최신순'], ['oldest', '오래된순'], ['total_desc', '금액 높은순'], ['total_asc', '금액 낮은순'], ['name', '현장명순']];

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">견적서 저장 슬롯 <span class="pill green" data-testid="unlimited-work-badge">PRO · 무제한 (' + entries.length + '건)</span></div>' +
        '<p class="card-desc">3건 한도 없이 저장하고, 현장명·고객명 검색과 부가세·금액·현장명 정렬, 복제를 사용합니다.</p>' +
        '<div class="search-wrap" style="margin-top:8px">' + ICON.search +
          '<input class="input" data-role="pro-search" data-testid="pro-search" inputmode="search" placeholder="견적서 검색 (현장명·고객명·주소)" autocomplete="off" value="' + esc(state.list.query) + '"></div>' +
        '<div class="toolbar-row">' +
          '<select class="input" data-role="pro-filter" data-testid="pro-filter" aria-label="부가세 필터">' + filters.map(function (f) { return '<option value="' + f[0] + '"' + (filter === f[0] ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('') + '</select>' +
          '<select class="input" data-role="pro-sort" data-testid="pro-sort" aria-label="정렬">' + sorts.map(function (s) { return '<option value="' + s[0] + '"' + (sort === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select>' +
        '</div>' +
        '<div id="pro-slot-list" style="margin-top:6px">' + (rows || '<div class="picker-empty" data-testid="work-slots-empty">조건에 맞는 견적서가 없습니다.</div>') + '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="new-quote" data-testid="work-new-quote">＋ 새 견적 작성 (무제한 저장)</button></div>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">백업 · 내보내기</div>' +
        '<p class="card-desc">견적서·고객·사진 전체를 파일 하나(.gongjeong.json)로 내보내 다른 기기로 옮기거나 암호화해 보관합니다.</p>' +
        '<div class="btn-row" style="margin-top:9px">' +
          '<button type="button" class="btn primary" data-action="backup-export-quick" data-testid="work-backup-plain">전체 백업 내보내기</button>' +
          '<button type="button" class="btn soft" data-action="go-account" data-testid="work-backup-more">암호화·복구 설정</button>' +
        '</div>' +
      '</section>';
  }

  /* PRO 02 — 원가·순이익 분석 */
  function ensureCost(q) {
    if (!q.cost || typeof q.cost !== 'object') q.cost = { defaultRate: EXAMPLE_COST_RATE, overhead: 0, items: {} };
    if (!q.cost.items || typeof q.cost.items !== 'object') q.cost.items = {};
    if (typeof q.cost.defaultRate !== 'number' || !isFinite(q.cost.defaultRate)) q.cost.defaultRate = EXAMPLE_COST_RATE;
    if (q.cost.overhead === undefined || q.cost.overhead === null) q.cost.overhead = 0;
    return q.cost;
  }

  function quoteCostModel(q) {
    var calc = CALC.compute(q);
    var cost = q.cost || {};
    var defRate = (typeof cost.defaultRate === 'number' && isFinite(cost.defaultRate)) ? cost.defaultRate : EXAMPLE_COST_RATE;
    var overhead = CALC.toNum(cost.overhead, 0);
    var items = [];
    var directSum = 0;
    calc.sections.forEach(function (sec) {
      sec.items.forEach(function (x) {
        var c = (cost.items && cost.items[x.item.id]) || {};
        var rate = (c.rate === null || c.rate === undefined || c.rate === '') ? null : CALC.toNum(c.rate, 0);
        var unitCost = (c.unitCost === null || c.unitCost === undefined || c.unitCost === '') ? null : CALC.toNum(c.unitCost, 0);
        var qty = CALC.toNum(x.item.qty, 0);
        var itemCost;
        var mode;
        if (unitCost !== null) { itemCost = CALC.roundWon(qty * unitCost); mode = 'unit'; }
        else if (rate !== null) { itemCost = CALC.roundWon(x.amount * rate); mode = 'rate'; }
        else { itemCost = CALC.roundWon(x.amount * defRate); mode = 'default'; }
        directSum += itemCost;
        items.push({ section: sec.name, id: x.item.id, name: x.item.name, unit: x.item.unit, qty: x.item.qty, amount: x.amount, rate: rate, unitCost: unitCost, cost: itemCost, mode: mode, effRate: x.amount > 0 ? itemCost / x.amount : 0 });
      });
    });
    var totalCost = directSum + overhead;
    var revenue = calc.netSupply;
    var netProfit = revenue - totalCost;
    var marginRate = revenue > 0 ? (netProfit / revenue) : 0;
    var breakEvenSupply = totalCost;
    var breakEvenMarginRate = calc.directCost > 0 ? (totalCost / calc.directCost - 1) : 0;

    var secMap = {};
    items.forEach(function (it) {
      if (!secMap[it.section]) secMap[it.section] = { name: it.section, amount: 0, cost: 0 };
      secMap[it.section].amount += it.amount;
      secMap[it.section].cost += it.cost;
    });
    var sections = Object.keys(secMap).map(function (k) {
      var s = secMap[k];
      s.revenue = calc.directCost > 0 ? CALC.roundWon(revenue * s.amount / calc.directCost) : 0;
      s.profit = s.revenue - s.cost;
      s.rate = s.revenue > 0 ? s.profit / s.revenue : 0;
      return s;
    });

    return {
      calc: calc, items: items, sections: sections,
      defaultRate: defRate, overhead: overhead,
      directCostSum: directSum, totalCost: totalCost,
      revenue: revenue, netProfit: netProfit, marginRate: marginRate,
      breakEvenSupply: breakEvenSupply, breakEvenMarginRate: breakEvenMarginRate,
      currentMarginRate: calc.marginRate
    };
  }

  function profitChartHtml(model) {
    var maxVal = 0;
    model.sections.forEach(function (s) { maxVal = Math.max(maxVal, s.revenue, s.cost); });
    if (maxVal <= 0) return '<div class="tiny muted">표시할 공종이 없습니다.</div>';
    return model.sections.map(function (s) {
      var rw = Math.max(2, Math.round(s.revenue / maxVal * 100));
      var cw = Math.max(2, Math.round(s.cost / maxVal * 100));
      return '<div class="pbar-row" data-sec="' + esc(s.name) + '">' +
        '<div class="pbar-head"><b>' + esc(s.name) + '</b><span class="num">매출 ' + comma(s.revenue) + ' · 원가 ' + comma(s.cost) + ' · ' + (s.rate * 100).toFixed(1) + '%</span></div>' +
        '<div class="pbar-track"><span class="pbar rev" style="width:' + rw + '%"></span></div>' +
        '<div class="pbar-track"><span class="pbar cost" style="width:' + cw + '%"></span></div>' +
      '</div>';
    }).join('');
  }

  function profitSummaryHtml(model) {
    var costPct = model.revenue > 0 ? Math.round(model.totalCost / model.revenue * 100) : 0;
    var profitPct = 100 - costPct;
    return '' +
      '<div class="profit-grid profit-grid-4">' +
        '<div class="profit-cell"><div class="k">예상 총원가</div><div class="v num" data-testid="profit-cost">' + comma(model.totalCost) + '원</div></div>' +
        '<div class="profit-cell hi"><div class="k">예상 순이익</div><div class="v num" data-testid="profit-net">' + comma(model.netProfit) + '원</div></div>' +
        '<div class="profit-cell"><div class="k">마진율</div><div class="v num" data-testid="profit-rate">' + (model.marginRate * 100).toFixed(1) + '%</div></div>' +
        '<div class="profit-cell"><div class="k">손익분기 공급가액</div><div class="v num" data-testid="profit-breakeven">' + comma(model.breakEvenSupply) + '원</div></div>' +
      '</div>' +
      '<div class="cost-bar"><div class="c" style="width:' + Math.max(0, Math.min(100, costPct)) + '%"></div><div class="p" style="width:' + Math.max(0, Math.min(100, profitPct)) + '%"></div></div>' +
      '<div class="cost-legend"><span>총원가 ' + costPct + '%</span><span>순이익 ' + profitPct + '%</span></div>' +
      '<div class="profit-rows">' +
        '<div class="t-row"><div class="l">공급가액 (부가세 제외)</div><div class="r num" data-testid="profit-revenue">' + won(model.revenue) + '</div></div>' +
        '<div class="t-row"><div class="l">직접 원가 합계</div><div class="r num" data-testid="profit-direct-cost">' + won(model.directCostSum) + '</div></div>' +
        '<div class="t-row"><div class="l">간접비 · 고정비</div><div class="r num" data-testid="profit-overhead-show">' + won(model.overhead) + '</div></div>' +
        '<div class="t-row main-total"><div class="l">예상 순이익</div><div class="r num" data-testid="profit-net-2">' + won(model.netProfit) + '</div></div>' +
      '</div>' +
      '<div class="check-line ' + (model.breakEvenMarginRate <= model.currentMarginRate + 1e-9 ? '' : 'bad') + '" data-testid="profit-breakeven-rate">손익분기 이윤율 ' + (model.breakEvenMarginRate * 100).toFixed(1) + '% (현재 이윤율 ' + (model.currentMarginRate * 100).toFixed(1) + '%) — ' + (model.breakEvenMarginRate <= model.currentMarginRate + 1e-9 ? '현재 견적은 손익분기 이상' : '현재 견적이 손익분기 미만') + '</div>';
  }

  function proProfitWork() {
    var q = workingQuote();
    if (!q) {
      return '<section class="card empty-box"><b>분석할 견적서가 없습니다</b>견적서를 먼저 작성하거나 선택하세요.<div class="form-foot"><button type="button" class="btn primary block" data-action="new-quote">＋ 새 견적 작성</button></div></section>';
    }
    var cost = ensureCost(q);
    var model = quoteCostModel(q);
    var defPct = Math.round(cost.defaultRate * 1000) / 10;

    var itemRows = model.items.map(function (it) {
      var rateVal = (it.rate !== null) ? String(Math.round(it.rate * 1000) / 10) : '';
      var unitVal = (it.unitCost !== null) ? String(it.unitCost) : '';
      return '<div class="cost-item" data-testid="cost-item-' + esc(it.id) + '">' +
        '<div class="ci-head"><b>' + esc(it.name) + '</b><span class="num">' + comma(it.amount) + '원</span></div>' +
        '<div class="ci-meta">' + esc(it.section) + ' · ' + esc(String(it.qty)) + esc(it.unit || '') + ' · 예상 원가 <b class="num" data-role="profit-item-cost" data-item-id="' + esc(it.id) + '">' + comma(it.cost) + '원</b> <span class="tiny muted" data-role="profit-item-mode" data-item-id="' + esc(it.id) + '">' + (it.mode === 'unit' ? '단위원가 적용' : (it.mode === 'rate' ? '원가율 적용' : '기본 원가율')) + '</span></div>' +
        '<div class="ci-inputs">' +
          '<div class="field"><label>원가율 % <span class="hint">기본 ' + defPct + '%</span></label><input class="input" inputmode="decimal" data-role="cost-rate" data-item-id="' + esc(it.id) + '" data-testid="profit-rate-' + esc(it.id) + '" value="' + esc(rateVal) + '" placeholder="기본 ' + defPct + '" aria-label="' + esc(it.name) + ' 원가율(%)"></div>' +
          '<div class="field"><label>단위 원가(원) <span class="hint">우선 적용</span></label><input class="input" inputmode="decimal" data-role="cost-unitcost" data-item-id="' + esc(it.id) + '" data-testid="profit-unitcost-' + esc(it.id) + '" value="' + esc(unitVal) + '" placeholder="금액" aria-label="' + esc(it.name) + ' 단위 원가(원)"></div>' +
        '</div>' +
      '</div>';
    }).join('');

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">원가·순이익 분석 <span class="pill green">PRO 작동</span></div>' +
        '<p class="card-desc">' + esc(q.meta.siteName || '작성 중 견적') + ' · 공급가액 <b class="num">' + comma(model.revenue) + '원</b> 기준</p>' +
        '<div class="form-grid" style="margin-top:9px">' +
          '<div class="field"><label>기본 원가율 (%)</label><input class="input" inputmode="decimal" data-role="cost-default-rate" data-testid="profit-default-rate" value="' + esc(String(defPct)) + '" aria-label="기본 원가율(%)"></div>' +
          '<div class="field"><label>간접비 · 고정비 (원)</label><input class="input" inputmode="decimal" data-role="cost-overhead" data-testid="profit-overhead" value="' + esc(String(cost.overhead || 0)) + '" aria-label="간접비(원)"></div>' +
        '</div>' +
        '<div id="profit-summary" data-testid="profit-summary">' + profitSummaryHtml(model) + '</div>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">공종별 매출 · 원가 막대 차트 <span class="pill blue">공종별</span></div>' +
        '<div class="pbar-legend"><span><i class="lg rev"></i>매출(공급가액 환산)</span><span><i class="lg cost"></i>예상 원가</span></div>' +
        '<div id="profit-chart" data-testid="profit-chart">' + profitChartHtml(model) + '</div>' +
      '</section>' +
      '<section class="card card-pad">' +
        '<div class="card-title">품목별 원가 입력 <span class="pill grey">' + model.items.length + '품목</span></div>' +
        '<p class="card-desc">원가율(%) 또는 단위 원가(원)를 입력하면 즉시 다시 계산합니다. 단위 원가가 있으면 우선 적용합니다. 비워 두면 기본 원가율을 씁니다.</p>' +
        '<div style="margin-top:6px">' + itemRows + '</div>' +
        '<div class="btn-row" style="margin-top:9px">' +
          '<button type="button" class="btn primary" data-action="profit-csv" data-testid="profit-csv">원가분석 CSV 내보내기</button>' +
          '<button type="button" class="btn soft" data-action="profit-reset" data-testid="profit-reset">원가 초기화</button>' +
        '</div>' +
        '<div class="note-box">입력한 원가는 이 견적서에만 저장되며 고객용 견적서·PDF에는 표시되지 않습니다.</div>' +
      '</section>';
  }

  function recalcProfitUI() {
    var q = workingQuote();
    if (!q) return;
    var model = quoteCostModel(q);
    var box = $('profit-summary');
    if (box) box.innerHTML = profitSummaryHtml(model);
    var chart = $('profit-chart');
    if (chart) chart.innerHTML = profitChartHtml(model);
    model.items.forEach(function (it) {
      var el = document.querySelector('[data-role="profit-item-cost"][data-item-id="' + it.id + '"]');
      if (el) el.textContent = comma(it.cost) + '원';
      var mode = document.querySelector('[data-role="profit-item-mode"][data-item-id="' + it.id + '"]');
      if (mode) mode.textContent = it.mode === 'unit' ? '단위원가 적용' : (it.mode === 'rate' ? '원가율 적용' : '기본 원가율');
    });
  }

  function costCsvOf(q) {
    var model = quoteCostModel(q);
    var rows = [['공종', '품명', '규격', '수량', '단위', '적용단가', '공급가액', '원가율(%)', '단위원가(원)', '예상원가(원)']];
    model.items.forEach(function (it) {
      rows.push([
        it.section, it.name, '', String(it.qty), it.unit,
        String(it.qty > 0 ? CALC.roundWon(it.amount / CALC.toNum(it.qty, 1)) : 0),
        String(it.amount),
        (it.effRate * 100).toFixed(1),
        it.unitCost !== null ? String(it.unitCost) : '',
        String(it.cost)
      ]);
    });
    rows.push(['합계', '', '', '', '', '', String(model.revenue), '', '', String(model.totalCost)]);
    rows.push(['간접비', '', '', '', '', '', '', '', '', String(model.overhead)]);
    rows.push(['예상 순이익', '', '', '', '', '', String(model.netProfit), (model.marginRate * 100).toFixed(1), '', '']);
    rows.push(['손익분기 공급가액', '', '', '', '', '', String(model.breakEvenSupply), '', '', '']);
    var escCell = function (v) {
      var s = String(v === null || v === undefined ? '' : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '\uFEFF' + rows.map(function (r) { return r.map(escCell).join(','); }).join('\r\n');
  }

  /* PRO 05 — 고객·현장·공정사진 관리 */
  function loadFieldPhotos() {
    if (!STORE.IDB.available()) { state.field.photos = []; return Promise.resolve([]); }
    return STORE.IDB.allPhotos().then(function (list) {
      state.field.photos = list || [];
      return state.field.photos;
    }, function () { state.field.photos = []; return []; });
  }

  function resizeImageFile(file, maxDim, quality, preferPng) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) { reject(new Error('이미지 크기를 읽을 수 없습니다')); return; }
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext('2d');
          if (!preferPng) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch); }
          ctx.drawImage(img, 0, 0, cw, ch);
          var mime = preferPng ? 'image/png' : 'image/jpeg';
          try {
            resolve({ dataUrl: canvas.toDataURL(mime, quality || 0.72), w: cw, h: ch });
          } catch (e) { reject(new Error('이미지를 변환할 수 없습니다')); }
        };
        img.onerror = function () { reject(new Error('이미지를 읽을 수 없습니다')); };
        img.src = reader.result;
      };
      reader.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      reader.readAsDataURL(file);
    });
  }

  function fieldWorkHtml() {
    var sites = STORE.loadCustomers().slice().sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
    var photos = state.field.photos || [];
    var sel = state.field.selectedSiteId;
    var selSite = sites.filter(function (s) { return s.id === sel; })[0] || null;
    var stage = state.field.stage || 'before';
    var stageLabel = function (k) { var f = FIELD_STAGES.filter(function (s) { return s.key === k; })[0]; return f ? f.label : k; };

    var siteCards = sites.map(function (s) {
      var isOn = s.id === sel;
      var count = function (k) { return photos.filter(function (p) { return p.siteId === s.id && p.stage === k; }).length; };
      return '<div class="site-card' + (isOn ? ' on' : '') + '" data-testid="site-card-' + esc(s.id) + '">' +
        '<div class="sc-top"><div style="min-width:0"><b>' + esc(s.siteName || '(현장명 없음)') + '</b>' +
          '<span>' + esc(s.name || '(고객명 없음)') + (s.phone ? ' · ' + esc(s.phone) : '') + '</span>' +
          (s.address ? '<span class="sc-addr">' + esc(s.address) + '</span>' : '') + '</div>' +
          '<span class="pill ' + (s.status === '완료' ? 'green' : (s.status === '시공중' ? 'blue' : 'grey')) + '" data-role="site-status-pill">' + esc(s.status || '상담') + '</span></div>' +
        '<div class="sc-counts"><span>시공 전 <b>' + count('before') + '</b></span><span>시공 중 <b>' + count('during') + '</b></span><span>시공 후 <b>' + count('after') + '</b></span></div>' +
        '<div class="sc-acts">' +
          '<select class="input sc-status" data-role="field-status-change" data-id="' + esc(s.id) + '" aria-label="현장 상태 변경">' + FIELD_STATUS.map(function (st) { return '<option value="' + st + '"' + ((s.status || '상담') === st ? ' selected' : '') + '>' + st + '</option>'; }).join('') + '</select>' +
          '<button type="button" class="btn sm ' + (isOn ? 'primary' : 'soft') + '" data-action="field-select" data-id="' + esc(s.id) + '">' + (isOn ? '사진 관리 중' : '사진 관리') + '</button>' +
          '<button type="button" class="btn sm danger" data-action="field-delete" data-id="' + esc(s.id) + '">삭제</button>' +
        '</div>' +
      '</div>';
    }).join('');

    var detail = '';
    if (selSite) {
      var sitePhotos = photos.filter(function (p) { return p.siteId === selSite.id; });
      var stageCount = function (k) { return sitePhotos.filter(function (p) { return p.stage === k; }).length; };
      var chips = FIELD_STAGES.map(function (st) {
        return '<button type="button" class="chip ' + (stage === st.key ? 'on' : '') + '" data-action="field-stage" data-stage="' + st.key + '" data-testid="field-stage-' + st.key + '">' + st.label + ' (' + stageCount(st.key) + ')</button>';
      }).join('');
      var groups = FIELD_STAGES.map(function (st) {
        var list = sitePhotos.filter(function (p) { return p.stage === st.key; });
        if (!list.length) return '';
        return '<div class="photo-group" data-testid="photo-group-' + st.key + '"><div class="pg-title">' + st.label + ' <span class="cnt">' + list.length + '장</span></div><div class="photo-grid">' +
          list.map(function (p) {
            return '<div class="photo-cell" data-testid="photo-' + esc(p.id) + '">' +
              '<button type="button" class="photo-thumb" data-action="field-photo-view" data-id="' + esc(p.id) + '" aria-label="사진 크게 보기"><img src="' + esc(p.dataUrl) + '" alt="' + esc(p.name || '공정사진') + '"></button>' +
              '<button type="button" class="photo-del" data-action="field-photo-delete" data-id="' + esc(p.id) + '" aria-label="사진 삭제">✕</button>' +
            '</div>';
          }).join('') + '</div></div>';
      }).join('');
      detail = '<section class="card card-pad" data-testid="field-detail">' +
        '<div class="card-title">공정사진 — <span data-testid="field-detail-title">' + esc(selSite.siteName) + '</span> <span class="pill green" data-testid="field-photo-total">' + sitePhotos.length + '장</span></div>' +
        '<div class="chips" style="padding-top:4px">' + chips + '</div>' +
        '<label class="upload-box" data-testid="field-upload-label"><input type="file" accept="image/*" multiple data-role="field-photo-input" data-testid="field-photo-input"><span>＋ <b>' + stageLabel(stage) + '</b> 사진 선택 · 촬영</span></label>' +
        '<div class="tiny muted" style="margin-top:5px">선택한 사진은 최대 900px로 리사이즈해 이 기기(IndexedDB)에만 저장합니다 — 서버 전송 0건.</div>' +
        (groups || '<div class="picker-empty" data-testid="photos-empty">아직 등록된 공정사진이 없습니다. 위에서 ' + stageLabel(stage) + ' 사진을 선택하세요.</div>') +
      '</section>';
    }

    return '' +
      '<section class="card card-pad">' +
        '<div class="card-title">현장 등록 <span class="pill blue">고객·현장</span></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label>고객명</label><input class="input" id="field-name" data-testid="field-name" placeholder="고객 이름" autocomplete="off"></div>' +
          '<div class="field"><label>연락처</label><input class="input" type="tel" inputmode="tel" id="field-phone" data-testid="field-phone" placeholder="010-0000-0000" autocomplete="off"></div>' +
          '<div class="field full"><label>현장명 *</label><input class="input" id="field-site" data-testid="field-site" placeholder="예: 연지자이 107동 1202호" autocomplete="off"></div>' +
          '<div class="field full"><label>주소</label><input class="input" id="field-address" data-testid="field-address" placeholder="공사 현장 주소" autocomplete="off"></div>' +
          '<div class="field"><label>상태</label><select class="input" id="field-status" data-testid="field-status">' + FIELD_STATUS.map(function (st) { return '<option value="' + st + '">' + st + '</option>'; }).join('') + '</select></div>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="field-add" data-testid="field-add-btn">＋ 현장 등록</button></div>' +
      '</section>' +
      detail +
      '<section class="card card-pad">' +
        '<div class="card-title">고객 · 현장 목록 <span class="pill grey">' + sites.length + '곳</span></div>' +
        (siteCards || '<div class="picker-empty" data-testid="sites-empty">등록된 현장이 없습니다. 위에서 첫 현장을 등록하세요.</div>') +
      '</section>';
  }

  function proFieldWork() {
    return '<div data-testid="field-work">' + fieldWorkHtml() + '</div>';
  }

  function addSiteFromForm() {
    var nameEl = $('field-name'), siteEl = $('field-site');
    if (!nameEl || !siteEl) return;
    var name = nameEl.value.trim();
    var siteName = siteEl.value.trim();
    if (!name && !siteName) { toast('고객명 또는 현장명을 입력해 주세요'); siteEl.focus(); return; }
    var list = STORE.loadCustomers();
    var now = new Date().toISOString();
    var rec = {
      id: STORE.genId('c_'),
      name: name || '(이름 없음)',
      phone: (($('field-phone') || {}).value || '').trim(),
      siteName: siteName || '(현장명 없음)',
      address: (($('field-address') || {}).value || '').trim(),
      status: ($('field-status') || {}).value || '상담',
      memo: '',
      createdAt: now,
      updatedAt: now
    };
    list.unshift(rec);
    STORE.saveCustomers(list);
    state.field.selectedSiteId = rec.id;
    state.field.stage = 'before';
    toast('현장을 등록했습니다: ' + rec.siteName);
    render();
  }

  function handleFieldPhotos(files) {
    var siteId = state.field.selectedSiteId;
    var stage = state.field.stage || 'before';
    if (!siteId) { toast('먼저 현장을 선택해 주세요'); return; }
    if (!files || !files.length) return;
    if (!STORE.IDB.available()) { toast('이 브라우저에서는 사진 저장(IndexedDB)을 지원하지 않습니다'); return; }
    var arr = Array.prototype.slice.call(files);
    var added = 0, failed = 0;
    var chain = Promise.resolve();
    arr.forEach(function (file) {
      chain = chain.then(function () {
        return resizeImageFile(file, 900, 0.72, false).then(function (r) {
          var rec = {
            id: STORE.genId('ph_'),
            siteId: siteId,
            stage: stage,
            name: file.name || '공정사진',
            dataUrl: r.dataUrl,
            w: r.w,
            h: r.h,
            size: r.dataUrl.length,
            createdAt: new Date().toISOString()
          };
          return STORE.IDB.putPhoto(rec).then(function () { added += 1; });
        }).catch(function () { failed += 1; });
      });
    });
    chain.then(function () { return loadFieldPhotos(); }).then(function () {
      toast('공정사진 ' + added + '장을 이 기기에 저장했습니다' + (failed ? ' (실패 ' + failed + '장)' : ''));
      render();
    });
  }

  /* ───────────────────────── 화면 5 · 계정 · 설정 ───────────────────────── */
  function entStatusCls() {
    var s = state.ent || ENT.get();
    if (s.status === 'pro_active') return 'green';
    if (s.status === 'pro_past_due') return 'amber';
    if (s.status === 'pro_refunded' || s.status === 'pro_expired') return 'red';
    return 'grey';
  }

  function renderAccount() {
    var view = $('view-account');
    var s = state.ent || ENT.get();
    var pro = isPro();
    var user = state.account;
    var acct = state.acct;
    var bk = state.backup;

    // ── 계정 카드
    var acctBody = '';
    if (user) {
      acctBody = '<div class="acct-user" data-testid="acct-signed-in">' +
        '<div class="au-avatar" aria-hidden="true">' + esc((user.displayName || user.email || '?').slice(0, 1).toUpperCase()) + '</div>' +
        '<div style="min-width:0"><b data-testid="acct-email">' + esc(user.email) + '</b><span>' + esc(user.displayName || '') + ' · 이 기기에만 저장된 로컬 계정</span></div>' +
      '</div>' +
      '<div class="note-box">로그인한 계정 전용 저장소로 분리되어 있습니다. 다른 계정으로 로그인하면 그 계정의 견적서·브랜드·현장·사진이 따로 보입니다.</div>' +
      '<div class="form-foot"><button type="button" class="btn danger block" data-action="acct-signout" data-testid="acct-signout-btn">로그아웃</button></div>';
    } else if (acct.mode === 'signup') {
      acctBody = '' +
        '<div class="acct-tabs"><button type="button" data-action="acct-mode" data-mode="signin" data-testid="acct-tab-signin">로그인</button>' +
        '<button type="button" class="on" data-action="acct-mode" data-mode="signup" data-testid="acct-tab-signup">회원가입</button></div>' +
        '<div class="form-grid">' +
          '<div class="field full"><label>이름 (선택)</label><input class="input" id="acct-name" data-testid="acct-name" autocomplete="name" placeholder="표시 이름"></div>' +
          '<div class="field full"><label>이메일</label><input class="input" type="email" inputmode="email" id="acct-email" data-testid="acct-signup-email" autocomplete="email" placeholder="name@example.com"></div>' +
          '<div class="field"><label>비밀번호 (8자 이상)</label><input class="input" type="password" id="acct-pw" data-testid="acct-signup-pw" autocomplete="new-password" placeholder="8자 이상"></div>' +
          '<div class="field"><label>비밀번호 확인</label><input class="input" type="password" id="acct-pw2" data-testid="acct-signup-pw2" autocomplete="new-password" placeholder="다시 입력"></div>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="acct-signup" data-testid="acct-signup-btn">회원가입 · 내 저장소 만들기</button></div>';
    } else if (acct.mode === 'reset') {
      acctBody = '' +
        '<div class="acct-tabs"><button type="button" data-action="acct-mode" data-mode="signin" data-testid="acct-tab-signin">로그인</button>' +
        '<button type="button" data-action="acct-mode" data-mode="signup" data-testid="acct-tab-signup">회원가입</button></div>' +
        '<div class="form-grid">' +
          '<div class="field full"><label>이메일</label><input class="input" type="email" inputmode="email" id="acct-rs-email" data-testid="acct-reset-email" value="' + esc(acct.resetEmail || '') + '" autocomplete="email" placeholder="name@example.com"></div>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn soft block" data-action="acct-reset-request" data-testid="acct-reset-request-btn">재설정 코드 받기 (기기 내 발급)</button></div>' +
        (acct.resetCode ? '<div class="note-box warn" data-testid="acct-reset-code-box">기기 내 재설정 코드: <b class="reset-code" data-testid="acct-reset-code">' + esc(acct.resetCode) + '</b> · 10분 유효<br>이메일 발송 서버가 없는 무료 로컬 모드라 코드를 이 화면에 표시합니다 (검수용).</div>' : '') +
        '<div class="form-grid">' +
          '<div class="field"><label>재설정 코드 (6자리)</label><input class="input" inputmode="numeric" id="acct-rs-code" data-testid="acct-reset-code-input" placeholder="6자리 코드"></div>' +
          '<div class="field"><label>새 비밀번호 (8자 이상)</label><input class="input" type="password" id="acct-rs-pw" data-testid="acct-reset-pw" autocomplete="new-password" placeholder="새 비밀번호"></div>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="acct-reset-confirm" data-testid="acct-reset-confirm-btn">비밀번호 변경</button></div>';
    } else {
      acctBody = '' +
        '<div class="acct-tabs"><button type="button" class="on" data-action="acct-mode" data-mode="signin" data-testid="acct-tab-signin">로그인</button>' +
        '<button type="button" data-action="acct-mode" data-mode="signup" data-testid="acct-tab-signup">회원가입</button></div>' +
        '<div class="form-grid">' +
          '<div class="field full"><label>이메일</label><input class="input" type="email" inputmode="email" id="acct-si-email" data-testid="acct-signin-email" autocomplete="username" placeholder="name@example.com"></div>' +
          '<div class="field full"><label>비밀번호</label><input class="input" type="password" id="acct-si-pw" data-testid="acct-signin-pw" autocomplete="current-password" placeholder="비밀번호"></div>' +
        '</div>' +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="acct-signin" data-testid="acct-signin-btn">로그인</button></div>' +
        '<div class="form-foot"><button type="button" class="btn ghost block" data-action="acct-mode" data-mode="reset" data-testid="acct-forgot-btn">비밀번호를 잊었어요 (재설정)</button></div>';
    }

    view.innerHTML = '' +
      '<div class="view-head"><div><div class="kicker">계정 · 데이터 · 이용권</div><h1>설정</h1><div class="sub">계정·백업은 기기 안에서 무료로 즉시 작동합니다 (서버 전송 0건)</div></div></div>' +

      // 계정
      '<section class="card card-pad" data-testid="acct-card">' +
        '<div class="card-title">계정 (기기 내 로컬 계정) <span class="pill ' + (user ? 'green' : 'grey') + '" data-testid="acct-state">' + (user ? '로그인됨' : '로그아웃') + '</span></div>' +
        '<p class="card-desc">이메일·비밀번호 계정을 이 기기에 PBKDF2 해시로 저장합니다. 같은 기기에서 계정별 데이터가 분리 저장되고, 다른 기기 이전은 아래 백업 파일로 합니다.</p>' +
        (acct.error ? '<div class="check-line bad" data-testid="acct-error" style="margin-top:8px">' + esc(acct.error) + '</div>' : '') +
        (acct.info ? '<div class="check-line" data-testid="acct-info" style="margin-top:8px">' + esc(acct.info) + '</div>' : '') +
        acctBody +
      '</section>' +

      // 이용권
      '<section class="card card-pad" data-testid="ent-card">' +
        '<div class="card-title">이용권 상태 <span class="pill ' + entStatusCls() + '" data-testid="ent-status">' + esc(ENT.statusLabel()) + (s.demo ? ' · 검수용' : '') + '</span></div>' +
        '<div class="ent-rows">' +
          (ENT.IS_REVIEW ? '<div class="ent-row"><span>상태 코드</span><b class="num" data-testid="ent-status-code">' + esc(s.status) + '</b></div>' : '') +
          '<div class="ent-row"><span>플랜</span><b data-testid="ent-plan">' + esc(ENT.planLabel()) + '</b></div>' +
          '<div class="ent-row"><span>이용 기간</span><b class="num">' + (s.periodStart ? fmtD(s.periodStart) : '-') + ' ~ ' + (s.periodEnd ? fmtD(s.periodEnd) : '-') + '</b></div>' +
        '</div>' +
        (ENT.canStartTrial() ? '<div class="form-foot">' + trialBtnHtml('trial-start-account') + '</div>' : '') +
        '<div class="field" style="margin-top:10px"><label for="license-code">이용권 코드</label><input class="input" id="license-code" data-testid="license-code" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="GJN1. 으로 시작하는 코드 붙여넣기"></div>' +
        (state.licenseError ? '<div class="check-line bad" data-testid="license-error" role="alert" style="margin-top:8px">' + esc(state.licenseError) + '</div>' : '') +
        '<div class="form-foot"><button type="button" class="btn soft block" data-action="redeem-license" data-testid="license-submit">코드 적용</button></div>' +
        (ENT.PURCHASE_URL ? '<div class="form-foot"><a class="btn block" href="' + esc(ENT.PURCHASE_URL) + '" target="_blank" rel="noopener" data-testid="purchase-link">' + esc(ENT.PRICE_LABEL) + ' · 이용권 구매</a></div>' : '') +
        '<div class="note-box">진행 중인 견적 수는 <b>' + state.ids.length + '건</b> — 무료 전환 시 앞의 3건만 편집되고 4건 이상은 <b>삭제하지 않고 읽기 전용으로 보존</b>됩니다. 기간 만료는 앱을 열 때와 30초마다 자동 확인합니다.</div>' +
      '</section>' +

      // 검수용 시뮬레이터
      (!ENT.IS_REVIEW ? '' : '<section class="card card-pad sim-card" data-testid="sim-box">' +
        '<div class="card-title">이용권 전환 시뮬레이터 <span class="pill amber" data-testid="sim-badge">검수용 · 시뮬레이션 (실결제 아님)</span></div>' +
        '<p class="card-desc">결제 승인·실패·환불·만료 웹훅을 표준 페이로드로 만들어 상태 머신에 적용합니다. 실제 결제·과금은 없습니다.</p>' +
        '<div class="sim-grid">' +
          '<button type="button" class="btn ' + (pro ? 'soft' : 'primary') + '" data-action="demo-pro-toggle" data-testid="demo-pro-toggle">' + (s.demo ? '검수용 데모 PRO 끄기' : '검수용 데모 PRO 켜기') + '</button>' +
          '<button type="button" class="btn primary" data-action="sim-event" data-kind="approved" data-testid="sim-approved">결제 승인 이벤트 시뮬</button>' +
          '<button type="button" class="btn" data-action="sim-event" data-kind="renew_fail" data-testid="sim-renew-fail">갱신 실패(미납) 시뮬</button>' +
          '<button type="button" class="btn" data-action="sim-event" data-kind="refund" data-testid="sim-refund">환불 이벤트 시뮬</button>' +
          '<button type="button" class="btn" data-action="sim-event" data-kind="expire" data-testid="sim-expire">기간 만료 시뮬</button>' +
          '<button type="button" class="btn danger" data-action="sim-event" data-kind="reset" data-testid="sim-reset">무료로 초기화</button>' +
        '</div>' +
        '<div class="tiny muted" style="margin-top:6px" data-testid="sim-last-event">' + (s.lastEventId ? ('마지막 이벤트: ' + esc(s.lastEventType || '-') + ' · ' + esc(s.lastEventId)) : '아직 처리된 시뮬레이션 이벤트가 없습니다.') + '</div>' +
      '</section>') +

      // 백업 · 복구
      '<section class="card card-pad" data-testid="backup-card">' +
        '<div class="card-title">백업 · 복구 · 기기 변경 <span class="pill blue">.gongjeong.json</span></div>' +
        '<p class="card-desc">견적서·업체 정보·고객/현장·공정사진 전체를 파일 하나로 내려받고, 다른 기기에서 불러와 복구합니다.</p>' +
        (bk.error ? '<div class="check-line bad" data-testid="backup-msg" style="margin-top:8px">' + esc(bk.error) + '</div>' : '') +
        (bk.info ? '<div class="check-line" data-testid="backup-info" style="margin-top:8px">' + esc(bk.info) + '</div>' : '') +
        '<div class="sub-title">① 내보내기</div>' +
        '<label class="check-toggle" style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px;font-weight:700"><input type="checkbox" data-role="backup-encrypt" data-testid="backup-encrypt" ' + (bk.encrypt ? 'checked' : '') + ' style="width:20px;height:20px;accent-color:var(--cobalt)"> 비밀번호로 암호화 (AES-GCM)</label>' +
        (bk.encrypt ? '<div class="field"><label>암호화 비밀번호 (4자 이상)</label><input class="input" type="password" id="backup-password" data-role="backup-password" data-testid="backup-password" placeholder="백업 파일 암호" autocomplete="new-password"></div>' : '') +
        '<div class="form-foot"><button type="button" class="btn primary block" data-action="backup-export" data-testid="backup-export-btn">전체 데이터 백업 파일 내려받기</button></div>' +
        '<div class="sub-title">② 다른 기기에서 복구 (불러오기)</div>' +
        '<div class="toolbar-row">' +
          '<select class="input" data-role="backup-mode" data-testid="backup-mode" aria-label="복구 방식">' +
            '<option value="merge"' + (bk.mode === 'merge' ? ' selected' : '') + '>병합 (기존 유지 + 추가)</option>' +
            '<option value="overwrite"' + (bk.mode === 'overwrite' ? ' selected' : '') + '>덮어쓰기 (기존 교체)</option>' +
          '</select>' +
        '</div>' +
        '<div class="field" style="margin-top:8px"><label>암호화된 백업이면 비밀번호 입력</label><input class="input" type="password" id="backup-import-password" data-role="backup-import-password" data-testid="backup-import-password" placeholder="암호화 백업 비밀번호 (평문이면 비움)" autocomplete="off"></div>' +
        '<label class="upload-box" data-testid="backup-import-label"><input type="file" accept=".json,application/json" data-role="backup-import-input" data-testid="backup-import-input"><span>📂 백업 파일 선택 (.gongjeong.json)</span></label>' +
        '<div class="note-box">복구는 파일 유효성 검증과 버전 마이그레이션(schema 1→2)을 거친 뒤 확인 창에서 실행합니다. 사진도 함께 복구됩니다.</div>' +
      '</section>' +

      // 정보
      '<section class="card card-pad">' +
        '<div class="card-title">앱 정보</div>' +
        '<div class="ent-rows">' +
          '<div class="ent-row"><span>버전</span><b>공정노트 PWA v2</b></div>' +
          '<div class="ent-row"><span>데이터 저장</span><b>이 기기 전용 (localStorage · IndexedDB)</b></div>' +
          '<div class="ent-row"><span>서버 전송</span><b>0건 · 외부 비용 0원</b></div>' +
        '</div>' +
        '<div class="btn-row" style="margin-top:9px"><button type="button" class="btn soft" data-action="install-btn">홈 화면에 설치</button><button type="button" class="btn soft" data-action="go-pro">PRO 기능 보기</button></div>' +
      '</section>';
  }

  /* 계정 동작 */
  function doAcctSignUp() {
    var name = ($('acct-name') || {}).value || '';
    var email = ($('acct-email') || {}).value || '';
    var pw = ($('acct-pw') || {}).value || '';
    var pw2 = ($('acct-pw2') || {}).value || '';
    state.acct.error = '';
    if (pw !== pw2) { state.acct.error = '비밀번호 확인이 일치하지 않습니다.'; render(); return; }
    ACCT.signUp(email, pw, name).then(function (res) {
      if (!res.ok) { state.acct.error = res.error || '회원가입에 실패했습니다.'; render(); return; }
      state.acct = { mode: 'signin', error: '', info: '회원가입 완료 — ' + res.user.email + ' 계정으로 로그인되었습니다.', resetCode: null, resetEmail: null };
      applySessionUser(res.user);
      toast('회원가입 완료 · 내 계정 저장소로 전환했습니다');
      render();
    });
  }

  function doAcctSignIn() {
    var email = ($('acct-si-email') || {}).value || '';
    var pw = ($('acct-si-pw') || {}).value || '';
    state.acct.error = '';
    ACCT.signIn(email, pw).then(function (res) {
      if (!res.ok) { state.acct.error = res.error || '로그인에 실패했습니다.'; render(); return; }
      state.acct = { mode: 'signin', error: '', info: '로그인했습니다 — ' + res.user.email, resetCode: null, resetEmail: null };
      applySessionUser(res.user);
      toast('로그인했습니다 · 계정 저장소로 전환');
      render();
    });
  }

  function doAcctSignOut() {
    ACCT.signOut().then(function () {
      state.acct = { mode: 'signin', error: '', info: '로그아웃했습니다 — 게스트 저장소로 전환했습니다.', resetCode: null, resetEmail: null };
      applySessionUser(null);
      toast('로그아웃했습니다 (게스트 데이터로 전환)');
      render();
    });
  }

  function doAcctResetRequest() {
    var email = ($('acct-rs-email') || {}).value || '';
    state.acct.error = '';
    ACCT.requestPasswordReset(email).then(function (res) {
      if (!res.ok) { state.acct.error = res.error || '재설정 요청에 실패했습니다.'; render(); return; }
      state.acct.resetEmail = String(email).trim().toLowerCase();
      state.acct.resetCode = res.token;
      state.acct.info = '기기 내 재설정 코드를 발급했습니다 (10분 유효 · 이메일 발송 서버 미연결).';
      render();
    });
  }

  function doAcctResetConfirm() {
    var email = ($('acct-rs-email') || {}).value || state.acct.resetEmail || '';
    var code = ($('acct-rs-code') || {}).value || '';
    var pw = ($('acct-rs-pw') || {}).value || '';
    state.acct.error = '';
    ACCT.resetPassword(email, code, pw).then(function (res) {
      if (!res.ok) { state.acct.error = res.error || '비밀번호 변경에 실패했습니다.'; render(); return; }
      state.acct = { mode: 'signin', error: '', info: '비밀번호를 변경했습니다. 새 비밀번호로 로그인하세요.', resetCode: null, resetEmail: null };
      render();
    });
  }

  /* 이용권 동작 */
  function simEvent(kind) {
    var res = ENT.simulate(kind);
    state.ent = ENT.get();
    var msg = {
      approved: '결제 승인 이벤트 시뮬 → PRO 활성 (검수용 · 실결제 아님)',
      renew_fail: '갱신 실패 이벤트 시뮬 → PRO 결제 미납·유예기간 (검수용)',
      refund: '환불 이벤트 시뮬 → PRO 권한 회수 (검수용)',
      expire: '기간 만료 이벤트 시뮬 → PRO 권한 회수 (검수용)',
      reset: '무료로 초기화 (검수용)'
    }[kind] || '적용됨';
    toast(msg);
    render();
    return res;
  }

  function tickEntitlement(showToast) {
    var before = state.ent ? state.ent.status : null;
    var changed = ENT.tick();
    state.ent = ENT.get();
    if (changed) {
      if (showToast) toast('이용권 기간이 만료되어 무료로 전환되었습니다 — 4건 이상 견적은 읽기 전용으로 보존됩니다');
      render();
    }
    return before !== state.ent.status;
  }

  /* 백업 동작 */
  function readFileText(file) {
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      r.readAsText(file);
    });
  }

  function doBackupExport(forcePlain) {
    var enc = forcePlain ? false : !!state.backup.encrypt;
    var pw = ($('backup-password') || {}).value || '';
    (enc ? BACKUP.exportEncrypted(pw) : BACKUP.exportPlain()).then(function (res) {
      BACKUP.downloadText(res.filename, res.json, 'application/json');
      state.backup.error = '';
      state.backup.lastFile = res.filename;
      state.backup.info = '백업 파일을 내려받았습니다: ' + res.filename + ' (견적 ' + res.snapshot.counts.quotes + '건 · 고객/현장 ' + res.snapshot.counts.customers + '곳 · 사진 ' + res.snapshot.counts.photos + '장' + (enc ? ' · AES-GCM 암호화' : ' · 평문') + ')';
      toast('백업 파일을 내려받았습니다: ' + res.filename);
      render();
    }).catch(function (err) {
      state.backup.error = (err && err.message) ? err.message : '백업에 실패했습니다.';
      render();
    });
  }

  function handleBackupFile(file) {
    if (!file) return;
    readFileText(file).then(function (text) {
      var pw = ($('backup-import-password') || {}).value || '';
      return BACKUP.parseImportText(text, pw).then(function (res) {
        if (!res.ok) {
          state.backup.error = res.error || '가져오기에 실패했습니다.';
          state.backup.info = '';
          render();
          return;
        }
        state.backup.error = '';
        state.backup.pending = { snapshot: res.snapshot, counts: res.counts, filename: file.name, mode: state.backup.mode || 'merge' };
        state.modal = { type: 'confirm-import' };
        render();
      });
    }).catch(function (err) {
      state.backup.error = '파일을 읽을 수 없습니다: ' + ((err && err.message) || '');
      render();
    });
  }

  /* ───────────────────────── 시트 · 모달 ───────────────────────── */
  function installSheetHtml() {
    return '' +
      '<div class="sheet-root" data-testid="install-sheet">' +
        '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
        '<div class="sheet-panel" role="dialog" aria-modal="true" aria-label="홈 화면에 설치">' +
          '<div class="sheet-head"><h2>홈 화면에 설치하기</h2>' +
            '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="닫기">✕</button></div>' +
          '<div class="sheet-body">' +
            '<p class="card-desc">안드로이드 크롬에서 이 앱을 홈 화면에 설치하면 앱처럼 전체 화면으로 열리고, 오프라인에서도 작동합니다.</p>' +
            '<ol class="guide-list">' +
              '<li><span class="gno">1</span><div>크롬에서 이 페이지를 연 뒤 주소창 오른쪽 <b>⋮</b> 메뉴를 누릅니다.</div></li>' +
              '<li><span class="gno">2</span><div><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 선택합니다.</div></li>' +
              '<li><span class="gno">3</span><div><b>설치</b>를 누르면 홈 화면·앱 목록에 공정노트 아이콘이 생깁니다.</div></li>' +
            '</ol>' +
            '<div class="note-box">HTTPS 주소로 열면 상단 <b>앱 설치</b> 버튼이 크롬 설치 창을 바로 띄웁니다. 지금 Pickle 미리보기 안에서는 설치가 지원되지 않을 수 있습니다.</div>' +
            '<div class="note-box">설치 후에는 비행기 모드에서도 열립니다(오프라인 캐시). 서버 전송은 0건이며 데이터는 이 기기에만 저장됩니다.</div>' +
          '</div>' +
          '<div class="sheet-foot"><button type="button" class="btn primary block" data-action="close-sheet">확인</button></div>' +
        '</div>' +
      '</div>';
  }

  function renderSheet() {
    var root = $('sheet-root');
    if (!root) return;
    if (state.sheet === 'picker') {
      root.innerHTML = pickerSheetHtml();
      renderPickerList();
    } else if (state.sheet === 'install') {
      root.innerHTML = installSheetHtml();
    } else {
      root.innerHTML = '';
    }
  }

  function renderModal() {
    var root = $('modal-root');
    if (!root) return;
    var m = state.modal;
    if (!m) { root.innerHTML = ''; return; }

    if (m.type === 'pro-limit') {
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="pro-modal" role="dialog" aria-modal="true" aria-label="무료 저장 3건 한도">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico warn">' + ICON.lock + '</div>' +
            '<h2>무료 저장 3건이 가득 찼습니다</h2>' +
            '<p>무료 버전은 견적서를 <b>3건까지</b> 저장할 수 있습니다. <b>4건 이상 저장은 PRO 기능</b>입니다.</p>' +
            '<p class="tiny muted" style="margin-top:6px">기존 견적서를 수정하거나 삭제하면 무료 저장 슬롯이 비워집니다.</p>' +
            '<div class="modal-actions">' +
              trialBtnHtml('trial-start-limit') +
              '<button type="button" class="btn soft" data-action="go-pro-unlimited" data-testid="pro-modal-preview-btn">PRO 무제한 저장 미리보기</button>' +
              '<button type="button" class="btn" data-action="close-modal" data-testid="pro-modal-close">닫기</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'lock') {
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="lock-modal" role="dialog" aria-modal="true" aria-label="PRO 기능 잠금">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico">' + ICON.lock + '</div>' +
            '<h2>PRO 기능입니다</h2>' +
            '<p><b>' + esc(m.feature || 'PRO 기능') + '</b>은(는) 현재 <b>무료 이용 상태</b>라 잠겨 있습니다. 실제 적용·저장·내보내기는 PRO 활성 시 열립니다.</p>' +
            (ENT.canStartTrial() ? '<p class="tiny muted" style="margin-top:6px">카드 등록 없이 ' + ENT.TRIAL_DAYS + '일 동안 PRO 전체를 써볼 수 있습니다.</p>' : '') +
            '<div class="modal-actions">' +
              trialBtnHtml('trial-start-lock') +
              '<button type="button" class="btn soft" data-action="go-account" data-testid="lock-modal-go-account">이용권 코드 입력</button>' +
              '<button type="button" class="btn" data-action="close-modal" data-testid="lock-modal-close">닫기</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'readonly') {
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="readonly-modal" role="dialog" aria-modal="true" aria-label="읽기 전용 보존본">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico warn">' + ICON.lock + '</div>' +
            '<h2>읽기 전용 보존본입니다</h2>' +
            '<p>무료 한도(3건)를 넘어 보존 중인 견적서입니다. 데이터는 삭제되지 않았고, <b>편집·복제는 PRO에서 다시 열립니다.</b> 고객용 PDF 보기·삭제는 가능합니다.</p>' +
            '<div class="modal-actions">' +
              '<button type="button" class="btn primary" data-action="close-modal" data-testid="readonly-modal-close">확인</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'confirm-delete') {
      var q = state.quotes[m.id];
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="delete-modal" role="dialog" aria-modal="true" aria-label="견적서 삭제 확인">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico warn">' + ICON.lock + '</div>' +
            '<h2>견적서를 삭제할까요?</h2>' +
            '<p><b>' + esc(q ? (q.meta.siteName || '(현장명 없음)') : '견적서') + '</b>을(를) 이 기기에서 삭제합니다. 삭제하면 되돌릴 수 없습니다.</p>' +
            '<div class="modal-actions">' +
              '<button type="button" class="btn danger" data-action="confirm-delete" data-testid="delete-confirm-btn">삭제</button>' +
              '<button type="button" class="btn" data-action="close-modal" data-testid="delete-cancel-btn">취소</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'confirm-site-delete') {
      var site = STORE.loadCustomers().filter(function (c) { return c.id === m.id; })[0];
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="site-delete-modal" role="dialog" aria-modal="true" aria-label="현장 삭제 확인">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico warn">' + ICON.lock + '</div>' +
            '<h2>현장을 삭제할까요?</h2>' +
            '<p><b>' + esc(site ? site.siteName : '현장') + '</b>과(와) 이 현장에 첨부된 공정사진을 이 기기에서 삭제합니다.</p>' +
            '<div class="modal-actions">' +
              '<button type="button" class="btn danger" data-action="confirm-site-delete" data-testid="site-delete-confirm-btn">삭제</button>' +
              '<button type="button" class="btn" data-action="close-modal" data-testid="site-delete-cancel-btn">취소</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'confirm-import') {
      var p = state.backup.pending || {};
      var c = p.counts || {};
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="import-modal" role="dialog" aria-modal="true" aria-label="백업 복구 확인">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel">' +
            '<div class="modal-ico">' + ICON.search + '</div>' +
            '<h2>백업 파일을 복구할까요?</h2>' +
            '<p><b>' + esc(p.filename || '백업 파일') + '</b> — 견적서 ' + (c.quotes || 0) + '건 · 고객/현장 ' + (c.customers || 0) + '곳 · 사진 ' + (c.photos || 0) + '장 · 발급 기록 ' + (c.docs || 0) + '건</p>' +
            '<p>방식: <b>' + ((p.mode === 'overwrite') ? '덮어쓰기 (이 기기의 현재 데이터 교체)' : '병합 (기존 유지 + 없는 항목 추가/최신 갱신)') + '</b> · 현재 이 기기 견적 ' + state.ids.length + '건</p>' +
            '<div class="modal-actions">' +
              '<button type="button" class="btn primary" data-action="import-confirm" data-testid="import-confirm-btn">' + ((p.mode === 'overwrite') ? '덮어쓰기로 복구' : '병합으로 복구') + '</button>' +
              '<button type="button" class="btn" data-action="close-modal" data-testid="import-cancel-btn">취소</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      return;
    }
    if (m.type === 'photo') {
      var ph = (state.field.photos || []).filter(function (p) { return p.id === m.id; })[0];
      if (!ph) { state.modal = null; root.innerHTML = ''; return; }
      root.innerHTML = '' +
        '<div class="modal-root" data-testid="photo-modal" role="dialog" aria-modal="true" aria-label="공정사진 보기">' +
          '<div class="modal-backdrop" data-action="close-modal"></div>' +
          '<div class="modal-panel photo-panel">' +
            '<img class="photo-full" src="' + esc(ph.dataUrl) + '" alt="' + esc(ph.name || '공정사진') + '">' +
            '<div class="tiny muted" style="margin-top:6px">' + esc(ph.name || '') + ' · ' + esc(fmtDT(ph.createdAt)) + (ph.w ? ' · ' + ph.w + '×' + ph.h : '') + '</div>' +
            '<div class="modal-actions"><button type="button" class="btn primary" data-action="close-modal" data-testid="photo-modal-close">닫기</button></div>' +
          '</div>' +
        '</div>';
      return;
    }
    root.innerHTML = '';
  }

  /* ───────────────────────── PRO 미리보기 동작 (무료) ───────────────────────── */
  function filterProSlots(q) {
    var term = (q || '').trim().toLowerCase();
    var list = $('pro-slot-list');
    if (!list) return;
    Array.prototype.forEach.call(list.querySelectorAll('.pro-slot'), function (row) {
      if (!term) { row.hidden = false; return; }
      if (row.hasAttribute('data-pro-extra')) { row.hidden = true; return; }
      var name = row.getAttribute('data-name') || '';
      row.hidden = name.indexOf(term) === -1;
    });
  }

  function stepPresetArea(step) {
    var def = PRESET_BY_KEY[state.pro.preset] || PRESETS[0];
    var cur = CALC.toNum(state.pro.area, def.defArea);
    var next = Math.max(0.5, Math.round((cur + step * 0.5) * 10) / 10);
    state.pro.area = next;
    render();
  }

  function updatePresetPreview() {
    var box = $('preset-preview-box');
    if (box) box.innerHTML = presetPreviewHtml();
    var py = document.querySelector('[data-testid="preset-pyeong"]');
    if (py) {
      var def = PRESET_BY_KEY[state.pro.preset] || PRESETS[0];
      py.textContent = '약 ' + (CALC.toNum(state.pro.area, def.defArea) / SQM_PER_PYEONG).toFixed(1) + '평';
    }
  }

  function updateBrandPreview() {
    var box = $('brand-preview-box');
    if (box) box.innerHTML = brandPreviewHtml();
  }

  function saveBrandNow(silent) {
    if (!isPro()) return;
    state.pro.brand = STORE.saveBrand(state.pro.brand);
    if (!silent) toast('브랜드를 저장했습니다 — 고객용 견적서·계약서·보증서에 적용됩니다');
    var savedEl = document.querySelector('[data-testid="brand-saved"]');
    if (savedEl) savedEl.textContent = '저장됨 · ' + fmtDT(state.pro.brand.savedAt);
  }

  /* ───────────────────────── 앱 설치 ───────────────────────── */
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }

  function updateInstallButton() {
    var btn = $('install-btn');
    if (!btn) return;
    if (isStandalone()) {
      btn.classList.add('installed');
      btn.innerHTML = '<span>설치됨</span>';
    }
  }

  function onInstallClick() {
    if (isStandalone()) { toast('이미 홈 화면에 설치되어 있습니다.'); return; }
    if (state.installPrompt) {
      var p = state.installPrompt;
      state.installPrompt = null;
      try {
        p.prompt();
        if (p.userChoice && p.userChoice.then) {
          p.userChoice.then(function (choice) {
            toast(choice && choice.outcome === 'accepted' ? '홈 화면에 설치했습니다.' : '설치를 취소했습니다. 주소창 ⋮ 메뉴에서 언제든 설치할 수 있습니다.');
          }, function () { /* noop */ });
        }
      } catch (e) {
        state.sheet = 'install';
        renderSheet();
      }
      return;
    }
    state.sheet = 'install';
    renderSheet();
  }

  /* ───────────────────────── 이벤트 ───────────────────────── */
  document.addEventListener('click', function (e) {
    var navEl = e.target.closest('[data-nav]');
    if (navEl) {
      var target = navEl.dataset.nav;
      if (target === 'list') { state.previewId = null; navigate('#/list'); return; }
      if (target === 'edit') {
        if (!state.draft) {
          if (state.activeId && state.quotes[state.activeId]) loadQuoteIntoDraft(state.activeId);
          else if (!isPro() && state.ids.length >= FREE_LIMIT) { state.modal = { type: 'pro-limit' }; renderModal(); return; }
          else { startNewQuote(); return; }
        }
        navigate('#/edit');
        return;
      }
      if (target === 'preview') { state.previewId = null; navigate('#/preview'); return; }
      if (target === 'pro') { navigate('#/pro'); return; }
      if (target === 'account') { navigate('#/account'); return; }
      return;
    }

    var t = e.target.closest('[data-action]');
    if (!t) return;
    var action = t.dataset.action;

    switch (action) {
      case 'new-quote': startNewQuote(); break;
      case 'quick-start': startFromPreset(t.dataset.key, undefined, true, true); break;
      case 'resume-draft': navigate('#/edit'); break;
      case 'discard-draft':
        state.draft = null; state.draftMeta = null; STORE.clearDraft();
        toast('작성 중인 초안을 버렸습니다'); render(); break;
      case 'edit-quote':
        if (!state.quotes[t.dataset.id]) break;
        if (isQuoteLocked(t.dataset.id)) { state.modal = { type: 'readonly' }; renderModal(); break; }
        state.previewId = null;
        if (loadQuoteIntoDraft(t.dataset.id)) navigate('#/edit');
        break;
      case 'preview-quote':
        if (!state.quotes[t.dataset.id]) break;
        if (!isQuoteLocked(t.dataset.id)) loadQuoteIntoDraft(t.dataset.id);
        state.previewId = t.dataset.id;
        navigate('#/preview');
        break;
      case 'duplicate-quote': duplicateQuote(t.dataset.id); break;
      case 'delete-quote': state.modal = { type: 'confirm-delete', id: t.dataset.id }; renderModal(); break;
      case 'confirm-delete': doDeleteQuote(state.modal ? state.modal.id : null); break;
      case 'save-draft': saveDraft(); break;
      case 'save-and-share': saveAndShare(); break;
      case 'save-from-preview': saveDraft(); break;
      case 'open-picker': openPicker(); break;
      case 'close-sheet': state.sheet = null; renderSheet(); break;
      case 'picker-cat': state.picker.category = t.dataset.cat; renderPickerList(); break;
      case 'add-master-item': addMasterFromPicker(t); break;
      case 'add-custom-item': addCustomFromPicker(); break;
      case 'qty-step': qtyStep(t); break;
      case 'move-item': moveItem(t); break;
      case 'delete-item': deleteItem(t); break;
      case 'set-vat': setVat(t.dataset.mode); break;
      case 'print': window.print(); break;
      case 'share': shareQuote(); break;
      case 'copy-text': copyShareText(); break;
      case 'open-pro': navigate('#/pro/' + t.dataset.key); break;
      case 'back-to-pro': navigate('#/pro'); break;
      case 'go-pro': navigate('#/pro'); break;
      case 'go-account': state.modal = null; renderModal(); navigate('#/account'); break;
      case 'pro-lock': state.modal = { type: 'lock', feature: t.dataset.feature }; renderModal(); break;
      case 'close-modal': state.modal = null; renderModal(); break;
      case 'go-pro-unlimited':
        state.modal = null; renderModal();
        navigate('#/pro/unlimited'); break;
      case 'preset-select':
        state.pro.preset = t.dataset.key;
        state.pro.area = (PRESET_BY_KEY[t.dataset.key] || PRESETS[0]).defArea;
        state.pro.fixtures = true;
        render();
        break;
      case 'preset-area-step': stepPresetArea(Number(t.dataset.step)); break;
      case 'preset-apply': startFromPreset(state.pro.preset, state.pro.area, state.pro.fixtures, false); break;
      case 'brand-color':
        state.pro.brand.color = t.dataset.color;
        if (isPro()) { saveBrandNow(true); }
        render();
        break;
      case 'brand-save': saveBrandNow(false); render(); break;
      case 'brand-logo-remove':
        state.pro.brand.logo = null;
        if (isPro()) saveBrandNow(true);
        render();
        break;
      case 'contract-print': doPrintDoc('contract'); break;
      case 'warranty-print': doPrintDoc('warranty'); break;
      case 'contract-share': { var cq = workingQuote(); if (cq) sharePlainText('공사계약서 · ' + (cq.meta.siteName || '공정노트'), buildContractText(cq)); break; }
      case 'warranty-share': { var wq = workingQuote(); if (wq) sharePlainText('하자보증서 · ' + (wq.meta.siteName || '공정노트'), buildWarrantyText(wq)); break; }
      case 'contract-save': saveContractRecord(); break;
      case 'profit-csv': {
        var pq = workingQuote(); if (!pq) break;
        var fname = '원가분석_' + String((pq.meta.siteName || '견적').replace(/[\\/:*?"<>|]/g, '_')) + '_' + STORE.todayISO().replace(/-/g, '') + '.csv';
        BACKUP.downloadText(fname, costCsvOf(pq), 'text/csv');
        toast('원가분석 CSV를 내려받았습니다: ' + fname);
        break;
      }
      case 'profit-reset': {
        var rq = workingQuote(); if (!rq) break;
        rq.cost = { defaultRate: EXAMPLE_COST_RATE, overhead: 0, items: {} };
        softSaveWorking();
        toast('원가 입력을 초기화했습니다 (기본 원가율 65%)');
        render();
        break;
      }
      case 'field-add': addSiteFromForm(); break;
      case 'field-select': state.field.selectedSiteId = t.dataset.id; state.field.stage = 'before'; render(); break;
      case 'field-stage': state.field.stage = t.dataset.stage; render(); break;
      case 'field-delete': state.modal = { type: 'confirm-site-delete', id: t.dataset.id }; renderModal(); break;
      case 'confirm-site-delete': {
        var sid = state.modal ? state.modal.id : null;
        if (!sid) break;
        STORE.saveCustomers(STORE.loadCustomers().filter(function (c) { return c.id !== sid; }));
        var delP = STORE.IDB.available() ? STORE.IDB.deletePhotosBySite(sid).catch(function () {}) : Promise.resolve();
        delP.then(function () { return loadFieldPhotos(); }).then(function () {
          if (state.field.selectedSiteId === sid) state.field.selectedSiteId = null;
          state.modal = null;
          toast('현장과 공정사진을 삭제했습니다');
          render();
        });
        break;
      }
      case 'field-photo-view': state.modal = { type: 'photo', id: t.dataset.id }; renderModal(); break;
      case 'field-photo-delete': {
        var pid = t.dataset.id;
        var dp = STORE.IDB.available() ? STORE.IDB.deletePhoto(pid).catch(function () {}) : Promise.resolve();
        dp.then(function () { return loadFieldPhotos(); }).then(function () { toast('사진을 삭제했습니다'); render(); });
        break;
      }
      // 계정
      case 'acct-mode': state.acct.mode = t.dataset.mode; state.acct.error = ''; state.acct.info = ''; render(); break;
      case 'acct-signup': doAcctSignUp(); break;
      case 'acct-signin': doAcctSignIn(); break;
      case 'acct-signout': doAcctSignOut(); break;
      case 'acct-reset-request': doAcctResetRequest(); break;
      case 'acct-reset-confirm': doAcctResetConfirm(); break;
      // 이용권
      case 'start-trial': {
        var tr = ENT.startTrial();
        state.ent = ENT.get();
        state.modal = null; renderModal();
        toast(tr.ok ? ENT.TRIAL_DAYS + '일 무료 체험을 시작했습니다 · ' + fmtD(state.ent.periodEnd) + '까지' : tr.error);
        render();
        break;
      }
      case 'redeem-license':
        ENT.redeemLicense(($('license-code') || {}).value).then(function (r) {
          state.ent = ENT.get();
          state.licenseError = r.ok ? '' : r.error;
          if (r.ok) toast('PRO 이용권이 적용되었습니다 · ' + fmtD(state.ent.periodEnd) + '까지');
          render();
        });
        break;
      case 'demo-pro-toggle':
        if (!ENT.IS_REVIEW) break;
        if (ENT.get().demo) { ENT.disableDemo(); toast('검수용 데모 PRO를 껐습니다 — 무료로 전환 (검수용)'); }
        else { ENT.enableDemo(); toast('검수용 데모 PRO를 켰습니다 (실결제 아님 · 30일)'); }
        state.ent = ENT.get();
        render();
        break;
      case 'sim-event': if (ENT.IS_REVIEW) simEvent(t.dataset.kind); break;
      // 백업
      case 'backup-export': doBackupExport(false); break;
      case 'backup-export-quick': doBackupExport(true); break;
      case 'import-confirm': {
        var pend = state.backup.pending;
        if (!pend) break;
        BACKUP.applySnapshot(pend.snapshot, pend.mode).then(function (stats) {
          reloadAllData();
          state.modal = null;
          state.backup.pending = null;
          state.backup.error = '';
          state.backup.info = '복구 완료 (' + (pend.mode === 'overwrite' ? '덮어쓰기' : '병합') + ') — 견적 ' + stats.added + '건 추가 · ' + stats.updated + '건 갱신 · 고객/현장 ' + stats.customers + '곳 · 사진 ' + stats.photos + '장';
          toast('백업에서 복구했습니다');
          render();
        }).catch(function (err) {
          state.modal = null;
          state.backup.error = '복구에 실패했습니다: ' + ((err && err.message) || '');
          render();
        });
        break;
      }
      case 'install-btn': onInstallClick(); break;
      default: break;
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;

    if (t.closest('#view-edit')) {
      var card = t.closest('.item-card');
      if (card && state.draft) {
        var it = findItem(card.dataset.itemId);
        if (!it) return;
        var role = t.dataset.role;
        if (role === 'qty') {
          it.qty = t.value === '' ? '' : t.value;
        } else if (role === 'direct') {
          it.directPrice = t.value.trim() === '' ? null : t.value;
          t.classList.toggle('override', t.value.trim() !== '');
        } else if (role === 'note') {
          it.note = t.value;
        } else {
          return;
        }
        persistDraft();
        recalcEditorUI();
        return;
      }
      if (!state.draft) return;
      var r = t.dataset.role;
      if (r === 'margin') {
        var mv = parseFloat(t.value);
        state.draft.meta.marginRate = isFinite(mv) ? Math.max(0, mv) / 100 : 0;
        persistDraft();
        recalcEditorUI();
      } else if (r === 'ratio') {
        var idx = Number(t.dataset.idx);
        var rv = parseFloat(t.value);
        state.draft.meta.payRatios[idx] = isFinite(rv) ? Math.max(0, rv) / 100 : 0;
        persistDraft();
        recalcEditorUI();
      } else if (r === 'meta') {
        var field = t.dataset.field;
        state.draft.meta[field] = t.value;
        if (field === 'siteName') setText('ed-title', t.value.trim() || '새 견적서');
        persistDraft();
        recalcEditorUI();
      }
      return;
    }

    if (t.id === 'picker-search') {
      state.picker.query = t.value;
      renderPickerList();
      return;
    }

    // 견적함 검색 (PRO)
    if (t.dataset && t.dataset.role === 'list-query') {
      state.list.query = t.value;
      applyListFilterDom();
      return;
    }

    // PRO 무제한 저장 검색 (미리보기·작동 공용)
    if (t.dataset && t.dataset.role === 'pro-search') {
      if (isPro()) {
        state.list.query = t.value;
        filterProSlots(t.value);
        // 작동 화면은 재렌더 없이 행 숨김 — pro-slot-list 행에는 data-name 이 필요하므로 아래에서 재필터
        filterWorkSlots(t.value);
      } else {
        filterProSlots(t.value);
      }
      return;
    }

    if (t.closest('#view-pro') || t.closest('#sheet-root')) {
      var pr = t.dataset.role;
      if (pr === 'preset-area') {
        state.pro.area = t.value;
        syncPyeongInput();
        updatePresetPreview();
        return;
      }
      if (pr === 'preset-pyeong-input') {
        var pv = parseFloat(t.value);
        if (isFinite(pv) && pv > 0) {
          state.pro.area = Math.round(pv * SQM_PER_PYEONG * 10) / 10;
          var areaEl = document.querySelector('[data-role="preset-area"]');
          if (areaEl) areaEl.value = String(state.pro.area);
        }
        updatePresetPreview();
        return;
      }
      if (pr === 'brand-input') {
        state.pro.brand[t.dataset.field] = t.value;
        updateBrandPreview();
        return;
      }
      if (pr === 'cost-default-rate') {
        var dr = parseFloat(t.value);
        if (state.draft) {
          var c0 = ensureCost(state.draft);
          c0.defaultRate = isFinite(dr) ? Math.max(0, dr) / 100 : EXAMPLE_COST_RATE;
          softSaveWorking();
          recalcProfitUI();
        }
        return;
      }
      if (pr === 'cost-overhead') {
        if (state.draft) {
          var c1 = ensureCost(state.draft);
          c1.overhead = Math.max(0, CALC.toNum(t.value, 0));
          softSaveWorking();
          recalcProfitUI();
        }
        return;
      }
      if (pr === 'cost-rate' || pr === 'cost-unitcost') {
        if (!state.draft) return;
        var c2 = ensureCost(state.draft);
        var iid = t.dataset.itemId;
        if (!c2.items[iid]) c2.items[iid] = { rate: null, unitCost: null };
        var pct = parseFloat(t.value);
        if (pr === 'cost-rate') c2.items[iid].rate = (t.value.trim() === '' || !isFinite(pct)) ? null : Math.max(0, pct) / 100;
        else c2.items[iid].unitCost = (t.value.trim() === '' || !isFinite(pct)) ? null : Math.max(0, pct);
        softSaveWorking();
        recalcProfitUI();
        return;
      }
      if (pr === 'contract-terms' || pr === 'contract-start' || pr === 'contract-end') {
        if (!state.draft) return;
        var cm = contractMetaOf(state.draft);
        if (pr === 'contract-terms') cm.terms = t.value;
        if (pr === 'contract-start') cm.start = t.value;
        if (pr === 'contract-end') cm.end = t.value;
        softSaveWorking();
        return;
      }
    }
  });

  /** PRO 무제한 저장 작동 화면의 행 필터 (재렌더 없이) */
  function filterWorkSlots(term) {
    var list = $('pro-slot-list');
    if (!list) return;
    var rows = list.querySelectorAll('.work-slot');
    if (!rows.length) return;
    var terms = String(term || '').trim().toLowerCase();
    var shown = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var hay = ((row.querySelector('.ps-name') || {}).textContent || '') + ' ' + ((row.querySelector('.ps-meta') || {}).textContent || '');
      var ok = !terms || hay.toLowerCase().indexOf(terms) !== -1;
      row.hidden = !ok;
      if (ok) shown += 1;
    });
  }

  function syncPyeongInput() {
    var pyInput = document.querySelector('[data-role="preset-pyeong-input"]');
    if (pyInput) pyInput.value = (CALC.toNum(state.pro.area, 0) / SQM_PER_PYEONG).toFixed(1);
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.dataset) return;

    // 파일 입력
    if (t.dataset.role === 'field-photo-input') {
      var files = t.files ? Array.prototype.slice.call(t.files) : [];
      t.value = '';
      handleFieldPhotos(files);
      return;
    }
    if (t.dataset.role === 'brand-logo-input') {
      var lf = t.files && t.files[0];
      if (!lf) return;
      resizeImageFile(lf, 320, 0.9, lf.type === 'image/png').then(function (r) {
        state.pro.brand.logo = r.dataUrl;
        if (isPro()) saveBrandNow(true);
        toast('로고 이미지를 적용했습니다 (최대 320px 리사이즈)');
        render();
      }).catch(function (err) { toast((err && err.message) || '로고를 읽을 수 없습니다'); });
      return;
    }
    if (t.dataset.role === 'backup-import-input') {
      var bf = t.files && t.files[0];
      t.value = '';
      handleBackupFile(bf);
      return;
    }

    // 견적함 정렬·필터 (PRO)
    if (t.dataset.role === 'list-filter') { state.list.filter = t.value; applyListFilterDom(); return; }
    if (t.dataset.role === 'list-sort') { state.list.sort = t.value; applyListFilterDom(); return; }
    if (t.dataset.role === 'pro-filter') { state.list.filter = t.value; render(); return; }
    if (t.dataset.role === 'pro-sort') { state.list.sort = t.value; render(); return; }

    // 현장 상태 변경
    if (t.dataset.role === 'field-status-change') {
      var list = STORE.loadCustomers();
      var site = list.filter(function (c) { return c.id === t.dataset.id; })[0];
      if (site) {
        site.status = t.value;
        site.updatedAt = new Date().toISOString();
        STORE.saveCustomers(list);
        toast('현장 상태를 "' + t.value + '"(으)로 변경했습니다');
        render();
      }
      return;
    }

    if (t.dataset.role === 'brand-input' && isPro()) {
      state.pro.brand[t.dataset.field] = t.value;
      saveBrandNow(true);
      return;
    }

    if (t.dataset.role === 'backup-encrypt') {
      state.backup.encrypt = !!t.checked;
      renderAccount();
      return;
    }
    if (t.dataset.role === 'backup-mode') {
      state.backup.mode = t.value;
      return;
    }

    if (t.dataset.role === 'margin' && state.draft && t.closest('#view-edit')) {
      var v = parseFloat(t.value);
      if (!isFinite(v) || v < 0) v = 0;
      if (v > 30) v = 30;
      state.draft.meta.marginRate = v / 100;
      t.value = String(v);
      persistDraft();
      recalcEditorUI();
      return;
    }
    if (t.dataset.role === 'meta' && t.dataset.field === 'validDays' && state.draft) {
      var d = CALC.toNum(t.value, 15);
      if (d < 0) d = 0;
      state.draft.meta.validDays = d;
      t.value = String(d);
      persistDraft();
      recalcEditorUI();
      return;
    }
    if (t.dataset.role === 'preset-fixtures') {
      state.pro.fixtures = !!t.checked;
      updatePresetPreview();
      return;
    }
    if (t.dataset.role === 'brand-color-custom') {
      state.pro.brand.color = t.value;
      if (isPro()) saveBrandNow(true);
      render();
      return;
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (state.modal) { state.modal = null; renderModal(); }
      else if (state.sheet) { state.sheet = null; renderSheet(); }
    }
    if (e.key === 'Enter') {
      var t = e.target;
      if (t && t.id === 'picker-search') { e.preventDefault(); }
    }
  });

  /* ───────────────────────── 초기화 ───────────────────────── */
  function init() {
    // 이용권 상태 복원 + 자동 만료 확인
    state.ent = ENT.get();
    ENT.tick();
    state.ent = ENT.get();

    // 계정 세션 복원 → 네임스페이스 결정
    var sess = ACCT.currentUser();
    state.account = sess || null;
    STORE.setNamespace(sess ? ACCT.namespaceOf(sess.userId) : null);

    reloadAllData();
    state.pro.brand = STORE.loadBrand();
    loadFieldPhotos();

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.installPrompt = e;
    });
    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      toast('홈 화면에 설치했습니다.');
      updateInstallButton();
    });

    updateInstallButton();

    ENT.recheckLicense().then(function (revoked) {
      if (revoked) { state.ent = ENT.get(); render(); }
    });

    // 이용권 자동 만료 확인(30초마다 · 탭이 다시 보일 때)
    setInterval(function () { tickEntitlement(true); }, 30000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') tickEntitlement(true);
    });

    // 서비스 워커 등록 — https / localhost 에서만 (file:// · pickle:// 미리보기 안에서는 건너뜀)
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      try {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* 오프라인 캐시 미지원 환경 — 앱은 그대로 작동 */ });
      } catch (e) { /* noop */ }
    }

    if (!location.hash || location.hash === '#') {
      if (window.history && window.history.replaceState) window.history.replaceState(null, '', '#/list');
      render();
    } else {
      render();
    }

    // 테스트·검수용 읽기 핸들 (외부 전송 없음)
    window.GJN_PWA = {
      state: state, CALC: CALC, STORE: STORE, ENT: ENT, ACCT: ACCT, BACKUP: BACKUP,
      saveDraft: saveDraft, render: render, reloadData: reloadAllData,
      isPro: isPro, previewQuote: previewQuote, workingQuote: workingQuote,
      costAnalysis: function () { var q = workingQuote(); return q ? quoteCostModel(q) : null; },
      costCsv: function () { var q = workingQuote(); return q ? costCsvOf(q) : ''; },
      buildPresetQuote: buildPresetQuote, presetSpecs: presetSpecs,
      docNoOf: docNoOf, buildContractText: buildContractText, buildWarrantyText: buildWarrantyText
    };
    window.GJN_APP_READY = true;
  }

  window.addEventListener('hashchange', function () { render(); });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
