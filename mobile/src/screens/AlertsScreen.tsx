import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/ThemeProvider";

export const AlertsScreen: React.FC = () => {
  const { palette } = useTheme();
  const {
    alerts,
    notificationHistory,
    selectedChildId,
    acknowledgeAlert,
    resolveAlert,
    refreshData,
  } = useAuth();
  const [filterChildOnly, setFilterChildOnly] = useState(false);
  const [mode, setMode] = useState<"alerts" | "push">("alerts");

  const visibleAlerts = filterChildOnly && selectedChildId
    ? alerts.filter((a) => a.child_id === selectedChildId)
    : alerts;

  const visibleLogs = filterChildOnly && selectedChildId
    ? notificationHistory.filter((n) => n.child_id === selectedChildId)
    : notificationHistory;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <View style={styles.headerRow}>
        <Text style={[styles.heading, { color: palette.heading }]}>Alerts &amp; Push</Text>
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

      <View style={styles.modeRow}>
        <TouchableOpacity
          onPress={() => setMode("alerts")}
          style={[
            styles.modeBtn,
            {
              borderColor: palette.primary,
              backgroundColor: mode === "alerts" ? palette.primary : palette.surface,
            },
          ]}
        >
          <Text style={{ color: mode === "alerts" ? palette.primaryText : palette.primary, fontWeight: "700" }}>
            Alerts ({visibleAlerts.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setMode("push")}
          style={[
            styles.modeBtn,
            {
              borderColor: palette.primary,
              backgroundColor: mode === "push" ? palette.primary : palette.surface,
            },
          ]}
        >
          <Text style={{ color: mode === "push" ? palette.primaryText : palette.primary, fontWeight: "700" }}>
            Push History ({visibleLogs.length})
          </Text>
        </TouchableOpacity>
      </View>

      {mode === "push" ? (
        visibleLogs.length === 0 ? (
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.muted }}>No push notification deliveries logged yet.</Text>
          </View>
        ) : (
          visibleLogs.map((log) => (
            <View
              key={log.id}
              style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={{ color: palette.heading, fontWeight: "700" }}>
                  {log.child_id} • Alert #{log.alert_id ?? "—"}
                </Text>
                <Text style={{ color: log.status === "sent" ? palette.normal : palette.watch, fontWeight: "700", fontSize: 12 }}>
                  {log.status}
                </Text>
              </View>
              <Text style={{ color: palette.text, fontSize: 13 }}>
                Platform: {log.platform || "—"} • {log.provider_message_id || log.detail || "—"}
              </Text>
              <Text style={{ color: palette.muted, fontSize: 12 }}>
                {new Date(log.created_at).toLocaleString()}
              </Text>
            </View>
          ))
        )
      ) : visibleAlerts.length === 0 ? (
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
        <Text style={{ color: palette.primary, fontWeight: "700" }}>Refresh alerts &amp; logs</Text>
      </TouchableOpacity>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 24, fontWeight: "700" },
  filterBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  modeRow: { flexDirection: "row", gap: 10 },
  modeBtn: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 9, alignItems: "center" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 8 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  levelPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  childTitle: { fontSize: 15, fontWeight: "700" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  actionBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
});
