const assert = require('node:assert/strict');

const meetingPosition = { latitude: 37.555, longitude: 126.922, accuracy: 8 };

async function photosReady(page, people) {
  await page.waitForFunction((names) => names.every((name) => [...document.images].some((image) =>
    image.alt === name + ' 프로필 사진' && image.complete && image.naturalWidth > 0)), people);
}

async function pickFromMap(page, name, { button, heading, visible, shot }) {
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

async function runGroupJourney({ browser, apiPort, base, button, heading, text, visible, open, login, shot }, activity) {
  const errors = [];
  const groupName = (activity ? '브라우저 사진 모임 ' : '브라우저 커피 모임 ') + Date.now().toString().slice(-7);
  const activityName = '동네 겨울 사진 모임 (가상)';
  const meetingName = activity ? activityName : '첫 커피 약속';
  const home = '가까운 동네 친구';
  const invites = '받은 그룹 초대';
  const makePage = async (options = {}) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      geolocation: meetingPosition, permissions: ['geolocation'], ...options });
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
    if (activity) {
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
    if (activity) {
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
      const activityLink = a.getByRole('link', { name: activityName });
      await visible(activityLink);
      await shot(a, '01-activity-feed');
      await activityLink.click();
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
      await pickFromMap(a, '김서윤', { button, heading, visible, shot });
      assert.equal(await button(a, '그룹 만들기').isDisabled(), true);
      await button(a, '목록 보기').click();
      assert.equal(await a.getByRole('checkbox', { name: '김서윤 초대 선택' }).getAttribute('aria-checked'), 'true');
      await button(a, '지도 보기').click();
      await pickFromMap(a, '이준호', { button, heading, visible, shot });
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

    if (activity) await button(a, '이 활동으로 약속 제안').click();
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
    if (!activity) {
      await open(a, '/meetings', meetingAction(a, '일정 후보 보기'));
      await meetingAction(a, '일정 후보 보기').click();
      await visible(button(a, vote));
    }
    await Promise.all([b, c].map((page) => open(page, meetingRoute, button(page, vote))));
    await button(a, vote).click();
    await button(b, vote).click();
    if (!activity) {
      await visible(text(c, '2명 선택'));
      assert.equal(await button(c, deposit).count(), 0);
      await shot(a, '05-meeting-vote');
    }
    await button(c, vote).click();
    await Promise.all([a, b, c].map((page) => visible(button(page, deposit))));
    if (!activity) {
      await open(b, '/meetings', meetingAction(b, '참석 동의와 보증금 확인'));
      await meetingAction(b, '참석 동의와 보증금 확인').click();
      await visible(button(b, deposit));
      await shot(a, '06-meeting-funding');
    }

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
    await pay(a, !activity);
    await pay(b);
    if (!activity) await visible(text(c, '2명 예치 완료 · 확정에 3명 필요'));
    await pay(c);
    await Promise.all([a, b, c].map((page) => visible(text(page, '약속 확정'))));
    const checkInGroup = async () => {
      await button(a, '개발용 · 약속 시간으로 이동').click();
      await Promise.all([a, b, c].map(async (page) => {
        if (page === b && !activity) {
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
    if (!activity) {
      const example = '전시 보고 커피 한 잔';
      await open(b, '/meetings?section=history', meetingAction(b, '약속 세부 정보', example));
      await meetingAction(b, '약속 세부 정보', example).click();
      await visible(text(b, '만남 인증'));
    }
    if (activity) {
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
    const desktop = await makePage({ viewport: { width: 1440, height: 950 }, isMobile: false, hasTouch: false,
      colorScheme: 'dark', reducedMotion: 'reduce' });
    if (!activity) {
      await a.setViewportSize({ width: 320, height: 570 });
      await shot(a, '09-small-meeting');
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
      await shot(desktop, '10-desktop-dark');
    } else {
      await login(desktop, '지우로 시작하기');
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
    console.log(activity ? 'Browser passed activity matching, repeat meetings and targeted lightning invitations.'
      : 'Browser passed discovery, group chat, voting, deposits, check-in and refunds.');
  } catch (error) {
    if (errors.length) console.error(...new Set(errors));
    throw error;
  }
}

module.exports = { runGroupJourney };
