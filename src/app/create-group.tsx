import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Busy, Button, Card, Choice, colors, Empty, ErrorText, Field, Heading, Row, Screen, T } from '@/components/ui';
import { useApp, useCommand, useData } from '@/lib/api';
import type { Person } from '@/lib/types';

export default function CreateGroup() {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [offset, setOffset] = useState(0);
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const clear = useApp((state) => state.clear);
  const people = useData<Person[]>('recommendations', { offset });
  const update = useCommand();

  return <Screen back>
    <Heading title="새 그룹 만들기" subtitle="나를 포함해 최소 3명이 수락하면 그룹이 시작돼요." />
    <Card><Field label="그룹 이름" placeholder="예: 주말 카페 산책" value={name} maxLength={50} onChangeText={setName} />
      <Field label="그룹 소개" placeholder="무엇을 함께하고 싶은지 알려주세요." value={description} onChangeText={setDescription} maxLength={250} multiline />
    </Card>
    <Row style={{ justifyContent: 'space-between' }}><T type="h3">초대할 친구</T><T color={colors.green}>{selected.length} / 5명</T></Row>
    {people.isPending ? <Busy /> : people.error ? <ErrorText error={people.error} retry={() => void people.refetch()} /> : !people.data?.length ?
      <Empty title="이 페이지에 추천 친구가 없어요" /> :
      <Card>{people.data.map((person) => <Row key={person.id} style={{ minHeight: 48 }}>
        <Avatar name={person.nickname} path={person.photo} size={40} />
        <View style={{ flex: 1 }}><T type="small">{person.nickname} · {person.age}세</T><T type="caption" color={colors.muted}>{person.region} · {person.minutes}분</T></View>
        <Choice active={selected.includes(person.id)} label={selected.includes(person.id) ? '선택됨' : '선택'} onPress={() => toggle(person.id)} />
      </Row>)}</Card>}
    {(offset > 0 || people.data?.length === 24) && <Row>
      {offset > 0 && <Button label="이전" variant="ghost" onPress={() => setOffset(offset - 24)} />}
      {people.data?.length === 24 && <Button label="다음" variant="ghost" onPress={() => setOffset(offset + 24)} />}
    </Row>}
    <ErrorText error={update.error} />
    <Button label="그룹 초대 보내기" icon="send" busy={update.isPending} disabled={!name.trim() || selected.length < 2} onPress={() => {
      update.mutate({ action: 'create_group', body: { name, description, invitees: selected } }, {
        onSuccess: ({ id }) => { clear(); if (id) router.replace({ pathname: '/group/[id]', params: { id } }); },
      });
    }} />
  </Screen>;
}
