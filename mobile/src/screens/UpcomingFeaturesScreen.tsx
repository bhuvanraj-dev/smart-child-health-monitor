import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { UpcomingIcon } from "../components/AppIcons";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";

const UPCOMING_ITEMS = [
  {
    title: "ESP32 & Wearable Thermometer Hardware Sync",
    status: "Planned · Team Hardware Review",
    description:
      "Direct Bluetooth Low Energy (BLE) and Wi-Fi ingestion from calibrated pediatric wearable patches using the existing live-reading API pipeline.",
  },
  {
    title: "Caregiver Shift Handoff Notes",
    status: "Planned · Not Yet Implemented",
    description:
      "Shared parent and guardian logbook attached to Watch and Fever episodes for shift handoffs and doctor visits.",
  },
  {
    title: "Multi-Day Baseline Calibration Insights",
    status: "Planned · In Design",
    description:
      "Interactive circadian rhythm breakdown comparing daytime vs sleep baseline curves across weeks.",
  },
  {
    title: "Wear OS & Lock-Screen Live Glance",
    status: "Planned · Future Release",
    description:
      "Optional companion watch tile synchronized alongside the existing Android home-screen widgets.",
  },
];

export const UpcomingFeaturesScreen: React.FC = () => {
  const { palette } = useTheme();
  const shadow = cardShadowStyle(palette);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.eyebrow, { color: palette.primary }]}>ROADMAP PREVIEW</Text>
      <Text style={[styles.heading, { color: palette.heading }]}>Upcoming Features</Text>
      <Text style={{ color: palette.muted, lineHeight: 20 }}>
        These capabilities are planned for future iterations and are not yet active in this build.
      </Text>

      {UPCOMING_ITEMS.map((item) => (
        <View
          key={item.title}
          style={[
            styles.card,
            shadow,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={styles.titleRow}>
              <UpcomingIcon color={palette.primary} size={18} />
              <Text style={[styles.cardTitle, { color: palette.heading }]}>{item.title}</Text>
            </View>
            <View style={[styles.tag, { backgroundColor: palette.surfaceTag }]}>
              <Text style={[styles.tagText, { color: palette.surfaceTagText }]}>{item.status}</Text>
            </View>
          </View>
          <Text style={{ color: palette.text, lineHeight: 20 }}>{item.description}</Text>
        </View>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  heading: { fontSize: 22, fontWeight: "800" },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  cardHeader: { gap: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: "800", flex: 1 },
  tag: { alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  tagText: { fontSize: 11, fontWeight: "700" },
});
