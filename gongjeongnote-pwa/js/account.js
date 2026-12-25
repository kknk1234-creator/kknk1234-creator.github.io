/* 공정노트 PWA — 계정 · 동기화 어댑터 (무료 · 외부 서버 0건)
 *
 * SyncAdapter 인터페이스 (클라우드로 교체할 때 이 계약만 맞추면 된다):
 *   name                         어댑터 이름
 *   isRemote                     원격 여부 (로컬=false)
 *   init()                       Promise<{adapter, user}> — 세션 복원
 *   signUp(email, password, displayName) Promise<{ok, user?, error?}>
 *   signIn(email, password)      Promise<{ok, user?, error?}>
 *   signOut()                    Promise<{ok}>
 *   currentUser()                {userId, email, displayName} | null
 *   requestPasswordReset(email)  Promise<{ok, token?, expiresAt?, simulated?, error?}>
 *   resetPassword(email, token, newPassword) Promise<{ok, error?}>
 *   push(snapshot)               Promise<{ok}>   — 현재 계정 네임스페이스에 저장 (로컬은 동기 저장)
 *   pull()                       Promise<snapshot|null>
 *   namespaceOf(userId)          string | null — 데이터 네임스페이스(계정별 분리)
 *
 * 기본 어댑터: LocalAccountAdapter — Web Crypto PBKDF2-SHA256(솔트 16B, 150,000회) 해시로
 *   기기 localStorage에 다중 계정을 분리 저장한다. 이메일 발송이 없으므로 비밀번호 재설정은
 *   기기 내 1회용 코드(10분 유효)로 처리하며 화면에 그 사실을 명시한다.
 *
 * 클라우드(Supabase / Firebase 등 무료 티어)로 바꿀 때:
 *   1) 이 파일과 같은 디렉터리에 cloud-adapter.js 를 만들어 같은 SyncAdapter를 export 한다.
 *   2) index.html 에서 js/account.js 앞에 <script src="./js/cloud-adapter.js" defer></script> 를 넣고
 *      window.GJN_SYNC_ADAPTER_OVERRIDE = CloudAccountAdapter 를 지정한다.
 *   3) 계약 상세는 INTEGRATION_SPEC_BILLING_ENTITLEMENT.md '7. SyncAdapter' 참고.
 *   (외부 서비스 가입·결제는 대표 승인 전 금지 — 기본값은 로컬 어댑터)
 */
(function (global) {
  'use strict';

  var KEY_ACCOUNTS = 'gjn.pwa.v1.accounts';
  var KEY_SESSION = 'gjn.pwa.v1.session';
  var PBKDF2_ITER = 150000;
  var RESET_TTL_MS = 10 * 60 * 1000;
  var MIN_PW = 8;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsRemove(k) { try { global.localStorage.removeItem(k); } catch (e) { /* noop */ } }

  function safeParse(t, fb) { try { return JSON.parse(t); } catch (e) { return fb; } }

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
  function subtleReady() {
    return !!(global.crypto && global.crypto.subtle && global.TextEncoder);
  }

  function deriveHash(password, saltB64, iterations) {
    if (!subtleReady()) return Promise.reject(new Error('HTTPS(보안 연결)에서만 계정 기능을 사용할 수 있습니다.'));
    var enc = new TextEncoder();
    return global.crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits'])
      .then(function (key) {
        return global.crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: bytesFromB64(saltB64), iterations: iterations || PBKDF2_ITER, hash: 'SHA-256' },
          key, 256
        );
      })
      .then(function (bits) { return b64FromBytes(new Uint8Array(bits)); });
  }

  function genId(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function normEmail(e) { return String(e || '').trim().toLowerCase(); }
  function validEmail(e) { return EMAIL_RE.test(normEmail(e)); }

  function loadAccounts() {
    var arr = safeParse(lsGet(KEY_ACCOUNTS), []);
    return Array.isArray(arr) ? arr : [];
  }
  function saveAccounts(arr) { lsSet(KEY_ACCOUNTS, JSON.stringify(arr)); }

  function publicUser(acc) {
    return acc ? { userId: acc.id, email: acc.email, displayName: acc.displayName || acc.email.split('@')[0] } : null;
  }

  /* ───────────────────────── LocalAccountAdapter ───────────────────────── */
  var LocalAccountAdapter = {
    name: 'local',
    isRemote: false,
    PBKDF2_ITER: PBKDF2_ITER,

    init: function () {
      var sess = safeParse(lsGet(KEY_SESSION), null);
      if (sess && sess.userId) {
        var acc = loadAccounts().filter(function (a) { return a.id === sess.userId; })[0];
        if (acc) return Promise.resolve({ adapter: 'local', user: publicUser(acc) });
      }
      lsRemove(KEY_SESSION);
      return Promise.resolve({ adapter: 'local', user: null });
    },

    currentUser: function () {
      var sess = safeParse(lsGet(KEY_SESSION), null);
      if (!sess || !sess.userId) return null;
      return { userId: sess.userId, email: sess.email, displayName: sess.displayName || sess.email };
    },

    namespaceOf: function (userId) { return userId || null; },

    listAccounts: function () {
      return loadAccounts().map(function (a) {
        return { userId: a.id, email: a.email, displayName: a.displayName || '', createdAt: a.createdAt || null };
      });
    },

    signUp: function (email, password, displayName) {
      var em = normEmail(email);
      if (!validEmail(em)) return Promise.resolve({ ok: false, error: '이메일 형식이 올바르지 않습니다.' });
      if (String(password || '').length < MIN_PW) return Promise.resolve({ ok: false, error: '비밀번호는 8자 이상이어야 합니다.' });
      if (!subtleReady()) return Promise.resolve({ ok: false, error: 'HTTPS(보안 연결)에서만 계정 기능을 사용할 수 있습니다.' });
      var accounts = loadAccounts();
      if (accounts.some(function (a) { return a.email === em; })) {
        return Promise.resolve({ ok: false, error: '이미 가입된 이메일입니다.' });
      }
      var salt = b64FromBytes(randBytes(16));
      return deriveHash(password, salt, PBKDF2_ITER).then(function (hash) {
        var acc = {
          id: genId('u_'),
          email: em,
          displayName: String(displayName || '').trim() || em.split('@')[0],
          salt: salt,
          hash: hash,
          iterations: PBKDF2_ITER,
          createdAt: new Date().toISOString(),
          reset: null
        };
        accounts.push(acc);
        saveAccounts(accounts);
        var user = publicUser(acc);
        lsSet(KEY_SESSION, JSON.stringify({ userId: acc.id, email: acc.email, displayName: acc.displayName, at: new Date().toISOString() }));
        return { ok: true, user: user };
      }, function (err) { return { ok: false, error: err && err.message ? err.message : '가입 실패' }; });
    },

    signIn: function (email, password) {
      var em = normEmail(email);
      if (!validEmail(em) || !password) return Promise.resolve({ ok: false, error: '이메일과 비밀번호를 입력해 주세요.' });
      if (!subtleReady()) return Promise.resolve({ ok: false, error: 'HTTPS(보안 연결)에서만 계정 기능을 사용할 수 있습니다.' });
      var acc = loadAccounts().filter(function (a) { return a.email === em; })[0];
      if (!acc) return Promise.resolve({ ok: false, error: '이메일 또는 비밀번호가 일치하지 않습니다.' });
      return deriveHash(password, acc.salt, acc.iterations || PBKDF2_ITER).then(function (hash) {
        if (hash !== acc.hash) return { ok: false, error: '이메일 또는 비밀번호가 일치하지 않습니다.' };
        lsSet(KEY_SESSION, JSON.stringify({ userId: acc.id, email: acc.email, displayName: acc.displayName, at: new Date().toISOString() }));
        return { ok: true, user: publicUser(acc) };
      }, function (err) { return { ok: false, error: err && err.message ? err.message : '로그인 실패' }; });
    },

    signOut: function () {
      lsRemove(KEY_SESSION);
      return Promise.resolve({ ok: true });
    },

    /** 기기 내 재설정 코드(이메일 발송 미연결 — 검수용 · 10분 유효 · 1회용) */
    requestPasswordReset: function (email) {
      var em = normEmail(email);
      if (!validEmail(em)) return Promise.resolve({ ok: false, error: '이메일 형식이 올바르지 않습니다.' });
      var accounts = loadAccounts();
      var acc = accounts.filter(function (a) { return a.email === em; })[0];
      // 계정 존재 여부와 무관하게 같은 응답을 주되, 로컬 어댑터는 기기 내 코드를 발급한다.
      var token = String(Math.floor(100000 + Math.random() * 900000));
      if (acc) {
        acc.reset = { tokenHash: null, plain: token, expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString() };
        // 코드도 PBKDF2로 해시 저장
        var salt = b64FromBytes(randBytes(16));
        return deriveHash(token, salt, 20000).then(function (h) {
          acc.reset = { salt: salt, tokenHash: h, expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString() };
          saveAccounts(accounts);
          return { ok: true, token: token, expiresAt: acc.reset.expiresAt, simulated: true };
        });
      }
      return Promise.resolve({ ok: true, token: token, expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString(), simulated: true });
    },

    resetPassword: function (email, token, newPassword) {
      var em = normEmail(email);
      if (String(newPassword || '').length < MIN_PW) return Promise.resolve({ ok: false, error: '새 비밀번호는 8자 이상이어야 합니다.' });
      if (!/^\d{6}$/.test(String(token || '').trim())) return Promise.resolve({ ok: false, error: '재설정 코드 6자리를 입력해 주세요.' });
      if (!subtleReady()) return Promise.resolve({ ok: false, error: 'HTTPS(보안 연결)에서만 계정 기능을 사용할 수 있습니다.' });
      var accounts = loadAccounts();
      var acc = accounts.filter(function (a) { return a.email === em; })[0];
      if (!acc || !acc.reset) return Promise.resolve({ ok: false, error: '재설정 요청이 없거나 계정을 찾을 수 없습니다.' });
      if (Date.parse(acc.reset.expiresAt) < Date.now()) return Promise.resolve({ ok: false, error: '재설정 코드가 만료되었습니다. 다시 요청해 주세요.' });
      return deriveHash(String(token).trim(), acc.reset.salt, 20000).then(function (h) {
        if (h !== acc.reset.tokenHash) return { ok: false, error: '재설정 코드가 일치하지 않습니다.' };
        var salt = b64FromBytes(randBytes(16));
        return deriveHash(newPassword, salt, PBKDF2_ITER).then(function (newHash) {
          acc.salt = salt;
          acc.hash = newHash;
          acc.iterations = PBKDF2_ITER;
          acc.reset = null;
          saveAccounts(accounts);
          return { ok: true };
        });
      }, function (err) { return { ok: false, error: err && err.message ? err.message : '재설정 실패' }; });
    },

    /** 계정 네임스페이스의 데이터 존재 확인 (첫 로그인 시 샘플 시드 판단용) */
    hasNamespaceData: function (userId) {
      return lsGet('gjn.pwa.v1.u.' + userId + '.ids') !== null;
    },
    markNamespaceSeeded: function (userId) {
      // ids 키가 생기면 시드 완료 — 앱이 네임스페이스 전환 후 샘플 저장을 수행
      return true;
    },

    /** 로컬 어댑터는 데이터가 이미 계정 네임스페이스에 있으므로 push/pull은 동기화 표시만 한다. */
    push: function (snapshot) {
      // 로컬: STORE가 직접 네임스페이스에 저장한다. 클라우드 어댑터는 여기서 원격 업로드.
      return Promise.resolve({ ok: true, adapter: 'local', bytes: JSON.stringify(snapshot || {}).length });
    },
    pull: function () {
      return Promise.resolve(null);
    }
  };

  var adapter = global.GJN_SYNC_ADAPTER_OVERRIDE || LocalAccountAdapter;

  function hasNamespaceData(userId) {
    if (adapter.hasNamespaceData) return adapter.hasNamespaceData(userId);
    return global.localStorage && global.localStorage.getItem('gjn.pwa.v1.u.' + userId + '.ids') !== null;
  }

  global.GJN_ACCOUNT = {
    adapter: adapter,
    LocalAccountAdapter: LocalAccountAdapter,
    MIN_PW: MIN_PW,
    RESET_TTL_MS: RESET_TTL_MS,
    validEmail: validEmail,
    hasNamespaceData: hasNamespaceData,
    listAccounts: function () { return adapter.listAccounts ? adapter.listAccounts() : []; },
    init: function () { return adapter.init(); },
    currentUser: function () { return adapter.currentUser(); },
    signUp: function (e, p, n) { return adapter.signUp(e, p, n); },
    signIn: function (e, p) { return adapter.signIn(e, p); },
    signOut: function () { return adapter.signOut(); },
    requestPasswordReset: function (e) { return adapter.requestPasswordReset(e); },
    resetPassword: function (e, t, np) { return adapter.resetPassword(e, t, np); },
    push: function (snap) { return adapter.push(snap); },
    pull: function () { return adapter.pull(); },
    namespaceOf: function (userId) { return adapter.namespaceOf(userId); },
    deriveHashForTest: deriveHash
  };
})(typeof window !== 'undefined' ? window : this);
