import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Heading, T, useColors } from '@/components/ui';
import { ExperiencePreferences } from '@/features/experiences/Preferences';
import { useCommand } from '@/lib/api';
import { supportsPush } from '@/lib/config';
import { enablePush } from '@/lib/push';

export function PushSettings({ enabled, refreshSelf }: { enabled: boolean; refreshSelf: () => Promise<unknown> }) {
  const colors = useColors();
  const update = useCommand();
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<unknown>();
  const [pushEnabled, setPushEnabled] = useState(false);
  async function register() {
    setPushBusy(true);
    setPushError(undefined);
    try { await enablePush(); setPushEnabled(true); await refreshSelf(); }
    catch (error) { setPushError(error); }
    finally { setPushBusy(false); }
  }
  return <>
    <Heading title="알림 설정" />
    <Card>
      <T color={colors.textSecondary}>받은 초대와 그룹 메시지는 앱의 알림함에서 확인할 수 있어요.</T>
      <T color={colors.textSecondary}>푸시 수신을 끄면 새 희망 활동이 열릴 때 받는 알림도 꺼져요.</T>
      {!supportsPush && <T color={colors.textSecondary}>기기 푸시는 EAS 프로젝트가 연결된 모바일 빌드에서 등록할 수 있어요.</T>}
      {pushEnabled && <Badge icon="check">이 기기 등록됨</Badge>}
      <Badge tone="neutral">푸시 수신 {enabled ? '허용' : '꺼짐'}</Badge>
      {supportsPush && <Button label="이 기기 푸시 등록" icon="bell" busy={pushBusy} onPress={() => void register()} />}
      <Button label={enabled ? '푸시 알림 끄기' : '푸시 수신 허용'} variant="ghost" disabled={update.isPending}
        onPress={() => update.mutate({ action: 'notifications_settings', body: { enabled: !enabled } },
          { onSuccess: () => { if (enabled) setPushEnabled(false); } })} />
      <ErrorText error={pushError} />
    </Card>
    <ExperiencePreferences />
    <ErrorText error={update.error} />
  </>;
}
