import type { FriendActivity } from './api';

const HOUR = 3_600_000;

export function openGroupPoll(items: FriendActivity[] | undefined, now: number) {
  return items?.find((item) => item.state === 'VOTING' && item.options.some((slot, index) =>
    Date.parse(slot) > now && (item.choices.length === 0 || item.mine && item.choices.includes(index + 1) && item.votes[index] >= item.minimum)));
}

export function conversationStage(lastMessageAt: string | null, inactive: boolean, now: number) {
  if (inactive) return 'inactive';
  if (!lastMessageAt) return 'first';
  return Date.parse(lastMessageAt) <= now - 24 * HOUR ? 'quiet' : 'recent';
}
