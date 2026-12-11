import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export interface NotificationTapPayload {
  child_id?: string;
  alert_id?: string;
  level?: string;
}

export async function registerDevicePushToken(): Promise<{
  registered: boolean;
  token?: string;
  reason?: string;
}> {
  if (!Device.isDevice) {
    return {
      registered: false,
      reason: "Push registration requires a physical Android/iOS device with FCM/APNs configured.",
    };
  }

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("fever-alerts", {
      name: "Fever & Temperature Alerts",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;
  if (finalStatus !== "granted") {
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }
  if (finalStatus !== "granted") {
    return { registered: false, reason: "Notification permission denied." };
  }

  try {
    // Uses native FCM (Android) / APNs-backed FCM token in standalone/dev builds.
    const tokenObj = await Notifications.getDevicePushTokenAsync();
    const token = String(tokenObj.data);
    await api.registerNotificationToken({
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      device_label: Device.modelName || `${Platform.OS}-device`,
    });
    return { registered: true, token };
  } catch (error) {
    return {
      registered: false,
      reason:
        error instanceof Error
          ? error.message
          : "FCM device token unavailable (check Firebase google-services.json / GoogleService-Info.plist).",
    };
  }
}

export function attachNotificationListeners(
  onForegroundNotification: (title: string, body: string) => void,
  onNotificationTap: (payload: NotificationTapPayload) => void
): () => void {
  const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
    const content = notification.request.content;
    onForegroundNotification(
      content.title || "Child Health Alert",
      content.body || "New health update received."
    );
  });

  const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = (response.notification.request.content.data || {}) as NotificationTapPayload;
    onNotificationTap(data);
  });

  // Handle cold launch from tapping a notification when the app was terminated.
  void Notifications.getLastNotificationResponseAsync().then((lastResponse) => {
    if (lastResponse) {
      const data = (lastResponse.notification.request.content.data || {}) as NotificationTapPayload;
      onNotificationTap(data);
    }
  });

  const tokenSub = Notifications.addPushTokenListener(async (newToken) => {
    try {
      if (api.getAccessToken()) {
        await api.registerNotificationToken({
          token: String(newToken.data),
          platform: Platform.OS === "ios" ? "ios" : "android",
          device_label: Device.modelName || `${Platform.OS}-device`,
        });
      }
    } catch {
      // Ignore refresh failure if offline.
    }
  });

  return () => {
    receivedSub.remove();
    responseSub.remove();
    tokenSub.remove();
  };
}
