# 동네친구

E모드 : 친해지고 싶은 다른 유저를 간택해 여러가지 활동 진행

I모드 : 하고 싶은 것, 현재 상태 등을 통해 적극적으로 간택당하기

친구 : 대중교통으로 양쪽 모두 3시간 이내, 위아래 3살 차이까지 추천 가능.

## 준비

- Node.js 24 이상, npm, Git
- macOS 또는 Linux에서 실행할 로컬 Supabase CLI 3.5.0
- DB 통합 테스트를 실행할 때 PostgreSQL 클라이언트 `psql`
- 모바일 미리보기는 iOS 시뮬레이터 또는 Android 에뮬레이터. 웹은 브라우저만 필요합니다.

## 설치와 실행

프로젝트 폴더에서 실행합니다.

```bash
npm ci
npm exec --yes --package=supabase@3.5.0 -- supabase stack install --runtime native # 최초 실행시
npm exec --yes --package=supabase@3.5.0 -- supabase stack start --runtime native # Supabase 로컬 서버 실행
npm exec --yes --package=supabase@3.5.0 -- supabase migration up # DB 마이그레이션 적용
npm run setup:local # 로컬 환경 설정
npm run web -- --clear # 앱 실행
```
iOS 시뮬레이터 : `npm run ios`

Android 에뮬레이터 : `.env.local`에서 호스트를 `10.0.2.2`로 조정한 뒤 `npm run android`

기본 Expo 웹 포트: 8081

최초 Supabase 시작 시 마이그레이션과 가상 사용자 30명이 로드됩니다.
`setup:local`은 로컬 API URL, 공개용 키, Mock 모드만 Git에서 제외된 `.env.local`에 씁니다.
기존 설정은 그대로 사용하므로 다른 프로젝트의 설정이 있으면 `.env.example`과 비교해 해당 값을 조정합니다.

기존 개발 데이터를 유지하며 실제 에디터 레시피가 마이그레이션에서 추가됩니다.
새 가상 행사와 그룹 예시까지 필요하면 빈 개발 DB에서 Seed를 실행합니다.
기존 시드 기반 로컬 DB의 Mock 등록은 `npm run setup:local-fixtures`를 사용합니다.
기기와 개발 PC 사이의 LAN 주소는 Mock 로그인 허용 범위에 포함되지 않습니다. 네이티브 빌드와 배포는 EAS 개발 빌드 또는 플랫폼 도구가 필요합니다.


테스트 데이터 초기화는 **이 프로젝트의 폐기 가능한 로컬 DB**에서만 실행합니다. 새로 작성한 로컬 데이터도 함께 삭제됩니다.

```bash
npm exec --yes --package=supabase@3.5.0 -- supabase db reset
```

## 체험과 테스트

- [세 계정으로 체험하기](docs/SCENARIOS.md) · 지도에서 친구를 고르고 그룹 만들기, 활동으로 다시 만나기, 번개약속 보내기를 직접 해봅니다.
- [테스트 실행과 결과 확인](docs/TESTING.md) · 각 테스트가 확인하는 기능과 실행 순서, 성공·실패를 확인하는 방법입니다.

빠르게 확인할 때는 아래 명령을 실행합니다.

```bash
npm run lint
npm run typecheck
npm test
```

## 더 보기

[개발 기준](docs/DEVELOPMENT.md) · [앱과 서버 구조](docs/ARCHITECTURE.md) · [디자인 기준](docs/DESIGN_SYSTEM.md) · [버전별 변경 기록](docs/RELEASES.md) · [출시 체크리스트](docs/PRODUCTION_CHECKLIST.md)

개발용 환경 설정은 [환경 변수 예시](.env.example)를 참고합니다.
