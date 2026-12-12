const assert = require('node:assert/strict');
const { mkdirSync, realpathSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { runGroupJourney } = require('./group-journey.cjs');
const { runContactPrivacy } = require('./contact-privacy.cjs');
const { runHomeNavigation } = require('./home-navigation.cjs');
const { runGroupRecruitment } = require('./group-recruitment.cjs');
const { runJointEnrollment } = require('./joint-enrollment.cjs');
const { runSupplierDirectMeetings } = require('./supplier-direct-meetings.cjs');
const { runProgramEnrollment } = require('./program-enrollment.cjs');
const { runMeetingProposals } = require('./meeting-proposals.cjs');
const { runMeetingIntents } = require('./meeting-intents.cjs');

const { runFriendGroups } = require('./friend-groups.cjs');
const { runFriendGroupActivation } = require('./friend-group-activation.cjs');
const { runFriendGroupEngagement } = require('./friend-group-engagement.cjs');

const { runSocialing } = require('./socialing.cjs');

const scenarios = {
  socialing: runSocialing,
  'friend-groups': runFriendGroups,
  'friend-group-activation': runFriendGroupActivation,
  'friend-group-engagement': runFriendGroupEngagement,
  'group-meetings': (context) => runGroupJourney(context, false),
  'activity-lightning': (context) => runGroupJourney(context, true),
  'contact-privacy': runContactPrivacy,
  'meeting-intents': runMeetingIntents,
  'group-recruitment': runGroupRecruitment,
  'home-navigation': runHomeNavigation,
  'meeting-proposals': runMeetingProposals,
  'program-enrollment': runProgramEnrollment,
  'supplier-direct-meetings': runSupplierDirectMeetings,
  'joint-enrollment': runJointEnrollment,
};
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();
const text = (page, copy) => page.getByText(copy, { exact: true }).filter({ visible: true }).first();
const visible = (locator) => locator.waitFor({ timeout: 30000 });
async function main() {
  const playwright = process.env.PLAYWRIGHT_BIN;
  if (!playwright) throw new Error('Start Playwright with npm run test:e2e.');
  const { chromium } = require(dirname(realpathSync(playwright)));
  const base = new URL(process.env.DONGNE_E2E_URL || 'http://localhost:8081');
  assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Browser tests use a local Expo server.');
  const apiPort = process.env.DONGNE_E2E_API_PORT;
  assert.ok(apiPort, 'Set DONGNE_E2E_API_PORT to the disposable Supabase API port.');
  const name = process.argv[2];
  assert.ok(Object.hasOwn(scenarios, name), 'Choose a browser suite.');
  const captureScreenshots = process.env.DONGNE_E2E_SCREENSHOTS === '1';
  const screenshots = resolve(process.env.DONGNE_E2E_SCREENSHOT_DIR || 'screenshots/local', name);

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

  async function login(page, name) {
    await open(page, '/onboarding?accounts=1', button(page, name));
    await button(page, name).click();
    await visible(heading(page, '내 동네 친구 그룹')
      .or(heading(page, '그룹원 소개'))
      .or(button(page, '그룹 대화하기')).first());
  }

  mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    await scenarios[name]({ browser, apiPort, base, button, heading, text, visible, open, login, shot });
  } catch (error) {
    const pages = browser.contexts().flatMap((context) => context.pages());
    await Promise.allSettled(pages.map((page, index) => page.screenshot({
      path: resolve(screenshots, `failure-session-${index + 1}.png`),
    })));
    throw error;
  } finally {
    await browser.close();
  }
}

module.exports = Object.keys(scenarios);

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
