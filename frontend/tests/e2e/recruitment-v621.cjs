const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const successId = '20000000-0000-4000-8000-000000000621';
const blockedId = '20000000-0000-4000-8000-000000000622';
const junhoId = '10000000-0000-4000-8000-000000000003';
const successful = '퇴근 후 동네 식사 모임';
const blocked = '주말 동네 식사 모임';
const dinner = '오늘 저녁 같이 밥 먹을 사람';
const rpc = (name) => '**/rest/v1/rpc/' + name;

async function prepare(apiPort) {
  const { stackEnvironment } = await import('../../../scripts/local-env.mjs');
  const workdir = process.env.DONGNE_E2E_STACK_DIR ?? process.env.DONGNE_TEST_STACK_DIR;
  const dbPort = process.env.DONGNE_E2E_DB_PORT ?? process.env.DONGNE_TEST_DB_PORT;
  assert.ok(workdir, 'Set DONGNE_E2E_STACK_DIR to a disposable seeded Supabase.');
  const { DB_URL } = stackEnvironment({ workdir, apiPort, dbPort });
  const database = new URL(DB_URL);
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
    input: readFileSync(resolve('frontend/tests/e2e/recruitment-fixtures.sql')),
    stdio: ['pipe', 'ignore', 'inherit'],
    env: { ...process.env, PGHOST: database.hostname, PGPORT: database.port,
      PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password), PGDATABASE: database.pathname.slice(1) },
  });
}

async function runRecruitmentScenarios({ browser, apiPort, screenshots, button, heading, text, visible, open, login, shot }) {
  await prepare(apiPort);
  const applicant = await browser.newPage({
    viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'light',
  });
  const second = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark',
  });
  const manager = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const blocker = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const pages = [applicant, second, manager, blocker];
  const errors = [];
  const link = (page, name) => page.getByRole('link', { name, exact: true }).first();
  try {
    for (const page of pages) {
      await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
        const url = new URL(route.request().url());
        if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== apiPort) {
          errors.push('Browser was not using the selected local Supabase.');
          return route.abort();
        }
        return route.continue();
      });
      page.on('pageerror', (error) => errors.push(error.message));
    }
    await Promise.all([
      login(applicant, '김서윤', '받은 그룹 초대'),
      login(second, '이준호', '받은 그룹 초대'),
      login(manager, '지우로 시작하기', '가까운 동네 친구'),
    ]);
    await login(blocker, '지우로 시작하기', '가까운 동네 친구');
    await visible(button(applicant, dinner));
    assert.equal(await button(applicant, '초대 수락').count(), 0);
    await shot(applicant, '01-상황별-친구-탐색');
    await button(applicant, dinner).focus();
    await applicant.keyboard.press('Enter');
    await button(applicant, '즐겨찾기 추가').click();
    await visible(button(applicant, '즐겨찾기 해제'));
    await button(applicant, '검색 조건으로 그룹 보기').click();
    await visible(heading(applicant, '모집 중인 그룹'));
    await visible(link(applicant, successful + ' 살펴보기'));
    assert.equal(await link(applicant, blocked + ' 살펴보기').count(), 0);
    await shot(applicant, '02-활동별-모집-목록');
    await link(applicant, successful + ' 살펴보기').click();
    await visible(heading(applicant, successful));
    await visible(text(applicant, '공개 활동 기록'));
    await visible(applicant.getByText('확인된 그룹 만남 1회', { exact: true }).filter({ visible: true }).first());
    assert.equal(await text(applicant, '기존 그룹 대화 확인용 기록').count(), 0);
    await open(applicant, '/group/' + successId, text(applicant, '열 수 없는 그룹이에요'));
    await applicant.goBack();
    await button(applicant, '그룹 참여 신청').click();
    await applicant.getByLabel('함께하고 싶은 활동 (선택 사항)').fill('퇴근 후 함께 저녁을 먹고 싶어요.');
    await button(applicant, '가입 신청 보내기').click();
    await visible(text(applicant, '검토 대기'));
    await shot(applicant, '03-가입-신청-대기');

    await open(manager, '/notifications', text(manager, '새 모임 참여 신청'));
    await button(manager, '내용 보기').click();
    await visible(heading(manager, '그룹 모집 설정'));
    await visible(heading(manager, '김서윤'));
    await visible(text(manager, '퇴근 후 함께 저녁을 먹고 싶어요.'));
    await shot(manager, '04-가입-신청-검토');
    await button(manager, '신청 승인').click();
    await visible(text(manager, '초대 수락 대기'));
    await open(applicant, '/group-applications', text(applicant, '초대 수락 대기'));
    await link(applicant, '받은 초대 확인').click();
    await visible(heading(applicant, successful));
    await button(applicant, '초대 수락').click();
    await visible(heading(applicant, successful));
    await button(applicant, '그룹 소개와 기록').click();
    await visible(heading(applicant, '우리 그룹의 만남'));
    await visible(text(applicant, '새로 합류하셨군요!'));
    await visible(applicant.getByText(/^검증된 만남 1회/));
    await shot(applicant, '05-가입-후-그룹-기록');
    await open(applicant, '/group-applications', text(applicant, '가입 완료'));

    await open(second, '/group-discovery', link(second, blocked + ' 살펴보기'));
    await link(second, blocked + ' 살펴보기').click();
    await button(second, '그룹 참여 신청').click();
    await button(second, '가입 신청 보내기').click();
    await visible(text(second, '검토 대기'));
    await open(manager, '/group-recruitment-settings/' + blockedId, heading(manager, '이준호'));
    await open(blocker, '/profile/' + junhoId, button(blocker, '차단'));
    // Change permission while the actual approval request is in flight.
    await manager.route(rpc('group_recruitment'), async (route) => {
      if (route.request().postDataJSON()?.action !== 'review') return route.continue();
      const changed = blocker.waitForResponse((response) => response.url().endsWith('/rpc/app_command') &&
        response.request().postDataJSON()?.action === 'block' && response.ok());
      await button(blocker, '차단').click();
      await changed;
      await route.continue();
    });
    await button(manager, '신청 승인').click();
    await visible(text(manager, '신청 종료'));
    await open(second, '/group-applications', text(second, '신청 종료'));
    assert.equal(await link(second, '받은 초대 확인').count(), 0);
    await shot(second, '06-자격-변경-후-신청-종료');
    await open(blocker, '/settings?section=blocks', button(blocker, '차단 해제'));
    await button(blocker, '차단 해제').click();
    await visible(text(blocker, '차단한 사용자가 없어요'));

    const elapsed = [];
    for (const page of [applicant, second]) {
      const start = performance.now();
      await open(page, '/', button(page, dinner));
      elapsed.push(Math.round(performance.now() - start));
      const browse = link(page, '모집 중인 그룹 보기');
      await browse.scrollIntoViewIfNeeded();
      await visible(browse);
      assert.ok(await browse.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight + 1;
      }));
    }
    assert.deepEqual(errors, []);
    console.log('Mobile web signed-in home to first situation card (360px light / 390px dark): %s ms / %s ms',
      ...elapsed);
    console.log('V6.2.1 browser passed situation discovery, recruitment, final accept, Journey and blocked approval.');
  } catch (error) {
    if (process.env.DONGNE_E2E_SCREENSHOTS === '1') await Promise.all(pages.map((page, index) =>
      page.screenshot({ path: resolve(screenshots, 'failure-session-' + (index + 1) + '.png') }).catch(() => undefined)));
    throw error;
  }
}

module.exports = { prepare, runRecruitmentScenarios };
