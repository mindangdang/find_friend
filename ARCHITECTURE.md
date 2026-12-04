# 동네친구 아키텍처

## 요청과 데이터 흐름

```mermaid
flowchart LR
  App["Expo Router · React Native"] --> Auth["Supabase Auth"]
  App --> RPC["PostgREST RPC"]
  App --> RT["Supabase Realtime"]
  App --> Storage["비공개 프로필 사진"]
  RPC --> DB["PostgreSQL · PostGIS · RLS"]
  RT --> DB
  Storage --> DB
  Cron["pg_cron · 매분"] --> DB
  Route["transit-refresh Edge Function"] --> DB
  Route --> Kakao["카카오 대중교통 API"]
  Push["push-dispatch Edge Function"] --> DB
  Push --> Expo["Expo Push Service"]
  Relay["인증 사업자 중계 서버"] --> Hook["서명 확인 Edge Function"]
  Hook --> DB
```

TanStack Query는 서버 상태를 사용자 ID별로 캐시합니다. Zustand는 계정 상태와 초대 후보 선택을 관리합니다. 모드가 바뀌면 선택을 비우고 `self`, 추천, 초대, 프로필 등 해당 계정의 데이터를 갱신합니다. 계정 전환 시 앞선 계정의 캐시와 선택을 비웁니다. 채팅 구독은 화면이 활성화된 그룹과 계정에 연결되며 화면 정리 시 해제합니다. 앱은 공개용 키로 서버 RPC를 호출하며 JWT, RLS, 서버 함수가 인증 및 행위 권한을 강제합니다.

`202612020006_social_modes.sql`은 `private_user_data.social_mode`와 `accepting_invites`를 기존 테이블에 추가합니다. 기존 계정은 모드 미선택으로 시작하고 그룹과 약속 탭을 계속 쓸 수 있습니다. `app_command('social_preferences')`는 가입과 설정에서 쓰며, `app_query('self')`가 두 설정값을 돌려줍니다. `recommendations`와 `group_candidates`는 각각 새 그룹과 기존 그룹의 초대 후보를 반환합니다. `invites`는 초대한 사람과 이미 합류한 사람의 공개 정보만 담습니다. `groups`는 응답 인원과 최신 대화 요약을, 약속 조회는 취소·체크인 가능 시각을 반환합니다.

## 데이터 모델

### V3 기능 모듈

`src/app`의 그룹, 약속, 예치, 체크인 경로는 Expo Router 진입점입니다. `src/features`의 도메인 화면과 지도 계산은 연결 요구사항에 따라 나눕니다. `src/infrastructure/supabase`는 세션 클라이언트, 생성된 공개 스키마 타입과 Zod 경계를 제공합니다. 약속·지도·채팅 응답은 스키마로 검증합니다. 공통 화면 구성요소는 `src/components`, 테마와 디자인 토큰은 `src/design`에 있습니다. 기존 화면은 `src/lib/api.ts`의 호환용 RPC 함수를 사용할 수 있습니다.

### V3 마이그레이션

| 번호 | 역할 |
| --- | --- |
| 007 | 투표와 예치, 그룹별 잠금, 체크인 Challenge, 약속 변경 신호 |
| 008 | 양방향 차단의 채팅 RLS, 답장·읽지 않은 수·알림 일관성, 계정별 변경 신호 |
| 009 | 개발용 Seed 표시, E 권한, 지도 응답, 추천 제한, 대중교통 경로 갱신 |

RPC 진입점에서 인증과 요청 제한을 적용합니다. 그룹 작업은 공유 상태 게이트와 그룹 ID 잠금을 순서대로 얻습니다. 모드 변경, 차단, 만료 업무처럼 여러 그룹에 영향을 주는 작업은 배타 게이트를 사용합니다. 그룹 내 투표·예치·체크인에는 같은 잠금과 기존 트랜잭션 제약을 사용합니다. 약속 Realtime 테이블에는 개정 신호만 발행하며, 클라이언트가 화면을 볼 때 서버를 주기적으로 조회합니다.

지도 RPC는 기존 추천 순위를 사용해 24명 단위로 응답합니다. 구 단위의 지역과 5분 단위 양방향 이동 시간을 사용합니다. 지도 앵커는 공개 행정 경계에 고정하고 조회된 추천 내 인원이 적으면 넓은 생활권을 사용합니다. 대중교통 호출은 인증된 E 사용자의 화면 진입 시 제한된 배치로 처리합니다. 캐시 만료 전 갱신을 시도하고 실패 쌍은 리스와 백오프로 조절합니다.

체크인 Challenge는 서버의 발급 시각과 계정·약속·버전을 기록합니다. 유효 요청에 Challenge를 먼저 소비한 뒤 좌표·시각·반경을 검증하므로 재시도에는 새 Challenge가 필요합니다. 지리 좌표 입력은 처리 중에만 사용합니다. 기기 무결성·현장 보조 인증 및 운영 의심 사례 기준은 운영 연동 항목입니다.

```mermaid
erDiagram
  AUTH_USERS ||--o| PRIVATE_USER_DATA : owns
  PRIVATE_USER_DATA ||--o| PROFILES : exposes
  PRIVATE_USER_DATA ||--o| USER_LOCATIONS : protects
  PRIVATE_USER_DATA ||--o{ IDENTITY_VERIFICATIONS : verifies
  PRIVATE_USER_DATA ||--o{ FACE_VERIFICATIONS : compares
  PRIVATE_USER_DATA ||--o{ NOTIFICATIONS : receives
  PRIVATE_USER_DATA ||--o{ DEVICE_TOKENS : registers
  USER_LOCATIONS ||--o{ TRANSIT_TIME_CACHE : routes
  PROFILES ||--o{ USER_INTERESTS : selects
  INTERESTS ||--o{ USER_INTERESTS : labels
  PROFILES ||--o{ GROUP_MEMBERS : joins
  PROFILES ||--o{ USER_BLOCKS : blocks
  PROFILES ||--o{ REPORTS : submits
  GROUPS ||--o{ GROUP_MEMBERS : contains
  GROUPS ||--o{ GROUP_INVITATIONS : invites
  GROUPS ||--o{ MESSAGES : records
  GROUPS ||--o{ MEETINGS : schedules
  MEETINGS ||--o{ MEETING_CANDIDATES : offers
  MEETING_CANDIDATES ||--o{ MEETING_VOTES : collects
  MEETINGS ||--o{ MEETING_PARTICIPANTS : includes
  MEETING_PARTICIPANTS ||--o| DEPOSITS : reserves
  MEETING_PARTICIPANTS ||--o| MEETING_CHECKINS : records
  DEPOSITS ||--o{ PAYMENT_TRANSACTIONS : logs
  DEPOSITS ||--o| DISPUTES : reviews
```

예약·투표·보증금·체크인은 약속 버전에 연결됩니다. 양방향 경로는 출발·도착 위치 버전과 캐시 만료를 함께 검증합니다. `app_private` 안의 관리자 권한, 개발 모드, 제한 카운터, 경로 임대 및 지표는 서비스 내부에만 노출됩니다.

## 핵심 규칙

| 영역 | 서버 동작 |
| --- | --- |
| 가입 | 약관, 만 19세 이상 본인인증, 프로필 사진 대조, 거주 지역과 관심사를 요구합니다. 사진이 바뀔 때 재대조 결과를 요구합니다. |
| 추천 | E에게 초대 수신 중인 I를 추천합니다. PostGIS 공간 필터 다음에 두 방향 모두 유효한 대중교통 캐시를 확인합니다. 더 긴 방향의 최대 허용 시간은 180분입니다. 나이 차이 3세 이내, 두 계정 활성 및 양방향 차단 여부를 확인합니다. |
| 추천 점수 | 이동 시간 45%, Jaccard 관심사 유사도 30%, 나이 근접도 15%, 최근 활동 10%. `app_config`에서 초기 가중치를 관리합니다. |
| 그룹 | `FORMING → ACTIVE → MEETING_SCHEDULED → VERIFIED`. E가 수신을 켠 I 2~5명을 선택해 새 그룹을 만들고, 가입한 E만 여유가 있는 기존 그룹에 추가 초대를 보냅니다. 수락 시 그룹과 기존 자격을 재검증하며 현재 모드·수신 상태는 다시 검사하지 않습니다. 가입 수락 3명부터 채팅을 시작하며 최대 6명까지 받을 수 있습니다. 첫 인증이 없으면 활성화 후 14일에 `EXPIRED`로 전환해 읽기만 허용합니다. |
| 약속 | `VOTING → FUNDING → CONFIRMED → VERIFIED/CLOSED`. 활성 구성원 3명과 가능한 후보 하나가 모두 동의하면 일정을 자동 결정합니다. 다른 경우 제안자가 3표 이상 득표한 후보를 선택합니다. 현재 버전에 각각 동의한 참석자의 보증금 3건이 예치되어야 약속이 확정됩니다. 일정 변경은 버전 증가, 기존 예치분 환불, 새 투표와 재동의를 요구합니다. |
| 보증금 | 기본 5,000원, 24시간 전까지 정상 취소 시 전액 환불. 참가자별 거래 키와 환불 유니크 제약으로 중복 처리를 막습니다. 시작 임박 취소나 미확인은 심사 큐로 넘어갑니다. |
| 체크인 | 시작 30분 전부터 60분 후까지, 반경 100m, 정확도 50m 이내. 30분 중첩 구간에 서로 다른 참석자 3명 이상이 확인되면 만남을 인증합니다. 유효 체크인의 환불은 그룹 인증 인원과 독립적입니다. |

첫 만남 기한 및 체크인 시간은 서버 시계를 기준으로 계산합니다. 저장은 UTC 기준 `timestamptz`, 화면은 Asia/Seoul입니다. 시계·결제·체크인은 데이터베이스 트랜잭션과 명시적인 중복 방지 키를 사용합니다. 같은 그룹의 채팅·투표·예치·체크인은 그룹 잠금 범위에서 처리합니다.

## 보안과 외부 계약

- 사용자 테이블은 기본 접근을 닫고 필요한 발급 권한만 부여합니다. 기존 추천 자격에 더해 E가 조회하는 수신 중 I, 소속 그룹을 공유한 친구, 유효 초대를 받은 사람에게 공개 가능한 그룹 멤버를 프로필의 직접 조회와 RLS에 동일하게 적용합니다. 그룹 메시지는 해당 그룹 멤버만 읽을 수 있습니다. 초대는 동일 그룹·대상당 한 번이며, 사용자별 분당 새 그룹 6회와 초대 24회 제한을 둡니다.
- 프로필 사진은 비공개 버킷에 보관합니다. 유효한 조회 권한으로만 60초 서명 URL을 발급합니다. 실제 사진 도입 시 서명 URL과 기기 캐시의 보존·폐기 정책이 필요합니다.
- 출발지 원본 좌표는 서버 제한 테이블에 보관합니다. 체크인 좌표는 서버 메모리에서 거리 조건을 판정하고 인증 시각과 결과만 저장합니다. 클라이언트 제출 위치의 기기 수준 위변조 방지는 출시 전 검증 항목입니다.
- `verification-webhook/identity`와 `verification-webhook/face`는 서로 다른 서버 비밀값이 설정된 경우에 활성화됩니다. 정규화된 승인 이벤트를 `x-dongne-timestamp`와 `x-dongne-signature`로 검증합니다. 서명 대상은 Unix 초, 점, 원문 바이트를 이어 붙인 값입니다. HMAC-SHA256, 5분 유효 범위, 본문 8KiB 제한 및 결과 참조값 유일성을 적용합니다. 중계 서버가 사업자 원본 서명과 가입 세션의 매핑을 검증해야 합니다.
- 실제 인증 및 결제 연동 계약은 `supabase/functions/_shared/providers.ts`에 정의되어 있습니다. 결제 확정·취소·환불·상태 조회와 서명 검증은 실제 PG 어댑터의 책임입니다.
- `app_private.mvp_metrics`와 `app_private.trust_metrics`는 온보딩·첫 만남·재만남·출석을 집계합니다. 서비스 이벤트는 종류, 행위자 ID, 관련 객체 ID, 서버 시각을 남깁니다.

## 개발용 Provider

| 이름 | 실행 코드 |
| --- | --- |
| MockIdentityVerificationProvider | `app_private.mock_identity_verification`의 가상 인증 결과 |
| MockFaceVerificationProvider | `app_private.mock_face_verification`의 가상 사진 결과 |
| MockTransitRoutingProvider | `app_private.mock_transit_routing`의 방향별 가상 캐시 |
| MockPaymentProvider | `app_private.mock_payment`의 트랜잭션 원장과 실패 분기 |
| MockLocationProvider | `app_private.mock_location`의 정해진 체크인 위치 샘플 |

일반 마이그레이션에서는 개발 게이트가 꺼져 있습니다. 로컬 Seed와 앱의 개발 빌드·루프백 가드가 Mock 기능을 활성화합니다. 가상 계정 사진은 ImageGen에서 생성했습니다. 사용한 주제는 ‘동네 카페에서 함께 웃는 한국인 친구들’과 ‘서로 다른 가상의 한국인 성인 인물 사진’입니다. 결과물은 `assets/generated/`에 있습니다.

## V4 활동과 반복 만남

- Expo Router 화면에서 활동을 탐색하고, 활동과 반복 만남의 API 계약은 `src/features/activities`와 `src/features/experiences`의 Zod 스키마로 검증합니다. 인증·캐시·오류 처리는 기존 인프라를 사용합니다. 운영 화면은 `src/features/content-operations`에 있습니다.
- 카탈로그는 서버에서 실제 행사와 에디터 레시피를 나누고, Seoul 시간과 유효한 출처를 확인합니다. 정원·초대·약속·보증금은 기존 RPC와 같은 상태 전이 및 잠금을 이용합니다. 일정 수정 후에는 수정된 버전의 동의가 필요합니다.
- 위시리스트, 재만남 의향, 가능 시간과 사진 권한은 `app_private`에 보관합니다. 지도에는 고정 생활권이나 공개 장소만 전달합니다. 지도에 표시할 활동 장소는 약속 버전의 스냅샷을 사용합니다. 공동 시간은 세 명 이상이 해당 그룹과 공유한 겹치는 구간입니다.
- 그룹 사진 Edge는 JWT와 소속·차단 관계를 매 요청에서 확인합니다. 서버가 JPEG를 무채색으로 다시 인코딩해 비공개 버킷에 쓰며, 원본은 저장하지 않습니다. 삭제나 접근 철회 시 읽기 권한을 즉시 회수합니다. 소유·그룹 데이터 삭제 후 객체 정리는 별도 작업에서 실행합니다.
- 콘텐츠 수집 작업은 서울 날짜와 소스에 따라 한 번 생성됩니다. 작업자는 만료되는 임대를 이용하고, 실패는 백오프 후 최대 세 번 처리합니다. 수집 결과는 검토 대기 상태입니다. 운영 화면은 출처, 작업, 신고 수와 집계 통계를 확인합니다. 운영 상태 변경 이력은 DB에 남습니다. 레시피와 행사의 게시 요건은 각각 검증합니다.

## V5 친구 탐색, 만남 의사와 번개약속

- `src/features/meeting-intents`의 설정은 본인의 희망 강도, 활동, 기간 및 공개 범위를 `meeting_intent`에 보냅니다. 서버는 한국 시간으로 기간을 계산하고 UTC로 저장합니다. 조회에서 만료 상태를 제거하고 사용자가 즉시 공개를 끌 수 있습니다.
- `src/features/discovery`의 `friend_discovery`는 24명씩 읽습니다. 새 친구는 기존 E→I 자격과 양방향 경로를 확인합니다. 만났던 친구는 같은 그룹에서 두 사람이 함께 체크인한 인증 약속을 확인합니다. 추천 결과에 성별, 거주 좌표 또는 원본 체크인 좌표를 포함하지 않습니다. 기존 프로필 응답에서도 타인의 성별을 제거합니다.
- `src/features/lightning-meetings`의 RPC는 대상이 정해진 번개 초대, 응답, 버전 및 만남 확인을 관리합니다. 참여자 전원이 같은 그룹에서 서로 만남을 인증했는지 검사합니다. 초대 버전에 응답이 묶이고 중복 알림은 고유 키로 제거합니다. 한 명의 초대 수락으로 성립하며 실제 만남 표시는 제안자와 수락자 한 명의 자발적 확인을 사용합니다.
- `transit-refresh`는 서버 전용 카카오 REST 어댑터를 호출합니다. 두 사람이 동의한 적격 쌍의 위치 버전과 상태를 발송 직전에 다시 검사하고, 각 방향의 결과를 따로 검증합니다. 운영 경로는 성공 24시간, 경로 없음 2시간 동안 보관합니다. 일일 예약 한도는 300방향이며 최대 12방향씩 예약합니다. 구성된 운영 환경에서만 `pg_cron`이 워커를 호출합니다.
- 웹 지도 어댑터는 별도 출처의 카카오 SDK 페이지에서 고정 생활권의 화면 좌표만 받습니다. 앱은 사진·텍스트·선택 상태를 자체 레이어에서 그립니다. SDK가 준비되기 전에는 기존 서울 경계 SVG를 표시합니다.
- `v5_product_metrics`는 서버 운영 역할 전용입니다. 종료된 한국 시간 월 단위로 집계하며 결과는 5%p 단위입니다. 분자 또는 보완 집단이 20 미만이면 해당 값을 숨깁니다. 프로필이나 좌표 대신 그룹 활성화 시의 익명 구성 유형과 초대 당시 희망 강도를 집계합니다.

## V5.1 조합별 경로 검증과 공개 상태 갱신

- `group_preflight`는 E와 선택한 I, 기존 모임의 활성·대기 인원을 동일한 조합으로 검증합니다. 출발·도착 위치 버전과 유효 기간이 맞는 양방향 캐시를 재사용합니다. 출발·도착의 위치와 동의는 서버 내부에 둡니다. 그룹 생성과 추가 초대는 쓰기 트랜잭션에서 결과를 재검증하고 수락은 그 시점의 활성 구성원과 자격을 확인합니다.
- 경로 워커는 선택한 조합의 부족한 방향을 탐색 경로보다 먼저 예약합니다. PostgreSQL의 짧은 작업 토큰, 위치 개정, 하루 예산과 재시도 지연으로 병렬 작업을 제어합니다. Edge는 배치와 응답을 검증하고 제공자 호출 직전과 저장 직전에 자격을 확인합니다.
- `lightning_people`, `lightning_roster`와 `lightning_schedule`이 공개 인원, 조회 자격과 일정 입력을 관리합니다. `lightning_write`의 행 잠금 안에서 초대 응답, 일정 버전 전이 및 완료를 처리합니다. 변경 알림은 약속·수신자·버전별로 중복 제거합니다.
- 추천은 생활권 후보, 최근 노출 이력, 프로필 표현과 노출 기록을 한 트랜잭션에서 계산합니다. 앱은 사용자별 Realtime 개정 신호와 만료 타이머를 사용합니다. 개정 이벤트에는 친구 ID나 생활 위치가 들어가지 않습니다.
- `src/lib/app-contract.ts`가 기존 화면의 조회 동작별 응답 검증을 맡습니다. 공통 RPC 클라이언트는 서버의 업무 오류와 응답 불일치를 처리합니다. `scripts/check-imports.mjs`는 런타임 순환 참조와 기능 코드가 Route를 가져오는 패턴을 검사합니다.
