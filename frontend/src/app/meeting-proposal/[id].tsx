import { ActivityCommitment } from '@/features/friend-groups/ActivityCommitment';
import ProposalDetail from '@/features/meeting-proposals/ProposalDetail';

export default function MeetingProposalRoute() {
  return <ProposalDetail Deposit={ActivityCommitment} />;
}
