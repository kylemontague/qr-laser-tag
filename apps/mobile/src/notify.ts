import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * Notifications for the booth queue. Two kinds, so a locked phone in a
 * pocket still gets buzzed:
 * - local notifications the app schedules itself for the time it expects to
 *   be called (works with no network, re-scheduled whenever the time moves);
 * - push notifications the server sends for changes the app can't predict,
 *   such as a gap opening early (needs the app built with an EAS project).
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

const CHANNEL = "queue";
let ready: Promise<boolean> | null = null;

/** Ask once for permission and set up the Android channel (loud, vibrating). */
export function setupNotifications(): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync(CHANNEL, {
          name: "Your turn to play",
          importance: Notifications.AndroidImportance.MAX,
          sound: "default",
          vibrationPattern: [0, 300, 120, 300, 120, 600],
        });
      }
      const current = await Notifications.getPermissionsAsync();
      if (current.granted) return true;
      return (await Notifications.requestPermissionsAsync()).granted;
    } catch {
      return false;
    }
  })();
  return ready;
}

/** The Expo push token, if this build has an EAS project id; otherwise null (local notifications still work). */
export async function pushToken(): Promise<string | null> {
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId || !(await setupNotifications())) return null;
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return null;
  }
}

/** Schedule (or move) a notification for a moment in the future; replaces any with the same id. */
export async function notifyAt(id: string, at: number, title: string, body: string) {
  await cancelNotification(id);
  if (at <= Date.now() + 1000 || !(await setupNotifications())) return;
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body, sound: "default" },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: CHANNEL },
  });
}

export async function notifyNow(title: string, body: string) {
  if (!(await setupNotifications())) return;
  await Notifications.scheduleNotificationAsync({ content: { title, body, sound: "default" }, trigger: Platform.OS === "android" ? { channelId: CHANNEL } : null });
}

export async function cancelNotification(id: string) {
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    /* nothing scheduled */
  }
}
