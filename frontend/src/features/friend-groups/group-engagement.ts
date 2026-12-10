import type { FriendActivity } from './api';

const HOUR = 3_600_000;

export function firstActivityPoll(items: FriendActivity[] | undefined, now: number) {
  if (!items || items.some((item) => item.system && item.commitmentStarted && item.state !== 'CANCELLED')) return [];
  return items.filter((item) => item.system && item.state === 'VOTING' && item.options.some((slot) => Date.parse(slot) > now));
}

export function openGroupPoll(items: FriendActivity[] | undefined, now: number) {
  const systemCandidate = firstActivityPoll(items, now).find((item) => !item.choices.length
    || item.choices.some((option) => item.votes[option - 1] >= 2));
  return systemCandidate ?? items?.find((item) => !item.system && !item.commitmentStarted && item.state === 'VOTING'
    && item.options.some((slot, index) => Date.parse(slot) > now
      && (item.choices.length === 0 || item.mine && item.choices.includes(index + 1) && item.votes[index] >= item.minimum)));
}

export function conversationStage(lastMessageAt: string | null, inactive: boolean, now: number) {
  if (inactive) return 'inactive';
  if (!lastMessageAt) return 'first';
  return Date.parse(lastMessageAt) <= now - 24 * HOUR ? 'quiet' : 'recent';
}
