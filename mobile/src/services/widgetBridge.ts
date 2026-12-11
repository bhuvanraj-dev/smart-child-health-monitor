import { NativeModules, Platform } from "react-native";
import { WidgetSummaryPayload } from "../types/health";

export interface NativeWidgetBridge {
  saveWidgetPayload?: (
    jsonPayload: string,
    apiBaseUrl: string,
    accessToken: string | null
  ) => Promise<void>;
  reloadWidgets?: () => Promise<void>;
  clearWidgetPayload?: () => Promise<void>;
}

const nativeBridge: NativeWidgetBridge | undefined =
  NativeModules.ChildWidgetBridge;

export async function syncWidgetData(
  summary: WidgetSummaryPayload,
  apiBaseUrl: string,
  accessToken: string | null,
  bridgeOverride?: NativeWidgetBridge
): Promise<void> {
  const bridge = bridgeOverride ?? nativeBridge;
  if (!bridge?.saveWidgetPayload) {
    return;
  }
  const payload = JSON.stringify({
    ...summary,
    platform: Platform.OS,
  });
  try {
    await bridge.saveWidgetPayload(payload, apiBaseUrl, accessToken);
    if (bridge.reloadWidgets) {
      await bridge.reloadWidgets();
    }
  } catch {
    // Non-fatal when running inside Expo Go without native widget module.
  }
}

export async function clearWidgetData(
  bridgeOverride?: NativeWidgetBridge
): Promise<void> {
  const bridge = bridgeOverride ?? nativeBridge;
  if (!bridge) {
    return;
  }
  try {
    if (bridge.clearWidgetPayload) {
      await bridge.clearWidgetPayload();
      return;
    }
    if (bridge.saveWidgetPayload) {
      await bridge.saveWidgetPayload(
        JSON.stringify({
          generated_at: null,
          overall_status: "No data",
          total_children: 0,
          total_active_alerts: 0,
          children: [],
        }),
        "",
        null
      );
      if (bridge.reloadWidgets) {
        await bridge.reloadWidgets();
      }
    }
  } catch {
    // Non-fatal when running inside Expo Go without native widget module.
  }
}
