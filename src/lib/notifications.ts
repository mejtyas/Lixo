import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { syncAndroidRestNotification } from '@/lib/rest-activity';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let channelReady = false;
let permissionRequested = false;
let permissionPending: Promise<boolean> | null = null;
let notificationVersion = 0;

/** Fixed, so a reschedule replaces the pending alert, including one made from the iOS lock screen. */
const REST_NOTIFICATION_ID = 'lixo-rest-complete';

export async function prepareRestNotifications() {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android' && !channelReady) {
    await Notifications.setNotificationChannelAsync('rest-timers', {
      name: 'Rest timers',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 250, 150, 250],
    });
    channelReady = true;
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  // Returning from the system dialog can trigger a foreground sync before it resolves.
  if (permissionPending) return permissionPending;
  if (!current.canAskAgain || permissionRequested) return false;
  permissionRequested = true;
  permissionPending = Notifications.requestPermissionsAsync()
    .then((requested) => requested.granted)
    .finally(() => { permissionPending = null; });
  return permissionPending;
}

export async function scheduleRestCompleteNotification(deadlineMs: number) {
  const version = ++notificationVersion;
  const granted = await prepareRestNotifications();
  // The user can pause, finish or restart while the permission prompt is open.
  const seconds = (deadlineMs - Date.now()) / 1000;
  if (!granted || version !== notificationVersion || !(seconds > 0)) return;
  // The Android module delivers its own alert. Expo handles iOS and Expo Go.
  if (syncAndroidRestNotification(deadlineMs, null)) return;
  await Notifications.scheduleNotificationAsync({
    identifier: REST_NOTIFICATION_ID,
    content: {
      title: 'Rest complete',
      body: 'Time for your next set.',
      sound: 'default',
      data: { kind: 'lixo-rest-complete' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: Math.max(1, Math.ceil(seconds)),
      repeats: false,
      channelId: Platform.OS === 'android' ? 'rest-timers' : undefined,
    },
  });
}

export async function cancelRestNotification() {
  notificationVersion++;
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(REST_NOTIFICATION_ID).catch(() => undefined);
}

export async function signalRestComplete() {
  if (Platform.OS !== 'web') {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  }
}
