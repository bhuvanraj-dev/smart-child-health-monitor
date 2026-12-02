import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { StatusBadge } from "../components/StatusBadge";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";
import { ChildDetail } from "../types/health";

export const ChildProfileScreen: React.FC = () => {
  const { palette } = useTheme();
  const { childrenList, selectedChildId, setSelectedChildId, refreshData } = useAuth();
  const [detail, setDetail] = useState<ChildDetail | null>(null);
  const [newChildId, setNewChildId] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [formMsg, setFormMsg] = useState<string | null>(null);

  const activeId = selectedChildId || childrenList[0]?.child_id || "";

  useEffect(() => {
    if (!activeId) {
      setDetail(null);
      return;
    }
    api.getChildDetail(activeId, 14).then(setDetail).catch(() => {});
  }, [activeId]);

  const handleAddChild = async () => {
    setFormMsg(null);
    if (!newChildId.trim() || !newDisplayName.trim()) {
      setFormMsg("Enter both Child ID and Display Name.");
      return;
    }
    try {
      const created = await api.createOrLinkChild({
        child_id: newChildId.trim(),
        display_name: newDisplayName.trim(),
      });
      setNewChildId("");
      setNewDisplayName("");
      setSelectedChildId(created.child_id);
      await refreshData();
      setFormMsg(`Linked ${created.display_name}.`);
    } catch (err) {
      setFormMsg(err instanceof Error ? err.message : "Could not link child.");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.heading, { color: palette.heading }]}>Child Profile</Text>

      {detail && (
        <>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={[styles.cardTitle, { color: palette.heading }]}>
                  {detail.display_name} ({detail.child_id})
                </Text>
                <Text style={{ color: palette.muted, fontSize: 12 }}>
                  Age: {detail.age_months != null ? `${detail.age_months} months` : "Not specified"}
                </Text>
              </View>
              <StatusBadge status={detail.health_status} />
            </View>

            <View style={styles.rowBetween}>
              <Text style={{ color: palette.muted }}>Baseline status</Text>
              <Text style={{ color: palette.text, fontWeight: "700" }}>
                {detail.baseline_status === "ready"
                  ? `Ready (mean ${detail.baseline_model?.a.toFixed(2)} °C, SD ${detail.baseline_model?.residual_sd.toFixed(2)})`
                  : `Learning (${detail.baseline_progress.readings}/${detail.baseline_progress.required_readings})`}
              </Text>
            </View>

            <View style={styles.rowBetween}>
              <Text style={{ color: palette.muted }}>Monitoring device</Text>
              <Text style={{ color: palette.text, fontWeight: "700" }}>
                {detail.devices[0]?.device_id || "None"} ({detail.device_status})
              </Text>
            </View>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>14-Day Trend</Text>
            <TemperatureChart
              points={detail.readings.slice(-30).map((r) => ({
                label: new Date(r.timestamp).toLocaleDateString([], { month: "short", day: "numeric" }),
                value: r.temperature_c,
                baseline: r.expected_temp,
              }))}
            />
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>Recent Readings</Text>
            {detail.readings.length === 0 ? (
              <Text style={{ color: palette.muted }}>No readings stored yet.</Text>
            ) : (
              [...detail.readings]
                .reverse()
                .slice(0, 8)
                .map((r, idx) => (
                  <View key={r.id ?? idx} style={[styles.readingRow, { borderBottomColor: palette.border }]}>
                    <Text style={{ color: palette.text, fontWeight: "700" }}>
                      {r.temperature_c.toFixed(2)} °C ({r.personalized_state})
                    </Text>
                    <Text style={{ color: palette.muted, fontSize: 12 }}>
                      {new Date(r.timestamp).toLocaleString()} • {r.source}
                    </Text>
                  </View>
                ))
            )}
          </View>
        </>
      )}

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Add / Link Child Profile</Text>
        <TextInput
          value={newChildId}
          onChangeText={setNewChildId}
          autoCapitalize="none"
          placeholder="child_id (letters, digits, underscores)"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        <TextInput
          value={newDisplayName}
          onChangeText={setNewDisplayName}
          placeholder="Child display name"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        {formMsg && <Text style={{ color: palette.primary, fontWeight: "600" }}>{formMsg}</Text>}
        <TouchableOpacity
          onPress={handleAddChild}
          style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
        >
          <Text style={{ color: palette.primaryText, fontWeight: "700" }}>Save &amp; Link Child</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 24, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: { fontSize: 17, fontWeight: "700" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  readingRow: { paddingVertical: 8, borderBottomWidth: 1, gap: 2 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  primaryBtn: { borderRadius: 12, paddingVertical: 12, alignItems: "center" },
});
