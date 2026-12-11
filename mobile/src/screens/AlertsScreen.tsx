import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { AlertsIcon, CloseIcon, ThermometerIcon } from "../components/AppIcons";
import { useAuth } from "../context/AuthContext";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { AlertRecord } from "../types/health";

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
  const [refreshing, setRefreshing] = useState(false);
  const [detailAlert, setDetailAlert] = useState<AlertRecord | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const shadow = cardShadowStyle(palette);

  useEffect(() => {
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, { toValue: 1, duration: 240, useNativeDriver: true }).start();
  }, [fadeAnim, mode, filterChildOnly]);

  const visibleAlerts =
    filterChildOnly && selectedChildId
      ? alerts.filter((a) => a.child_id === selectedChildId)
      : alerts;

  const visibleLogs =
    filterChildOnly && selectedChildId
      ? notificationHistory.filter((n) => n.child_id === selectedChildId)
      : notificationHistory;

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshData();
    } catch {
      // Transient network/timeout errors surface through sessionNotice without an unhandled rejection.
    } finally {
      setRefreshing(false);
    }
  };

  const handleAck = async (id: number) => {
    setActionBusy(true);
    setActionError(null);
    try {
      await acknowledgeAlert(id);
      setDetailAlert((prev) => (prev && prev.id === id ? { ...prev, status: "acknowledged" } : prev));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not acknowledge alert.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleResolve = async (id: number) => {
    setActionBusy(true);
    setActionError(null);
    try {
      await resolveAlert(id);
      setDetailAlert((prev) => (prev && prev.id === id ? { ...prev, status: "resolved" } : prev));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not resolve alert.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.eyebrow, { color: palette.primary }]}>ALERT TIMELINE &amp; PUSH AUDIT</Text>
          <Text style={[styles.heading, { color: palette.heading }]}>Alerts &amp; Push Logs</Text>
        </View>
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
          <Text style={{ color: mode === "alerts" ? palette.primaryText : palette.primary, fontWeight: "800" }}>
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
          <Text style={{ color: mode === "push" ? palette.primaryText : palette.primary, fontWeight: "800" }}>
            Push History ({visibleLogs.length})
          </Text>
        </TouchableOpacity>
      </View>

      <Animated.View style={{ opacity: fadeAnim, gap: 12 }}>
        {mode === "push" ? (
          visibleLogs.length === 0 ? (
            <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={{ color: palette.muted }}>No push notification deliveries logged yet.</Text>
            </View>
          ) : (
            visibleLogs.map((log) => (
              <View
                key={log.id}
                style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <View style={styles.cardHeader}>
                  <Text style={{ color: palette.heading, fontWeight: "800" }}>
                    {log.child_id || "Account"} · {log.alert_id != null ? `Alert #${log.alert_id}` : "Demo Push"}
                  </Text>
                  <View
                    style={[
                      styles.statusChip,
                      {
                        backgroundColor: log.status === "sent" ? palette.normalTint : palette.watchTint,
                      },
                    ]}
                  >
                    <Text style={{ color: log.status === "sent" ? palette.normal : palette.watch, fontWeight: "800", fontSize: 11 }}>
                      {log.status}
                    </Text>
                  </View>
                </View>
                <Text style={{ color: palette.text, fontSize: 13 }}>
                  Platform: {log.platform || "—"} · {log.provider_message_id || log.detail || "—"}
                </Text>
                <Text style={{ color: palette.muted, fontSize: 12 }}>
                  {new Date(log.created_at).toLocaleString()}
                </Text>
              </View>
            ))
          )
        ) : visibleAlerts.length === 0 ? (
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.muted }}>No alerts recorded yet for the selected filter.</Text>
          </View>
        ) : (
          visibleAlerts.map((alert) => {
            const isFever = alert.level === "Fever";
            const levelColor = isFever ? palette.fever : palette.watch;
            const levelBg = isFever ? palette.feverTint : palette.watchTint;
            return (
              <TouchableOpacity
                key={alert.id}
                activeOpacity={0.85}
                onPress={() => {
                  setActionError(null);
                  setDetailAlert(alert);
                }}
                style={[
                  styles.alertCard,
                  shadow,
                  {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    borderLeftColor: levelColor,
                  },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={[styles.levelPill, { backgroundColor: levelBg, borderColor: levelColor }]}>
                    <AlertsIcon color={levelColor} size={14} />
                    <Text style={{ color: levelColor, fontWeight: "800", fontSize: 12 }}>
                      {alert.level} · {alert.temperature.toFixed(1)} °C
                    </Text>
                  </View>
                  <View style={[styles.statusChip, { backgroundColor: palette.surfaceSubtle }]}>
                    <Text style={{ color: palette.heading, fontSize: 11, fontWeight: "700", textTransform: "capitalize" }}>
                      {alert.status}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.childTitle, { color: palette.headingStrong }]}>
                  {alert.child_name ? `${alert.child_name} (${alert.child_id})` : alert.child_id}
                </Text>
                <Text numberOfLines={3} style={{ color: palette.text, lineHeight: 20 }}>
                  {alert.message}
                </Text>
                <View style={styles.cardFooter}>
                  <Text style={{ color: palette.muted, fontSize: 12 }}>
                    {new Date(alert.timestamp).toLocaleString()}
                  </Text>
                  <Text style={{ color: palette.primary, fontSize: 12, fontWeight: "800" }}>
                    Details →
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </Animated.View>

      {/* Alert Details Modal */}
      <Modal
        visible={detailAlert !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDetailAlert(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setDetailAlert(null)}>
          <Pressable
            style={[
              styles.modalCard,
              shadow,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
            onPress={() => {}}
          >
            {detailAlert && (
              <>
                <View style={[styles.modalHeader, { borderBottomColor: palette.border }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <ThermometerIcon
                      color={detailAlert.level === "Fever" ? palette.fever : palette.watch}
                      size={20}
                    />
                    <Text style={[styles.modalTitle, { color: palette.heading }]}>
                      {detailAlert.level} Alert Details
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setDetailAlert(null)}
                    style={[styles.closeBtn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}
                  >
                    <CloseIcon color={palette.text} size={18} />
                  </TouchableOpacity>
                </View>

                <View style={{ padding: 16, gap: 10 }}>
                  <Text style={{ color: palette.headingStrong, fontSize: 17, fontWeight: "800" }}>
                    {detailAlert.child_name
                      ? `${detailAlert.child_name} (${detailAlert.child_id})`
                      : detailAlert.child_id}
                  </Text>
                  <Text
                    style={{
                      color: detailAlert.level === "Fever" ? palette.fever : palette.watch,
                      fontSize: 28,
                      fontWeight: "800",
                    }}
                  >
                    {detailAlert.temperature.toFixed(2)} °C
                  </Text>
                  <Text style={{ color: palette.text, lineHeight: 21 }}>{detailAlert.message}</Text>
                  <Text style={{ color: palette.muted, fontSize: 12 }}>
                    Recorded: {new Date(detailAlert.timestamp).toLocaleString()} · Status: {detailAlert.status}
                  </Text>

                  {actionError && (
                    <Text style={{ color: palette.fever, fontSize: 12, fontWeight: "700" }}>
                      {actionError}
                    </Text>
                  )}

                  <View style={styles.actionsRow}>
                    {detailAlert.status === "active" && (
                      <TouchableOpacity
                        disabled={actionBusy}
                        onPress={() => void handleAck(detailAlert.id)}
                        style={[styles.actionBtn, { borderColor: palette.primary, backgroundColor: palette.sky }]}
                      >
                        <Text style={{ color: palette.primary, fontWeight: "800" }}>Acknowledge</Text>
                      </TouchableOpacity>
                    )}
                    {detailAlert.status !== "resolved" && (
                      <TouchableOpacity
                        disabled={actionBusy}
                        onPress={() => void handleResolve(detailAlert.id)}
                        style={[styles.actionBtn, { borderColor: palette.primary, backgroundColor: palette.primary }]}
                      >
                        <Text style={{ color: palette.primaryText, fontWeight: "800" }}>Resolve Alert</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 22, fontWeight: "800" },
  filterBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  modeRow: { flexDirection: "row", gap: 10 },
  modeBtn: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: "center" },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 8 },
  alertCard: { borderWidth: 1, borderLeftWidth: 5, borderRadius: 14, padding: 15, gap: 8 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 2 },
  levelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  childTitle: { fontSize: 16, fontWeight: "800" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(9, 24, 36, 0.56)", justifyContent: "center", padding: 18 },
  modalCard: { borderWidth: 1, borderRadius: 16, overflow: "hidden" },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  modalTitle: { fontSize: 17, fontWeight: "800" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actionsRow: { flexDirection: "row", gap: 10, marginTop: 8 },
  actionBtn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center" },
});
