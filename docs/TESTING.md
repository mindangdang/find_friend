# 테스트 실행과 결과 확인

[설치와 실행](../README.md#설치와-실행)을 마친 뒤 프로젝트 루트에서 실행합니다. 직접 눌러 보는 절차는 [동네친구 체험 시나리오](SCENARIOS.md)에 있습니다.

## V13 친구 동반 소셜링

| 검사 | 실행과 확인 방법 |
| --- | --- |
| 조건과 권한 | `npm run test:db -- socialing`에서 초대 링크 경합, 최신 양쪽 동의, 실제 날짜 교집합, 세 가지 구성, 소개 공개 범위, 첫 활동 동의, 혜택 발급·사용 동시성 결과를 확인합니다. 파일럿 집계는 MFA, 미성숙 기간 제외, 새 상대와의 재만남, 재신청을 검사합니다. |
| 매칭 처리량 | `DONGNE_MATCH_SAMPLES=5 npm run test:benchmark -- socialing 10 30 100`으로 같은 합성 참가자를 각 버전의 매칭에 넣습니다. 제안 대상 수, 중앙값·p95, 필수 조건을 위반한 제안 수를 확인합니다. |
| 모바일 흐름 | `DONGNE_E2E_SCREENSHOTS=1 npm run test:e2e -- socialing`에서 360·390px와 밝고 어두운 테마로 공개 랜딩, 초대, 매칭, 대화, 일상 공유, 첫 활동을 확인합니다. 결과 화면은 `screenshots/local/socialing/`에 저장됩니다. |
| 기존 관계·참석 | `npm run test:e2e -- friend-group-engagement friend-group-activation joint-enrollment contact-privacy friend-groups`로 호감 수락과 개인 대화, 사람·활동에서 시작한 공동 참여, GPS·반환, 차단을 확인합니다. |
| 전체 회귀와 업그레이드 | `npm run test:db`, `node scripts/test-suites.mjs upgrade`를 실행합니다. V12.3까지 이전 DB의 행 보존과 같은 마이그레이션 재적용 0건을 확인합니다. |
| 앱·AI | `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:structure`, `npm run test:ai-gateway`. `frontend`에서 `npx expo export --platform all`을 실행해 세 플랫폼의 번들을 확인합니다. |

합성 계정과 DB 시계만 사용합니다. 실제 가입 제공자나 매장, 위치 장비, 운영 결제 확인은 [혜택 운영 안내](PARTNER_BENEFITS_RUNBOOK.md)와 파일럿 게이트에서 별도로 기록합니다.

## V12.1 릴리스 검증

Node 24의 클린 설치에서 검증합니다. DB와 브라우저 테스트는 가상 계정과 임시 Supabase를 만들고 자동으로 정리합니다.

| 검사 | 실행 | 결과 확인 |
| --- | --- | --- |
| 품질·빌드 | `npm ci`, `npm run lint`, `npm run typecheck`, `npm run test:structure`, `npm test`, `npm run test:design`. `frontend`에서 `npx expo-doctor`, `npx expo export --platform all` | 종료 코드 0, Doctor 성공 수, 웹·iOS·Android 출력 |
| 권한과 사진 | `DONGNE_SECURITY_INVENTORY=1 npm run test:db -- release-security` | RLS·ACL·발행 인벤토리, MFA 미완료 세션·타 계정·직접 본문 조회 실패, 허용 세션 성공 |
| 보증금·위치·집계 | `npm run test:db -- pilot-readiness friend-group-activation` | 승인·중단, 공급자 확인, 전액 반환, 워커 재시도, GPS·point, 집계 분모와 공유 AI 예산의 PASS |
| 업그레이드 | `node scripts/test-suites.mjs upgrade` | 각 기준 버전별 적용 수, 보존 테이블, 두 번째 적용 0과 PASS |
| 전체 사용자 경로 | `npm run test:db`, `npm run test:e2e` | 각 스위트의 PASS. 채팅·투표·첫 활동·신고·차단·프로그램 결제·공동 참여 포함 |
| 운영 웹·오류 | `npm run test:e2e:pilot-web` | HTTPS 설정과 화면 복귀, 소스맵 배포 제외, AI 없이 수동 흐름, Sentry 합성 수집·전송 장애 |
| Edge·AI | [CI 명령](../.github/workflows/checks.yml)의 Deno check/test와 `npm run test:ai-gateway` | 서명 검증과 로그 필터, 타임아웃과 AI OFF 및 테스트 결과 |
| 실제 공급자·기기 | [게이트 B~D](V12.1_RELEASE_CHECKLIST.md) | 담당자가 SHA와 Sandbox·실거래·실기기·경보·복구 증빙을 승인 |

## V12 파일럿

| 확인 범위 | 실행 | 결과 확인 |
| --- | --- | --- |
| 인증·가입·사진 | `npm run test:db -- pilot-readiness`, `node --test frontend/tests/integration/pilot-providers.test.mjs` | 격리 DB에서 약관 버전, 운영자 MFA, 인증 시도 소유자, 성인·중복 번호·번호 변경, 사진 승인과 접근, 매칭 상태 조회, Apple 이메일 수신 철회를 검사합니다. Node 검사는 공급자 응답과 서명 클레임 형식을 확인합니다. |
| 4인 활성화와 결제·참석 | `npm run test:db -- friend-group-activation`, `node --test frontend/tests/integration/portone-payment.test.mjs` | 이동 범위를 벗어나거나 비활성인 장소, 그룹·2인 약속의 예치 원장, 중복·지연 웹훅, 미납 안내 중복 방지, 취소, GPS·참석 포인트 및 반환을 확인합니다. 공급자 응답은 합성 입력을 사용합니다. |
| 기존 데이터 | `node scripts/test-suites.mjs upgrade` | V10~V11.3의 신청·수납·참석·채팅·포인트를 비교합니다. 같은 마이그레이션의 재적용이 0건인지 확인합니다. |
| 공개 HTTPS와 AI OFF | `npm run test:e2e:pilot-web` | 운영용 빌드를 합성 HTTPS에서 엽니다. Chromium에서 공개 탐색, OAuth 취소 후 복귀와 URL 정리, 개발 로그인 비노출, AI 경로 제한과 수동 활동 의향 저장을 확인합니다. CSP 위반, 콘솔 오류, 예상하지 않은 외부 요청이 있으면 실패합니다. |
| 원격 추론 및 로컬 Gemma | `npm run test:ai-gateway`, 로컬 모델 기동 후 `npm run test:ai:live` | 합성 공급자로 승인된 스테이징 Origin·사용자 권한, 문맥 한도, 요청 예산, 구조화 출력과 스트리밍을 검사합니다. 실제 Gemma 검사는 로컬 모델을 사용합니다. |
| 공급자와 실기기 | [공급자 설정](PROVIDER_SETUP.md), [4인 알파](PILOT_RUNBOOK.md#4인-알파-진행) | Sandbox에서 결제·취소·전액 반환을 확인하고 iOS Safari와 Android Chrome에서 OAuth·PASS·PG 복귀, 카메라, GPS, 브라우저 종료 뒤 알림 및 재접속을 확인합니다. 결과는 [출시 체크리스트](V12_RELEASE_CHECKLIST.md)에 기록합니다. |

## V11.3 그룹 활성화와 첫 만남

| 할 일 | 실행 | 결과 확인 |
| --- | --- | --- |
| 매칭·권한·후보 교체 | `npm run test:db -- friend-group-activation` | 정확히 네 명, 기존 수락·마감 유지, 순서대로 소개 확인, 공개 철회, 개인 대화 유지, 파일럿 집계의 가상 계정 제외를 검사합니다. |
| 첫 활동·개인 예치 | `npm run test:db -- friend-groups` | 공통 시간 후보 세 개, 투표 및 정족수, 2인 활동, 중복 예치, 위치 오류, 반환·취소·이의 처리와 기존 원장을 검증합니다. 반환 쓰기에 실패했을 때 체크인이 롤백되고 같은 요청을 재시도할 수 있는지 확인합니다. |
| 모바일 브라우저 | `npm run test:e2e -- friend-group-activation friend-groups` | 거절 뒤 후보 교체와 마감 후 재대기, 4인 소개·채팅·투표, 2인 활동, 개별 예치·GPS·전액 반환, 이전 그룹과 포인트를 확인합니다. 소개 중 신고·차단, 탈퇴·공개 철회와 직접 링크, 반환 실패 후 재시도, 약속 취소, 체크인 마감 후 이의제기도 확인합니다. |
| 공동 프로그램 | `npm run test:e2e -- program-enrollment joint-enrollment` | 그룹별 공유와 개별 신청, 운영자 참석, 공동 참석자 검색, 후속 반 수납·환불 및 공동 참여 제안에 대한 응답을 확인합니다. |
| 업그레이드 | `node scripts/test-suites.mjs upgrade --plans` | 이전 버전의 기존 열·행을 비교하고 두 번째 적용이 0건인지 확인합니다. |
| 매칭 성능 비교 | `DONGNE_MATCH_BASE_REF=c48fd6aad50385c7504e8ee5c9dbc79747a1faa5 npm run test:benchmark -- friend-groups` | 같은 합성 풀에서 제안 인원·비율, 그룹 크기, 최저·평균 적합도, 필수 조건 위반 및 p50/p95를 비교합니다. 포트가 겹치는 DB 검사와 순서대로 실행합니다. |
| 체험·AI | `npm run demo -- --ai`, 별도 터미널에서 `npm run test:ai:live` | [직접 체험](SCENARIOS.md#v113-직접-체험) 또는 [Gemma 브라우저 검사](#v111-업그레이드와-친구-그룹)로 확인합니다. |

DB와 브라우저 자동 검사는 격리 스택에서 실행하며 결과가 터미널의 `PASS` 또는 `FAIL`로 표시됩니다. [실행 결과와 파일럿 집계](V11.3_REPORT.md)

## GitHub Actions와 로컬 명령

| 잡 | 로컬 명령 | 검사 범위 |
| --- | --- | --- |
| `quality` | `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:structure`, `npm run test:design` | 프런트엔드 단위 검사, Edge Function 헬퍼, JSX 텍스트 규칙, 가져오기 경계, 라이트·다크 대비와 포커스 |
| `quality` | `npm audit --omit=dev --audit-level=high`, `cd frontend && npx expo-doctor && npx expo export --platform all` | 운영 의존성, Expo 설정, iOS·Android·웹 번들. CI에서는 Gitleaks로 Git 이력도 검사합니다. |
| `ai-gateway` | `npm run test:ai-gateway` | 모의 모델로 인증·Origin, 요청 검증, 한국어 의도 분석, 입력 한도, 스트리밍·장애·취소·동시 처리 |
| `database` | `npm run test:db` | Supabase RPC, 공개·접근 정책, 상태 전이, 결제 원장, 동시성 |
| `e2e` | `npm run test:e2e` | Expo 웹에서 Playwright Chromium으로 사용자 흐름 검증 |

CI의 `ai-gateway`는 Python 3.12와 잠긴 의존성을 사용하며 Ruff 검사와 포맷 확인도 실행합니다. [워크플로 설정](../.github/workflows/checks.yml)

## 로컬 DB와 브라우저에서 확인

DB와 브라우저 검사에는 Git, Node/npm, `psql`이 필요합니다. Chromium은 처음 한 번 설치합니다. Linux에서 시스템 라이브러리가 필요한 경우 CI처럼 `--with-deps`를 추가합니다.

```bash
npm exec --yes --package=playwright@1.65.2 -- playwright install chromium
npm run test:db
npm run test:e2e
```

각 명령은 홈 디렉터리 아래 별도의 임시 Supabase를 띄웁니다. 같은 명령 안에서 기능 검사 사이에 마이그레이션과 seed를 다시 적용하고, 검사 종료 시 임시 스택을 폐기합니다. DB는 61631~61633, 브라우저용 DB는 61641~61643, 업그레이드는 61651~61653을 사용합니다. 브라우저용 Expo는 18081에서 한 번 실행됩니다. Supabase 설정은 Git 추적 파일과 무시 목록에 없는 새 SQL·Fixture·Edge Function 소스를 복사합니다. 같은 포트를 쓰는 명령은 순서대로 실행합니다.

검사명을 생략하면 전체를 실행합니다. `--list`로 목록을 보거나 여러 이름을 지정할 수 있습니다.

```bash
npm run test:db -- --list
npm run test:e2e -- --list
npm run test:db -- meeting-proposals supplier-direct-meetings
npm run test:e2e -- meeting-intents home-navigation
```

## V10 활동 탐색과 공급

| 확인할 동작 | 실행 | 결과 확인 |
| --- | --- | --- |
| 예산·일정·생활권 | `npm run test:unit` | 무료·상한·가격 범위, 서울 시각 11시·14시의 경계, 구·동 일치, 이전 응답과 회차 수 호환을 확인합니다. |
| 공개 검색과 탐색 복귀 | `npm run test:e2e -- home-navigation program-enrollment` | 로그인 전 가격·시간 필터, 키보드로 참가자 펼치기, 상세 직접 열기와 로그인한 뒤 원래 상세 복귀를 확인합니다. |
| 별도 비용·희망 집계·친구 추천 | `npm run test:db -- community-quality` | 4명 숨김, 5명 공개, 중복 인원·알림 제외, 정오 근처 경계, 이전 데이터, 운영 권한과 비용 필드를 확인합니다. 확인된 친구와 공개한 회차가 있을 때 새 활동이 먼저 표시되는지 봅니다. |
| 신청·공개·신고·운영 권한 | `npm run test:db -- program-enrollment supplier-direct-meetings joint-enrollment activity-connections` | 독립 신청·수납·환불, 차단·동의 철회, 운영자 격리, 접근 범위별 RPC를 확인합니다. |
| 공동 참석자 검색과 후속 행동 | `npm run test:e2e -- joint-enrollment program-enrollment` 및 `npm run test:ai-gateway` | Chromium에서 검색과 공동 신청 경로를 확인합니다. Gateway 단위 검사에서 모델 사용 불가·취소·요청 검증을 확인합니다. |

DB와 Chromium 명령은 격리 서버를 시작합니다. 서버를 켜지 않는 검증에서는 `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:structure`, `npm run test:design`과 `npm run test:ai-gateway`로 코드와 모의 응답을 확인할 수 있습니다. 전체 `npm test`의 데모 잠금 검사는 임시 TCP 포트를 엽니다. [서버를 쓰지 않고 확인한 결과](V10_REPORT.md#e-테스트와-성능)

## V9.3 활동 흐름과 데모

| 확인할 동작 | 실행 | 결과 확인 |
| --- | --- | --- |
| 활동 중·종료 후 검색과 보호 | `npm run test:db -- program-enrollment activity-connections community-quality` | 실제 참석과 공개 동의가 충족될 때 검색되며 철회 즉시 빠집니다. 신고 자격은 유지되고 신고 검토 완료 알림은 신고자에게 한 번 전달됩니다. 합성 참석자 11개 질의의 순위, 빈 결과와 지연 시간을 확인합니다. |
| 각자 신청·저장·공급자 운영 | `npm run test:db -- joint-enrollment supplier-direct-meetings program-enrollment` | 신청·수납·환불 상태가 독립적으로 바뀌고 시작 전·새 기수 알림이 동의한 수신자에게 한 번씩 전달되는지 확인합니다. 복제한 초안에 과거 신청자가 들어가는지도 검사합니다. |
| 화면·알림 복귀 | `npm run test:e2e -- program-enrollment home-navigation joint-enrollment` | 심화 조건에서 로그인 복귀, 당일 출석, 활동 후 검색, 알림을 통한 화면 진입과 공동 참여 응답을 확인한 뒤 해당 검사별 `PASS`를 확인합니다. |
| 모델과 편성 | `npm run test:ai-gateway`, `npm run test:ai:live`, `npm run test:benchmark -- community-pods` | Gateway 통과·환경별 건너뜀, 실제 모델 결과, 인원·차단·정원 위반 건수와 평균·최저·그룹 간 편차를 각각 봅니다. DB 검사와 편성 벤치마크는 순서대로 실행합니다. |
| 데모 중복과 종료 | `npm test`, `npm run demo -- --ai`, `npm run demo:status` | 단위 검사에서 정상·오래된·비정상 종료 잠금을 확인합니다. 데모 시작 후 두 번째 실행은 거부되고, 먼저 실행한 터미널에서 `Ctrl+C` 후 상태가 중지로 바뀌면 다시 실행합니다. 기존 초기 데이터 수와 DB 시각이 유지되는지 비교합니다. |

[검증 결과와 한계](V9.3_REPORT.md) · [가상 계정 직접 체험](SCENARIOS.md#v93-직접-체험)

## V9.2 소그룹과 공동체 품질

```bash
npm run test:db -- community-quality activity-connections joint-enrollment
npm run test:e2e -- program-enrollment home-navigation joint-enrollment
npm run test:benchmark -- community-pods
```

| 검사 | 진행과 통과 기준 |
| --- | --- |
| 자동 편성과 보호 | 합성 확정 참가자 13명을 편성합니다. 서로 희망한 쌍과 차단한 쌍, 3~6명 정원, 신고 후 이전 대화 차단과 독립 참가 유지를 확인합니다. |
| 활동 후 관계 | 테스트 시계를 회차 종료 이후로 넘기고 운영자 출석을 기록합니다. 실제 참석·회차 공개·당시 소그룹 조건, 한쪽 관심 숨김, 양쪽 관심과 공동 참여, 공개 철회 직후 접근 거부를 확인합니다. |
| 품질과 수요 | 후기 공개 선택과 다섯 명 기준, 플랫폼과 공급자 권한, 희망 중복·철회, 조건을 충족하는 개설의 알림을 확인합니다. 종료 코드 0과 `PASS community-quality`를 확인합니다. |
| 브라우저 | Chromium이 신청과 참석 확인 이후 회차 공개, 닉네임 검색, 쌍방 관심, 공개 철회와 평가 저장을 확인합니다. 두 계정으로 소그룹 대화와 Gemma까지 보려면 직접 체험을 따릅니다. [직접 체험](SCENARIOS.md#v92-직접-체험) |
| 편성 성능 | 합성 참가자 6·13·24·50·100명에 대해 실제 편성과 안전 제약을 적용한 무작위 편성을 비교합니다. 각 규모의 배정 수·그룹 크기·최소 적합도·상호 희망·위반 건수·실행 시간과 마지막 `PASS community-pods-benchmark`를 확인합니다. 이 검사와 DB 검사는 같은 포트를 쓰므로 순서대로 실행합니다. |

## V9 활동과 참가자 교류

- [V9.1 체험 A–D](SCENARIOS.md#v91-직접-체험)로 인라인 비교, 참가자 페이지와 나이 필터, 검색 복귀, 후속 활동을 확인합니다. `program-enrollment`는 로그인 전 정보판 조회 제한, 키보드 펼치기, 상세 링크, 중복 방지와 필터의 빈 결과를 검사합니다.
```bash
npm run test:db -- activity-connections joint-enrollment
npm run test:e2e -- program-enrollment home-navigation
```

- `activity-connections`은 공개 인원과 범위, 공개 철회, 호감 메시지 수신·발송 제한, 같은 쌍의 반복 접근, 개인 대화 인가, 신고 근거, 차단, 공동 참여 거절과 독립 신청을 검증합니다. 끝의 `PASS activity-connections`를 확인합니다.
- `program-enrollment`은 공개 웹에서 신청·수납·참석·후속 반을 확인합니다. `home-navigation`은 활동 중심 홈에서 검색·지도·스토리·내 활동을 다시 열 수 있는지 확인합니다.
- [데모 A–K](SCENARIOS.md#v9-직접-체험)는 태권도, 산책, 카공과 여러 가상 계정의 상태를 실제 화면에서 비교합니다. 390px와 데스크톱에서 가격, 신청 상태, 정보판, 대화를 확인합니다.

## V8.4 체험 스택 확인

```bash
npm run demo
npm run demo:status
```

[체험 앱](http://localhost:8185)에서 정다은으로 태권도를 신청하고 웹을 종료한 뒤 다시 실행합니다. 같은 계정의 **내 활동**과 프로그램 상세에 신청 상태가 유지되면 통과입니다. 웹 종료 후 `npm run demo:reset`을 실행하면 체험 DB만 초기 시드로 돌아갑니다. [시나리오별 기대 결과](SCENARIOS.md#v84-직접-체험)

| V8.4에서 검사할 항목 | 명령과 통과 확인 |
| --- | --- |
| 예약 모집의 알림·구성 비공개·재만남 | `npm run test:db -- supplier-direct-meetings`의 `PASS scheduled wish delivery`와 최종 `PASS supplier-direct-meetings`. 지역, 알림 설정, 중복 발송 방지와 실제 참석 기준을 검사합니다. |
| 공유 진입과 로그인 복귀 | `npm run test:e2e -- program-enrollment`의 `PASS program-enrollment`. 비로그인 공유 링크에서 로그인·복귀하고 같은 일정에 신청합니다. |
| 사람 검색 | `DONGNE_BENCH_SIZE=245 npm run test:benchmark -- people-search`의 `phase:after`에서 `name`, `global`, `program`의 `p95`와 조회 인원을 비교합니다. |
| 활동 밀도와 공급량 | `DONGNE_BENCH_SIZE=245 npm run test:benchmark -- people-search --density`, `npm run test:benchmark -- suppliers-scaled`. `PASS`와 `density`, `public-catalog`, `summary-read`의 `p95`를 확인합니다. |

## V7 통합 검사

```bash
npm run test:db -- social-groups meeting-proposals
npm run test:e2e -- group-meetings activity-lightning contact-privacy group-recruitment meeting-proposals
```

격리된 DB에서 기존 그룹·제안·관계·공개 범위를 확인합니다. 기능마다 `PASS <검사명>`과 종료 코드 0을 확인합니다.

## 기능별 회귀 검사

| 기능 | DB 검사명 | Chromium 검사명과 범위 |
| --- | --- | --- |
| 그룹 약속·예치 | `social-groups` | `group-meetings` · 지도와 추천 필터, 그룹 초대·채팅, 일정 투표, 예치 실패·재시도, GPS 체크인·환불 |
| 활동·반복 만남·번개 | `social-groups` | `activity-lightning` · 가능 시간, 위시리스트와 활동 매칭, 두 번째 만남, 퀘스트·공동 기록·추억 지도, 지목 초대와 비초대자 차단 |
| 스토리·지인 차단 | `social-groups` | `contact-privacy` · 스토리 미리보기·지도·프로필, 양방향 차단과 해제 |
| 만남 의사 | `social-groups` | `meeting-intents` · 복수 의사, 자연어 초안과 수동 복구, 지도·목록, 스토리·위시리스트 전환 |
| 상황 카드·그룹 모집 | `social-groups` | `group-recruitment` · 모집 조회, 신청·승인·초대 수락, 과거 기록, 차단 후 승인 거부. DB에서 동시 예약으로 정원을 확인합니다. |
| 친구 홈·탭 이동 | `social-groups` | `home-navigation` · 활동 발견과 초대함, 스토리 교체·삭제, 실패 재시도, 키보드 검색과 뒤로가기, 역할 전환 |
| 약속 제안·공개 체험 | `meeting-proposals` | `meeting-proposals` · 발견·스토리·공개 체험, 세 계정의 참여·동의·체크인, 확인된 친구와 그룹 만들기. DB에서 마지막 자리 경합과 공개 정책을 확인합니다. |
| 프로그램 신청·후속 반 | `program-enrollment` | `program-enrollment` · 독립 신청, 참석 전후 상호 선택, 진행자 참석 확인, 후속 반, 개별 수납·철회·환불·재신청 |
| 공급자·참가자 탐색·1:1 | `supplier-direct-meetings` | `supplier-direct-meetings` · 범위별 운영 권한, 수납, 참가자 찾기, 1:1 쌍방 동의. DB에서 교차 접근, 권한 회수, 집계와 확인된 관계를 확인합니다. |
| 공동 참여·가입 전 공개·공급자 원장 | `joint-enrollment` | `joint-enrollment` · 공개 링크 로그인 실패·재시도·복귀, 계정 전환·만료, 사람 검색에서 프로그램 고르기와 공동 동의. DB에서 개별 승인·수납·환불 및 업체별 수수료·격리를 확인합니다. |

## 실패 로그와 캡처

실패 시 해당 기능의 오류와 종료 코드를 확인합니다. 로그인 함수가 HTTP 400과 예상 응답을 반환하는지 임시 Supabase 시작과 매 초기화 직후 검사합니다. CI가 고정한 Supabase CLI의 Linux 네이티브 Edge Runtime은 `/tmp` 아래의 프로그램 파일을 읽을 수 없어 홈 디렉터리 아래에 스택을 만듭니다. [Supabase CLI v3.5.0의 테스트 스택 설정](https://github.com/supabase/cli/blob/v3.5.0/packages/stack/src/testing.ts#L229-L233)

브라우저가 실패하면 `screenshots/local/<검사명>/failure-session-*.png`에 진단 캡처를 남깁니다. 성공 화면도 저장하려면 `DONGNE_E2E_SCREENSHOTS=1`을 지정합니다. 가로 넘침 검사는 기본으로 실행합니다. GitHub의 **Actions → App checks → Artifacts**에서 `chromium-screenshots`를 받습니다.

## 성능과 실제 모델 검사

벤치마크는 합성 데이터를 담은 새 임시 DB에서 실행합니다. 출력에는 SQL 측정값과 표본 수가 포함됩니다.

```bash
npm run test:benchmark -- proposals
npm run test:benchmark -- programs
npm run test:benchmark -- suppliers
npm run test:benchmark -- suppliers-scaled
DONGNE_BENCH_SIZE=245 npm run test:benchmark -- people-search
npm run test:benchmark -- people-search --density
```

사람 검색은 `DONGNE_BENCH_SIZE`에 `245`, `1000`, `10000`을 지정해 현재 RPC와 053의 RPC를 같은 스냅샷에서 비교합니다. `--density`는 활동 밀도 집계를 비교합니다. 브라우저에서 홈과 상세의 제목 표시 시간은 `DONGNE_E2E_MEASURE=1 npm run test:e2e -- supplier-direct-meetings`로 기록합니다.

| 명령 | 검사 방법 |
| --- | --- |
| `npm run test:ai:live` | `npm run ai:start`로 실제 Gemma를 켜고 한국어 만남 의사, 토큰 한도, SSE, 취소 후 복구를 검사합니다. |
| `npm run test:e2e:ai` | 폐기 가능한 로컬 DB에 `npm run dev`로 연결한 뒤 별도 터미널에서 실행합니다. 웹 스트리밍, 후속 질문, 복사, 중지와 재시도를 확인합니다. 브라우저가 모델을 종료하고 재시작하므로 전용 모델을 사용합니다. |
| `npm run ai:bench` | 모델을 켜고 첫 토큰 지연, 처리량, RAM, 요청 대기와 취소 회수를 측정합니다. |

별도 스택으로 `dev`를 실행할 때 `DONGNE_DEV_STACK_DIR`, `DONGNE_DEV_API_PORT`, `DONGNE_DEV_DB_PORT`를 사용합니다. 실제 모델 브라우저 검사에서 웹·FastAPI 포트를 바꿨다면 `DONGNE_E2E_URL`과 `DONGNE_E2E_AI_API_URL`을 맞춥니다.

## V11 친구 그룹과 포인트

| 검사 | 무엇을 확인하고 어디서 결과를 보는가 |
| --- | --- |
| `npm run test:db -- friend-groups` | 격리 PostgreSQL에서 수락 전 소개 비공개, 수락 후 4인 그룹, 공개 동의 철회, 관심 요청 동시 실행과 1회 차감, 부족 잔액과 롤백, 중복 메시지·투표, 정족수, 희망 철회, 나가기 권한을 확인합니다. 실패 케이스는 Node의 첫 실패 assertion 및 오류 문자열로 확인합니다. |
| `npm run test:e2e -- friend-groups` | Chromium에서 4번째 수락, 소개 카드 이어보기, 내 그룹과 채팅, 시간 후보·지갑·공개 활동, 좁은 뷰포트와 콘솔 오류를 확인합니다. 터미널에 실패 동작과 검사 위치가 표시됩니다. |
| `npm run test:benchmark -- friend-groups` | 고정 입력으로 10·30·100·500·1,000명 규모의 합성 큐를 만들고 단계별 실행 시간, 매칭 인원, 대기 잔여, 그룹 크기와 쌍 적합도·제약 위반을 JSON으로 출력합니다. 실제 대기 시간과 만족도는 운영 표본에서 확인합니다. |
| 기존 공급·교류 회귀 | `program-enrollment`, `joint-enrollment`, `activity-connections`, `community-quality` DB 검사와 동일 기능의 Chromium 케이스를 실행합니다. 각자 신청·수납·환불, 서로 다른 그룹 provenance, HOST 참석과 SELF 기록, 운영자 데이터 격리를 확인합니다. |

위 DB·Chromium·벤치마크 명령은 임시 서버를 시작합니다. 서버를 사용할 수 없는 환경에서는 `node scripts/test-suites.mjs database --list` 등으로 스위트 등록을 확인할 수 있습니다. `npm test`의 데모 잠금 검사는 임시 TCP 포트를 엽니다. [직접 체험과 기대 결과](SCENARIOS.md#v11-직접-체험)

## V11.1 업그레이드와 친구 그룹

| 할 일 | 명령 | 통과 확인 |
| --- | --- | --- |
| V10·V11·V11.1에서 현재 DB로 올리기 | `node scripts/test-suites.mjs upgrade` | 별도 스택에서 신규 SQL이 한 번만 적용되고, 기존 채팅·신청·결제·참석·대기·일정·포인트와 V11.1 교류 안내 값이 일치합니다. |
| 그룹·포인트·교류 안내 검사 | `npm run test:db -- friend-groups social-groups program-enrollment` | 양방향 조건, 비회원 접근, 중복 지출, 신고 조정, 일정 투표·철회·상호 참석, 운영자 격리의 각 묶음이 `PASS`로 끝납니다. |
| 그룹 흐름과 브라우저 촬영 | `DONGNE_E2E_SCREENSHOTS=1 npm run test:e2e -- friend-groups` | 두 계정이 소개, 첫 대화, 짧은 답장 보상과 반복 보상 제한, 제안, 투표, 수동 확정, 철회를 확인합니다. 캡처는 `screenshots/local/friend-groups/`에 생성됩니다. 기존 흐름까지 함께 확인할 때는 `npm run test:e2e`로 11개 스위트의 `PASS`를 봅니다. |
| 동일 입력의 매칭 비교 | `DONGNE_MATCH_BASE_REF=1bb6abc npm run test:benchmark -- friend-groups` | 10·30·100·500·1,000명과 거리·시간 제약이 강한 30명 풀을 비교합니다. `violations`, `blockedPairs`는 각각 0이어야 합니다. |
| 실제 AI 검증 | 한 터미널에서 `npm run demo -- --ai`를 실행한 뒤 다른 터미널에서 `npm run test:ai:live`와 `DONGNE_E2E_URL=http://localhost:8185 DONGNE_E2E_AI_API_URL=http://127.0.0.1:8186 npm run test:e2e:ai` 실행 | 연결·권한·한국어 스트리밍, 중지, 문맥, 동시 요청 제한, 모델 재시작 후 복구와 계정 격리가 통과합니다. |

## V11.2 구조와 성능

| 할 일 | 명령 | 결과 확인 |
| --- | --- | --- |
| 가져오기 경계 검사 | `npm run test:structure` | 검사 파일 수와 기능 간 런타임 참조 수를 출력합니다. 실패하면 관련 파일 두 개 또는 순환 경로를 표시합니다. |
| 채팅 초안과 계정 전환 확인 | `npm run test:e2e -- friend-groups home-navigation joint-enrollment` | 그룹 설정에서 돌아와 같은 초안을 보내고 보낸 뒤 입력칸이 비는지 확인합니다. 화면 이동·가입·계정 전환은 별도 흐름에서 확인합니다. |
| 프로그램 검색 순서와 비용 비교 | `node scripts/benchmark-discovery.mjs 4293b75` | 동일 결과를 검증하고 프로그램 100·1,000·10,000개의 p50·p95를 ms로 출력합니다. |
| DB 업그레이드와 실행 계획 확인 | `node scripts/test-suites.mjs upgrade --plans` | 버전별 `PASS` 뒤 데이터 보존 표 수를 확인합니다. V11.1 적용 전후의 대기열·포인트·채팅·등록·참석은 `Buffers`, 스캔 방식, 실행 시간을 확인합니다. |

검사는 격리 DB나 합성 입력을 사용합니다. 결과와 측정 조건은 [V11.2 보고서](V11.2_REPORT.md#f-정량적-성능-비교)에 정리했습니다.

## V12.2 화면 이동과 기록

| 확인할 동작 | 명령과 확인할 결과 |
| --- | --- |
| 4개 탭, 검색 필터, 익명 공개, 이전 링크 | `npm run test:e2e -- home-navigation` · 360/390px에서 검색 후 상세를 열고 돌아왔을 때 입력·조건을 확인 |
| 새 가입과 공동 참여 | `npm run test:e2e -- joint-enrollment` · 인증 후 상세 복귀, 받은 요청 수락, 각자의 신청·결제, 신청 상황에서 한 번만 표시 확인 |
| 그룹, 호감, 친구, 차단 | `npm run test:e2e -- friend-groups friend-group-activation contact-privacy` · 그룹원 소개, 개인 대화 수락·종료, 양쪽 차단, 개별 예치·GPS·환불 확인 |
| 진행 중 신청과 과거 이력 | `npm run test:e2e -- group-meetings activity-lightning friend-group-activation` · 목록에서 약속을 열고 투표·예치·GPS를 진행한 뒤 완료·취소·미참석과 내 결제 기록 확인 |
| 운영 모드에서의 링크와 검색 | `npm run test:e2e:pilot-web` · 배포용 웹 빌드에서 공개 목록, 비활성 구버전 링크, 같은 화면 검색과 브라우저 보안 정책 확인 |
| 기존 마이그레이션과 데이터 보존 | `node scripts/test-suites.mjs upgrade` · 콘솔에서 V10~V12.1의 보존 테이블 수와 두 번째 적용 0건 확인 |

브라우저 화면을 남기려면 `DONGNE_E2E_SCREENSHOTS=1`을 설정합니다. 기본 결과는 `screenshots/local/`입니다. 실제 계정이나 결제 자료를 스크린샷과 테스트에 사용하지 않습니다.

## V12.3 소셜링과 관계 발전

모든 계정과 약속은 검사별 임시 DB에서 준비한다. 기존 개발·체험 DB는 검사 결과에 포함되지 않는다. 아래 명령에서 각 검사명의 `PASS`와 종료 코드를 확인한다.

| 확인할 흐름 | 실행과 결과 |
| --- | --- |
| 그룹 주제, 정족수, 36·48·72시간, 동시 요청, 무료 합의와 금융 보존 | `npm run test:db -- friend-group-activation`. 시간 이동 전후 상태, 최신 활동 버전, 기존 개인 채팅·확정 약속·GPS·반환을 확인한다. |
| 첫 질문, 침묵 대응, 상호 답장, 포인트 중복, 권한 | `npm run test:db -- friend-group-conversation`. AI 없이 질문 선택, 중복 방지, 차단한 원문 숨김, 사용자의 실제 원장 기록을 확인한다. |
| 호감 수신·수락, 공동 참여 진입 경로, 운영 집계 | `npm run test:db -- activity-connections joint-enrollment pilot-readiness release-security`. 권한 없는 요청, 중복 이벤트, 운영과 모의 집계 범위를 확인한다. |
| 모바일 사용자 동선 | `DONGNE_E2E_SCREENSHOTS=1 npm run test:e2e -- friend-group-engagement friend-group-activation friend-groups joint-enrollment`. 필수 소개 후 채팅, 호감 수락, 사람·활동 우선 공동 참여, 연장과 종료, 활동 합의와 GPS·반환, 참석 후 행동을 조작한다. 해당 시나리오의 `screenshots/local/`에서 화면을 확인한다. |
| 기존 데이터 | `node scripts/test-suites.mjs upgrade`. V12.2 이전 기록의 변경 전후 해시와 두 번째 적용 0건을 확인한다. |
| 배포 후보 | `npm run lint`, `npm run typecheck`, `npm run test:structure`, `npm test`, `npm run test:design`, `npm run test:db`, `npm run test:e2e`, `npm run test:e2e:pilot-web`, `npm run test:ai-gateway`를 실행한다. 최종 커밋 SHA의 GitHub App checks 네 작업을 확인한다. |
