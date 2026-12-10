import { Redirect } from 'expo-router';

export default function LegacyConversations() {
  return <Redirect href={{ pathname: '/social', params: { section: 'chats' } }} />;
}
