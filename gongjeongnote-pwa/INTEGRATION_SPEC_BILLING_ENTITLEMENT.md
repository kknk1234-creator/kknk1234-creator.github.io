# 공정노트 PWA ↔ 결제·이용권 연동 규격서 (Billing & Entitlement Integration Spec)

- 버전: 1.0 (2026-12-25)
- 대상: 공정노트 모바일 견적서 PWA v2 (`work/gongjeongnote-pwa/`, 정적 GitHub Pages 배포본)
- 협의 상대: 결제·정산 담당(클로드 측) — **결제·정산 로직은 중복 개발하지 않는다.**
  - 결제 수단·청구·영수증·환불·정산·세금계산서: **결제 측 담당**
  - 승인된 이용권 상태를 받아 앱 권한(PRO 6종)으로 반영: **이 앱(PWA) 담당**
  - 이 앱은 카드번호 등 결제 정보를 받지 않고, 자체 결제 서버를 갖지 않는다.
- 구현 파일: `js/entitlement.js` (상태 머신·멱등성·자동 만료), `js/account.js` (계정·SyncAdapter), `js/backup.js` (백업·복구)
- 무료 배포 제약: 현재 정적 호스팅에는 서버 API가 없다. 결제 측 서버가 아래 API를 제공하고, 앱은 `GET /api/entitlement/me` 결과를 반영하거나(운영) 검수용 시뮬레이터로 같은 페이로드를 로컬 적용한다(현재 기본).

---

## 1. 이용권 상태 머신

### 1.1 표준 상태 5종

| 상태 | 의미 | PRO 6종 권한 | 무료 3건 초과 저장본 |
|---|---|---|---|
| `free` | 무료 이용 | 없음 (미리보기 + 잠금) | 읽기 전용 보존 (삭제 없음) |
| `pro_active` | PRO 활성 (결제 승인·갱신 성공) | 있음 | 해당 없음 (무제한 편집) |
| `pro_past_due` | 결제 미납 — 유예기간(기본 7일) | 유예기간 내 있음 | 유예 종료 시 `pro_expired` 규칙 적용 |
| `pro_refunded` | 환불 완료 | 없음 (즉시 회수) | 읽기 전용 보존 |
| `pro_expired` | 기간 만료 (자동 강등 포함) | 없음 (즉시 회수) | 읽기 전용 보존 |

- "PRO 권한 있음" = `status === 'pro_active'` 또는 (`status === 'pro_past_due'` 이고 `now < grace_ends_at`).
- 상태 저장: 기기 내 `localStorage['gjn.pwa.v1.entitlement']` (계정과 무관한 기기 단위 이용권 + `user_id` 기록).

### 1.2 전이표

| 현재 상태 | 트리거(이벤트/조건) | 다음 상태 | 비고 |
|---|---|---|---|
| any | `payment.approved` / `subscription.renewed` → `status: pro_active` | `pro_active` | `period_start`·`period_end` 설정, `grace_ends_at` 해제 |
| `pro_active` / `pro_past_due` | `payment.failed` → `status: pro_past_due` | `pro_past_due` | `grace_ends_at = now + 7일` (페이로드에 있으면 그 값) |
| `pro_past_due` | `pro_active` 이벤트(재결제 성공) | `pro_active` | 유예 해제 |
| any | `refund.completed` → `status: pro_refunded` | `pro_refunded` | 즉시 권한 회수 |
| `pro_active` | `now >= period_end` (자동, 클라이언트 `tick()`) | `pro_expired` | 앱 시작 시·30초 주기·탭 복귀 시 확인 |
| `pro_past_due` | `now >= grace_ends_at` (자동) | `pro_expired` | 유예 종료 |
| any | `subscription.expired` → `status: pro_expired` | `pro_expired` | 즉시 권한 회수 |
| any | `entitlement.reset` → `status: free` | `free` | 관리/검수용 초기화 |

- `pro_refunded`, `pro_expired` 에서 다시 PRO가 되려면 새 `pro_active` 이벤트가 필요하다.

### 1.3 권한 회수 시 데이터 규칙 (필수)

1. 저장된 견적서는 **절대 삭제하지 않는다.**
2. 무료 상태에서는 저장 순서(index) 0~2의 3건만 편집·복제할 수 있고, **index ≥ 3의 4건 이상 저장본은 읽기 전용으로 보존**한다.
   - 허용: 고객용 미리보기·PDF 출력·텍스트 공유·삭제(사용자가 직접 비울 때만).
   - 차단: 편집, 복제, 새 견적 추가(이미 3건 이상일 때).
3. PRO 도구가 만든 데이터(원가 입력값 `quote.cost`, 계약 조건 `quote.contract`, 사업자 브랜드 `brand`, 고객·현장 `customers`, 공정사진 IndexedDB `photos`, 발급 기록 `docs`)는 회수 시 **삭제하지 않는다.** 적용만 중단한다(브랜드는 무료 견적서에 적용되지 않고 저장본은 유지, 재활성 시 자동 재적용).
4. 구현: `ENT.accessForIndex(index, 3) → 'edit' | 'readonly'`, 앱 내 `isQuoteLocked(id)`.

---

## 2. 표준 웹훅 페이로드

결제 측 → 앱(또는 앱에 상태를 전달하는 게이트웨이)으로 보내는 단일 JSON 형식. 이벤트 종류와 무관하게 같은 봉투를 쓴다.

```json
{
  "event_id": "evt_20261225_0001",
  "type": "payment.approved",
  "user_id": "usr_8f2c1a",
  "plan": "pro_monthly",
  "status": "pro_active",
  "period_start": "2026-12-25T00:00:00.000Z",
  "period_end": "2027-01-24T00:00:00.000Z",
  "grace_ends_at": null,
  "occurred_at": "2026-12-25T00:00:05.000Z",
  "amount": { "currency": "KRW", "gross": 9900, "tax": 900 },
  "payment_id": "pay_...",
  "signature": "sha256=<hex>"
}
```

### 2.1 필드

| 필드 | 필수 | 설명 |
|---|---|---|
| `event_id` | ✔ | **멱등성 키.** 같은 `event_id`는 한 번만 적용된다(재전송·중복 수신 무시). 게이트웨이/결제 측이 생성·보관. |
| `type` | ✔ | `payment.approved` · `subscription.renewed` · `payment.failed` · `refund.completed` · `subscription.expired` · `entitlement.reset` |
| `user_id` | ✔ | 결제 측 사용자 ID (앱 계정과의 매핑은 결제 측 또는 `account` 어댑터가 관리) |
| `plan` | ✔ | `pro_monthly` · `pro_yearly` (확장 가능) |
| `status` | ✔ | 적용할 표준 상태: `free` / `pro_active` / `pro_past_due` / `pro_refunded` / `pro_expired` — 상태 머신의 단일 진실 값 |
| `period_start` | `pro_active` 시 ✔ | ISO-8601 UTC |
| `period_end` | `pro_active` 시 ✔ | ISO-8601 UTC. 지나면 자동 `pro_expired` |
| `grace_ends_at` | 선택 | `pro_past_due` 유예 종료 시각. 없으면 `period_end + 7일` 또는 `now + 7일` |
| `occurred_at` | 선택 | 결제 측 이벤트 발생 시각 (표시·감사용) |
| `amount` | 선택 | 표시·영수증 연계용. **앱은 정산 계산을 하지 않는다.** |
| `payment_id` | 선택 | 결제 측 추적 ID |
| `signature` | ✔ (서버 검증) | 아래 3장 서명 규칙 |

### 2.2 이벤트 타입 ↔ status 매핑

| type | status | 의미 |
|---|---|---|
| `payment.approved` | `pro_active` | 최초 결제 승인 → PRO 자동 활성 |
| `subscription.renewed` | `pro_active` | 갱신 성공 → 기간 연장 |
| `payment.failed` | `pro_past_due` | 갱신 실패 → 유예기간 |
| `refund.completed` | `pro_refunded` | 환불 완료 → 즉시 회수 |
| `subscription.expired` | `pro_expired` | 기간 만료 → 즉시 회수 |
| `entitlement.reset` | `free` | 관리자/검수 초기화 |

### 2.3 멱등성·순서

- 앱은 처리한 `event_id` 를 `entitlement.processed` 맵에 최대 200건 보관한다. 같은 `event_id` 재수신 시 `{ applied: false, duplicate: true }` 를 반환하고 상태를 바꾸지 않는다.
- 이벤트는 `occurred_at` 기준으로 늦게 도착할 수 있다. `status` 값을 단일 진실로 적용하므로 순서가 뒤바뀌어도 마지막 도착 이벤트가 상태를 결정한다(결제 측이 필요 시 재전송으로 보정).
- `status` 가 표준 상태가 아니면 적용하지 않고 오류를 반환한다: `{ applied: false, error: "status 값이 표준 상태가 아닙니다" }`.

---

## 3. 서명 (HMAC-SHA256)

- 헤더(권장):

```
X-GJN-Signature: sha256=<hex>
X-GJN-Timestamp: <unix seconds>
X-GJN-Event-Id: <event_id>
```

- 서명 대상 문자열: `timestamp + "." + rawBody` (rawBody = 전송한 JSON 원문 바이트 그대로)
- 알고리즘: `HMAC-SHA256(shared_secret, stringToSign)` → 소문자 hex, `sha256=` 접두어
- 수신 측(서버/게이트웨이)은 **원문 바이트**로 검증하고, 타임스탬프가 5분 이상 벗어나면 거부한다(재전송 공격 방지).
- 공유 비밀(`shared_secret`)은 결제 측 ↔ 서버 간 보관이며 앱 번들·저장소에 넣지 않는다.
- 이 규칙의 클라이언트 재현 함수(검수용): `GJN_ENTITLEMENT.computeSignature(secret, timestamp, rawBody)` · `verifySignature(secret, timestamp, rawBody, signature)` (Web Crypto HMAC-SHA256, 상수 시간 비교).
- 서명 검증은 신뢰 경계(서버·게이트웨이)에서 수행한다. 정적 PWA는 서명된 상태 전달(또는 `GET /api/entitlement/me` 응답)만 받는다.

---

## 4. API 스키마

### 4.1 `POST /api/entitlement/webhook`

결제 측 → 서비스. 요청 본문은 2장 표준 웹훅 페이로드(raw JSON). 헤더에 3장 서명.

**요청**

```
POST /api/entitlement/webhook
Content-Type: application/json
X-GJN-Signature: sha256=<hex>
X-GJN-Timestamp: 1798156800

{ "event_id": "evt_...", "type": "payment.approved", "user_id": "usr_...", ... }
```

**응답 200**

```json
{
  "ok": true,
  "applied": true,
  "duplicate": false,
  "event_id": "evt_...",
  "entitlement": {
    "user_id": "usr_8f2c1a",
    "status": "pro_active",
    "plan": "pro_monthly",
    "period_start": "2026-12-25T00:00:00.000Z",
    "period_end": "2027-01-24T00:00:00.000Z",
    "grace_ends_at": null,
    "updated_at": "2026-12-25T00:00:06.000Z"
  }
}
```

**응답 200 (중복 이벤트)**

```json
{ "ok": true, "applied": false, "duplicate": true, "event_id": "evt_...", "entitlement": { "...": "현재 상태 그대로" } }
```

**오류**

| HTTP | 본문 | 원인 |
|---|---|---|
| 400 | `{ "ok": false, "error": "event_id 누락" }` | 필수 필드 누락 |
| 400 | `{ "ok": false, "error": "status 값이 표준 상태가 아닙니다" }` | 비표준 상태 |
| 401 | `{ "ok": false, "error": "invalid signature" }` | 서명 불일치·타임스탬프 만료 |
| 422 | `{ "ok": false, "error": "unknown event type" }` | 미지원 type |
| 500 | `{ "ok": false, "error": "..." }` | 서버 오류 — 결제 측 재시도(같은 event_id) |

- 클라이언트 적용 함수(동일 시맨틱): `GJN_ENTITLEMENT.handleWebhook(payload)` → `{ applied, duplicate, error?, state }`

### 4.2 `GET /api/entitlement/me`

앱(또는 로그인 세션) → 조회. 인증: 앱 세션 토큰(Authorization: Bearer …) 또는 계정 이메일/사용자 ID 매핑.

**요청**

```
GET /api/entitlement/me
Authorization: Bearer <session_token>
```

**응답 200**

```json
{
  "user_id": "usr_8f2c1a",
  "status": "pro_active",
  "plan": "pro_monthly",
  "period_start": "2026-12-25T00:00:00.000Z",
  "period_end": "2027-01-24T00:00:00.000Z",
  "grace_ends_at": null,
  "updated_at": "2026-12-25T00:00:06.000Z",
  "last_event_id": "evt_20261225_0001"
}
```

- 앱은 응답의 `status`·기간을 로컬 이용권에 반영한다(오프라인일 때는 로컬 저장값과 자동 만료 규칙 사용).
- 결제 미납(`pro_past_due`)이면 앱은 유예기간 종료 시각을 표시하고, 종료 시 자동으로 `pro_expired` 로 강등한다.
- 401이면 무료(`free`)로 간주하되 기존 저장 데이터는 그대로 둔다(읽기 전용 보존 규칙).

### 4.3 (선택) `POST /api/entitlement/sync`

앱 → 서버로 로컬에 마지막으로 본 `last_event_id` 를 보내 누락 이벤트가 있으면 `GET /me` 재조회를 유도. 정적 배포 단계에서는 미사용.

---

## 5. 앱 내 동작 (구현 완료 · `js/entitlement.js`, `js/app.js`)

1. 앱 시작·30초 주기·탭 복귀 시 `ENT.tick()` → `period_end`/`grace_ends_at` 경과 시 자동 강등 + 토스트 + 화면 재렌더.
2. PRO 활성 시 PRO 6종 화면이 잠금 미리보기 → **실제 작동 화면**으로 전환 (`data-pro-active="1"`).
3. 검수용 UI(설정 → "이용권 전환 시뮬레이터", 항상 **"검수용 · 시뮬레이션 (실결제 아님)"** 배지):
   - `검수용 데모 PRO 켜기/끄기` — 30일 데모 PRO (source `demo`, 실결제 아님)
   - `결제 승인 이벤트 시뮬` → `payment.approved` / `pro_active`
   - `갱신 실패(미납) 시뮬` → `payment.failed` / `pro_past_due` (grace 7일)
   - `환불 이벤트 시뮬` → `refund.completed` / `pro_refunded`
   - `기간 만료 시뮬` → `subscription.expired` / `pro_expired`
   - `무료로 초기화` → `entitlement.reset` / `free`
   - 시뮬레이터는 `buildSimPayload()` 로 표준 페이로드를 만들어 `handleWebhook()` 에 태운다(운영과 같은 코드 경로).
4. 무료 상태에서 4건째 저장·복제·신규 작성 → PRO 한도 모달. 저장본은 삭제하지 않는다.
5. 상태 전이는 `entitlement.transitions`(최근 20건)에 기록된다.

---

## 6. 운영 연결 시 체크리스트 (승인 후)

- [ ] 결제 측이 `POST /api/entitlement/webhook` 구현·서명 발급, 재시도는 같은 `event_id` 로.
- [ ] 앱에 로그인 세션(클라우드 계정) 연결 시 `GET /api/entitlement/me` 폴링/시작 시 조회를 `js/account.js` 어댑터에 추가.
- [ ] 가격·청구 주기·환불 정책은 결제 측 단일 소스 — 앱에 금액 하드코딩 금지.
- [ ] 테스트: 같은 `event_id` 2회 전송 → 1회만 적용 / 환불 후 접근 차단 / 만료 시각 경과 후 자동 강등 / 4건 이상 저장본 읽기 전용 유지.

---

## 7. SyncAdapter (계정·동기화 교체 규격)

기본 어댑터 `LocalAccountAdapter`(기기 내 PBKDF2 + 계정별 네임스페이스 `gjn.pwa.v1.u.<userId>.*`)가 즉시 작동한다.
무료 클라우드(Supabase / Firebase 등) 연결은 **파일 1개 교체**로 가능하도록 아래 계약을 맞춘다.

| 메서드 | 반환 | 설명 |
|---|---|---|
| `init()` | `Promise<{adapter, user}>` | 저장된 세션 복원 |
| `signUp(email, password, displayName)` | `Promise<{ok, user?, error?}>` | 회원가입 + 로그인 |
| `signIn(email, password)` | `Promise<{ok, user?, error?}>` | 로그인 |
| `signOut()` | `Promise<{ok}>` | 로그아웃 |
| `currentUser()` | `{userId, email, displayName} \| null` | 현재 세션 |
| `requestPasswordReset(email)` | `Promise<{ok, token?, expiresAt?, simulated?, error?}>` | 재설정 요청(클라우드는 메일 발송) |
| `resetPassword(email, token, newPassword)` | `Promise<{ok, error?}>` | 새 비밀번호 |
| `push(snapshot)` | `Promise<{ok}>` | 계정 데이터 업로드 |
| `pull()` | `Promise<snapshot\|null>` | 계정 데이터 내려받기 |
| `namespaceOf(userId)` | `string \| null` | 데이터 저장 네임스페이스 |

교체 절차:
1. `js/cloud-adapter.js` 를 같은 폴더에 추가하고 위 계약을 구현한 객체를 `window.GJN_SYNC_ADAPTER_OVERRIDE = CloudAccountAdapter;` 로 노출.
2. `index.html` 에서 `js/account.js` 앞에 `<script src="./js/cloud-adapter.js" defer></script>` 한 줄 추가.
3. `sw.js` `APP_SHELL` 에 파일 추가 + `CACHE_NAME` 버전 증가.
4. 외부 서비스 가입·유료 플랜 결제는 **대표 승인 전 금지**한다(현재 기본값은 0원 로컬 어댑터).

---

## 8. 보안·개인정보 메모

- 앱은 결제 정보(카드번호 등)를 수집·저장하지 않는다.
- 비밀번호는 PBKDF2-SHA256(솔트 16B, 150,000회, 256bit) 해시로만 저장하고 평문을 보관하지 않는다.
- 백업 파일은 평문 JSON 또는 AES-GCM-256(PBKDF2-SHA256 200,000회) 암호화를 선택한다. 암호화 비밀번호는 저장하지 않는다.
- 모든 데이터는 기기 내(`localStorage`·IndexedDB)에만 있고 서버 전송은 0건이다. 클라우드 동기화 도입 시 개인정보 처리 안내를 함께 갱신한다.
