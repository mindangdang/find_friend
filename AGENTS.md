This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## 동네친구 정책

- 인증된 만 19세 이상만 활성 사용자다. 본인인증과 얼굴 대조를 따로 검증하며 사진 변경 시 다시 대조한다.
- 친구 노출은 나이 차이 3세, 양방향 대중교통 시간 90분, 활성·인증 상태 및 차단을 서버와 RLS에서 함께 검사한다. 실제 거주 좌표와 원본 체크인 좌표를 다른 사용자나 분석 이벤트에 포함하지 않는다.
- 새 그룹은 E 모드가 초대 수신을 켠 I 모드 친구 2~5명과 만든다. 기존 그룹·약속·보증금은 모드에 관계없이 기존 권한대로 제공한다. 발송된 유효 초대에는 당시의 E/I 설정을 다시 요구하지 않는다.
- 그룹은 3~6명이다. 세 명이 합류하면 단체 채팅을 열고 활성화 후 14일 내 첫 만남 인증이 없으면 만료한다. 1:1 채팅을 추가하지 않는다.
- 결제와 환불은 서버에서 처리하고 멱등성을 유지한다. 유효 체크인은 본인의 전액 환불을 처리하고 미인증·GPS 장애는 심사로 보낸다.
- 서버 시간과 UTC 저장, Asia/Seoul 화면 표시를 유지한다. Mock은 로컬 Seed와 개발 빌드에서만 활성화한다. 실제 결제 및 개인 데이터 전송은 승인된 연동에서만 진행한다.
- E 탐색 지도에는 승인된 추천 사용자와 행정구 또는 생활권만 전달한다. 지도 위치의 근거로 거주 좌표를 사용하지 않는다.
- 정확히 세 명이고 유효 후보가 하나면 세 번째 유효 투표에서 일정을 정한다. 참석·예치 동의는 약속 버전별로 받는다.
- 체크인 Challenge는 계정·약속·버전에 묶고 일회용으로 소비한다. 좌표와 기기 무결성의 검증 책임은 서버에 둔다.
- Expo TypeScript는 strict로 유지한다. DB 변경은 Supabase 마이그레이션으로 작성한다. 비공개 데이터 및 상태 변경을 앱 코드로 옮기지 않는다.
- 밝고 어두운 테마 모두 RGB 채널 값이 같은 시맨틱 토큰을 사용한다. 새 강조색을 추가하지 않는다. 상태는 명도, 테두리, 아이콘과 텍스트로 전달한다. 디자인 리소스와 프로필의 화면 표시는 무채색으로 처리한다. 세부 기준은 [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)를 따른다.
- 변경 종료 전 `npm run lint`, `npm run typecheck`, `npm test`를 실행한다. 서버 규칙을 변경하면 README 절차로 실행한 로컬 스택에서 `npm run test:db`를 실행한다.
- UI 또는 앱 디자인 리소스를 변경하면 `npm run test:mono`와 화면 렌더링을 확인한다.
- 약속 또는 지도 사용자 흐름 변경 시 로컬 Expo와 세 세션으로 `npm run test:e2e`를 실행한다.

## V4 활동 및 반복 만남

- 기능별 화면, API 계약 및 도메인 로직은 `src/features`에 둔다. Expo Router 경로는 화면 진입을 담당한다. 공개 RPC 타입은 마이그레이션 이후 로컬 DB에서 생성하고, 응답은 화면에 전달하기 전에 검증한다.
- 활동 출처와 상업 사용 조건을 확인한다. 실제 행사는 운영 검수 후 게시하고 종료 시 추천에서 제외한다. Mock 소스와 작업은 개발 DB에서만 활성화한다.
- 위시리스트는 비공개로 저장한다. 활동 추천에는 별도 동의와 기존 E/I 자격을 확인한다. 그룹 사진은 별도 비공개 버킷에 보관하고, 원본 메타데이터 제거와 그룹·차단 상태의 서버 검사를 거친다.
- Liquid Glass는 기존 탭·내비게이션 같은 제어면에 사용한다. 관련 화면 작업에서는 설치된 디자인 Skill과 기술 공식 문서를 참조하고, 기능을 변경하면 로컬 DB·브라우저 테스트를 함께 갱신한다.
