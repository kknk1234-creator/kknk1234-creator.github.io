/* 공정노트 PWA — 전체 데이터 백업·복구 (파일 기반 기기 이관)
 *
 * 파일 확장자: .gongjeong.json
 * 평문: { app:'gongjeongnote-pwa-backup', schema:2, encrypted:false, exportedAt, data:{ids, quotes, brand, customers, docs, photos} }
 * 암호화(선택): 같은 봉투에 encrypted:true, kdf:'PBKDF2-SHA256', iterations, salt, iv, ciphertext(AES-GCM, base64)
 *   - 비밀번호 → PBKDF2-SHA256(200,000회) → AES-GCM-256 키
 *   - 암호문 안에는 평문 봉투와 같은 { app, schema, exportedAt, data } JSON
 * 복구: 파일 선택 → 유효성 검증 → 버전 마이그레이션(schema 1 → 2) → 병합(merge) 또는 덮어쓰기(overwrite)
 */
(function (global) {
  'use strict';

  var APP_ID = 'gongjeongnote-pwa-backup';
  var SCHEMA = 2;
  var PBKDF2_ITER = 200000;
  var PHOTO_KEEP_KEYS = ['id', 'siteId', 'stage', 'name', 'dataUrl', 'createdAt', 'w', 'h', 'size'];

  function subtle() { return !!(global.crypto && global.crypto.subtle && global.TextEncoder); }
  function b64FromBytes(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return global.btoa(s);
  }
  function bytesFromB64(b64) {
    var s = global.atob(b64);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function randBytes(n) {
    var b = new Uint8Array(n);
    global.crypto.getRandomValues(b);
    return b;
  }
  function ymdCompact() {
    return global.GJN_STORE.todayISO().replace(/-/g, '');
  }

  function snapshotPhoto(p) {
    var o = {};
    PHOTO_KEEP_KEYS.forEach(function (k) { if (p[k] !== undefined) o[k] = p[k]; });
    return o;
  }

  /** 현재 네임스페이스의 전체 데이터 스냅샷 (사진은 IndexedDB에서 읽음) */
  function buildSnapshot() {
    var S = global.GJN_STORE;
    var ids = S.loadIds() || [];
    var quotes = {};
    ids.forEach(function (id) {
      var q = S.loadQuote(id);
      if (q) quotes[id] = q;
    });
    var snap = {
      app: APP_ID,
      schema: SCHEMA,
      encrypted: false,
      exportedAt: new Date().toISOString(),
      account: global.GJN_ACCOUNT && global.GJN_ACCOUNT.currentUser ? global.GJN_ACCOUNT.currentUser() : null,
      data: {
        ids: ids,
        quotes: quotes,
        brand: S.hasBrand() ? S.loadBrand() : null,
        customers: S.loadCustomers(),
        docs: S.loadDocs(),
        photos: []
      }
    };
    var photosP = S.IDB && S.IDB.available()
      ? S.IDB.allPhotos().then(function (list) { return list.map(snapshotPhoto); }, function () { return []; })
      : Promise.resolve([]);
    return photosP.then(function (photos) {
      snap.data.photos = photos;
      snap.counts = countOf(snap.data);
      return snap;
    });
  }

  function countOf(data) {
    return {
      quotes: data && data.quotes ? Object.keys(data.quotes).length : 0,
      customers: data && Array.isArray(data.customers) ? data.customers.length : 0,
      docs: data && Array.isArray(data.docs) ? data.docs.length : 0,
      photos: data && Array.isArray(data.photos) ? data.photos.length : 0
    };
  }

  function filenameFor(encrypted) {
    return '공정노트백업_' + ymdCompact() + (encrypted ? '_암호화' : '') + '.gongjeong.json';
  }

  /** 평문 백업 파일 내용(문자열) */
  function exportPlain() {
    return buildSnapshot().then(function (snap) {
      return { filename: filenameFor(false), json: JSON.stringify(snap, null, 2), snapshot: snap };
    });
  }

  function encryptSnapshot(snap, password) {
    if (!subtle()) return Promise.reject(new Error('이 브라우저에서는 암호화 백업을 지원하지 않습니다(HTTPS 필요).'));
    if (!password || String(password).length < 4) return Promise.reject(new Error('암호화 비밀번호는 4자 이상 입력해 주세요.'));
    var enc = new TextEncoder();
    var salt = randBytes(16);
    var iv = randBytes(12);
    var plain = enc.encode(JSON.stringify(snap));
    return global.crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey'])
      .then(function (baseKey) {
        return global.crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
          baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
        );
      })
      .then(function (aesKey) {
        return global.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, aesKey, plain);
      })
      .then(function (cipher) {
        return {
          app: APP_ID,
          schema: SCHEMA,
          encrypted: true,
          alg: 'AES-GCM',
          kdf: 'PBKDF2-SHA256',
          iterations: PBKDF2_ITER,
          salt: b64FromBytes(salt),
          iv: b64FromBytes(iv),
          ciphertext: b64FromBytes(new Uint8Array(cipher)),
          exportedAt: snap.exportedAt,
          counts: snap.counts
        };
      });
  }

  /** 암호화 백업 파일 내용(문자열) */
  function exportEncrypted(password) {
    return buildSnapshot().then(function (snap) {
      return encryptSnapshot(snap, password);
    }).then(function (env) {
      return { filename: filenameFor(true), json: JSON.stringify(env, null, 2), envelope: env };
    });
  }

  function decryptEnvelope(env, password) {
    if (!subtle()) return Promise.reject(new Error('이 브라우저에서는 암호 해독을 지원하지 않습니다(HTTPS 필요).'));
    if (!password) return Promise.reject(new Error('암호화된 백업입니다. 비밀번호를 입력해 주세요.'));
    var enc = new TextEncoder();
    return global.crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey'])
      .then(function (baseKey) {
        return global.crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: bytesFromB64(env.salt), iterations: env.iterations || PBKDF2_ITER, hash: 'SHA-256' },
          baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
        );
      })
      .then(function (aesKey) {
        return global.crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytesFromB64(env.iv) }, aesKey, bytesFromB64(env.ciphertext));
      })
      .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); })
      .catch(function () { throw new Error('비밀번호가 맞지 않거나 파일이 손상되었습니다.'); });
  }

  /** schema 1(구형: {ids, quotes} 또는 {quotes:[...]}) → schema 2 */
  function migrate(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.app === APP_ID && obj.data) return obj;
    // 구형 평문 백업: 최상위에 ids/quotes 가 있거나 quotes 가 배열
    var data = null;
    if (obj.data && typeof obj.data === 'object') data = obj.data;
    else if (obj.ids || obj.quotes) data = obj;
    if (!data) return null;
    var quotes = {};
    var ids = [];
    if (Array.isArray(data.quotes)) {
      data.quotes.forEach(function (q) {
        if (q && q.id) { quotes[q.id] = q; ids.push(q.id); }
      });
    } else if (data.quotes && typeof data.quotes === 'object') {
      quotes = data.quotes;
      ids = Array.isArray(data.ids) ? data.ids.slice() : Object.keys(quotes);
    }
    return {
      app: APP_ID,
      schema: SCHEMA,
      exportedAt: obj.exportedAt || new Date().toISOString(),
      migratedFrom: obj.schema || 1,
      data: {
        ids: ids,
        quotes: quotes,
        brand: data.brand || null,
        customers: Array.isArray(data.customers) ? data.customers : [],
        docs: Array.isArray(data.docs) ? data.docs : [],
        photos: Array.isArray(data.photos) ? data.photos : []
      }
    };
  }

  function validateSnapshot(snap) {
    var errs = [];
    if (!snap || typeof snap !== 'object') return ['파일이 올바른 JSON 개체가 아닙니다.'];
    if (snap.app !== APP_ID) errs.push('공정노트 백업 파일이 아닙니다(app 값 불일치).');
    if (typeof snap.schema !== 'number' || snap.schema > SCHEMA) errs.push('지원하지 않는 백업 버전입니다: ' + snap.schema);
    var d = snap.data;
    if (!d || typeof d !== 'object') return errs.concat(['data가 비어 있습니다.']);
    if (!Array.isArray(d.ids)) errs.push('data.ids 배열이 없습니다.');
    if (!d.quotes || typeof d.quotes !== 'object' || Array.isArray(d.quotes)) errs.push('data.quotes 객체가 없습니다.');
    if (Array.isArray(d.ids) && d.quotes && typeof d.quotes === 'object') {
      var bad = 0;
      d.ids.forEach(function (id) {
        var q = d.quotes[id];
        if (!q || typeof q !== 'object' || !q.meta || !Array.isArray(q.sections)) bad += 1;
      });
      if (bad) errs.push('손상된 견적서 항목 ' + bad + '건');
    }
    if (d.customers !== undefined && !Array.isArray(d.customers)) errs.push('data.customers 형식 오류');
    if (d.docs !== undefined && !Array.isArray(d.docs)) errs.push('data.docs 형식 오류');
    if (d.photos !== undefined && !Array.isArray(d.photos)) errs.push('data.photos 형식 오류');
    return errs;
  }

  /** 파일 텍스트 → {ok, snapshot, counts, needPassword, error} — 암호화 파일이면 password 필요 */
  function parseImportText(text, password) {
    var env;
    try { env = JSON.parse(text); } catch (e) { return Promise.resolve({ ok: false, error: 'JSON 파일을 읽을 수 없습니다.' }); }
    if (!env || typeof env !== 'object') return Promise.resolve({ ok: false, error: '백업 파일 형식이 아닙니다.' });
    if (env.encrypted) {
      if (!password) return Promise.resolve({ ok: false, needPassword: true, error: '암호화된 백업입니다. 비밀번호를 입력해 주세요.' });
      return decryptEnvelope(env, password).then(function (inner) {
        var snap = migrate(inner);
        var errs = validateSnapshot(snap);
        if (errs.length) return { ok: false, error: errs.join(' / ') };
        snap.schema = SCHEMA;
        return { ok: true, snapshot: snap, counts: countOf(snap.data) };
      }, function (err) { return { ok: false, error: err && err.message ? err.message : '복호화 실패' }; });
    }
    var snap = migrate(env);
    if (!snap) return Promise.resolve({ ok: false, error: '공정노트 백업 파일이 아닙니다.' });
    var errs = validateSnapshot(snap);
    if (errs.length) return Promise.resolve({ ok: false, error: errs.join(' / ') });
    return Promise.resolve({ ok: true, snapshot: snap, counts: countOf(snap.data) });
  }

  /** 복구 실행 — mode: 'merge' | 'overwrite' */
  function applySnapshot(snap, mode) {
    var S = global.GJN_STORE;
    var d = snap.data;
    var stats = { mode: mode, added: 0, updated: 0, kept: 0, photos: 0, customers: 0 };
    var existingIds = S.loadIds();
    var firstRun = existingIds === null;
    var curIds = firstRun ? [] : existingIds.slice();

    if (mode === 'overwrite') {
      // 기존 데이터 제거 (현재 네임스페이스만)
      curIds.forEach(function (id) { S.removeQuote(id); });
      S.saveIds([]);
      curIds = [];
      S.saveCustomers([]);
      S.saveDocs([]);
      // brand 초기화
      S.rawRemove(S.keyOf('brand'));
    }

    var addedIds = [];
    (d.ids || []).forEach(function (id) {
      var q = d.quotes[id];
      if (!q) return;
      var qc = JSON.parse(JSON.stringify(q));
      qc.id = id;
      if (!qc.meta) qc.meta = S.defaultMeta();
      if (!Array.isArray(qc.sections)) qc.sections = [];
      var exists = curIds.indexOf(id) !== -1;
      if (!exists) {
        curIds.push(id);
        addedIds.push(id);
        S.saveQuote(qc);
        stats.added += 1;
      } else if (mode === 'overwrite') {
        S.saveQuote(qc);
        stats.updated += 1;
      } else {
        var cur = S.loadQuote(id);
        var newer = String(qc.updatedAt || '') > String((cur && cur.updatedAt) || '');
        if (newer) { S.saveQuote(qc); stats.updated += 1; }
        else stats.kept += 1;
      }
    });
    S.saveIds(curIds);

    if (d.customers && d.customers.length) {
      var curC = S.loadCustomers();
      var byId = {};
      curC.forEach(function (c) { byId[c.id] = c; });
      d.customers.forEach(function (c) {
        if (!c || !c.id) return;
        if (!byId[c.id] || String(c.updatedAt || '') > String(byId[c.id].updatedAt || '')) {
          byId[c.id] = c;
          stats.customers += 1;
        }
      });
      S.saveCustomers(Object.keys(byId).map(function (k) { return byId[k]; }));
    }

    if (d.docs && d.docs.length) {
      var curD = S.loadDocs();
      var seen = {};
      curD.forEach(function (x) { seen[x.id] = true; });
      d.docs.forEach(function (x) { if (x && x.id && !seen[x.id]) { curD.push(x); seen[x.id] = true; } });
      S.saveDocs(curD);
    }

    if (d.brand) {
      var hasBrand = S.hasBrand();
      if (mode === 'overwrite' || !hasBrand) {
        S.saveBrand(d.brand);
      }
    }

    var photosPromise = Promise.resolve(0);
    if (d.photos && d.photos.length) {
      photosPromise = S.IDB.available() ? (function () {
        var chain = Promise.resolve();
        if (mode === 'overwrite') chain = chain.then(function () { return S.IDB.replacePhotos(undefined, d.photos); }).then(function () { return d.photos.length; });
        else {
          chain = S.IDB.allPhotos().then(function (cur) {
            var have = {};
            cur.forEach(function (p) { have[p.id] = true; });
            var todo = d.photos.filter(function (p) { return p && p.id && !have[p.id]; });
            return Promise.all(todo.map(function (p) { return S.IDB.putPhoto(snapshotPhoto(p)); })).then(function () { return todo.length; });
          });
        }
        return chain;
      })() : Promise.resolve(0);
    }
    return photosPromise.then(function (n) {
      stats.photos = n;
      return stats;
    });
  }

  /** 파일 내려받기 트리거 (Blob + a[download]) */
  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: (mime || 'application/json') + ';charset=utf-8' });
    var url = global.URL.createObjectURL(blob);
    var a = global.document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    global.document.body.appendChild(a);
    a.click();
    global.setTimeout(function () {
      try { global.document.body.removeChild(a); } catch (e) { /* noop */ }
      global.URL.revokeObjectURL(url);
    }, 400);
    return filename;
  }

  global.GJN_BACKUP = {
    APP_ID: APP_ID,
    SCHEMA: SCHEMA,
    PBKDF2_ITER: PBKDF2_ITER,
    filenameFor: filenameFor,
    buildSnapshot: buildSnapshot,
    exportPlain: exportPlain,
    exportEncrypted: exportEncrypted,
    parseImportText: parseImportText,
    applySnapshot: applySnapshot,
    validateSnapshot: validateSnapshot,
    migrate: migrate,
    countOf: countOf,
    downloadText: downloadText
  };
})(typeof window !== 'undefined' ? window : this);
