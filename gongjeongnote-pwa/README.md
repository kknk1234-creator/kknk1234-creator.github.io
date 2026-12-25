# 공정노트 모바일 견적서 PWA (v2)

공정노트 프로젝트의 상품 구조를 **엑셀 파일 판매 중심 → 모바일 설치형 웹앱(PWA)** 으로 전환한 2차 버전입니다.
기존 엑셀 템플릿의 **계산식·단가마스터 41품목·견적서 양식**을 그대로 재활용했고, 안드로이드 스마트폰(390×844) 사용성 우선으로 만들었습니다.
**추가 비용 0원** · 외부 유료 API/CDN 0건 · **서버 전송 0건** · 데이터는 기기 내(`localStorage` · `IndexedDB`)에만 저장됩니다.

## v1 → v2 변경 요약

| 영역 | v1 (비공개 미리보기) | v2 |
|---|---|---|
| PRO 6종 | 미리보기 + 잠금만 | **이용권 PRO 활성 시 6종 전부 실제 저장·편집·출력·다운로드** (무료는 미리보기+잠금 유지) |
| 계정 | 없음 | **회원가입·로그인·로그아웃·비밀번호 재설정** (`LocalAccountAdapter` · Web Crypto PBKDF2-SHA256 · 기기 내 다중 계정 분리) + `SyncAdapter` 교체 규격 |
| 백업·기기 변경 | JSON 백업(잠금 미리보기) | **`.gongjeong.json` 전체 백업 내려받기(평문 / AES-GCM 암호화) → 다른 기기에서 불러오기(병합/덮어쓰기 · 검증 · schema 1→2 마이그레이션)** |
| 이용권 | 없음 | **상태 머신** `free / pro_active / pro_past_due / pro_refunded / pro_expired` · `event_id` 멱등성 · HMAC-SHA256 서명 · 자동 만료 강등 · 검수용 시뮬레이터 |
| 견적 UX | 4탭 | 첫 화면 **`3분 빠른 견적 시작`** 프리셋 원탭 · 작성 **진행 단계(1.현장→2.품목→3.고객 공유)** · 하단 고정 **`고객 공유 · PDF`** CTA · 5탭(설정 추가) |
| 회수 보호 | — | PRO 환불·만료 시 **4건 이상 저장본을 삭제하지 않고 읽기 전용 보존** · 브랜드 저장본 유지(적용만 해제) |
| 배포 | 로컬/Pickle 미리보기 | **GitHub Pages HTTPS**(서브패스 상대 경로) · 설치형 PWA |

## 파일 구조

```
work/gongjeongnote-pwa/
├─ index.html                          앱 셸 (상단 앱바 + 5개 뷰 + 하단 탭바 5개 + 계약서/보증서 인쇄용 #print-doc)
├─ manifest.webmanifest                PWA 매니페스트 (상대 경로 · standalone · 아이콘 192/512/maskable · 바로가기)
├─ sw.js                               서비스 워커 (앱 셸 16파일 캐시 · 오프라인 · 동일 출처만, CACHE_NAME v2)
├─ css/styles.css                      모바일 우선 스타일 + A4 인쇄 스타일(@media print · 계약서/보증서 인쇄)
├─ js/master-data.js                   단가마스터 41품목 · 15공종 (build_xlsx.py MASTER_ITEMS 자동 추출)
├─ js/calc.js                          계산식 (엑셀 수식 재현 · 1원 단위 통일)
├─ js/store.js                         저장소: 계정별 네임스페이스(localStorage) + 공정사진 IndexedDB('photos')
├─ js/entitlement.js                   이용권 상태 머신(free/pro_active/pro_past_due/pro_refunded/pro_expired) · 멱등성 · HMAC · 자동 만료 · 읽기 전용 규칙
├─ js/account.js                       SyncAdapter 계약 + LocalAccountAdapter (PBKDF2 회원가입/로그인/재설정)
├─ js/backup.js                        전체 백업(.gongjeong.json) · AES-GCM 암호화 · 검증 · 마이그레이션 · 병합/덮어쓰기
├─ js/app.js                           화면·상태·이벤트 (Vanilla JS)
├─ INTEGRATION_SPEC_BILLING_ENTITLEMENT.md   결제·이용권 연동 규격서(웹훅 페이로드·API·서명·상태 머신·SyncAdapter)
├─ icons/                              icon-192.png · icon-512.png · icon-maskable.png · icon.svg
├─ tools/extract_master.py · make_icons.py   재현용
├─ tests/e2e_test.py                   v1 회귀 E2E 197 checks
├─ tests/e2e_test_v2.py                v2 E2E 301 checks (3분 견적 시간 측정 포함)
├─ tests/live_verify.py                배포된 HTTPS 라이브 검증(manifest·SW·오프라인·설치 가능성·오류 0)
└─ screenshots/                        01~18 화면 · 계약서/보증서 PDF
```

## 핵심 기능

### 무료 (전부 실제 작동)
1. **3분 빠른 견적 시작** — 첫 화면 상단 프리셋 원탭(욕실 단품 교체 / 욕실 전체 600각 / 주방·타일) → 품목 자동 채움 → 현장명 입력 → 수량·부가세 수정 → **`고객 공유 · PDF`** 원탭으로 저장+공유 화면까지. (E2E 실측: **5스텝 · 1.62초**)
2. **견적서 작성·수정** — 현장·고객·주소·유효기간·기업이윤·지급 비율·특이사항·내부 메모, 공종·품목(단가마스터 41품목) 선택·검색·직접 품목·순서·메모·직접 단가 오버라이드.
3. **자동계산** — A 직접공사비 · B 기업이윤 · C 공급가액 · D 부가세(별도/포함/미적용) · E 총 청구금액 · 지급 회차(35/55/0/10, 잔금 1원 보정).
4. **고객용 PDF·공유** — 원가·이윤·내부 메모가 없는 A4 견적서(`window.print()`) + 텍스트 공유/복사.
5. **저장 3건** — 4건째 신규·복제는 PRO 한도 모달. **계정 · 백업 · 복구**는 무료로 즉시 사용.

### PRO 6종 (이용권 활성 시 실제 작동 · 무료는 미리보기+잠금)

| # | 기능 | 실제 작동 내용 |
|---|---|---|
| 01 | 무제한 저장 | 3건 한도 해제 · 첫 화면 검색(현장·고객·전화·주소)·부가세 필터·최신/금액/현장명 정렬 · 복제 · 삭제 · 백업 |
| 02 | 원가·순이익 분석 | 기본 원가율(%)·간접비·품목별 원가율/단위원가 입력 → 총원가·순이익·마진율·손익분기 공급가액·손익분기 이윤율 자동 계산 · 공종별 매출/원가 막대 차트 · **CSV 내보내기(UTF-8 BOM)** · 견적에 저장되고 고객용 PDF에는 미노출 |
| 03 | 공종별 자동 견적 | 욕실 단품 / 욕실 전체(600×600 포세린) / 주방·타일 / 부분 인테리어 · 면적 ㎡↔평 양방향 입력 · 도기·수전 옵션 · **이 프리셋으로 새 견적 만들기** |
| 04 | 계약서·하자보증서 | 현재 견적 고객명·현장·금액·지급일정 자동 바인딩 · 공사기간·특약 입력 · **단품·부분공사 표준계약서 요약본(6개 조항)** + **하자보증서(방수 3년 · 그 외 시공 2년 · 제품 본체 제조사 A/S)** · A4 PDF 인쇄(`window.print()`) · 텍스트 공유 · 발급 기록 저장 |
| 05 | 고객·현장·공정사진 | 고객/현장 등록·상태(상담/실측/시공중/완료) · 시공 전/중/후 사진 첨부(최대 900px 리사이즈 → **IndexedDB 저장 · 서버 전송 0건**) · 크게 보기 · 삭제 · 현장 삭제 시 사진 동반 정리 |
| 06 | 업체 로고·브랜드 | 상호·대표자·사업자번호·연락처·주소·입금계좌·이메일·대표 컬러·로고 업로드(최대 320px DataURL) → **고객용 견적서·계약서·하자보증서 헤더에 실시간 적용·영속 저장** |

## 계정 · 백업 · 기기 변경 (0원)

- **계정**: 이메일·비밀번호 회원가입/로그인/로그아웃/비밀번호 재설정. 기본 어댑터 `LocalAccountAdapter`는 Web Crypto **PBKDF2-SHA256(솔트 16B · 150,000회)** 해시만 저장하고, `gjn.pwa.v1.u.<userId>.*` 네임스페이스로 **기기 내 다중 계정 데이터를 분리**합니다. 재설정은 이메일 발송 서버가 없어 기기 내 6자리 코드(10분 유효)를 화면에 표시(검수용)합니다.
- **클라우드 교체**: `js/account.js`의 `SyncAdapter` 계약(`init/signUp/signIn/signOut/currentUser/requestPasswordReset/resetPassword/push/pull/namespaceOf`)을 구현한 파일 1개를 추가하면 Supabase/Firebase 등 무료 Auth·DB로 교체됩니다(외부 서비스 가입은 대표 승인 전 미진행 · 규격서 7장).
- **백업 파일**: `공정노트백업_YYYYMMDD.gongjeong.json`
  - 평문 JSON 또는 **비밀번호 AES-GCM-256**(PBKDF2-SHA256 200,000회 · salt 16B · iv 12B)
  - 견적·브랜드·고객/현장·계약 발급 기록·공정사진을 한 파일로.
- **복구**: `<input type="file">`(안드로이드 파일 선택기) → 유효성 검증 → schema 1→2 마이그레이션 → 확인 모달 → **병합**(기존 유지 + 없는 것 추가/최신 갱신) 또는 **덮어쓰기**(교체).

## 이용권 상태 머신 · 결제 연동

- 상태: `free` / `pro_active` / `pro_past_due`(유예 7일) / `pro_refunded` / `pro_expired`
- 표준 웹훅: `{ event_id, type, user_id, plan, status, period_start, period_end, grace_ends_at?, signature }` — `event_id` 멱등성, `HMAC-SHA256(secret, timestamp + "." + rawBody)`
- API: `POST /api/entitlement/webhook`, `GET /api/entitlement/me` — **결제·정산은 결제 측(클로드 협의) 담당, 이 앱은 중복 구현하지 않음**
- 승인 → PRO 자동 활성 / 환불·만료 → 즉시 회수 + **무료 3건 초과 저장본은 삭제 없이 읽기 전용 보존**
- 자동 강등: 앱 시작 · 30초 주기 · 탭 복귀 시 `period_end`/`grace_ends_at` 경과 확인
- **검수용 시뮬레이터**(설정 → 이용권 전환 시뮬레이터, `검수용 · 시뮬레이션 (실결제 아님)` 배지): 검수용 데모 PRO 토글 · 결제 승인 · 갱신 실패 · 환불 · 기간 만료 · 무료 초기화
- 상세 규격: `INTEGRATION_SPEC_BILLING_ENTITLEMENT.md`

## 계산 규칙 (기존 엑셀과 동일 · 1원 단위 통일)

```
적용 단가 = 직접 입력 단가가 비어 있으면 기준 단가, 값이 있으면 직접 입력 단가
줄 공급가액 = ROUND(수량 × 적용 단가, 0)
A 직접공사비 = 공종 소계 합계
B 기업이윤 = ROUND(A × 이윤율, 0)            (입력 0~30%)
C 공급가액 합계 = A + B
D 부가가치세 · 별도 ROUND(C×10%) / 포함 C − ROUND(C÷1.1) / 미적용 0
E 총 청구금액 = C + D
지급 회차 · 계약금/1차/2차 = ROUND(E×비율), 잔금 = E − 앞 회차 합계 (1원 보정)
```

- 무료 체험판 시뮬레이션과 동일: A 1,626,000 · B 162,600 · C 1,788,600 · D 178,860 · E 1,967,460 · 회차 688,611 / 1,082,103 / 0 / 196,746.

## 실행 · 배포 · 설치

```bash
cd work/gongjeongnote-pwa && python3 -m http.server 8080
# → http://localhost:8080/index.html  (크롬 → 주소창 설치 아이콘 / ⋮ → 앱 설치)
```

- **HTTPS 배포(GitHub Pages)**: 이 폴더의 정적 파일(index.html·manifest.webmanifest·sw.js·css·js·icons·문서)만 공개 저장소에 올려 Pages를 켜면 됩니다. 모든 경로가 상대 경로(`./`)라서 서브패스(`/gongjeongnote-pwa/`)에서도 manifest·sw·아이콘·스크립트가 그대로 로드됩니다. (테스트·스크린샷은 배포 대상에서 제외)
- 안드로이드 크롬에서 HTTPS 주소를 열면 상단 **앱 설치** 버튼(`beforeinstallprompt`) 또는 ⋮ → **앱 설치/홈 화면에 추가**로 설치됩니다. 설치 후에는 오프라인에서도 실행됩니다.
- 특허 출원 전 비공개 대상인 현장기록 앱(`gongjeong-note-v4`) 코드·특허 내용은 이 앱에 포함하지 않았습니다(견적서 PWA 순수 정적 파일만).

## 검증

```bash
# v1 회귀 (197 checks)
LD_LIBRARY_PATH=/workspace/work/chrome-libs:/workspace/.bin/chromelibs python3 tests/e2e_test.py
# v2 전체 (301 checks)
LD_LIBRARY_PATH=/workspace/work/chrome-libs:/workspace/.bin/chromelibs python3 tests/e2e_test_v2.py
# 배포된 HTTPS 라이브 검증 (URL 인자)
LD_LIBRARY_PATH=/workspace/work/chrome-libs:/workspace/.bin/chromelibs python3 tests/live_verify.py <배포 URL>
```

- **v1 회귀 E2E 197 checks PASS** (390×844 · 2x)
- **v2 E2E 301 checks PASS** — 정적(외부 전송 0 · 개인정보 0 · 규격서 토큰) / 3분 견적(5스텝 · 1.62초) / 계정(PBKDF2·다중 계정 분리·재설정) / 백업(평문·AES-GCM·병합·덮어쓰기·검증·마이그레이션·다른 기기 컨텍스트 복구) / 이용권(상태 전이·멱등성·HMAC·자동 만료) / PRO 6종 실제 작동(독립 Python 계산과 1원 일치·CSV 일치·PDF 텍스트 검증) / 회수 시 읽기 전용 보존 / 콘솔·JS·HTTP 오류 0 / 가로 넘침 0
- 라이브 HTTPS: HTTP 200 · HTTPS · manifest 200/파싱 · SW 등록·controller · 오프라인 새로고침 · 설치 가능성(Chromium installability) · 오류 0 · 넘침 0 → `tests/live_verify.py` 결과 참고

## 알려진 한계

- 단가는 기존 엑셀 단가마스터의 **가상 예시 단가**이며 실제 시장 가격을 보증하지 않습니다.
- 계정은 기기 내 로컬 계정(서버 없음 · 0원 원칙)이라 클라우드 로그인·자동 동기화는 아직 없습니다. 기기 이전은 백업 파일로 하며, 무료 클라우드 Auth/DB 연결은 대표 승인 후 `SyncAdapter` 파일 1개 교체로 가능합니다.
- 비밀번호 재설정 코드는 이메일 발송 서버 미연결로 기기 화면에 표시됩니다(검수용). 클라우드 어댑터에서는 메일 발송으로 대체됩니다.
- 계약서·하자보증서는 견적서 기반 **자동 작성 표준 요약본**이며 법률 자문이 아닙니다. 세부 조항은 정식 계약서로 보완하세요.
- 결제·정산은 이 앱에 포함되지 않습니다(규격서만 제공 · 검수용 시뮬레이터는 실결제 아님).
