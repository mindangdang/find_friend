# 동네친구

하고 싶은 활동을 저장하고, 함께할 사람을 찾고, 인증한 만남을 그룹에 기록하는 Expo 앱입니다. 먼저 다가가는 E 모드는 인증된 동네 친구를 초대하고, I 모드는 받은 그룹 초대에 응답합니다. 세 명이 합류하면 단체 채팅에서 첫 약속을 잡을 수 있습니다. E/I 모드는 내 정보에서 무료로 바꿀 수 있으며 기존 그룹, 약속, 보증금 기록은 계속 이용할 수 있습니다. 로컬에서는 가상 계정으로 가입부터 테스트 보증금 환불까지 진행할 수 있습니다.

## 준비

- Node.js 24 이상, npm, Git
- macOS 또는 Linux에서 실행할 로컬 Supabase CLI 3.5.0
- DB 통합 테스트를 실행할 때 PostgreSQL 클라이언트 `psql`
- 모바일 미리보기는 iOS 시뮬레이터 또는 Android 에뮬레이터. 웹은 브라우저만 필요합니다.

## 설치와 실행

프로젝트 폴더에서 실행합니다.

```bash
npm ci
npm exec --yes --package=supabase@3.5.0 -- supabase stack install --runtime native
npm exec --yes --package=supabase@3.5.0 -- supabase stack start --runtime native
npm run setup:local
npm run web
```

터미널에 표시되는 주소를 엽니다. 기본 Expo 웹 포트는 8081입니다. 최초 Supabase 시작 시 마이그레이션과 가상 사용자 30명이 로드됩니다. `setup:local`은 로컬 API URL, 공개용 키, Mock 모드만 Git에서 제외된 `.env.local`에 씁니다. 기존 설정은 그대로 사용하므로 다른 프로젝트의 설정이 있으면 `.env.example`과 비교해 해당 값을 조정합니다.

V3 로컬 DB는 `npm exec --yes --package=supabase@3.5.0 -- supabase migration up`으로 010~015를 적용합니다. 기존 개발 데이터를 유지하며 실제 에디터 레시피가 마이그레이션에서 추가됩니다. 새 가상 행사와 그룹 예시까지 필요하면 빈 개발 DB에서 Seed를 실행합니다. 기존 시드 기반 로컬 DB의 Mock 등록은 `npm run setup:local-fixtures`를 사용합니다.

iOS 시뮬레이터에서는 `npm run ios`로 같은 로컬 주소를 사용합니다. Android 에뮬레이터의 경우 `.env.local`에서 호스트를 `10.0.2.2`로 조정한 뒤 `npm run android`를 실행합니다. 기기와 개발 PC 사이의 LAN 주소는 Mock 로그인 허용 범위에 포함되지 않습니다. 네이티브 빌드와 배포는 EAS 개발 빌드 또는 플랫폼 도구가 필요합니다.

테스트 데이터를 초기화하려면 다음을 **이 프로젝트의 폐기 가능한 로컬 DB**에서만 실행합니다. 새로 작성한 로컬 데이터도 함께 삭제됩니다.

```bash
npm exec --yes --package=supabase@3.5.0 -- supabase db reset
```

## 세 계정으로 체험하기

1. **지우로 시작하기**로 E 홈을 엽니다. 직접 가입하려면 E 또는 I를 고르고 **계속하기 → 새 테스트 계정 가입**을 선택합니다. 이용 조건에 동의하고 테스트 PASS, 가상 프로필 사진 대조, 지역과 관심사를 설정합니다.
2. 지우의 홈에서 지도 마커를 누르고 김서윤과 이준호를 선택합니다. 목록에서도 같은 선택 상태를 확인할 수 있습니다. 그룹을 만든 뒤 **내 정보 → 테스트 계정 전환**에서 각 계정으로 이동해 새 초대를 수락합니다. 두 번째 수락 이후 세 계정 모두 단체 채팅을 사용할 수 있습니다.
3. 그룹에서 일정 후보 하나를 제안하고 세 계정에서 같은 일정에 투표합니다. 세 번째 투표로 일정이 정해지면 각자 **참석하고 보증금 예치하기**에서 반환 조건에 동의하고 테스트 예치를 진행합니다. 후보가 여러 개이거나 그룹이 4~6명이면 제안자가 결정합니다.
4. 약속 상세의 **개발용 · 약속 시간으로 이동**을 선택합니다. 세 계정에서 위치 확인에 동의하고 **개발용 · 약속 장소에서 체크인**을 진행하면 각자 본인의 테스트 환불 상태를 확인할 수 있습니다.
5. 내 정보의 개발용 시계로 기간 경계를 확인할 수 있습니다. 가상 시간 이동은 로컬 DB 전체에 적용됩니다.

**활동 기반 그룹**은 놀거리 탭에서 가상 사진 모임을 열어 체험할 수 있습니다. I는 활동을 저장하고 관심 공개에 동의합니다. E는 같은 활동에서 참여 의사를 공개한 친구를 선택해 그룹을 만듭니다. 인증을 마친 뒤 그룹의 **우리 그룹의 만남**에서 다음 활동, 퀘스트, 추억 지도 및 모임 준비를 엽니다. 운영자 가상 계정은 웹의 `/content-admin`에서 검토 큐를 확인합니다.

**V5 만남 의사와 번개약속**은 I 홈의 **오늘 뭐 하고 싶어요?**에서 시작합니다. 활동, 강도, 가능 시간과 공개 대상을 저장하면 해당 후보를 볼 수 있는 E의 지도와 목록에 반영됩니다. E 탐색에서 **만났던 친구**를 열거나 인증을 마친 그룹에서 **번개약속 제안**을 선택합니다. 함께 인증한 친구와 공개 장소를 고르고 초대를 보냅니다. 상대는 약속 탭의 **번개약속**에서 응답할 수 있습니다.

V4 DB는 `npm exec --yes --package=supabase@3.5.0 -- supabase migration up`으로 016~020을 추가합니다. 기존 데이터가 있는 환경에는 마이그레이션을 적용하고, 폐기 가능한 개발 DB에서만 Seed로 초기화합니다.

Mock 본인인증, 가상 사진, 경로, 결제 및 위치는 개발 기능입니다. 공개용 환경 변수와 로컬 테스트 계정은 [환경 변수 예시](.env.example) 및 [운영 체크리스트](PRODUCTION_CHECKLIST.md)를 참조합니다.

## 테스트

```bash
npm run lint
npm run typecheck
npm test
npm run test:db
npm run test:mono
npm run test:e2e
DONGNE_E2E_EXPERIENCE=1 npm run test:e2e
DONGNE_E2E_LIGHTNING=1 npm run test:e2e
npx expo-doctor
npx expo export --platform all
```

`test:db`와 `test:e2e`는 그룹과 테스트 거래를 생성하므로 폐기 가능한 로컬 DB에서 실행합니다. `test:db`는 실행 중인 Seed와 `psql`을 사용하고 가상 시계를 복구합니다. 격리된 스택은 `DONGNE_TEST_STACK_DIR`, `DONGNE_TEST_API_PORT`, `DONGNE_TEST_DB_PORT`로 지정할 수 있습니다. `test:e2e`는 Chrome과 실행 중인 Expo 웹 앱이 필요합니다. `DONGNE_E2E_URL`로 Expo 주소를, `DONGNE_E2E_API_PORT`로 Supabase 포트를 지정할 수 있습니다. 기본 Supabase 포트는 54321이며 결과 화면은 `screenshots/local/v3/`, `screenshots/local/v4/`, `screenshots/local/v5/`에 저장됩니다.

`npm test`는 Jest, 웹훅과 React Native의 JSX 텍스트 규칙을 검증합니다. UI 색상은 `test:mono`로 검사합니다. [시스템 구조](ARCHITECTURE.md) · [디자인 시스템](DESIGN_SYSTEM.md) · [구현 및 검증 현황](IMPLEMENTATION_STATUS.md)

DB 스키마를 바꾼 뒤 로컬 스택에서 TypeScript 계약을 다시 생성합니다.

```bash
npm exec --yes --package=supabase@3.5.0 -- supabase gen types typescript --schema public > src/infrastructure/supabase/database.types.ts
npm exec --yes --package=oxfmt -- oxfmt src/infrastructure/supabase/database.types.ts
```

V4의 구현 범위, 단계별 결과와 출시 전 검증 항목은 [V4 검증 보고서](V4_REPORT.md)에 정리했습니다.

V5의 추천 및 번개 정책, 카카오 설정과 검증 결과는 [V5 검증 보고서](V5_REPORT.md)에서 확인할 수 있습니다.

## V5.1 그룹과 번개약속

그룹 후보를 고르면 발송 화면에서 현재 조합의 대중교통 요건을 확인합니다. 기존 그룹에서 친구를 더 초대할 때도 적용합니다. 두 방향 모두 180분 이내이고 현재 캐시가 유효하면 초대 버튼이 열립니다. 확인 중에는 화면이 진행 상태를 자동으로 갱신합니다.

번개약속은 수락한 사람과 응답 가능한 초대 후보를 각각 보여 줍니다. 친구가 공개한 희망 활동과 가능 시간이 일치하면 초기값을 채우며 제안자가 발송 전에 변경할 수 있습니다. 생활권 지도의 묶음 마커에서 여러 얼굴을 보고 사진을 옆으로 넘길 수 있습니다.

`npm run test:structure`는 앱의 런타임 가져오기 구조를 확인합니다. DB, 기본 브라우저, 활동 및 번개약속 브라우저 검사는 시드 변경의 영향을 받으므로 각각 폐기 가능한 DB를 초기화한 뒤 실행합니다. 변경 내역은 [V5.1 검증 보고서](V5.1_REPORT.md)에서 확인할 수 있습니다.
