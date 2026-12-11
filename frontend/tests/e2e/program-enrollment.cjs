const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const db = (...args) => execFileSync(process.execPath,
  [require.resolve('../integration/program-enrollment.mjs'), ...args], { encoding: 'utf8' }).trim();
const seoul = (value) => new Date(Date.parse(value) + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
const field = (page, label) => page.getByRole('textbox', { name: label, exact: true });

async function runProgramEnrollment({ browser, apiPort, button, heading, text, visible, open, shot }) {
  const trial = JSON.parse(db('browser-setup'));
  const route = '/experiences/' + trial.id;
  const ops = '/experience-operations/' + trial.id;
  const visitor = await browser.newPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const peer = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pages = [visitor, peer, admin];
  const errors = [];
  const selectForGroup = async (page) => {
    await button(page, '내 그룹에 프로그램 공유').click();
    await button(page, '그룹에서 함께 참여 선택').click();
    await visible(text(page, '내 그룹에서 함께 참여 선택'));
    await visible(text(page, '내 그룹의 참가 확정 0명'));
  };
  try {
    for (const page of pages) {
      page.on('pageerror', (failure) => errors.push(failure.message));
      await page.route(/\/(?:functions|rest|auth)\/v1\//, (request) => {
        const url = new URL(request.request().url());
        return ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === apiPort ? request.continue() : request.abort();
      });
    }
    await open(visitor, '/experiences/invalid', text(visitor, '공개되지 않은 프로그램이에요'));
    const preview = button(visitor, trial.title + ' 참가자 정보판');
    await open(visitor, '/experiences', preview);
    const search = field(visitor, '어떤 활동을 찾고 있나요?');
    await search.fill(trial.title);
    await visible(preview);
    await button(visitor, '대규모').click();
    await visible(preview);
    assert.equal(await visitor.getByRole('button', { name: '사람', exact: true }).count(), 0);
    await visitor.getByRole('link', { name: trial.title + ' 자세히 보기', exact: true }).click();
    await visible(heading(visitor, trial.title));
    await visitor.goBack();
    await visible(preview);
    assert.equal(await search.inputValue(), trial.title);
    let boardRequests = 0;
    visitor.on('request', (request) => {
      if (request.url().endsWith('/rpc/activity_connections') && request.postDataJSON()?.action === 'board') boardRequests++;
    });
    assert.equal(await preview.getAttribute('aria-expanded'), 'false');
    await preview.focus();
    await visitor.keyboard.press('Enter');
    await visible(heading(visitor, '참가자 정보판'));
    assert.equal(await preview.getAttribute('aria-expanded'), 'true');
    assert.equal(new URL(visitor.url()).pathname, '/experiences');
    assert.equal(boardRequests, 0, 'Anonymous expansion does not fetch the participant board.');
    await visitor.getByRole('link', { name: trial.title + ' 자세히 보기', exact: true }).click();
    await visible(heading(visitor, trial.title));
    await visible(text(visitor, '가상 실습 장소'));
    await visible(text(visitor, '모의 무료'));
    assert.equal(await text(visitor, '김서윤').count(), 0);
    await shot(visitor, '01-public-mobile-light');
    await visitor.bringToFront();
    await visitor.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await button(visitor, '프로그램 공유').focus();
    await visitor.keyboard.press('Enter');
    await visible(text(visitor, '프로그램 링크를 복사했어요.'));
    const shared = await visitor.evaluate(() => navigator.clipboard.readText());
    assert.equal(shared, visitor.url() + '?source=share');
    await open(peer, shared, heading(peer, trial.title));
    assert.equal(await text(peer, '김서윤').count(), 0);
    await open(peer, '/onboarding?accounts=1', button(peer, '김서윤'));
    await button(peer, '김서윤').click();
    await visible(heading(peer, '내 동네 친구 그룹').or(button(peer, '그룹 대화하기')).first());
    await open(peer, shared, heading(peer, trial.title));
    await selectForGroup(peer);
    await button(peer, '혼자 신청하기').click();
    await visible(heading(peer, '참가 확정'));
    await visible(text(peer, '내 그룹의 참가 확정 1명'));
    await button(peer, '프로필 공개 설정').click();
    await button(peer, '이 프로그램에 내 프로필 공개').click();
    await visible(button(peer, '내 프로필 공개 철회'));
    await button(peer, '가입 전 프로필 공개 동의').click();
    await visible(button(peer, '가입 전 프로필 공개 철회'));
    await open(visitor, shared, heading(visitor, trial.title));
    await button(visitor, '로그인하고 신청하기').click();
    await button(visitor, '지우로 시작하기').click();
    await visitor.waitForURL('**' + route + '?source=share');
    await selectForGroup(visitor);
    const participant = button(visitor, '김서윤 보기');
    await visible(participant);
    assert.equal(await visitor.getByRole('button', { name: '김서윤 보기', exact: true }).count(), 1);
    assert.equal(await field(visitor, '최소 공개 나이').count(), 0);
    await button(visitor, '전체 참가자').click();
    await visible(participant);
    assert.equal(await visitor.getByRole('button', { name: '김서윤 보기', exact: true }).count(), 1);
    await button(visitor, '나이: 전체').click();
    await button(visitor, '직접 설정').click();
    await field(visitor, '최소 공개 나이').fill('100');
    await button(visitor, '나이 범위 적용').click();
    await visible(text(visitor, '이 조건에서 볼 수 있는 참가자가 없어요.'));
    await button(visitor, '참가자 요약').click();
    await visible(text(visitor, '이 조건에서 볼 수 있는 참가자가 없어요.'));
    await button(visitor, '전체 참가자').click();
    await button(visitor, '나이: 100세 이상').click();
    await button(visitor, '나이 제한 없음').click();
    await button(visitor, '참가자 요약').click();
    await visible(participant);
    await visible(text(visitor, '김서윤'));
    await visitor.getByRole('link', { name: /참여 전 활동 대화/ }).click();
    await visible(heading(visitor, '참여 전 활동 대화'));
    const question = '처음 참여하는데 준비물이 있나요?';
    await field(visitor, '메시지').fill(question);
    await button(visitor, '보내기').click();
    await visible(text(visitor, question));
    await visible(text(visitor, '관심자'));
    await visitor.goBack();
    await button(visitor, '혼자 신청하기').click();
    await visible(heading(visitor, '참가 확정'));
    await visible(text(visitor, '내 그룹의 참가 확정 1명'));
    await button(visitor, '프로필 공개 설정').click();
    await button(visitor, '이 프로그램에 내 프로필 공개').click();
    await visible(button(visitor, '내 프로필 공개 철회'));
    await button(visitor, '참가자 간 사전 선택').click();
    await button(visitor, '김서윤 함께하고 싶어요').click();
    await visible(button(visitor, '김서윤 선택 취소'));
    assert.equal(await text(visitor, '서로 함께하고 싶어요').count(), 0);

    await open(peer, route, heading(peer, trial.title));
    await button(peer, '참가자 간 사전 선택').click();
    await button(peer, '지우 함께하고 싶어요').click();
    await visible(text(peer, '서로 함께하고 싶어요'));
    await shot(peer, '02-trial-mutual-mobile-dark');

    await open(admin, '/onboarding?accounts=1', button(admin, '한여름'));
    await button(admin, '한여름').click();
    await visible(heading(admin, '내 동네 친구 그룹').or(button(admin, '그룹 대화하기')).first());
    await open(admin, ops, heading(admin, trial.title));
    await visible(text(admin, '2개 그룹 · 개별 참가 확정 2명'));
    await button(admin, '모집 마감').click();
    await button(admin, '운영 변경 확정').click();
    await visible(button(admin, '운영 완료'));
    db('browser-clock', trial.startsAt);
    await button(admin, '지우 참석 확인').click();
    await visible(button(admin, '지우 참석 확인 철회'));
    await button(admin, '김서윤 참석 확인').click();
    await visible(button(admin, '김서윤 참석 확인 철회'));
    await shot(admin, '03-host-attendance-desktop');
    await open(visitor, route, button(visitor, '지금 함께하는 사람 찾기'));
    await button(visitor, '지금 함께하는 사람 찾기').click();
    await visible(heading(visitor, '지금 함께하는 회차'));
    await button(visitor, '활동 중 행동 신고').click();
    await visible(button(visitor, '김서윤'));
    assert.equal(await button(visitor, '다시 만나고 싶어요').count(), 0);
    await shot(visitor, '04-live-safety-mobile-light');

    db('browser-clock', trial.endsAt);
    await open(visitor, route, button(visitor, '그때 만났던 사람 찾기'));
    await button(visitor, '그때 만났던 사람 찾기').click();
    await visible(heading(visitor, '활동 마무리'));
    await button(visitor, '다음엔 이거 같이 해볼까요?').click();
    await visible(heading(visitor, '다시 함께하고 싶은 사람'));
    await button(visitor, '선호 응답 건너뛰기').click();
    await visible(text(visitor, '선호 응답 없이 계속할 수 있어요.'));
    await shot(visitor, '05-optional-follow-up-mobile-light');

    const after = '/experience-session/' + trial.slotId;
    await open(peer, after, heading(peer, '활동 마무리'));
    await button(peer, '그때 만났던 사람 찾기').click();
    await button(peer, '다음엔 이거 같이 해볼까요?').click();
    for (const [page, name] of [[visitor, '김서윤'], [peer, '지우']]) {
      await button(page, '이 회차 검색 공개 켜기').click();
      await visible(button(page, '이 회차 검색 공개 끄기'));
      await field(page, '기억나는 공개 정보').fill('닉네임 ' + name);
    }
    await button(visitor, '조건만으로 찾기').click();
    await visible(text(visitor, '닉네임 김서윤'));
    await button(visitor, '김서윤 공개 프로필').click();
    await button(visitor, '다시 만나고 싶어요').click();
    await visible(button(visitor, '내 관심 철회'));
    assert.equal(await text(visitor, '서로 다시 만나고 싶어 해요').count(), 0);
    await button(peer, '공동 참석자 검색').click();
    await button(peer, '지우 공개 프로필').click();
    await button(peer, '다시 만나고 싶어요').click();
    await visible(text(peer, '서로 다시 만나고 싶어 해요'));
    await visible(peer.getByRole('link', { name: /활동 같이할래요/ }));
    await button(peer, '이 회차 검색 공개 끄기').click();
    await visible(button(peer, '이 회차 검색 공개 켜기'));
    await text(peer, '서로 다시 만나고 싶어 해요').waitFor({ state: 'hidden' });
    await button(peer, '오늘 활동은 어땠나요?').click();
    for (const label of ['활동 자체의 재미', '새 참가자에 대한 배려', '자연스러운 교류', '운영자의 진행', '다시 참여할 의향']) {
      await button(peer, label + ' 4점').click();
    }
    await button(peer, '활동 평가 저장').click();
    await visible(text(peer, '평가를 저장했어요.'));
    await open(peer, route, heading(peer, '참석자가 말하는 활동'));
    await visible(text(peer, '참석자 평가를 모으고 있어요.'));
    await open(peer, after, heading(peer, '활동 마무리'));
    await button(peer, '다음엔 이거 같이 해볼까요?').click();
    await button(visitor, '김서윤 선택').click();
    await button(peer, '지우 선택').click();
    await visible(text(peer, '서로 선택'));
    for (const [page, condition, name] of [[visitor, '함께할 때만 참여', '김서윤'], [peer, '같이 참여 선호', '지우']]) {
      await field(page, '다음 활동').fill('climbing');
      await button(page, '클라이밍').click();
      await field(page, '참여 가능 기간 시작').fill(seoul(trial.season.from));
      await field(page, '참여 가능 기간 종료').fill(seoul(trial.season.to));
      await field(page, '최대 참가비 (원)').fill('20000');
      await button(page, condition).click();
      await button(page, name + ' 지정').click();
      await button(page, '다음 활동 선호 저장').click();
      await visible(text(page, '응답을 저장했어요.'));
    }
    await open(admin, '/experience-operations', heading(admin, '프로그램 운영'));
    await button(admin, '프로그램 만들기').click();
    await field(admin, '프로그램 활동').fill('climbing');
    await button(admin, '클라이밍').click();
    await button(admin, '후속 반').click();
    await button(admin, trial.title + ' 후속 반').click();
    const seasonTitle = trial.title + ' 정기반';
    for (const [label, value] of Object.entries({ '프로그램 이름': seasonTitle, '활동 내용과 성취': '클라이밍 기술을 함께 익혀요.',
      '생활권': '마포구', '강사': '가상 강사', '현장 진행자': '가상 진행자', '장소': '가상 실습 장소', '난이도': '입문',
      '참여 조건': '가상 운영', '취소와 환불 정책': '가상 환불', '안전 안내': '가상 안전 안내',
      '모집 시작': seoul(trial.season.opensAt), '모집 마감': seoul(trial.season.closesAt), '참가비 (원)': '15000' })) {
      await field(admin, label).fill(value);
    }
    await field(admin, '승인된 외부 결제 안내').fill('모의 입금 안내');
    await button(admin, '프로그램 초안 저장').click();
    await visible(heading(admin, seasonTitle));
    for (const [from, to] of trial.season.slots) {
      await field(admin, '회차 시작').fill(seoul(from));
      await field(admin, '회차 종료').fill(seoul(to));
      await field(admin, '회차 활동 내용').fill('기술 연습과 휴식');
      await button(admin, '회차 일정 추가').click();
      await admin.waitForFunction(() => document.querySelector('[aria-label="회차 활동 내용"]')?.value === '');
    }
    const season = new URL(admin.url()).pathname.split('/').pop();
    const seasonRoute = '/experiences/' + season;
    await button(admin, '모집 시작').click();
    for (const name of ['지우', '김서윤']) await button(admin, name + ' 반 제안 대상').click();
    await button(admin, '선택한 사람에게 반 제안').click();
    await visible(text(admin, '후속 반 제안 · 결제 기록 없음').first());
    for (const page of [visitor, peer]) {
      await open(page, seasonRoute, heading(page, seasonTitle));
      await button(page, '조건에 동의하고 후속 반 참여').click();
      await visible(heading(page, '결제 확인 대기'));
    }
    await admin.reload();
    for (const name of ['지우', '김서윤']) {
      await field(admin, name + ' 실제 입금 확인 금액').fill('15000');
      await button(admin, name + ' 모의 결제 확인').click();
      await button(admin, name + ' 모의 결제 확인').waitFor({ state: 'hidden' });
    }
    await open(visitor, seasonRoute, heading(visitor, '참가 확정'));
    await open(peer, seasonRoute, heading(peer, '참가 확정'));
    await button(peer, '참가 취소').click();
    await button(peer, '참가 취소 확정').click();
    await visible(text(peer, '모의 환불 확인 대기'));
    await open(visitor, seasonRoute, heading(visitor, '참가 취소'));
    await visible(text(visitor, '모의 환불 확인 대기'));
    await admin.reload();
    await button(admin, '지우 모의 환불 완료').click();
    await button(admin, '지우 모의 환불 완료').waitFor({ state: 'hidden' });
    await open(visitor, seasonRoute, button(visitor, '상대와 별개로 이 반에 신청'));
    await button(visitor, '상대와 별개로 이 반에 신청').click();
    await visible(heading(visitor, '결제 확인 대기'));
    assert.deepEqual(errors, []);
    console.log('Browser passed · 공개 상세, 로그인 복귀, 두 그룹의 공유, 개별 신청, 사전·사후 상호 선택, 운영자 참석, 후속 반 수납·철회·환불·독립 재신청');
  } finally {
    db('browser-clock', 'reset');
  }
}

module.exports = { runProgramEnrollment };
