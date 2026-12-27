import * as Notifications from 'expo-notifications';
import { cancelRestNotification, scheduleRestCompleteNotification } from '@/lib/notifications';
import { syncAndroidRestNotification } from '@/lib/rest-activity';

jest.mock('@/lib/rest-activity', () => ({ syncAndroidRestNotification: jest.fn() }));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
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
    const deadline = Date.now() + 30_000;
    const pending = scheduleRestCompleteNotification(deadline);
    jest.advanceTimersByTime(8_000);
    await pending;
    expect(syncAndroidRestNotification).toHaveBeenCalledWith(deadline, null);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: expect.objectContaining({ seconds: 22 }) }),
    );
  });

  test('cancelling while permissions are pending prevents a stale alert', async () => {
    const pending = scheduleRestCompleteNotification(Date.now() + 30_000);
    await cancelRestNotification();
    await pending;
    expect(syncAndroidRestNotification).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('does not schedule a second alert when Android handles completion', async () => {
    jest.mocked(syncAndroidRestNotification).mockReturnValueOnce(true);
    await scheduleRestCompleteNotification(Date.now() + 15_000);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('shows only the current countdown when permission is granted on first use', async () => {
    const denied = { granted: false, canAskAgain: true } as Notifications.NotificationPermissionsStatus;
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(denied).mockResolvedValueOnce(denied);
    const first = scheduleRestCompleteNotification(Date.now() + 30_000);
    const latest = Date.now() + 60_000;
    const refreshed = scheduleRestCompleteNotification(latest);
    expect(syncAndroidRestNotification).not.toHaveBeenCalled();
    await Promise.all([first, refreshed]);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(syncAndroidRestNotification).toHaveBeenCalledTimes(1);
    expect(syncAndroidRestNotification).toHaveBeenCalledWith(latest, null);
  });
});
