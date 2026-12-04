# 테스트 실행과 결과 확인

[설치와 실행](../README.md#설치와-실행)을 마친 뒤 프로젝트 폴더에서 실행합니다. 브라우저에서 직접 눌러 보려면 [세 계정 체험하기](SCENARIOS.md)를 따릅니다.

## 앱을 켜지 않고 확인

| 명령 | 무엇을 확인하나요? | 결과는 어디서 보나요? |
| --- | --- | --- |
| `npm run lint` | 코드 규칙 위반과 실수 | 터미널에 파일과 줄 번호가 나옵니다. 오류가 없어야 통과합니다. |
| `npm run typecheck` | TypeScript 타입과 함수 호출 | 터미널에 타입 오류가 나옵니다. 오류 없이 명령이 끝나면 통과입니다. |
| `npm run test:unit` | 일정·예치 요약, 지도 배치, API 응답 검증 등 빠른 단위 검사 | Jest의 `PASS`, `FAIL`, 마지막 테스트 수를 봅니다. |
| `npm test` | 단위 검사와 인증 웹훅, 카카오 경로 응답, React Native의 JSX 텍스트 규칙 | Jest와 Node 테스트 요약을 봅니다. 실패하면 해당 검사 이름과 오류가 표시됩니다. |
| `npm run test:structure` | 코드가 서로 순환 참조하거나 기능 모듈이 화면 경로를 가져오는지 확인 | 터미널에 검사한 파일 수가 나옵니다. 실패하면 가져오기 경로를 봅니다. |
| `npm run test:mono` | 앱 소스와 설정이 무채색을 유지하는지 확인 | 터미널에 검사한 파일 수가 나옵니다. 실패하면 색상 값과 파일을 봅니다. |
| `cd frontend && npx expo-doctor` | Expo 설정과 의존성 버전이 호환되는지 확인 | 마지막 통과 건수와 실패한 항목을 봅니다. |
| `npx expo export --platform all` | iOS·Android·웹 번들 생성 | 터미널의 내보내기 완료 메시지와 `dist/`를 봅니다. |

## 로컬 DB와 브라우저에서 확인

DB 검사와 아래 브라우저 검사 세 가지는 모두 가상 그룹과 테스트 거래를 만듭니다. **각 명령을 시작하기 전에 이 프로젝트 전용 폐기 가능한 로컬 DB를 [초기화](../README.md#설치와-실행)합니다. 초기화하면 그 DB의 개발 데이터가 삭제됩니다.**

- **DB 검사**는 실행 중인 로컬 Supabase, Seed, `psql`을 사용합니다.
- **브라우저 검사**는 위 로컬 Supabase에 연결된 Expo 웹 앱이 필요합니다. 다른 터미널에서 `npm run web`을 실행하고 `http://localhost:8081`이 열리면 테스트를 시작합니다. 기본 브라우저는 설치된 Chrome입니다.

| 명령 | 실행 흐름 | 결과는 어디서 보나요? |
| --- | --- | --- |
| `npm run test:db` | 테스트 계정과 DB 권한으로 추천·공개 범위, 그룹 정원·동시성, 투표·예치·환불, 활동·사진·콘텐츠, 번개약속과 작업 대기열을 검사합니다. | 터미널에서 검사별 이름과 `pass`·`fail` 합계를 봅니다. 실패하면 `not ok` 바로 아래 단언과 위치를 확인합니다. |
| `npm run test:e2e` | 세 계정으로 지도 선택 → 조합 경로 확인 → 그룹 초대·채팅 → 세 번째 투표 → 예치 실패·재시도 → 체크인·환불을 진행합니다. | `Three independent browser sessions passed`와 `V3 discovery`가 나오면 통과입니다. |
| `DONGNE_E2E_EXPERIENCE=1 npm run test:e2e` | 활동을 저장하고 관심을 공개한 친구로 그룹을 만듭니다. 첫 만남부터 퀘스트·추억 지도·모임 준비와 두 번째 만남을 검증합니다. 운영자와 일반 계정의 운영 화면 접근도 확인합니다. | 같은 완료 문구에 `V4 activity and group experiences`가 나오면 통과입니다. |
| `DONGNE_E2E_LIGHTNING=1 npm run test:e2e` | 활동 흐름에 만남 의사 저장·철회, 동성 필터, 기존 친구에게 번개 초대, 비대상 접근 차단, 수락·사진·취소 확인을 더합니다. | 같은 완료 문구에 `V5 intent, discovery and targeted lightning invitations`가 나오면 통과입니다. |

Chrome 대신 Chromium을 쓰려면 설치 후 원하는 브라우저 테스트 앞에 `DONGNE_E2E_CHANNEL=chromium`을 붙입니다.

```bash
npm exec --yes --package=playwright@1.65.2 -- playwright install chromium
DONGNE_E2E_CHANNEL=chromium npm run test:e2e
```

별도 로컬 스택에서 실행할 때는 DB 테스트에 `DONGNE_TEST_STACK_DIR`, `DONGNE_TEST_API_PORT`, `DONGNE_TEST_DB_PORT`를 지정합니다. 브라우저 테스트는 `DONGNE_E2E_URL`과 `DONGNE_E2E_API_PORT`를 사용합니다. 기본 Supabase API 포트는 54321입니다.

## 실패 확인과 캡처

- 브라우저 테스트가 화면 진행 중 실패하면 터미널의 오류 문구와 실패 지점을 먼저 봅니다. 각 브라우저 화면은 `screenshots/local/v3/`, `v4/`, `v5/` 중 해당 모드 폴더에 `failure-session-*.png`로 저장됩니다. 폴더의 파일 시각을 보면 이번 실행에서 남긴 캡처를 구분할 수 있습니다.
- 성공 화면도 필요하면 명령 앞에 `DONGNE_E2E_SCREENSHOTS=1`을 붙입니다. 가로 넘침 검사는 캡처 설정과 상관없이 실행됩니다. 로컬 캡처는 Git에서 제외합니다.
- GitHub의 **Actions → App checks**에서는 `quality`에서 정적 검사·테스트·의존성 감사·비밀값 검사·번들 생성을, `local-flows`에서 DB와 세 브라우저 테스트 결과를 봅니다. 캡처가 생성되면 실행 하단 **Artifacts**에서 받습니다. [검사 설정](../.github/workflows/checks.yml)
