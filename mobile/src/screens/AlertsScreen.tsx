import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/ThemeProvider";

export const AlertsScreen: React.FC = () => {
  const { palette } = useTheme();
  const { alerts, selectedChildId, acknowledgeAlert, resolveAlert, refreshData } = useAuth();
  const [filterChildOnly, setFilterChildOnly] = useState(false);

  const visibleAlerts = filterChildOnly && selectedChildId
    ? alerts.filter((a) => a.child_id === selectedChildId)
    : alerts;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <View style={styles.headerRow}>
        <Text style={[styles.heading, { color: palette.heading }]}>Alerts &amp; Notifications</Text>
        <TouchableOpacity
          onPress={() => setFilterChildOnly((prev) => !prev)}
          style={[
            styles.filterBtn,
            {
              borderColor: palette.primary,
              backgroundColor: filterChildOnly ? palette.primary : palette.surface,
            },
          ]}
        >
          <Text style={{ color: filterChildOnly ? palette.primaryText : palette.primary, fontSize: 12, fontWeight: "700" }}>
            {filterChildOnly ? "Selected Child" : "All Children"}
          </Text>
        </TouchableOpacity>
      </View>

      {visibleAlerts.length === 0 ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.muted }}>No alerts recorded yet.</Text>
        </View>
      ) : (
        visibleAlerts.map((alert) => {
          const isFever = alert.level === "Fever";
          const levelColor = isFever ? palette.fever : palette.watch;
          const levelBg = isFever ? palette.feverTint : palette.watchTint;
          return (
            <View
              key={alert.id}
              style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <View style={styles.cardHeader}>
                <View style={[styles.levelPill, { backgroundColor: levelBg, borderColor: levelColor }]}>
                  <Text style={{ color: levelColor, fontWeight: "700", fontSize: 12 }}>
                    {alert.level} • {alert.temperature.toFixed(1)} °C
                  </Text>
                </View>
                <Text style={{ color: palette.muted, fontSize: 12, textTransform: "capitalize" }}>
                  {alert.status}
                </Text>
              </View>

              <Text style={[styles.childTitle, { color: palette.heading }]}>
                {alert.child_name ? `${alert.child_name} (${alert.child_id})` : alert.child_id}
              </Text>
              <Text style={{ color: palette.text, lineHeight: 20 }}>{alert.message}</Text>
              <Text style={{ color: palette.muted, fontSize: 12 }}>
                Triggered: {new Date(alert.timestamp).toLocaleString()}
              </Text>
              {alert.acknowledged_at && (
                <Text style={{ color: palette.muted, fontSize: 12 }}>
                  Acknowledged: {new Date(alert.acknowledged_at).toLocaleString()}
                </Text>
              )}
              {alert.resolved_at && (
                <Text style={{ color: palette.normal, fontSize: 12 }}>
                  Resolved: {new Date(alert.resolved_at).toLocaleString()}
                </Text>
              )}

              <View style={styles.actionRow}>
                {alert.status === "active" && (
                  <TouchableOpacity
                    onPress={() => void acknowledgeAlert(alert.id)}
                    style={[styles.actionBtn, { borderColor: palette.primary, backgroundColor: palette.surfaceSubtle }]}
                  >
                    <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 13 }}>
                      Acknowledge
                    </Text>
                  </TouchableOpacity>
                )}
                {alert.status !== "resolved" && (
                  <TouchableOpacity
                    onPress={() => void resolveAlert(alert.id)}
                    style={[styles.actionBtn, { borderColor: palette.primary, backgroundColor: palette.primary }]}
                  >
                    <Text style={{ color: palette.primaryText, fontWeight: "700", fontSize: 13 }}>
                      Resolve
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })
      )}

      <TouchableOpacity onPress={() => void refreshData()} style={{ alignItems: "center", padding: 8 }}>
        <Text style={{ color: palette.primary, fontWeight: "700" }}>Refresh alerts</Text>
      </TouchableOpacity>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 24, fontWeight: "700" },
  filterBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 8 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  levelPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  childTitle: { fontSize: 15, fontWeight: "700" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  actionBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
});
