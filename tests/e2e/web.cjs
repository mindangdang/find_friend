const assert = require('node:assert/strict');
const { mkdirSync, realpathSync } = require('node:fs');
const { dirname, resolve } = require('node:path');

const playwright = process.env.PLAYWRIGHT_BIN;
if (!playwright) throw new Error('Start Playwright with npm run test:e2e.');
const { chromium } = require(dirname(realpathSync(playwright)));
const base = new URL(process.env.DONGNE_E2E_URL || 'http://localhost:8081');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Browser tests use a local Expo server.');
const apiPort = process.env.DONGNE_E2E_API_PORT || '54321';
const screenshots = resolve('screenshots/local/v3');
const meetingPosition = { latitude: 37.555, longitude: 126.922, accuracy: 8 };
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();
const text = (page, copy) => page.getByText(copy, { exact: true }).first();
const visible = (locator) => locator.waitFor({ timeout: 30000 });
const open = async (page, route, target) => {
  await page.goto(new URL(route, base).href);
  await visible(target);
};

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
}

async function login(page, name, welcome) {
  await open(page, '/onboarding?accounts=1', button(page, name));
  await button(page, name).click();
  await visible(heading(page, welcome));
}

async function pickFromMap(page, name) {
  const markers = page.getByRole('button', { name: /, .*보기$/ });
  await visible(markers.first());
  for (let i = 0; i < await markers.count(); i++) {
    const label = await markers.nth(i).getAttribute('aria-label');
    await markers.nth(i).click();
    await visible(button(page, '닫기'));
    if (label.startsWith(name + ',') || await button(page, name + ' 살펴보기').count()) {
      if (!label.startsWith(name + ',')) await button(page, name + ' 살펴보기').click();
      await visible(heading(page, '친구 프로필'));
      const select = button(page, '그룹에 초대할 친구로 선택');
      await visible(select);
      assert.equal(await select.isEnabled(), true);
      await select.click();
      await shot(page, '02-friend-sheet');
      await button(page, '닫기').click();
      return;
    }
    await button(page, '닫기').click();
  }
  throw new Error(name + ' was not shown on the map.');
}

async function main() {
  mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  const errors = [];
  const pages = [];
  let clockPage;
  const groupName = 'V3 브라우저 커피 모임 ' + Date.now().toString().slice(-7);
  const meetingName = 'V3 첫 커피 약속';
  const home = '가까운 동네 친구';
  const invites = '받은 그룹 초대';
  const makePage = async (options = {}) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      geolocation: meetingPosition, permissions: ['geolocation'], ...options });
    pages.push(page);
    page.setDefaultTimeout(18000);
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const request = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(request.hostname) || request.port !== apiPort) {
        errors.push('The Expo app is not connected to the selected local Supabase port.');
        return route.abort();
      }
      return route.continue();
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    return page;
  };
  try {
    const [a, b, c] = await Promise.all([makePage(), makePage(), makePage()]);
    await Promise.all([login(a, '지우로 시작하기', home), login(b, '김서윤', invites), login(c, '이준호', invites)]);
    assert.equal(await button(b, '목록 보기').count(), 0);
    await visible(a.getByRole('button', { name: /, .*보기$/ }).first());
    await shot(a, '01-discovery-map');
    await button(a, '지도 확대').click();
    await button(a, '지도 축소').click();
    for (const filter of ['30분 이내', '60분 이내', '90분 이내', '전체']) {
      await button(a, filter).click();
      assert.equal(await button(a, filter).getAttribute('aria-pressed'), 'true');
    }
    await button(a, '러닝').click();
    await button(a, '모든 관심사').click();
    await pickFromMap(a, '김서윤');
    assert.equal(await button(a, '그룹 만들기').isDisabled(), true);
    await button(a, '목록 보기').click();
    assert.equal(await a.getByRole('checkbox', { name: '김서윤 초대 선택' }).getAttribute('aria-checked'), 'true');
    const checkboxes = a.getByRole('checkbox', { name: /초대 선택$/ });
    const added = [];
    await visible(checkboxes.nth(5));
    for (const choice of await checkboxes.all()) {
      const label = await choice.getAttribute('aria-label');
      if (label === '김서윤 초대 선택') continue;
      if (added.length === 4) {
        assert.equal(await choice.isDisabled(), true);
        break;
      }
      await choice.click();
      added.push(label.replace(/ 초대 선택$/, ''));
    }
    assert.equal(added.length, 4);
    await visible(text(a, '5/5명 선택'));
    for (const name of added) await button(a, name + ' 선택 해제').click();
    await visible(text(a, '1/5명 선택'));
    await button(a, '지도 보기').click();
    await pickFromMap(a, '이준호');
    await shot(a, '03-map-selection');
    await button(a, '그룹 만들기').click();
    await a.getByRole('textbox', { name: '그룹 이름' }).fill(groupName);
    await button(a, '그룹 초대 보내기').click();
    await visible(heading(a, '친구 2명에게 초대를 보냈어요.'));
    await button(a, '초대 현황 보기').click();
    await a.waitForURL('**/group/*');
    const groupRoute = new URL(a.url()).pathname;
    await Promise.all([b, c].map(async (page) => {
      await open(page, '/', text(page, groupName));
      await text(page, groupName).locator('../..').getByRole('button', { name: '초대 수락' }).click();
      await page.waitForURL('**' + groupRoute);
      await visible(heading(page, groupName));
    }));
    await open(a, groupRoute, heading(a, '단체 채팅'));
    await b.bringToFront();
    await visible(b.getByRole('textbox', { name: '그룹 메시지' }));
    const firstMessage = '약속 전에 인사해요. ' + groupName;
    await a.getByRole('textbox', { name: '그룹 메시지' }).fill(firstMessage);
    await button(a, '보내기').click();
    await visible(text(b, firstMessage));
    await shot(a, '04-group-chat');

    await button(a, '약속 제안하기').click();
    await a.getByRole('textbox', { name: '약속 이름' }).fill(meetingName);
    await button(a, '가상 카페 위치 사용').click();
    await button(a, '일정 투표 시작').click();
    await a.waitForURL('**/meeting/*');
    const meetingRoute = new URL(a.url()).pathname;
    const vote = '이 시간에 투표';
    const deposit = '참석하고 보증금 예치하기';
    await Promise.all([b, c].map((page) => open(page, meetingRoute, button(page, vote))));
    await button(a, vote).click();
    await button(b, vote).click();
    await visible(text(c, '2명 선택'));
    assert.equal(await button(c, deposit).count(), 0);
    await shot(a, '05-meeting-vote');
    await button(c, vote).click();
    await Promise.all([a, b, c].map((page) => visible(button(page, deposit))));
    await shot(a, '06-meeting-funding');

    const pay = async (page, shouldFail = false) => {
      await button(page, deposit).click();
      await visible(heading(page, '참석 보증금'));
      const payButton = button(page, '동의하고 테스트 보증금 예치');
      await visible(payButton);
      assert.equal(await payButton.isDisabled(), true);
      await button(page, '참석과 보증금 반환 조건에 동의해요').click();
      if (shouldFail) {
        await shot(page, '07-deposit-consent');
        await button(page, '실패 흐름 테스트').click();
        await button(page, '테스트 보증금 다시 예치').click();
      } else await payButton.click();
      await button(page, '약속으로 돌아가기').click();
    };
    await pay(a, true);
    await pay(b);
    await visible(text(c, '2명 예치 완료 · 확정에 3명 필요'));
    await pay(c);
    await Promise.all([a, b, c].map((page) => visible(text(page, '약속 확정'))));
    clockPage = a;
    await button(a, '개발용 · 약속 시간으로 이동').click();
    await Promise.all([a, b, c].map(async (page) => {
      await button(page, 'GPS 체크인').click();
      await visible(heading(page, 'GPS 체크인'));
      await button(page, '체크인 위치 확인에 동의해요').click();
      await page.context().setGeolocation(meetingPosition);
      await button(page, '현재 위치로 체크인').click();
      await visible(text(page, '정상 참석이 기록됐어요. 예치한 보증금은 전액 반환됐어요.'));
      await button(page, '약속으로 돌아가기').click();
      await visible(text(page, '환불 완료'));
    }));
    await Promise.all([a, b, c].map((page) => visible(text(page, '만남 인증'))));
    await shot(a, '08-meeting-verified');
    await a.setViewportSize({ width: 320, height: 570 });
    await shot(a, '09-small-meeting');

    const desktop = await makePage({ viewport: { width: 1440, height: 950 }, isMobile: false, hasTouch: false,
      colorScheme: 'dark', reducedMotion: 'reduce' });
    const discoveryRpc = '**/rest/v1/rpc/app_query';
    const malformedDiscovery = (route) => route.request().postDataJSON()?.action === 'discovery_map'
      ? route.fulfill({ json: null }) : route.fallback();
    await desktop.route(discoveryRpc, malformedDiscovery);
    await login(desktop, '지우로 시작하기', home);
    await visible(button(desktop, '다시 시도'));
    await desktop.unroute(discoveryRpc, malformedDiscovery);
    await button(desktop, '다시 시도').click();
    await visible(desktop.getByRole('button', { name: /, .*보기$/ }).first());
    const zoom = button(desktop, '지도 확대');
    await zoom.focus();
    await desktop.keyboard.press('Enter');
    await button(desktop, '지도 축소').click();
    await shot(desktop, '10-desktop-dark');
    assert.deepEqual(errors, []);
    console.log('Three independent browser sessions completed discovery, chat, voting, deposits, check-in and refunds.');
  } catch (error) {
    if (errors.length) console.error(...new Set(errors));
    for (const [index, page] of pages.entries()) {
      await page.screenshot({ path: resolve(screenshots, `failure-session-${index + 1}.png`) }).catch(() => undefined);
    }
    throw error;
  } finally {
    try {
      if (clockPage) {
        const restore = button(clockPage, '현재 시간 복원');
        await open(clockPage, '/settings?section=clock', restore);
        const [result] = await Promise.all([
          clockPage.waitForResponse((response) => response.url().endsWith('/rpc/app_command')
            && response.request().postDataJSON()?.action === 'clock'),
          restore.click(),
        ]);
        assert.equal(result.ok(), true, 'Local test clock restored');
      }
    } finally {
      await browser.close();
    }
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
