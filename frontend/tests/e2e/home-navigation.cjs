const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const tabLabels = ['홈', '활동', '소셜링', '내 정보'];
const retiredLabels = ['친구 모드', '친구 추천 조건', '발견과 약속 공개', '동네 소식과 지도', '스토리 올리기', '가까운 친구 지도 열기'];
const link = (page, name) => page.getByRole('link', { name, exact: true }).first();

async function runHomeNavigation({ browser, apiPort, button, heading, text, visible, open, login, shot }) {
  const program = JSON.parse(execFileSync(process.execPath, [
    require.resolve('../integration/program-enrollment.mjs'), 'browser-setup',
  ], { encoding: 'utf8' }));
  const errors = [];
  for (const [width, colorScheme, name] of [[360, 'light', '김서윤'], [390, 'dark', '지우로 시작하기']]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, colorScheme });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
      const url = new URL(route.request().url());
      if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== apiPort) {
        errors.push('Expected the selected disposable Supabase.');
        return route.abort();
      }
      return route.fallback();
    });
    await login(page, name);
    const tabs = page.getByRole('tab');
    await tabs.first().waitFor();
    assert.deepEqual(await tabs.evaluateAll((elements) => elements.map((item) => item.getAttribute('aria-label'))), tabLabels);
    const tab = (label) => page.getByRole('tab', { name: label, exact: true });
    const assertNoLegacy = async () => {
      for (const label of retiredLabels) {
        assert.equal(await button(page, label).count(), 0, label);
        assert.equal(await link(page, label).count(), 0, label);
      }
    };
    await assertNoLegacy();
    await shot(page, width + '-home');
    await tab('활동').click();
    await visible(heading(page, '활동'));
    const search = page.getByRole('textbox', { name: '어떤 활동을 찾고 있나요?' });
    await visible(search);
    await visible(page.getByText(/^검색 결과 \d+개$/).first());
    const title = program.title;
    await visible(link(page, title + ' 자세히 보기'));
    await search.fill(title);
    await button(page, '소규모').click();
    await button(page, '대규모').click();
    await button(page, '전체').click();
    await link(page, title + ' 자세히 보기').click();
    await visible(heading(page, title));
    await page.goBack();
    await visible(search);
    assert.equal(await search.inputValue(), title);
    await shot(page, width + '-activity-search');
    await button(page, '날짜').click();
    await page.getByRole('textbox', { name: '시작 날짜 (YYYY-MM-DD)' }).fill('2099-01-01');
    await button(page, '필터 닫기').click();
    await button(page, '활동지역').click();
    await page.getByRole('textbox', { name: '활동지역 이름' }).fill('마포');
    await button(page, '필터 닫기').click();
    await button(page, '가격').click();
    await button(page, '무료').click();
    await visible(text(page, '이 조건에 맞는 활동이 없어요'));
    assert.equal(new URL(page.url()).pathname, '/activities');
    assert.equal(await search.inputValue(), title);
    await shot(page, width + '-activity-filters');
    await button(page, '검색 조건 초기화').click();
    assert.equal(await search.inputValue(), '');
    await assertNoLegacy();

    await tab('소셜링').click();
    await visible(heading(page, '소셜링'));
    await visible(button(page, '호감 메시지'));
    await assertNoLegacy();
    await shot(page, width + '-social-requests');
    await button(page, '공동 참여 요청').click();
    assert.equal(new URL(page.url()).pathname, '/social');
    await button(page, '채팅').click();
    await shot(page, width + '-social-chats');
    await button(page, '공지').click();
    await shot(page, width + '-social-notices');
    await open(page, '/joint-requests', button(page, '공동 참여 요청'));
    assert.equal(new URL(page.url()).pathname, '/social');
    assert.equal(new URL(page.url()).searchParams.get('request'), 'joint');
    await tab('내 정보').click();
    await visible(heading(page, '내 정보'));
    await assertNoLegacy();
    await shot(page, width + '-me');
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Browser passed four tabs, shared search and filter state, unified social sections and legacy redirects at 360px and 390px.');
}

module.exports = { runHomeNavigation };
