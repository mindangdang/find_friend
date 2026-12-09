const assert = require('node:assert/strict');
const { prepareRecruitment } = require('./group-recruitment.cjs');

const home = '동네에서 함께할 활동을 찾아요';
const meeting = '새로운 친구를 만나고 싶어요';
const bored = '나 지금 심심해요';
const group = '주말 동네 식사 모임';
const storyRpc = '**/rest/v1/rpc/social_story';
const link = (page, name) => page.getByRole('link', { name, exact: typeof name === 'string' }).first();

async function runHomeNavigation({ browser, apiPort, button, heading, text, visible, open, login, shot }) {
  await prepareRecruitment(apiPort);
  const [author, viewer, desktop] = await Promise.all([
    browser.newPage({ viewport: { width: 360, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'light' }),
    browser.newPage({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'dark' }),
    browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }),
  ]);
  const errors = [];
  for (const page of [author, viewer, desktop]) {
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const url = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== apiPort) {
        errors.push('Expected the selected disposable Supabase.');
        return route.abort();
      }
      return route.fallback();
    });
  }

  await Promise.all([login(author, '김서윤'), login(viewer, '지우로 시작하기'), login(desktop, '이준호')]);
  await open(author, '/discover', heading(author, home));
  await button(author, '1만원 이하').click();
  await visible(text(author, '10,000원 이하'));
  await button(author, '검색 필터').click();
  await author.getByLabel('최대 참가비 (원)', { exact: true }).fill('12500');
  await button(author, '평일 점심').click();
  await button(author, '90분 이하').click();
  await visible(text(author, '12,500원 이하 · 평일 점심 · 90분 이하'));
  await author.goBack();
  await visible(heading(author, home));
  await link(author, /^활동과 모임 검색/).click();
  await visible(heading(author, '이런 활동 어때요?'));
  const unified = author.getByRole('textbox', { name: '무엇을 찾고 있나요?' });
  assert.equal(await unified.evaluate((input) => input === document.activeElement), true);
  await unified.fill('지우');
  await button(author, '검색').click();
  await visible(text(author, '지우'));
  assert.equal(await heading(author, '이런 활동 어때요?').count(), 0);
  await button(author, '지우님과 알아가기').click();
  await link(author, '함께할 프로그램 추천').click();
  await author.waitForURL('**/joint-experience?**');
  await author.goBack();
  assert.equal(await unified.inputValue(), '지우');
  await unified.fill('결과가 없는 테스트 검색');
  await unified.press('Enter');
  await visible(text(author, '이 조건에 맞는 결과가 없어요'));
  await visible(button(author, '하고 싶은 활동 알려주기'));
  await author.goBack();
  await visible(heading(author, home));
  for (const [page, cta, screenshot] of [
    [author, '스토리 올리기', '01-friend-home-i-light'],
    [viewer, '가까운 친구 지도 열기', '02-friend-home-e-dark'],
  ]) {
    assert.equal(await link(page, /받은 그룹 초대/).count(), 0);
    assert.equal(await link(page, /받은 번개약속/).count(), 0);
    assert.equal(await button(page, '동네 소식과 지도').count(), 0);
    await shot(page, screenshot);
    await open(page, '/connections', heading(page, '친구'));
    await button(page, '동네 소식과 지도').click();
    await visible(link(page, cta));
  }
  for (const [tab, tabHeading, title] of [
    ['/connections', '친구', '받은 그룹 초대'],
    ['/meetings', '내 활동', '받은 번개약속'],
  ]) {
    await open(desktop, tab, heading(desktop, tabHeading));
    await link(desktop, new RegExp(title)).click();
    await visible(heading(desktop, title));
    await desktop.goBack();
    await visible(heading(desktop, tabHeading));
  }

  await link(author, '스토리 올리기').click();
  await button(author, meeting).click();
  assert.equal(await button(author, '스토리 게시').isDisabled(), true);
  await button(author, '새로운 친구').click();
  await button(author, '스토리 게시').click();
  await visible(text(author, '스토리를 공개했어요.'));
  await link(viewer, '가까운 친구 지도 열기').click();
  await visible(button(viewer, '김서윤의 스토리 보기'));
  await button(author, bored).click();
  await visible(text(author, '게시하면 현재 스토리를 교체해요.'));
  await button(author, '기존 스토리 교체하고 게시').click();
  await visible(text(author, bored));
  await shot(author, '03-story-presets-light');
  await button(author, '스토리 편집').click();
  await button(author, '시간 맞으면 만나요').click();
  await button(author, '만났던 친구').click();
  await button(author, '수정 저장').click();
  const bubble = button(viewer, '김서윤의 스토리 보기');
  await bubble.waitFor({ state: 'hidden', timeout: 30000 });
  await button(author, '스토리 삭제').click();
  await button(author, '이 스토리 삭제 확인').click();
  await visible(text(author, '스토리를 삭제했어요.'));
  const failWrite = (route) => route.request().postDataJSON()?.action === 'set'
    ? route.abort() : route.fallback();
  await author.route(storyRpc, failWrite);
  const requestFailed = author.waitForEvent('requestfailed', { predicate: (request) => request.url().endsWith('/rpc/social_story') });
  await button(author, bored).click();
  await requestFailed;
  await visible(author.getByRole('alert').first());
  await author.unroute(storyRpc, failWrite);
  await button(author, bored).click();
  await visible(text(author, '스토리를 공개했어요.'));
  await visible(text(author, '현재 스토리'));

  await open(viewer, '/connections', heading(viewer, '친구'));
  await button(viewer, '동네 소식과 지도').click();
  await button(viewer, '함께할 활동 검색').focus();
  await viewer.keyboard.press('Enter');
  const field = viewer.getByRole('textbox', { name: '함께할 활동 검색', exact: true });
  await field.fill('저녁 식사');
  await button(viewer, '식사').click();
  await button(viewer, '시간·빈도·예산 조건').click();
  await button(viewer, '이 활동으로 친구 찾기').click();
  await visible(button(viewer, '함께할 활동 수정'));
  await viewer.goBack();
  await visible(button(viewer, '식사 빼기'));
  await visible(button(viewer, '세부 조건 접기'));

  const setMode = async (page, name) => {
    await page.getByRole('radio', { name, exact: true }).click();
    const saved = page.waitForResponse((response) => response.url().endsWith('/rpc/app_command') &&
      response.request().postDataJSON()?.action === 'social_preferences' && response.ok());
    await button(page, '모드 저장').click();
    await saved;
    await visible(page.getByRole('radio', { name, checked: true }));
    await button(page, '모드 저장').waitFor({ state: 'visible' });
  };
  await open(desktop, '/settings?section=social', heading(desktop, '친구 모드'));
  await setMode(desktop, '먼저 다가가고 싶어요.');
  await open(desktop, '/connections', button(desktop, '동네 소식과 지도'));
  await button(desktop, '동네 소식과 지도').click();
  await link(desktop, '모집 중인 그룹 보기').click();
  await desktop.waitForURL('**/group-discovery');
  await visible(heading(desktop, '모집 중인 그룹'));
  await desktop.setViewportSize({ width: 1440, height: 310 });
  const groupLink = link(desktop, group + ' 살펴보기');
  await groupLink.scrollIntoViewIfNeeded();
  const listScrollPosition = (element) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY === 'auto') return parent.scrollTop;
    }
    return window.scrollY;
  };
  const scrollTop = await groupLink.evaluate(listScrollPosition);
  assert.ok(scrollTop > 0, 'The fixture scrolls the recruitment list.');
  await groupLink.click();
  await desktop.waitForURL('**/group-recruitment/**');
  await visible(heading(desktop, group));
  await desktop.goBack();
  await desktop.waitForURL('**/group-discovery', { timeout: 5000 });
  await visible(groupLink);
  assert.equal(await groupLink.evaluate(listScrollPosition), scrollTop);
  await desktop.setViewportSize({ width: 1440, height: 900 });
  await groupLink.click();
  const transfer = link(desktop, /I 모드로 전환해 신청하기/);
  await visible(transfer);
  assert.equal(await button(desktop, '그룹 참여 신청').count(), 0);
  await shot(desktop, '04-recruitment-desktop-dark');
  await transfer.click();
  await setMode(desktop, '누군가 먼저 다가와 줬으면 좋겠어요.');
  await desktop.goBack();
  await visible(button(desktop, '그룹 참여 신청'));
  await desktop.emulateMedia({ colorScheme: 'light' });
  await desktop.locator('html').evaluate((element) => { element.style.zoom = '125%'; });
  assert.ok(await button(desktop, '그룹 참여 신청').evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    return left >= 0 && right <= innerWidth;
  }));
  await shot(desktop, '05-recruitment-desktop-light');
  await open(desktop, '/connections', heading(desktop, '친구'));
  await link(desktop, '내 그룹과 Journey').click();
  await visible(heading(desktop, '내 그룹'));
  await open(desktop, '/meetings', heading(desktop, '내 활동'));
  await button(desktop, '지난 약속').click();
  await visible(desktop.getByRole('button', { name: '지난 약속', exact: true, pressed: true }));
  assert.deepEqual(errors, []);
  console.log('Browser passed home, inboxes, stories, failure retry, search history, E/I recruitment and appointments.');
}

module.exports = { runHomeNavigation };
