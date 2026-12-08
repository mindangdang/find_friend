# 테스트 실행과 결과 확인

[설치와 실행](../README.md#설치와-실행)을 마친 뒤 프로젝트 폴더에서 실행합니다. 브라우저에서 직접 눌러 보려면 [동네친구 체험 시나리오](SCENARIOS.md)를 따릅니다.

## 앱을 켜지 않고 확인

| 명령 | 무엇을 확인하나요? | 결과는 어디서 보나요? |
| --- | --- | --- |
| `npm run lint` | 코드 규칙 위반과 실수 | 터미널에 파일과 줄 번호가 나옵니다. 오류가 없어야 통과합니다. |
| `npm run typecheck` | TypeScript 타입과 함수 호출 | 터미널에 타입 오류가 나옵니다. 오류 없이 명령이 끝나면 통과입니다. |
| `npm run test:unit` | 일정·예치 요약, 지도 배치, API 응답 검증 등 빠른 단위 검사 | Jest의 `PASS`, `FAIL`, 마지막 테스트 수를 봅니다. |
| `npm test` | 단위 검사와 인증 웹훅, 카카오 경로 응답, React Native의 JSX 텍스트 규칙 | Jest와 Node 테스트 요약을 봅니다. 실패하면 해당 검사 이름과 오류가 표시됩니다. |
| `npm run test:structure` | 코드가 서로 순환 참조하거나 기능 모듈이 화면 경로를 가져오는지 확인 | 터미널에 검사한 파일 수가 나옵니다. 실패하면 가져오기 경로를 봅니다. |
| `npm run test:design` | 라이트·다크의 텍스트·컨트롤 대비, 키보드 포커스, 이미지 원본 색 | Node 테스트 요약의 4개 항목이 통과해야 합니다. |
| `cd frontend && npx expo-doctor` | Expo 설정과 의존성 버전이 호환되는지 확인 | 마지막 통과 건수와 실패한 항목을 봅니다. |
| `cd frontend && npx expo export --platform all` | iOS·Android·웹 번들 생성 | 터미널의 내보내기 완료 메시지와 `dist/`를 봅니다. |

## 로컬 DB와 브라우저에서 확인

DB 검사와 브라우저 검사는 테스트 그룹과 거래를 만듭니다. **개발 DB와 다른 임시 스택에서 실행합니다.** 새 임시 DB를 시작하거나 검사 사이에 임시 DB를 `npm exec --yes --package=supabase@3.5.0 -- supabase db reset --workdir <임시 스택 폴더>`로 초기화합니다. 초기화하면 지정한 DB의 데이터가 삭제됩니다.

- **DB 검사**는 `DONGNE_TEST_STACK_DIR`로 지정한 로컬 Supabase와 `psql`을 사용합니다. 경계·동시성 검사용 계정을 검사 시작 시 추가합니다.
- **브라우저 검사**는 임시 Supabase에 연결된 Expo 웹 앱에서 실행합니다. 기본 브라우저는 설치된 Chrome입니다.

| 명령 | 실행 흐름 | 결과는 어디서 보나요? |
| --- | --- | --- |
| `npm run test:db` | V6.2 활동 카탈로그와 그룹 조건, 기본 흐름과 양방향 추천, 지인 차단·직접 조회, 생활 패턴·신뢰 집계, 위시리스트·스토리, 초대 갱신, 신규 구성원과 사진 공유 권한을 검사합니다. | 터미널에서 검사별 이름과 `pass`·`fail` 합계를 봅니다. 실패한 SQL은 같은 임시 DB에서 `psql`로 실행하면 단언의 위치가 나옵니다. |
| `npm run test:e2e` | 세 계정으로 지도 선택 → 조합 경로 확인 → 그룹 초대·채팅 → 세 번째 투표 → 예치 실패·재시도 → 체크인·환불을 진행합니다. | `Three independent browser sessions passed`와 `V3 discovery`가 나오면 통과입니다. |
| `DONGNE_E2E_LIGHTNING=1 npm run test:e2e` | 활동 저장·공개부터 두 번째 만남, 퀘스트·추억 지도·모임 준비, 운영 권한, 만남 의사와 번개 초대까지 검증합니다. | 같은 완료 문구에 `V5 intent, discovery and targeted lightning invitations`가 나오면 통과입니다. |
| `DONGNE_E2E_SOCIAL=1 npm run test:e2e` | 360px와 390px, 데스크톱에서 조건 필터, 스토리 미리보기·지도·프로필, 지인 차단 및 해제를 확인합니다. | `V6.1 browser passed` 문구를 확인합니다. 캡처를 켜면 `screenshots/local/v6.1/`에 저장합니다. |

V6.2는 **`npm run test:scenarios:v62`**로 전체 실행합니다. 명령 뒤에 `-- db`, `-- browser`, `-- backend`를 붙여 필요한 범위만 확인할 수 있습니다.

| 선택 | 실행 흐름 | 통과 기준 |
| --- | --- | --- |
| `db` | 표준 활동·별칭·운영자 권한, 조건 조합·만료·비공개, 초대 전후 상태를 서버에서 검사 | `V6.2 활동 카탈로그`와 `V6.2 복수 만남 의사`, `pass` 합계 및 `fail 0` |
| `browser` | 독립 E/I 계정으로 의도 관리, 지도·목록, 자연어 초안, 스토리와 위시리스트 전환을 실제 조작 | `V6.2 browser passed` |
| `backend` | 모의 Gemma로 한국어 구조화, 무효 ID, 입력 한도, 장애와 수동 입력 복구를 검사 | pytest의 실패 0건과 통과·건너뜀 요약 |

범위별 수동 재현과 예상 서버 결과는 [V6.2 체험](SCENARIOS.md#v62-활동으로-친구-찾기)에서 확인합니다. 실제 모델은 아래 live 명령으로 별도 검사합니다.

**`npm run test:scenarios:v621`**은 AI 백엔드, DB, 브라우저 검사를 함께 실행합니다. 전체 실행에서는 대표 계정의 상태가 한 검사에서 다른 검사로 넘어가지 않도록 DB용 스택과 브라우저용 스택을 각각 지정합니다. 명령 끝에 `-- db`, `-- browser`, `-- backend`를 붙이면 해당 검사만 실행합니다.

| 범위 | 진행과 결과 확인 |
| --- | --- |
| DB | 상황 카드와 계정별 기록, 모집 동의, 신청 상태, 동시 승인·직접 초대와 기존 기록 보존을 검사합니다. `V6.2.1` 항목과 `fail 0`을 확인합니다. |
| 브라우저 | 분리된 E/I 세션에서 신청·승인·초대 수락·그룹 기록 확인을 진행합니다. 별도 신청 도중 실제 차단을 추가한 뒤 승인 거부를 확인합니다. `V6.2.1 browser passed` 메시지를 확인합니다. |
| AI 백엔드 | 기존 로컬 자연어 해석과 대화 회귀 검사를 실행합니다. 실제 모델을 요구하는 검사는 별도 live 명령으로 실행합니다. |

**`npm run test:scenarios:v622`**도 같은 `db`, `browser`, `backend` 범위를 지원합니다.

| 범위 | 진행과 결과 확인 |
| --- | --- |
| DB | 기존 통합 테스트에 통합 스토리와 E의 모집 조회 검사를 더합니다. 공개 범위·교체·만료·중복·차단, 상세 의도 보존, E의 직접 신청 차단을 검사합니다. `V6.2.2` 항목과 `fail 0`을 확인합니다. |
| 브라우저 | 360px 라이트, 390px 다크, 데스크톱에서 E/I 홈과 초대함을 엽니다. 스토리를 게시·교체·삭제하고 지도와 실패 재시도를 확인합니다. 키보드로 검색하고 뒤로 갔을 때 검색 조건과 모집 목록 스크롤을 확인합니다. E의 모집 상세와 명시적 I 전환을 거쳐 약속 기록을 엽니다. `V6.2.2 browser passed`를 확인합니다. |
| AI 백엔드 | 기존 모의 Gemma 회귀 검사를 실행합니다. pytest 요약에서 통과와 실제 모델 전용 건너뜀을 확인합니다. |

[V6.2.2 직접 체험](SCENARIOS.md#v622-친구-홈과-이동)에서 계정, 조작 순서와 화면별 결과를 확인합니다.

Chrome 대신 Chromium을 쓰려면 설치 후 원하는 브라우저 테스트 앞에 `DONGNE_E2E_CHANNEL=chromium`을 붙입니다.

```bash
npm exec --yes --package=playwright@1.65.2 -- playwright install chromium
```

DB 검사에는 `DONGNE_TEST_STACK_DIR`, `DONGNE_TEST_API_PORT`, `DONGNE_TEST_DB_PORT`를, 브라우저 검사에는 `DONGNE_E2E_URL`과 임시 Supabase의 `DONGNE_E2E_API_PORT`를 지정합니다.

<details>
<summary>기존 개발 DB와 별도로 검사하기</summary>

다음 예시는 새 임시 DB와 웹을 시작합니다. 루트에서 실행하고 첫 터미널을 열어 둡니다.

```bash
test_root=$(mktemp -d)
mkdir "$test_root/infrastructure"
cp -R infrastructure/supabase "$test_root/infrastructure/"
sed -e 's/54321/59621/' -e 's/54322/59622/' -e 's/54323/59623/' \
  infrastructure/supabase/config.toml > "$test_root/infrastructure/supabase/config.toml"
printf '%s\n' "$test_root"
DONGNE_DEV_STACK_DIR="$test_root/infrastructure" DONGNE_DEV_API_PORT=59621 DONGNE_DEV_DB_PORT=59622 \
  DONGNE_WEB_PORT=8087 BACKEND_PORT=8007 npm run dev
```

두 번째 터미널에서 아래 명령 중 하나를 실행합니다. DB 명령의 임시 경로는 첫 터미널의 `test_root` 경로로 바꿉니다. 다른 검사를 이어서 실행하려면 먼저 임시 DB를 초기화합니다. 완료 후 첫 터미널에서 `Ctrl+C`를 누릅니다.

```bash
test_root=/tmp/첫-터미널에-표시된-폴더
DONGNE_TEST_STACK_DIR="$test_root/infrastructure" DONGNE_TEST_API_PORT=59621 DONGNE_TEST_DB_PORT=59622 npm run test:db
DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 npm run test:e2e
DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 DONGNE_E2E_LIGHTNING=1 npm run test:e2e
DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 DONGNE_E2E_SOCIAL=1 DONGNE_E2E_SCREENSHOTS=1 npm run test:e2e
DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 DONGNE_E2E_SCREENSHOTS=1 npm run test:scenarios:v62 -- browser
DONGNE_E2E_STACK_DIR="$test_root/infrastructure" DONGNE_E2E_DB_PORT=59622 \
  DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 DONGNE_E2E_SCREENSHOTS=1 npm run test:scenarios:v621 -- browser
DONGNE_E2E_STACK_DIR="$test_root/infrastructure" DONGNE_E2E_DB_PORT=59622 \
  DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 DONGNE_E2E_SCREENSHOTS=1 npm run test:scenarios:v622 -- browser
DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_AI_API_URL=http://127.0.0.1:8007 npm run test:e2e:ai
```

V6.2.2 또는 V6.2.1 전체를 확인할 때는 위 스택에서 웹 앱을 실행한 상태로 DB 검사에 쓸 두 번째 임시 스택을 시작합니다. 다음 예시는 첫 번째 스택의 포트 59621~59623과 다른 포트를 사용합니다.

```bash
db_test_root=$(mktemp -d)
mkdir "$db_test_root/infrastructure"
cp -R infrastructure/supabase "$db_test_root/infrastructure/"
sed -e 's/54321/59721/' -e 's/54322/59722/' -e 's/54323/59723/' \
  infrastructure/supabase/config.toml > "$db_test_root/infrastructure/supabase/config.toml"
SUPABASE_EXPERIMENTAL_STACK=1 npm exec --yes --package=supabase@3.5.0 -- supabase stack install --runtime native --workdir "$db_test_root/infrastructure"
SUPABASE_EXPERIMENTAL_STACK=1 npm exec --yes --package=supabase@3.5.0 -- supabase stack start --runtime native --workdir "$db_test_root/infrastructure"
DONGNE_TEST_STACK_DIR="$db_test_root/infrastructure" DONGNE_TEST_API_PORT=59721 DONGNE_TEST_DB_PORT=59722 \
  DONGNE_E2E_STACK_DIR="$test_root/infrastructure" DONGNE_E2E_DB_PORT=59622 \
  DONGNE_E2E_URL=http://localhost:8087 DONGNE_E2E_API_PORT=59621 npm run test:scenarios:v622
```

</details>

## V7 통합 검사

위 절차로 **DB용과 브라우저용 임시 스택을 각각 준비**합니다. 전체 명령의 `DONGNE_TEST_*`, `DONGNE_E2E_*` 스택·API·DB 설정과 `DONGNE_E2E_URL`은 위 예시와 동일합니다. 마지막 명령을 `npm run test:scenarios:v7`로 바꿉니다. 브라우저는 현재 홈에서 같은 약속 기능에 진입합니다.

| 선택 실행 | 무엇을 확인하나요? | 결과는 어디서 보나요? |
| --- | --- | --- |
| `npm run test:scenarios:v7 -- db` | 조건 충족·정원·중복·권한·모의 예치·반환·체크인·재만남, 스토리와 공개 실험의 개인정보 보호 | `PASS v7-proposals.sql`, `PASS stories-v7.sql`, `PASS v7-market.sql`, `PASS V7 concurrent last seat`를 확인합니다. |
| `npm run test:scenarios:v7 -- browser` | 공개 체험, 다섯 탭, 스토리, 활동과 사람을 연결하는 탐색, 세 계정의 참여·동의·체크인·그룹 만들기 | `V7 browser passed`를 확인합니다. `DONGNE_E2E_SCREENSHOTS=1`은 `screenshots/local/v7/`에 화면을 저장합니다. |
| `npm run test:scenarios:v7 -- frontend` | 단위 검사와 네이티브 텍스트 규칙 | Jest와 Node 통과 수 및 `Native JSX text checks passed.`를 확인합니다. |
| `npm run test:scenarios:v7 -- backend` | 모의 Gemma와 기존 FastAPI 동작 | pytest의 통과·건너뜀 수를 확인합니다. |

기존 V6 브라우저 검사도 같은 홈을 사용합니다. [직접 체험](SCENARIOS.md#v7-사람과-활동으로-만나기)

같은 DB 검사 환경에서 `npm run test:db:v7 -- benchmark`를 실행합니다. 첫 줄은 기본 프로필 수입니다. 이후 각 줄의 `규모|요청|반복 수|p50 ms|p95 ms`를 확인합니다. 가상 계정과 검사 중 만든 약속은 측정이 끝나면 롤백합니다. [측정 결과와 범위](V7_REPORT.md#로컬-성능)

## V8.2 통합 검사

`npm run test:scenarios:v82`는 격리 DB, Chromium, AI와 프런트엔드 회귀를 실행합니다. 실행 범위를 좁히려면 뒤에 `-- db`, `-- browser`, `-- backend`, `-- frontend`를 붙입니다. DB와 브라우저를 함께 실행하는 경우 각 테스트에 별도 임시 스택을 지정합니다. [격리 설정](#로컬-db와-브라우저에서-확인)

| 범위 | 진행 | 결과 확인 |
| --- | --- | --- |
| DB | 공급자 두 곳의 신청·심사·권한 회수, 승인·수납·초대, 공개 취소, 출석 집계, 1:1 양쪽 동의와 일정 변경, 시설 체험에서 후속 반 편성까지 | 터미널의 `PASS supplier review`, `PASS purpose consent`, `PASS facility trial` |
| Chromium | 360px 라이트, 390px 다크, 데스크톱에서 공개 프로그램·로그인 복귀·계정별 운영·수납·사람 검색·1:1 수락·제삼자 차단 | `V8.2 browser passed`. 캡처를 켜면 `screenshots/local/v8.2/`에 저장 |
| AI | 로컬 모델의 모의 응답을 사용해 형식·인증·장애 처리를 검사 | pytest의 통과·건너뜀 요약. 실제 모델은 별도 live 검사 |

DB 성능을 재려면 새 테스트 스택에서 `npm run test:db:v82 -- benchmark` 또는 `npm run test:db:v82 -- benchmark-scaled`를 실행합니다. 마지막 JSON에서 데이터 규모, SQL 실행 시간과 요청별 표본 수를 확인합니다. 브라우저 명령에 `DONGNE_E2E_MEASURE=1`을 추가하면 홈과 상세 제목 표시까지의 시간을 함께 기록합니다. [측정 결과](V8.2_REPORT.md#로컬-성능)

## V8.1 통합 검사

위 예시의 DB용과 브라우저용 임시 스택을 준비합니다. 전체 실행에서는 두 스택을 구분하며 같은 연결 변수와 `npm run test:scenarios:v81`을 사용합니다.

| 선택 실행 | 이렇게 진행합니다 | 이렇게 확인합니다 |
| --- | --- | --- |
| `npm run test:scenarios:v81 -- db` | PostgreSQL의 비회원·사용자·운영자 권한으로 공개 조회부터 독립 신청, 두 사람의 개별 수납, 환불과 독립 재참여를 진행합니다. 프로그램 변경, 차단, 결제 만료와 경합도 검사합니다. | `PASS A–C`, `PASS D–E`, `PASS F–I`, `PASS J–K`를 확인합니다. |
| `npm run test:scenarios:v81 -- browser` | 360px 라이트, 390px 다크, 데스크톱에서 독립된 브라우저 세션을 사용합니다. 공개 링크와 로그인 복귀, 단독 신청, 사전·사후 상호 선택, 진행자 참석, 응답 건너뛰기, 후속 반 제안·수납·철회·환불·독립 재신청을 진행합니다. | `PASS V8.1` 메시지를 확인합니다. `DONGNE_E2E_SCREENSHOTS=1`은 주요 화면을 `screenshots/local/v8.1/`에 저장합니다. |
| `npm run test:db:v81 -- benchmark` | 같은 DB 시나리오에서 RPC의 SQL 실행 시각을 기록합니다. 주요 조회는 30번 더 실행합니다. | 첫 줄의 데이터 규모와 이후 각 줄의 `요청\|횟수\|p50 ms\|p95 ms`를 확인합니다. [측정 범위](V8.1_REPORT.md#로컬-성능과-조작-단계) |
| `npm run test:scenarios:v81 -- frontend` · `-- backend` | 기존 단위 검사와 FastAPI 모의 모델 검사를 선택할 수 있습니다. | Jest·Node·pytest 요약을 확인합니다. |

가상 프로그램만 넣으려면 브라우저용 임시 DB의 `DONGNE_E2E_STACK_DIR`, `DONGNE_E2E_API_PORT`, `DONGNE_E2E_DB_PORT`를 지정하고 `node frontend/tests/integration/experience-v81.mjs browser-setup`을 실행합니다. 체험 ID와 일정 ID를 반환합니다. [V8.1 직접 체험](SCENARIOS.md#v81-체험에서-후속-반으로)

## V8.3 출시 흐름

위와 같이 초기 데이터가 있는 임시 DB를 준비합니다. 브라우저는 해당 임시 API를 향하게 하고, DB 검사에 다른 스택을 지정하거나 브라우저 검사 전에 테스트 스택만 초기화합니다.

| 실행 | 진행 | 확인 |
| --- | --- | --- |
| `npm run test:scenarios:v83 -- db` | 프로그램 가입 전 공개·철회, 공동 동의와 각자의 승인·수납, 업체별 유입·수수료·환불을 역할별로 실행합니다. | 로그의 `PASS joint consent`와 종료 코드 0을 확인합니다. |
| `npm run test:scenarios:v83 -- browser` | 공개 링크에서 모의 로그인 요청 실패 후 재시도하고, 로그인 복귀·새로고침과 신규 계정 E/I를 확인합니다. 사람 검색에서 프로그램을 골라 두 브라우저로 공동 동의합니다. 로그아웃·계정 전환·만료된 세션·외부 복귀 URL과 보호 화면 진입을 검사합니다. | `PASS mobile login retry`와 종료 코드 0을 확인합니다. 모바일 가로 넘침 검사도 실행합니다. |
| `DONGNE_BENCH_SIZE=245 npm run test:benchmark` | 새 임시 DB에 합성 데이터를 넣고 현재 RPC와 053의 RPC를 같은 스냅샷에서 반복합니다. `1000`, `10000`도 선택할 수 있습니다. 규모별로 새 DB를 사용합니다. | 각 JSON 줄에서 `phase`, `label`, `rows`, `p50`, `p95`와 SQL 실행 계획을 봅니다. 결과 ID와 순서도 비교합니다. |
| `npm run test:benchmark -- --density` | 별도의 초기화된 임시 DB에서 같은 가상 프로그램의 활동 밀도 집계를 변경 전후 비교합니다. | `label`이 `density`인 값의 `p50`, `p95`와 새 응답의 `counts`에서 종료 예약 25건, 참석 24건을 확인합니다. |

[직접 체험](SCENARIOS.md#v83-사람에서-프로그램으로) · [측정 및 검증 결과](V8.3_REPORT.md)

## 실패 확인과 캡처

- 브라우저 테스트가 화면 진행 중 실패하면 터미널의 오류 문구와 실패 지점을 먼저 봅니다. 캡처를 켠 경우 `screenshots/local/` 아래 버전 폴더에서 `failure-session-*.png`를 확인합니다.
- 성공 화면도 필요하면 명령 앞에 `DONGNE_E2E_SCREENSHOTS=1`을 붙입니다. 가로 넘침 검사는 캡처 설정과 상관없이 실행됩니다. 로컬 캡처는 Git에서 제외합니다.
- GitHub의 **Actions → App checks**에서는 `quality`의 정적 검사·테스트·감사·번들 생성과 `local-flows`, `v7-flows`, `v81-flows`, `v82-flows`, `v83-flows`의 기능 회귀를 봅니다. 캡처가 생성되면 실행 하단 **Artifacts**에서 받습니다. [검사 설정](../.github/workflows/checks.yml)

## 로컬 AI 검사

| 명령 | 무엇을 확인하나요? | 어떻게 진행하고 확인하나요? |
| --- | --- | --- |
| `npm run test:backend` | 인증·Origin, 요청 검증, 토큰 한도, 스트림·장애·취소·동시 처리 | `npm run setup` 후 실행합니다. pytest가 항목별 실패 원인과 통과 건수를 표시합니다. 모의 모델을 사용합니다. |
| `npm run test:ai:live` | 실제 Gemma의 한국어 만남 의사 초안, 토큰 한도, SSE와 취소 후 복구 | `npm run ai:start` 후 실행합니다. pytest의 `live` 테스트 세 개가 통과해야 합니다. 이 검사는 Supabase 인증을 모의 처리합니다. |
| `npm run test:e2e:ai` | 웹 진입, 스트리밍과 후속 질문, 복사, 중지·새 대화, 모델 재시작·재시도, 모바일 | 폐기 가능한 로컬 DB에 `npm run dev`로 연결한 뒤 별도 터미널에서 실행합니다. 브라우저가 모델을 종료·재시작하므로 공유 중인 모델에서는 실행을 피합니다. 마지막 `Real Gemma browser passed`가 통과 기준입니다. |
| `npm run ai:bench` | 첫 토큰 지연과 전체 시간, 처리량, RAM, 두 건의 대기와 취소 자원 회수 | 모델을 켜고 다른 대화가 없을 때 실행합니다. 터미널의 JSON에서 단일·후속·동시·취소 측정값을 봅니다. |

별도 스택으로 `dev`를 실행할 때 `DONGNE_DEV_STACK_DIR`, `DONGNE_DEV_API_PORT`, `DONGNE_DEV_DB_PORT`를 사용합니다. 웹·FastAPI 기본 포트를 바꿨으면 E2E 실행 시 `DONGNE_E2E_URL`과 `DONGNE_E2E_AI_API_URL`도 맞춥니다.
