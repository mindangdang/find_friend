# Find Friend 배포

| 환경 | 데이터 | 연결 |
| --- | --- | --- |
| Local | 로컬 Supabase와 재현용 데이터 | `npm run dev`, `npm run demo -- --ai` |
| Staging | 별도 Supabase 프로젝트와 내부 시험 계정 | HTTPS, OAuth 테스트 설정, PortOne TEST 채널 |
| Production | 승인된 Supabase 프로젝트와 실제 참가자 | HTTPS, 승인된 OAuth와 LIVE 채널, AI Gateway 미배포 |

## 배포 순서

1. 테스트 프로젝트와 운영 프로젝트를 나누고 Supabase 지역·비용·권한·복구 지점을 승인받습니다. PostGIS, pgcrypto, Cron, pg_net, Vault, 인증, Storage, Realtime을 확인합니다.
2. 기존 운영 DB가 있다면 비공개 객체를 포함한 백업 대상을 확정하고 복제 프로젝트에서 복원을 확인합니다. `node scripts/test-suites.mjs upgrade`로 과거 데이터 보존을 확인하고, 승인된 프로젝트를 지정해 `supabase --workdir infrastructure db push --dry-run`으로 적용 대상만 검토합니다. 운영 적용에 로컬 seed나 fixture 옵션을 사용하지 않습니다.
3. 동일 프로젝트를 다시 확인한 뒤 `supabase --workdir infrastructure db push`로 적용합니다. 운영자 SQL에서 `app_private.runtime`의 `environment`를 `staging` 또는 `production`으로 지정하고 `mock=false, test_now=null`을 확인합니다. `app_private.v12_settings`에 승인된 정책 버전과 두 HTTPS 문서 주소를 등록합니다. 신규 매칭·결제·모집은 기본 꺼짐입니다.
4. [공급자 설정](PROVIDER_SETUP.md)에 따라 해당 프로젝트의 Edge Functions와 Vault에 환경을 구성합니다. `pilot-verification`, `pilot-payments`, `memory-photos`, 필요 시 `pilot-apple-events`를 배포합니다. 기존 프로그램·신고·알림에 사용하는 Edge Functions와 필요한 Vault 항목도 환경에 맞게 연결합니다.
5. 아래 공개 변수로 `npm ci`, `npm run build:pilot:web`을 실행합니다. Cloudflare Pages의 출력 경로는 `frontend/dist`입니다. 빌드가 생성한 `_headers`로 HTTPS, CSP 및 카메라·위치 정책을 적용하며 직접 URL은 SPA 진입점으로 복귀합니다. 미리보기 주소의 인증·결제 리디렉션은 명시적으로 승인한 경우에만 허용합니다.
6. [릴리스 체크리스트](V12.1_RELEASE_CHECKLIST.md)의 스테이징 항목을 통과한 뒤 운영 주소에서 내부 운영자 알파를 실행합니다. 핵심 경로와 백업·복구·경보가 확인되면 운영자 승인 아래 스위치를 순차 활성화합니다.

## 공개 웹 변수

| 변수 | 값 |
| --- | --- |
| `EXPO_PUBLIC_DEPLOYMENT_ENV` | `staging` 또는 `production` |
| `EXPO_PUBLIC_PILOT_ORIGIN` | 경로와 끝 슬래시가 없는 승인된 절대 HTTPS origin |
| `EXPO_PUBLIC_SUPABASE_URL` | 해당 환경의 Supabase HTTPS origin |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 해당 프로젝트의 공개용 키 |
| `EXPO_PUBLIC_OAUTH_PROVIDERS` | 검증된 공급자만 쉼표로 구분해 등록 |
| `EXPO_PUBLIC_SENTRY_DSN` | 해당 환경의 공개 Sentry DSN. 설정과 증빙은 [관측과 장애 대응](OBSERVABILITY_RUNBOOK.md) 참고 |
| `EXPO_PUBLIC_PILOT_SUPPORT_URL` | 가입 제한 상태에서도 열 수 있는 신고·지원·개인정보 요청용 공개 HTTPS 페이지 |

포트원 비밀값과 Supabase 서비스 역할 키는 앱 빌드 변수에 등록하지 않습니다. 운영 빌드는 프로덕션 AI 경로, 개발 계정 및 테스트 시간 제어 없이 검증합니다. Supabase에서 수동 OAuth 계정 연결은 OFF로 유지합니다. 선택적으로 스테이징에서 원격 추론을 켤 경우 Gateway의 `AI_BUDGET_SECRET`과 DB Vault의 `dongne_ai_budget_secret`을 일치시키고 `AI_REMOTE_USER_REQUESTS_PER_DAY`를 비롯한 분·일 한도를 모든 인스턴스에 동일하게 설정합니다. [테스트 안내](TESTING.md#v121-릴리스-검증)

## 운영 확인과 복구

- 운영자는 서로 다른 OAuth 계정으로 로그인합니다. 운영 DB 관리자가 해당 계정 UUID를 `app_private.admins`에 등록하면 `/pilot-operations`에서 TOTP를 등록할 수 있습니다. 운영자도 자기 사진은 승인할 수 없어 다른 관리자가 확인합니다.
- 참가자를 받기 전 새로고침으로 `/onboarding`, `/auth-callback`, `/payment-return`, 활동 상세에 접근합니다. 운영 도구에서 MFA와 기능별 스위치를 확인합니다.
- Cron에서 매칭·결제·파일럿 알림·사진 정리 작업의 최근 실행과 오류를, PortOne 콘솔에서 수신한 이벤트와 조회·취소 결과를 대조합니다. 경보에 전화번호, 사진, 위치, OAuth 코드나 인증 토큰을 담지 않습니다.
- 장애 시 파일럿 운영에서 신규 매칭·결제·모집을 중지합니다. 기존 환불 작업, 신고, 이의제기, 개인정보 삭제 및 동의 철회는 계속 처리합니다. 원장과 이전 상태를 대조한 뒤 이전 Pages 배포를 선택하고, DB는 쓰기 중단·복구 범위·데이터 손실을 승인받아 복제본에서 확인합니다.
- 운영 공급자 영상 연결, 정책, 자금 정산, 장애 알림을 담당할 사람과 응답 시간은 [운영 안내](PILOT_RUNBOOK.md)에 기입합니다.

[Supabase 마이그레이션](https://supabase.com/docs/guides/deployment/database-migrations) · [Supabase Edge 비밀값](https://supabase.com/docs/guides/functions/secrets) · [Cloudflare Pages 응답 헤더](https://developers.cloudflare.com/pages/configuration/headers/)
