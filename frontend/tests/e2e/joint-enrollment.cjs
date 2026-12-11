const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

async function runJointEnrollment({ browser, apiPort, button, heading, text, visible, open, shot }) {
  const { id, title } = JSON.parse(execFileSync(process.execPath,
    [require.resolve('../integration/supplier-programs.mjs'), 'browser-setup'], { encoding: 'utf8' }));
  const program = '/experiences/' + id;
  const errors = [];
  const pageFor = async (width, colorScheme) => {
    const page = await browser.newPage({ viewport: { width, height: 880 }, isMobile: true, hasTouch: true, colorScheme });
    page.on('pageerror', (error) => errors.push(error.name));
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const { hostname, port } = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(hostname) && port === apiPort ? route.continue() : route.abort();
    });
    return page;
  };
  const [sender, recipient, newcomer] = await Promise.all([pageFor(360, 'light'), pageFor(390, 'dark'), pageFor(390, 'light')]);
  const deviceLogin = /\/functions\/v1\/dev-session$/;
  const endpoints = new Set();
  sender.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (path === '/functions/v1/dev-session' || path === '/auth/v1/verify') endpoints.add(path + ' ' + response.status());
  });
  await open(sender, program, heading(sender, title));
  await button(sender, '로그인하고 신청하기').click();
  await sender.route(deviceLogin, (route) => route.abort(), { times: 1 });
  await Promise.all([
    sender.waitForEvent('requestfailed', (request) => deviceLogin.test(request.url())),
    button(sender, '지우로 시작하기').click(),
  ]);
  await button(sender, '지우로 시작하기').click();
  try {
    await sender.waitForURL('**' + program, { timeout: 30000 });
  } catch (error) {
    console.error('Local login return failed', [...endpoints], new URL(sender.url()).pathname);
    throw error;
  }
  assert.ok(endpoints.has('/functions/v1/dev-session 200'));
  assert.ok(endpoints.has('/auth/v1/verify 200'));
  await sender.reload();
  await visible(button(sender, '혼자 신청하기'));
  await shot(sender, 'program-after-auth');

  await open(newcomer, '/onboarding?accounts=1&experience=' + id, button(newcomer, '새 테스트 계정 가입'));
  await button(newcomer, '새 테스트 계정 가입').click();
  await visible(text(newcomer, '이용 조건 및 개인정보 안내'));
  assert.equal(await button(newcomer, '이 방식으로 계속').count(), 0);
  assert.equal(await button(newcomer, '동의하고 계속').isEnabled(), false);
  await shot(newcomer, 'onboarding-activity-terms');
  await button(newcomer, '이용 조건과 개인정보 안내에 동의').click();
  await button(newcomer, '동의하고 계속').click();
  await button(newcomer, '테스트 PASS 인증').click();
  await button(newcomer, '테스트 얼굴 인증 완료').click();
  await newcomer.context().setGeolocation({ latitude: 37.556, longitude: 126.920, accuracy: 15 });
  await newcomer.context().grantPermissions(['geolocation']);
  await button(newcomer, '현재 위치 사용').click();
  await newcomer.getByLabel('행정구역').fill('마포구');
  await button(newcomer, '활동지역 저장').click();
  await newcomer.getByLabel('닉네임').fill('시나리오 신규 계정');
  assert.equal(await newcomer.getByLabel('자기소개').count(), 0);
  await button(newcomer, '산책').click();
  await button(newcomer, '가입 완료').click();
  await newcomer.waitForURL('**' + program);
  await visible(button(newcomer, '혼자 신청하기'));

  await open(sender, '/activities', heading(sender, '활동'));
  await open(sender, '/people', heading(sender, '사람 찾기'));
  await sender.getByLabel('이름, 관심사 또는 소개').fill('김서윤');
  await Promise.all([
    sender.waitForResponse((response) => new URL(response.url()).pathname === '/rest/v1/rpc/v82_people' && response.ok()),
    button(sender, '사람 검색').click(),
  ]);
  await button(sender, '김서윤님과 알아가기').click();
  await sender.getByRole('link', { name: /활동 같이하기|함께할 프로그램 추천/ }).click();
  await visible(heading(sender, '함께할 활동 고르기'));
  await visible(text(sender, title));
  await button(sender, '활동 같이할래요?').first().click();
  await button(sender, '둘이 함께할 때만 참가').click();
  await button(sender, '같이하자고 제안 보내기').click();
  await visible(text(sender, '공동 참여 제안을 보냈어요.'));

  await open(recipient, '/onboarding?accounts=1', button(recipient, '김서윤'));
  await button(recipient, '김서윤').click();
  await visible(heading(recipient, '내 동네 친구 그룹'));
  const inviteNotice = recipient.getByText('공동 참여 제안', { exact: true });
  await open(recipient, '/notifications', inviteNotice);
  assert.equal(await inviteNotice.count(), 1);
  const noticeCard = recipient.getByTestId('notification-card').filter({ has: inviteNotice });
  const noticeOpen = noticeCard.getByRole('button', { name: '내용 보기', exact: true });
  await visible(noticeOpen);
  const noticeOpenedAt = performance.now();
  await noticeOpen.click();
  await recipient.waitForURL((url) => url.pathname === '/social' && url.searchParams.get('request') === 'joint');
  const accept = button(recipient, '조건을 확인하고 같이 참여하기');
  await visible(accept);
  console.log(`공동 참여 알림에서 응답 표시까지 ${Math.round(performance.now() - noticeOpenedAt)}ms`);
  await accept.click();
  await visible(text(recipient, '개별 참가 조건 확인 중'));
  await shot(recipient, 'joint-agreed-mobile-dark');
  await open(sender, program, heading(sender, '운영자 승인 대기'));
  await open(sender, '/my-applications', heading(sender, '신청 상황'));
  const enrollment = sender.getByRole('link', { name: new RegExp(title) });
  await visible(enrollment);
  assert.equal(await enrollment.count(), 1);
  assert.match(await enrollment.textContent(), /운영자 승인 대기/);
  await visible(sender.getByRole('link', { name: '연결된 공동 참여 요청' }));
  await shot(sender, '360-application-status');

  const profileLink = (page) => page.getByRole('link', { name: '프로필 수정', exact: true });
  const verifyInviteId = async (page, width) => {
    const ownProfile = page.waitForResponse((response) => response.ok()
      && new URL(response.url()).pathname === '/rest/v1/rpc/app_query'
      && response.request().postDataJSON()?.action === 'self');
    await open(page, '/me', profileLink(page));
    const expected = (await (await ownProfile).json()).id;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await button(page, '프로그램 초대용 ID 복사').click();
    await visible(page.getByText('프로그램 초대용 ID를 복사했어요.', { exact: true }));
    const inviteId = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(Boolean(expected) && inviteId === expected, 'Clipboard contains the signed-in account ID.');
    assert.equal(await page.getByText(inviteId, { exact: true }).count(), 0);
    await shot(page, width + '-profile-copy');
    return expected;
  };
  const senderId = await verifyInviteId(sender, 360);
  const newcomerId = await verifyInviteId(newcomer, 390);
  assert.ok(senderId !== newcomerId, 'The two signed-in accounts have distinct IDs.');
  assert.equal(await newcomer.getByText('개발 도구', { exact: true }).count(), 0);
  await profileLink(newcomer).click();
  await visible(heading(newcomer, '프로필 수정'));
  const intro = newcomer.getByLabel('자기소개');
  await intro.fill('동네 산책을 좋아해요.');
  newcomer.once('dialog', (dialog) => dialog.dismiss());
  await button(newcomer, '뒤로 가기').click();
  assert.equal(await intro.inputValue(), '동네 산책을 좋아해요.');
  await button(newcomer, '변경사항 저장').click();
  await visible(newcomer.getByText('프로필을 저장했어요.', { exact: true }));
  await shot(newcomer, '390-profile-edit');
  await newcomer.getByRole('link', { name: '사진 변경', exact: true }).click();
  await visible(newcomer.getByText('프로필 사진 변경 시 얼굴 재인증이 필요합니다.', { exact: true }));
  assert.equal(await button(newcomer, '테스트 얼굴 인증 완료').count(), 0);
  await shot(newcomer, '390-photo-confirmation');
  await button(newcomer, '취소').click();
  await visible(heading(newcomer, '프로필 수정'));
  await newcomer.reload();
  await visible(intro);
  assert.equal(await intro.inputValue(), '동네 산책을 좋아해요.');
  await newcomer.getByRole('link', { name: /활동지역 설정/ }).click();
  await visible(heading(newcomer, '활동지역 설정'));
  await button(newcomer, '주소 검색').click();
  await visible(newcomer.getByText(/주소 검색 서비스는 준비 중이에요/));
  await button(newcomer, '현재 위치 사용').click();
  await newcomer.getByLabel('행정구역').fill('서대문구');
  await button(newcomer, '활동지역 저장').click();
  await visible(newcomer.getByText('활동지역을 저장했어요.', { exact: true }));
  await shot(newcomer, '390-profile-region');
  await newcomer.reload();
  await visible(newcomer.getByText('서대문구', { exact: true }));
  await open(newcomer, '/me', button(newcomer, '로그아웃'));
  await button(newcomer, '로그아웃').click();
  const guestEntry = newcomer.getByRole('link', { name: '로그인 또는 가입', exact: true });
  await newcomer.waitForURL('**/experiences');
  await visible(guestEntry);
  await open(newcomer, '/social?section=requests&request=joint', guestEntry.or(button(newcomer, '지우로 시작하기')).first());
  assert.ok(['/experiences', '/onboarding'].includes(new URL(newcomer.url()).pathname));
  assert.equal(await button(newcomer, '조건을 확인하고 같이 참여하기').count(), 0);
  const unsafe = encodeURIComponent('https://example.invalid/');
  await open(newcomer, '/onboarding?accounts=1&experience=' + unsafe + '&market=' + unsafe, button(newcomer, '지우로 시작하기'));
  await button(newcomer, '지우로 시작하기').click();
  await visible(heading(newcomer, '내 동네 친구 그룹'));
  assert.equal(new URL(newcomer.url()).origin, new URL(sender.url()).origin);
  assert.equal(new URL(newcomer.url()).pathname, '/');
  await open(newcomer, '/me', heading(newcomer, '내 정보'));
  const switchAccount = newcomer.getByRole('link', { name: '테스트 계정 전환', exact: true });
  if (await switchAccount.isVisible()) await switchAccount.click();
  else await open(newcomer, '/onboarding?accounts=1', button(newcomer, '김서윤'));
  await button(newcomer, '김서윤').click();
  await visible(heading(newcomer, '내 동네 친구 그룹'));
  await open(newcomer, '/me', text(newcomer, '김서윤'));
  const refresh = (url) => url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token';
  await newcomer.route(refresh, (route) => route.fulfill({
    status: 400, json: { code: 'refresh_token_not_found', message: 'Refresh token not found' },
  }));
  await newcomer.clock.setFixedTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
  await Promise.all([
    newcomer.waitForResponse((response) => refresh(new URL(response.url())) && response.status() === 400),
    newcomer.reload(),
  ]);
  await visible(guestEntry);
  assert.equal(await button(newcomer, '로그아웃').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS mobile login retry, public return and reload, new account, account switch, session expiry and bilateral consent');
}

module.exports = { runJointEnrollment };
