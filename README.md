# 동네친구

먼저 다가가는 E 모드는 인증된 동네 친구를 초대하고, I 모드는 받은 그룹 초대에 응답합니다. 세 명이 합류하면 단체 채팅에서 첫 약속을 잡을 수 있는 Expo 앱입니다. E/I 모드는 내 정보에서 무료로 바꿀 수 있으며 기존 그룹, 약속, 보증금 기록은 계속 이용할 수 있습니다. 로컬에서는 가상 계정으로 가입부터 테스트 보증금 환불까지 진행할 수 있습니다.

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

iOS 시뮬레이터에서는 `npm run ios`로 같은 로컬 주소를 사용합니다. Android 에뮬레이터의 경우 `.env.local`에서 호스트를 `10.0.2.2`로 조정한 뒤 `npm run android`를 실행합니다. 기기와 개발 PC 사이의 LAN 주소는 Mock 로그인 허용 범위에 포함되지 않습니다. 네이티브 빌드와 배포는 EAS 개발 빌드 또는 플랫폼 도구가 필요합니다.

테스트 데이터를 초기화하려면 다음을 **이 프로젝트의 폐기 가능한 로컬 DB**에서만 실행합니다. 새로 작성한 로컬 데이터도 함께 삭제됩니다.

```bash
npm exec --yes --package=supabase@3.5.0 -- supabase db reset --local
```

## 세 계정으로 체험하기

1. **지우로 시작하기**로 E 홈을 엽니다. 직접 가입하려면 E 또는 I를 고르고 **계속하기 → 새 테스트 계정 가입**을 선택합니다. 이용 조건에 동의하고 테스트 PASS, 가상 프로필 사진 대조, 지역과 관심사를 설정합니다.
2. 지우의 홈에서 김서윤과 이준호를 선택하고 그룹을 만듭니다. **내 정보 → 테스트 계정 전환**에서 각 계정으로 이동해 I 홈에 도착한 새 초대를 수락합니다. 두 번째 수락 이후 세 계정 모두 단체 채팅을 사용할 수 있습니다. 김서윤에게는 시드 초대도 있으며, 박하린은 초대가 없는 I 홈을 보여 줍니다.
3. 그룹에서 약속 후보를 제안하고 세 계정에서 같은 일정에 투표합니다. 제안 계정에서 일정을 선택한 뒤 세 계정 모두 참석 신청과 테스트 예치를 진행합니다.
4. 약속 상세의 **개발용 · 약속 시간으로 이동**을 선택합니다. 세 계정에서 위치 확인에 동의하고 **개발용 · 약속 장소에서 체크인**을 진행하면 각자 본인의 테스트 환불 상태를 확인할 수 있습니다.
5. 내 정보의 개발용 시계로 기간 경계를 확인할 수 있습니다. 가상 시간 이동은 로컬 DB 전체에 적용됩니다.

Mock 본인인증, 가상 사진, 경로, 결제 및 위치는 개발 기능입니다. 공개용 환경 변수와 로컬 테스트 계정은 [환경 변수 예시](.env.example) 및 [운영 체크리스트](PRODUCTION_CHECKLIST.md)를 참조합니다.

## 테스트

```bash
npm run lint
npm run typecheck
npm test
npm run test:db
npm run test:mono
npx expo-doctor
npx expo export --platform all
```

`test:db`는 실행 중인 **로컬** Supabase, Seed, `psql`을 사용합니다. 테스트 계정이 바꾼 모드와 가상 시계를 복구하며, 정책 제약과 두 계정 사이의 WebSocket 전달을 확인합니다. UI 색상 리터럴은 `test:mono`로 검사합니다. [시스템 구조](ARCHITECTURE.md) · [디자인 시스템](DESIGN_SYSTEM.md) · [구현 및 검증 현황](IMPLEMENTATION_STATUS.md)
