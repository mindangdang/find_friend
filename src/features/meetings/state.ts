import type { Meeting } from '@/lib/types';

export function meetingActions(meeting: Meeting, viewer: string | null) {
  const me = meeting.participants.find((person) => person.id === viewer);
  const candidates = meeting.candidates.filter((candidate) => candidate.eligible);
  const autoSelect = meeting.activeMembers === 3 && candidates.length === 1;
  const canDeposit = meeting.fundingOpen && (meeting.myDeposit === null ||
    meeting.myDeposit === 'UNPAID' || meeting.myDeposit === 'FAILED') && me?.state !== 'CANCELLED';
  const checkin = ['CONFIRMED', 'VERIFIED'].includes(meeting.status) && meeting.myDeposit === 'HELD' && meeting.closedAt === null;
  const canEdit = ['VOTING', 'FUNDING', 'CONFIRMED'].includes(meeting.status) &&
    (meeting.startsAt === null || Date.parse(meeting.now) < Date.parse(meeting.startsAt));
  return { me, candidates, autoSelect, canDeposit, checkin, canEdit };
}
