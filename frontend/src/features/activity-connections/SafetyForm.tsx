import { useState } from 'react';
import { Button, Choice, Field, Row } from '@/components/ui';

const categories = [
  ['CONTACT', '원치 않는 접근'], ['SEXUAL', '성적 불쾌감'], ['HARASSMENT', '괴롭힘'],
  ['DISRUPTION', '활동 방해'], ['SALES', '영업·포교'], ['PRIVACY', '개인정보 침해'],
  ['NO_SHOW', '무단 불참'], ['OPERATOR', '운영 문제'], ['OTHER', '기타'],
] as const;

export type SafetyDetails = { category: string; text: string; protect: boolean; block: boolean };

export function SafetyForm({ busy, allowMove, allowBlock, submit, cancel }: {
  busy: boolean; allowMove?: boolean; allowBlock?: boolean; submit: (details: SafetyDetails) => void; cancel: () => void;
}) {
  const [category, setCategory] = useState<string>();
  const [text, setText] = useState('');
  const [protect, setProtect] = useState(false);
  const [block, setBlock] = useState(false);
  return <>
    <Row style={{ flexWrap: 'wrap' }}>
      {categories.map(([value, name]) => <Choice key={value} compact label={name} active={category === value}
        onPress={() => setCategory(value)} />)}
    </Row>
    <Field label="신고 사유" value={text} onChangeText={setText} maxLength={400} multiline
      placeholder="어떤 일이 있었는지 알려 주세요" />
    {allowMove && <Choice label="이 소그룹에서 바로 나가기" active={protect} onPress={() => setProtect(!protect)} />}
    {allowBlock && <Choice label="신고와 함께 상대 차단" active={block} onPress={() => setBlock(!block)} />}
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="신고 접수" variant="danger" compact busy={busy} disabled={!category || !text.trim()}
        onPress={() => { if (category) submit({ category, text: text.trim(), protect, block }); }} />
      <Button label="취소" variant="ghost" compact onPress={cancel} />
    </Row>
  </>;
}
