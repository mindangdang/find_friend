# 개발 기준

## Expo

- Expo와 React Native 화면은 모바일, 성능, iOS·Android·웹 호환성을 우선합니다. Expo, EAS, React Native API를 바꾸기 전에 `package.json`에서 Expo 메이저 버전을 보고 같은 버전 문서를 읽습니다. 추가 API는 공식 문서 색인에서 찾습니다. [프로젝트 SDK 58](https://docs.expo.dev/versions/v58.0.0/) · [Expo 문서 색인](https://docs.expo.dev/llms.txt)
- Expo CLI는 `frontend/`에서 실행합니다. 패키지는 Expo 권장 모듈과 설치된 스킬을 먼저 확인하고, `npx expo install <package>`으로 추가합니다. 버전 불일치는 `npx expo-doctor`와 `npx expo install --fix`로 확인·해결합니다. `bun.lock`이 있는 환경에서는 `npx` 대신 `bunx`를 씁니다.
- 화면 진입은 Expo Router의 `frontend/src/app`과 `_layout.tsx`에 둡니다. `Link`, `router`, `useLocalSearchParams`는 `expo-router`에서 가져옵니다. 화면 상태, API 계약과 도메인 로직은 `frontend/src/features`에 둡니다. [Expo Router](https://docs.expo.dev/router/introduction.md)
- `frontend/ios/`, `frontend/android/`는 Continuous Native Generation을 따릅니다. 네이티브 설정은 `frontend/app.json`과 설정 플러그인에서 관리합니다. Expo Go에 없는 모듈은 `npx expo run:ios`, `npx expo run:android` 또는 EAS 개발 빌드에서 실행합니다.
- 클라우드 빌드·서명·출시는 `npx eas-cli@latest build`, `npx eas-cli@latest submit`, 무선 업데이트는 `npx eas-cli@latest update`를 사용합니다. Bun 환경에서는 `bunx eas-cli`를 사용합니다. [EAS 안내](https://docs.expo.dev/eas/index.md)

## 코드와 데이터

- TypeScript strict를 유지합니다. DB 변경은 Supabase 마이그레이션으로 추가합니다. 새 RPC의 요청·응답 타입을 구체적으로 정의하고 외부 응답을 화면에 전달하기 전에 검증합니다. 공개 RPC 타입은 로컬 마이그레이션 적용 후 다시 생성합니다. [DB 타입 생성](ARCHITECTURE.md#db-타입-갱신)
- 비공개 정보, 외부 제공자 연결, 권한과 상태 변경 규칙은 서버에 둡니다. 추천·초대·약속·보증금·활동의 판정은 [서버 규칙](ARCHITECTURE.md#서버-규칙)을 따릅니다. 공개 범위와 운영 Mock 차단을 먼저 검사하고, 외부 연동은 승인된 스테이징에서 검증합니다.
- 화면은 공통 컬러 토큰을 쓰고 사진의 원본 색을 유지합니다. 색상과 함께 아이콘·문구·포커스 윤곽선으로 상태를 전달합니다. Liquid Glass는 기존 탭과 필요한 조작부에 적용합니다. 디자인과 공식 기술 기준을 따라 라이트·다크, 작은 화면, 키보드 조작을 함께 확인합니다. [디자인 기준](DESIGN_SYSTEM.md)
- 신규 매칭과 공개 프로필의 접근 조건은 DB에서 재사용합니다. 전화번호 원문과 스토리 문구는 로그·분석 이벤트에 추가하지 않습니다. 기존 그룹·금융 기록은 앞으로 적용하는 마이그레이션으로 보존합니다. [서버 규칙](ARCHITECTURE.md#서버-규칙)

- 새 활동과 동의어·프리셋은 운영자의 **만남 활동 카탈로그**에서 관리합니다. 요청에서 받은 활동 ID와 사용자 입력은 서버 카탈로그의 정책으로 검증합니다. 기능에 따른 기준은 [V6.2 활동 매칭](ARCHITECTURE.md#v62-활동-매칭)을 참고합니다.
- 자연어 분석은 로컬 Gemma로만 실행합니다. 원문을 로그나 분석 이벤트에 저장하지 않고 모델 연결이 없어도 상세 조건을 직접 편집할 수 있게 합니다.
- 대표 상황과 시간·계절 추천은 카탈로그의 프리셋에서 관리합니다. 모집 공개는 구성원 동의로 열고, 자격과 정원은 신청·승인·초대 수락 시 서버에서 다시 검사합니다. [V6.2.1 서버 구조](ARCHITECTURE.md#v621-상황별-탐색과-그룹-모집)
- 독립적인 작업과 상세에는 주소가 있는 페이지를 씁니다. 짧은 선택은 현재 화면이나 한 단계의 시트에서 엽니다. 뒤로가기가 있는 조회는 기존 화면 위에 열고, 이미 변경이 끝난 로그인이나 호환 경로는 주소를 교체합니다. 브라우저 뒤로가기와 계정 전환을 확인합니다. [이동과 상태](ARCHITECTURE.md#v622-친구-홈과-스토리)

## V8.2 도메인 변경

1:1 변경은 V7 관계·약속 회귀와 V8.2 권한 검사를 함께 실행합니다. 공급자 변경은 플랫폼 운영·공급자 간 교차 접근·강사 출석·권한 회수와 V8.1 체험 회귀를 확인합니다. 테스트 DB 초기화는 별도 스택에서 실행합니다.

## 변경 후 확인

| 변경 | 실행 |
| --- | --- |
| 공통 | `npm run lint`, `npm run typecheck`, `npm test` |
| V8.1 프로그램·참석·결제·후속 반 | 임시 DB와 웹에서 `npm run test:scenarios:v81`. 공개 범위, 독립 신청, 정원 경합, 개별 동의, 진행자 참석과 원장을 확인합니다. |
| 공동 참여·가입 전 공개·공급자 원장 | `npm run test:scenarios:v83`. 정원·상태·테넌트는 격리 DB에서 확인하고 최신 홈에서 진입을 검증합니다. |
| V7 발견·제안·스토리·관계·공개 체험 | `npm run test:scenarios:v7`. 별도 DB와 같은 최신 웹 UI를 사용해 기존 약속·공개 정책을 검증합니다. |
| 코드 경계·가져오기 | `npm run test:structure` |
| 서버 규칙 | 임시 로컬 DB에서 `npm run test:db` |
| UI·이미지 등 앱 디자인 | `npm run test:design`, 모바일·데스크톱의 라이트·다크 화면 렌더링 |
| 지도·약속 흐름 | 임시 로컬 DB에 연결한 웹에서 `npm run test:e2e` |
| 활동·만남 의사·반복 만남 | 별도 로컬 스택에서 `npm run test:scenarios:v62`, 영향받은 기존 활동·번개·스토리 회귀 검사 |
| 상황 카드·그룹 모집 | DB용과 웹용 임시 스택에서 `npm run test:scenarios:v621`. 구성원 동의, 신청 상태, 동시 예약, 과거 약속과 채팅 접근을 확인합니다. |
| 친구 홈·스토리·탭 이동 | `npm run test:scenarios:v622`. 게시·교체·만료·지도 공개와 초대함, 검색 복귀, 역할 전환을 확인합니다. 약속·모집·지도 등 영향을 받는 기존 브라우저 검사도 실행합니다. |

새 기능에는 관련 있는 정상, 경계값, 권한, 동시성 테스트를 추가합니다. [테스트 실행과 결과 확인](TESTING.md)
