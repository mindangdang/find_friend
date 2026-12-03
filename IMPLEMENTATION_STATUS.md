# 구현 현황

## 구현된 기능

| 영역 | 구현 |
| --- | --- |
| 가입·설정 | E/I 선택과 모드 전환, I의 새 초대 수신 일시 중지. 이용 조건, 이메일 OTP, 테스트 본인·얼굴 인증, 지역·관심사·프로필 등록. 기존 사용자는 선택 전에도 그룹과 약속을 이용할 수 있습니다. |
| E 홈 | 초대를 받을 수 있는 I를 추천하고 공통 관심사와 대중교통 시간을 표시합니다. 2~5명을 선택해 그룹 이름과 소개를 작성하고 초대를 보냅니다. 성인·본인 및 얼굴 인증·나이 차이·대중교통 시간·차단 조건을 서버에서 검사합니다. |
| I 홈 | 받은 초대에서 그룹 목적, 초대한 친구와 참여 중인 사람을 확인하고 바로 응답합니다. 빈 화면에서 수신 상태를 알리고 프로필, 그룹, 약속, 모드 변경으로 이어집니다. |
| 그룹 | 3~6명, 초대·수락, 3명부터 활성화, 읽지 않은 메시지와 답장, Realtime 단체 채팅, 첫 만남 전 14일 시한 |
| 약속 | 일정 후보·투표·선정, 참석 신청, 테스트 예치 후 확정, 취소·재투표·재동의 |
| 만남 | 기기 위치 입력과 Mock 위치, 서버의 거리·시간·정확도 검증, 3명 체크인 후 만남 인증, 개인별 테스트 환불 |
| 운영 | 차단과 신고, 심사 및 이의제기, 앱 내 알림, 푸시 발송 대기열, 감사 이벤트와 집계용 SQL 뷰 |
| 디자인 | 시스템 라이트·다크, 무채색 사진·앱 아이콘, 상태별 문구와 아이콘, 하단 탭·입력·주요 동작의 플랫폼별 Liquid Glass와 대체 표면. [디자인 시스템](DESIGN_SYSTEM.md) |

가입과 사진 인증, 경로 조회, 예치·환불, 위치에 개발용 Mock Provider가 있습니다. 로컬 시드는 가상 사용자 30명과 그룹·약속 상태를 제공합니다. 운영 마이그레이션의 기본 설정은 Mock을 비활성화합니다.

## 저장소 점검

- 참조가 없는 Expo 템플릿 아이콘 설정과 리소스 3개를 삭제했습니다. 실제 앱·파비콘·스플래시는 `assets/generated/`를 사용합니다.
- `.gitignore`에 에디터 설정, 빌드·테스트 리포트, 로컬 스크린샷, 인증서·서명 파일, 서비스 계정 파일과 SQLite 패턴을 추가했습니다. 의존성 잠금 파일과 테스트 자료는 버전 관리에 포함합니다.
- 로컬 Git에서 도달 가능한 커밋 5개와 현재 작업 트리의 추적 및 배포 대상 파일을 점검했습니다. 서비스 역할 JWT, 키·인증서 패턴과 알려진 민감 파일명에서 유효한 후보가 나오지 않았습니다. 로컬의 무시된 환경 파일과 실제 사업자 계정은 검사 범위 밖입니다. 시드의 계정·위치·거래는 가상 데이터입니다.

## 검증 결과

- `npm run lint`, `npm run typecheck`, `npm test` 통과. Jest 4개와 웹훅 테스트 1개를 확인했습니다. `npx expo-doctor` 20/20 항목을 통과했습니다.
- 로컬 Supabase `npm run test:db` 9개 통과. 최초 모드 선택, 양방향 모드 전환, 추천 갱신, 일시 중지, 기존 초대의 수락·거절과 RLS를 확인했습니다. 그룹 활성화, 실제 WebSocket 메시지 전달, 일정 투표와 변경, 체크인과 개별 환불, 심사 및 기한 만료 테스트도 유지했습니다.
- `npm run test:mono`로 36개 파일의 색상 리터럴을 검사했습니다. UI 래스터 23개도 디코딩 후 전체 픽셀의 RGB 채널이 일치했습니다.
- Expo Web·iOS·Android 번들 생성에 성공했습니다.
- Chromium에서 로컬 Supabase를 연결해 가입과 모드 전환, E의 그룹 생성, I의 초대 수락과 수신 일시 중지, 채팅 발송, 보증금과 개발용 GPS 체크인 결과를 확인했습니다. 390px 모바일과 1440px 데스크톱, 다크 모드, 키보드 포커스, 모션 감소 설정을 확인했습니다. 320×570 화면에서 입력창에 포커스하고 표시 영역을 줄여 스크롤을 확인했습니다. 실제 기기 키보드 검증은 남아 있습니다.
- Chromium 렌더링 스크린샷 15장과 모바일 화면 모음은 Git이 무시하는 `screenshots/local/`에 저장했습니다.

## 미구현 및 제한사항

- PASS와 얼굴 인증 사업자의 실제 신청·검증 UI, 실제 PG 예치·환불, 개인정보 삭제 실행은 운영 연동이 남아 있습니다. 인증 결과를 받는 정규화된 서명 웹훅을 제공하며 ODsay의 실제 사업자 호출은 키 없이 검증 범위에 포함되지 않았습니다.
- 푸시 작업자는 대기열과 Expo 전송 응답을 처리합니다. 운영 스케줄러, 푸시 영수증 처리, APNs·FCM 및 실제 기기 수신 검증이 남아 있습니다.
- 네이티브 설치, 실제 GPS 정확도, iOS·Android 권한 흐름은 물리 기기 검증이 남아 있습니다. Mock 로그인은 개발 환경의 로컬 또는 에뮬레이터 주소에서 사용할 수 있습니다.
- 로컬 Realtime은 채널 접속 이후 PostgreSQL 구독이 준비될 때까지 지연될 수 있습니다. 채팅 화면은 구독 준비 및 연결 복구 시 다시 조회하며, 화면을 보는 동안 10초 간격의 조회로 누락을 보완합니다.
- 같은 시드 계정의 로그인 요청을 동시에 시작하면 먼저 발급한 일회용 링크가 만료될 수 있습니다. 테스트 실행 중에는 같은 계정으로 다른 브라우저에서 동시에 로그인하는 것을 피합니다.
- 30명 시드는 정책 확인에 사용했습니다. 운영 트래픽의 부하 및 장애 복구 검증은 [실제 출시 준비](PRODUCTION_CHECKLIST.md)에 남겨두었습니다.

## 변경 파일

| 영역 | 경로 |
| --- | --- |
| 저장소와 설정 | `.gitignore`, `app.json`, `package.json`, `package-lock.json` |
| 문서 | `AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_STATUS.md`, `PRODUCTION_CHECKLIST.md`, `DESIGN_SYSTEM.md` |
| 탭 | `src/app/(tabs)/_layout.tsx`, `index.tsx`, `groups.tsx`, `meetings.tsx`, `me.tsx` |
| 가입과 화면 | `src/app/_layout.tsx`, `onboarding.tsx`, `settings.tsx`, `create-group.tsx`, `profile/[id].tsx`, `group/[id].tsx`, `meeting/[id].tsx`, `propose.tsx`, `payment.tsx`, `checkin.tsx`, `moderation.tsx`, `notifications.tsx` |
| 디자인과 공용 UI | `src/design/global.css`, `tokens.ts`, `theme.tsx`, `src/components/ui.tsx`, `glass.tsx`, `invite-card.tsx`, `person-card.tsx`, `photos.tsx`, `profile-form.tsx`, `social-mode.tsx` |
| 클라이언트와 서버 | `src/lib/api.ts`, `config.ts`, `location.ts`, `types.ts`, `supabase/migrations/202612020006_social_modes.sql`, `supabase/seed.sql` |
| 검증 | `tests/mock-e2e.test.mjs`, `scripts/check-monochrome.mjs` |
| 앱 이미지 | `assets/generated/cafe.webp`, `person-1.webp`~`person-19.webp`, `icon.png`, `adaptive.png`, `splash.png` |
| 삭제 | `assets/expo.icon/icon.json`, `assets/expo.icon/Assets/expo-symbol 2.svg`, `assets/expo.icon/Assets/grid.png` |
