const assert = require('node:assert/strict');
const { mkdirSync, realpathSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { runNavigationScenarios } = require('./navigation-v622.cjs');
const { runRecruitmentScenarios } = require('./recruitment-v621.cjs');
const { runLaunchScenarios } = require('./launch-readiness.cjs');
const { runV82Scenarios } = require('./hybrid-v82.cjs');
const { runV81Scenarios } = require('./experience-v81.cjs');
const { runV7Scenarios } = require('./proposals-v7.cjs');
const { runIntentScenarios } = require('./intents-v62.cjs');

const playwright = process.env.PLAYWRIGHT_BIN;
if (!playwright) throw new Error('Start Playwright with npm run test:e2e.');
const { chromium } = require(dirname(realpathSync(playwright)));
const base = new URL(process.env.DONGNE_E2E_URL || 'http://localhost:8081');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Browser tests use a local Expo server.');
const apiPort = process.env.DONGNE_E2E_API_PORT;
assert.ok(apiPort, 'Set DONGNE_E2E_API_PORT to the disposable Supabase API port.');
const lightning = process.env.DONGNE_E2E_LIGHTNING === '1';
const experience = lightning || process.env.DONGNE_E2E_EXPERIENCE === '1';
const social = process.env.DONGNE_E2E_SOCIAL === '1';
const v83 = process.env.DONGNE_E2E_V83 === '1';
const v82 = process.env.DONGNE_E2E_V82 === '1';
const v81 = process.env.DONGNE_E2E_V81 === '1';
const v7 = process.env.DONGNE_E2E_V7 === '1';
const v622 = process.env.DONGNE_E2E_V622 === '1';
const v621 = process.env.DONGNE_E2E_V621 === '1';
const v62 = process.env.DONGNE_E2E_V62 === '1';
const captureScreenshots = process.env.DONGNE_E2E_SCREENSHOTS === '1';
const screenshots = resolve(process.env.DONGNE_E2E_SCREENSHOT_DIR || 'screenshots/local', v83 ? 'v8.3' : v82 ? 'v8.2' : v81 ? 'v8.1' : v7 ? 'v7' : v622 ? 'v6.2.2' : v621 ? 'v6.2.1' : v62 ? 'v6.2' : social ? 'v6.1' : lightning ? 'v5' : experience ? 'v4' : 'v3');
const meetingPosition = { latitude: 37.555, longitude: 126.922, accuracy: 8 };
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();
const text = (page, copy) => page.getByText(copy, { exact: true }).filter({ visible: true }).first();
const visible = (locator) => locator.waitFor({ timeout: 30000 });
const open = async (page, route, target) => {
  await page.goto(new URL(route, base).href);
  await visible(target);
};

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
  if (captureScreenshots) {
    await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
  }
}

async function photosReady(page, people) {
  await page.waitForFunction((names) => names.every((name) => [...document.images].some((image) =>
    image.alt === name + ' 프로필 사진' && image.complete && image.naturalWidth > 0)), people);
}

async function login(page, name, welcome) {
  await open(page, '/onboarding?accounts=1', button(page, name));
  await button(page, name).click();
  await visible(heading(page, '오늘 누구와 무엇을 할까요?'));
  if (welcome === '가까운 동네 친구') {
    await page.getByRole('link', { name: '가까운 친구 지도 열기' }).click();
    await visible(heading(page, welcome));
  }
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

async function socialFlow() {
  mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  const viewer = await browser.newPage({ viewport: { width: 360, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const author = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const pages = [viewer, author, desktop];
  const errors = [];
  try {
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
    console.log('V6.1 browser passed filters, story preview, map, profile and bilateral contact privacy.');
  } catch (error) {
    await Promise.all(pages.map((page, index) =>
      page.screenshot({ path: resolve(screenshots, `failure-session-${index + 1}.png`) }).catch(() => undefined)));
    throw error;
  } finally {
    await browser.close();
  }
}

async function extendedFlow(run) {
  mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  try {
    await run({ browser, apiPort, screenshots, button, heading, text, visible, open, login, shot });
  } catch (error) {
    if (((v7 || v81 || v82 || v83) && captureScreenshots) || v622) await Promise.all(browser.contexts().flatMap((context) => context.pages()).map((page, index) =>
      page.screenshot({ path: resolve(screenshots, `failure-session-${index + 1}.png`) }).catch(() => undefined)));
    throw error;
  } finally {
    await browser.close();
  }
}

async function main() {
  mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  const errors = [];
  const pages = [];
  let clockPage;
  const groupName = (experience ? 'V4 브라우저 사진 모임 ' : 'V3 브라우저 커피 모임 ') + Date.now().toString().slice(-7);
  const activityName = '동네 겨울 사진 모임 (가상)';
  const meetingName = experience ? activityName : 'V3 첫 커피 약속';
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
        errors.push('The Expo app is not connected to the selected local Supabase port (' + request.origin + ').');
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
    if (lightning) {
      await visible(a.getByRole('button', { name: /, .*보기$/ }).first());
      await open(b, '/meeting-intent?legacy=manage', button(b, '지금도 만날 수 있어요'));
      await button(b, '지금도 만날 수 있어요').click();
      await button(b, '러닝').click();
      await button(b, '새로운 친구').click();
      await button(b, '만남 의사 저장').click();
      await visible(text(b, '만남 의사를 저장했어요.'));
      await text(b, '프로필 미리보기').scrollIntoViewIfNeeded();
      await shot(b, '18-i-meeting-intent');
      await visible(a.getByText('러닝 할래요', { exact: true }).first());
      await shot(a, '19-e-map-intent');
      await button(a, '추천 조건 설정').click();
      await button(a, '동성 친구').click();
      await button(a, '조건 적용').click();
      await visible(a.getByRole('link', { name: '내 프로필에서 성별 설정' }));
      await visible(text(a, '이 조건에 맞는 친구가 없어요'));
      await shot(a, '23-same-gender-filter');
      await button(a, '추천 조건 설정').click();
      await button(a, '모든 성별').click();
      await button(a, '조건 적용').click();
      await visible(a.getByText('러닝 할래요', { exact: true }).first());
      await button(b, '공개 안 함').click();
      await button(b, '공개 끄기').click();
      await visible(text(b, '만남 의사를 숨겼어요.'));
      await a.getByText('러닝 할래요', { exact: true }).first().waitFor({ state: 'hidden' });
      await open(b, '/friend-invites?kind=groups', heading(b, invites));
    }
    if (experience) {
      await open(b, '/availability?legacy=manage', button(b, '지금부터 2시간'));
      await button(b, '지금부터 2시간').click();
      await button(b, '이 시간 공유하기').click();
      await visible(button(b, '가능 시간 공유 끄기'));
      await shot(b, '17-availability');
      await button(a, '만날 수 있는 친구').click();
      await visible(heading(a, '만날 수 있는 친구'));
      await button(a, '목록 보기').click();
      await visible(a.getByRole('checkbox', { name: '김서윤 초대 선택' }));
      await button(b, '가능 시간 공유 끄기').click();
      await button(b, '이 시간 공유하기').waitFor();
      await button(a, '전체 친구 보기').click();
      await open(a, '/activity-library', heading(a, '같이 가볼까요?'));
      const activity = a.getByRole('link', { name: activityName });
      await visible(activity);
      await shot(a, '01-activity-feed');
      await activity.click();
      await visible(heading(a, activityName));
      const detail = new URL(a.url()).pathname;
      if (await button(a, '저장 해제').count()) {
        await button(a, '저장 해제').click();
        await visible(button(a, '위시리스트에 저장'));
      }
      await button(a, '위시리스트에 저장').click();
      await visible(button(a, '저장 해제'));
      await shot(a, '02-activity-detail');
      for (const page of [b, c]) {
        await open(page, detail, heading(page, activityName));
        if (await button(page, '위시리스트에 저장').count()) await button(page, '위시리스트에 저장').click();
        const clearInterest = button(page, '관심 공개 끄기');
        if (await clearInterest.count()) await clearInterest.click();
        await button(page, '관심 공개에 동의').click();
        await visible(clearInterest);
      }
      await button(a, '이 활동을 같이할 친구 찾기').click();
      await visible(heading(a, '이 활동을 같이할 친구'));
      await button(a, '목록 보기').click();
      for (const name of ['김서윤', '이준호'])
        await a.getByRole('checkbox', { name: name + ' 초대 선택' }).click();
      assert.equal(await a.getByRole('checkbox', { name: / 초대 선택$/ }).count(), 2);
      await shot(a, '03-activity-matching');
    } else {
      await visible(a.getByRole('button', { name: /, .*보기$/ }).first());
      await shot(a, '01-discovery-map');
      await button(a, '지도 확대').click();
      await button(a, '지도 축소').click();
      for (const filter of ['30분 이내', '60분 이내', '90분 이내']) {
        await button(a, '추천 조건 설정').click();
        await button(a, filter).click();
        assert.equal(await button(a, filter).getAttribute('aria-pressed'), 'true');
        await button(a, '조건 적용').click();
        await visible(text(a, '±3세 · ' + filter));
      }
      await button(a, '추천 조건 설정').click();
      const running = a.getByRole('button', { name: '러닝', exact: true }).last();
      await running.click();
      assert.equal(await running.getAttribute('aria-pressed'), 'true');
      await button(a, '취소').click();
      await visible(text(a, '±3세 · 90분 이내'));
      await button(a, '추천 조건 설정').click();
      await button(a, '초기화').click();
      await button(a, '조건 적용').click();
      await pickFromMap(a, '김서윤');
      assert.equal(await button(a, '그룹 만들기').isDisabled(), true);
      await button(a, '목록 보기').click();
      assert.equal(await a.getByRole('checkbox', { name: '김서윤 초대 선택' }).getAttribute('aria-checked'), 'true');
      await button(a, '지도 보기').click();
      await pickFromMap(a, '이준호');
      await shot(a, '03-map-selection');
    }
    await button(a, '그룹 만들기').click();
    await a.getByRole('textbox', { name: '그룹 이름' }).fill(groupName);
    await visible(text(a, '모든 친구의 이동 조건이 확인됐어요.'));
    await button(a, '그룹 초대 보내기').click();
    await visible(heading(a, '친구 2명에게 초대를 보냈어요.'));
    await button(a, '초대 현황 보기').click();
    await a.waitForURL('**/group/*');
    const groupRoute = new URL(a.url()).pathname;
    await Promise.all([b, c].map(async (page) => {
      await open(page, '/friend-invites?kind=groups', text(page, groupName));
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

    if (experience) await button(a, '이 활동으로 약속 제안').click();
    else {
      await button(a, '약속 제안하기').click();
      await a.getByRole('textbox', { name: '약속 이름' }).fill(meetingName);
      await button(a, '가상 카페 위치 사용').click();
    }
    const proposal = a.waitForResponse((response) => ['propose', 'propose_meeting'].includes(response.request().postDataJSON()?.action)
      && response.url().includes('/rest/v1/rpc/'));
    await button(a, '일정 투표 시작').click();
    const proposed = await proposal;
    const proposedMeeting = await proposed.json();
    assert.ok(proposed.ok() && proposedMeeting.id, 'Meeting proposal failed: ' + (proposedMeeting.message || proposed.status()));
    await a.waitForURL('**/meeting/' + proposedMeeting.id);
    const meetingRoute = new URL(a.url()).pathname;
    const vote = '이 시간에 투표';
    const deposit = '참석하고 보증금 예치하기';
    const meetingAction = (page, label, title = meetingName) => text(page, title).locator('..').getByRole('button', { name: label, exact: true });
    await open(a, '/meetings', meetingAction(a, '일정 후보 보기'));
    await meetingAction(a, '일정 후보 보기').click();
    await visible(button(a, vote));
    await Promise.all([b, c].map((page) => open(page, meetingRoute, button(page, vote))));
    await button(a, vote).click();
    await button(b, vote).click();
    await visible(text(c, '2명 선택'));
    assert.equal(await button(c, deposit).count(), 0);
    await shot(a, '05-meeting-vote');
    await button(c, vote).click();
    await Promise.all([a, b, c].map((page) => visible(button(page, deposit))));
    await open(b, '/meetings', meetingAction(b, '참석 동의와 보증금 확인'));
    await meetingAction(b, '참석 동의와 보증금 확인').click();
    await visible(button(b, deposit));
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
    const checkInGroup = async () => {
      clockPage = a;
      await button(a, '개발용 · 약속 시간으로 이동').click();
      await Promise.all([a, b, c].map(async (page) => {
        if (page === b && !experience) {
          await open(page, '/meetings', meetingAction(page, '체크인하기'));
          await meetingAction(page, '체크인하기').click();
        } else await button(page, 'GPS 체크인').click();
        await visible(heading(page, 'GPS 체크인'));
        await button(page, '체크인 위치 확인에 동의해요').click();
        await page.context().setGeolocation(meetingPosition);
        await button(page, '현재 위치로 체크인').click();
        await visible(text(page, '정상 참석이 기록됐어요. 예치한 보증금은 전액 반환됐어요.'));
        await button(page, '약속으로 돌아가기').click();
        await visible(text(page, '환불 완료'));
      }));
      await Promise.all([a, b, c].map((page) => visible(text(page, '만남 인증'))));
    };
    await checkInGroup();
    await shot(a, '08-meeting-verified');
    const example = '전시 보고 커피 한 잔';
    await open(b, '/meetings?section=history', meetingAction(b, '약속 세부 정보', example));
    await meetingAction(b, '약속 세부 정보', example).click();
    await visible(text(b, '만남 인증'));
    if (experience) {
      await button(a, '다시 만나고 싶어요').click();
      await button(a, '비공개 응답 보내기').click();
      await visible(text(a, '응답을 보냈어요.'));
      await open(a, groupRoute, button(a, '그룹 소개와 기록'));
      await button(a, '그룹 소개와 기록').click();
      await visible(text(a, '다음에 함께할 활동'));
      await button(a, '이 퀘스트 시작').click();
      await button(a, '완료 표시').click();
      await button(a, '함께 완료했어요').click();
      await visible(text(a, '완료'));
      await shot(a, '09-repeat-and-quest');
      await button(a, '함께한 기록').click();
      await visible(text(a, '정규 만남'));
      await button(a, '한 줄 기록 남기기').click();
      await a.getByRole('textbox', { name: '그룹에 남길 한 줄 기록' }).fill('골목을 함께 걸은 첫날');
      await button(a, '공동 기록 저장').click();
      await visible(text(a, '골목을 함께 걸은 첫날'));
      await button(a, '추억 지도').click();
      await visible(text(a, '골목을 함께 걸은 첫날'));
      await shot(a, '10-memory-map');
      await button(a, '모임 준비').click();
      await visible(text(a, '겹치는 시간'));
      await shot(a, '11-planner');
      await open(a, groupRoute, button(a, '이 활동으로 약속 제안'));
      await button(a, '이 활동으로 약속 제안').click();
      await button(a, '일정 투표 시작').click();
      await a.waitForURL((url) => url.pathname.startsWith('/meeting/') && url.pathname !== meetingRoute);
      const secondRoute = new URL(a.url()).pathname;
      await Promise.all([b, c].map((page) => open(page, secondRoute, button(page, vote))));
      await Promise.all([a, b, c].map((page) => button(page, vote).click()));
      for (const page of [a, b, c]) await pay(page);
      await checkInGroup();
      await open(a, groupRoute, button(a, '그룹 소개와 기록'));
      await button(a, '그룹 소개와 기록').click();
      await visible(text(a, '두 번째 만남'));
      await shot(a, '16-second-meeting');
      await button(a, '함께한 기록').click();
      await button(a, '지도에서 장소 보기').click();
      await visible(text(a, '함께 방문한 장소'));
      await visible(a.getByRole('button', { name: / · 2회$/ }));
      assert.equal(await a.getByText('정규 만남', { exact: true }).count(), 2);
      await button(a, '타임라인').click();
      assert.equal(await a.getByText('정규 만남', { exact: true }).count(), 2);
      if (lightning) {
        await open(a, '/friends', heading(a, home));
        await button(a, '만났던 친구').click();
        await visible(heading(a, '만났던 친구'));
        const pastMarkers = a.getByRole('button', { name: /, .*보기$/ });
        await visible(pastMarkers.first());
        await pastMarkers.first().scrollIntoViewIfNeeded();
        await shot(a, '24-met-friends-map');
        await button(a, '목록 보기').click();
        const person = a.getByRole('button', { name: '김서윤 프로필 보기' });
        await person.click();
        await visible(heading(a, '친구 프로필'));
        await shot(a, '25-met-friend-profile');
        await button(a, '번개약속 제안').click();
        await visible(heading(a, '번개약속 제안'));
        await button(a, groupName).click();
        await button(a, '망원한강공원').click();
        await a.getByRole('textbox', { name: '장소 이름 또는 주소 검색' }).scrollIntoViewIfNeeded();
        await shot(a, '20-lightning-create');
        await button(a, '번개약속 초대 보내기').click();
        await a.waitForURL('**/lightning/*');
        const lightningRoute = new URL(a.url()).pathname;
        await open(c, lightningRoute, text(c, '열 수 없는 번개약속이에요'));
        await open(b, '/', heading(b, '오늘 누구와 무엇을 할까요?'));
        await b.getByRole('link', { name: /받은 번개약속/ }).click();
        await visible(heading(b, '받은 번개약속'));
        await b.getByRole('link', { name: /커피.*망원한강공원/ }).and(b.locator(`a[href="${lightningRoute}"]`)).click();
        await visible(button(b, '번개약속 수락'));
        await visible(heading(b, '개설자 · 수락한 친구 없음'));
        await visible(heading(b, '함께 초대된 친구'));
        await photosReady(b, ['지우', '김서윤']);
        await shot(b, '21-lightning-received');
        await button(b, '번개약속 수락').click();
        await visible(b.getByText('성립', { exact: true }).filter({ visible: true }).first());
        await visible(a.getByText('성립', { exact: true }).filter({ visible: true }).first());
        await visible(heading(b, '확정 참석자 2명'));
        await photosReady(a, ['지우', '김서윤']);
        await shot(a, '22-lightning-confirmed');
        assert.equal(await button(b, 'GPS 체크인').count(), 0);
        await open(b, '/meetings', b.locator(`a[href="${lightningRoute}"]`));
        await b.locator(`a[href="${lightningRoute}"]`).click();
        await visible(heading(b, '확정 참석자 2명'));
        await button(a, '번개약속 취소').click();
        await button(a, '번개약속 취소 확인').click();
        await visible(text(a, '취소됨'));
      }
      await open(a, meetingRoute, text(a, '만남 인증'));
    }
    await a.setViewportSize({ width: 320, height: 570 });
    await shot(a, experience ? '12-small-meeting' : '09-small-meeting');

    const desktop = await makePage({ viewport: { width: 1440, height: 950 }, isMobile: false, hasTouch: false,
      colorScheme: 'dark', reducedMotion: 'reduce' });
    const discoveryRpc = '**/rest/v1/rpc/friend_discovery';
    const malformedDiscovery = (route) => route.request().postDataJSON()?.action === 'new'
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
    await shot(desktop, experience ? '13-discovery-desktop-dark' : '10-desktop-dark');
    if (experience) {
      await open(desktop, '/activity-library', heading(desktop, '같이 가볼까요?'));
      await visible(desktop.getByRole('link', { name: activityName }));
      await shot(desktop, '14-activities-desktop-dark');
      await open(desktop, '/content-admin', text(desktop, '콘텐츠 운영 권한이 필요해요'));
      const operator = await makePage({ viewport: { width: 1440, height: 950 }, isMobile: false, hasTouch: false });
      await open(operator, '/onboarding?accounts=1', button(operator, '한여름'));
      await button(operator, '한여름').click();
      await operator.waitForURL(new URL('/', base).href);
      await open(operator, '/content-admin', heading(operator, '콘텐츠 운영'));
      await button(operator, '수집 작업').click();
      await visible(text(operator, '최근 수집 결과'));
      await button(operator, '출처').click();
      await visible(text(operator, '등록된 출처'));
      await shot(operator, '15-content-desk');
    }
    assert.deepEqual(errors, []);
    console.log('Three independent browser sessions passed ' + (lightning ? 'V5 intent, discovery and targeted lightning invitations, including V4 flows.' : experience ? 'V4 activity and group experiences.' : 'V3 discovery, chat, voting, deposits, check-in and refunds.'));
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

(v83 ? extendedFlow(runLaunchScenarios) : v82 ? extendedFlow(runV82Scenarios) : v81 ? extendedFlow(runV81Scenarios) : v7 ? extendedFlow(runV7Scenarios) : v622 ? extendedFlow(runNavigationScenarios) : v621 ? extendedFlow(runRecruitmentScenarios) : v62 ? extendedFlow(runIntentScenarios) : social ? socialFlow() : main()).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
