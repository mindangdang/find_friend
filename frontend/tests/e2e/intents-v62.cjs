const assert = require('node:assert/strict');
const { resolve } = require('node:path');

const authorName = '김서윤';
const initialTitle = '함께 집중하는 카공';
const revisedTitle = '토요일 카공 모임';
const secondTitle = '저녁 식사 친구';
const storyTitle = '스토리에서 이어가는 산책';
const activityName = '동네 겨울 사진 모임 (가상)';
const wishlistTitle = '저장한 놀거리에서 함께하는 사진 촬영';
const requestText = '저녁 먹거나 종이 공학 조립을 할 친구를 찾고 있어요.';
const fallbackNote = '문장을 해석하지 못했습니다. 활동과 조건을 직접 입력해 주세요.';
const reviewNote = '추천 초안에서 활동과 조건을 확인해 주세요.';

async function runIntentScenarios({ browser, apiPort, screenshots, button, heading, text, visible, open, login, shot }) {
  const viewer = await browser.newPage({
    viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'light',
  });
  const author = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark',
  });
  const desktop = await browser.newPage({
    viewport: { width: 1440, height: 900 }, colorScheme: 'dark',
  });
  const pages = [viewer, author, desktop];
  const errors = [];
  const intentWrites = [];
  let interpretations = 0;
  let createdStory = false;
  let savedActivityPath;
  const intentCard = (title) => text(author, title)
    .locator('xpath=ancestor::div[.//*[@role="button" and @aria-label="수정"]][1]');
  async function removeIntent(title) {
    const card = intentCard(title);
    await button(card, '삭제').click();
    await button(card, '만남 의사 삭제').click();
    await text(author, title).waitFor({ state: 'hidden' });
  }
  async function clearStory() {
    await open(author, '/story', heading(author, '내 스토리'));
    await button(author, '스토리 삭제').click();
    await button(author, '이 스토리 삭제 확인').click();
    await visible(text(author, '스토리를 삭제했어요.'));
    createdStory = false;
  }
  async function clearWishlist() {
    await open(author, savedActivityPath, heading(author, activityName));
    await button(author, '저장 해제').click();
    await visible(button(author, '위시리스트에 저장'));
    savedActivityPath = undefined;
  }
  try {
    for (const page of pages) {
      await page.route(/\/(?:functions|rest|auth)\/v1\//, (route) => {
        const url = new URL(route.request().url());
        if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== apiPort) {
          errors.push('The Expo app is not using the selected disposable Supabase.');
          return route.abort();
        }
        return route.continue();
      });
      page.on('pageerror', (error) => errors.push(error.message));
    }
    author.on('request', (request) => {
      if (!new URL(request.url()).pathname.endsWith('/rpc/universal_intent')) return;
      const data = request.postDataJSON();
      if (data?.action && data.action !== 'list') intentWrites.push(data);
    });

    await author.route('**/api/v1/ai/intents/interpret', async (route) => {
      const request = route.request();
      const cors = {
        'access-control-allow-origin': new URL(author.url()).origin,
        'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'authorization,content-type',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      assert.equal(request.method(), 'POST');
      assert.equal(request.postDataJSON()?.text, requestText);
      assert.ok((await request.headerValue('authorization'))?.startsWith('Bearer '));
      const draft = {
        activities: [], combination: 'all', purpose: null, method: null, timezone: 'Asia/Seoul',
        availability: [], frequency: null, region: null, durationMinutes: null, clarification: fallbackNote,
      };
      interpretations++;
      if (interpretations > 1) {
        Object.assign(draft, {
          activities: [{ id: 'meal' }, { label: '종이 공학 조립' }], combination: 'any',
          purpose: 'friend', method: 'offline', clarification: reviewNote,
        });
      }
      return route.fulfill({
        status: 200, headers: cors,
        json: { source: interpretations === 1 ? 'manual' : 'model', draft },
      });
    });

    await Promise.all([
      login(viewer, '지우로 시작하기', '가까운 동네 친구'),
      login(author, authorName, '받은 그룹 초대'),
    ]);
    await login(desktop, '지우로 시작하기', '가까운 동네 친구');
    await author.getByRole('link', { name: '스토리 올리기' }).click();
    await author.getByRole('link', { name: '상세 활동 의도 관리' }).click();
    await button(author, '만남 의사 추가').click();
    await button(author, '활동 분류 둘러보기').click();
    await button(author, '카공친구').click();
    await author.getByLabel('만남 제목', { exact: true }).fill(initialTitle);
    await button(author, '새로운 친구').click();
    assert.deepEqual(intentWrites, []);
    await shot(author, '01-preset-editor-mobile-dark');
    await button(author, '만남 의사 공개').click();
    await visible(text(author, initialTitle));
    assert.deepEqual(intentWrites.map(({ action }) => action), ['save']);

    await button(intentCard(initialTitle), '수정').click();
    await author.getByLabel('만남 제목', { exact: true }).fill(revisedTitle);
    await button(author, '만남 의사 공개').click();
    await visible(text(author, revisedTitle));
    const revised = intentCard(revisedTitle);
    await button(revised, '일시 중지').click();
    await button(revised, '다시 공개').click();
    await visible(button(revised, '일시 중지'));
    assert.deepEqual(intentWrites.map(({ action }) => action), ['save', 'save', 'pause', 'reactivate']);

    await button(author, '만남 의사 추가').click();
    await button(author, '문장으로 입력하기').click();
    await author.getByLabel('언제 무엇을 하고 싶어요?', { exact: true }).fill(requestText);
    await button(author, '조건 미리 채우기').click();
    await visible(text(author, fallbackNote));
    await author.getByRole('textbox', { name: '함께할 활동 검색', exact: true }).fill('저녁 식사');
    await button(author, '식사').click();
    await button(author, '조건 미리 채우기').click();
    await visible(text(author, reviewNote));
    await visible(button(author, '종이 공학 조립 빼기'));
    await button(author, '모든 활동 함께').click();
    await button(author, '하나라도 가능').click();
    assert.equal(interpretations, 2);
    assert.equal(intentWrites.length, 4);
    await author.getByLabel('만남 제목', { exact: true }).fill(secondTitle);
    await button(author, '새로운 친구').click();
    await button(author, '만남 의사 공개').click();
    await visible(text(author, secondTitle));
    assert.equal(intentWrites.length, 5);
    assert.deepEqual(intentWrites[4].body.input.activities, [{ id: 'meal' }, { label: '종이 공학 조립' }]);
    assert.equal(intentWrites[4].body.input.combination, 'any');
    await visible(text(author, revisedTitle));
    await shot(author, '02-multiple-intents-mobile-dark');

    async function findPublished(page) {
      await open(page, '/', heading(page, '오늘 누구와 무엇을 할까요?'));
      await button(page, '함께할 활동 검색').focus();
      await page.keyboard.press('Enter');
      const search = page.getByRole('textbox', { name: '함께할 활동 검색', exact: true });
      await search.fill('오르골 엽서 조립');
      await visible(text(page, '검색과 일치하는 활동이 없어요.'));
      await visible(button(page, '“오르골 엽서 조립” 직접 추가'));
      await search.fill('카페 공부');
      await button(page, '카공').click();
      await button(page, '이 활동으로 친구 찾기').click();
      await button(page, '목록 보기').click();
      const candidate = button(page, `${authorName} 프로필 보기`);
      const title = text(candidate, revisedTitle);
      await visible(title);
      await visible(text(candidate, '같은 활동을 찾고 있어요.'));
      await title.scrollIntoViewIfNeeded();
      assert.equal(await text(page, secondTitle).isVisible(), false);
    }
    await findPublished(viewer);
    await shot(viewer, '03-activity-discovery-mobile-light');
    await findPublished(desktop);
    await shot(desktop, '04-activity-discovery-desktop-dark');
    await desktop.emulateMedia({ colorScheme: 'light' });
    await shot(desktop, '05-activity-discovery-desktop-light');
    await open(desktop, '/friends', heading(desktop, '가까운 동네 친구'));
    await visible(button(desktop, '함께할 활동 고르기'));

    await button(desktop, '함께할 활동 고르기').click();
    await desktop.getByRole('textbox', { name: '함께할 활동 검색', exact: true }).fill('오르골 엽서 조립');
    await button(desktop, '“오르골 엽서 조립” 직접 추가').click();
    await button(desktop, '이 활동으로 친구 찾기').click();
    await visible(text(desktop, '이 조건에 맞는 친구가 없어요'));
    await button(desktop, '만남 의사 초안에 담기').click();
    await visible(button(desktop, '오르골 엽서 조립 빼기'));
    await visible(button(desktop, '나만 보이게 저장'));

    for (const title of [secondTitle, revisedTitle]) {
      await removeIntent(title);
    }
    assert.deepEqual(intentWrites.slice(5).map(({ action }) => action), ['delete', 'delete']);

    const storyOpen = button(author, '스토리로 만남 의사 초안 만들기');
    await open(author, '/story', heading(author, '내 스토리'));
    if (!await button(author, '스토리 편집').count()) await button(author, '직접 작성하기').click();
    else await button(author, '스토리 편집').click();
    const storyField = author.getByLabel('지금 하고 싶은 말', { exact: true });
    await visible(storyField);
    const beforeStory = intentWrites.length;
    if (!await storyField.inputValue()) {
      await storyField.fill('주말에 동네 산책을 함께하고 싶어요.');
      await button(author, '새로운 친구').click();
      await button(author, '말풍선 미리보기').click();
      await button(author, '스토리 게시').click();
      await visible(text(author, '스토리를 공개했어요.'));
      createdStory = true;
    }
    assert.equal(intentWrites.length, beforeStory);
    await storyOpen.click();
    const titleField = author.getByLabel('만남 제목', { exact: true });
    await titleField.fill(storyTitle);
    const search = author.getByRole('textbox', { name: '함께할 활동 검색', exact: true });
    await search.fill('산책');
    await button(author, '산책').click();
    await button(author, '새로운 친구').click();
    assert.equal(intentWrites.length, beforeStory);
    await titleField.scrollIntoViewIfNeeded();
    await shot(author, '06-story-draft-before-publish');
    await button(author, '만남 의사 공개').click();
    await visible(text(author, storyTitle));
    assert.equal(intentWrites[beforeStory].body.input.status, 'active');
    assert.equal(intentWrites[beforeStory].body.input.eventId, null);
    await removeIntent(storyTitle);
    if (createdStory) await clearStory();

    await open(author, '/activity-library', heading(author, '같이 가볼까요?'));
    await author.getByRole('link', { name: activityName }).click();
    await visible(heading(author, activityName));
    const activityPath = new URL(author.url()).pathname;
    const activityId = activityPath.split('/').at(-1);
    const beforeWishlist = intentWrites.length;
    const wishlistSave = button(author, '위시리스트에 저장');
    if (await wishlistSave.isVisible()) {
      await wishlistSave.click();
      await visible(button(author, '저장 해제'));
      savedActivityPath = activityPath;
    }
    assert.equal(intentWrites.length, beforeWishlist);
    await button(author, '저장한 놀거리로 만남 의사 초안 만들기').click();
    await visible(text(author, '놀거리 연결됨'));
    assert.equal(await titleField.inputValue(), activityName);
    await titleField.fill(wishlistTitle);
    await search.fill('사진');
    await button(author, '사진 촬영').click();
    await button(author, '새로운 친구').click();
    assert.equal(intentWrites.length, beforeWishlist);
    await titleField.scrollIntoViewIfNeeded();
    await shot(author, '07-wishlist-draft-before-publish');
    await button(author, '만남 의사 공개').click();
    await visible(text(author, wishlistTitle));
    assert.equal(intentWrites[beforeWishlist].body.input.status, 'active');
    assert.equal(intentWrites[beforeWishlist].body.input.eventId, activityId);
    await removeIntent(wishlistTitle);
    if (savedActivityPath) await clearWishlist();

    assert.deepEqual(errors, []);
    console.log('V6.2 browser passed intent management, AI review, discovery, story and wishlist conversion.');
  } catch (error) {
    await Promise.all(pages.map((page, index) =>
      page.screenshot({ path: resolve(screenshots, `failure-session-${index + 1}.png`) }).catch(() => undefined)));
    for (const title of [wishlistTitle, storyTitle, secondTitle, revisedTitle, initialTitle]) {
      if (intentWrites.some(({ action, body }) => action === 'save' && body?.input?.title === title)
        && await text(author, title).isVisible()) {
        await removeIntent(title).catch(() => undefined);
      }
    }
    if (createdStory) await clearStory().catch(() => undefined);
    if (savedActivityPath) await clearWishlist().catch(() => undefined);
    throw error;
  }
}

module.exports = { runIntentScenarios };
