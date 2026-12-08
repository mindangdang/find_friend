const assert = require('node:assert/strict');

async function runContactPrivacy({ browser, apiPort, button, heading, text, visible, open, login, shot }) {
  const viewer = await browser.newPage({ viewport: { width: 360, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const author = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const pages = [viewer, author, desktop];
  const errors = [];
  for (const page of pages) {
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const request = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(request.hostname) || request.port !== apiPort) return route.abort();
      return route.continue();
    });
    page.on('pageerror', (error) => errors.push(error.message));
  }
  await Promise.all([
    login(viewer, '지우로 시작하기', '가까운 동네 친구'),
    login(author, '김서윤', '받은 그룹 초대'),
  ]);
  await login(desktop, '지우로 시작하기', '가까운 동네 친구');
  await viewer.getByRole('button', { name: '추천 조건 설정', exact: true }).focus();
  await viewer.keyboard.press('Enter');
  await visible(heading(viewer, '추천 조건'));
  await shot(viewer, '01-filters-mobile-light');
  await button(viewer, '취소').click();
  await open(author, '/story', heading(author, '내 스토리'));
  await button(author, '직접 작성하기').click();
  const note = '주말에 가볍게 산책할래요?';
  await author.getByLabel('지금 하고 싶은 말').fill(note);
  await button(author, '새로운 친구').click();
  await button(author, '말풍선 미리보기').click();
  await shot(author, '02-story-preview-mobile-dark');
  const publish = author.getByRole('button', { name: /^(스토리 게시|수정 저장)$/ });
  await publish.click();
  await visible(text(author, '스토리를 공개했어요.'));
  const bubble = button(desktop, '김서윤의 스토리 보기');
  await visible(bubble);
  await shot(desktop, '03-story-map-desktop-dark');
  await desktop.emulateMedia({ colorScheme: 'light' });
  await shot(desktop, '06-story-map-desktop-light');
  await bubble.click();
  await visible(heading(desktop, '친구 프로필'));
  await button(desktop, '닫기').click();
  await button(viewer, '목록 보기').click();
  await visible(text(viewer, note));
  const peer = '10000000-0000-4000-8000-000000000002';
  await open(viewer, '/profile/' + peer, text(viewer, '실제로 만난 기록'));
  await visible(text(viewer, note));
  await shot(viewer, '04-profile-mobile-light');
  await open(viewer, '/settings?section=contacts', heading(viewer, '지인 차단'));
  await viewer.getByLabel('차단할 전화번호').fill('+1 (202) 555-0102');
  await button(viewer, '번호 차단').click();
  await visible(text(viewer, '끝 두 자리 02'));
  await shot(viewer, '05-contact-privacy-mobile-light');
  await bubble.waitFor({ state: 'hidden' });
  await button(viewer, '차단 해제').click();
  await visible(text(viewer, '번호 차단을 해제했어요.'));
  await visible(bubble);
  await button(author, '스토리 삭제').click();
  await button(author, '이 스토리 삭제 확인').click();
  await bubble.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log('Browser passed story visibility on the map and profile, and bilateral contact privacy.');
}

module.exports = { runContactPrivacy };
