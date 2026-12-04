import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, ErrorText, Field, Heading, Screen, T } from '@/components/ui';
import { useCommand } from '@/lib/api';

export default function Dispute() {
  const { id, version } = useLocalSearchParams<{ id: string; version: string }>();
  const [reason, setReason] = useState('');
  const request = useCommand();
  return <Screen back>
    <Heading title="보증금 이의제기" subtitle="GPS 오류, 서버 장애 또는 참석하지 못한 사정을 알려주세요." />
    <Card>
      {request.isSuccess ? <><T>이의제기를 접수했어요. 운영자가 검토합니다.</T><Button label="닫기" onPress={() => router.canGoBack() ? router.back() : router.replace('/me')} /></> :
        <><Field label="이의제기 사유" value={reason} maxLength={500} onChangeText={setReason} multiline />
          <ErrorText error={request.error} />
          <Button label="검토 요청" icon="send" busy={request.isPending} disabled={!reason.trim() || !id}
            onPress={() => request.mutate({ action: 'dispute', body: { meetingId: id, version: Number(version), reason } })} /></>}
    </Card>
  </Screen>;
}
