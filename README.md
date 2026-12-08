# Find Friend

**발견** · 사람이나 활동에서 시작합니다. 1:1 활동은 두 사람이 동의하면 확정됩니다. 공개 프로그램의 일정·장소·참가비는 로그인 전에도 확인하고 공유할 수 있습니다.

**내 일정** · 체험 신청, 결제 확인, 진행자 참석 확인과 후속 반 제안을 확인합니다. 직접 만드는 V7 약속과 기존 그룹 일정도 여기에 있습니다.

**활동 · 친구 · 내 정보** · 활동 카탈로그와 사람 탐색을 열고, 실제 만남으로 이어진 관계를 확인하거나 내 프로필과 공개 범위를 관리합니다.

**Find Friend AI** · 로컬 개발 웹의 활동 탭에서 이 컴퓨터의 Gemma와 대화합니다.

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

**웹 주소는 http://localhost:8081**입니다. 공개 목록에서 시작하며 체험에 신청할 때 로그인합니다. 가상 운영자 **한여름**으로 **내 정보 → 프로그램 운영**을 열어 로컬 예시를 만들 수 있습니다. AI는 **활동 → Find Friend AI**에서 사용합니다. `Ctrl+C`를 누르면 이번 `dev`가 시작한 서비스가 종료됩니다. 이전에 시작한 서비스는 계속 실행됩니다.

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

- [V8.2 체험과 결과](docs/V8.2_REPORT.md) · 1:1 약속, 프로그램 참가자 검색, 시설·모임 운영과 로컬 검증 결과를 확인합니다.
- [V8.1 결과](docs/V8.1_REPORT.md) · 구현 범위, 기존 DB 보존, 시나리오·성능 검사와 출시 준비를 확인합니다.
- [파일럿 운영 안내](docs/PILOT_OPERATIONS.md) · 운영자 진행 순서, 수납·환불 확인, A/B/C 운영과 지표를 확인합니다.
- [동네친구 체험 시나리오](docs/SCENARIOS.md) · 가입부터 그룹·약속, 놀거리, 운영자 검토와 로컬 AI까지 진행 단계와 결과를 확인합니다.
- [테스트 실행과 결과 확인](docs/TESTING.md) · 기존 앱 회귀, 챗봇 모의 검사, 실제 Gemma 검사와 벤치마크의 실행 순서와 통과 기준을 확인합니다.
- [V7 구현·검증 보고서](docs/V7_REPORT.md) · 새 약속과 재만남, 기존 데이터 보존, 검증 범위를 확인합니다.
- [V6.2.2 구현·검증 보고서](docs/V6.2.2_REPORT.md) · 친구 홈 개편, 스토리 공개 원칙, 이동 단계와 화면 비교를 확인합니다.
- [V6.2.1 구현·검증 보고서](docs/V6.2.1_REPORT.md) · 상황 카드, 그룹 모집, 기존 기록 보존과 측정 결과를 확인합니다.
- [V6.2 완료 보고서](docs/V6.2_REPORT.md) · 활동 매칭, 체험별 검사와 데이터 보존 결과를 확인합니다.
- [V6.1 완료 보고서](docs/V6.1_REPORT.md) · 새 기능, 데이터 보존, 실제 검사 결과와 남은 출시 과제를 확인합니다.
- [V6.0 완료 보고서](docs/V6.0_REPORT.md) · 데이터 보존, 하드웨어, 실행 설정과 실제 측정 결과를 확인합니다.

```bash
npm run lint
npm run typecheck
npm test
npm run test:backend
```

프로그램과 후속 반은 [V8.1 통합 검사](docs/TESTING.md#v81-통합-검사)에서 `npm run test:scenarios:v81`로 확인합니다. 사람·활동 탐색, 스토리, 제안과 재만남은 [별도 로컬 스택](docs/TESTING.md#v7-통합-검사)에서 `npm run test:scenarios:v7`로 검사합니다. [V7 직접 체험](docs/SCENARIOS.md#v7-사람과-활동으로-만나기)

## 저장소 구성

- `frontend/` · Expo 화면, 디자인, API 통신과 브라우저 테스트
- `backend/` · FastAPI, 모델 실행 스크립트와 로컬 Gemma 모델 위치
- `infrastructure/` · Supabase 설정·마이그레이션·Edge Functions, 지도 페이지
- `docs/` · [개발 기준](docs/DEVELOPMENT.md) · [앱과 서버 구조](docs/ARCHITECTURE.md) · [디자인 기준](docs/DESIGN_SYSTEM.md) · [버전별 변경](docs/RELEASES.md) · [출시 체크리스트](docs/PRODUCTION_CHECKLIST.md)
