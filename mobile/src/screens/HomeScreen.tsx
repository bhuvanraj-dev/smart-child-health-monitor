import React, { useEffect, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBadge } from "../components/StatusBadge";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";
import { ChildDetail } from "../types/health";

export const HomeScreen: React.FC<{
  onOpenAlerts: () => void;
  onOpenProfile: () => void;
  onOpenPredictions: () => void;
  onOpenAssistant: () => void;
}> = ({ onOpenAlerts, onOpenProfile, onOpenPredictions, onOpenAssistant }) => {
  const { palette } = useTheme();
  const {
    childrenList,
    selectedChildId,
    setSelectedChildId,
    refreshData,
    simulationStatus,
    predictions,
    wsState,
  } = useAuth();

  const [refreshing, setRefreshing] = useState(false);
  const [detail, setDetail] = useState<ChildDetail | null>(null);

  const activeChild =
    childrenList.find((c) => c.child_id === selectedChildId) || childrenList[0] || null;

  useEffect(() => {
    if (!activeChild) {
      setDetail(null);
      return;
    }
    let mounted = true;
    api
      .getChildDetail(activeChild.child_id, 7)
      .then((res) => {
        if (mounted) setDetail(res);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [activeChild?.child_id, activeChild?.last_valid_timestamp]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshData();
      if (activeChild) {
        const res = await api.getChildDetail(activeChild.child_id, 7);
        setDetail(res);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const chartPoints = (detail?.readings || []).slice(-24).map((r) => ({
    label: new Date(r.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    value: r.temperature_c,
    baseline: r.expected_temp,
  }));

  const activePrediction = predictions?.children.find(
    (p) => p.child_id === activeChild?.child_id
  );

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.topRow}>
        <Text style={[styles.heading, { color: palette.heading }]}>Live Monitor</Text>
        <View style={[styles.wsChip, { borderColor: palette.border, backgroundColor: palette.surface }]}>
          <Text style={{ color: wsState === "connected" ? palette.normal : palette.muted, fontSize: 12, fontWeight: "700" }}>
            {wsState === "connected" ? "● Real-time" : `○ ${wsState}`}
          </Text>
        </View>
      </View>

      {simulationStatus && (
        <View style={[styles.simBanner, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
          <Text style={{ color: palette.primary, fontSize: 12, fontWeight: "700" }}>
            SIMULATED REAL-TIME · {simulationStatus.running && !simulationStatus.paused ? "Running" : "Paused"} ({simulationStatus.speed}x) · {childrenList.length} children
          </Text>
        </View>
      )}

      <View style={styles.quickActionRow}>
        <TouchableOpacity
          onPress={onOpenAssistant}
          style={[styles.quickBtn, { backgroundColor: palette.primary }]}
        >
          <Text style={{ color: palette.primaryText, fontWeight: "700", fontSize: 13 }}>
            🎤 AI Voice Assistant
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onOpenPredictions}
          style={[styles.quickBtn, { borderWidth: 1, borderColor: palette.primary, backgroundColor: palette.surface }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 13 }}>
            📈 Fever Forecast
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.switcher}>
        {childrenList.map((child) => {
          const selected = child.child_id === activeChild?.child_id;
          return (
            <TouchableOpacity
              key={child.child_id}
              onPress={() => setSelectedChildId(child.child_id)}
              style={[
                styles.childChip,
                {
                  borderColor: selected ? palette.primary : palette.border,
                  backgroundColor: selected ? palette.primary : palette.surface,
                },
              ]}
            >
              <View style={[styles.avatar, { backgroundColor: child.avatar_color || palette.primary }]}>
                <Text style={styles.avatarText}>
                  {child.display_name.slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <Text style={{ color: selected ? palette.primaryText : palette.text, fontWeight: "700" }}>
                {child.display_name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {!activeChild ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.cardTitle, { color: palette.heading }]}>No linked child profiles</Text>
          <Text style={{ color: palette.muted, lineHeight: 20 }}>
            Link or create a child profile from the web dashboard or Profile tab to begin monitoring.
          </Text>
        </View>
      ) : (
        <>
          {(activeChild.is_stale || activeChild.device_status === "Disconnected") && (
            <View style={[styles.warningBanner, { backgroundColor: palette.watchTint, borderColor: palette.watch }]}>
              <Text style={{ color: palette.watch, fontWeight: "700" }}>
                {activeChild.device_status === "Disconnected"
                  ? "Device offline — displaying last successfully synchronized reading only."
                  : "Stale reading warning — latest measurement is older than the freshness window."}
              </Text>
            </View>
          )}

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.cardHeader}>
              <View>
                <Text style={[styles.cardTitle, { color: palette.heading }]}>{activeChild.display_name}</Text>
                <Text style={{ color: palette.muted, fontSize: 12 }}>
                  ID: {activeChild.child_id} • Source: {activeChild.data_source}
                </Text>
              </View>
              <StatusBadge status={activeChild.health_status} />
            </View>

            <View style={styles.tempRow}>
              <Text style={[styles.tempValue, { color: palette.heading }]}>
                {activeChild.last_valid_reading
                  ? `${activeChild.last_valid_reading.temperature_c.toFixed(1)} °C`
                  : "—"}
              </Text>
              <Text style={{ color: palette.muted, fontSize: 13 }}>
                Trend: {activeChild.trend}
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 12 }}>Expected baseline</Text>
                <Text style={{ color: palette.text, fontWeight: "700" }}>
                  {activeChild.last_valid_reading?.expected_temp != null
                    ? `${activeChild.last_valid_reading.expected_temp.toFixed(2)} °C`
                    : "Learning"}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 12 }}>Experimental 12h risk</Text>
                <Text style={{ color: palette.primary, fontWeight: "700" }}>
                  {activePrediction?.risk_percent != null
                    ? `${activePrediction.risk_percent}% (${activePrediction.risk_category})`
                    : "Insufficient data"}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 12 }}>Device status</Text>
                <StatusBadge status={activeChild.device_status} />
              </View>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 12 }}>Last updated</Text>
                <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
                  {activeChild.last_valid_timestamp
                    ? new Date(activeChild.last_valid_timestamp).toLocaleString()
                    : "No data"}
                </Text>
              </View>
            </View>

            <TouchableOpacity onPress={onOpenProfile} style={styles.inlineLink}>
              <Text style={{ color: palette.primary, fontWeight: "700" }}>View full child profile →</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>Latest Temperature Trend</Text>
            <TemperatureChart points={chartPoints} />
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.heading }]}>Recent Alerts</Text>
              <TouchableOpacity onPress={onOpenAlerts}>
                <Text style={{ color: palette.primary, fontWeight: "700" }}>See all</Text>
              </TouchableOpacity>
            </View>
            {activeChild.recent_alerts.length === 0 ? (
              <Text style={{ color: palette.muted }}>No recent alerts for {activeChild.display_name}.</Text>
            ) : (
              activeChild.recent_alerts.slice(0, 3).map((alert) => (
                <View key={alert.id} style={[styles.alertRow, { borderBottomColor: palette.border }]}>
                  <Text style={{ color: alert.level === "Fever" ? palette.fever : palette.watch, fontWeight: "700" }}>
                    {alert.level} • {alert.temperature.toFixed(1)} °C ({alert.status})
                  </Text>
                  <Text style={{ color: palette.muted, fontSize: 12 }}>
                    {new Date(alert.timestamp).toLocaleString()}
                  </Text>
                </View>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 24, fontWeight: "700" },
  wsChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  simBanner: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  quickActionRow: { flexDirection: "row", gap: 10 },
  quickBtn: { flex: 1, borderRadius: 12, paddingVertical: 11, alignItems: "center" },
  switcher: { flexGrow: 0 },
  childChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 999,
    marginRight: 10,
  },
  avatar: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  warningBanner: { borderWidth: 1, borderRadius: 12, padding: 12 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 17, fontWeight: "700" },
  tempRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginVertical: 4 },
  tempValue: { fontSize: 40, fontWeight: "700" },
  metaGrid: { gap: 10 },
  metaItem: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  inlineLink: { marginTop: 4 },
  alertRow: { paddingVertical: 8, borderBottomWidth: 1, gap: 2 },
});
