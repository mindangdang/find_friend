const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const dbTool = 'frontend/tests/integration/meeting-proposals.mjs';
const setup = (...args) => execFileSync(process.execPath, [dbTool, ...args], { stdio: 'inherit' });
const position = { latitude: 37.5539, longitude: 126.8959, accuracy: 7 };
const coffee = '커피 한잔';

async function runMeetingProposals({ browser, apiPort, button, heading, text, visible, open, shot }) {
  setup('browser-fixtures');
  const day = Date.parse(new Date(Date.now() + 33 * 3_600_000).toISOString().slice(0, 10) + 'T04:00:00.000Z');
  const starts = new Date(day).toISOString();
  const failures = [];
  async function actor(width, colorScheme) {
    const context = await browser.newContext({ viewport: { width, height: 880 },
      isMobile: width < 450, hasTouch: width < 450, colorScheme, permissions: ['geolocation'], geolocation: position });
    const page = await context.newPage();
    page.on('pageerror', (error) => failures.push(error.message));
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const url = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === apiPort ? route.continue() : route.abort();
    });
    return page;
  }
  const login = async (page, name) => {
    await open(page, '/onboarding?accounts=1', button(page, name));
    const statuses = new Set();
    const record = (response) => {
      const url = new URL(response.url());
      if (url.pathname === '/functions/v1/dev-session' || url.pathname === '/auth/v1/verify') {
        statuses.add(url.pathname + ' ' + response.status());
      }
      if (url.pathname.endsWith('/rpc/app_query')) statuses.add('app_query ' + response.status());
    };
    page.on('response', record);
    try {
      await button(page, name).click();
      await visible(heading(page, '내 동네 친구 그룹'));
      await visible(button(page, '친구 그룹 매칭 시작'));
    } catch (error) {
      console.error('Signed-in home unavailable', {
        path: new URL(page.url()).pathname, statuses: [...statuses],
      });
      throw error;
    } finally {
      page.off('response', record);
    }
  };
  const click = (page, name) => button(page, name).click({ timeout: 30000 });
  const host = await actor(360, 'light');
  const invited = await actor(390, 'dark');
  const applicant = await actor(1440, 'light');
  const guest = await actor(390, 'light');
  const actors = [host, invited, applicant];
  let clockChanged = false;
  let proposalId;
  try {
    await open(guest, '/try-together', heading(guest, '동네에서 같이 해보기'));
    await shot(guest, 'public');
    await Promise.all(actors.map((page, i) => login(page, ['지우로 시작하기', '김서윤', '이준호'][i])));
    for (const label of ['홈', '활동', '소셜링', '내 정보']) {
      await visible(host.getByRole('tab', { name: label, exact: true }).or(host.getByRole('link', { name: label, exact: true })).first());
    }
    await shot(host, 'home-360');
    await shot(invited, 'home-390-dark');
    await shot(applicant, 'home-desktop');

    await open(invited, '/story?v7=1', heading(invited, '내 스토리'));
    await click(invited, '직접 작성하기');
    await invited.getByLabel('지금 하고 싶은 말').fill('다음에는 동네 공원에서 만나요');
    await click(invited, '모두');
    await click(invited, '말풍선 미리보기');
    await click(invited, /^(스토리 게시|수정 저장)$/u);
    await visible(text(invited, '스토리를 공개했어요.'));

    await open(host, '/meeting-opportunities', button(host, '김서윤님과 할 활동 보기'));
    const profile = button(host, '김서윤님과 할 활동 보기');
    await profile.focus();
    await host.keyboard.press('Enter');
    await visible(heading(host, '김서윤'));
    await visible(text(host, '다음에는 동네 공원에서 만나요'));
    await host.getByRole('link', { name: new RegExp(coffee + ' 함께하기') }).first().click({ timeout: 30000 });
    await visible(heading(host, coffee));
    await visible(text(host, '함께하고 싶은 사람 · 김서윤'));
    await visible(heading(host, '시간이 맞는 소그룹 후보'));
    await click(host, '조건이 맞는 사람에게 모집 열기');
    await click(host, '만남 제안 준비');
    await host.getByLabel('약속 날짜 (YYYY-MM-DD)').fill(starts.slice(0, 10));
    await host.getByLabel('시작 시각 (서울, HH:MM)').fill('13:00');
    await click(host, '망원한강공원');
    await click(host, '만남 제안 보내기');
    await host.waitForURL(/\/meeting-proposal\/[\da-f-]+$/u, { timeout: 30000 });
    const route = new URL(host.url()).pathname;
    proposalId = route.split('/').at(-1);
    await visible(text(host, '참여 확인 중'));

    await open(guest, route, button(guest, '지우로 시작하기'));
    assert.equal(await guest.getByText('망원한강공원', { exact: true }).count(), 0);
    await open(invited, '/meetings?section=proposals', invited.locator(`a[href="${route}"]`));
    await invited.locator(`a[href="${route}"]`).click({ timeout: 30000 });
    assert.equal(await invited.getByLabel('참여자에게 전할 내용').count(), 0);
    await click(invited, '참여할래요');
    await visible(invited.getByLabel('참여자에게 전할 내용'));

    await open(applicant, '/meeting-opportunities?focus=activity', applicant.getByLabel('활동 검색'));
    await applicant.getByLabel('활동 검색').fill('카페');
    await click(applicant, coffee);
    await visible(heading(applicant, '참여할 수 있는 제안'));
    await applicant.locator(`a[href="${route}"]`).click({ timeout: 30000 });
    assert.equal(await applicant.getByText('망원한강공원', { exact: true }).count(), 0);
    await click(applicant, '이 약속에 참여할래요');
    await visible(text(applicant, '망원한강공원'));
    await applicant.getByLabel('참여자에게 전할 내용').fill('공원 입구에서 만나요');
    await click(applicant, '참여자에게 보내기');

    await open(host, route, text(host, '이준호 · 공원 입구에서 만나요'));
    await click(host, '최종 조건 확인 요청');
    for (const page of actors) {
      await open(page, route, button(page, '이 명단과 약속 조건에 동의'));
      await click(page, '이 명단과 약속 조건에 동의');
    }
    await visible(text(applicant, '확정'));
    await shot(applicant, 'confirmed');

    clockChanged = true;
    setup('browser-clock', starts);
    for (const page of actors) {
      await open(page, route, button(page, '체크인 위치 확인에 동의해요'));
      await click(page, '체크인 위치 확인에 동의해요');
      await page.context().setGeolocation(position);
      await click(page, '현재 위치로 체크인');
      const checkin = text(page, '내 체크인이 기록됐어요.');
      const error = page.getByText(/위치 권한이 필요해요|위치 서비스가 꺼져 있어요|현재 위치를 확인하지 못했어요|약속 장소 근처에서 정확한 위치|지금은 체크인할 수 없어요|위치 요청을 다시 시작해 주세요/).filter({ visible: true }).first();
      await visible(checkin.or(error).first());
      if (!await checkin.isVisible()) assert.fail('Check-in failed: ' + await error.textContent());
    }
    await visible(text(applicant, '실제 만남 인증'));
    setup('browser-clock', new Date(day + 4 * 3_600_000).toISOString());
    for (const page of actors) {
      await open(page, route, button(page, '이 멤버로 다시 모일래요'));
      await click(page, '이 멤버로 다시 모일래요');
    }
    await visible(applicant.getByRole('link', { name: /함께 만든 그룹 보기/ }));
    await applicant.getByRole('link', { name: /함께 만든 그룹 보기/ }).click({ timeout: 30000 });
    await applicant.waitForURL(/\/group\/[\da-f-]+$/u, { timeout: 30000 });
    await open(host, '/friends', heading(host, '내 친구'));
    await visible(text(host, '아직 1대1 매칭된 친구가 없어요'));
    assert.equal(await text(host, '이준호').count(), 0);
    assert.deepEqual(failures, []);
    console.log('Browser passed · public entry, people and activity discovery, story, proposal, three-party consent, GPS, verified attendance, matched-friend exclusion and a new group.');
  } finally {
    if (clockChanged) setup('browser-clock', 'reset');
    if (proposalId) setup('browser-cleanup', proposalId);
  }
}

module.exports = { runMeetingProposals };
