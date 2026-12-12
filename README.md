# Find Friend

**홈** · **친구 그룹 매칭 시작**에서 가능한 시간과 매칭 조건을 고릅니다. 같은 그룹에 얼굴 사진과 기본 정보 공개를 동의한 네 명이 모두 수락하면 그룹이 열립니다.

**내 그룹** · 멤버 소개 카드 세 장을 확인하면 채팅이 열립니다. 채팅에서 추천된 첫 활동에 투표한 뒤 시간과 공개 장소를 정하세요. 참여하는 사람은 각자 예치하고 현장에서 체크인합니다. 공개 프로그램은 공유 후 각자 신청합니다.

**활동** · 그룹 대기 중에도 **무료**, **1만원 이하**, 구·동, 공강 시간으로 공개 활동을 찾고 개별 신청할 수 있습니다.

**대화와 내 정보** · 관심을 받은 사람이 수락하면 개인 대화를 열 수 있습니다. **내 포인트**에서 잔액과 획득·사용 내역을, **내 활동**에서 신청·수납·참석 상태를 봅니다. 공개 설정과 희망 활동은 **내 정보**에서 관리합니다.

## 바로 체험하기

Node.js와 npm, PostgreSQL 클라이언트 `psql`이 설치된 프로젝트 루트에서 실행합니다.

```bash
npm ci
npm run demo
```

[체험 앱 열기](http://localhost:8185) · **로그인 또는 가입 → 다른 테스트 계정**에서 정다은, 문여울 등 역할별 가상 계정을 고릅니다. **내 정보 → 테스트 계정 전환**으로 역할을 바꿀 수 있습니다.

| 할 일 | 명령 |
| --- | --- |
| 스택과 초기 데이터 수 확인 | `npm run demo:status` |
| 기다리지 않고 참석 화면 열기 | `npm run demo:time -- taekwondo-start` 또는 `npm run demo:time -- walk-start` 후 새로고침 |
| 친구 그룹 GPS 체험 시각으로 이동 | 약속 확정 후 `npm run demo:time -- friend-start` |
| 웹 종료 및 체험 기록 보존 | 터미널에서 `Ctrl+C` |
| 체험 DB 다시 준비 | 웹 종료 후 `npm run demo:reset` |
| 로컬 Gemma까지 실행 | `npm run demo -- --ai` |

체험 DB는 기본 개발 DB와 포트 및 저장 위치가 분리되어 있습니다. 재실행해도 신청·참석 기록이 이어집니다. 초기화하면 체험 중 생성한 데이터가 지워집니다. 첫 만남의 5,000원과 반환은 모의 기록으로 표시합니다. [직접 체험 순서와 결과](docs/SCENARIOS.md#v113-직접-체험)

## 준비

- Node.js 24 이상, npm, Git
- macOS Apple Silicon 또는 지원되는 Linux에서 실행하는 Supabase CLI 3.5.0. 루트 명령이 CLI와 로컬 런타임을 준비합니다.
- AI를 쓰려면 `uv`, Python 3.12 이상, `llama-server`가 필요합니다. 이 프로젝트는 llama.cpp 빌드 `b1b770d90`으로 검증했습니다.
- 기존 모델을 `backend/models/gemma/gemma-4-12B-it-qat-UD-Q4_K_XL.gguf`에 둡니다. 다른 파일을 사용하면 `backend/.env`의 `LLM_MODEL_PATH`를 바꿉니다. 상대 경로의 기준은 `backend/`입니다.
- DB 통합 테스트를 실행할 때 PostgreSQL 클라이언트 `psql`이 필요합니다.

## 설치와 실행

프로젝트 루트에서 실행합니다.

```bash
npm run setup
npm run dev
```

**웹 주소는 http://localhost:8081**입니다. 공개 목록에서 시작하며 체험에 신청할 때 로그인합니다. 가상 운영자 **한여름**으로 **내 정보 → 프로그램 운영**을 열어 로컬 예시를 만들 수 있습니다. AI는 **모든 활동 보기 → Find Friend AI**에서 사용합니다. `Ctrl+C`를 누르면 이번 `dev`가 시작한 서비스가 종료됩니다. 이전에 시작한 서비스는 계속 실행됩니다.

`npm run dev`는 로컬 Supabase의 적용 이력을 확인하고 대기 중인 마이그레이션을 자동으로 적용합니다. 적용 건수는 터미널에 표시됩니다. SQL 오류나 적용 순서 충돌이 있으면 개발 서버 시작을 중단합니다.

| 따로 실행할 때 | 명령 |
| --- | --- |
| Supabase 시작·상태·종료 | `npm run db:start` · `npm run db:status` · `npm run db:stop` |
| Gemma 시작·상태·종료 | `npm run ai:start` · `npm run ai:status` · `npm run ai:stop` |
| FastAPI | Supabase 실행 후 `npm run backend` |
| Expo 웹만 실행 | `npm run setup:local` 후 `npm run web` |
| AI 없이 앱만 처음 실행 | `npm ci`, `npm run db:start`, `npm run setup:local`, `npm run web` |
| 네이티브 미리보기 | `npm run ios` 또는 `npm run android`. Android 에뮬레이터는 Expo 설정의 Supabase 호스트를 `10.0.2.2`로 지정합니다. |

새 로컬 DB에는 체험용 계정 5개, 인증된 그룹과 정규 약속 각 1건, 예시 행사가 로드됩니다. 자동 검사 전용 계정은 [별도 테스트 DB](docs/TESTING.md#로컬-db와-브라우저에서-확인)에서 생성합니다. 업그레이드한 개발 DB에 가상 로그인을 열려면 해당 DB에서 `npm run setup:local-fixtures`를 실행합니다.

V5.1의 기본 로컬 DB가 있는 경우 기존 스택을 사용합니다. 이전 루트의 `.env.local`은 보존되며, Expo에서 별도 지정했던 값은 `frontend/.env.local`에 다시 설정합니다. `npm run setup:local`은 기존 프론트엔드 설정 파일을 덮어쓰지 않습니다.

### 주소와 설정

| 서비스 | 기본 주소 | 바꿀 때 |
| --- | --- | --- |
| Expo 웹 | `http://localhost:8081` | `DONGNE_WEB_PORT` |
| FastAPI | `http://127.0.0.1:8000` | `BACKEND_PORT` |
| llama.cpp | `http://127.0.0.1:8080/v1` | `LLM_BASE_URL` |
| Supabase API | `http://127.0.0.1:54321` | [별도 로컬 스택](docs/TESTING.md#로컬-db와-브라우저에서-확인) |

[루트 실행 설정 예시](.env.example) · [Expo 환경 변수 예시](frontend/.env.example) · [FastAPI와 모델 환경 변수 예시](backend/.env.example)

## 체험과 테스트

- [V13 친구 동반 소셜링](docs/SCENARIOS.md#v13-친구-동반-소셜링) · 초대장, 공통 일정, 그룹의 첫 약속과 장소 혜택
- [V13 개발과 검증 결과](docs/V13.0_REPORT.md) · 매칭 정책, 업그레이드, 브라우저 검증과 파일럿 조건
- [V12.1 구현과 검증](docs/V12.1_REPORT.md) · [보안 감사](docs/SECURITY_AUDIT.md) · [관측과 장애 대응](docs/OBSERVABILITY_RUNBOOK.md)
- [웹·DB 배포](docs/DEPLOYMENT_RUNBOOK.md) · [공급자 설정](docs/PROVIDER_SETUP.md) · [파일럿 운영](docs/PILOT_RUNBOOK.md) · [출시 체크리스트](docs/V12.1_RELEASE_CHECKLIST.md)
- [V11.3 직접 체험](docs/SCENARIOS.md#v113-직접-체험) · 4인 수락, 후보 교체, 채팅 투표, 개별 모의 예치와 GPS 체크인
- [V11.3 개발 보고서](docs/V11.3_REPORT.md) · 검증과 성능 비교, 파일럿 실행 방법
- [V11.2 회귀 체험](docs/SCENARIOS.md#v112-회귀-체험) · 가입과 설정, 채팅 초안, 활동 탐색, 참가와 운영
- [V11.2 개발 보고서](docs/V11.2_REPORT.md) · 앱과 DB 구조, 개선 전후 수치, 테스트 결과
- [V11.1 직접 체험](docs/SCENARIOS.md#v111-직접-체험) · 친구 그룹, 소개와 채팅, 포인트, 시간 투표, 여러 그룹의 개별 참가
- [V11.1 개발 보고서](docs/V11.1_REPORT.md) · 개선 전후 비교, 매칭·포인트 정책, 검증과 파일럿 항목
- [V10 직접 체험](docs/SCENARIOS.md#v10-직접-체험) · 가격·공강 조건, 각자 신청, 친구와 새 활동, 익명 희망 집계
- [V10 변경과 검증 결과](docs/V10_REPORT.md) · 동행 비교, 행동 단계, 테스트 결과와 출시 조건
- [V9.3 직접 체험](docs/SCENARIOS.md#v93-직접-체험) · 활동 당일, 공동 참석자 다시 찾기, 친구와 활동 고르기, 공급자 운영
- [V9.3 변경과 검증 결과](docs/V9.3_REPORT.md) · 화면 변경, 검색·편성 수치, 출시 조건
- [V9.2 직접 체험](docs/SCENARIOS.md#v92-직접-체험) · 소그룹 대화, 실제 참석 뒤 재검색, 품질 평가, 희망 활동
- [V9.2 변경과 검증 결과](docs/V9.2_REPORT.md) · 접근 권한, 데모, 성능과 파일럿
- [V9.1 변경과 검증 결과](docs/V9.1_REPORT.md) · 실제 화면과 행동 단계 비교
- [테스트 실행과 결과 확인](docs/TESTING.md#기능별-회귀-검사) · 격리 DB, Chromium, 검색 벤치마크
- [파일럿 운영 안내](docs/PILOT_OPERATIONS.md) · 운영자 권한, 참여·수납·환불, 신규 고객 기록
- [V8.3 구현과 검증 결과](docs/V8.3_REPORT.md) · 검색 개선, 호환성, 출시 준비
- [이전 버전과 업그레이드](docs/RELEASES.md)

```bash
npm run lint
npm run typecheck
npm test
npm run test:ai-gateway
npm run test:db
npm run test:e2e
```

DB와 Chromium 검사는 각각 임시 Supabase를 시작합니다. Chromium 설치와 기능별 선택 실행은 [테스트 안내](docs/TESTING.md#로컬-db와-브라우저에서-확인)를 참고하세요.

## 저장소 구성

- `frontend/` · Expo 화면, 디자인, API 통신과 브라우저 테스트
- `backend/` · FastAPI, 모델 실행 스크립트와 로컬 Gemma 모델 위치
- `infrastructure/` · Supabase 설정·마이그레이션·Edge Functions, 지도 페이지
- `docs/` · [개발 기준](docs/DEVELOPMENT.md) · [앱과 서버 구조](docs/ARCHITECTURE.md) · [디자인 기준](docs/DESIGN_SYSTEM.md) · [버전별 변경](docs/RELEASES.md) · [출시 체크리스트](docs/PRODUCTION_CHECKLIST.md)
