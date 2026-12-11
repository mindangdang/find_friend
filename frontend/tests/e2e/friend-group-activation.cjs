const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const fixture = (mode, ...args) => execFileSync(process.execPath, ['frontend/tests/integration/friend-groups.mjs', mode, ...args], { encoding: 'utf8' });

async function runFriendGroupActivation({ browser, button, heading, visible, open, shot }) {
  const timings = {};
  const measure = async (name, task) => {
    const began = performance.now();
    await task();
    timings[name] = Math.round(performance.now() - began);
  };
  const names = ['테스트 지우', '테스트 서윤', '테스트 준호', '테스트 하린'];
  const urlErrors = [];
  const newPage = async (index) => {
    const context = await browser.newContext({ viewport: { width: index === 0 ? 360 : 390, height: 844 }, isMobile: true, hasTouch: true,
      colorScheme: index % 2 ? 'dark' : 'light' });
    const page = await context.newPage();
    page.on('pageerror', (error) => urlErrors.push(error.message));
    return { page, context };
  };
  const signUp = async (page, name) => {
    await open(page, '/onboarding?accounts=1', button(page, '새 테스트 계정 가입'));
    await button(page, '새 테스트 계정 가입').click();
    await visible(page.getByText('이용 조건 및 개인정보 안내', { exact: true }));
    await button(page, '이용 조건과 개인정보 안내에 동의').click();
    await button(page, '동의하고 계속').click();
    await button(page, '테스트 PASS 인증').click();
    await button(page, '테스트 얼굴 인증 완료').click();
    await page.context().setGeolocation({ latitude: 37.556, longitude: 126.920, accuracy: 15 });
    await page.context().grantPermissions(['geolocation']);
    await button(page, '현재 위치 사용').click();
    await page.getByLabel('행정구역').fill('마포구');
    await button(page, '활동지역 저장').click();
    await page.getByLabel('닉네임').fill(name);
    await button(page, '선택 프로필 항목').click();
    await button(page, '여성').click();
    await button(page, '산책').click();
    await button(page, '가입 완료').click();
    await visible(heading(page, '내 동네 친구 그룹'));
    await page.context().clearPermissions();
  };
  const join = async (page, { receive = false, existing = false } = {}) => {
    await button(page, existing ? '다시 매칭받기' : '친구 그룹 매칭 시작').click();
    await button(page, '다음').click();
    if (!existing) await button(page, '주말').click();
    await button(page, '다음').click();
    await button(page, '대학생').click();
    if (receive) await button(page, '그룹원의 개인 요청 받기').click();
    await button(page, '그룹이 열리면 같은 그룹원에게 위 다섯 항목을 공개하는 데 동의해요').click();
    await button(page, '내 생활권과 조건을 그룹 매칭에 사용하는 데 동의해요').click();
    await button(page, '이 조건으로 매칭 대기').click();
    await visible(heading(page, '조건이 맞는 친구를 찾고 있어요'));
  };
  const people = [];
  for (const [index, name] of names.entries()) {
    const person = await newPage(index);
    people.push(person);
    await signUp(person.page, name);
    await join(person.page, { receive: index < 2 });
  }

  const [{ page: first, context: firstContext }, { page: second, context: secondContext },
    { page: third, context: thirdContext }, { page: declining }] = people;
  await button(first, '매칭 상태 확인').click();
  for (const page of [first, second, third, declining]) {
    await page.reload();
    await visible(heading(page, '이 친구 그룹에 참여할까요?'));
    assert.equal(await page.getByText(/\/4명 수락/).count(), 1);
    assert.equal(await heading(page, '그룹원 소개').count(), 0);
    if (page !== declining) {
      await button(page, '그룹 참여 수락').click();
      await visible(heading(page, '다른 그룹원의 응답을 기다려요'));
    }
  }
  const { page: fourth } = await newPage(4);
  await signUp(fourth, '교체 후보');
  await join(fourth);
  await button(declining, '이번 제안 거절').click();
  await visible(button(declining, '다시 매칭받기'));
  await fourth.reload();
  await visible(heading(fourth, '이 친구 그룹에 참여할까요?'));
  await visible(fourth.getByText(/3\/4명 수락/));
  await first.reload();
  await visible(heading(first, '다른 그룹원의 응답을 기다려요'));
  await visible(first.getByText(/기존 수락은 유지/));
  await button(fourth, '그룹 참여 수락').click();
  await visible(heading(fourth, '그룹원 소개'));
  const review = async (page) => {
    await button(page, '다음 멤버 보기').click();
    await button(page, '다음 멤버 보기').click();
    await button(page, '소개 확인 마치기').click();
    await visible(heading(page, '단체 채팅'));
  };
  await measure('threeIntrosToChat', () => review(fourth));
  const roomPath = new URL(fourth.url()).pathname;
  assert.match(roomPath, /^\/group\//);
  await open(declining, roomPath, declining.getByText(/열 수 없는 그룹이에요|그룹 정보를 확인/).first());
  assert.equal(await heading(declining, '그룹원 소개').count(), 0);
  await open(first, roomPath, heading(first, '그룹원 소개'));
  assert.equal(await first.getByLabel('그룹 메시지').count(), 0);
  await button(first, '다음 멤버 보기').click();
  await first.reload();
  await visible(first.getByText('2 / 3', { exact: true }));
  await button(first, '공개 설정과 안전 도움').click();
  await button(first, '소개 카드 1').click();
  await visible(button(first, '그룹원 차단'));
  await button(first, '그룹원 신고').click();
  await visible(heading(first, '사용자 신고'));
  await first.getByLabel('신고 사유').fill('소개 화면에서 접수한 테스트 신고');
  await button(first, '신고 제출').click();
  await visible(first.getByText('신고를 접수했어요.', { exact: true }));
  await button(first, '닫기').click();
  await visible(first.getByText('2 / 3', { exact: true }));
  if (!await button(first, '소개 카드 1').isVisible()) await button(first, '공개 설정과 안전 도움').click();
  await button(first, '소개 카드 1').click();
  await button(first, '그룹원 차단').click();
  await visible(first.getByText('1 / 2', { exact: true }));
  await open(first, '/settings?section=blocks', button(first, '차단 해제'));
  await button(first, '차단 해제').click();
  await visible(first.getByText('차단한 사용자가 없어요', { exact: true }));
  await open(first, roomPath, first.getByText('2 / 3', { exact: true }));
  const composerReady = first.getByLabel('그룹 메시지');
  const advance = button(first, '다음 멤버 보기');
  const finishIntro = button(first, '소개 확인 마치기');
  await advance.click();
  await visible(composerReady.or(finishIntro).first());
  if (await finishIntro.isVisible()) {
    await finishIntro.click({ timeout: 4000 }).catch(async (error) => {
      if (!await composerReady.isVisible()) throw error;
    });
  }
  await visible(composerReady);
  for (const page of [second, third]) {
    await open(page, '/', heading(page, '그룹원 소개'));
    await review(page);
  }
  const firstMessage = '저는 토요일 아침에 가벼운 산책을 좋아해요.';
  const topic = first.getByText('Find Friend · 대화 주제', { exact: true });
  const replyBox = first.getByLabel('그룹 메시지');
  await visible(topic);
  await visible(button(first, '첫 활동 후보 보기'));
  await button(first, '다른 질문 보기').click();
  await visible(first.getByText('요즘 즐겨하는 소소한 취미가 있나요?', { exact: true }));
  await shot(first, 'conversation-prompt');
  await button(first, '내 이야기 들려주기').click();
  assert.equal(await replyBox.inputValue(), '');
  assert.equal(await replyBox.evaluate((element) => element === document.activeElement), true);
  await replyBox.fill(firstMessage);
  await button(first, '보내기').click();
  await visible(first.getByText('첫 대화를 시작했어요 +5P', { exact: true }));
  await shot(first, 'conversation-reward');
  await visible(second.getByText(firstMessage, { exact: true }));
  await button(second, '답장').click();
  await visible(second.getByText(new RegExp('테스트 지우님에게 답장.*' + firstMessage.replace('.', '\\.'))));
  await button(second, '언제부터 시작하셨어요?').click();
  const secondReply = second.getByLabel('그룹 메시지');
  assert.equal(await secondReply.inputValue(), '언제부터 시작하셨어요?');
  await shot(second, 'conversation-reply');
  await button(second, '보내기').click();
  await visible(second.getByText('답장으로 이야기를 이어갔어요 +1P', { exact: true }));
  await visible(first.getByText('언제부터 시작하셨어요?', { exact: true }));
  await button(first, names[1]).click();
  await visible(heading(first, names[1] + ' 프로필'));
  await open(first, roomPath, heading(first, '단체 채팅'));
  await visible(heading(first, '첫 만남을 정해볼까요?'));
  await shot(first, 'first-activity');
  const vote = (page) => button(page, / · 가능 \d명 · (선택하기|선택됨)/);
  await measure('chatVote', async () => {
    await vote(first).click();
    await visible(button(first, /가능 1명 · 선택됨/));
  });
  await vote(first).click();
  await visible(button(first, /가능 0명 · 선택하기/));
  for (const page of [first, second, third]) {
    await vote(page).click();
    await visible(button(page, /선택됨/));
  }
  await first.getByLabel('그룹 메시지').fill('산책 끝나고 근처에서 쉴까요?');
  await button(first, '보내기').click();
  await visible(second.getByText('산책 끝나고 근처에서 쉴까요?', { exact: true }));
  await button(second, '답장').click();
  await second.getByLabel('그룹 메시지').fill('응.');
  await button(second, '보내기').click();
  await visible(first.getByText('응.', { exact: true }));
  await open(second, '/friend-points', heading(second, '내 포인트'));
  await visible(second.getByText('유효한 답장', { exact: true }).first());
  await first.reload();
  await visible(first.getByText('최종 장소 정하기', { exact: true }));
  const chooseVenue = async (container) => {
    await visible(heading(container, '최종 시간과 장소 선택'));
    await heading(container, '최종 시간과 장소 선택').locator('..').getByRole('button', { name: /\d{1,2}:\d{2}$/ }).first().click();
    await button(container, '망원한강공원 · 마포구').click();
    await button(container, '이 시간과 장소로 참가 모집').click();
    await visible(button(container, '내 참가 확정 및 모의 예치'));
  };
  await measure('scheduleAndVenue', async () => {
    await first.getByRole('link', { name: /최종 장소 정하기/ }).click();
    await chooseVenue(first);
  });
  const detail = new URL(first.url());
  const activityPath = detail.pathname + detail.search;
  const deposit = async (page) => {
    await button(page, '5,000원 모의 예치에 동의').click();
    await button(page, '내 참가 확정 및 모의 예치').click();
    await visible(page.getByText(/모의 보증금 예치 완료/));
  };
  for (const page of [first, second, third]) {
    await open(page, activityPath, button(page, '이 조건으로 참여할게요'));
    await button(page, '이 조건으로 참여할게요').click();
    await visible(button(page, '활동 참여 의사 철회'));
  }
  await shot(third, '390-activity-agreement');
  await open(first, '/', first.getByText('첫 활동 합의 완료', { exact: true }));
  await shot(first, '360-home-agreed');
  await open(first, activityPath, button(first, '내 참가 확정 및 모의 예치'));
  await measure('individualMockDeposit', () => deposit(first));
  for (const page of [second, third]) {
    await open(page, activityPath, button(page, '내 참가 확정 및 모의 예치'));
    await deposit(page);
  }
  await open(fourth, activityPath, heading(fourth, '그룹 약속'));
  assert.equal(await button(fourth, '내 참가 확정 및 모의 예치').count(), 0);
  const coordinates = JSON.parse(fixture('browser-checkin-clock'));
  await open(first, activityPath, button(first, 'GPS 체크인'));
  await button(first, 'GPS 체크인').click();
  await visible(first.getByText(/위치 권한이 필요해요/));
  assert.equal(await first.getByText('GPS 참석 확인 완료', { exact: true }).count(), 0);
  await firstContext.setGeolocation({ ...coordinates, latitude: coordinates.latitude + 0.05, accuracy: 15 });
  await firstContext.grantPermissions(['geolocation']);
  await button(first, 'GPS 체크인').click();
  await visible(first.getByText('약속 장소 근처에서 정확한 위치를 다시 확인해 주세요.', { exact: true }));
  assert.equal(await first.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }).count(), 0);
  fixture('browser-refund-error');
  try {
    await firstContext.setGeolocation({ ...coordinates, accuracy: 15 });
    await button(first, 'GPS 체크인').click();
    await visible(first.getByRole('alert').filter({ hasText: '테스트 보증금 반환 실패' }));
    await visible(first.getByText('모의 보증금 예치 완료 · 5,000원', { exact: true }));
    assert.equal(await first.getByText('GPS 참석 확인 완료', { exact: true }).count(), 0);
  } finally {
    fixture('browser-refund-retry');
  }
  await measure('mockGpsThroughRefund', async () => {
    await firstContext.setGeolocation({ ...coordinates, accuracy: 15 });
    await button(first, 'GPS 체크인').click();
    await visible(first.getByText('GPS 참석 확인 완료', { exact: true }));
    await visible(first.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));
  });
  await shot(first, 'gps-refund');
  for (const [page, context] of [[second, secondContext], [third, thirdContext]]) {
    await context.setGeolocation({ ...coordinates, accuracy: 15 });
    await context.grantPermissions(['geolocation']);
    await open(page, activityPath, button(page, 'GPS 체크인'));
    await button(page, 'GPS 체크인').click();
    await visible(page.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));
  }

  const [firstAward, secondAward] = JSON.parse(fixture('browser-first-followup', ...names.slice(0, 2)));
  for (const [page, width, award] of [[first, 360, firstAward], [second, 390, secondAward]]) {
    const followup = button(page, '첫 활동과 다음 행동 보기');
    await open(page, '/', followup);
    await followup.click();
    const choices = heading(page, '함께한 활동을 이어가 볼까요?');
    await visible(choices);
    if (award) await visible(page.getByText(`이번 참석 보상 +${award}P`, { exact: true }));
    else assert.equal(await page.getByText(/이번 참석 보상 \+\d+P/).count(), 0);
    await visible(page.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));
    await shot(page, width + '-post-activity-followup');
    await button(page, '나중에 하기').click();
    await choices.waitFor({ state: 'hidden' });
  }

  await open(first, '/', first.getByRole('link', { name: '호감 메시지', exact: true }));
  const interest = '책방 이야기를 같이 해보고 싶어요.';
  await first.getByRole('link', { name: '호감 메시지', exact: true }).click();
  await visible(heading(first, '호감 메시지를 보낼 사람'));
  await shot(first, '360-interest-person');
  assert.equal(await button(first, names[2]).count(), 0);
  await button(first, names[1]).click();
  await first.getByRole('textbox', { name: '조금 더 친해지고 싶은 이유' }).fill(interest);
  await visible(first.getByText(/필요 5P/));
  await shot(first, '360-interest-composer');
  await button(first, '호감 메시지 보내기').click();
  await visible(first.getByText(/호감 메시지를 보냈어요/));
  await open(second, '/social?section=requests&request=interest', button(second, '대화 수락'));
  await visible(second.getByText(interest, { exact: true }));
  await button(second, '대화 수락').click();
  await visible(second.getByRole('link', { name: '개인 대화 열기' }));
  await open(first, '/friend-points', heading(first, '최근 획득·사용 내역'));
  await visible(first.getByText('그룹원에게 관심 보내기', { exact: true }));
  await visible(first.getByText('-5P', { exact: true }));

  const card = (page, title) => heading(page, title).locator('xpath=../../..');
  const proposePair = async (title, tomorrow = false) => {
    await open(first, '/my-group', heading(first, '그룹원과 이어가기'));
    await button(first, names[1]).click();
    await button(first, '2인 활동 작성하기').click();
    await first.getByLabel('활동 이름').fill(title);
    await first.getByLabel('만나는 장소').fill('망원한강공원 안내센터');
    if (tomorrow) await button(first, '내일').click();
    await button(first, '활동 투표 열기').click();
    await visible(heading(first, title));
  };
  const fundPair = async (title) => {
    await open(second, '/my-group', heading(second, title));
    for (const [page, count] of [[first, 0], [second, 1]]) {
      const activity = card(page, title);
      await button(activity, new RegExp(` · ${count}명$`)).click();
      await button(activity, '가능 시간 저장').click();
      await visible(activity.getByText(/내 가능 시간을 저장했어요/));
    }
    await first.reload();
    await chooseVenue(card(first, title));
    await deposit(card(first, title));
    await open(second, '/my-group', button(card(second, title), '내 참가 확정 및 모의 예치'));
    await deposit(card(second, title));
    await visible(card(second, title).getByText('예치 완료 2명 · 최소 2명', { exact: true }));
  };
  const pairTitle = '둘이 동네 책방 둘러보기';
  await proposePair(pairTitle);
  await open(third, '/my-group', heading(third, '그룹원과 이어가기'));
  await visible(heading(third, '다른 그룹도 만나는 프로그램'));
  assert.equal(await heading(third, pairTitle).count(), 0);
  await fundPair(pairTitle);
  const pairCoordinates = JSON.parse(fixture('browser-checkin-clock'));
  for (const [page, context] of [[first, firstContext], [second, secondContext]]) {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ ...pairCoordinates, accuracy: 15 });
    const activity = card(page, pairTitle);
    await open(page, '/my-group', button(activity, 'GPS 체크인'));
    await button(activity, 'GPS 체크인').click();
    await visible(activity.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));
    await open(page, roomPath, heading(page, '단체 채팅'));
    await visible(page.getByLabel('그룹 메시지'));
  }

  const cancelledTitle = '취소한 책방 약속';
  await proposePair(cancelledTitle, true);
  await fundPair(cancelledTitle);
  const cancelled = card(first, cancelledTitle);
  await button(cancelled, '약속 취소').click();
  await button(cancelled, '약속 취소 확인').click();
  await open(second, '/my-group', heading(second, '우리끼리 소규모 활동'));
  await button(second, '지난 활동').click();
  await visible(card(second, cancelledTitle).getByText('약속 취소', { exact: true }));
  await visible(card(second, cancelledTitle).getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));

  const missedTitle = '체크인 이의제기 약속';
  await proposePair(missedTitle, true);
  await fundPair(missedTitle);
  fixture('browser-checkin-closed');
  const missed = card(second, missedTitle);
  await open(second, '/my-group', button(missed, '체크인 또는 반환 이의제기'));
  await button(missed, '체크인 또는 반환 이의제기').click();
  await missed.getByLabel('이의제기 사유').fill('실내에서 정확한 위치를 받지 못했어요.');
  await button(missed, '이의제기 제출').click();
  await visible(missed.getByText('이의제기 접수 완료', { exact: true }));

  const historyLink = (page, title) => page.getByRole('link', { name: new RegExp(title) });
  const verifyHistory = async (page, title, status) => {
    await visible(historyLink(page, title).filter({ hasText: status }));
  };
  for (const [page, width] of [[first, 360], [second, 390]]) {
    await open(page, '/activity-history', heading(page, '활동 이력'));
    await verifyHistory(page, pairTitle, /참가 완료.*모의 보증금 전액 반환/);
    await verifyHistory(page, cancelledTitle, /취소.*모의 보증금 전액 반환/);
    await verifyHistory(page, missedTitle, /참석 기록 없음.*모의 운영자 검토 중/);
    await shot(page, width + '-activity-history');
  }

  await open(fourth, '/my-group', button(fourth, '그룹 설정'));
  await button(fourth, '그룹 설정').click();
  await button(fourth, '공개 설정과 안전 도움').click();
  await button(fourth, '공개 동의 철회').click();
  await button(fourth, '공개 철회 및 그룹 나가기 확인').click();
  await visible(button(fourth, '다시 매칭받기'));
  await open(fourth, roomPath, fourth.getByText(/열 수 없는 그룹이에요|그룹 정보를 확인/).first());
  assert.equal(await fourth.getByLabel('그룹 메시지').count(), 0);
  await open(third, '/my-group', heading(third, '그룹원과 이어가기'));
  await button(third, names[0]).click();
  await button(third, '그룹원 차단').click();
  await button(third, names[0]).waitFor({ state: 'hidden', timeout: 30000 });
  await open(third, '/settings?section=blocks', button(third, '차단 해제'));
  await visible(third.getByText(names[0], { exact: true }));
  const leave = async (page) => {
    await open(page, '/my-group', button(page, '그룹 설정'));
    await button(page, '그룹 설정').click();
    await button(page, '친구 그룹 나가기').click();
    await button(page, '친구 그룹 나가기 확인').click();
    await visible(button(page, '다시 매칭받기'));
  };
  await leave(third);
  await open(third, roomPath, third.getByText(/열 수 없는 그룹이에요|그룹 정보를 확인/).first());
  assert.equal(await third.getByLabel('그룹 메시지').count(), 0);
  await leave(second);
  await open(second, '/activity-history', heading(second, '활동 이력'));
  await verifyHistory(second, pairTitle, /참가 완료.*모의 보증금 전액 반환/);
  await historyLink(second, pairTitle).click();
  await visible(second.getByText('모의 보증금 전액 반환 · 5,000원', { exact: true }));
  assert.equal(await second.getByLabel('그룹 메시지').count(), 0);
  for (const page of [second, third, fourth, declining]) {
    await open(page, '/', button(page, '다시 매칭받기'));
    await join(page, { existing: true });
  }
  await button(second, '매칭 상태 확인').click();
  for (const page of [second, third, fourth]) {
    await open(page, '/', button(page, '그룹 참여 수락'));
    await button(page, '그룹 참여 수락').click();
    await visible(heading(page, '다른 그룹원의 응답을 기다려요'));
  }
  await open(declining, '/', button(declining, '이번 제안 거절'));
  await button(declining, '이번 제안 거절').click();
  await visible(button(declining, '다시 매칭받기'));
  await open(second, '/', heading(second, '다른 그룹원의 응답을 기다려요'));
  fixture('browser-match-deadline');
  for (const page of [second, third, fourth]) {
    await open(page, '/', heading(page, '조건이 맞는 친구를 찾고 있어요'));
    assert.equal(await heading(page, '그룹원 소개').count(), 0);
  }
  assert.deepEqual(urlErrors, []);
  console.log('V11.3 mobile activation task durations (ms)', JSON.stringify(timings));
}

module.exports = { runFriendGroupActivation };
