const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const fixture = (name, mode) => execFileSync(process.execPath,
  [require.resolve('../integration/' + name + '.mjs'), mode], { encoding: 'utf8' }).trim();

async function runFriendGroupEngagement({ browser, button, heading, visible, open, login, shot }) {
  const room = fixture('friend-groups', 'browser-engagement');
  const { id, title } = JSON.parse(fixture('supplier-programs', 'browser-setup'));
  const first = await browser.newPage({ viewport: { width: 360, height: 844 }, isMobile: true, hasTouch: true });
  const second = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const third = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await login(first, '지우로 시작하기');
    await login(second, '김서윤');
    await login(third, '이준호');
    await shot(first, '360-active-home');
    await shot(second, '390-active-home');
    const joint = first.getByRole('link', { name: '공동 참여 요청', exact: true });
    await joint.click();
    await visible(heading(first, '함께할 사람 고르기'));
    await button(first, '김서윤').click();
    await visible(heading(first, '함께할 활동 고르기'));
    await visible(first.getByText('김서윤님과 함께할 활동을 골라요.', { exact: true }));
    await shot(first, '360-person-first');

    const together = second.getByRole('link', { name: '함께 신청하기', exact: true });
    await open(second, '/experiences/' + id, together);
    await together.click();
    await visible(heading(second, '함께할 사람 고르기'));
    await shot(second, '390-activity-first-people');
    await button(second, '지우').click();
    await visible(heading(second, '함께 신청하기'));
    await visible(second.getByRole('link', { name: new RegExp(title) }));
    assert.equal(new URL(second.url()).searchParams.get('cohort'), id);
    assert.equal(await second.getByText(/검색 결과 \d+개/).count(), 0);
    await shot(second, '390-activity-first-confirm');
    await button(second, /같이하자고 제안 보내기/).click();
    await visible(second.getByText('공동 참여 제안을 보냈어요.', { exact: true }));
    await open(first, '/social?section=requests&request=joint', button(first, '조건을 확인하고 같이 참여하기'));
    await shot(first, '360-social-requests');

    fixture('friend-groups', 'browser-engagement-36');
    for (const [page, width] of [[first, 360], [second, 390], [third, 390]]) {
      const manage = button(page, '그룹 지속 여부 확인');
      await open(page, '/', manage);
      await shot(page, width + '-deadline');
      await manage.click();
      const vote = button(page, '24시간 더 이야기하기');
      await visible(vote);
      await shot(page, width + '-extension');
      await vote.click();
      if (page !== third) await visible(button(page, '연장 동의 철회'));
    }
    await visible(third.getByText(/연장된 소셜링/).first());

    fixture('friend-groups', 'browser-engagement-72');
    for (const [page, width] of [[first, 360], [second, 390]]) {
      await open(page, '/', heading(page, '다음 친구 그룹을 찾아보세요'));
      await visible(button(page, '다시 매칭받기'));
      await shot(page, width + '-expired');
    }
    await open(first, '/friends', heading(first, '이준호'));
    await visible(first.getByRole('link', { name: '대화하기', exact: true }));
    await open(second, '/group/' + room, second.getByText(/열 수 없는 그룹|그룹 정보를 확인/).first());
    assert.equal(await second.getByLabel('그룹 메시지').count(), 0);
  } finally {
    await Promise.all([first.close(), second.close(), third.close()]);
  }
}

module.exports = { runFriendGroupEngagement };
