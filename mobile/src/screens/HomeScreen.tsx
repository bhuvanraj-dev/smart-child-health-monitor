import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { ChevronDownIcon, ThermometerIcon } from "../components/AppIcons";
import { StatusBadge } from "../components/StatusBadge";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { ChildDetail } from "../types/health";

export const HomeScreen: React.FC<{
  onOpenAlerts: () => void;
  onOpenProfile: () => void;
  onOpenPredictions: () => void;
  onOpenAssistant: () => void;
  onOpenChildPicker: () => void;
}> = ({
  onOpenAlerts,
  onOpenProfile,
  onOpenPredictions,
  onOpenAssistant,
  onOpenChildPicker,
}) => {
  const { palette } = useTheme();
  const {
    childrenList,
    selectedChildId,
    setSelectedChildId,
    refreshData,
    simulationStatus,
    notificationSettings,
    predictions,
    alerts,
    sessionNotice,
    retrySession,
  } = useAuth();

  const [refreshing, setRefreshing] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChildDetail | null>(null);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  const activeChild =
    childrenList.find((c) => c.child_id === selectedChildId) || childrenList[0] || null;
  const shadow = cardShadowStyle(palette);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.25, duration: 900, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const fetchDetail = async (childId: string) => {
    setLoadingDetail(true);
    setDetailError(null);
    try {
      const res = await api.getChildDetail(childId, 7);
      setDetail(res);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Could not load child readings.");
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    if (!activeChild) {
      setDetail(null);
      return;
    }
    void fetchDetail(activeChild.child_id);
  }, [activeChild?.child_id, activeChild?.last_valid_timestamp]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshData();
      if (activeChild) {
        await fetchDetail(activeChild.child_id);
      }
    } catch {
      // Transient network/timeout errors surface through sessionNotice without an unhandled rejection.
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
  const childActiveAlerts = alerts.filter(
    (a) => a.status === "active" && (!activeChild || a.child_id === activeChild.child_id)
  );
  const elevatedCohortCount = childrenList.filter(
    (c) => c.health_status === "Watch" || c.health_status === "Fever"
  ).length;

  const lv = activeChild?.last_valid_reading;
  const deviation =
    lv && lv.expected_temp != null ? lv.temperature_c - lv.expected_temp : null;
  const trendArrow =
    activeChild?.trend === "rising" ? "↗ Rising" : activeChild?.trend === "falling" ? "↘ Falling" : "→ Steady";
  const statusColor =
    activeChild?.health_status === "Fever"
      ? palette.fever
      : activeChild?.health_status === "Watch"
      ? palette.watch
      : palette.normal;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {/* Safety Banner matching web dashboard */}
      <View style={[styles.safetyBanner, { backgroundColor: palette.sky, borderColor: palette.skyBorder }]}>
        <Text style={{ color: palette.headingStrong, fontSize: 12, fontWeight: "700" }}>
          Not a medical device. Consult a doctor if you are worried about a child.
        </Text>
      </View>

      {sessionNotice && (
        <View style={[styles.simBanner, { backgroundColor: palette.watchTint, borderColor: palette.watch, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }]}>
          <Text style={{ color: palette.watch, fontSize: 12, fontWeight: "700", flex: 1 }}>
            {sessionNotice}
          </Text>
          <TouchableOpacity onPress={() => void retrySession()}>
            <Text style={{ color: palette.primary, fontSize: 12, fontWeight: "800" }}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Simulation & Auto-Push Status Strip */}
      {simulationStatus && (
        <View style={[styles.simBanner, { backgroundColor: palette.mint, borderColor: palette.border }]}>
          <Text style={{ color: palette.heading, fontSize: 12, fontWeight: "700" }}>
            SIMULATED STREAM · {simulationStatus.running && !simulationStatus.paused ? "Running" : "Paused"} ({simulationStatus.speed}x) ·{" "}
            Auto Push: {notificationSettings?.auto_notifications_enabled === false ? "Paused" : "Enabled"}
          </Text>
        </View>
      )}

      {/* Child Selector Card (10 simulated children) */}
      <View style={[styles.selectorCard, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={styles.cardHeader}>
          <View>
            <Text style={[styles.eyebrow, { color: palette.primary }]}>MONITORING CHILD</Text>
            <Text style={[styles.selectorName, { color: palette.heading }]}>
              {activeChild ? `${activeChild.display_name} (${activeChild.child_id})` : "No child selected"}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onOpenChildPicker}
            style={[styles.switchBtn, { backgroundColor: palette.sky, borderColor: palette.skyBorder }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "800", fontSize: 12 }}>
              All {childrenList.length}
            </Text>
            <ChevronDownIcon color={palette.primary} size={14} />
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.switcher}>
          {childrenList.map((child) => {
            const selected = child.child_id === activeChild?.child_id;
            const dotColor =
              child.health_status === "Fever"
                ? palette.fever
                : child.health_status === "Watch"
                ? palette.watch
                : palette.normal;
            return (
              <TouchableOpacity
                key={child.child_id}
                onPress={() => setSelectedChildId(child.child_id)}
                style={[
                  styles.childChip,
                  {
                    borderColor: selected ? palette.primary : palette.border,
                    backgroundColor: selected ? palette.primary : palette.surfaceSubtle,
                  },
                ]}
              >
                <View style={[styles.statusDot, { backgroundColor: selected ? palette.primaryText : dotColor }]} />
                <Text style={{ color: selected ? palette.primaryText : palette.text, fontWeight: "700", fontSize: 13 }}>
                  {child.display_name}
                </Text>
                <Text style={{ color: selected ? palette.primaryText : palette.muted, fontSize: 11, fontWeight: "600" }}>
                  {child.last_valid_reading ? `${child.last_valid_reading.temperature_c.toFixed(1)}°` : "—"}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {!activeChild ? (
        <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.cardTitle, { color: palette.heading }]}>No linked child profiles</Text>
          <Text style={{ color: palette.muted, lineHeight: 20 }}>
            Link or create a child profile from Child Profiles in the menu to begin monitoring.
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

          {/* Hero Temperature Card */}
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                  <View style={[styles.heroDot, { backgroundColor: statusColor }]} />
                </Animated.View>
                <ThermometerIcon color={palette.primary} size={20} />
                <Text style={[styles.eyebrow, { color: palette.primary }]}>CURRENT TEMPERATURE</Text>
              </View>
              <StatusBadge status={activeChild.health_status} />
            </View>

            <View style={styles.tempRow}>
              <Text style={[styles.tempValue, { color: palette.headingStrong }]}>
                {lv ? `${lv.temperature_c.toFixed(1)} °C` : "—"}
              </Text>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={{ color: palette.primary, fontSize: 14, fontWeight: "800" }}>
                  {trendArrow}
                </Text>
                <Text style={{ color: palette.muted, fontSize: 12 }}>
                  {deviation != null
                    ? `${deviation >= 0 ? "+" : ""}${deviation.toFixed(2)} °C vs baseline`
                    : "Baseline learning"}
                </Text>
              </View>
            </View>

            <View style={[styles.metaStrip, { borderTopColor: palette.borderSubtle }]}>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 11, fontWeight: "700" }}>EXPECTED BASELINE</Text>
                <Text style={{ color: palette.heading, fontWeight: "800", fontSize: 14 }}>
                  {lv?.expected_temp != null ? `${lv.expected_temp.toFixed(2)} °C` : "Learning"}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Text style={{ color: palette.muted, fontSize: 11, fontWeight: "700" }}>DEVICE STATUS</Text>
                <StatusBadge status={activeChild.device_status} />
              </View>
            </View>

            <Text style={{ color: palette.muted, fontSize: 12 }}>
              Last synced:{" "}
              {activeChild.last_valid_timestamp
                ? new Date(activeChild.last_valid_timestamp).toLocaleString()
                : "No data"}
              {" · "}Source: {activeChild.data_source}
            </Text>

            <View style={styles.actionLinksRow}>
              <TouchableOpacity onPress={onOpenProfile} style={[styles.linkPill, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
                <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 12 }}>Full Profile →</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onOpenPredictions} style={[styles.linkPill, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
                <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 12 }}>Forecast →</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onOpenAssistant} style={[styles.linkPill, { backgroundColor: palette.primary, borderColor: palette.primary }]}>
                <Text style={{ color: palette.primaryText, fontWeight: "700", fontSize: 12 }}>Ask AI</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Overview 2x2 Summary Cards matching web .overview-grid */}
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.kpiLabel, { color: palette.muted }]}>Active alerts (child)</Text>
              <Text style={[styles.kpiValue, { color: childActiveAlerts.length > 0 ? palette.fever : palette.headingStrong }]}>
                {childActiveAlerts.length}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.muted }]}>Unresolved transitions</Text>
            </View>
            <View style={[styles.kpiCard, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.kpiLabel, { color: palette.muted }]}>12h forecast risk</Text>
              <Text style={[styles.kpiValue, { color: palette.primary }]}>
                {activePrediction?.risk_percent != null ? `${activePrediction.risk_percent}%` : "—"}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.muted }]}>
                {activePrediction?.risk_category || "Insufficient data"}
              </Text>
            </View>
            <View style={[styles.kpiCard, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.kpiLabel, { color: palette.muted }]}>Recent readings</Text>
              <Text style={[styles.kpiValue, { color: palette.headingStrong }]}>
                {detail?.readings.length ?? 0}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.muted }]}>Last 7-day window</Text>
            </View>
            <View style={[styles.kpiCard, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.kpiLabel, { color: palette.muted }]}>Cohort elevated</Text>
              <Text style={[styles.kpiValue, { color: elevatedCohortCount > 0 ? palette.watch : palette.normal }]}>
                {elevatedCohortCount} / {childrenList.length}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.muted }]}>Watch or Fever now</Text>
            </View>
          </View>

          {detailError && (
            <View style={[styles.warningBanner, { backgroundColor: palette.feverTint, borderColor: palette.fever }]}>
              <Text style={{ color: palette.fever, fontWeight: "700" }}>{detailError}</Text>
              <TouchableOpacity onPress={() => void fetchDetail(activeChild.child_id)} style={{ marginTop: 6 }}>
                <Text style={{ color: palette.primary, fontWeight: "800" }}>Retry loading readings</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Temperature Trend Chart */}
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.heading }]}>Latest Temperature Trend</Text>
              {loadingDetail && <ActivityIndicator size="small" color={palette.primary} />}
            </View>
            <TemperatureChart points={chartPoints} />
          </View>

          {/* Recent Readings */}
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>
              Recent Readings ({activeChild.display_name})
            </Text>
            {(detail?.readings || []).length === 0 ? (
              <Text style={{ color: palette.muted }}>No readings recorded for this child yet.</Text>
            ) : (
              (detail?.readings || [])
                .slice(-5)
                .reverse()
                .map((r) => (
                  <View key={r.id} style={[styles.readingRow, { borderBottomColor: palette.borderSubtle }]}>
                    <View>
                      <Text style={{ color: palette.heading, fontWeight: "700" }}>
                        {r.temperature_c.toFixed(2)} °C
                      </Text>
                      <Text style={{ color: palette.muted, fontSize: 11 }}>
                        {new Date(r.timestamp).toLocaleString()} · {r.source}
                      </Text>
                    </View>
                    <StatusBadge status={r.personalized_state} />
                  </View>
                ))
            )}
          </View>

          {/* Recent Alerts */}
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.heading }]}>Recent Alerts</Text>
              <TouchableOpacity onPress={onOpenAlerts}>
                <Text style={{ color: palette.primary, fontWeight: "800" }}>See all →</Text>
              </TouchableOpacity>
            </View>
            {activeChild.recent_alerts.length === 0 ? (
              <Text style={{ color: palette.muted }}>No recent alerts for {activeChild.display_name}.</Text>
            ) : (
              activeChild.recent_alerts.slice(0, 3).map((alert) => {
                const isFever = alert.level === "Fever";
                return (
                  <TouchableOpacity
                    key={alert.id}
                    onPress={onOpenAlerts}
                    style={[
                      styles.alertMiniCard,
                      {
                        borderLeftColor: isFever ? palette.fever : palette.watch,
                        backgroundColor: isFever ? palette.feverTint : palette.watchTint,
                      },
                    ]}
                  >
                    <Text style={{ color: isFever ? palette.fever : palette.watch, fontWeight: "800" }}>
                      {alert.level} · {alert.temperature.toFixed(1)} °C ({alert.status})
                    </Text>
                    <Text style={{ color: palette.muted, fontSize: 12 }}>
                      {new Date(alert.timestamp).toLocaleString()}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  safetyBanner: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  simBanner: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  selectorCard: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  selectorName: { fontSize: 17, fontWeight: "800", marginTop: 2 },
  switchBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  switcher: { flexGrow: 0 },
  childChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderWidth: 1,
    borderRadius: 999,
    marginRight: 8,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  warningBanner: { borderWidth: 1, borderRadius: 12, padding: 12 },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 16, fontWeight: "800" },
  heroDot: { width: 10, height: 10, borderRadius: 5 },
  tempRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 2 },
  tempValue: { fontSize: 40, fontWeight: "800" },
  metaStrip: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 10,
    borderTopWidth: 1,
  },
  metaItem: { gap: 4 },
  actionLinksRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  linkPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  kpiCard: { width: "48%", flexGrow: 1, borderWidth: 1, borderRadius: 14, padding: 14, gap: 4 },
  kpiLabel: { fontSize: 12, fontWeight: "700" },
  kpiValue: { fontSize: 22, fontWeight: "800" },
  kpiSub: { fontSize: 11 },
  readingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  alertMiniCard: { borderLeftWidth: 4, borderRadius: 10, padding: 10, gap: 2 },
});
