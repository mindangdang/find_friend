const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

async function runContactPrivacy({ browser, apiPort, button, heading, text, visible, open, login, shot }) {
  execFileSync(process.execPath, ['frontend/tests/integration/friend-groups.mjs', 'browser-contact-match'], { stdio: 'inherit' });
  const viewer = await browser.newPage({ viewport: { width: 360, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const peer = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const errors = [];
  for (const page of [viewer, peer]) {
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const request = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(request.hostname) || request.port !== apiPort) return route.abort();
      return route.continue();
    });
    page.on('pageerror', (error) => errors.push(error.message));
  }
  await Promise.all([login(viewer, '지우로 시작하기'), login(peer, '김서윤')]);
  await open(viewer, '/friends', heading(viewer, '김서윤'));
  await open(peer, '/social?section=chats', button(peer, '지우 대화 열기'));

  await open(viewer, '/settings?section=privacy', heading(viewer, '개인정보 및 안전'));
  await visible(heading(viewer, '활동 호감 메시지 수신'));
  const contactToggle = button(viewer, /^호감 메시지 수신 (켜기|끄기)$/);
  const previous = await contactToggle.textContent();
  const next = previous.includes('켜기') ? '호감 메시지 수신 끄기' : '호감 메시지 수신 켜기';
  await contactToggle.click();
  await visible(button(viewer, next));
  await button(viewer, next).click();
  await visible(button(viewer, previous));
  await viewer.getByRole('link', { name: /지인 차단/ }).click();
  await visible(heading(viewer, '지인 차단'));
  await viewer.getByLabel('차단할 전화번호').fill('+1 (202) 555-0102');
  await button(viewer, '번호 차단').click();
  await visible(text(viewer, '끝 두 자리 02'));
  await shot(viewer, 'contact-privacy-mobile-light');
  assert.equal(await viewer.getByText('+1 (202) 555-0102', { exact: true }).count(), 0);

  await open(viewer, '/friends', text(viewer, '아직 1대1 매칭된 친구가 없어요'));
  await open(peer, '/social?section=chats', text(peer, '열린 개인 대화가 없어요'));
  await open(peer, '/friends', text(peer, '아직 1대1 매칭된 친구가 없어요'));

  await open(viewer, '/settings?section=contacts', button(viewer, '차단 해제'));
  await button(viewer, '차단 해제').click();
  await visible(text(viewer, '번호 차단을 해제했어요.'));
  await open(viewer, '/friends', heading(viewer, '김서윤'));
  await open(peer, '/social?section=chats', button(peer, '지우 대화 열기'));
  assert.deepEqual(errors, []);
  console.log('PASS phone blocking conceals the existing match and private chat for both people, and removal restores them.');
}

module.exports = { runContactPrivacy };
