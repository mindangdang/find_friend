# 개발 기준

## Expo

- Expo와 React Native 화면은 모바일, 성능, iOS·Android·웹 호환성을 우선합니다. Expo, EAS, React Native API를 바꾸기 전에 `package.json`에서 Expo 메이저 버전을 보고 같은 버전 문서를 읽습니다. 추가 API는 공식 문서 색인에서 찾습니다. [프로젝트 SDK 58](https://docs.expo.dev/versions/v58.0.0/) · [Expo 문서 색인](https://docs.expo.dev/llms.txt)
- Expo CLI는 `frontend/`에서 실행합니다. 패키지는 Expo 권장 모듈과 설치된 스킬을 먼저 확인하고, `npx expo install <package>`으로 추가합니다. 버전 불일치는 `npx expo-doctor`와 `npx expo install --fix`로 확인·해결합니다. `bun.lock`이 있는 환경에서는 `npx` 대신 `bunx`를 씁니다.
- 화면 진입은 Expo Router의 `frontend/src/app`과 `_layout.tsx`에 둡니다. `Link`, `router`, `useLocalSearchParams`는 `expo-router`에서 가져옵니다. 화면 상태, API 계약과 도메인 로직은 `frontend/src/features`에 둡니다. [Expo Router](https://docs.expo.dev/router/introduction.md)
- `frontend/ios/`, `frontend/android/`는 Continuous Native Generation을 따릅니다. 네이티브 설정은 `frontend/app.json`과 설정 플러그인에서 관리합니다. Expo Go에 없는 모듈은 `npx expo run:ios`, `npx expo run:android` 또는 EAS 개발 빌드에서 실행합니다.
- 클라우드 빌드·서명·출시는 `npx eas-cli@latest build`, `npx eas-cli@latest submit`, 무선 업데이트는 `npx eas-cli@latest update`를 사용합니다. Bun 환경에서는 `bunx eas-cli`를 사용합니다. [EAS 안내](https://docs.expo.dev/eas/index.md)

## 체험 DB

`npm run demo`는 현재 체크아웃에 연결된 별도 로컬 DB를 사용합니다. 마이그레이션을 적용한 뒤 `infrastructure/supabase/fixtures/demo/`에서 기본 계정, 활동 교류, 공동체 품질과 친구 그룹 데이터를 한 번씩 준비합니다. 기능 테스트의 데이터는 임시 DB에서 관리합니다.

스택 확인은 `npm run demo:status`, 웹 종료 후 체험 데이터 초기화는 `npm run demo:reset`을 사용합니다. [직접 체험 순서](SCENARIOS.md#v10-직접-체험)

## 코드와 데이터

- TypeScript strict를 유지합니다. DB 변경은 Supabase 마이그레이션으로 추가합니다. 새 RPC의 요청·응답 타입을 구체적으로 정의하고 외부 응답을 화면에 전달하기 전에 검증합니다. 공개 RPC 타입은 로컬 마이그레이션 적용 후 다시 생성합니다. [DB 타입 생성](ARCHITECTURE.md#db-타입-갱신)
- 기능 외부에 공개하는 요청과 타입은 `api.ts`와 `contract.ts`에 둡니다. 다른 기능에서 조합하는 화면은 `scripts/check-imports.mjs`에 소비자와 용도를 기록합니다. 초안은 폼에서, 서버 캐시는 계정별 요청 키에서 관리합니다. [기능 경계](ARCHITECTURE.md#기능-경계)
- 비공개 정보, 외부 제공자 연결, 권한과 상태 변경 규칙은 서버에 둡니다. 추천·초대·약속·보증금·활동의 판정은 [서버 규칙](ARCHITECTURE.md#서버-규칙)을 따릅니다. 공개 범위와 운영 Mock 차단을 먼저 검사하고, 외부 연동은 승인된 스테이징에서 검증합니다.
- 화면은 공통 컬러 토큰을 쓰고 사진의 원본 색을 유지합니다. 색상과 함께 아이콘·문구·포커스 윤곽선으로 상태를 전달합니다. Liquid Glass는 기존 탭과 필요한 조작부에 적용합니다. 디자인과 공식 기술 기준을 따라 라이트·다크, 작은 화면, 키보드 조작을 함께 확인합니다. [디자인 기준](DESIGN_SYSTEM.md)
- 신규 매칭과 공개 프로필의 접근 조건은 DB에서 재사용합니다. 전화번호 원문과 스토리 문구는 로그·분석 이벤트에 추가하지 않습니다. 기존 그룹·금융 기록은 앞으로 적용하는 마이그레이션으로 보존합니다. [서버 규칙](ARCHITECTURE.md#서버-규칙)

- 새 활동과 동의어·프리셋은 운영자의 **만남 활동 카탈로그**에서 관리합니다. 요청에서 받은 활동 ID와 사용자 입력은 서버 카탈로그의 정책으로 검증합니다. 기능에 따른 기준은 [V6.2 활동 매칭](ARCHITECTURE.md#v62-활동-매칭)을 참고합니다.
- 자연어 분석은 로컬 Gemma로만 실행합니다. 원문을 로그나 분석 이벤트에 저장하지 않고 모델 연결이 없어도 상세 조건을 직접 편집할 수 있게 합니다.
- 대표 상황과 시간·계절 추천은 카탈로그의 프리셋에서 관리합니다. 모집 공개는 구성원 동의로 열고, 자격과 정원은 신청·승인·초대 수락 시 서버에서 다시 검사합니다. [V6.2.1 서버 구조](ARCHITECTURE.md#v621-상황별-탐색과-그룹-모집)
- 독립적인 작업과 상세에는 주소가 있는 페이지를 씁니다. 짧은 선택은 현재 화면이나 한 단계의 시트에서 엽니다. 뒤로가기가 있는 조회는 기존 화면 위에 열고, 이미 변경이 끝난 로그인이나 호환 경로는 주소를 교체합니다. 브라우저 뒤로가기와 계정 전환을 확인합니다. [이동과 상태](ARCHITECTURE.md#v622-친구-홈과-스토리)

새 코드는 규칙과 데이터를 소유하는 기능에 둡니다. 여러 기능에서 동일한 표시·조작에 쓰고 업무 상태에 의존하지 않는 UI는 공통 컴포넌트로 옮길 수 있습니다. 새 의존성은 기존 코드로 구현할 수 있는지, Expo 지원 범위와 설치·번들 비용을 확인한 뒤 추가합니다. 레거시 코드는 앱 링크, 실험 플래그, 스크립트, SQL 적용 이력을 추적한 뒤 제거하거나 유지 근거를 기록합니다.

## 변경 후 확인

| 변경 | 실행 |
| --- | --- |
| 공통 | `npm run lint`, `npm run typecheck`, `npm test` |
| 코드 경계·가져오기 | `npm run test:structure` |
| UI·이미지 등 앱 디자인 | `npm run test:design`, 모바일·데스크톱의 라이트·다크 화면 렌더링 |
| AI 게이트웨이 | `npm run test:ai-gateway` |
| 서버 규칙 | `npm run test:db -- <검사명>` |
| 웹 흐름 | `npm run test:e2e -- <검사명>` |

1:1을 바꾸면 `meeting-proposals`와 `supplier-direct-meetings`를 함께 실행합니다. 공급자를 바꾸면 `supplier-direct-meetings`와 `program-enrollment`를 함께 실행합니다. 공동 참여·가입 전 공개·공급자 원장은 `joint-enrollment`의 DB와 브라우저에서 확인합니다.

새 기능에는 관련 있는 정상, 경계값, 권한, 동시성 테스트를 추가합니다. [기능별 회귀 검사](TESTING.md#기능별-회귀-검사)

## V9 검증과 데이터 정리

[체험 스택](SCENARIOS.md#v9-직접-체험)에서 화면과 가상 계정을 확인하고 [격리 검사](TESTING.md#v9-활동과-참가자-교류)에서 공개·대화·공동 참여를 확인합니다. 데모 보강 스크립트는 지정된 로컬 체험 스택의 식별자를 검사하고 한 번만 실행합니다. 일반 개발 데이터 정리는 읽기 전용 조사, 연결 데이터와 복구 범위 검토, 사용자 승인 순서로 진행합니다.

## V9.3 체험 실행

`npm run demo:status`에서 웹·AI 상태와 격리 DB의 시각 및 초기 데이터 수를 확인합니다. 정상 종료는 실행한 터미널에서 `Ctrl+C`를 사용합니다. 중복 실행은 로컬 시작 잠금에서 차단합니다. 비정상 종료된 잠금은 다음 실행에서 상태를 확인해 복구합니다. 데모 DB를 초기화하기 전에 보존할 신청·운영 기록이 있는지 확인합니다.

## V10 탐색 계약 확인

웹 필터와 SQL 수요 매칭에서 서울 시각의 경계값을 함께 확인합니다. 공개 응답에 추가하는 선택 필드는 이전 응답과 기존 데이터에서도 읽히도록 합니다. 운영 비용·희망 집계·친구 추천의 권한과 기존 모의 수납·환불 흐름은 [V10 검사](TESTING.md#v10-활동-탐색과-공급)에서 확인합니다.

## V11 작업 경계

- 포인트 정책 변경은 `friend_point_policy` 버전과 원장 이력을 함께 관리합니다. 클라이언트는 서버 정책의 비용을 표시하고 포인트 거래를 직접 기록할 수 없습니다.
- 매칭 작업은 적용된 로컬 스택에서 SQL 마이그레이션의 10분 작업으로 실행됩니다. 즉시 상태 확인은 검증용 모의 스택에서만 실제 매칭을 실행합니다.
- 데모 시드는 격리된 데모 스택 식별자와 고정 DB 포트를 확인한 뒤 한 번만 로드합니다. 개발 DB와 데모 DB를 분리합니다. SQL 변경과 구버전 데이터의 공존은 격리 스택에서 확인합니다.
- 서버 실행이 제한된 작업에서는 허용 범위의 정적 검사와 단위 검사를 실행하고, 대기 중인 DB·웹·AI·데모 검증과 확인 근거를 보고서에 기록합니다. [테스트 절차](TESTING.md#v11-친구-그룹과-포인트)

## V11.1 변경 검증

- 소개와 매칭 상태, 그룹 활동, 공개 프로그램은 각 RPC에서 공개 범위와 바뀐 데이터의 접근 조건을 확인합니다. 변경 후 [업그레이드와 친구 그룹 검사](TESTING.md#v111-업그레이드와-친구-그룹)를 실행합니다.
- 보정 SQL을 새 마이그레이션에 추가하고 V10·V11·V11.1 데이터를 검증합니다. 인덱스 검토에 필요한 실행 계획은 `node scripts/test-suites.mjs upgrade --plans`로 확인합니다.
