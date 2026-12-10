import { Redirect, useLocalSearchParams } from 'expo-router';

export default function Meetings() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  return <Redirect href={section === 'history' ? '/activity-history' : '/my-applications'} />;
}
