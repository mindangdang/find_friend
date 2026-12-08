const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

async function runV82Scenarios({ browser, apiPort, button, heading, text, visible, open, shot }) {
  const { id, title } = JSON.parse(execFileSync(process.execPath,
    [require.resolve('../integration/hybrid-v82.mjs'), 'browser-setup'], { encoding: 'utf8' }));
  const program = '/experiences/' + id;
  const errors = [];
  const pageFor = async (width, colorScheme) => {
    const page = await browser.newPage({ viewport: { width, height: 880 }, isMobile: width < 450, hasTouch: width < 450, colorScheme });
    page.on('pageerror', (failure) => errors.push(failure.name));
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const { hostname, port } = new URL(route.request().url());
      return ['localhost', '127.0.0.1'].includes(hostname) && port === apiPort ? route.continue() : route.abort();
    });
    return page;
  };
  const [visitor, provider, outsider] = await Promise.all([pageFor(360, 'light'), pageFor(1440, 'light'), pageFor(390, 'dark')]);
  const welcome = '오늘 누구와 무엇을 할까요?';
  const login = async (page, name) => {
    await open(page, '/onboarding?accounts=1', button(page, name));
    await button(page, name).click();
    await visible(heading(page, welcome));
  };
  await open(visitor, program, heading(visitor, title));
  await visible(heading(visitor, '참가 현황'));
  assert.equal(await text(visitor, '김서윤').count(), 0);
  await shot(visitor, 'public-program-mobile');
  await button(visitor, '로그인하고 신청하기').click();
  await button(visitor, '지우로 시작하기').click();
  await visitor.waitForURL('**' + program);
  await button(visitor, '프로그램 신청하기').click();
  await visible(heading(visitor, '운영자 승인 대기'));

  await Promise.all([login(provider, '김서윤'), login(outsider, '이준호')]);
  await open(provider, '/experience-operations/' + id, heading(provider, title));
  await button(provider, '지우 신청 승인').click();
  await provider.getByLabel('지우 실제 입금 확인 금액').fill('12000');
  await button(provider, '지우 모의 결제 확인').click();
  await visible(text(provider, '참가 확정 · 결제 확인'));
  await shot(provider, 'provider-desktop');
  await open(visitor, program, heading(visitor, '참가 확정'));

  await open(visitor, '/', heading(visitor, welcome));
  await shot(visitor, 'discovery-mobile');
  await visitor.getByRole('link', { name: /사람 찾기/ }).first().click();
  await visible(heading(visitor, '사람 찾기'));
  await visitor.getByLabel('이름, 관심사 또는 소개').fill('김서윤');
  await Promise.all([
    visitor.waitForResponse((response) => new URL(response.url()).pathname === '/rest/v1/rpc/v82_people' && response.ok()),
    button(visitor, '사람 검색').click(),
  ]);
  await button(visitor, '김서윤님과 알아가기').click();
  await shot(visitor, 'person-mobile');
  await visitor.getByRole('link', { name: /둘이서 활동 제안/ }).click();
  await visible(heading(visitor, '김서윤님께 1:1 활동 제안'));
  await visitor.getByLabel('활동 검색').fill('커피');
  await button(visitor, '커피 한잔').click();
  const day = new Date(Date.now() + 48 * 3_600_000).toISOString().slice(0, 10);
  await visitor.getByLabel('약속 날짜 (YYYY-MM-DD)').fill(day);
  await visitor.getByLabel('시작 시각 (서울, HH:MM)').fill('13:00');
  await button(visitor, '망원한강공원').click();
  assert.equal(await button(visitor, '1:1 제안 보내기').isEnabled(), false);
  await button(visitor, '내가 입력한 조건으로 함께할게요').click();
  await button(visitor, '1:1 제안 보내기').click();
  await visitor.waitForURL(/\/meeting-proposal\/[\da-f-]+$/u);
  const direct = new URL(visitor.url()).pathname;
  await open(outsider, direct, text(outsider, '열 수 없는 약속이에요'));
  await open(provider, direct, button(provider, '조건에 동의하고 약속 확정'));
  await button(provider, '조건에 동의하고 약속 확정').click();
  await visible(text(provider, '확정'));
  await open(visitor, direct, text(visitor, '확정'));
  await shot(visitor, 'direct-confirmed-mobile');
  if (process.env.DONGNE_E2E_MEASURE === '1') {
    const readings = { home: [], detail: [] };
    for (let sample = 0; sample < 10; sample++) {
      const home = performance.now();
      await open(visitor, '/', heading(visitor, welcome));
      readings.home.push(performance.now() - home);
      const detail = performance.now();
      await open(visitor, program, heading(visitor, title));
      readings.detail.push(performance.now() - detail);
    }
    console.log(JSON.stringify({ browserMilliseconds: Object.entries(readings).map(([label, samples]) => {
      const ordered = samples.toSorted((a, b) => a - b);
      const percentile = (p) => Math.round(ordered[Math.ceil(ordered.length * p) - 1]);
      return { label, n: samples.length, p50: percentile(0.5), p95: percentile(0.95) };
    }) }));
  }
  assert.deepEqual(errors, []);
  console.log('V8.2 browser passed · public link, login return, scoped operations, settlement, people search and bilateral consent.');
}

module.exports = { runV82Scenarios };
