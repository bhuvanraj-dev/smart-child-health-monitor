import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../theme/ThemeProvider";
import { DeviceStatus, HealthStatus } from "../types/health";

export const StatusBadge: React.FC<{ status: HealthStatus | DeviceStatus }> = ({ status }) => {
  const { palette } = useTheme();

  let color = palette.muted;
  let bg = palette.surfaceSubtle;
  if (status === "Normal" || status === "Connected") {
    color = palette.normal;
    bg = palette.normalTint;
  } else if (status === "Watch" || status === "Stale data" || status === "Learning") {
    color = palette.watch;
    bg = palette.watchTint;
  } else if (status === "Fever" || status === "Disconnected") {
    color = palette.fever;
    bg = palette.feverTint;
  }

  return (
    <View style={[styles.badge, { borderColor: color, backgroundColor: bg }]}>
      <Text style={[styles.text, { color }]}>{status}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  text: {
    fontSize: 12,
    fontWeight: "700",
  },
});
