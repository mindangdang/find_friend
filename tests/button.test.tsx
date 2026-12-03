import { expect, jest, test } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { Button } from '@/components/ui';

jest.mock('expo-router', () => ({}));

test('테스트 예치 버튼은 처리 중 중복 누르기를 막는다', async () => {
  const onPress = jest.fn();
  const user = userEvent.setup();
  const { rerender } = await render(<Button label="테스트 예치" onPress={onPress} />);

  await user.press(screen.getByRole('button', { name: '테스트 예치' }));
  expect(onPress).toHaveBeenCalledTimes(1);

  await rerender(<Button label="테스트 예치" onPress={onPress} busy />);
  const button = screen.getByRole('button', { name: '테스트 예치', disabled: true });
  await user.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});
