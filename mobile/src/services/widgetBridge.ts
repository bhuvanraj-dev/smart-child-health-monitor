import { NativeModules, Platform } from "react-native";
import { WidgetChildSnapshot } from "../types/health";

interface NativeWidgetBridge {
  saveWidgetPayload?: (
    jsonPayload: string,
    apiBaseUrl: string,
    accessToken: string | null
  ) => Promise<void>;
  reloadWidgets?: () => Promise<void>;
}

const nativeBridge: NativeWidgetBridge | undefined =
  NativeModules.ChildWidgetBridge;

export async function syncWidgetData(
  children: WidgetChildSnapshot[],
  apiBaseUrl: string,
  accessToken: string | null
): Promise<void> {
  if (!nativeBridge?.saveWidgetPayload) {
    return;
  }
  const payload = JSON.stringify({
    generated_at: new Date().toISOString(),
    platform: Platform.OS,
    children,
  });
  try {
    await nativeBridge.saveWidgetPayload(payload, apiBaseUrl, accessToken);
    if (nativeBridge.reloadWidgets) {
      await nativeBridge.reloadWidgets();
    }
  } catch {
    // Non-fatal when running inside Expo Go without native widget module.
  }
}
