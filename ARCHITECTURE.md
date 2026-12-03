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
  Route --> ODsay["ODsay 대중교통 API"]
  Push["push-dispatch Edge Function"] --> DB
  Push --> Expo["Expo Push Service"]
  Relay["인증 사업자 중계 서버"] --> Hook["서명 확인 Edge Function"]
  Hook --> DB
```

TanStack Query는 서버 상태를 사용자 ID별로 캐시합니다. Zustand는 계정 상태와 초대 후보 선택을 관리합니다. 모드가 바뀌면 선택을 비우고 `self`, 추천, 초대, 프로필 등 해당 계정의 데이터를 갱신합니다. 계정 전환 시 앞선 계정의 캐시와 선택을 비웁니다. 채팅 구독은 화면이 활성화된 그룹과 계정에 연결되며 화면 정리 시 해제합니다. 앱은 공개용 키로 서버 RPC를 호출하며 JWT, RLS, 서버 함수가 인증 및 행위 권한을 강제합니다.

`202612020006_social_modes.sql`은 `private_user_data.social_mode`와 `accepting_invites`를 기존 테이블에 추가합니다. 기존 계정은 모드 미선택으로 시작하고 그룹과 약속 탭을 계속 쓸 수 있습니다. `app_command('social_preferences')`는 가입과 설정에서 쓰며, `app_query('self')`가 두 설정값을 돌려줍니다. `recommendations`와 `group_candidates`는 각각 새 그룹과 기존 그룹의 초대 후보를 반환합니다. `invites`는 초대한 사람과 이미 합류한 사람의 공개 정보만 담습니다. `groups`는 응답 인원과 최신 대화 요약을, 약속 조회는 취소·체크인 가능 시각을 반환합니다.

## 데이터 모델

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
| 추천 | E에게 초대 수신 중인 I를 추천합니다. PostGIS 공간 필터 다음에 양방향 대중교통 캐시를 확인합니다. 두 방향 중 긴 시간이 최대 90분이어야 합니다. 나이 차이 3세 이내, 두 계정 활성 및 양방향 차단 기록 확인을 적용합니다. |
| 추천 점수 | 이동 시간 45%, Jaccard 관심사 유사도 30%, 나이 근접도 15%, 최근 활동 10%. `app_config`에서 초기 가중치를 관리합니다. |
| 그룹 | `FORMING → ACTIVE → MEETING_SCHEDULED → VERIFIED`. 신규 생성자는 E여야 하고 친구 2~5명을 선택합니다. 기존 그룹 멤버는 현재 모드에 관계없이 수신 가능한 I에 추가 초대를 보낼 수 있습니다. 수락 시 그룹과 기존 자격을 재검증하며 현재 모드·수신 상태는 다시 검사하지 않습니다. 가입 수락 3명부터 채팅을 시작하며 최대 6명까지 받을 수 있습니다. 첫 인증이 없으면 활성화 후 14일에 `EXPIRED`로 전환해 읽기만 허용합니다. |
| 약속 | `VOTING → FUNDING → CONFIRMED → VERIFIED/CLOSED`. 한 후보의 득표와 예치가 각각 3명 이상이어야 다음 단계로 전환합니다. 일정 변경 시 버전을 증가시키고 기존 예치분 환불과 신규 투표를 요구합니다. |
| 보증금 | 기본 5,000원, 24시간 전까지 정상 취소 시 전액 환불. 참가자별 거래 키와 환불 유니크 제약으로 중복 처리를 막습니다. 시작 임박 취소나 미확인은 심사 큐로 넘어갑니다. |
| 체크인 | 시작 30분 전부터 60분 후까지, 반경 100m, 정확도 50m 이내. 30분 중첩 구간에 서로 다른 참석자 3명 이상이 확인되면 만남을 인증합니다. 유효 체크인의 환불은 그룹 인증 인원과 독립적입니다. |

첫 만남 기한 및 체크인 시간은 서버 시계를 기준으로 계산합니다. 저장은 UTC 기준 `timestamptz`, 화면은 Asia/Seoul입니다. 시계·결제·체크인은 데이터베이스 트랜잭션과 명시적인 중복 방지 키를 사용합니다. 그룹 규모와 상태가 함께 바뀌는 요청은 MVP에서 공통 트랜잭션 잠금으로 직렬화합니다. 트래픽 증가 시 그룹·약속 단위 잠금으로 좁히는 구조를 검토할 수 있습니다.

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
