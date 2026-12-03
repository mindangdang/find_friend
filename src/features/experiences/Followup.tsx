import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Row, T, useColors } from '@/components/ui';
import { useExperienceFlags, useExperienceWrite } from '@/features/activities/api';
import { useGroupExperience } from './api';

const choices = [['again', '다시 만나고 싶어요'], ['later', '조금 더 생각할게요'], ['enough', '이번 만남으로 충분해요']] as const;

export function Followup({ meetingId }: { meetingId: string }) {
  const flags = useExperienceFlags();
  const result = useGroupExperience('followup', { meetingId }, Boolean(flags.data?.meeting_followups));
  const write = useExperienceWrite('group_experience_write');
  const [answer, setAnswer] = useState<typeof choices[number][0]>();
  const colors = useColors();
  if (!result.data?.eligible) return null;
  return <Card>
    <T type="h3">다음에 또 만날까요?</T>
    <T color={colors.textSecondary}>응답은 다른 그룹원에게 공개되지 않아요. 참여는 선택이에요.</T>
    {result.data.submitted ? <T accessibilityLiveRegion="polite">응답을 보냈어요.</T> : <>
      <Row style={{ flexWrap: 'wrap' }}>{choices.map(([value, label]) =>
        <Choice key={value} label={label} active={answer === value} onPress={() => setAnswer(value)} />)}</Row>
      <Button label="비공개 응답 보내기" variant="secondary" disabled={!answer} busy={write.isPending}
        onPress={() => write.mutate({ action: 'followup', body: { meetingId, answer } })} />
    </>}
    <ErrorText error={write.error} />
  </Card>;
}
