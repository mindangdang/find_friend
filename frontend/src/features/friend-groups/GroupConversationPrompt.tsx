import { Badge, Button, Card, ErrorText, Row, T } from '@/components/ui';
import { useConversationPromptAction, type ConversationPrompt } from './conversation-api';

const icebreakers: Record<ConversationPrompt['theme'], [string, string, string]> = {
  exercise: ['요즘 가장 재미있게 하고 있는 운동은 무엇인가요?', '가볍게 함께 해보고 싶은 운동이 있나요?', '운동을 하기 좋은 시간은 언제인가요?'],
  boxing: ['복싱을 배워 본 적이 있나요? 해보고 싶은 이유도 궁금해요.', '복싱에서 어떤 동작을 배워보고 싶나요?', '함께라면 어떤 운동을 시작해 보고 싶나요?'],
  cafe: ['함께 이야기하기 좋은 카페의 분위기는 어떤가요?', '카페에서 자주 고르는 메뉴가 있나요?', '집중이 잘 되는 카페나 공부 방법이 있나요?'],
  study: ['집중이 잘 되는 공부 방법이 있나요?', '요즘 새로 배우고 싶은 것이 있나요?', '같이 공부할 때 어떤 분위기를 좋아하나요?'],
  food: ['최근 먹은 음식 중 가장 맛있었던 건 무엇인가요?', '함께 맛보고 싶은 메뉴가 있나요?', '평소 자주 찾아가는 음식점은 어떤 곳인가요?'],
  general: ['이번 주에 가볍게 함께 해보고 싶은 일이 있나요?', '요즘 즐겨하는 소소한 취미가 있나요?', '쉬는 날에는 무엇을 하며 시간을 보내나요?'],
};

const suggestions: Record<Exclude<ConversationPrompt['kind'], 'ICEBREAKER'>, [string, string, string]> = {
  EXPERIENCE: ['최근에 해보고 또 해보고 싶었던 일이 있나요?', '요즘 가장 즐거웠던 가벼운 외출은 무엇이었나요?', '동네에서 재미있게 보내는 방법을 하나 추천해 주세요.'],
  FOLLOWUP: ['다른 사람의 이야기 중 어떤 점이 더 궁금한가요?', '함께 해보고 싶은 취미가 있다면 어떤 점이 기대되나요?', '그룹원에게 추천하고 싶은 초보자용 팁이 있나요?'],
  ACTIVITY: ['가까운 곳에서 1시간쯤 같이 해볼 활동이 있을까요?', '처음 가볍게 시도한다면 어떤 활동이 좋을까요?', '함께 해보고 싶은 무료 활동이 있나요?'],
  PLANNING: ['마음에 드는 활동의 가능한 날짜와 장소를 이야기해 볼까요?', '어느 시간대에 부담 없이 만날 수 있나요?', '만나는 장소를 고를 때 무엇을 먼저 고려하나요?'],
};

export function GroupConversationPrompt({ value, room, answer }: {
  value: ConversationPrompt; room: string; answer: (id: string) => void;
}) {
  const update = useConversationPromptAction(room);
  const questions = value.kind === 'ICEBREAKER' ? icebreakers[value.theme] : suggestions[value.kind];
  return <Card>
    <Badge icon="message-circle">Find Friend · 대화 주제</Badge>
    <T type="h3" accessibilityRole="header">{questions[value.variant]}</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Button compact label="내 이야기 들려주기" variant="secondary" onPress={() => answer(value.id)} />
      {value.variant < 2 && <Button compact label="다른 질문 보기" variant="ghost" disabled={update.isPending}
        onPress={() => update.mutate({ action: 'rotate', id: value.id })} />}
      <Button compact label="건너뛰기" variant="ghost" disabled={update.isPending}
        onPress={() => update.mutate({ action: 'dismiss', id: value.id })} />
    </Row>
    <ErrorText error={update.error} />
  </Card>;
}
