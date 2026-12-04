import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, ErrorText, Field, Heading, Screen, T } from '@/components/ui';
import { useCommand } from '@/lib/api';

export default function Report() {
  const { userId, groupId, messageId } = useLocalSearchParams<{ userId?: string; groupId?: string; messageId?: string }>();
  const [reason, setReason] = useState('');
  const update = useCommand();

  return <Screen back>
    <Heading title={messageId ? '메시지 신고' : groupId ? '그룹 신고' : '사용자 신고'} subtitle="신고는 운영자가 검토해요." />
    <Card>
      {update.isSuccess ? <><T>신고를 접수했어요.</T><Button label="닫기" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /></> :
        <><Field label="신고 사유" value={reason} onChangeText={setReason} maxLength={500} multiline />
          <ErrorText error={update.error} />
          <Button label="신고 제출" icon="flag" disabled={!reason.trim()} busy={update.isPending}
            onPress={() => update.mutate({ action: 'report', body: { userId, groupId, messageId, reason } })} /></>}
    </Card>
  </Screen>;
}
