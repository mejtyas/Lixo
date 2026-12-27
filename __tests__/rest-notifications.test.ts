import * as Notifications from 'expo-notifications';
import { cancelRestNotification, scheduleRestCompleteNotification } from '@/lib/notifications';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(),
}));

describe('rest notifications', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(() => { jest.useRealTimers(); });

  test('uses the time left after checking notification permissions', async () => {
    const pending = scheduleRestCompleteNotification(Date.now() + 30_000);
    jest.advanceTimersByTime(8_000);
    await pending;
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: expect.objectContaining({ seconds: 22 }) }),
    );
  });

  test('cancelling while permissions are pending prevents a stale alert', async () => {
    const pending = scheduleRestCompleteNotification(Date.now() + 30_000);
    await cancelRestNotification();
    await pending;
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});
