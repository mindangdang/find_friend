const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { dirname } = require('node:path');

const playwright = process.env.PLAYWRIGHT_BIN;
if (!playwright) throw new Error('Run npm run test:e2e:ai.');
const { chromium } = require(dirname(realpathSync(playwright)));
const web = new URL(process.env.DONGNE_E2E_URL ?? 'http://localhost:8081');
const gateway = new URL(process.env.DONGNE_E2E_AI_API_URL ?? 'http://127.0.0.1:8000');
for (const url of [web, gateway]) assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:');
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const heading = (page) => page.getByRole('heading', { name: 'Find Friend AI', exact: true });
const answer = (page) => page.getByTestId('ai-message-assistant').last();
const koreanText = (page) => answer(page).getByTestId('ai-answer-text').getByText(/[가-힣]{2}/).first();
const visible = (locator, timeout = 30000) => locator.waitFor({ timeout });
const complete = (page) => visible(answer(page).getByRole('button', { name: 'AI 답변 복사', exact: true }), 120000);
const restartModel = (action) => execFileSync('npm', ['run', `ai:${action}`], { stdio: 'inherit' });
const modelHealth = () => fetch(new URL('/health', gateway)).then((response) => response.json());
const question = (page) => page.getByRole('textbox', { name: '메시지 입력' });

async function logIn(page, fixture) {
  await page.goto(new URL('/onboarding?accounts=1', web).href);
  await button(page, fixture).click();
  await visible(page.getByRole('tab', { name: /^(활동|놀거리)$/ }));
}

async function enterChat(page) {
  assert.equal(await page.getByRole('tab').count(), 5);
  await page.getByRole('tab', { name: /^(활동|놀거리)$/ }).click();
  await page.getByRole('link', { name: /Find Friend AI/ }).click();
  await visible(heading(page));
  await visible(page.getByText('로컬 모델 연결됨', { exact: true }));
  await visible(page.getByText('무엇이든 물어보세요.', { exact: true }));
}

async function ask(page, text) {
  await question(page).fill(text);
  await button(page, '메시지 보내기').click();
}

async function layout(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No horizontal overflow');
  for (const locator of [question(page), button(page, '메시지 보내기')]) {
    const box = await locator.boundingBox();
    assert.ok(box && box.height >= 44 && box.y + box.height <= page.viewportSize().height + 1, 'Composer fits the viewport');
  }
}

async function main() {
  assert.equal((await modelHealth()).model, 'ready');
  const unauthenticated = await fetch(new URL('/api/v1/ai/status', gateway), { headers: { Origin: web.origin } });
  assert.equal(unauthenticated.status, 401);
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  let modelStopped = false;
  try {
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light',
      permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await desktop.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await logIn(page, '지우로 시작하기');
    await enterChat(page);
    await layout(page);
    await question(page).fill('내 모임 이름은 은하수예요. 산책 모임에 오신 분들을 환영하는 한국어 인사말을 다섯 문장 작성해 줘.');
    await question(page).press('Enter');
    await visible(button(page, '응답 중지'));
    await visible(koreanText(page));
    assert.ok(await button(page, '응답 중지').isVisible(), 'First Korean text appears while streaming');
    await complete(page);
    await answer(page).getByRole('button', { name: 'AI 답변 복사', exact: true }).click();
    await visible(answer(page).getByText('복사했어요', { exact: true }));
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /[가-힣]{2}/);
    console.log('Desktop: streaming Korean and clipboard verified.');

    await ask(page, '아까 내가 정한 모임 이름이 무엇인가요? 한 단어로 그대로 말해 주세요.');
    await complete(page);
    assert.match(await answer(page).innerText(), /은하수/);
    assert.equal(await page.getByTestId('ai-message-user').count(), 2);

    const nextRequest = page.waitForRequest((request) => request.url() === `${gateway.origin}/api/v1/ai/chat`);
    await ask(page, '산책길에 떠올릴 수 있는 한국어 명사를 천 가지 적어 줘.');
    const generating = await nextRequest;
    await visible(koreanText(page));
    const concurrent = await page.request.post(generating.url(), {
      headers: { Origin: web.origin, Authorization: await generating.headerValue('authorization') },
      data: { messages: [{ role: 'user', content: '안녕하세요.' }] },
    });
    assert.equal(concurrent.status(), 429, 'Actual FastAPI rejects a second concurrent generation');
    await button(page, '응답 중지').click();
    await visible(answer(page).getByText(/답변을 중지했어요/));
    await visible(button(page, '응답 다시 시도'));
    console.log('Desktop: retained context, concurrent limit and cancellation verified.');

    await button(page, '새 대화').click();
    await visible(page.getByText('무엇이든 물어보세요.', { exact: true }));
    assert.equal(await page.getByTestId('ai-message-user').count(), 0);
    // Make the model unavailable after the user submits, before the gateway starts generating.
    await page.route(`${gateway.origin}/api/v1/ai/chat`, async (route) => {
      modelStopped = true;
      restartModel('stop');
      await route.continue();
    }, { times: 1 });
    await ask(page, '산책 모임에서 만날 수 있는 풍경 세 가지를 한국어로 설명해 줘.');
    await visible(button(page, '응답 다시 시도'));
    assert.equal((await modelHealth()).model, 'unavailable');
    await visible(page.getByText('로컬 모델 연결 안 됨', { exact: true }));
    restartModel('start');
    modelStopped = false;
    const refresh = button(page, '연결 다시 확인');
    if (await refresh.isVisible()) await refresh.click();
    await visible(page.getByText('로컬 모델 연결됨', { exact: true }));
    await button(page, '응답 다시 시도').click();
    await complete(page);
    assert.equal(await page.getByTestId('ai-message-user').count(), 1);
    assert.match(await answer(page).innerText(), /[가-힣]{2}/);
    assert.deepEqual(errors, []);

    const mobile = await browser.newContext({ viewport: { width: 360, height: 780 },
      isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const phone = await mobile.newPage();
    await logIn(phone, '김서윤');
    await enterChat(phone);
    await layout(phone);
    assert.equal(await phone.getByTestId('ai-message-user').count(), 0);
    assert.equal(await phone.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), true);
    await ask(phone, '한국어로 짧게 인사해 줘.');
    await complete(phone);
    assert.match(await answer(phone).innerText(), /[가-힣]{2}/);
    console.log('Real Gemma browser passed: authenticated access, Korean SSE, context, cancel, 429, reset, copy, restart/retry, desktop and mobile account isolation.');
  } finally {
    await browser.close();
    if (modelStopped) restartModel('start');
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
