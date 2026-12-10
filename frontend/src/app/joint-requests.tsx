import { Redirect } from 'expo-router';

export default function LegacyJointRequests() {
  return <Redirect href={{ pathname: '/social', params: { section: 'requests', request: 'joint' } }} />;
}
