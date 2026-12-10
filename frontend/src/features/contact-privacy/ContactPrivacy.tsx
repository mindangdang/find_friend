import { Contact, requestPermissionsAsync } from 'expo-contacts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { z } from 'zod';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Skeleton, T, useColors } from '@/components/ui';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';

const privacy = z.object({ available: z.boolean(), entries: z.array(z.object({ id: idSchema, suffix: z.string().regex(/^\d{2}$/) })) });

export function ContactPrivacy() {
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const colors = useColors();
  const key = [uid, 'contact_privacy'];
  const result = useQuery({ queryKey: key, enabled: Boolean(uid), queryFn: () => rpcOutput('contact_privacy', 'get', {}, privacy) });
  const [phone, setPhone] = useState('');
  const [numbers, setNumbers] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<unknown>();

  async function pick() {
    setPicking(true);
    setNumbers([]);
    setStatus('');
    try {
      if (Platform.OS === 'android' && !(await requestPermissionsAsync()).granted) {
        setStatus('연락처 권한이 없어 전화번호를 직접 입력할 수 있어요.');
        return;
      }
      const contact = await Contact.presentPicker();
      if (!contact) return;
      const available = [...new Set((await contact.getPhones()).map((item) => item.number).filter((number): number is string => Boolean(number)))];
      if (available.length === 1) setPhone(available[0]);
      else if (available.length) setNumbers(available);
      else setStatus('선택한 연락처에 전화번호가 없어요. 직접 입력할 수 있어요.');
    } catch {
      setStatus('연락처를 열 수 없어요. 아래에서 전화번호를 직접 입력해 주세요.');
    } finally { setPicking(false); }
  }

  async function change(action: 'add' | 'remove', body: RpcBody) {
    setSaving(true);
    setError(undefined);
    setStatus('');
    try {
      const data = await rpcOutput('contact_privacy', action, body, privacy);
      if (uid !== useApp.getState().uid) return;
      setPhone('');
      setNumbers([]);
      cache.setQueryData(key, data);
      useApp.getState().clear();
      await cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === uid &&
        ['discovery_map', 'profile', 'social_profile', 'social_wishlist', 'story_peer', 'story_discovery', 'story_photo',
          'group_candidates', 'invites', 'activity_connections', 'friend_group', 'joint_experience'].includes(String(queryKey[1])) });
      setStatus(action === 'add' ? '번호를 차단 목록에 추가했어요.' : '번호 차단을 해제했어요.');
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  }

  return <>
    <Heading title="지인 차단" subtitle="등록한 번호와 연결된 계정은 서로의 친구 목록과 개인 대화에서 숨겨져요. 상대에게 알림을 보내지 않아요." />
    {result.isPending ? <Skeleton /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> :
      result.data && <>
        {result.data.available ? <Card>
          <Field label="차단할 전화번호" accessibilityLabel="차단할 전화번호" placeholder="휴대폰 번호 또는 +국가번호"
            autoComplete="off" keyboardType="phone-pad" maxLength={48} value={phone} onChangeText={setPhone} />
          {Platform.OS !== 'web' && <Button label="기기 연락처에서 선택" icon="users" variant="secondary" busy={picking} onPress={() => void pick()} />}
          {numbers.length > 0 && <View style={{ gap: 4 }}>
            <T>차단할 번호를 선택해 주세요.</T>
            {numbers.map((number) => <Choice key={number} label={number} active={phone === number}
              onPress={() => { setPhone(number); setNumbers([]); }} />)}
          </View>}
          <Button label="번호 차단" icon="slash" busy={saving} disabled={!phone.trim() || picking} onPress={() => void change('add', { phone })} />
        </Card> : <Empty title="인증된 전화번호 연결 필요" icon="shield">
          <T color={colors.textSecondary}>전화번호 인증이 연결된 계정에서 쓸 수 있어요. 일반 사용자 차단은 개인정보 및 안전에서 사용할 수 있어요.</T>
        </Empty>}
        {result.data.entries.length > 0 && <Card>
          <T type="h3">차단한 번호</T>
          {result.data.entries.map((entry) => <Row key={entry.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <T>끝 두 자리 {entry.suffix}</T>
            <Button label="차단 해제" variant="ghost" compact disabled={saving} onPress={() => void change('remove', { id: entry.id })} />
          </Row>)}
        </Card>}
      </>}
    {status ? <T accessibilityLiveRegion="polite">{status}</T> : null}
    <ErrorText error={error} />
  </>;
}
