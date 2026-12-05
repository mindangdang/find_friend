export const lifestyleFields = {
  drink: { label: '음주', choices: { never: '안 마셔요', sometimes: '가끔 마셔요', often: '즐기는 편이에요' } },
  smoke: { label: '흡연', choices: { no: '비흡연', yes: '흡연' } },
  schedule: { label: '활동 시간대', choices: { weekdayAM: '평일 오전', weekdayPM: '평일 오후', weekdayEvening: '평일 저녁', weekendAM: '주말 오전', weekendPM: '주말 오후', weekendEvening: '주말 저녁' } },
  budget: { label: '활동 예산', choices: { under10: '1만 원 이하', '10to30': '1~3만 원', '30to50': '3~5만 원', over50: '5만 원 이상' } },
  setting: { label: '활동 스타일', choices: { indoors: '실내', outdoors: '야외', both: '실내와 야외 모두' } },
  planning: { label: '약속 스타일', choices: { planned: '계획적인 편', spontaneous: '즉흥적인 편', both: '계획도 즉흥도 좋아요' } },
} satisfies Record<string, { label: string; choices: Record<string, string> }>;

export function lifestyleLabel(key: string, value: string) {
  const options: Record<string, { choices: Record<string, string> }> = lifestyleFields;
  return options[key]?.choices[value];
}
