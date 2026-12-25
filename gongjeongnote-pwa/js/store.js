/* 공정노트 PWA — 기기 내 저장소 (localStorage + IndexedDB 사진 · 서버 전송 0건)
 *
 * 저장 키 (한 항목 = 한 키, 앞에 네임스페이스가 붙는다):
 *   게스트(로그아웃): gjn.pwa.v1.<base>
 *   계정 로그인:      gjn.pwa.v1.u.<userId>.<base>
 *
 *   <base>ids          → 저장된 견적서 id 목록 (JSON 배열)
 *   <base>quote.<id>   → 견적서 1건 (JSON)
 *   <base>brand        → 업체 정보(상호·사업자번호·로고 dataURL 등)
 *   <base>customers    → 고객·현장 목록 (JSON 배열)
 *   <base>docs         → 계약서·하자보증서 발급 기록 (JSON 배열)
 *   (sessionStorage) <base>draft / <base>active → 작성 중 초안 / 현재 선택(기기·탭 전용)
 *
 * 전역 키(계정 공통):
 *   gjn.pwa.v1.accounts   → 기기 내 계정 목록 (PBKDF2 해시·솔트)
 *   gjn.pwa.v1.session    → 현재 로그인 세션
 *   gjn.pwa.v1.entitlement → 이용권 상태 (js/entitlement.js)
 *
 * 사진(공정사진)은 IndexedDB 'gongjeongnote-pwa' / store 'photos' 에 dataURL(리사이즈 썸네일)로 저장.
 */
(function (global) {
  'use strict';

  var PREFIX = 'gjn.pwa.v1.';
  var KEY_ACCOUNTS = PREFIX + 'accounts';
  var KEY_SESSION = PREFIX + 'session';
  var KEY_ENTITLEMENT = PREFIX + 'entitlement';

  var ns = ''; // '' = 게스트, 그 외 = 계정 userId

  var memory = {};

  function lsGet(key) {
    try {
      var v = global.localStorage.getItem(key);
      return v === undefined ? (Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null) : v;
    } catch (e) {
      return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
    }
  }
  function lsSet(key, val) {
    memory[key] = val;
    try { global.localStorage.setItem(key, val); return true; } catch (e) { return false; }
  }
  function lsRemove(key) {
    delete memory[key];
    try { global.localStorage.removeItem(key); } catch (e) { /* noop */ }
  }
  function ssGet(key) {
    try {
      var v = global.sessionStorage.getItem(key);
      return v === undefined ? (Object.prototype.hasOwnProperty.call(memory, 'ss:' + key) ? memory['ss:' + key] : null) : v;
    } catch (e) {
      return Object.prototype.hasOwnProperty.call(memory, 'ss:' + key) ? memory['ss:' + key] : null;
    }
  }
  function ssSet(key, val) {
    memory['ss:' + key] = val;
    try { global.sessionStorage.setItem(key, val); return true; } catch (e) { return false; }
  }
  function ssRemove(key) {
    delete memory['ss:' + key];
    try { global.sessionStorage.removeItem(key); } catch (e) { /* noop */ }
  }

  function safeParse(text, fallback) {
    if (text === null || text === undefined) return fallback;
    try { return JSON.parse(text); } catch (e) { return fallback; }
  }

  function genId(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function todayISO() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function addDaysISO(iso, days) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    d.setDate(d.getDate() + (Number(days) || 0));
    var y = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return y + '-' + mm + '-' + dd;
  }

  function defaultMeta() {
    return {
      siteName: '',
      customer: '',
      phone: '',
      address: '',
      date: todayISO(),
      validDays: 15,
      memo: '',
      internalMemo: '',
      marginRate: 0.10,
      vatMode: 'exclusive',
      payRatios: [0.35, 0.55, 0, 0.10]
    };
  }

  function newItem(fields) {
    var it = fields || {};
    return {
      id: it.id || genId('i_'),
      masterId: it.masterId || null,
      category: it.category || '기타',
      name: it.name || '',
      spec: it.spec || '',
      unit: it.unit || '식',
      qty: it.qty === undefined || it.qty === null ? 1 : it.qty,
      basePrice: it.basePrice === undefined || it.basePrice === null ? null : it.basePrice,
      directPrice: it.directPrice === undefined || it.directPrice === null ? null : it.directPrice,
      note: it.note || ''
    };
  }

  function itemFromMaster(m) {
    return newItem({
      masterId: m.id,
      category: m.category,
      name: m.name,
      spec: m.spec === '-' ? '' : m.spec,
      unit: m.unit,
      qty: 1,
      basePrice: m.price,
      directPrice: null
    });
  }

  function createEmptyQuote() {
    var now = new Date().toISOString();
    return {
      id: null,
      isSample: false,
      createdAt: now,
      updatedAt: now,
      meta: defaultMeta(),
      sections: [],
      cost: null,
      contract: null
    };
  }

  /** 무료 기본 제공 샘플 견적 1건 — 기존 '공정노트-무료체험판' 3줄(욕실 철거·벽 타일 18㎡·양변기)과 동일한 가상 예시 */
  function createSampleQuote() {
    var q = createEmptyQuote();
    q.id = 'q_sample';
    q.isSample = true;
    q.createdAt = '2026-01-05T09:00:00.000Z';
    q.updatedAt = '2026-01-05T09:00:00.000Z';
    q.meta.siteName = '[예시] 가나다아파트 욕실 1칸';
    q.meta.customer = '홍길동';
    q.meta.phone = '010-0000-0000';
    q.meta.address = '[예시]시 예시구 예시로 00';
    q.meta.date = '2026-01-05';
    q.meta.validDays = 15;
    q.meta.memo = '현장 실측 후 최종 확정됩니다. (가상 예시)';
    q.meta.internalMemo = '';
    q.meta.marginRate = 0.10;
    q.meta.vatMode = 'exclusive';
    q.meta.payRatios = [0.35, 0.55, 0, 0.10];
    q.sections = [
      {
        name: '철거',
        items: [newItem({ id: 'i_sample_1', masterId: 'm01', category: '철거', name: '욕실 철거 (타일·도기·천장)', spec: '기본 3.3㎡ 기준', unit: '식', qty: 1, basePrice: 550000 })]
      },
      {
        name: '타일',
        items: [newItem({ id: 'i_sample_2', masterId: 'm07', category: '타일', name: '벽 타일 300×600', spec: '도기질·포세린', unit: '㎡', qty: 18, basePrice: 42000 })]
      },
      {
        name: '도기·수전',
        items: [newItem({ id: 'i_sample_3', masterId: 'm12', category: '도기·수전', name: '양변기 교체 (도기)', spec: '일반형', unit: '세트', qty: 1, basePrice: 320000 })]
      }
    ];
    return q;
  }

  var BRAND_DEFAULT = {
    name: '[예시] 가나다인테리어',
    owner: '[예시] 대표',
    phone: '010-0000-0000',
    bizNo: '000-00-00000',
    address: '[예시]시 예시구 예시로 00',
    account: '[예시]은행 000-000-000000',
    email: 'example@example.com',
    color: '#1D4ED8',
    logo: null
  };

  function normalizeBrand(b) {
    var out = {};
    Object.keys(BRAND_DEFAULT).forEach(function (k) {
      out[k] = (b && typeof b[k] === 'string') ? b[k] : BRAND_DEFAULT[k];
    });
    out.logo = (b && typeof b.logo === 'string' && b.logo.indexOf('data:image/') === 0) ? b.logo : null;
    if (b && b.savedAt) out.savedAt = b.savedAt;
    return out;
  }

  /* ───────────────────────── IndexedDB (공정사진) ───────────────────────── */
  var IDB_NAME = 'gongjeongnote-pwa';
  var IDB_STORE = 'photos';
  var idbPromise = null;

  function idbOpen() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      try {
        if (!global.indexedDB) { reject(new Error('IndexedDB 미지원')); return; }
        var req = global.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            var os = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            try { os.createIndex('ns', 'ns', { unique: false }); } catch (e) { /* noop */ }
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB 열기 실패')); };
      } catch (e) { reject(e); }
    });
    idbPromise.catch(function () { idbPromise = null; });
    return idbPromise;
  }

  function idbTx(mode, fn) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, mode);
        var store = tx.objectStore(IDB_STORE);
        var result;
        try { result = fn(store); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(result && result.__req ? result.__req.result : result); };
        tx.onerror = function () { reject(tx.error || new Error('IndexedDB 트랜잭션 실패')); };
        tx.onabort = function () { reject(tx.error || new Error('IndexedDB 트랜잭션 중단')); };
      });
    });
  }

  var IDB = {
    available: function () { return !!global.indexedDB; },
    putPhoto: function (photo) {
      if (!photo.ns) photo.ns = ns || 'guest';
      return idbTx('readwrite', function (store) { store.put(photo); });
    },
    allPhotos: function (nsFilter) {
      var want = nsFilter === undefined ? (ns || 'guest') : nsFilter;
      return idbOpen().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).getAll();
          req.onsuccess = function () {
            var arr = (req.result || []).filter(function (p) { return (p.ns || 'guest') === want; });
            arr.sort(function (a, b) { return String(a.createdAt || '').localeCompare(String(b.createdAt || '')); });
            resolve(arr);
          };
          req.onerror = function () { reject(req.error || new Error('사진 읽기 실패')); };
        });
      });
    },
    getPhoto: function (id) {
      return idbOpen().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { reject(req.error || new Error('사진 읽기 실패')); };
        });
      });
    },
    deletePhoto: function (id) {
      return idbTx('readwrite', function (store) { store.delete(id); });
    },
    deletePhotosBySite: function (siteId) {
      return IDB.allPhotos().then(function (list) {
        var targets = list.filter(function (p) { return p.siteId === siteId; });
        return Promise.all(targets.map(function (p) { return IDB.deletePhoto(p.id); }));
      });
    },
    clearPhotos: function (nsFilter) {
      return IDB.allPhotos(nsFilter).then(function (list) {
        return Promise.all(list.map(function (p) { return IDB.deletePhoto(p.id); }));
      });
    },
    replacePhotos: function (nsTarget, photos) {
      return IDB.allPhotos(nsTarget).then(function (list) {
        return Promise.all(list.map(function (p) { return IDB.deletePhoto(p.id); }));
      }).then(function () {
        return Promise.all((photos || []).map(function (p) {
          var rec = {};
          Object.keys(p).forEach(function (k) { rec[k] = p[k]; });
          rec.ns = nsTarget;
          return IDB.putPhoto(rec);
        }));
      });
    }
  };

  /* ───────────────────────── Store ───────────────────────── */
  function pfx() { return ns ? (PREFIX + 'u.' + ns + '.') : PREFIX; }
  function kbase(base) { return pfx() + base; }

  var Store = {
    PREFIX: PREFIX,
    KEY_ACCOUNTS: KEY_ACCOUNTS,
    KEY_SESSION: KEY_SESSION,
    KEY_ENTITLEMENT: KEY_ENTITLEMENT,
    IDB_NAME: IDB_NAME,
    IDB_STORE: IDB_STORE,
    BRAND_DEFAULT: BRAND_DEFAULT,
    IDB: IDB,
    genId: genId,
    todayISO: todayISO,
    addDaysISO: addDaysISO,
    defaultMeta: defaultMeta,
    newItem: newItem,
    itemFromMaster: itemFromMaster,
    createEmptyQuote: createEmptyQuote,
    createSampleQuote: createSampleQuote,
    normalizeBrand: normalizeBrand,

    /* 네임스페이스(계정별 데이터 분리) */
    setNamespace: function (userId) { ns = userId || ''; },
    getNamespace: function () { return ns; },
    keyOf: function (base) { return kbase(base); },

    /** null이면 아직 한 번도 저장한 적 없음(최초 실행) → 앱이 샘플 1건 시드 */
    loadIds: function () {
      var raw = lsGet(kbase('ids'));
      if (raw === null) return null;
      var arr = safeParse(raw, []);
      if (!Array.isArray(arr)) arr = [];
      var valid = arr.filter(function (id) {
        return typeof id === 'string' && lsGet(kbase('quote.') + id) !== null;
      });
      return valid;
    },
    saveIds: function (ids) { return lsSet(kbase('ids'), JSON.stringify(ids)); },
    loadQuote: function (id) {
      var raw = lsGet(kbase('quote.') + id);
      if (raw === null) return null;
      var q = safeParse(raw, null);
      if (!q || typeof q !== 'object') return null;
      if (!q.meta) q.meta = defaultMeta();
      if (!Array.isArray(q.sections)) q.sections = [];
      q.id = id;
      return q;
    },
    saveQuote: function (q) { return lsSet(kbase('quote.') + q.id, JSON.stringify(q)); },
    removeQuote: function (id) { lsRemove(kbase('quote.') + id); },
    quoteKey: function (id) { return kbase('quote.') + id; },

    loadDraft: function () { return safeParse(ssGet(kbase('draft')), null); },
    saveDraft: function (obj) { return ssSet(kbase('draft'), JSON.stringify(obj)); },
    clearDraft: function () { ssRemove(kbase('draft')); },
    loadActive: function () { return ssGet(kbase('active')); },
    saveActive: function (id) { if (id) ssSet(kbase('active'), id); else ssRemove(kbase('active')); },

    /* 업체 정보(브랜드) */
    loadBrand: function () {
      var raw = lsGet(kbase('brand'));
      var b = raw === null ? null : safeParse(raw, null);
      return normalizeBrand(b || store().BRAND_DEFAULT);
    },
    saveBrand: function (b) {
      var norm = normalizeBrand(b);
      norm.savedAt = new Date().toISOString();
      lsSet(kbase('brand'), JSON.stringify(norm));
      return norm;
    },
    hasBrand: function () { return lsGet(kbase('brand')) !== null; },

    /* 고객·현장 */
    loadCustomers: function () {
      var raw = lsGet(kbase('customers'));
      var arr = raw === null ? [] : safeParse(raw, []);
      return Array.isArray(arr) ? arr : [];
    },
    saveCustomers: function (list) { return lsSet(kbase('customers'), JSON.stringify(list || [])); },

    /* 계약서·하자보증서 발급 기록 */
    loadDocs: function () {
      var raw = lsGet(kbase('docs'));
      var arr = raw === null ? [] : safeParse(raw, []);
      return Array.isArray(arr) ? arr : [];
    },
    saveDocs: function (list) { return lsSet(kbase('docs'), JSON.stringify(list || [])); },

    /* 원시 키 접근 (백업/복구·초기화용) */
    rawGet: lsGet,
    rawSet: lsSet,
    rawRemove: lsRemove
  };

  function store() { return Store; }

  global.GJN_STORE = Store;
})(typeof window !== 'undefined' ? window : this);
