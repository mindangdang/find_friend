const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const { execFileSync } = require('node:child_process');

const fixture = (mode, ...args) => execFileSync(process.execPath,
  [require.resolve('../integration/friend-groups.mjs'), 'browser-' + mode, ...args], { encoding: 'utf8' }).trim();

async function runSocialing({ browser, button, heading, text, visible, open, login, shot }) {
  fixture('socialing-profile');
  const start = '어떤 방식으로 만날까요?';
  const pending = '파트너의 응답을 기다려요';
  const ready = '파트너와 조건을 확인해 주세요';
  const waiting = '조건이 맞는 친구를 찾고 있어요';
  const devices = [
    { width: 360, colorScheme: 'light', name: '지우로 시작하기' },
    { width: 390, colorScheme: 'dark', name: '김서윤' },
    { width: 390, colorScheme: 'light', name: '이준호' },
    { width: 360, colorScheme: 'dark', name: '박하린' },
  ];
  const pages = await Promise.all(devices.map(({ width, colorScheme }) =>
    browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, colorScheme })));
  const [a, b, c, d] = pages;
  for (const [page, label] of [[a, '360-light'], [b, '390-dark'], [c, '390-light'], [d, '360-dark']]) {
    await open(page, '/socialing-welcome', heading(page, '친구와 함께, 새 친구를 만나세요'));
    await shot(page, label + '-welcome');
  }

  const makeInvite = async (from, to, width) => {
    await open(from, '/socialing', heading(from, start));
    await button(from, '초대 링크 만들기').click();
    await visible(heading(from, pending));
    await from.evaluate(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await button(from, '초대 링크 공유').click();
    const reveal = from.getByText(/http:\/\/localhost:\d+\/socialing-invite\/[0-9a-f]{64}/);
    await visible(reveal);
    const route = new URL(await reveal.textContent()).pathname;
    await open(to, route, heading(to, '보드게임 같이 할래요?'));
    await shot(to, width + '-invite');
    await visible(button(to, '로그인하고 초대 확인'));
    return route;
  };
  await login(a, devices[0].name);
  await login(c, devices[2].name);
  const first = await makeInvite(a, b, 390);
  const second = await makeInvite(c, d, 360);
  await button(b, '로그인하고 초대 확인').click();
  await button(b, '다른 테스트 계정').click();
  await button(b, devices[1].name).click();
  await visible(button(b, '초대 수락'));
  assert.equal(new URL(b.url()).pathname === first, true);
  await button(d, '로그인하고 초대 확인').click();
  await button(d, '계속하기').click();
  await button(d, '새 테스트 계정 가입').click();
  await button(d, '이용 조건과 개인정보 안내에 동의').click();
  await button(d, '동의하고 계속').click();
  await button(d, '테스트 PASS 인증').click();
  await button(d, '테스트 얼굴 인증 완료').click();
  await d.context().setGeolocation({ latitude: 37.556, longitude: 126.917, accuracy: 15 });
  await d.context().grantPermissions(['geolocation']);
  await button(d, '현재 위치 사용').click();
  await d.getByLabel('행정구역').fill('마포구');
  await button(d, '활동지역 저장').click();
  await d.getByLabel('닉네임').fill('새 친구 하린');
  await button(d, '선택 프로필 항목').click();
  await button(d, '여성').click();
  await button(d, '보드게임').click();
  await button(d, '가입 완료').click();
  await visible(button(d, '초대 수락'));
  assert.equal(new URL(d.url()).pathname === second, true);

  for (const [page, route] of [[b, first], [d, second]]) {
    await open(page, route, button(page, '초대 수락'));
    await button(page, '초대 수락').click();
    await visible(heading(page, ready));
  }
  for (const page of [a, c]) await open(page, '/socialing', heading(page, ready));
  await shot(a, '360-partner-consent');
  await shot(b, '390-partner-consent');

  // Select a date at least three days out so all four participants can respond before the trial deadline.
  for (const page of pages) {
    const days = page.getByRole('button', { name: /\d+\. \d+\./ });
    await days.nth(3).click();
    await button(page, '18:00–21:00').click();
    await button(page, '그룹이 열리면 기본 정보와 인증 사진 공개에 동의해요').click();
    await button(page, '내 일정과 조건에 동의').click();
    await visible(text(page, '파트너가 조건을 확인하면 매칭을 시작해요.').or(heading(page, waiting)));
  }
  await visible(heading(b, waiting));
  await shot(b, '390-waiting');
  assert.equal(fixture('socialing-match'), '1');
  for (const page of pages) {
    await open(page, '/my-group', button(page, '그룹 참여 수락'));
    await button(page, '그룹 참여 수락').click();
  }
  await visible(heading(d, '그룹원 소개'));
  const room = fixture('socialing-room');
  assert.match(room, /^[a-f0-9-]{36}$/);
  await shot(d, '360-group-intro');
  for (const page of pages) {
    await open(page, '/group/' + room, heading(page, '그룹원 소개'));
    assert.equal(await page.getByLabel('그룹 메시지').count(), 0);
    await button(page, '다음 멤버 보기').click();
    await button(page, '다음 멤버 보기').click();
    await button(page, '소개 확인 마치기').click();
    await visible(heading(page, '단체 채팅'));
  }
  await a.getByLabel('그룹 메시지').fill('협력 보드게임을 찾아볼까요?');
  await button(a, '보내기').click();
  await visible(text(b, '협력 보드게임을 찾아볼까요?'));
  const shares = '/socialing-group/' + room;
  await open(a, shares, heading(a, '일상 공유'));
  await button(a, '활동 질문').click();
  await a.getByLabel('그룹에 남길 이야기').fill('서로 도와주는 협력 게임을 좋아해요.');
  await button(a, '이야기 공유').click();
  await visible(text(a, '그룹에 공유했어요.'));
  await open(b, shares, text(b, '서로 도와주는 협력 게임을 좋아해요.'));
  await visible(text(b, '현재 이 활동과 일정에 적용되는 제휴 혜택이 없어요. 그룹 약속은 계속 정할 수 있어요.'));
  await shot(b, '390-dark-sharing-and-benefits');
  const paint = await a.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const context = canvas.getContext('2d');
    context.fillStyle = '#4964e8';
    context.fillRect(0, 0, 48, 48);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await button(a, '사진 속 모든 사람이 그룹 공유에 동의했어요').click();
  const [picker] = await Promise.all([
    a.waitForEvent('filechooser'), button(a, '사진 한 장 공유').click(),
  ]);
  await picker.setFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(paint, 'base64') });
  await visible(button(a, '그룹 사진 보기'));
  await open(b, shares, button(b, '그룹 사진 보기'));
  const [read] = await Promise.all([
    b.waitForResponse((response) => response.url().includes('/memory-photos?action=read') && response.request().method() === 'POST'),
    button(b, '그룹 사진 보기').click(),
  ]);
  assert.equal(read.status(), 200);
  assert.match(read.headers()['content-type'], /^image\/jpeg/);
  const img = b.getByAltText('그룹에 공유한 사진');
  await visible(img);
  await img.evaluate((image) => image.decode());
  for (const page of pages) {
    const ballot = button(page, / · 가능 \d명 · (선택하기|선택됨)/);
    await open(page, '/group/' + room, ballot);
    await ballot.click();
    await visible(button(page, /선택됨/));
  }
  const venueLink = a.getByRole('link', { name: /최종 장소 정하기/ }).first();
  await open(a, '/group/' + room, venueLink);
  await venueLink.click();
  const final = heading(a, '최종 시간과 장소 선택');
  await visible(final);
  await final.locator('..').getByRole('button', { name: /\d{1,2}:\d{2}$/ }).first().click();
  await button(a, '망원한강공원 · 마포구').click();
  await button(a, '이 시간과 장소로 참가 모집').click();
  await visible(button(a, '이 조건으로 참여할게요'));
  const detail = new URL(a.url());
  const appointment = detail.pathname + detail.search;
  for (const page of pages) {
    await open(page, appointment, button(page, '이 조건으로 참여할게요'));
    await button(page, '이 조건으로 참여할게요').click();
    await visible(button(page, '활동 참여 의사 철회'));
  }
  await open(a, appointment, button(a, '내 참가 확정 및 모의 예치'));
  await shot(a, '360-light-activity-agreement');
  for (const page of pages) {
    await open(page, appointment, button(page, '내 참가 확정 및 모의 예치'));
    await button(page, '5,000원 모의 예치에 동의').click();
    await button(page, '내 참가 확정 및 모의 예치').click();
    await visible(page.getByText(/모의 보증금 예치 완료/));
  }
  fixture('socialing-benefit');
  await open(a, shares, heading(a, '격리 체험 보드게임'));
  const price = text(a, '정상가 12,000원 · 혜택 적용가 8,000원');
  await visible(price);
  await price.scrollIntoViewIfNeeded();
  await shot(a, '360-light-benefit');
  await button(a, '그룹 코드 발급').click();
  await visible(text(a, '방문 확인 후 매장 담당자에게 그룹 코드를 보여 주세요.'));
  const coordinates = JSON.parse(fixture('checkin-clock'));
  for (const page of pages) {
    await page.context().setGeolocation({ ...coordinates, accuracy: 15 });
    await page.context().grantPermissions(['geolocation']);
    await open(page, appointment, button(page, 'GPS 체크인'));
    await button(page, 'GPS 체크인').click();
    await visible(text(page, '모의 보증금 전액 반환 · 5,000원'));
  }
  fixture('first-followup');
  const followup = button(a, '첫 활동과 다음 행동 보기');
  await open(a, '/', followup);
  await followup.click();
  await visible(heading(a, '함께한 활동을 이어가 볼까요?'));
  await shot(a, '360-light-after-visit');
  console.log('PASS V13 browser: invite and signup, consent, offer, intro, text and photo sharing, activity, benefit price and code, GPS and follow-up');
}

module.exports = { runSocialing };
